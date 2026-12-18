import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ensureDir, exists, nowIso, readJson, writeJson } from "./reel-utils.mjs";

const DEFAULT_GRAPH_VERSION = "v20.0";
const DEFAULT_GRAPH_BASE = "https://graph.facebook.com";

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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function loadInstagramConfig({ configPath, fallbackConfigPath, env = process.env } = {}) {
  let fileCfg = {};
  let usedPath = null;
  if (configPath && exists(configPath)) {
    const raw = readJson(configPath);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error(`Formato inválido en ${configPath}: se esperaba un objeto JSON.`);
    }
    fileCfg = raw;
    usedPath = configPath;
  } else if (fallbackConfigPath && exists(fallbackConfigPath)) {
    const raw = readJson(fallbackConfigPath);
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      fileCfg = raw;
      usedPath = fallbackConfigPath;
    }
  }

  const igUserId = pickString(
    env.INSTAGRAM_USER_ID,
    env.IG_USER_ID,
    fileCfg.ig_user_id,
    fileCfg.igUserId,
    fileCfg.instagram_user_id,
    fileCfg.instagramUserId,
    fileCfg.instagram_business_account?.id,
  );
  const accessToken = pickString(
    env.INSTAGRAM_ACCESS_TOKEN,
    env.FACEBOOK_PAGE_ACCESS_TOKEN,
    fileCfg.access_token,
    fileCfg.accessToken,
    fileCfg.page_access_token,
    fileCfg.pageAccessToken,
    fileCfg.token,
    fileCfg.key,
  );
  const pageId = pickString(env.FACEBOOK_PAGE_ID, fileCfg.page_id, fileCfg.pageId, fileCfg.id);
  const graphVersion = pickString(
    env.FACEBOOK_GRAPH_VERSION,
    env.INSTAGRAM_GRAPH_VERSION,
    fileCfg.graph_version,
    fileCfg.graphVersion,
    DEFAULT_GRAPH_VERSION,
  );
  const graphBase = pickString(
    env.FACEBOOK_GRAPH_BASE,
    env.INSTAGRAM_GRAPH_BASE,
    fileCfg.graph_base,
    fileCfg.graphBase,
    DEFAULT_GRAPH_BASE,
  ).replace(/\/+$/, "");

  if (!igUserId) {
    throw new Error(
      `Falta ig_user_id de Instagram. Añádelo en ${configPath || "secrets/instagram/account.json"} (campo "ig_user_id") o en INSTAGRAM_USER_ID. ` +
        "Debe ser la cuenta profesional de Instagram vinculada a la Página.",
    );
  }
  if (!accessToken) {
    throw new Error(
      `Falta token de acceso. Añade "page_access_token"/"key" en ${configPath || "secrets/facebook/page.json"} o INSTAGRAM_ACCESS_TOKEN/FACEBOOK_PAGE_ACCESS_TOKEN.`,
    );
  }

  return {
    igUserId,
    accessToken,
    pageId: pageId || null,
    graphVersion,
    graphBase,
    configPath: usedPath,
    tokenPreview: redactToken(accessToken),
  };
}

async function readJsonResponse(res) {
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { text, data };
}

function uploadWithCurl({ uploadUrl, accessToken, filePath, total }) {
  const tmp = path.join(os.tmpdir(), `ep-upload-${process.pid}-${Date.now()}.cfg`);
  fs.writeFileSync(
    tmp,
    `header = "Authorization: OAuth ${accessToken}"\nheader = "offset: 0"\nheader = "file_size: ${total}"\nheader = "Content-Type: application/octet-stream"\n`,
    { mode: 0o600 },
  );
  try {
    const res = spawnSync(
      "curl",
      ["-s", "-o", "-", "-w", "\n__HTTP_STATUS__%{http_code}", "-X", "POST", uploadUrl, "-K", tmp, "--data-binary", `@${filePath}`],
      { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 },
    );
    if (res.error) throw res.error;
    if (res.status !== 0) {
      const msg = (res.stderr || res.stdout || "").trim();
      throw new Error(`curl falló al subir a Meta: ${msg || `exit ${res.status}`}`);
    }
    const out = String(res.stdout || "");
    const m = out.match(/\n__HTTP_STATUS__(\d{3})\s*$/);
    const statusCode = m ? Number(m[1]) : 0;
    const text = m ? out.slice(0, m.index) : out;
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return { ok: statusCode >= 200 && statusCode < 300, status: statusCode, text, data };
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* noop */ }
  }
}

