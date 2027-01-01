import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { ensureDir, exists, nowIso, readJson, writeJson } from "./reel-utils.mjs";

const AUTH_URL = "https://www.tiktok.com/v2/auth/authorize/";
const TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/";
const INBOX_INIT_URL = "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/";
const DEFAULT_SCOPES = ["user.info.basic", "video.upload"];
const DEFAULT_REDIRECT_URI = "http://127.0.0.1:53262/callback/";
const MAX_CHUNK_SIZE = 64 * 1024 * 1024;
const MIN_CHUNK_SIZE = 5 * 1024 * 1024;
const DEFAULT_CHUNK_SIZE = 10 * 1024 * 1024;

function pickString(...values) {
  for (const v of values) {
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return "";
}

function redactToken(token) {
  if (!token) return "";
  if (token.length <= 8) return "***";
  return `${token.slice(0, 4)}...${token.slice(-4)}`;
}

function parseScopes(value) {
  if (Array.isArray(value)) return value.map((s) => String(s).trim()).filter(Boolean);
  if (typeof value === "string" && value.trim()) {
    return value.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

export function loadTikTokConfig({ configPath, env = process.env } = {}) {
  let fileCfg = {};
  let usedPath = null;
  const candidates = [
    configPath,
    path.join(process.cwd(), "secrets", "tiktok", "account.json"),
    path.join(process.cwd(), "secrets", "tictoc", "account.json"),
    path.join(process.cwd(), "secrets", "tictoc", "credentials.json"),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (!exists(candidate)) continue;
    const raw = readJson(candidate);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error(`Formato inválido en ${candidate}: se esperaba un objeto JSON.`);
    }
    fileCfg = raw;
    usedPath = candidate;
    break;
  }

  // Support nested shape {tiktok:{...}} just in case
  const nested = (fileCfg.tiktok && typeof fileCfg.tiktok === "object") ? fileCfg.tiktok : {};
  const cfg = { ...nested, ...fileCfg };

  const clientKey = pickString(
    env.TIKTOK_CLIENT_KEY,
    env.TIKTOK_CLIENT_ID,
    cfg.client_key,
    cfg.clientKey,
    cfg.client_id,
    cfg.clientId,
    cfg.app_key,
    cfg.appKey,
  );
  const clientSecret = pickString(
    env.TIKTOK_CLIENT_SECRET,
    cfg.client_secret,
    cfg.clientSecret,
  );
  const appId = pickString(env.TIKTOK_APP_ID, cfg.app_id, cfg.appId);
  const redirectUri = pickString(
    env.TIKTOK_REDIRECT_URI,
    cfg.redirect_uri,
    cfg.redirectUri,
    Array.isArray(cfg.redirect_uris) ? cfg.redirect_uris[0] : "",
  );
  const scopes = parseScopes(env.TIKTOK_SCOPES) .length
    ? parseScopes(env.TIKTOK_SCOPES)
    : (parseScopes(cfg.scopes).length ? parseScopes(cfg.scopes) : DEFAULT_SCOPES);

  if (!clientKey) {
    throw new Error(
      `Falta client_key de TikTok. Añádelo en ${configPath || "secrets/tiktok/account.json"} (campo "client_key" o "client_id") o en TIKTOK_CLIENT_KEY.`,
    );
  }
  if (!clientSecret) {
    throw new Error(
      `Falta client_secret de TikTok. Añádelo en ${configPath || "secrets/tiktok/account.json"} (campo "client_secret") o en TIKTOK_CLIENT_SECRET.`,
    );
  }

  return {
    clientKey,
    clientSecret,
    appId: appId || null,
    redirectUri: redirectUri || null,
    scopes,
    configPath: usedPath,
    tokenPreview: redactToken(clientSecret),
  };
}

async function readJsonResponse(res) {
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { text, data };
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

function saveTokens(tokenPath, tokens) {
  ensureDir(path.dirname(tokenPath));
  const payload = { ...tokens, saved_at: nowIso() };
  writeJson(tokenPath, payload);
  try { fs.chmodSync(tokenPath, 0o600); } catch { /* noop */ }
}

function base64Url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function makePkce() {
  const verifier = base64Url(crypto.randomBytes(32));
  // TikTok Login Kit Desktop requires the SHA-256 digest encoded as hex,
  // rather than the RFC 7636 base64url encoding used by most providers.
  const challenge = crypto.createHash("sha256").update(verifier).digest("hex");
  return { verifier, challenge, method: "S256" };
}

async function exchangeCodeForToken({ clientKey, clientSecret, code, redirectUri, codeVerifier }) {
  const body = new URLSearchParams({
    client_key: clientKey,
    client_secret: clientSecret,
    code,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
  });
  if (codeVerifier) body.set("code_verifier", codeVerifier);
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "Cache-Control": "no-cache" },
    body,
  });
  const payload = await readJsonResponse(res);
  const data = payload.data && typeof payload.data === "object" ? { ...payload.data } : payload.data;
  // TikTok sometimes returns fields at top-level; normalize.
  const token = normalizeTokenResponse(payload.data);
  if (!res.ok || token.error || !token.access_token) {
    const err = token.error_description || token.error || payload.text || `HTTP ${res.status}`;
    throw new Error(`No se pudo obtener token de TikTok: ${err}`);
  }
  return token;
}

