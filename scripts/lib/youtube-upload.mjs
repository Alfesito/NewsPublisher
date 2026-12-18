import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { ensureDir, exists, nowIso, readJson, writeJson } from "./reel-utils.mjs";

const UPLOAD_SCOPE = "https://www.googleapis.com/auth/youtube.upload";
const TOKEN_URI = "https://oauth2.googleapis.com/token";

function loadOAuthClientConfig(secretsPath) {
  if (!exists(secretsPath)) {
    throw new Error(
      `No se encontró client_secret.json en ${secretsPath}. ` +
        "Descarga el OAuth Client ID (tipo Desktop app) desde Google Cloud y colócalo ahí.",
    );
  }
  const raw = readJson(secretsPath);
  const cfg = raw.installed || raw.web;
  if (!cfg) {
    throw new Error(
      `Formato inválido en ${secretsPath}: se esperaba clave "installed" (Desktop app) o "web".`,
    );
  }
  const clientId = cfg.client_id;
  const clientSecret = cfg.client_secret;
  const redirectUri = Array.isArray(cfg.redirect_uris) ? cfg.redirect_uris[0] : null;
  if (!clientId || !clientSecret) {
    throw new Error(`client_secret.json incompleto: faltan client_id/client_secret (${secretsPath}).`);
  }
  return { clientId, clientSecret, redirectUri, raw };
}

async function getGoogleApis() {
  try {
    return await import("googleapis");
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    throw new Error(
      "Falta la dependencia 'googleapis'. Ejecuta: npm install\n" +
        `Detalle: ${msg}`,
    );
  }
}

function openBrowser(url) {
  if (process.platform === "darwin") {
    const child = spawn("open", [url], { stdio: "ignore", detached: true });
    child.unref();
    return true;
  }
  if (process.platform === "win32") {
    const child = spawn("cmd", ["/c", "start", "", url], { stdio: "ignore", detached: true });
    child.unref();
    return true;
  }
  const child = spawn("xdg-open", [url], { stdio: "ignore", detached: true });
  child.on("error", () => {});
  child.unref();
  return true;
}

async function authorizeWithLocalServer(oauth2Client, { scope }) {
  // Use a loopback redirect on a random port. This works with Desktop app creds.
  const server = http.createServer();
  const port = await new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
  const redirectUri = `http://127.0.0.1:${port}`;
  oauth2Client.redirectUri = redirectUri; // for google-auth-library
  // regenerate auth url with the actual redirect
  const authUrl = oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: [scope],
    redirect_uri: redirectUri,
  });

  console.log("\nAutorización requerida (primera vez).");
  console.log("Abre esta URL en el navegador y autoriza la cuenta/canal de YouTube:\n");
  console.log(authUrl + "\n");
  try { openBrowser(authUrl); } catch { /* noop */ }

  const code = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error("Tiempo de espera agotado esperando la autorización OAuth."));
    }, 5 * 60 * 1000);
    server.on("request", (req, res) => {
      try {
        const reqUrl = new URL(req.url || "/", redirectUri);
        if (reqUrl.pathname !== "/") {
          res.statusCode = 404;
          res.end("Not found");
          return;
        }
        const err = reqUrl.searchParams.get("error");
        const codeParam = reqUrl.searchParams.get("code");
        if (err) {
          res.statusCode = 400;
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(`<html><body><h3>Autorización cancelada</h3><p>${err}</p><p>Puedes cerrar esta ventana.</p></body></html>`);
          clearTimeout(timeout);
          reject(new Error(`Autorización OAuth cancelada: ${err}`));
          return;
        }
        if (!codeParam) {
          res.statusCode = 400;
          res.end("Falta code");
          return;
        }
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end("<html><body><h3>Autorización completada</h3><p>Ya puedes volver a la terminal.</p></body></html>");
        clearTimeout(timeout);
        resolve(codeParam);
      } catch (e) {
        clearTimeout(timeout);
        reject(e);
      }
    });
  }).finally(() => {
    server.close();
  });

  const { tokens } = await oauth2Client.getToken({ code, redirect_uri: redirectUri });
  oauth2Client.setCredentials(tokens);
  return tokens;
}

