import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createLogger } from "./logger.mjs";
import { acquireLock, createQueueStore, createStateStore } from "./state.mjs";
import { buildNewsIndex, loadNews, loadTitleGateTags, matchTagsInText, normalizeText } from "./news-tags.mjs";
import { fetchVideoDetails, isWithinLastHours, listChannelVideos, normalizeEntry, parseYyyymmdd } from "./youtube-discovery.mjs";
import { rankNewsForVideo } from "./relevance.mjs";
import { enqueueVideo, markQueueItem, nextQueued, queueSummary } from "./queue.mjs";
import { cleanOriginalTitle, isGenericPublishTitle } from "../../scripts/lib/reel-utils.mjs";
import { planViralTags, filterToObservedTags, tagKey, sanitizeObservedTag } from "../../scripts/lib/youtube-tags.mjs";
import { buildHashtags, selectHashtagsForDescription } from "../../scripts/lib/tags.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, "../..");

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }
function readJson(file, fallback = null) { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback; }
function writeJson(file, value) { ensureDir(path.dirname(file)); fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", "utf8"); }
function nowIso() { return new Date().toISOString(); }

function cleanupSlugArtifacts(slug, log = null) {
  const safe = String(slug || "").trim();
  if (!safe || safe.includes("/") || safe.includes("\\") || safe === "." || safe === "..") return [];
  const roots = ["incoming", "work", "published"].map((d) => path.join(ROOT, "reels", d));
  const removed = [];
  for (const root of roots) {
    const dir = path.join(root, safe);
    const rel = path.relative(root, dir);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) continue;
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
      removed.push(dir);
    }
  }
  if (removed.length && log) log.info("Carpetas limpiadas por descarte", { slug: safe, removed });
  return removed;
}

function slugify(input) {
  return String(input || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "noticia";
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd || ROOT,
    encoding: "utf8",
    stdio: opts.stdio || "pipe",
    env: { ...process.env, ...(opts.env || {}) },
    maxBuffer: 20 * 1024 * 1024,
  });
  if (res.error) throw res.error;
  return res;
}

function runOrThrow(cmd, args, opts = {}) {
  const res = run(cmd, args, opts);
  if (res.status !== 0) {
    const msg = (res.stderr || res.stdout || "").trim();
    throw new Error(`Falló: ${cmd} ${args.join(" ")}\n${msg}`);
  }
  return res;
}

export function loadConfig(configPath) {
  const cfg = readJson(configPath, null);
  if (!cfg || typeof cfg !== "object") throw new Error(`Config inválida: ${configPath}`);
  const channels = Array.isArray(cfg.channels) ? cfg.channels : [];
  const maxAgeHours = cfg.maxAgeHours === undefined ? 24 : Number(cfg.maxAgeHours);
  const maxDurationSeconds = cfg.maxDurationSeconds === undefined ? 300 : Number(cfg.maxDurationSeconds);
  const rawMinRelevanceScore = Number(cfg.minRelevanceScore);
  const publishTargetsRaw = Array.isArray(cfg.publishTargets) ? cfg.publishTargets : ["youtube"];
  const publishTargets = [...new Set(publishTargetsRaw.map((t) => String(t || "").trim().toLowerCase()).filter(Boolean))];
  return {
    version: cfg.version || 1,
    newsSourceUrl: cfg.newsSourceUrl || "https://raw.githubusercontent.com/Alfesito/ObjectiveView/refs/heads/main/data/analisis_noticias.json",
    titleTagsSourceUrl: cfg.titleTagsSourceUrl || "https://raw.githubusercontent.com/Alfesito/News_Intelligence/refs/heads/main/data/tags_top30.json",
    maxVideosPerChannel: Number(cfg.maxVideosPerChannel || 10),
    minRelevanceScore: Number.isFinite(rawMinRelevanceScore) ? Math.max(3, rawMinRelevanceScore) : 6,
    maxAgeHours: Number.isFinite(maxAgeHours) && maxAgeHours > 0 ? maxAgeHours : 24,
    maxDurationSeconds: Number.isFinite(maxDurationSeconds) && maxDurationSeconds > 0 ? maxDurationSeconds : 300,
    autoCompose: cfg.autoCompose !== false,
    publishTargets: publishTargets.length ? publishTargets : ["youtube"],
    channels: channels
      .map((c) => ({
        name: String(c.name || c.url || "canal").trim(),
        url: String(c.url || "").trim(),
        enabled: c.enabled !== false,
      }))
      .filter((c) => c.url),
  };
}

export function makeVideoSlug(video, news) {
  const date = parseYyyymmdd(video.publishedAt);
  const ymd = date ? date.slice(0, 10).replaceAll("-", "") : new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const channel = slugify(video.channel || "yt").slice(0, 20) || "yt";
  const id = slugify(video.videoId).slice(0, 20) || "video";
  const tema = slugify(news?.tema || video.title || "noticia").slice(0, 36) || "noticia";
  // Reserva espacio para sufijos de split ("-part-001" = 9 chars) para evitar truncado.
  return slugify(`auto-${ymd}-${channel}-${tema}-${id}`).slice(0, 71);
}

// buildHashtags se importa de scripts/lib/tags.mjs (fuente única).

export function buildPublishMeta({ news, video, observedTags = null, tagsPlan = null }) {
  const tema = String(news.tema || "").trim();
  const contexto = String(news.contexto || "").trim();
  const newsUrl = news.url || null;

  // Tags para descripción/publicación: SOLO reales/observados en YouTube + marca.
  // Nunca inventar tags a partir de la noticia.
  const finalTags = [];
  const seen = new Set();
  const push = (raw, { allowBrand = false } = {}) => {
    const value = String(raw || "").trim();
    const key = tagKey(value) || value.toLowerCase();
    if (!value || !key || seen.has(key)) return;
    if (!allowBrand) {
      const clean = sanitizeObservedTag(value);
      if (!clean) return;
      if (seen.has(clean.key)) return;
      seen.add(clean.key);
      finalTags.push(clean.tag);
      return;
    }
    seen.add(key);
    finalTags.push(value);
  };
  push("El Panoramax", { allowBrand: true });
  const observedList = Array.isArray(observedTags)
    ? observedTags
    : (Array.isArray(video?.observedTags) ? video.observedTags : (Array.isArray(video?.tags) ? video.tags : []));
  for (const t of observedList) push(t);
  const tags = finalTags.slice(0, 30);
  // Descripción: pocos hashtags relevantes (marca + top). Metadata YouTube usa `tags` completo.
  const hashtags = selectHashtagsForDescription(tags, { max: 6, brand: "El Panoramax" });
  const lines = [];
  if (contexto) lines.push(contexto);
  if (newsUrl) {
    if (lines.length) lines.push("");
    lines.push(`Análisis relacionado: ${newsUrl}`);
  }
  if (lines.length) lines.push("");
  lines.push("Editado con El Panoramax.");
  if (hashtags.length) {
    lines.push("");
    lines.push(hashtags.join(" "));
  }
  // Regla: el título parte del título original del vídeo (lo presentado). El tema es contexto.
  const originalTitle = cleanOriginalTitle(video?.title || "", 100);
  const title = originalTitle || tema || "Reel";
  return {
    version: 1,
    title,
    titleSource: originalTitle ? "original-video-title" : (tema ? "news-topic" : "fallback"),
    originalVideoTitle: originalTitle || "",
    description: lines.join("\n").trim(),
    tema,
    newsId: news.id || null,
    newsUrl,
    newsAnalyzedAt: news.analyzedAt || null,
    newsRecencyTimestamp: news.recencyTimestamp || 0,
    sourceVideoUrl: video.url,
    sourceChannel: video.channel || null,
    tags,
    descriptionHashtags: hashtags,
    tagsSource: Array.isArray(observedTags) ? "youtube-observed" : "brand-only",
    tagsObservedAt: Array.isArray(observedTags) ? nowIso() : null,
    tagsPlan: tagsPlan || null,
    generatedAt: nowIso(),
  };
}