function graphApiError(prefix, res, payload) {
  const err = payload?.data?.error || payload?.error;
  if (err) {
    const parts = [prefix];
    if (err.message) parts.push(err.message);
    if (err.code != null) parts.push(`code=${err.code}`);
    if (err.error_subcode != null) parts.push(`subcode=${err.error_subcode}`);
    if (err.error_user_msg) parts.push(err.error_user_msg);
    if (err.fbtrace_id) parts.push(`fbtrace_id=${err.fbtrace_id}`);
    return new Error(parts.join(": "));
  }
  const snippet = (payload?.text || "").trim().slice(0, 500);
  return new Error(`${prefix}: HTTP ${res.status}${snippet ? ` - ${snippet}` : ""}`);
}

function assertUploadUrl(url, containerId) {
  let parsed;
  try {
    parsed = new URL(String(url));
  } catch {
    throw new Error(`upload_url inválida devuelta por Meta: ${String(url)}`);
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "rupload.facebook.com") {
    throw new Error(`upload_url inesperada (se esperaba https://rupload.facebook.com/...): ${parsed.origin}${parsed.pathname}`);
  }
  if (containerId && !parsed.pathname.includes(String(containerId))) {
    throw new Error(`upload_url no contiene el container_id esperado (${containerId}).`);
  }
  return parsed.toString();
}

export function buildInstagramContainerParams({ accessToken, caption, shareToFeed }) {
  const params = {
    media_type: "REELS",
    upload_type: "resumable",
    access_token: accessToken,
  };
  if (caption && String(caption).trim()) params.caption = String(caption).trim().slice(0, 2200);
  if (typeof shareToFeed === "boolean") params.share_to_feed = shareToFeed ? "true" : "false";
  return params;
}