async function refreshAccessToken({ clientKey, clientSecret, refreshToken }) {
  const body = new URLSearchParams({
    client_key: clientKey,
    client_secret: clientSecret,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "Cache-Control": "no-cache" },
    body,
  });
  const payload = await readJsonResponse(res);
  const token = normalizeTokenResponse(payload.data);
  if (!res.ok || token.error || !token.access_token) {
    const err = token.error_description || token.error || payload.text || `HTTP ${res.status}`;
    throw new Error(`No se pudo refrescar token de TikTok: ${err}`);
  }
  return token;
}

function normalizeTokenResponse(data) {
  if (!data || typeof data !== "object") return {};
  // Some TikTok responses nest under data, some at top-level.
  if (data.access_token || data.error || data.refresh_token) return data;
  return data;
}

function isTokenExpired(token) {
  if (!token || !token.access_token) return true;
  // If we don't know expiry, assume not expired and let API tell us.
  const expiresAt = Number(token.expires_at || 0);
  if (!expiresAt) return false;
  // Refresh 60s early.
  return Date.now() >= (expiresAt - 60 * 1000);
}

function withExpiry(token) {
  const out = { ...token };
  const now = Date.now();
  if (out.expires_in && !out.expires_at) out.expires_at = now + Number(out.expires_in) * 1000;
  if (out.refresh_expires_in && !out.refresh_expires_at) out.refresh_expires_at = now + Number(out.refresh_expires_in) * 1000;
  return out;
}