function newsContextPayload({ news, match, video }) {
  return {
    version: 1,
    matchedAt: nowIso(),
    video: {
      videoId: video.videoId,
      url: video.url,
      title: video.title,
      channel: video.channel,
      channelUrl: video.channelUrl,
      publishedAt: video.publishedAt,
      duration: video.duration,
    },
    news: {
      id: news.id,
      tema: news.tema,
      url: news.url,
      tags_noticias: news.tags,
      contexto: news.contexto,
      analyzedAt: news.analyzedAt || null,
      recencyTimestamp: news.recencyTimestamp || 0,
    },
    match: {
      score: match.score,
      matchedTags: match.matchedTags,
      temaHits: match.temaHits,
      ambiguous: Boolean(match.ambiguous),
      ranked: (match.ranked || []).map((r) => ({ id: r.newsId, tema: r.tema, score: r.score })),
    },
  };
}

function computeObservedTagsForVideo({ video, cfg = null, logger = null, context = {} } = {}) {
  try {
    const plan = planViralTags({
      sourceVideoUrl: video?.url || null,
      sourceVideoMeta: video || null,
      configPath: cfg?.__configPath || path.join(ROOT, "config", "youtube-channels.json"),
      maxVideosPerChannel: Number(cfg?.maxVideosPerChannel || 10),
      topPerChannel: 5,
      cacheDir: path.join(ROOT, "reels", "work", "_cache", "youtube-tags"),
      context: {
        originalTitle: String(video?.title || ""),
        topicTitle: String(context?.tema || newsTemaFromContext(context) || ""),
        newsTema: String(context?.tema || ""),
        clipText: String(context?.clipText || ""),
        description: String(video?.description || ""),
      },
      limit: 12,
      logger,
    });
    return {
      tags: Array.isArray(plan.selected) ? plan.selected : [],
      plan: {
        sourceVideo: plan.sourceVideo || null,
        channels: (plan.channels || []).slice(0, 10),
        poolSize: (plan.pool || []).length,
        entriesCount: plan.entriesCount || 0,
        selected: plan.selected || [],
      },
    };
  } catch (err) {
    if (logger?.warn) logger.warn("No se pudieron calcular tags virales observados (fallback seguro)", { videoId: video?.videoId, error: err.message });
    return { tags: [], plan: null, error: err.message };
  }
}

function newsTemaFromContext(context) {
  return String(context?.newsTema || context?.news?.tema || "");
}

function writeNewsArtifacts({ slug, news, video, match, cfg = null, logger = null, clipText = "" }) {
  const workDir = path.join(ROOT, "reels", "work", slug);
  const incomingDir = path.join(ROOT, "reels", "incoming", slug);
  ensureDir(workDir);
  ensureDir(incomingDir);

  const publishMetaPath = path.join(workDir, "publish-meta.json");
  const existingMeta = readJson(publishMetaPath, null);
  const observed = computeObservedTagsForVideo({ video, cfg, logger, context: { tema: news?.tema || "", newsTema: news?.tema || "", clipText } });
  const publishMeta = buildPublishMeta({ news, video, observedTags: observed.tags, tagsPlan: observed.plan });
  // Preservar título ya bueno (manual o derivado del original/clip). No preservar tema/slug genérico.
  const existingTitle = String(existingMeta?.title || "").trim();
  const existingIsGeneric = isGenericPublishTitle(existingTitle, { topicTitle: news.tema || "", slug });
  const existingIsOriginalBased = String(existingMeta?.titleSource || "").startsWith("original-video-title") || String(existingMeta?.titleSource || "") === "ai" || String(existingMeta?.titleSource || "") === "edl";
  if (existingTitle && !existingIsGeneric && existingIsOriginalBased) {
    publishMeta.title = existingTitle;
    if (existingMeta?.titleSource) publishMeta.titleSource = existingMeta.titleSource;
    if (existingMeta?.titleDerivedAt) publishMeta.titleDerivedAt = existingMeta.titleDerivedAt;
    if (existingMeta?.titleDerivation) publishMeta.titleDerivation = existingMeta.titleDerivation;
  }
  // Preservar tags manuales/previos SOLO si no pudimos observar nuevos y los previos ya eran observados.
  if ((!observed.tags || observed.tags.length === 0) && Array.isArray(existingMeta?.tagsObserved) && existingMeta.tagsObserved.length) {
    const merged = ["El Panoramax", ...existingMeta.tagsObserved.map((tag) => String(tag).trim()).filter(Boolean)];
    const seen = new Set();
    publishMeta.tags = merged.filter((t) => {
      const k = tagKey(t) || String(t).toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    }).slice(0, 30);
    publishMeta.tagsSource = existingMeta.tagsSource || "youtube-observed";
    publishMeta.tagsObserved = existingMeta.tagsObserved;
    publishMeta.tagsPlan = existingMeta.tagsPlan || publishMeta.tagsPlan;
  }
  const context = newsContextPayload({ news, match, video });
  writeJson(path.join(workDir, "news-context.json"), context);
  writeJson(publishMetaPath, publishMeta);

  const briefPath = path.join(incomingDir, "brief.md");
  const brief = [
    "# Brief",
    "",
    `- Tema: ${news.tema}`,
    `- Fuente vídeo: ${video.url}`,
    `- Canal: ${video.channel || video.channelUrl || ""}`,
    `- Noticia relacionada: ${news.url || "(sin URL)"}`,
    `- Coincidencias: ${(match.matchedTags || []).map((t) => t.tag).join(", ") || "(sin etiquetas)"}`,
    "",
    "## Contexto (analisis_noticias.json)",
    "",
    news.contexto || "(sin contexto)",
    "",
  ].join("\n");
  fs.writeFileSync(briefPath, brief, "utf8");

  // Patch EDL if exists: keep editorial quote but set title metadata context.
  const edlPath = path.join(workDir, "edit-decision-list.json");
  const edl = readJson(edlPath, null);
  if (edl && Array.isArray(edl.clips)) {
    edl.news = {
      id: news.id,
      tema: news.tema,
      url: news.url,
      contexto: news.contexto,
      analyzedAt: news.analyzedAt || null,
      recencyTimestamp: news.recencyTimestamp || 0,
      matchedTags: (match.matchedTags || []).map((t) => t.tag),
      score: match.score,
    };
    // Regla: título parte del original del vídeo (lo presentado). Tema = contexto, no título.
    const currentTitle = String(edl.projectTitle || "").trim();
    const preferredTitle = String(publishMeta.title || "").trim();
    if (!currentTitle || isGenericPublishTitle(currentTitle, { topicTitle: news.tema || "", slug })) {
      edl.projectTitle = preferredTitle || currentTitle;
      edl.projectTitleSource = publishMeta.titleSource || edl.projectTitleSource;
    }
    edl.projectDescription = publishMeta.description;
    writeJson(edlPath, edl);
  }

  return { publishMetaPath: path.join(workDir, "publish-meta.json"), contextPath: path.join(workDir, "news-context.json") };
}

function loadTranscriptText(slug) {
  const transcriptPath = path.join(ROOT, "reels", "work", slug, "transcript.json");
  const raw = readJson(transcriptPath, null);
  if (!raw) return "";
  if (raw.error) return "";
  const words = Array.isArray(raw) ? raw : Array.isArray(raw.words) ? raw.words : Array.isArray(raw.segments) ? raw.segments : [];
  return words.map((w) => String(w.text || "")).join(" ").replace(/\s+/g, " ").trim().slice(0, 20000);
}

function shouldIgnoreVideo(video, state) {
  const prev = state.videos[video.videoId];
  if (!prev) return false;
  if (["processed", "ignored", "needs_review", "queued", "processing"].includes(prev.status)) return true;
  return false;
}