export async function uploadVideoToInstagramReel({
  configPath,
  fallbackConfigPath,
  filePath,
  caption = "",
  shareToFeed,
  apiVersion,
  graphBase,
  pollIntervalMs = 15000,
  maxPolls = 40,
  onProgress,
  fetchImpl = fetch,
}) {
  if (!exists(filePath)) throw new Error(`No existe el archivo de vídeo: ${filePath}`);
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size === 0) throw new Error(`Archivo de vídeo inválido: ${filePath}`);

  const cfg = loadInstagramConfig({ configPath, fallbackConfigPath });
  const version = pickString(apiVersion, cfg.graphVersion, DEFAULT_GRAPH_VERSION);
  const base = pickString(graphBase, cfg.graphBase, DEFAULT_GRAPH_BASE).replace(/\/+$/, "");
  const total = stat.size;

  // 1) Create resumable media container
  if (typeof onProgress === "function") onProgress({ phase: "container", loaded: 0, total });
  const createUrl = `${base}/${version}/${encodeURIComponent(cfg.igUserId)}/media`;
  const createRes = await fetchImpl(createUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildInstagramContainerParams({ accessToken: cfg.accessToken, caption, shareToFeed })),
  });
  const createPayload = await readJsonResponse(createRes);
  if (!createRes.ok) throw graphApiError("Instagram create container falló", createRes, createPayload);
  const containerId = createPayload.data?.id;
  if (!containerId) {
    throw new Error(`Instagram no devolvió container id: ${(createPayload.text || "").slice(0, 500)}`);
  }
  const uploadUrl = createPayload.data?.uri
    ? assertUploadUrl(createPayload.data.uri, containerId)
    : `https://rupload.facebook.com/ig-api-upload/${version}/${encodeURIComponent(String(containerId))}`;

  // 2) Upload local bytes
  if (typeof onProgress === "function") onProgress({ phase: "upload", loaded: 0, total });
  let uploadPayload;
  let uploadRes;
  if (fetchImpl && fetchImpl !== fetch) {
    uploadRes = await fetchImpl(uploadUrl, {
      method: "POST",
      headers: {
        Authorization: `OAuth ${cfg.accessToken}`,
        offset: "0",
        file_size: String(total),
        "Content-Type": "application/octet-stream",
        "Content-Length": String(total),
      },
      body: fs.readFileSync(filePath),
    });
    uploadPayload = await readJsonResponse(uploadRes);
    if (!uploadRes.ok) throw graphApiError("Instagram upload falló", uploadRes, uploadPayload);
  } else {
    uploadPayload = uploadWithCurl({ uploadUrl, accessToken: cfg.accessToken, filePath, total });
    uploadRes = { status: uploadPayload.status, ok: uploadPayload.ok };
    if (!uploadPayload.ok) throw graphApiError("Instagram upload falló", uploadRes, uploadPayload);
  }
  if (uploadPayload.data && uploadPayload.data.success === false) {
    throw graphApiError("Instagram upload rechazado", uploadRes, uploadPayload);
  }
  if (typeof onProgress === "function") onProgress({ phase: "upload", loaded: total, total });

  // 3) Poll container status until FINISHED
  let statusCode = null;
  let statusPayloadLast = null;
  for (let i = 0; i < maxPolls; i++) {
    if (typeof onProgress === "function") onProgress({ phase: "processing", loaded: i + 1, total: maxPolls });
    const statusUrl = `${base}/${version}/${encodeURIComponent(String(containerId))}?fields=status_code,status&access_token=${encodeURIComponent(cfg.accessToken)}`;
    const statusRes = await fetchImpl(statusUrl);
    const statusPayload = await readJsonResponse(statusRes);
    statusPayloadLast = statusPayload.data || null;
    if (!statusRes.ok) throw graphApiError("Instagram status falló", statusRes, statusPayload);
    statusCode = statusPayload.data?.status_code || null;
    if (statusCode === "FINISHED") break;
    if (statusCode === "ERROR" || statusCode === "EXPIRED") {
      throw new Error(`Instagram container ${containerId} en estado ${statusCode}: ${JSON.stringify(statusPayload.data || {})}`);
    }
    await sleep(pollIntervalMs);
  }
  if (statusCode !== "FINISHED") {
    throw new Error(`Instagram no terminó de procesar el contenedor ${containerId} (último estado: ${statusCode || "desconocido"}).`);
  }

  // 4) Publish
  if (typeof onProgress === "function") onProgress({ phase: "publish", loaded: 1, total: 1 });
  const publishUrl = `${base}/${version}/${encodeURIComponent(cfg.igUserId)}/media_publish`;
  const publishRes = await fetchImpl(publishUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ creation_id: String(containerId), access_token: cfg.accessToken }),
  });
  const publishPayload = await readJsonResponse(publishRes);
  if (!publishRes.ok) throw graphApiError("Instagram publish falló", publishRes, publishPayload);
  const mediaId = publishPayload.data?.id;
  if (!mediaId) {
    throw new Error(`Instagram no devolvió media id al publicar: ${(publishPayload.text || "").slice(0, 500)}`);
  }

  return {
    platform: "instagram",
    igUserId: cfg.igUserId,
    pageId: cfg.pageId,
    containerId: String(containerId),
    mediaId: String(mediaId),
    statusCode,
    caption: caption || "",
    uploadedAt: nowIso(),
    graphVersion: version,
    status: statusPayloadLast,
  };
}

export function buildInstagramReceipt({ result, slug, filePath, configPath, rootDir }) {
  return {
    ...result,
    slug,
    file: path.relative(rootDir, filePath),
    configPath: configPath ? path.relative(rootDir, configPath) : null,
  };
}

export function saveInstagramReceipt({ publishedDir, receipt }) {
  ensureDir(publishedDir);
  const receiptPath = path.join(publishedDir, "upload-instagram.json");
  writeJson(receiptPath, receipt);
  return receiptPath;
}
