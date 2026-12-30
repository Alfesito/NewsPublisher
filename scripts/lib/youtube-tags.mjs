import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");

const GENERIC_TAGS = new Set([
  "video", "videos", "reel", "reels", "short", "shorts", "viral", "trend", "trending",
  "noticia", "noticias", "news", "breaking", "breaking news", "actualidad", "hoy",
  "politica", "política", "espana", "españa", "mundo", "internacional", "nacional",
  "directo", "en directo", "ultima hora", "última hora", "entrevista", "declaraciones",
  "opinion", "opinión", "analisis", "análisis", "programa", "tv", "television", "televisión",
  "youtube", "facebook", "instagram", "tiktok",
]);

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 20 * 1024 * 1024, ...opts });
  if (res.error) throw res.error;
  return res;
}

function which(bin) {
  const res = run("bash", ["-lc", `command -v ${bin}`]);
  return res.status === 0 ? String(res.stdout || "").trim() : null;
}

function ytdlpCookiesArgs() {
  const cookies = process.env.YTDLP_COOKIES;
  if (cookies && fs.existsSync(cookies)) return ["--cookies", cookies];
  const fallback = path.join(ROOT, "secrets/youtube/cookies.txt");
  if (fs.existsSync(fallback)) return ["--cookies", fallback];
  return [];
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readJson(file, fallback = null) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}