function summarizeCandidates(ranked, limit = 5) {
  return (Array.isArray(ranked) ? ranked : []).slice(0, limit).map((c) => ({
    newsId: c?.news?.id || c?.newsId || null,
    tema: c?.news?.tema || c?.tema || null,
    url: c?.news?.url || null,
    score: c?.score ?? null,
    nonGenericMatchCount: c?.nonGenericMatchCount ?? 0,
    strongMatchCount: c?.strongMatchCount ?? 0,
    anchorInTitleOrDesc: c?.anchorInTitleOrDesc ?? false,
    matchedTags: Array.isArray(c?.matchedTags)
      ? c.matchedTags.slice(0, 12).map((t) => (t && typeof t === "object"
        ? { tag: t.tag, score: t.score, inTitle: !!t.inTitle, inDesc: !!t.inDesc }
        : t))
      : [],
  }));
}

export async function discoverAndQueue(opts) {
  const {
    configPath,
    statePath,
    queuePath,
    log,
    dryRun = false,
    newsFile = null,
    titleTagsFile = null,
    maxVideosPerChannel,
  } = opts;

  const cfg = loadConfig(configPath);
  const stateStore = createStateStore(statePath);
  const queueStore = createQueueStore(queuePath);
  const state = stateStore.load();
  const queue = queueStore.load();

  log.info("Cargando analisis_noticias.json", { url: cfg.newsSourceUrl, file: newsFile || null });
  const newsItems = await loadNews({ url: cfg.newsSourceUrl, file: newsFile || undefined });
  const newsIndex = buildNewsIndex(newsItems);
  log.info("Noticias cargadas", { count: newsItems.length, tags: newsIndex.reduce((a, n) => a + n.tagNorms.length, 0) });

  log.info("Cargando tags de filtro título/descripción (top30)", { url: cfg.titleTagsSourceUrl, file: titleTagsFile || null });
  const titleGateTags = await loadTitleGateTags({ url: cfg.titleTagsSourceUrl, file: titleTagsFile || undefined });
  log.info("Tags de filtro cargados", { count: titleGateTags.length });

  const enabledChannels = cfg.channels.filter((c) => c.enabled);
  if (!enabledChannels.length) {
    log.warn("No hay canales habilitados en la configuración");
    return { state, queue, discovered: [], enqueued: [] };
  }

  const discovered = [];
  const enqueued = [];
  const limit = Number(maxVideosPerChannel || cfg.maxVideosPerChannel || 10);

  for (const channel of enabledChannels) {
    log.info("Consultando canal", { name: channel.name, url: channel.url, limit });
    let videos;
    try {
      videos = listChannelVideos({ channelUrl: channel.url, limit });
    } catch (err) {
      log.error("Error listando canal", { channel: channel.url, error: err.message });
      continue;
    }
    log.info("Vídeos encontrados", { channel: channel.name, count: videos.length });

    for (const video of videos) {
      discovered.push({ channel: channel.name, ...video });
      if (shouldIgnoreVideo(video, state)) {
        continue;
      }

      let videoMeta = video;
      let detailsFetched = false;

      const gateOpts = { allowGeneric: false, minScore: 2 };
      const titleText = String(videoMeta.title || "").trim();
      const titleTagMatches = titleText ? matchTagsInText(titleText, titleGateTags, gateOpts) : [];
      let descTagMatches = [];
      if (videoMeta.description) {
        descTagMatches = matchTagsInText(String(videoMeta.description), titleGateTags, gateOpts);
      }

      let gateMatchedTags = [...new Set([...titleTagMatches, ...descTagMatches].map((m) => m.raw).filter(Boolean))];
      let gateMatchSource = [titleTagMatches.length ? "title" : null, descTagMatches.length ? "description" : null].filter(Boolean);

      // Si no hay match y no teníamos descripción, obtener detalles para precheck por descripción.
      if (gateMatchedTags.length === 0 && !videoMeta.description) {
        try {
          const details = fetchVideoDetails({ videoUrl: video.url });
          const enriched = normalizeEntry(details, channel.url);
          videoMeta = { ...videoMeta, ...enriched, title: enriched.title || videoMeta.title, description: enriched.description || videoMeta.description };
          detailsFetched = true;
          descTagMatches = videoMeta.description ? matchTagsInText(String(videoMeta.description), titleGateTags, gateOpts) : [];
          gateMatchedTags = [...new Set([...titleTagMatches, ...descTagMatches].map((m) => m.raw).filter(Boolean))];
          gateMatchSource = [titleTagMatches.length ? "title" : null, descTagMatches.length ? "description" : null].filter(Boolean);
        } catch (err) {
          log.warn("No se pudo obtener detalles para precheck de tags; se continúa con lo disponible", { videoId: video.videoId, url: video.url, error: err.message });
        }
      }

      if (gateMatchedTags.length === 0) {
        state.videos[videoMeta.videoId] = {
          videoId: videoMeta.videoId,
          url: videoMeta.url,
          title: videoMeta.title || video.title,
          channel: channel.name,
          channelUrl: channel.url,
          publishedAt: videoMeta.publishedAt || video.publishedAt,
          publishedAtPrecision: videoMeta.publishedAtPrecision || "unknown",
          seenAt: nowIso(),
          status: "ignored",
          reason: "sin-tag-top30-en-titulo-o-descripcion",
          titleTagGate: { matched: [], source: cfg.titleTagsSourceUrl, checked: ["title", "description"] },
        };
        log.info("Vídeo ignorado (sin tag top30 en título/descripción)", { videoId: videoMeta.videoId, title: videoMeta.title || video.title });
        continue;
      }

      // Asegurar timestamp preciso para la regla de 24h.
      if (!detailsFetched && videoMeta.publishedAtPrecision !== "timestamp") {
        try {
          const details = fetchVideoDetails({ videoUrl: video.url });
          const enriched = normalizeEntry(details, channel.url);
          videoMeta = { ...videoMeta, ...enriched, title: enriched.title || videoMeta.title, description: enriched.description || videoMeta.description };
          detailsFetched = true;
        } catch (err) {
          log.warn("No se pudo obtener timestamp preciso del vídeo; se aplica regla conservadora", { videoId: video.videoId, url: video.url, error: err.message });
        }
      }

      // Asegurar duración para la regla < maxDurationSeconds.
      if (!detailsFetched && !Number.isFinite(Number(videoMeta.duration))) {
        try {
          const details = fetchVideoDetails({ videoUrl: video.url });
          const enriched = normalizeEntry(details, channel.url);
          videoMeta = { ...videoMeta, ...enriched, title: enriched.title || videoMeta.title, description: enriched.description || videoMeta.description };
          detailsFetched = true;
        } catch (err) {
          log.warn("No se pudo obtener duración del vídeo; se aplicará regla conservadora (omitir)", { videoId: video.videoId, url: video.url, error: err.message });
        }
      }

      const freshness = isWithinLastHours(videoMeta.publishedAt, cfg.maxAgeHours, new Date());
      const baseState = {
        videoId: videoMeta.videoId,
        url: videoMeta.url,
        title: videoMeta.title,
        channel: channel.name,
        channelUrl: channel.url,
        publishedAt: videoMeta.publishedAt,
        publishedAtPrecision: videoMeta.publishedAtPrecision || "unknown",
        seenAt: nowIso(),
        titleTagHits: gateMatchedTags,
        titleTagMatchSource: gateMatchSource,
      };

      const durationSec = Number(videoMeta.duration);
      const maxDurationSeconds = Number(cfg.maxDurationSeconds);
      if (!Number.isFinite(durationSec) || durationSec <= 0) {
        state.videos[videoMeta.videoId] = { ...baseState, status: "ignored", reason: "duration-unknown", duration: videoMeta.duration ?? null, maxDurationSeconds };
        log.info("Vídeo ignorado por duración desconocida", { videoId: videoMeta.videoId, title: videoMeta.title, duration: videoMeta.duration, maxDurationSeconds });
        continue;
      }
      if (durationSec >= maxDurationSeconds) {
        state.videos[videoMeta.videoId] = { ...baseState, status: "ignored", reason: "duration-over-max", duration: durationSec, maxDurationSeconds };
        log.info("Vídeo ignorado por duración (>= límite)", { videoId: videoMeta.videoId, title: videoMeta.title, duration: durationSec, maxDurationSeconds });
        continue;
      }

      if (!freshness.ok) {
        const reason = freshness.reason === "missing-published-at" ? "missing-published-at" : "older-than-24h";
        state.videos[videoMeta.videoId] = { ...baseState, status: "ignored", reason, maxAgeHours: cfg.maxAgeHours, ageMs: freshness.ageMs ?? null };
        log.info("Vídeo ignorado por antigüedad (>24h o fecha no verificable)", { videoId: videoMeta.videoId, title: videoMeta.title, publishedAt: videoMeta.publishedAt, precision: videoMeta.publishedAtPrecision });
        continue;
      }

      const match = rankNewsForVideo(videoMeta, newsIndex, { minScore: cfg.minRelevanceScore });

      if (!match.best) {
        const borderline = match.borderlineBest;
        if (borderline) {
          state.videos[videoMeta.videoId] = {
            ...baseState,
            status: "needs_review",
            reason: "evidencia-insuficiente",
            score: borderline.score,
            candidates: summarizeCandidates(match.ranked, 5),
            matchedTags: (borderline.matchedTags || []).map((t) => t.tag),
          };
          log.warn("Vídeo requiere revisión (score sin evidencia suficiente)", { videoId: videoMeta.videoId, title: videoMeta.title, tema: borderline.tema, score: borderline.score, anchorInTitleOrDesc: borderline.anchorInTitleOrDesc, nonGeneric: borderline.nonGenericMatchCount });
        } else {
          state.videos[videoMeta.videoId] = { ...baseState, status: "ignored", reason: "sin-coincidencias-tags" };
          log.info("Vídeo ignorado (sin coincidencias)", { videoId: videoMeta.videoId, title: videoMeta.title });
        }
        continue;
      }

      if (match.ambiguous) {
        state.videos[videoMeta.videoId] = {
          ...baseState,
          status: "needs_review",
          reason: "coincidencia-ambigua",
          score: match.best.score,
          candidates: summarizeCandidates(match.ranked, 5),
          matchedTags: (match.best.matchedTags || []).map((t) => t.tag),
        };
        log.warn("Vídeo requiere revisión (coincidencia ambigua)", { videoId: videoMeta.videoId, title: videoMeta.title, best: match.best.tema, second: match.second?.tema || null, score: match.best.score });
        continue;
      }

      const slug = makeVideoSlug(videoMeta, match.best.news);
      const queueItem = {
        videoId: videoMeta.videoId,
        url: videoMeta.url,
        title: videoMeta.title,
        description: videoMeta.description || "",
        channel: channel.name,
        channelUrl: channel.url,
        publishedAt: videoMeta.publishedAt,
        publishedAtPrecision: videoMeta.publishedAtPrecision || "unknown",
        duration: videoMeta.duration,
        slug,
        newsId: match.best.news.id,
        newsTema: match.best.news.tema,
        newsUrl: match.best.news.url,
        score: match.best.score,
        matchedTags: (match.best.matchedTags || []).map((t) => t.tag),
      };

      state.videos[videoMeta.videoId] = {
        ...baseState,
        status: "queued",
        slug,
        newsId: match.best.news.id,
        newsTema: match.best.news.tema,
        score: match.best.score,
        matchedTags: queueItem.matchedTags,
      };

      const { created } = enqueueVideo(queue, queueItem);
      if (created) {
        enqueued.push(queueItem);
        log.info("Vídeo encolado (FIFO)", { videoId: videoMeta.videoId, slug, tema: match.best.news.tema, score: match.best.score });
      }
    }
  }

  if (!dryRun) {
    stateStore.save(state);
    queueStore.save(queue);
  } else {
    log.info("Dry-run: no se guarda state/queue");
  }

  return { state, queue, discovered, enqueued, config: cfg, newsIndex };
}