export async function getAuthorizedYouTubeClient({
  clientSecretPath,
  tokenPath,
}) {
  const { google } = await getGoogleApis();
  const { clientId, clientSecret } = loadOAuthClientConfig(clientSecretPath);

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret);

  if (exists(tokenPath)) {
    const tokens = readJson(tokenPath);
    oauth2Client.setCredentials(tokens);
    // google-auth-library will refresh automatically if refresh_token is present.
    // Force a check by getting access token; this surfaces refresh issues early.
    try {
      await oauth2Client.getAccessToken();
    } catch (err) {
      console.warn(`No se pudo refrescar el token guardado (${err.message}). Se iniciará una nueva autorización.`);
      const newTokens = await authorizeWithLocalServer(oauth2Client, { scope: UPLOAD_SCOPE });
      saveTokens(tokenPath, newTokens);
    }
  } else {
    const tokens = await authorizeWithLocalServer(oauth2Client, { scope: UPLOAD_SCOPE });
    saveTokens(tokenPath, tokens);
  }

  // Persist refreshed tokens when they change
  oauth2Client.on("tokens", (tokens) => {
    try {
      const current = exists(tokenPath) ? (readJson(tokenPath) || {}) : {};
      saveTokens(tokenPath, { ...current, ...tokens });
    } catch {
      // no bloquear el upload por fallo al guardar token
    }
  });

  const youtube = google.youtube({ version: "v3", auth: oauth2Client });
  return { youtube, oauth2Client };
}

function saveTokens(tokenPath, tokens) {
  ensureDir(path.dirname(tokenPath));
  const payload = { ...tokens, saved_at: nowIso() };
  writeJson(tokenPath, payload);
  try { fs.chmodSync(tokenPath, 0o600); } catch { /* noop */ }
}

export async function uploadVideoToYouTube({
  clientSecretPath,
  tokenPath,
  filePath,
  title,
  description = "",
  tags = [],
  privacyStatus = "private",
  categoryId = "25", // News & Politics
  defaultLanguage = "es",
  defaultAudioLanguage = "es",
  notifySubscribers = false,
  onProgress,
}) {
  if (!exists(filePath)) throw new Error(`No existe el archivo de vídeo: ${filePath}`);
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size === 0) throw new Error(`Archivo de vídeo inválido: ${filePath}`);

  const { youtube } = await getAuthorizedYouTubeClient({ clientSecretPath, tokenPath });

  const body = {
    snippet: {
      title: String(title || path.basename(filePath)).slice(0, 100),
      description: String(description || "").slice(0, 5000),
      tags: Array.isArray(tags) ? tags.filter(Boolean).slice(0, 50) : [],
      categoryId: String(categoryId),
      defaultLanguage,
      defaultAudioLanguage,
    },
    status: {
      privacyStatus,
      selfDeclaredMadeForKids: false,
    },
  };

  const media = { body: fs.createReadStream(filePath) };
  const total = stat.size;

  const res = await youtube.videos.insert(
    {
      part: ["snippet", "status"],
      notifySubscribers: Boolean(notifySubscribers),
      requestBody: body,
      media,
    },
    {
      onUploadProgress: (evt) => {
        if (typeof onProgress === "function") {
          const loaded = evt?.bytesRead || 0;
          onProgress({ loaded, total });
        }
      },
    },
  );

  const data = res.data || {};
  const id = data.id;
  if (!id) throw new Error("YouTube no devolvió un id de vídeo.");
  return {
    id,
    url: `https://www.youtube.com/watch?v=${id}`,
    title: data.snippet?.title || body.snippet.title,
    privacyStatus: data.status?.privacyStatus || privacyStatus,
    uploadedAt: nowIso(),
  };
}