export function normalizeTag(raw) {
  return String(raw || "")
    .replace(/^#+/, "")
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tagKey(raw) {
  return normalizeTag(raw)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isGenericViralTag(raw) {
  const k = tagKey(raw);
  if (!k) return true;
  if (GENERIC_TAGS.has(k)) return true;
  if (k.length < 3) return true;
  // tags de un solo token hiper-genérico corto
  if (!k.includes(" ") && k.length < 4) return true;
  return false;
}

export function sanitizeObservedTag(raw) {
  const tag = normalizeTag(raw);
  const k = tagKey(tag);
  if (!tag || !k) return null;
  if (tag.length > 60) return null;
  if (/[#\n,]/.test(tag)) return null;
  if (isGenericViralTag(tag)) return null;
  return { tag, key: k };
}

export function extractTagsFromVideoMeta(meta) {
  const tags = Array.isArray(meta?.tags) ? meta.tags : [];
  const out = [];
  const seen = new Set();
  for (const raw of tags) {
    const clean = sanitizeObservedTag(raw);
    if (!clean || seen.has(clean.key)) continue;
    seen.add(clean.key);
    out.push(clean.tag);
  }
  return out;
}

export function videoMetricScore(meta) {
  const views = Number(meta?.view_count || 0);
  const likes = Number(meta?.like_count || 0);
  const comments = Number(meta?.comment_count || 0);
  const viewsScore = Number.isFinite(views) && views > 0 ? Math.log10(views + 1) : 0;
  const likesScore = Number.isFinite(likes) && likes > 0 ? Math.log10(likes + 1) * 0.35 : 0;
  const commentsScore = Number.isFinite(comments) && comments > 0 ? Math.log10(comments + 1) * 0.2 : 0;
  return viewsScore + likesScore + commentsScore;
}

function cachePathForVideo(cacheDir, videoId) {
  const safe = String(videoId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 120) || "video";
  return path.join(cacheDir, `${safe}.json`);
}

function isFresh(file, ttlMs) {
  try {
    const st = fs.statSync(file);
    return (Date.now() - st.mtimeMs) < ttlMs;
  } catch {
    return false;
  }
}

export function fetchVideoDetailsSafe({ videoUrlOrId, ytdlp = "yt-dlp", cacheDir = null, ttlMs = 6 * 60 * 60 * 1000, logger = null }) {
  const id = String(videoUrlOrId || "").trim();
  if (!id) return null;
  const url = /^https?:\/\//i.test(id) ? id : `https://www.youtube.com/watch?v=${id}`;
  const videoIdMatch = url.match(/[?&]v=([^&]+)/) || url.match(/youtu\.be\/([^?&/]+)/) || url.match(/\/shorts\/([^?&/]+)/);
  const videoId = videoIdMatch ? videoIdMatch[1] : id;
  const cacheFile = cacheDir ? cachePathForVideo(cacheDir, videoId) : null;
  if (cacheFile && isFresh(cacheFile, ttlMs)) {
    const cached = readJson(cacheFile, null);
    if (cached && typeof cached === "object") return cached;
  }

  const ytdlpBin = which(ytdlp) ? ytdlp : (which("yt-dlp") || ytdlp);
  const args = [...ytdlpCookiesArgs(), "--dump-single-json", "--no-warnings", "--skip-download", url];
  const res = run(ytdlpBin, args);
  if (res.status !== 0) {
    const msg = String(res.stderr || res.stdout || "").trim().slice(0, 300);
    if (logger?.warn) logger.warn("No se pudieron obtener metadatos YouTube para tags", { url, error: msg });
    return null;
  }
  try {
    const data = JSON.parse(res.stdout);
    const slim = {
      id: String(data.id || videoId || ""),
      url: String(data.webpage_url || data.original_url || url),
      title: String(data.title || ""),
      channel: String(data.channel || data.uploader || ""),
      channelId: String(data.channel_id || ""),
      view_count: Number(data.view_count || 0) || 0,
      like_count: Number(data.like_count || 0) || 0,
      comment_count: Number(data.comment_count || 0) || 0,
      tags: Array.isArray(data.tags) ? data.tags.filter((t) => typeof t === "string").slice(0, 80) : [],
      categories: Array.isArray(data.categories) ? data.categories.filter((t) => typeof t === "string").slice(0, 20) : [],
      fetchedAt: new Date().toISOString(),
    };
    if (cacheFile) {
      try { writeJson(cacheFile, slim); } catch { /* noop */ }
    }
    return slim;
  } catch (err) {
    if (logger?.warn) logger.warn("JSON inválido de yt-dlp al obtener tags", { url, error: err.message });
    return null;
  }
}

function tokenizeContext(text) {
  return String(text || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3);
}

export function scoreTagRelevance(tag, context = {}) {
  const key = tagKey(tag);
  if (!key) return 0;
  const hay = tagKey([context.originalTitle, context.topicTitle, context.clipText, context.newsTema, context.description].filter(Boolean).join(" "));
  if (!hay) return 0;
  let score = 0;
  if (hay.includes(key)) score += 6; // frase/tag completo aparece
  const tagTokens = key.split(" ").filter((t) => t.length >= 3);
  const hayTokens = new Set(hay.split(" ").filter((t) => t.length >= 3));
  let hits = 0;
  for (const t of tagTokens) if (hayTokens.has(t)) hits++;
  if (tagTokens.length > 0) {
    const ratio = hits / tagTokens.length;
    if (ratio === 1) score += 3;
    else if (ratio >= 0.5) score += 1.5;
    else if (hits > 0) score += 0.5;
  }
  // bonus nombres propios / entidades (palabras capitalizadas en tag original)
  const raw = normalizeTag(tag);
  if (/[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}/.test(raw)) score += 0.5;
  return score;
}

export function buildTagPool(entries = [], context = {}) {
  const map = new Map();
  for (const entry of entries) {
    const tags = Array.isArray(entry?.tags) ? entry.tags : [];
    const source = String(entry?.source || "youtube");
    const metric = Number(entry?.metricScore || 0) || 0;
    const views = Number(entry?.view_count || entry?.views || 0) || 0;
    const videoId = String(entry?.videoId || entry?.id || "");
    for (const raw of tags) {
      const clean = sanitizeObservedTag(raw);
      if (!clean) continue;
      const prev = map.get(clean.key) || {
        tag: clean.tag,
        key: clean.key,
        frequency: 0,
        sources: new Set(),
        maxViews: 0,
        metricScore: 0,
        evidence: [],
      };
      prev.frequency += 1;
      prev.sources.add(source);
      if (views > prev.maxViews) prev.maxViews = views;
      if (metric > prev.metricScore) prev.metricScore = metric;
      // conservar la forma más legible (más larga / con mayúsculas originales) cuando empata
      if (clean.tag.length > prev.tag.length) prev.tag = clean.tag;
      if (prev.evidence.length < 5) prev.evidence.push({ source, videoId, views });
      // actualizar relevancia con mejor contexto
      map.set(clean.key, prev);
    }
  }

  const pool = Array.from(map.values()).map((item) => {
    const relevance = scoreTagRelevance(item.tag, context);
    const viral = (Math.log10(item.maxViews + 1) * 0.9) + (item.metricScore * 0.6) + (Math.min(item.frequency, 10) * 0.8);
    const sourceBonus = item.sources.has("source-video") ? 2.5 : 0;
    const score = viral + relevance + sourceBonus;
    return {
      tag: item.tag,
      key: item.key,
      frequency: item.frequency,
      sources: Array.from(item.sources),
      maxViews: item.maxViews,
      metricScore: Number(item.metricScore.toFixed(3)),
      relevance: Number(relevance.toFixed(3)),
      viralScore: Number(viral.toFixed(3)),
      score: Number(score.toFixed(3)),
    };
  });

  pool.sort((a, b) => b.score - a.score || b.maxViews - a.maxViews || b.frequency - a.frequency || a.tag.localeCompare(b.tag));
  return pool;
}

function hasContextSignal(context = {}) {
  const text = [context.originalTitle, context.topicTitle, context.clipText, context.newsTema, context.description]
    .filter(Boolean).join(" ").trim();
  return text.length >= 8;
}

export function selectTagsFromPool(pool = [], { limit = 12, minScore = 1.2, context = {} } = {}) {
  const out = [];
  const seen = new Set();
  const ctx = hasContextSignal(context);
  for (const item of Array.isArray(pool) ? pool : []) {
    if (!item || !item.key || seen.has(item.key)) continue;
    if (isGenericViralTag(item.tag)) continue;
    const relevance = Number(item.relevance || scoreTagRelevance(item.tag, context));
    const viral = Number(item.viralScore || 0);
    const sources = Array.isArray(item.sources) ? item.sources : [];
    const sourceOnly = sources.length > 0 && sources.every((s) => s === "source-video");

    // Regla: tag real/observado y relevante al contenido del clip/tema.
    // Evita contaminar con tags del vídeo fuente cuando el tema real es otro.
    let applicable;
    if (ctx) {
      // Con contexto: exigir relación real con el tema/clip/título.
      // Permite tags virales del nicho solo si también muestran relación.
      applicable = relevance >= 2
        || (relevance >= 1.5 && viral >= 1.5)
        || (relevance >= 1 && viral >= 3 && !sourceOnly);
    } else {
      // Sin contexto: fallback conservador al comportamiento previo.
      applicable = relevance >= 1.5 || (relevance >= 0.5 && viral >= 2.5) || (sourceOnly && relevance >= 0.5);
    }
    if (!applicable) continue;
    if (Number(item.score || 0) < minScore && !(sourceOnly && !ctx)) continue;
    seen.add(item.key);
    out.push(item.tag);
    if (out.length >= limit) break;
  }
  return out;
}

export function filterToObservedTags(tags = [], pool = []) {
  const allowed = new Set((Array.isArray(pool) ? pool : []).map((p) => String(p?.key || tagKey(p?.tag || p))).filter(Boolean));
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(tags) ? tags : []) {
    const clean = sanitizeObservedTag(raw);
    if (!clean || !allowed.has(clean.key) || seen.has(clean.key)) continue;
    seen.add(clean.key);
    out.push(clean.tag);
  }
  return out;
}

function readConfiguredChannels(configPath = path.join(ROOT, "config", "youtube-channels.json")) {
  const cfg = readJson(configPath, null);
  if (!cfg || !Array.isArray(cfg.channels)) return { configPath, channels: [], maxVideosPerChannel: 10 };
  const channels = cfg.channels
    .filter((c) => c && c.enabled !== false && c.url)
    .map((c) => ({ name: String(c.name || c.url), url: String(c.url) }));
  return {
    configPath,
    channels,
    maxVideosPerChannel: Number(cfg.maxVideosPerChannel || 10),
  };
}

function listChannelVideosLite({ channelUrl, limit = 10, ytdlp = "yt-dlp" }) {
  const args = [
    ...ytdlpCookiesArgs(),
    "--flat-playlist",
    "--dump-single-json",
    "--no-warnings",
    "--playlist-end", String(Math.max(1, limit)),
    channelUrl,
  ];
  const res = run(ytdlp, args);
  if (res.status !== 0) return [];
  try {
    const data = JSON.parse(res.stdout);
    const entries = Array.isArray(data.entries) ? data.entries : [];
    return entries.map((e) => ({
      id: String(e?.id || e?.url || "").trim(),
      url: e?.url && String(e.url).startsWith("http") ? String(e.url) : (e?.id ? `https://www.youtube.com/watch?v=${e.id}` : ""),
      title: String(e?.title || ""),
      view_count: Number(e?.view_count || 0) || 0,
      duration: Number(e?.duration || 0) || null,
    })).filter((v) => v.id || v.url);
  } catch {
    return [];
  }
}

export function collectViralTagEvidence({
  sourceVideoUrl = null,
  sourceVideoMeta = null,
  channels = null,
  configPath = path.join(ROOT, "config", "youtube-channels.json"),
  maxVideosPerChannel = null,
  topPerChannel = 5,
  cacheDir = path.join(ROOT, "reels", "work", "_cache", "youtube-tags"),
  context = {},
  logger = null,
} = {}) {
  const cfg = (!channels || !channels.length) ? readConfiguredChannels(configPath) : { channels, maxVideosPerChannel: maxVideosPerChannel || 10, configPath };
  const effectiveChannels = (channels && channels.length ? channels : cfg.channels).filter((c) => c && c.url);
  const perChannel = Number(maxVideosPerChannel || cfg.maxVideosPerChannel || 10);
  const limitPerChannel = Math.max(1, Math.min(perChannel, 15));
  const pickTop = Math.max(1, Math.min(Number(topPerChannel || 5), limitPerChannel));

  const entries = [];
  const sourceVideoId = String(sourceVideoMeta?.id || sourceVideoMeta?.videoId || "").trim();
  const sourceUrl = sourceVideoUrl || sourceVideoMeta?.url || sourceVideoMeta?.webpage_url || (sourceVideoId ? `https://www.youtube.com/watch?v=${sourceVideoId}` : null);

  // Fuente A: vídeo fuente
  let sourceMeta = sourceVideoMeta && Array.isArray(sourceVideoMeta.tags) ? sourceVideoMeta : null;
  if (!sourceMeta && sourceUrl) {
    sourceMeta = fetchVideoDetailsSafe({ videoUrlOrId: sourceUrl, cacheDir, logger });
  }
  if (sourceMeta) {
    entries.push({
      source: "source-video",
      videoId: sourceMeta.id,
      title: sourceMeta.title,
      view_count: sourceMeta.view_count,
      metricScore: videoMetricScore(sourceMeta) + 4, // prioridad al vídeo fuente
      tags: extractTagsFromVideoMeta(sourceMeta),
    });
  }

  // Fuente B: top vídeos recientes por rendimiento en canales configurados
  for (const channel of effectiveChannels) {
    const listed = listChannelVideosLite({ channelUrl: channel.url, limit: limitPerChannel });
    const ranked = listed
      .map((v) => ({ ...v, _metric: videoMetricScore(v) }))
      .sort((a, b) => b._metric - a._metric || (b.view_count || 0) - (a.view_count || 0))
      .slice(0, pickTop);

    for (const video of ranked) {
      const details = fetchVideoDetailsSafe({ videoUrlOrId: video.url || video.id, cacheDir, logger });
      const meta = details || video;
      const tags = extractTagsFromVideoMeta(meta);
      if (!tags.length) continue;
      entries.push({
        source: "channel-top",
        channel: channel.name,
        videoId: meta.id || video.id,
        title: meta.title || video.title,
        view_count: Number(meta.view_count || video.view_count || 0) || 0,
        metricScore: videoMetricScore(meta),
        tags,
      });
    }
  }

  const pool = buildTagPool(entries, context);
  return {
    sourceVideo: sourceMeta ? { id: sourceMeta.id, url: sourceMeta.url, title: sourceMeta.title, tagsCount: extractTagsFromVideoMeta(sourceMeta).length } : null,
    channels: effectiveChannels.map((c) => ({ name: c.name, url: c.url })),
    entriesCount: entries.length,
    pool,
  };
}

export function planViralTags({
  sourceVideoUrl = null,
  sourceVideoMeta = null,
  channels = null,
  configPath = path.join(ROOT, "config", "youtube-channels.json"),
  maxVideosPerChannel = 10,
  topPerChannel = 5,
  cacheDir = path.join(ROOT, "reels", "work", "_cache", "youtube-tags"),
  context = {},
  limit = 12,
  logger = null,
} = {}) {
  const evidence = collectViralTagEvidence({
    sourceVideoUrl,
    sourceVideoMeta,
    channels,
    configPath,
    maxVideosPerChannel,
    topPerChannel,
    cacheDir,
    context,
    logger,
  });
  const selected = selectTagsFromPool(evidence.pool, { limit, context });
  // hard guarantee: selected are observed
  const safeSelected = filterToObservedTags(selected, evidence.pool);
  return {
    ...evidence,
    selected: safeSelected,
    selectedKeys: safeSelected.map((t) => tagKey(t)),
  };
}