function reelCmd(args, { stdio = "pipe", tee = true } = {}) {
  const res = run(process.execPath, [path.join(ROOT, "scripts", "reel.mjs"), ...args], { stdio });
  if (tee && stdio !== "inherit") {
    if (res.stdout) process.stdout.write(res.stdout);
    if (res.stderr) process.stderr.write(res.stderr);
  }
  return res;
}

function reelCmdOrThrow(args, opts) {
  const res = reelCmd(args, opts);
  if (res.status !== 0) {
    const msg = ((res.stderr || "") + "\n" + (res.stdout || "")).trim();
    throw new Error(`reel.mjs ${args.join(" ")} falló${msg ? `\n${msg}` : ""}`);
  }
  return res;
}

function isTransientIngestError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  return [
    "sign in to confirm you’re not a bot",
    "sign in to confirm you're not a bot",
    "http error 429",
    "http error 5",
    "timed out",
    "timeout",
    "temporarily unavailable",
    "connection reset",
    "connection refused",
    "network is unreachable",
    "unable to download webpage",
    "transport error",
    "ssl",
    "eai_again",
    "enotfound",
    "econnreset",
    "etimedout",
    "etarget",
    "enobufs",
    "no matching version found for hyperframes@",
    "npm error notarget",
    "econnaborted",
    "socket hang up",
    "spawn sync",
  ].some((p) => msg.includes(p));
}

function exists(p) { return fs.existsSync(p); }

function hasSceneChanges(slug) {
  const scenes = readJson(path.join(ROOT, "reels", "work", slug, "scenes.json"), null);
  const changes = Array.isArray(scenes?.changes) ? scenes.changes : [];
  return changes.length > 0;
}

function readEdl(slug) {
  return readJson(path.join(ROOT, "reels", "work", slug, "edit-decision-list.json"), null);
}

function writeEdl(slug, edl) {
  writeJson(path.join(ROOT, "reels", "work", slug, "edit-decision-list.json"), edl);
}

function ensureNewsOnEdl(slug, news, video, match, { cfg = null, logger = null, clipText = "" } = {}) {
  const edl = readEdl(slug);
  if (!edl) return;
  const observed = computeObservedTagsForVideo({ video, cfg, logger, context: { tema: news?.tema || "", newsTema: news?.tema || "", clipText } });
  const publishMeta = buildPublishMeta({ news, video, observedTags: observed.tags, tagsPlan: observed.plan });
  edl.news = {
    id: news.id,
    tema: news.tema,
      url: news.url,
      contexto: news.contexto,
      analyzedAt: news.analyzedAt || null,
      recencyTimestamp: news.recencyTimestamp || 0,
      matchedTags: (match.matchedTags || []).map((t) => t.tag),
    score: match.score,
  };
  // Regla: el título parte del original del vídeo (lo presentado). El tema es contexto.
  edl.projectTitle = publishMeta.title;
  edl.projectTitleSource = publishMeta.titleSource;
  edl.projectDescription = publishMeta.description;
  // Solo rellenar títulos/headlines vacíos o genéricos; nunca forzar el tema de la noticia.
  if (Array.isArray(edl.clips)) {
    edl.clips = edl.clips.map((clip) => {
      const title = String(clip.title || "").trim();
      const headline = String(clip.headline || "").trim();
      const titleGeneric = !title || isGenericPublishTitle(title, { topicTitle: news.tema || "", slug });
      const headlineGeneric = !headline || isGenericPublishTitle(headline, { topicTitle: news.tema || "", slug });
      const fallback = cleanOriginalTitle(video?.title || "", 100) || publishMeta.title;
      return {
        ...clip,
        title: titleGeneric ? fallback : clip.title,
        headline: headlineGeneric ? fallback : clip.headline,
      };
    });
  }
  writeEdl(slug, edl);
}

