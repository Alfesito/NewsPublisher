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

export function loadFacebookConfig({ configPath, env = process.env } = {}) {
  let fileCfg = {};
  if (configPath && exists(configPath)) {
    const raw = readJson(configPath);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error(`Formato inválido en ${configPath}: se esperaba un objeto JSON.`);
    }
    fileCfg = raw;
  }

  const pageId = pickString(
    env.FACEBOOK_PAGE_ID,
    fileCfg.page_id,
    fileCfg.pageId,
    fileCfg.id,
  );
  const accessToken = pickString(
    env.FACEBOOK_PAGE_ACCESS_TOKEN,
    fileCfg.page_access_token,
    fileCfg.pageAccessToken,
    fileCfg.access_token,
    fileCfg.accessToken,
    fileCfg.token,
    fileCfg.key,
  );
  const graphVersion = pickString(
    env.FACEBOOK_GRAPH_VERSION,
    fileCfg.graph_version,
    fileCfg.graphVersion,
    DEFAULT_GRAPH_VERSION,
  );
  const graphBase = pickString(
    env.FACEBOOK_GRAPH_BASE,
    fileCfg.graph_base,
    fileCfg.graphBase,
    DEFAULT_GRAPH_BASE,
  ).replace(/\/+$/, "");

  if (!pageId) {
    throw new Error(
      `Falta page_id de Facebook. Añádelo en ${configPath || "secrets/facebook/page.json"} (campo "page_id") o en FACEBOOK_PAGE_ID.`,
    );
  }
  if (!accessToken) {
    throw new Error(
      `Falta token de Facebook. Añádelo en ${configPath || "secrets/facebook/page.json"} (campo "page_access_token" o "key") o en FACEBOOK_PAGE_ACCESS_TOKEN.`,
    );
  }

  return {
    pageId,
    accessToken,
    graphVersion,
    graphBase,
    configPath: configPath || null,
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

function facebookApiError(prefix, res, payload) {
  const err = payload?.data?.error || payload?.error;
  if (err) {
    const parts = [prefix];
    if (err.message) parts.push(err.message);
    if (err.code != null) parts.push(`code=${err.code}`);
    if (err.error_subcode != null) parts.push(`subcode=${err.error_subcode}`);
    if (err.fbtrace_id) parts.push(`fbtrace_id=${err.fbtrace_id}`);
    return new Error(parts.join(": "));
  }
  const snippet = (payload?.text || "").trim().slice(0, 500);
  return new Error(`${prefix}: HTTP ${res.status}${snippet ? ` - ${snippet}` : ""}`);
}

function assertUploadUrl(url, videoId) {
  let parsed;
  try {
    parsed = new URL(String(url));
  } catch {
    throw new Error(`upload_url inválida devuelta por Facebook: ${String(url)}`);
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "rupload.facebook.com") {
    throw new Error(`upload_url inesperada (se esperaba https://rupload.facebook.com/...): ${parsed.origin}${parsed.pathname}`);
  }
  if (videoId && !parsed.pathname.includes(String(videoId))) {
    throw new Error(`upload_url no contiene el video_id esperado (${videoId}).`);
  }
  return parsed.toString();
}

export function buildFacebookReelStartParams({ accessToken }) {
  return {
    upload_phase: "start",
    access_token: accessToken,
  };
}

export function buildFacebookReelFinishParams({ accessToken, videoId, videoState = "DRAFT", title, description }) {
  const params = {
    upload_phase: "finish",
    access_token: accessToken,
    video_id: String(videoId),
    video_state: String(videoState || "DRAFT").toUpperCase(),
  };
  if (title && String(title).trim()) params.title = String(title).trim().slice(0, 255);
  if (description && String(description).trim()) params.description = String(description).trim().slice(0, 5000);
  return params;
}

export function normalizeFacebookVideoState(value) {
  const state = String(value || "DRAFT").trim().toUpperCase();
  const allowed = new Set(["DRAFT", "PUBLISHED", "SCHEDULED"]);
  if (!allowed.has(state)) {
    throw new Error(`--state inválido: "${value}". Usa DRAFT|PUBLISHED|SCHEDULED.`);
  }
  return state;
}

export async function uploadVideoToFacebookReel({
  configPath,
  filePath,
  title,
  description = "",
  videoState = "DRAFT",
  scheduledPublishTime = null,
  apiVersion,
  graphBase,
  onProgress,
  fetchImpl = fetch,
}) {
  if (!exists(filePath)) throw new Error(`No existe el archivo de vídeo: ${filePath}`);
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size === 0) throw new Error(`Archivo de vídeo inválido: ${filePath}`);

  const cfg = loadFacebookConfig({ configPath });
  const version = pickString(apiVersion, cfg.graphVersion, DEFAULT_GRAPH_VERSION);
  const base = pickString(graphBase, cfg.graphBase, DEFAULT_GRAPH_BASE).replace(/\/+$/, "");
  const state = normalizeFacebookVideoState(videoState);
  if (state === "SCHEDULED" && !scheduledPublishTime) {
    throw new Error('video_state=SCHEDULED requiere --scheduled-publish-time (timestamp unix).');
  }
  if (state !== "SCHEDULED" && scheduledPublishTime) {
    throw new Error('--scheduled-publish-time solo se puede usar con --state SCHEDULED.');
  }

  const endpoint = `${base}/${version}/${encodeURIComponent(cfg.pageId)}/video_reels`;

  // 1) Start upload session
  const startRes = await fetchImpl(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildFacebookReelStartParams({ accessToken: cfg.accessToken })),
  });
  const startPayload = await readJsonResponse(startRes);
  if (!startRes.ok) throw facebookApiError("Facebook start falló", startRes, startPayload);
  const videoId = startPayload.data?.video_id;
  const uploadUrl = startPayload.data?.upload_url;
  if (!videoId || !uploadUrl) {
    throw new Error(`Facebook start no devolvió video_id/upload_url: ${(startPayload.text || "").slice(0, 500)}`);
  }
  const safeUploadUrl = assertUploadUrl(uploadUrl, videoId);

  // 2) Upload local file bytes
  const total = stat.size;
  if (typeof onProgress === "function") onProgress({ phase: "upload", loaded: 0, total });
  let uploadPayload;
  let uploadRes;
  if (fetchImpl && fetchImpl !== fetch) {
    uploadRes = await fetchImpl(safeUploadUrl, {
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
    if (!uploadRes.ok) throw facebookApiError("Facebook upload falló", uploadRes, uploadPayload);
  } else {
    uploadPayload = uploadWithCurl({ uploadUrl: safeUploadUrl, accessToken: cfg.accessToken, filePath, total });
    uploadRes = { status: uploadPayload.status, ok: uploadPayload.ok };
    if (!uploadPayload.ok) throw facebookApiError("Facebook upload falló", uploadRes, uploadPayload);
  }
  if (uploadPayload.data && uploadPayload.data.success === false) {
    throw facebookApiError("Facebook upload rechazado", uploadRes, uploadPayload);
  }
  if (typeof onProgress === "function") onProgress({ phase: "upload", loaded: total, total });

  // 3) Finish / publish as draft
  const finishParams = buildFacebookReelFinishParams({
    accessToken: cfg.accessToken,
    videoId,
    videoState: state,
    title,
    description,
  });
  if (scheduledPublishTime) finishParams.scheduled_publish_time = Number(scheduledPublishTime);
  const finishRes = await fetchImpl(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(finishParams),
  });
  const finishPayload = await readJsonResponse(finishRes);
  if (!finishRes.ok) throw facebookApiError("Facebook finish falló", finishRes, finishPayload);
  if (finishPayload.data && finishPayload.data.success === false) {
    throw facebookApiError("Facebook finish rechazado", finishRes, finishPayload);
  }

  // 4) Best-effort status check (no token in result)
  let status = null;
  try {
    const statusUrl = `${base}/${version}/${encodeURIComponent(String(videoId))}?fields=status&access_token=${encodeURIComponent(cfg.accessToken)}`;
    const statusRes = await fetchImpl(statusUrl);
    const statusPayload = await readJsonResponse(statusRes);
    if (statusRes.ok) status = statusPayload.data?.status || statusPayload.data || null;
  } catch {
    // no bloquear por fallo de consulta de estado
  }

  return {
    platform: "facebook",
    pageId: cfg.pageId,
    videoId: String(videoId),
    postId: finishPayload.data?.post_id ? String(finishPayload.data.post_id) : null,
    videoState: state,
    success: Boolean(finishPayload.data?.success ?? true),
    title: title || null,
    uploadedAt: nowIso(),
    status,
    graphVersion: version,
  };
}

export function buildFacebookReceipt({ result, slug, filePath, configPath, rootDir, title, description, tags = [] }) {
  return {
    ...result,
    slug,
    file: path.relative(rootDir, filePath),
    title: title || result?.title || "",
    description: description || "",
    tags: Array.isArray(tags) ? tags : [],
    configPath: path.relative(rootDir, configPath),
  };
}

export function saveFacebookReceipt({ publishedDir, receipt }) {
  ensureDir(publishedDir);
  const receiptPath = path.join(publishedDir, "upload-facebook.json");
  writeJson(receiptPath, receipt);
  return receiptPath;
}