async function authorizeWithLocalServer({ clientKey, clientSecret, scopes, configuredRedirectUri = null }) {
  const server = http.createServer();
  const configured = new URL(configuredRedirectUri || DEFAULT_REDIRECT_URI);
  const listenHostname = configured.hostname || "127.0.0.1";
  const configuredPort = configured.port ? Number(configured.port) : 53262;
  const callbackPath = configured?.pathname || "/callback/";
  const port = await new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(configuredPort, listenHostname, () => resolve(server.address().port));
  });
  const redirectUri = new URL(callbackPath, `http://${listenHostname}:${port}`).toString();
  const csrfState = Math.random().toString(36).slice(2);
  const pkce = makePkce();
  const authUrl = new URL(AUTH_URL);
  authUrl.searchParams.set("client_key", clientKey);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", scopes.join(","));
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("state", csrfState);
  authUrl.searchParams.set("code_challenge", pkce.challenge);
  authUrl.searchParams.set("code_challenge_method", pkce.method);

  console.log("\nAutorización TikTok requerida (primera vez).");
  console.log("1) Abre esta URL en el navegador y autoriza la cuenta de TikTok:\n");
  console.log(authUrl.toString() + "\n");
  console.log("2) Redirect URI que debes tener registrada en la app TikTok (Login Kit/Web):");
  console.log(redirectUri + "\n");
  try { openBrowser(authUrl.toString()); } catch { /* noop */ }

  const code = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error("Tiempo de espera agotado esperando la autorización OAuth de TikTok."));
    }, 5 * 60 * 1000);
    server.on("request", (req, res) => {
      try {
        const reqUrl = new URL(req.url || "/", redirectUri);
        if (reqUrl.pathname !== "/callback" && reqUrl.pathname !== "/callback/") {
          res.statusCode = 404;
          res.end("Not found");
          return;
        }
        const err = reqUrl.searchParams.get("error");
        const errDesc = reqUrl.searchParams.get("error_description");
        const state = reqUrl.searchParams.get("state");
        const codeParam = reqUrl.searchParams.get("code");
        console.log(`[TikTok OAuth] callback recibido: state=${state || "(ausente)"}, esperado=${csrfState}`);
        if (!state && !codeParam && !err) {
          // Browsers/extensions may probe the local callback URL before the
          // actual OAuth redirect. Do not consume the authorization wait.
          res.statusCode = 204;
          res.end();
          return;
        }
        if (err) {
          res.statusCode = 400;
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(`<html><body><h3>Autorización cancelada</h3><p>${err}${errDesc ? ": " + errDesc : ""}</p><p>Puedes cerrar esta ventana.</p></body></html>`);
          clearTimeout(timeout);
          reject(new Error(`Autorización TikTok cancelada: ${err}${errDesc ? ` (${errDesc})` : ""}`));
          return;
        }
        // TikTok may omit `state` on this local desktop callback. PKCE still
        // binds the authorization code to this request. A present but
        // different state remains a hard CSRF failure.
        if (state && state !== csrfState) {
          res.statusCode = 400;
          res.end("Estado inválido");
          clearTimeout(timeout);
          reject(new Error("Estado OAuth inválido (posible CSRF)."));
          return;
        }
        if (!codeParam) {
          res.statusCode = 400;
          res.end("Falta code");
          return;
        }
        if (!state) {
          console.warn("[TikTok OAuth] TikTok omitió state; se continúa porque el callback incluye code y PKCE está activo.");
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
  }).finally(() => { server.close(); });

  const token = await exchangeCodeForToken({ clientKey, clientSecret, code, redirectUri, codeVerifier: pkce.verifier });
  return withExpiry(token);
}

export async function getAuthorizedTikTokToken({ configPath, tokenPath }) {
  const cfg = loadTikTokConfig({ configPath });
  const resolvedTokenPath = tokenPath || defaultTokenPath(cfg.configPath || configPath);

  if (exists(resolvedTokenPath)) {
    const saved = readJson(resolvedTokenPath, null) || {};
    let token = withExpiry(saved);
    if (token.access_token && !isTokenExpired(token)) return { token, cfg, tokenPath: resolvedTokenPath };

    if (token.refresh_token) {
      try {
        const refreshed = withExpiry(await refreshAccessToken({
          clientKey: cfg.clientKey,
          clientSecret: cfg.clientSecret,
          refreshToken: token.refresh_token,
        }));
        saveTokens(resolvedTokenPath, { ...token, ...refreshed });
        return { token: { ...token, ...refreshed }, cfg, tokenPath: resolvedTokenPath };
      } catch (err) {
        console.warn(`No se pudo refrescar el token de TikTok (${err.message}). Se iniciará una nueva autorización.`);
      }
    }
  }

  const token = await authorizeWithLocalServer({
    clientKey: cfg.clientKey,
    clientSecret: cfg.clientSecret,
    scopes: cfg.scopes && cfg.scopes.length ? cfg.scopes : DEFAULT_SCOPES,
    configuredRedirectUri: cfg.redirectUri,
  });
  saveTokens(resolvedTokenPath, token);
  return { token, cfg, tokenPath: resolvedTokenPath };
}

function defaultTokenPath(configPath) {
  if (configPath) return path.join(path.dirname(configPath), "token.json");
  return path.join(process.cwd(), "secrets", "tiktok", "token.json");
}

function tiktokApiError(prefix, payload, status) {
  const err = payload?.error || payload?.data?.error || {};
  const code = err.code || payload?.error?.code || payload?.code;
  const message = err.message || payload?.error?.message || payload?.error_description || payload?.message;
  const logId = err.log_id || payload?.error?.log_id || payload?.log_id;
  if (code || message) {
    const parts = [prefix];
    if (message) parts.push(String(message));
    if (code) parts.push(`code=${code}`);
    if (logId) parts.push(`log_id=${logId}`);
    return new Error(parts.join(": "));
  }
  const snippet = typeof payload?.text === "string" ? payload.text.trim().slice(0, 500) : "";
  return new Error(`${prefix}: HTTP ${status}${snippet ? ` - ${snippet}` : ""}`);
}

export function planTikTokChunks(totalSize) {
  const total = Number(totalSize);
  if (!Number.isFinite(total) || total <= 0) throw new Error(`video_size inválido: ${totalSize}`);
  if (total < MIN_CHUNK_SIZE) {
    return { chunkSize: total, totalChunkCount: 1, chunks: [{ start: 0, end: total - 1, size: total }] };
  }
  if (total <= MAX_CHUNK_SIZE) {
    return { chunkSize: total, totalChunkCount: 1, chunks: [{ start: 0, end: total - 1, size: total }] };
  }

  let chunkSize = DEFAULT_CHUNK_SIZE;
  let n = Math.floor(total / chunkSize);
  if (n < 2) {
    chunkSize = Math.floor(total / 2);
    n = Math.floor(total / chunkSize);
  }
  const maxFinal = 128 * 1024 * 1024;
  let finalSize = total - chunkSize * (n - 1);
  while (finalSize > maxFinal && chunkSize > MIN_CHUNK_SIZE) {
    chunkSize = Math.max(MIN_CHUNK_SIZE, Math.floor(chunkSize / 2));
    n = Math.floor(total / chunkSize);
    finalSize = total - chunkSize * (n - 1);
  }
  if (n < 2) throw new Error(`No se pudo calcular chunking válido para video_size=${total}`);
  if (n > 1000) throw new Error(`El vídeo requiere demasiados chunks (${n}). Reduce el tamaño.`);

  const chunks = [];
  for (let i = 0; i < n; i++) {
    const start = i * chunkSize;
    const end = (i === n - 1) ? (total - 1) : (start + chunkSize - 1);
    const size = end - start + 1;
    if (size < MIN_CHUNK_SIZE && i !== 0) {
      // should not happen given formula, but guard
      throw new Error(`Chunk ${i} demasiado pequeño (${size} bytes)`);
    }
    chunks.push({ start, end, size });
  }
  const last = chunks[chunks.length - 1];
  if (last.size > maxFinal) throw new Error(`Chunk final demasiado grande (${last.size} bytes)`);
  return { chunkSize, totalChunkCount: n, chunks };
}

async function tiktokFetchJson(url, { method = "GET", headers = {}, body } = {}) {
  const res = await fetch(url, { method, headers, body });
  const payload = await readJsonResponse(res);
  return { res, payload, data: payload.data ?? null };
}

export async function uploadVideoToTikTokInbox({
  configPath,
  tokenPath,
  filePath,
  caption = "",
  onProgress,
  fetchImpl = fetch,
}) {
  if (!exists(filePath)) throw new Error(`No existe el archivo de vídeo: ${filePath}`);
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size === 0) throw new Error(`Archivo de vídeo inválido: ${filePath}`);

  const { token, cfg, tokenPath: resolvedTokenPath } = await getAuthorizedTikTokToken({ configPath, tokenPath });
  const total = stat.size;
  const plan = planTikTokChunks(total);

  if (typeof onProgress === "function") onProgress({ phase: "init", loaded: 0, total });

  const initBody = {
    source_info: {
      source: "FILE_UPLOAD",
      video_size: total,
      chunk_size: plan.chunkSize,
      total_chunk_count: plan.totalChunkCount,
    },
  };
  // Caption no forma parte del inbox video init según docs actuales; se ignora de forma segura.
  void caption;

  const initRes = await fetchImpl(INBOX_INIT_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token.access_token}`,
      "Content-Type": "application/json; charset=UTF-8",
    },
    body: JSON.stringify(initBody),
  });
  const initPayload = await readJsonResponse(initRes);
  const initError = initPayload.data?.error || initPayload.error;
  const initCode = initError?.code || initPayload.data?.code;
  if (!initRes.ok || (initCode && initCode !== "ok")) {
    // Si token expiró/invalidado, dar pista clara
    if (initRes.status === 401 || initCode === "access_token_invalid" || initCode === "scope_not_authorized") {
      throw tiktokApiError(
        `TikTok init falló (revisa autorización/scopes video.upload). token=${path.relative(process.cwd(), resolvedTokenPath)}`,
        initPayload,
        initRes.status,
      );
    }
    throw tiktokApiError("TikTok inbox init falló", initPayload, initRes.status);
  }

  const publishId = initPayload.data?.data?.publish_id || initPayload.data?.publish_id;
  const uploadUrl = initPayload.data?.data?.upload_url || initPayload.data?.upload_url;
  if (!publishId || !uploadUrl) {
    throw new Error(`TikTok init no devolvió publish_id/upload_url: ${(initPayload.text || "").slice(0, 500)}`);
  }

  // Upload chunks
  let uploadedBytes = 0;
  for (let i = 0; i < plan.chunks.length; i++) {
    const chunk = plan.chunks[i];
    const buf = Buffer.allocUnsafe(chunk.size);
    const fd = fs.openSync(filePath, "r");
    try {
      fs.readSync(fd, buf, 0, chunk.size, chunk.start);
    } finally {
      fs.closeSync(fd);
    }

    const contentRange = `bytes ${chunk.start}-${chunk.end}/${total}`;
    const uploadRes = await fetchImpl(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": "video/mp4",
        "Content-Length": String(chunk.size),
        "Content-Range": contentRange,
      },
      body: buf,
    });

    const status = uploadRes.status;
    if (status !== 201 && status !== 206) {
      const upPayload = await readJsonResponse(uploadRes).catch(() => ({ data: null, text: "" }));
      throw new Error(`TikTok upload chunk ${i + 1}/${plan.chunks.length} falló: HTTP ${status} (${contentRange}) ${(upPayload.text || "").slice(0, 300)}`);
    }
    // drain body if any
    try { await uploadRes.text(); } catch { /* noop */ }

    uploadedBytes += chunk.size;
    if (typeof onProgress === "function") {
      onProgress({ phase: "upload", loaded: uploadedBytes, total, chunk: i + 1, chunks: plan.chunks.length });
    }
  }

  return {
    platform: "tiktok",
    mode: "inbox",
    publishId: String(publishId),
    uploadUrlHost: (() => { try { return new URL(uploadUrl).host; } catch { return null; } })(),
    status: "uploaded_to_inbox",
    uploadedAt: nowIso(),
    configPath: cfg.configPath,
    tokenPath: resolvedTokenPath,
    videoSize: total,
    chunkSize: plan.chunkSize,
    totalChunkCount: plan.totalChunkCount,
    note: "Vídeo subido al inbox de TikTok. Abre la app de TikTok para revisar/publicar (app no auditada / flujo semiautomático).",
  };
}

export function buildTikTokReceipt({ result, slug, filePath, configPath, tokenPath, rootDir }) {
  return {
    ...result,
    slug,
    file: path.relative(rootDir, filePath),
    configPath: configPath ? path.relative(rootDir, configPath) : null,
    tokenPath: tokenPath ? path.relative(rootDir, tokenPath) : null,
  };
}

export function saveTikTokReceipt({ publishedDir, receipt }) {
  ensureDir(publishedDir);
  const receiptPath = path.join(publishedDir, "upload-tiktok.json");
  writeJson(receiptPath, receipt);
  return receiptPath;
}