function loadTranscriptWords(slug) {
  const transcriptPath = path.join(ROOT, "reels", "work", slug, "transcript.json");
  const raw = readJson(transcriptPath, null);
  if (!raw || raw.error) return [];
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw.words)) return raw.words;
  if (Array.isArray(raw.segments)) return raw.segments;
  return [];
}

function transcriptTextForRange(words, start, end) {
  return (words || [])
    .filter((w) => Number(w.end) > start && Number(w.start) < end)
    .map((w) => String(w.text || ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function scorePartImportance({ text, duration, news, match }) {
  const norm = normalizeText(text);
  const tokens = norm.split(" ").filter(Boolean);
  let score = 0;

  // Substance / length
  if (tokens.length >= 12) score += 2;
  if (tokens.length >= 25) score += 2;
  if (tokens.length >= 50) score += 1;
  if (tokens.length < 6) score -= 4;

  // Duration sweet spot (prefer 15-75s, acceptable up to 120)
  if (duration >= 15 && duration <= 75) score += 3;
  else if (duration >= 8 && duration <= 120) score += 1;
  else score -= 3;

  // Relevance to matched news
  const matchedTags = Array.isArray(match?.matchedTags) ? match.matchedTags : [];
  for (const t of matchedTags) {
    const tag = typeof t === "string" ? t : t.tag;
    const ntag = normalizeText(tag);
    if (ntag && ntag.length >= 3 && norm.includes(ntag)) score += 3;
  }
  const temaTokens = String(news?.tema || "").split(/\s+/).map((t) => normalizeText(t)).filter((t) => t.length >= 4);
  for (const t of temaTokens) {
    if (norm.includes(t)) score += 1;
  }

  // Signal words / informative content
  const signals = ["anuncia", "acusa", "denuncia", "dimite", "rechaza", "aprueba", "investiga", "detenido", "cierra", "prohibe", "sube", "baja", "crisis", "guerra", "acuerdo", "ilegal", "fraude", "corrup", "mentira", "verdad", "millones", "euros"]; 
  for (const s of signals) if (norm.includes(s)) score += 0.5;

  // Penalize likely non-content
  if (/\b(gracias|buenos dias|buenas tardes|suscribete|dale like)\b/.test(norm)) score -= 2;
  if (tokens.length > 0 && tokens.length < 10) score -= 2;

  return Number(score.toFixed(2));
}

function curateSplitParts({ baseSlug, parts, news, match }) {
  const baseWork = path.join(ROOT, "reels", "work", baseSlug);
  const transcriptWords = loadTranscriptWords(baseSlug);
  const scored = [];

  for (const part of parts) {
    const partSlug = part?.slug;
    if (!partSlug) continue;
    const edl = readEdl(partSlug);
    const clip = (edl?.clips || []).find((c) => c.selected) || (edl?.clips || [])[0] || {};
    const start = Number(clip.start ?? part.start ?? 0);
    const end = Number(clip.end ?? part.end ?? 0);
    const duration = Math.max(0, end - start);
    const text = transcriptTextForRange(transcriptWords, start, end) || String(clip.quote || "");
    const importance = scorePartImportance({ text, duration, news, match });
    scored.push({
      slug: partSlug,
      start, end, duration,
      importance,
      textPreview: text.slice(0, 180),
      reason: [],
    });
  }

  scored.sort((a, b) => b.importance - a.importance || b.duration - a.duration || a.start - b.start);
  const best = scored[0] || null;
  for (const item of scored) {
    const selected = Boolean(best && item.slug === best.slug);
    item.selected = selected;
    item.reason.push(selected ? "Seleccionada automáticamente: mayor relevancia/sustancia para la noticia." : "Descartada automáticamente: menos relevante o redundante frente a la parte seleccionada.");
    const edl = readEdl(item.slug);
    if (edl && Array.isArray(edl.clips)) {
      edl.clips = edl.clips.map((c, idx) => ({ ...c, selected: selected && idx === 0 }));
      edl.curation = { auto: true, selected: selected, importance: item.importance, reason: item.reason[0], curatedAt: nowIso() };
      writeEdl(item.slug, edl);
    }
  }

  const report = {
    version: 1,
    baseSlug,
    curatedAt: nowIso(),
    policy: "Seleccionar automáticamente la parte más importante; descartar prescindibles/redundantes.",
    selectedSlug: best?.slug || null,
    parts: scored,
  };
  writeJson(path.join(baseWork, "curation.json"), report);
  return report;
}

export async function processQueue(opts) {
  const {
    configPath,
    statePath,
    queuePath,
    log,
    dryRun = false,
    limit = 1,
    newsFile = null,
    publish = false,
    approveVideo = "",
    approveUpload = "",
    privacy = "private",
    facebookState = "DRAFT",
  } = opts;
  const exportVideo = Boolean(opts.exportVideo) || publish;

  const cfg = loadConfig(configPath);
  const stateStore = createStateStore(statePath);
  const queueStore = createQueueStore(queuePath);
  const state = stateStore.load();
  const queue = queueStore.load();

  const newsItems = await loadNews({ url: cfg.newsSourceUrl, file: newsFile || undefined });
  const newsIndex = buildNewsIndex(newsItems);
  const newsById = new Map(newsIndex.map((n) => [n.id, n]));

  // Recuperar items atascados en "processing" (p. ej. crash/reinicio).
  const staleMs = 30 * 60 * 1000;
  const nowMs = Date.now();
  let recovered = 0;
  for (const it of queue.items || []) {
    if (it.status !== "processing") continue;
    const started = Date.parse(it.startedAt || it.updatedAt || it.detectedAt || "") || 0;
    if (started && (nowMs - started) < staleMs) continue;
    const attempts = Number(it.attempts) || 0;
    if (attempts >= 3) {
      markQueueItem(queue, it.videoId, { status: "failed", error: it.error || "Stale processing (atascado en processing)", failedAt: nowIso(), reason: "stale-processing" });
      if (state.videos?.[it.videoId]) state.videos[it.videoId].status = "failed";
    } else {
      markQueueItem(queue, it.videoId, { status: "queued", error: it.error || "Reencolado: processing atascado", requeuedAt: nowIso(), reason: "stale-processing-requeue" });
      if (state.videos?.[it.videoId]) state.videos[it.videoId].status = "queued";
    }
    recovered++;
  }
  if (recovered && !dryRun) {
    queueStore.save(queue);
    stateStore.save(state);
    log.warn("Items processing atascados recuperados", { recovered });
  } else if (recovered) {
    log.warn("Dry-run: se detectaron items processing atascados", { recovered });
  }

  const results = [];
  let processed = 0;

  while (processed < limit) {
    const item = nextQueued(queue);
    if (!item) {
      log.info("No hay vídeos pendientes en la cola");
      break;
    }

    const freshness = isWithinLastHours(item.publishedAt, cfg.maxAgeHours, new Date());
    if (!freshness.ok) {
      const reason = freshness.reason === "missing-published-at" ? "missing-published-at" : "older-than-24h";
      markQueueItem(queue, item.videoId, { status: "ignored", error: `Vídeo fuera de ventana de ${cfg.maxAgeHours}h`, reason, skippedAt: nowIso() });
      if (state.videos[item.videoId]) {
        state.videos[item.videoId].status = "ignored";
        state.videos[item.videoId].reason = reason;
      }
      if (!dryRun) { queueStore.save(queue); stateStore.save(state); }
      log.warn("Vídeo descartado por antigüedad (>24h) antes de procesar", { videoId: item.videoId, slug: item.slug, publishedAt: item.publishedAt, maxAgeHours: cfg.maxAgeHours });
      results.push({ slug: item.slug, status: "ignored", reason });
      processed++;
      continue;
    }

    const durationSec = Number(item.duration);
    const maxDurationSeconds = Number(cfg.maxDurationSeconds);
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      markQueueItem(queue, item.videoId, { status: "ignored", error: `Duración desconocida (máx ${maxDurationSeconds}s)`, reason: "duration-unknown", skippedAt: nowIso() });
      if (state.videos[item.videoId]) { state.videos[item.videoId].status = "ignored"; state.videos[item.videoId].reason = "duration-unknown"; }
      if (!dryRun) { queueStore.save(queue); stateStore.save(state); }
      log.warn("Vídeo descartado por duración desconocida antes de procesar", { videoId: item.videoId, slug: item.slug, duration: item.duration, maxDurationSeconds });
      results.push({ slug: item.slug, status: "ignored", reason: "duration-unknown" });
      processed++;
      continue;
    }
    if (durationSec >= maxDurationSeconds) {
      markQueueItem(queue, item.videoId, { status: "ignored", error: `Duración ${durationSec}s >= máximo ${maxDurationSeconds}s`, reason: "duration-over-max", skippedAt: nowIso() });
      if (state.videos[item.videoId]) { state.videos[item.videoId].status = "ignored"; state.videos[item.videoId].reason = "duration-over-max"; }
      if (!dryRun) { queueStore.save(queue); stateStore.save(state); }
      log.warn("Vídeo descartado por duración (> límite) antes de procesar", { videoId: item.videoId, slug: item.slug, duration: durationSec, maxDurationSeconds });
      results.push({ slug: item.slug, status: "ignored", reason: "duration-over-max" });
      processed++;
      continue;
    }

    const video = {
      videoId: item.videoId,
      url: item.url,
      title: item.title,
      description: item.description || "",
      channel: item.channel,
      channelUrl: item.channelUrl,
      publishedAt: item.publishedAt,
      duration: item.duration,
    };
    const news = newsById.get(item.newsId);
    if (!news) {
      markQueueItem(queue, item.videoId, { status: "needs_review", error: "Noticia asociada no encontrada en analisis_noticias.json" });
      if (state.videos[item.videoId]) state.videos[item.videoId].status = "needs_review";
      if (!dryRun) { queueStore.save(queue); stateStore.save(state); }
      log.warn("Noticia asociada no encontrada", { videoId: item.videoId, newsId: item.newsId });
      processed++;
      continue;
    }

    markQueueItem(queue, item.videoId, { status: "processing", startedAt: nowIso(), attempts: (Number(item.attempts) || 0) + 1 });
    if (state.videos[item.videoId]) state.videos[item.videoId].status = "processing";
    if (!dryRun) { queueStore.save(queue); stateStore.save(state); }

    log.info("Procesando vídeo (FIFO)", { slug: item.slug, videoId: item.videoId, tema: news.tema, url: video.url });

    try {
      if (dryRun) {
        log.info("Dry-run: se omite ingest/analyze/compose", { slug: item.slug });
        markQueueItem(queue, item.videoId, { status: "queued" });
        if (state.videos[item.videoId]) state.videos[item.videoId].status = "queued";
        results.push({ slug: item.slug, status: "dry-run" });
        processed++;
        break;
      }

      // 1) Ingest
      const sourceMp4 = path.join(ROOT, "reels", "incoming", item.slug, "source", "source.mp4");
      if (!exists(sourceMp4)) {
        log.info("Ingestando fuente", { slug: item.slug });
        reelCmdOrThrow(["ingest", "--slug", item.slug, "--url", video.url, "--yes", "--brief", `Tema: ${news.tema}\nNoticia: ${news.url || ""}`]);
      } else {
        log.info("Fuente ya ingerida, se reutiliza", { slug: item.slug });
      }

      // 2) Analyze
      const analysisJson = path.join(ROOT, "reels", "work", item.slug, "analysis.json");
      if (!exists(analysisJson)) {
        log.info("Analizando vídeo", { slug: item.slug });
        reelCmdOrThrow(["analyze", "--slug", item.slug, "--language", "auto"]);
      } else {
        log.info("Análisis existente, se reutiliza", { slug: item.slug });
      }

      // 2a) Si la transcripción quedó en error, clasificar (evita fallar opacamente en select)
      const transcriptPath = path.join(ROOT, "reels", "work", item.slug, "transcript.json");
      const transcriptRaw = readJson(transcriptPath, null);
      if (transcriptRaw && transcriptRaw.error) {
        const detail = String(transcriptRaw.detail || transcriptRaw.message || transcriptRaw.error || "").trim();
        const transient = isTransientIngestError(detail) || isTransientIngestError(transcriptRaw.error);
        if (transient) {
          // Borrar artefactos de análisis/transcripción para que el reintento rehaga analyze limpio.
          for (const f of [transcriptPath, analysisJson, path.join(ROOT, "reels", "work", item.slug, "silences.json"), path.join(ROOT, "reels", "work", item.slug, "scenes.json")]) {
            try { if (exists(f)) fs.rmSync(f, { force: true }); } catch {}
          }
          throw new Error(`Transcripción no disponible (error transitorio/infra): ${detail || transcriptRaw.error}`);
        }
        cleanupSlugArtifacts(item.slug, log);
        markQueueItem(queue, item.videoId, { status: "needs_review", error: `Transcripción con error: ${detail || transcriptRaw.error}`, reason: "transcript-error" });
        if (state.videos[item.videoId]) state.videos[item.videoId].status = "needs_review";
        queueStore.save(queue); stateStore.save(state);
        log.warn("Vídeo requiere revisión (transcripción con error, carpetas limpiadas)", { slug: item.slug, error: detail || transcriptRaw.error });
        results.push({ slug: item.slug, status: "needs_review", reason: "transcript-error", error: detail || transcriptRaw.error });
        processed++;
        continue;
      }

      // 2b) Re-score with transcript
      const transcriptText = loadTranscriptText(item.slug);
      const rematch = rankNewsForVideo(video, newsIndex, { minScore: cfg.minRelevanceScore, transcriptText });
      const sameNews = rematch.best && rematch.best.news.id === news.id ? rematch.best : null;
      const differentNews = rematch.best && rematch.best.news.id !== news.id ? rematch.best : null;

      if (differentNews && differentNews.score > (item.score || 0) + 2) {
        // Conservar artefactos para revisión/rescate manual (no bloquear recuperación).
        markQueueItem(queue, item.videoId, { status: "needs_review", error: `La transcripción sugiere otra noticia: ${differentNews.tema}`, reason: "transcript-different-news" });
        if (state.videos[item.videoId]) state.videos[item.videoId].status = "needs_review";
        queueStore.save(queue); stateStore.save(state);
        log.warn("Vídeo requiere revisión tras transcripción (se conservan carpetas para revisión manual)", { slug: item.slug, suggested: differentNews.tema, score: differentNews.score });
        results.push({ slug: item.slug, status: "needs_review", reason: "transcript-different-news" });
        processed++;
        continue;
      }

      if (rematch.ambiguous) {
        // Conservar artefactos para revisión/rescate manual.
        markQueueItem(queue, item.videoId, { status: "needs_review", error: `Coincidencia ambigua tras transcripción: ${rematch.best?.tema || "?"}`, reason: "transcript-ambiguous" });
        if (state.videos[item.videoId]) state.videos[item.videoId].status = "needs_review";
        queueStore.save(queue); stateStore.save(state);
        log.warn("Vídeo requiere revisión tras transcripción (ambigua; se conservan carpetas para revisión manual)", { slug: item.slug, best: rematch.best?.tema, second: rematch.second?.tema, score: rematch.best?.score });
        results.push({ slug: item.slug, status: "needs_review", reason: "transcript-ambiguous" });
        processed++;
        continue;
      }

      if (!sameNews) {
        // No supera la evidencia mínima con la noticia esperada tras analizar/transcribir.
        const borderline = rematch.borderlineBest && rematch.borderlineBest.news.id === news.id ? rematch.borderlineBest : null;
        // Conservar artefactos para revisión/rescate manual.
        markQueueItem(queue, item.videoId, { status: "needs_review", error: borderline ? "Evidencia insuficiente tras transcripción" : "La transcripción no confirma la noticia asociada", reason: "transcript-insufficient-evidence" });
        if (state.videos[item.videoId]) state.videos[item.videoId].status = "needs_review";
        queueStore.save(queue); stateStore.save(state);
        log.warn("Vídeo requiere revisión tras transcripción (evidencia insuficiente; se conservan carpetas para revisión manual)", { slug: item.slug, news: news.tema, borderlineScore: borderline?.score ?? null });
        results.push({ slug: item.slug, status: "needs_review", reason: "transcript-insufficient-evidence" });
        processed++;
        continue;
      }

      const finalMatch = sameNews;

      // 3) Select
      const edlPath = path.join(ROOT, "reels", "work", item.slug, "edit-decision-list.json");
      if (!exists(edlPath)) {
        log.info("Generando selección/EDL", { slug: item.slug });
        reelCmdOrThrow(["select", "--slug", item.slug]);
      } else {
        log.info("EDL existente, se reutiliza", { slug: item.slug });
      }

      // Save news context + publish metadata
      const matchPayload = { ...finalMatch, ranked: rematch.ranked || [], ambiguous: rematch.ambiguous };
      writeNewsArtifacts({ slug: item.slug, news, video, match: matchPayload, cfg, logger: log, clipText: transcriptText });
      ensureNewsOnEdl(item.slug, news, video, matchPayload, { cfg, logger: log, clipText: transcriptText });

      // 4) Tighten (best effort)
      try {
        log.info("Aplicando tighten", { slug: item.slug });
        reelCmdOrThrow(["tighten", "--slug", item.slug], { stdio: "pipe" });
        // tighten recalculates from EDL; re-apply news metadata
        ensureNewsOnEdl(item.slug, news, video, matchPayload, { cfg, logger: log, clipText: transcriptText });
      } catch (err) {
        log.warn("Tighten no aplicado", { slug: item.slug, error: err.message });
      }

      // 5) Split if scene changes, else compose
      let finalSlugs = [item.slug];
      let splitParts = [];
      let selectedPart = null;
      if (hasSceneChanges(item.slug)) {
        log.info("Cambios de plano detectados: split (solo se compondrá/exportará la parte seleccionada)", { slug: item.slug });
        reelCmdOrThrow(["split", "--slug", item.slug, "--no-compose"]);
        const manifest = readJson(path.join(ROOT, "reels", "work", item.slug, "split-manifest.json"), null);
        const parts = Array.isArray(manifest?.parts) ? manifest.parts : [];
        splitParts = parts.map((p) => p.slug).filter(Boolean);

        // Curar primero para no componer/exportar partes prescindibles.
        if (splitParts.length > 1) {
          const curation = curateSplitParts({ baseSlug: item.slug, parts, news, match: matchPayload });
          selectedPart = curation.selectedSlug || splitParts[0];
          log.info("Curación automática de split: parte seleccionada", { slug: item.slug, selectedPart, totalParts: splitParts.length });
        } else if (splitParts.length === 1) {
          selectedPart = splitParts[0];
        }
        finalSlugs = selectedPart ? [selectedPart] : [item.slug];

        // Materializar/componer SOLO la parte seleccionada.
        for (const part of parts) {
          const partSlug = part?.slug;
          if (!partSlug) continue;
          if (partSlug === selectedPart) {
            writeNewsArtifacts({ slug: partSlug, news, video, match: matchPayload, cfg, logger: log, clipText: transcriptText });
            ensureNewsOnEdl(partSlug, news, video, matchPayload, { cfg, logger: log, clipText: transcriptText });
            reelCmdOrThrow(["compose", "--slug", partSlug, "--force"]);
          } else {
            // Limpiar carpetas de partes descartadas (generadas por split) para evitar ruido.
            for (const rel of ["reels/work", "reels/incoming", "reels/published"]) {
              const dir = path.join(ROOT, rel, partSlug);
              if (exists(dir)) fs.rmSync(dir, { recursive: true, force: true });
            }
            log.info("Parte descartada (no se compone/exporta)", { slug: item.slug, discarded: partSlug });
          }
        }

        // Mantener manifiesto coherente solo con la parte seleccionada.
        if (selectedPart) {
          const selectedManifest = {
            ...manifest,
            parts: (manifest?.parts || []).filter((p) => p?.slug === selectedPart),
            selectedPart,
            curatedAt: nowIso(),
          };
          writeJson(path.join(ROOT, "reels", "work", item.slug, "split-manifest.json"), selectedManifest);
        }
      } else {
        log.info("Componiendo proyecto HyperFrames", { slug: item.slug });
        reelCmdOrThrow(["compose", "--slug", item.slug, "--force"]);
      }

      // Refresh news artifacts after compose/split (solo slugs finales, no descartados)
      writeNewsArtifacts({ slug: item.slug, news, video, match: matchPayload, cfg, logger: log, clipText: transcriptText });
      ensureNewsOnEdl(item.slug, news, video, matchPayload, { cfg, logger: log, clipText: transcriptText });
      for (const s of finalSlugs) {
        if (s === item.slug) continue;
        if (!exists(path.join(ROOT, "reels", "work", s))) continue;
        writeNewsArtifacts({ slug: s, news, video, match: matchPayload, cfg, logger: log, clipText: transcriptText });
        ensureNewsOnEdl(s, news, video, matchPayload, { cfg, logger: log, clipText: transcriptText });
      }

      // 6) Export (opcional, requiere aprobación explícita)
      const exported = [];
      if (exportVideo) {
        if (approveVideo !== "APROBAR VIDEO") {
          throw new Error('Exportación bloqueada: falta --approve-video "APROBAR VIDEO".');
        }
        for (const s of finalSlugs) {
          log.info("Exportando vídeo", { slug: s, selectedFromSplit: splitParts.length > 1 ? true : false });
          try {
            reelCmdOrThrow(["export", "--slug", s, "--approve", approveVideo]);
          } catch (err) {
            const msg = err?.message || String(err);
            // Si export tradujo/normalizó subtítulos, hay que recomponer y reintentar una vez.
            if (/Los subtítulos se actualizaron .* Ejecuta compose de nuevo/i.test(msg)) {
              log.info("Subtítulos actualizados durante export; recomponiendo y reintentando export", { slug: s });
              reelCmdOrThrow(["compose", "--slug", s, "--force"]);
              reelCmdOrThrow(["export", "--slug", s, "--approve", approveVideo]);
            } else {
              throw err;
            }
          }
          exported.push(s);
        }
      } else {
        log.info("Exportación omitida (usa --export --approve-video \"APROBAR VIDEO\" para llegar a exportar).", { slug: item.slug });
      }

      // 7) Publicación (opcional, requiere aprobación explícita)
      const published = [];
      const publishErrors = [];
      if (publish) {
        if (approveUpload !== "APROBAR UPLOAD") {
          throw new Error('Publicación bloqueada: falta --approve-upload "APROBAR UPLOAD".');
        }
        if (!exported.length) {
          throw new Error("No hay vídeo exportado para publicar. Añade --export --approve-video \"APROBAR VIDEO\".");
        }
        for (const s of exported) {
          const targetDefs = {
            youtube: ["YouTube", ["upload", "--slug", s, "--approve", approveUpload, "--privacy", privacy]],
            facebook: ["Facebook", ["upload-facebook", "--slug", s, "--approve", approveUpload, "--state", facebookState]],
            instagram: ["Instagram", ["upload-instagram", "--slug", s, "--approve", approveUpload]],
            tiktok: ["TikTok", ["upload-tiktok", "--slug", s, "--approve", approveUpload]],
          };
          const targets = (cfg.publishTargets || ["youtube"]).map((t) => targetDefs[t]).filter(Boolean);
          if (!targets.length) {
            throw new Error(`No hay destinos de publicación válidos en config.publishTargets (valor: ${JSON.stringify(cfg.publishTargets)})`);
          }
          for (const [name, cmd] of targets) {
            try {
              log.info(`Publicando en ${name}`, { slug: s });
              reelCmdOrThrow(cmd);
              published.push({ slug: s, target: name.toLowerCase(), ok: true });
            } catch (err) {
              const msg = err?.message || String(err);
              publishErrors.push({ slug: s, target: name.toLowerCase(), error: msg });
              log.error(`Falló publicación en ${name} (se continúa con el resto)`, { slug: s, error: msg });
            }
          }
        }
      } else {
        log.info("Publicación omitida (usa --publish --approve-upload \"APROBAR UPLOAD\" para publicar).", { slug: item.slug });
      }

      markQueueItem(queue, item.videoId, {
        status: "completed",
        completedAt: nowIso(),
        parts: splitParts.length ? splitParts : undefined,
        selectedPart: selectedPart || undefined,
        exportedSlugs: exported,
        publishedSlugs: published,
        publishErrors,
      });
      if (state.videos[item.videoId]) state.videos[item.videoId].status = "processed";

      const reviewPath = path.join(ROOT, "reels", "work", item.slug, "REVIEW.md");
      log.info("Candidato preparado para revisión", {
        slug: item.slug,
        tema: news.tema,
        score: finalMatch.score,
        review: exists(reviewPath) ? reviewPath : null,
      });

      queueStore.save(queue); stateStore.save(state);
      results.push({ slug: item.slug, status: "completed", tema: news.tema, score: finalMatch.score });
      processed++;
    } catch (err) {
      const msg = err?.message || String(err);
      const botCheck = /sign in to confirm|confirm you.?re not a bot/i.test(msg);
      const unavailable = /video unavailable|private video|this video is not available|has been removed|members-only|copyright|not available in your country|requested video is unavailable/i.test(msg);
      const transient = botCheck || isTransientIngestError(err);
      const attempts = Number(item.attempts) || 0;

      if (transient && !unavailable && attempts < 3) {
        const backoffMs = Math.min(30 * 60 * 1000, 5 * 60 * 1000 * Math.max(1, attempts));
        const notBefore = new Date(Date.now() + backoffMs).toISOString();
        markQueueItem(queue, item.videoId, {
          status: "queued",
          error: msg,
          requeuedAt: nowIso(),
          notBefore,
          reason: botCheck ? "youtube-bot-check" : "transient-error",
        });
        if (state.videos[item.videoId]) state.videos[item.videoId].status = "queued";
        log.warn("Error transitorio; se reencola para reintentar", { slug: item.slug, videoId: item.videoId, attempts, botCheck, notBefore, error: msg });
        results.push({ slug: item.slug, status: "requeued", reason: botCheck ? "youtube-bot-check" : "transient-error", error: msg });
      } else if (unavailable || (botCheck && attempts >= 3)) {
        const reason = botCheck ? "youtube-bot-check" : "video-unavailable";
        markQueueItem(queue, item.videoId, { status: reason === "youtube-bot-check" ? "failed" : "ignored", reason, error: msg, failedAt: nowIso() });
        if (state.videos[item.videoId]) {
          state.videos[item.videoId].status = reason === "youtube-bot-check" ? "failed" : "ignored";
          state.videos[item.videoId].reason = reason;
        }
        log.warn("Vídeo no disponible/bloqueado; se omite la cola", { slug: item.slug, videoId: item.videoId, reason, error: msg });
        results.push({ slug: item.slug, status: reason === "youtube-bot-check" ? "failed" : "ignored", reason, error: msg });
      } else {
        const captionPending = /No se pudieron traducir automáticamente los subtítulos|Subtítulos no válidos para exportación|traducción pendiente|translationPending/i.test(msg);
        if (captionPending) {
          // Recuperable: conservar artefactos y marcar para revisión/reintento manual o automático.
          const pendingSlugMatch = msg.match(/(?:exportación\/composición|bloqueada)\s+\(([^)]+)\)/i);
          const pendingSlug = pendingSlugMatch?.[1] || item.slug;
          markQueueItem(queue, item.videoId, {
            status: "needs_review",
            reason: "captions-translation-pending",
            pendingSlug,
            error: msg,
            failedAt: nowIso(),
          });
          if (state.videos[item.videoId]) state.videos[item.videoId].status = "needs_review";
          log.warn("Vídeo requiere revisión: traducción de subtítulos pendiente (artefactos conservados)", {
            slug: item.slug,
            videoId: item.videoId,
            pendingSlug,
            error: msg,
            recovery: `node scripts/reel.mjs captions --slug ${pendingSlug} --from en --force && node scripts/reel.mjs compose --slug ${pendingSlug} --force`,
          });
          results.push({ slug: item.slug, status: "needs_review", reason: "captions-translation-pending", pendingSlug, error: msg });
        } else {
          markQueueItem(queue, item.videoId, { status: "failed", error: msg, failedAt: nowIso() });
          if (state.videos[item.videoId]) state.videos[item.videoId].status = "failed";
          log.error("Error procesando vídeo (se continúa la cola)", { slug: item.slug, videoId: item.videoId, error: msg });
          results.push({ slug: item.slug, status: "failed", error: msg });
        }
      }
      queueStore.save(queue); stateStore.save(state);
      processed++;
    }
  }

  return { state, queue, results, summary: queueSummary(queue) };
}

export async function runAutomation(opts = {}) {
  const configPath = opts.configPath || path.join(ROOT, "config", "youtube-channels.json");
  const statePath = opts.statePath || path.join(ROOT, "reels", "automation", "state.json");
  const queuePath = opts.queuePath || path.join(ROOT, "reels", "automation", "queue.json");
  const lockPath = opts.lockPath || path.join(ROOT, "reels", "automation", ".lock");
  const logDir = opts.logDir || path.join(ROOT, "reels", "automation", "logs");
  const dryRun = Boolean(opts.dryRun);
  const shouldProcess = opts.process !== false;
  const limit = Number.isFinite(opts.limit) ? opts.limit : 1;
  const newsFile = opts.newsFile || null;
  const titleTagsFile = opts.titleTagsFile || null;

  ensureDir(path.dirname(statePath));
  const log = createLogger({ logDir, name: "automation" });
  log.info("Inicio automation", { dryRun, process: shouldProcess, limit, configPath });

  const release = acquireLock(lockPath);
  try {
    const discovery = await discoverAndQueue({ configPath, statePath, queuePath, log, dryRun, newsFile, titleTagsFile, maxVideosPerChannel: opts.maxVideosPerChannel });
    log.info("Descubrimiento completado", { discovered: discovery.discovered.length, enqueued: discovery.enqueued.length, queue: queueSummary(discovery.queue) });

    let processing = { results: [], summary: queueSummary(discovery.queue) };
    if (shouldProcess) {
      processing = await processQueue({
        configPath, statePath, queuePath, log, dryRun, limit, newsFile,
        exportVideo: Boolean(opts.exportVideo),
        publish: Boolean(opts.publish),
        approveVideo: String(opts.approveVideo || ""),
        approveUpload: String(opts.approveUpload || ""),
        privacy: String(opts.privacy || "private"),
        facebookState: String(opts.facebookState || "DRAFT"),
      });
    }

    log.info("Fin automation", { summary: processing.summary, results: processing.results });
    return { discovery, processing, logFile: log.file };
  } finally {
    release();
  }
}
