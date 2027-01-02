#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  TARGET,
  assertSafeSlug,
  buildCandidates,
  buildCaptionCues,
  buildCompositionHtml,
  buildEdl,
  buildReviewMarkdown,
  buildSceneHtml,
  captionsForClip,
  clipDuration,
  cleanOriginalTitle,
  coverDurationSeconds,
  derivePublishTitle,
  detectLanguageFromText,
  durationWarnings,
  ensureDir,
  exists,
  isGenericPublishTitle,
  lintPublishTitle,
  normalizeCaptions,
  normalizeCover,
  normalizeTranscript,
  nowIso,
  parseArgs,
  readJson,
  readText,
  resolveSlug,
  round2,
  sanitizePublishTitle,
  scoreSegment,
  secondsToClock,
  slugify,
  tightenEdl,
  transcriptToSegments,
  validateEdl,
  writeJson,
  writeText,
} from "./lib/reel-utils.mjs";
import { uploadVideoToYouTube } from "./lib/youtube-upload.mjs";
import {
  buildTikTokReceipt,
  loadTikTokConfig,
  saveTikTokReceipt,
  uploadVideoToTikTok,
  uploadVideoToTikTokInbox,
} from "./lib/tiktok-upload.mjs";
import {
  buildFacebookReceipt,
  loadFacebookConfig,
  normalizeFacebookVideoState,
  saveFacebookReceipt,
  uploadVideoToFacebookReel,
} from "./lib/facebook-upload.mjs";
import {
  buildInstagramReceipt,
  loadInstagramConfig,
  saveInstagramReceipt,
  uploadVideoToInstagramReel,
} from "./lib/instagram-upload.mjs";
import {
  buildMetadataPrompt,
  buildTitlePrompt,
  generateMetadataWithCommand,
  generateTitleWithCommand,
  validateAiTitle,
} from "./lib/title-ai.mjs";
import {
  planViralTags,
  filterToObservedTags,
  tagKey,
} from "./lib/youtube-tags.mjs";
import { buildHashtags, selectHashtagsForDescription, replaceTrailingHashtagBlock } from "./lib/tags.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const REELS = path.join(ROOT, "reels");
const BRAND_LOGO_SOURCE = path.join(ROOT, "assets", "el-panoramax-logo.png");

function usage() {
  console.log(`Uso:
  node scripts/reel.mjs doctor
  node scripts/reel.mjs ingest --slug <slug> --url <youtube-url> [--brief texto] [--force]
  node scripts/reel.mjs ingest --slug <slug> --file <ruta-video> [--brief texto] [--force]
  node scripts/reel.mjs analyze --slug <slug> [--language es|auto|en|...] [--model medium|large-v3|small|...] [--force]
  node scripts/reel.mjs captions --slug <slug> [--from auto|en|...] [--mode captions-only] [--headline-seconds 3] [--force]
  node scripts/reel.mjs select --slug <slug> [--force] [--tighten] [--no-tighten]
  node scripts/reel.mjs tighten --slug <slug> [--min-gap 0.30] [--min-silence 0.45] [--pad 0.08] [--all] [--dry-run] [--force]
  node scripts/reel.mjs compose --slug <slug> [--force] [--no-tighten] [--no-cover] [--cover-duration 0.033|1|2] [--cover-frame-at <s>] [--cover-image <ruta>] [--cover-headline "texto factual"]
  node scripts/reel.mjs split --slug <slug> [--min-seconds 30] [--max-seconds 120] [--scene-threshold 0.30] [--force] [--compose] [--export --approve "APROBAR VIDEO"]
  node scripts/reel.mjs merge --slug <slug> [--parts slug-a,slug-b,...] [--out nombre] [--force]
  node scripts/reel.mjs preview --slug <slug>
  node scripts/reel.mjs export --slug <slug> --approve "APROBAR VIDEO" [--all]
  node scripts/reel.mjs upload --slug <slug> --approve "APROBAR UPLOAD" [--file ruta.mp4] [--title "..."] [--description "..."] [--tags "a,b"] [--privacy private|unlisted|public] [--category-id 25]
  node scripts/reel.mjs upload-facebook --slug <slug> --approve "APROBAR UPLOAD" [--file ruta.mp4] [--title "..."] [--description "..."] [--state DRAFT|PUBLISHED|SCHEDULED] [--page-config secrets/facebook/page.json]
  node scripts/reel.mjs upload-instagram --slug <slug> --approve "APROBAR UPLOAD" [--file ruta.mp4] [--caption "..."] [--share-to-feed] [--account-config secrets/instagram/account.json]
  node scripts/reel.mjs upload-tiktok --slug <slug> --approve "APROBAR UPLOAD" [--file ruta.mp4] [--caption "..."] [--mode inbox|direct] [--privacy-level SELF_ONLY|PUBLIC_TO_EVERYONE|MUTUAL_FOLLOW_FRIENDS|FOLLOWER_OF_CREATOR] [--account-config secrets/tictoc/credentials.json]

Notas:
- Solo se aceptan fuentes proporcionadas manualmente.
- Los comandos no sobrescriben artefactos manuales salvo --force.
- La exportación final requiere aprobación explícita.
- Para audio en otro idioma: analyze con --language auto (o idioma origen), luego captions para generar cues en español y revisarlos.
- tighten recorta pausas/silencios dentro de los clips seleccionados (micro-cortes en ranges de la EDL) para hacer el Reel más dinámico, sin eliminar palabras.
- Duración: objetivo 60s, máximo 120s (margen flexible). Se prioriza 60s.
- split divide automáticamente por cambio de plano (sin confirmación manual) y genera una salida por segmento/grupo.
- merge une los vídeos finales generados en uno solo.
- upload sube a YouTube con OAuth (client_secret.json local). Privacidad por defecto: private (borrador). Requiere aprobación explícita.
- upload-facebook sube un Reel a una Página de Facebook (Graph API). Estado por defecto: DRAFT (borrador). Requiere aprobación explícita.
- upload-instagram publica un Reel en una cuenta profesional de Instagram (Graph API). No hay borrador por API; requiere aprobación explícita.
- upload-tiktok sube a TikTok (Content Posting API). Modo por defecto: inbox (borrador, semiautomático; debes publicar/pegar caption en la app). --mode direct envía caption/hashtags por API (post_info.title) vía Direct Post (requiere scope video.publish/app auditada para público; apps no auditadas pueden quedar privadas). Requiere aprobación explícita.`);
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd || ROOT,
    encoding: "utf8",
    stdio: opts.stdio || "pipe",
    env: { ...process.env, ...(opts.env || {}) },
    maxBuffer: opts.maxBuffer ?? 64 * 1024 * 1024,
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

function runOrThrowTee(cmd, args, opts = {}) {
  const res = run(cmd, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  if (res.status !== 0) {
    const msg = ((res.stderr || "") + "\n" + (res.stdout || "")).trim();
    throw new Error(`Falló: ${cmd} ${args.join(" ")}\n${msg}`);
  }
  return res;
}

function ytdlpCookiesArgs() {
  const cookies = process.env.YTDLP_COOKIES;
  if (cookies && exists(cookies)) return ["--cookies", cookies];
  const fallback = path.join(ROOT, "secrets/youtube/cookies.txt");
  if (exists(fallback)) return ["--cookies", fallback];
  return [];
}

function which(bin) {
  const res = run("bash", ["-lc", `command -v ${bin}`]);
  return res.status === 0 ? res.stdout.trim() : null;
}

function hyperframesNpxSpec() {
  const env = String(process.env.HYPERFRAMES_NPX_SPEC || "").trim();
  return env || "hyperframes@latest";
}

function hasHyperframesCli() {
  const local = path.join(ROOT, ".agents/skills/hyperframes/scripts/plugin-cli.mjs");
  if (exists(local)) return { type: "local", cmd: process.execPath, baseArgs: [local] };
  const npx = which("npx");
  if (npx) return { type: "npx", cmd: npx, baseArgs: ["--yes", hyperframesNpxSpec()] };
  return null;
}

function isHyperframesResolutionError(res) {
  const text = `${res?.stderr || ""}\n${res?.stdout || ""}\n${res?.error?.message || ""}`;
  return /ETARGET|ENOTARGET|EAI_AGAIN|no matching version found for hyperframes@|No matching version found for hyperframes@/i.test(text);
}

function hyperframesFallbacks(primary) {
  const out = [];
  const seen = new Set();
  const add = (entry) => {
    if (!entry?.cmd) return;
    const k = JSON.stringify([entry.cmd, ...(entry.baseArgs || [])]);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(entry);
  };
  const bin = which("hyperframes");
  if (bin) add({ type: "bin", cmd: bin, baseArgs: [] });
  const npx = which("npx");
  if (npx) add({ type: "npx", cmd: npx, baseArgs: ["--yes", hyperframesNpxSpec()] });
  const primaryKey = JSON.stringify([primary?.cmd, ...(primary?.baseArgs || [])]);
  return out.filter((e) => JSON.stringify([e.cmd, ...(e.baseArgs || [])]) !== primaryKey);
}

function hyperframes(args, opts = {}) {
  const cli = hasHyperframesCli();
  if (!cli) throw new Error("No se encontró HyperFrames. Instala/usa el CLI local en .agents/skills/hyperframes.");
  const res = run(cli.cmd, [...cli.baseArgs, ...args], opts);
  if (res.status === 0 || !isHyperframesResolutionError(res) || cli.type !== "local") return res;
  const detail = ((res.stderr || "") + "\n" + (res.stdout || "")).trim();
  for (const fb of hyperframesFallbacks(cli)) {
    console.warn(`[hyperframes] CLI local falló por resolución npm/registry; reintentando con fallback ${fb.type} (${fb.cmd})...`);
    const r = run(fb.cmd, [...fb.baseArgs, ...args], opts);
    if (r.status === 0) return r;
    if (!isHyperframesResolutionError(r)) return r;
  }
  // conservar salida original para diagnóstico
  if (detail && !res.stderr) res.stderr = detail;
  return res;
}

function hyperframesOrThrow(args, opts = {}) {
  const res = hyperframes(args, opts);
  if (res.status !== 0) {
    const msg = (res.stderr || res.stdout || res.error?.message || "").trim();
    throw new Error(`Falló HyperFrames: ${args.join(" ")}\n${msg}`);
  }
  return res;
}

function pathsFor(slug) {
  const incoming = path.join(REELS, "incoming", slug);
  const work = path.join(REELS, "work", slug);
  const published = path.join(REELS, "published", slug);
  return {
    slug,
    incoming,
    sourceDir: path.join(incoming, "source"),
    inputJson: path.join(incoming, "input.json"),
    briefMd: path.join(incoming, "brief.md"),
    sourceMp4: path.join(incoming, "source", "source.mp4"),
    metadataJson: path.join(incoming, "source", "source-metadata.json"),
    work,
    analysisJson: path.join(work, "analysis.json"),
    transcriptJson: path.join(work, "transcript.json"),
    captionsJson: path.join(work, "captions.es.json"),
    candidatesJson: path.join(work, "candidates.json"),
    edlJson: path.join(work, "edit-decision-list.json"),
    reviewMd: path.join(work, "REVIEW.md"),
    silencesJson: path.join(work, "silences.json"),
    scenesJson: path.join(work, "scenes.json"),
    splitManifestJson: path.join(work, "split-manifest.json"),
    keyframesDir: path.join(work, "keyframes"),
    hfDir: path.join(work, "hyperframes"),
    hfIndex: path.join(work, "hyperframes", "index.html"),
    hfCompositions: path.join(work, "hyperframes", "compositions"),
    hfAssets: path.join(work, "hyperframes", "assets"),
    published,
    finalMp4: path.join(published, "final.mp4"),
  };
}

function ensureBaseDirs(p) {
  ensureDir(p.incoming);
  ensureDir(p.sourceDir);
  ensureDir(p.work);
  ensureDir(p.keyframesDir);
  ensureDir(p.published);
}

function doctor() {
  const checks = [
    ["node", process.version],
    ["npm", which("npm") || "NO"],
    ["ffmpeg", which("ffmpeg") || "NO"],
    ["ffprobe", which("ffprobe") || "NO"],
    ["yt-dlp", which("yt-dlp") || "NO"],
    ["python3", which("python3") || "NO"],
  ];
  console.log("Diagnóstico del entorno\n");
  for (const [name, value] of checks) console.log(`- ${name}: ${value}`);

  const hf = hasHyperframesCli();
  console.log(`- hyperframes: ${hf ? `${hf.type} (${hf.cmd})` : "NO"}`);
  if (hf) {
    const res = hyperframes(["doctor", "--json"]);
    if (res.status === 0) {
      try {
        const data = JSON.parse(res.stdout);
        console.log(`- hyperframes doctor: ok=${data.ok} renderReady=${data.renderReady}`);
        for (const c of (data.checks || []).filter((x) => ["FFmpeg", "FFprobe", "Chrome", "whisper-cpp"].includes(x.name))) {
          console.log(`  - ${c.name}: ${c.ok ? "ok" : "faltante"} ${c.detail || ""}`.trim());
        }
      } catch {
        console.log("- hyperframes doctor: ejecutado (salida no JSON)");
      }
    } else {
      console.log("- hyperframes doctor: error");
      console.log((res.stderr || res.stdout || "").trim());
    }
  }

  const ytClientSecret = path.join(ROOT, "secrets/youtube/client_secret.json");
  const ytToken = path.join(ROOT, "secrets/youtube/token.json");
  const ytCookiesEnv = process.env.YTDLP_COOKIES ? String(process.env.YTDLP_COOKIES) : "";
  const ytCookiesDefault = path.join(ROOT, "secrets/youtube/cookies.txt");
  const ytCookiesPath = ytCookiesEnv || (exists(ytCookiesDefault) ? ytCookiesDefault : "");
  console.log(`- youtube client_secret: ${exists(ytClientSecret) ? "ok" : "NO (secrets/youtube/client_secret.json)"}`);
  console.log(`- youtube token: ${exists(ytToken) ? "ok (autorizado)" : "pendiente (se generará en el primer upload)"}`);
  console.log(`- yt-dlp cookies: ${ytCookiesPath ? `ok (${ytCookiesPath})` : "NO (opcional, pero recomendado: evita bloqueos anti-bot de YouTube; usa secrets/youtube/cookies.txt o YTDLP_COOKIES)"}`);

  const fbConfig = path.join(ROOT, "secrets/facebook/page.json");
  if (exists(fbConfig)) {
    try {
      const cfg = loadFacebookConfig({ configPath: fbConfig });
      console.log(`- facebook config: ok (page_id=${cfg.pageId}, token=${cfg.tokenPreview})`);
    } catch (err) {
      console.log(`- facebook config: inválido (${err.message})`);
    }
  } else {
    const hasEnv = Boolean(process.env.FACEBOOK_PAGE_ID && process.env.FACEBOOK_PAGE_ACCESS_TOKEN);
    console.log(`- facebook config: ${hasEnv ? "ok (env)" : "NO (secrets/facebook/page.json)"}`);
  }

  const igConfig = path.join(ROOT, "secrets/instagram/account.json");
  try {
    const cfg = loadInstagramConfig({ configPath: igConfig, fallbackConfigPath: fbConfig });
    const where = cfg.configPath ? path.relative(ROOT, cfg.configPath) : "env";
    console.log(`- instagram config: ok (ig_user_id=${cfg.igUserId}, token=${cfg.tokenPreview}, source=${where})`);
  } catch (err) {
    console.log(`- instagram config: NO (${err.message})`);
  }

  console.log("\nNotas:");
  console.log("- yt-dlp es necesario solo para ingesta por URL de YouTube.");
  console.log("- Si YouTube bloquea yt-dlp con \"Sign in to confirm you're not a bot\", exporta cookies frescas del navegador a secrets/youtube/cookies.txt (o define YTDLP_COOKIES).");
  console.log("- La transcripción usa `npx hyperframes transcribe --model medium --language es` por defecto (o `--model ...`); el primer uso puede descargar whisper-cpp/modelo.");
  console.log("- No se usan servicios de descarga web ni búsqueda automática.");
  console.log("- Upload a YouTube: requiere OAuth (client_secret.json) y aprobación explícita \"APROBAR UPLOAD\". La API key de .env no sirve para subir.");
  console.log("- Upload a Facebook: requiere Página + token de acceso en secrets/facebook/page.json y aprobación explícita \"APROBAR UPLOAD\". Por defecto sube como DRAFT.");
  console.log("- Upload a TikTok: requiere credenciales OAuth en secrets/tictoc/credentials.json (o secrets/tiktok/account.json), autoriza la primera vez y sube al inbox (semiautomático). Requiere aprobación explícita \"APROBAR UPLOAD\".");
  console.log("- Upload a Instagram: requiere cuenta profesional vinculada + ig_user_id y token con permisos de Instagram. La API no soporta borrador; publica con aprobación explícita.");
}

function cmdIngest(args) {
  const slug = resolveSlug(args);
  const p = pathsFor(slug);
  const force = Boolean(args.force);
  ensureBaseDirs(p);

  const url = args.url ? String(args.url) : null;
  const file = args.file ? path.resolve(String(args.file)) : null;
  if ((!url && !file) || (url && file)) {
    throw new Error("Debes indicar exactamente una fuente: --url <youtube-url> o --file <ruta>.");
  }
  if (exists(p.inputJson) && !force) {
    throw new Error(`Ya existe ${p.inputJson}. Usa --force para regenerar la ingesta.`);
  }
  if (!args["reuse-confirmed"] && !args.yes) {
    console.log("Aviso: confirma que tienes autorización para reutilizar este material. Continúa solo si la tienes.");
  }

  const brief = args.brief ? String(args.brief) : "";
  if (brief) writeText(p.briefMd, `# Brief\n\n${brief}\n`);
  else if (!exists(p.briefMd)) writeText(p.briefMd, `# Brief\n\n- Tema:\n- Contexto:\n- Interlocutor esperado:\n- Notas editoriales:\n`);

  let sourceType;
  let metadata = {};
  if (file) {
    if (!exists(file)) throw new Error(`No existe el archivo: ${file}`);
    sourceType = "local";
    const ext = path.extname(file) || ".mp4";
    const original = path.join(p.sourceDir, `video-original${ext}`);
    fs.copyFileSync(file, original);
    fs.copyFileSync(file, p.sourceMp4);
    // Asegurar códec compatible con navegador/HyperFrames (AV1/VP9 pueden renderizar en negro).
    try {
      const probe = ffprobeJson(p.sourceMp4);
      const v = (probe.streams || []).find((s) => s.codec_type === "video") || {};
      const vcodec = String(v.codec_name || "").toLowerCase();
      if (vcodec && vcodec !== "h264") {
        console.log(`Fuente local con códec ${vcodec}; transcodificando a H.264/AAC para compatibilidad de render...`);
        const safeMp4 = path.join(p.sourceDir, "source.h264.mp4");
        runOrThrow("ffmpeg", [
          "-y", "-i", p.sourceMp4,
          "-map", "0:v:0", "-map", "0:a?",
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
          "-c:a", "aac", "-b:a", "192k",
          "-movflags", "+faststart",
          safeMp4,
        ], { stdio: "inherit" });
        fs.renameSync(safeMp4, p.sourceMp4);
      }
    } catch (e) {
      console.warn(`No se pudo verificar/transcodificar códec de fuente local: ${e.message}`);
    }
    stripMediaMetadata(original);
    stripMediaMetadata(p.sourceMp4);
    metadata = { type: "local", originalFile: file, copiedTo: original, metadataStripped: true };
  } else {
    sourceType = "youtube";
    const ytdlp = which("yt-dlp");
    if (!ytdlp) throw new Error("yt-dlp no está instalado. Instálalo para usar ingesta por URL (ej. brew install yt-dlp).");
    // Recuperar el título original antes de descargar los streams. El título
    // es la base editorial del único título de publicación; no debe depender
    // de que la automatización ya lo haya guardado en news-context.json.
    const ytdlpCommon = ["--no-playlist", "--retries", "3", "--fragment-retries", "3", "--extractor-retries", "3", "--socket-timeout", "30"];
    const runYtDlpOrThrow = (args, label) => {
      try {
        return runOrThrowTee(ytdlp, [...ytdlpCookiesArgs(), ...ytdlpCommon, ...args]);
      } catch (err) {
        const msg = String(err?.message || err || "");
        if (/sign in to confirm|confirm you.?re not a bot/i.test(msg)) {
          throw new Error(
            `${msg}\n\nCausa probable: YouTube pidió verificación anti-bot. Configura cookies frescas en secrets/youtube/cookies.txt o exporta YTDLP_COOKIES=/ruta/cookies.txt y reintenta.${label ? ` (${label})` : ""}`,
          );
        }
        throw err;
      }
    };

    let youtubeInfo = null;
    const infoRes = run(ytdlp, [
      ...ytdlpCookiesArgs(),
      ...ytdlpCommon,
      "--dump-single-json",
      "--skip-download",
      url,
    ]);
    if (infoRes.status === 0) {
      try {
        const parsed = JSON.parse(String(infoRes.stdout || ""));
        youtubeInfo = {
          title: String(parsed.title || "").trim(),
          description: String(parsed.description || "").trim(),
          channel: String(parsed.channel || parsed.uploader || "").trim(),
          channelUrl: String(parsed.channel_url || "").trim(),
          uploadDate: String(parsed.upload_date || "").trim(),
          sourceUrl: url,
        };
        metadata = { type: "youtube", ...youtubeInfo, metadataStripped: true };
      } catch {
        console.warn("No se pudo interpretar la metadata de YouTube; se continuará sin título original.");
      }
    } else {
      const infoErr = ((infoRes.stderr || "") + "\n" + (infoRes.stdout || "")).trim();
      if (/sign in to confirm|confirm you.?re not a bot/i.test(infoErr)) {
        console.warn("YouTube pidió verificación anti-bot al leer metadata. Si la descarga falla, configura cookies frescas en secrets/youtube/cookies.txt o YTDLP_COOKIES.");
      } else {
        console.warn("No se pudo recuperar la metadata de YouTube; se continuará sin título original.");
      }
    }
    const outVideo = path.join(p.sourceDir, "video-original.%(ext)s");
    const outAudio = path.join(p.sourceDir, "audio-original.%(ext)s");

    console.log("Descargando vídeo (solo vídeo)...");
    runYtDlpOrThrow([
      // Preferir H.264/AVC para máxima compatibilidad con el renderer de HyperFrames (AV1/VP9 pueden dar vídeo negro).
      "-f", "bv*[vcodec^=avc1][ext=mp4]/bv*[vcodec^=avc1]/bv*[ext=mp4]/bv*/bestvideo[ext=mp4]/bestvideo/best",
      "-o", outVideo,
      url,
    ], "descarga-video");

    console.log("Descargando audio...");
    runYtDlpOrThrow([
      "-f", "bestaudio[ext=m4a]/bestaudio/best",
      "-o", outAudio,
      url,
    ], "descarga-audio");

    const videoOriginal = findFirst(p.sourceDir, /^video-original\.(mp4|mkv|webm|mov|m4v)$/);
    const audioOriginal = findFirst(p.sourceDir, /^audio-original\.(m4a|mp3|wav|webm|opus|aac|mp4)$/);
    if (!videoOriginal) throw new Error("No se encontró el vídeo descargado por yt-dlp.");

    // Crear source.mp4 de trabajo: combinar vídeo+audio cuando existan por separado.
    if (audioOriginal) {
      runOrThrow("ffmpeg", [
        "-y",
        "-i", videoOriginal,
        "-i", audioOriginal,
        "-map", "0:v:0",
        "-map", "1:a:0",
        "-c:v", "copy",
        "-c:a", "aac",
        "-movflags", "+faststart",
        p.sourceMp4,
      ], { stdio: "inherit" });
    } else {
      // El archivo descargado ya puede contener audio; normalizar a mp4.
      runOrThrow("ffmpeg", [
        "-y",
        "-i", videoOriginal,
        "-c", "copy",
        "-movflags", "+faststart",
        p.sourceMp4,
      ], { stdio: "inherit" });
    }

    // Asegurar códec compatible con navegador/HyperFrames (AV1/VP9 pueden renderizar en negro).
    try {
      const probe = ffprobeJson(p.sourceMp4);
      const v = (probe.streams || []).find((s) => s.codec_type === "video") || {};
      const vcodec = String(v.codec_name || "").toLowerCase();
      const browserSafe = vcodec === "h264";
      if (!browserSafe) {
        console.log(`Fuente con códec ${vcodec || "desconocido"}; transcodificando a H.264/AAC para compatibilidad de render...`);
        const safeMp4 = path.join(p.sourceDir, "source.h264.mp4");
        runOrThrow("ffmpeg", [
          "-y", "-i", p.sourceMp4,
          "-map", "0:v:0", "-map", "0:a?",
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
          "-c:a", "aac", "-b:a", "192k",
          "-movflags", "+faststart",
          safeMp4,
        ], { stdio: "inherit" });
        fs.renameSync(safeMp4, p.sourceMp4);
      }
    } catch (e) {
      console.warn(`No se pudo verificar/transcodificar códec de fuente: ${e.message}`);
    }

    // Eliminar metadatos de archivos multimedia descargados/generados.
    stripMediaMetadata(videoOriginal);
    if (audioOriginal) stripMediaMetadata(audioOriginal);
    stripMediaMetadata(p.sourceMp4);
    for (const leftover of fs.readdirSync(p.sourceDir)) {
      if (/\.info\.json$/i.test(leftover)) fs.rmSync(path.join(p.sourceDir, leftover), { force: true });
    }
    if (exists(p.metadataJson)) fs.rmSync(p.metadataJson, { force: true });
    if (!metadata.title) metadata = { type: "youtube", sourceUrl: url, metadataStripped: true };
  }

  if (metadata && Object.keys(metadata).length) {
    writeJson(p.metadataJson, metadata);
  }

  const input = {
    slug,
    type: sourceType,
    url: url || null,
    file: file || null,
    ...(metadata.title ? { title: metadata.title } : {}),
    createdAt: nowIso(),
    reuseConfirmedByUser: Boolean(args["reuse-confirmed"] || args.yes || false),
    brief: brief || null,
    source: {
      sourceMp4: path.relative(ROOT, p.sourceMp4),
      metadataJson: exists(p.metadataJson) ? path.relative(ROOT, p.metadataJson) : null,
    },
  };
  writeJson(p.inputJson, input);
  console.log(`Ingesta lista: ${p.inputJson}`);
  console.log(`Fuente de trabajo: ${p.sourceMp4}`);
}

function findFirst(dir, regex) {
  if (!exists(dir)) return null;
  const files = fs.readdirSync(dir).filter((f) => regex.test(f)).sort();
  return files.length ? path.join(dir, files[0]) : null;
}

function stripMediaMetadata(file) {
  if (!exists(file)) return;
  const dir = path.dirname(file);
  const ext = path.extname(file) || ".mp4";
  const tmp = path.join(dir, `.tmp-nometadata-${path.basename(file, ext)}-${Date.now()}${ext}`);
  runOrThrow("ffmpeg", [
    "-y",
    "-i", file,
    "-map", "0",
    "-map_metadata", "-1",
    "-map_chapters", "-1",
    "-dn",
    "-c", "copy",
    tmp,
  ]);
  fs.renameSync(tmp, file);
}

function ffprobeJson(file) {
  const res = runOrThrow("ffprobe", [
    "-v", "error",
    "-print_format", "json",
    "-show_format",
    "-show_streams",
    file,
  ]);
  return JSON.parse(res.stdout);
}

function cmdAnalyze(args) {
  const slug = resolveSlug(args);
  const p = pathsFor(slug);
  ensureBaseDirs(p);
  if (!exists(p.sourceMp4)) throw new Error(`No existe la fuente: ${p.sourceMp4}. Ejecuta ingest primero.`);
  const force = Boolean(args.force);
  const language = String(args.language || "auto");

  const probe = ffprobeJson(p.sourceMp4);
  const video = (probe.streams || []).find((s) => s.codec_type === "video") || {};
  const audio = (probe.streams || []).find((s) => s.codec_type === "audio") || {};
  const duration = Number(probe.format?.duration || video.duration || 0);
  const fps = parseFps(video.r_frame_rate || video.avg_frame_rate || "30/1");
  const analysis = {
    slug,
    source: path.relative(ROOT, p.sourceMp4),
    analyzedAt: nowIso(),
    duration: round2(duration),
    fps,
    width: Number(video.width || 0),
    height: Number(video.height || 0),
    videoCodec: video.codec_name || null,
    audioCodec: audio.codec_name || null,
    audioChannels: audio.channels || null,
    sampleRate: audio.sample_rate ? Number(audio.sample_rate) : null,
    bitRate: probe.format?.bit_rate ? Number(probe.format.bit_rate) : null,
    formatName: probe.format?.format_name || null,
    transcriptionLanguage: language,
  };
  writeJson(p.analysisJson, analysis);

  // Detectar silencios (best effort)
  try {
    const silences = detectSilences(p.sourceMp4);
    writeJson(path.join(p.work, "silences.json"), { slug, createdAt: nowIso(), silences });
    console.log(`Silencios detectados: ${silences.length}`);
  } catch (e) {
    console.warn(`No se pudieron detectar silencios: ${e.message}`);
  }

  // Detectar cambios de plano/escena (best effort) para split automático
  try {
    const sceneThreshold = args["scene-threshold"] !== undefined ? Number(args["scene-threshold"]) : 0.30;
    const sceneChanges = detectSceneChanges(p.sourceMp4, { threshold: Number.isFinite(sceneThreshold) ? sceneThreshold : 0.30 });
    writeJson(path.join(p.work, "scenes.json"), {
      slug,
      createdAt: nowIso(),
      threshold: Number.isFinite(sceneThreshold) ? sceneThreshold : 0.30,
      count: sceneChanges.length,
      changes: sceneChanges,
    });
    console.log(`Cambios de plano detectados: ${sceneChanges.length}`);
  } catch (e) {
    console.warn(`No se pudieron detectar cambios de plano: ${e.message}`);
  }

  // Keyframes / scene changes (best effort)
  ensureDir(p.keyframesDir);
  const existingFrames = fs.readdirSync(p.keyframesDir).filter((f) => /\.(jpg|png)$/.test(f));
  if (force || existingFrames.length === 0) {
    // scene-based frames, limited
    const scenePattern = path.join(p.keyframesDir, "scene-%03d.jpg");
    run("ffmpeg", [
      "-y", "-i", p.sourceMp4,
      "-vf", "select='gt(scene,0.30)',scale=640:-1",
      "-frames:v", "12",
      "-vsync", "vfr",
      scenePattern,
    ]);
    const framesNow = fs.readdirSync(p.keyframesDir).filter((f) => /\.(jpg|png)$/.test(f));
    if (framesNow.length === 0) {
      // fallback: one frame every N seconds
      run("ffmpeg", [
        "-y", "-i", p.sourceMp4,
        "-vf", "fps=1/15,scale=640:-1",
        "-frames:v", "12",
        path.join(p.keyframesDir, "frame-%03d.jpg"),
      ]);
    }
  }

  // Transcript via HyperFrames (preferred). Do not overwrite unless force.
  if (!exists(p.transcriptJson) || force) {
    const model = String(args.model || "medium");
    console.log(`Transcribiendo con HyperFrames/Whisper (model=${model}, language=${language})...`);
    const transcribeArgs = [
      "transcribe", p.sourceMp4,
      "--model", model,
      "--language", language,
      "--json",
    ];
    const res = hyperframes(transcribeArgs);
    if (res.status !== 0) {
      const msg = (res.stderr || res.stdout || "").trim();
      writeJson(p.transcriptJson, {
        error: "Transcripción no disponible",
        detail: msg,
        createdAt: nowIso(),
        hint: `Ejecuta manualmente: npx hyperframes transcribe <source.mp4> --model ${model} --language ${language} --out reels/work/<slug>/transcript.json`,
      });
      console.warn("No se pudo transcribir automáticamente. Se dejó transcript.json con el error.");
    } else {
      // hyperframes transcribe writes assets/transcript.json next to target by default in some modes;
      // also may print JSON. Try to locate transcript.
      let transcript = null;
      const stdout = (res.stdout || "").trim();
      try {
        const parsed = JSON.parse(stdout);
        if (Array.isArray(parsed)) transcript = parsed;
        else if (parsed && Array.isArray(parsed.words)) transcript = parsed.words;
        else if (parsed && typeof parsed.output === "string" && exists(parsed.output)) transcript = readJson(parsed.output);
        else if (parsed && typeof parsed.path === "string" && exists(parsed.path)) transcript = readJson(parsed.path);
      } catch {
        // ignore
      }
      // common locations
      const candidates = [
        path.join(p.sourceDir, "transcript.json"),
        path.join(ROOT, "assets", "transcript.json"),
        path.join(path.dirname(p.sourceMp4), "transcript.json"),
      ];
      for (const c of candidates) {
        if (!transcript && exists(c)) transcript = readJson(c);
      }
      if (transcript) {
        writeJson(p.transcriptJson, transcript);
      } else {
        // keep stdout as debug
        writeJson(p.transcriptJson, {
          warning: "No se detectó el archivo de transcripción automáticamente.",
          stdout,
          createdAt: nowIso(),
          hint: "Revisa la salida de hyperframes transcribe o genera transcript.json manualmente.",
        });
      }
    }
  } else {
    console.log(`Transcripción existente conservada: ${p.transcriptJson}`);
  }

  console.log(`Análisis listo: ${p.analysisJson}`);
}

function parseFps(rate) {
  if (!rate) return 30;
  const [a, b] = String(rate).split("/").map(Number);
  if (!b) return round2(Number(rate) || 30);
  return round2(a / b);
}

function detectSilences(file, { noise = "-33dB", minDuration = 0.25 } = {}) {
  const res = run("ffmpeg", ["-v", "info", "-i", file, "-af", `silencedetect=noise=${noise}:d=${minDuration}`, "-f", "null", "-"], { stdio: "pipe" });
  const text = (res.stderr || "") + (res.stdout || "");
  const silences = [];
  let currentStart = null;
  for (const line of text.split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*([0-9.]+)/);
    const endMatch = line.match(/silence_end:\s*([0-9.]+)\s*\|/);
    if (startMatch) currentStart = Number(startMatch[1]);
    if (endMatch && currentStart !== null) {
      const end = Number(endMatch[1]);
      if (end > currentStart) silences.push({ start: round2(currentStart), end: round2(end), duration: round2(end - currentStart) });
      currentStart = null;
    }
  }
  return silences;
}

function detectSceneChanges(file, { threshold = 0.30 } = {}) {
  // Usa el filtro scene de ffmpeg y recoge pts_time de frames donde scene score > threshold.
  const res = run("ffmpeg", [
    "-v", "info", "-i", file,
    "-filter:v", `select='gt(scene,${threshold})',showinfo`,
    "-f", "null", "-",
  ], { stdio: "pipe" });
  const text = (res.stderr || "") + (res.stdout || "");
  const times = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.includes("Parsed_showinfo")) continue;
    const m = line.match(/pts_time:([0-9.]+)/);
    if (m) {
      const t = Number(m[1]);
      if (Number.isFinite(t) && t > 0) times.push(round2(t));
    }
  }
  // dedupe/ordenar y eliminar cambios demasiado cercanos
  const uniq = [...new Set(times)].sort((a, b) => a - b);
  const merged = [];
  for (const t of uniq) {
    if (!merged.length || t - merged[merged.length - 1] >= 0.5) merged.push(t);
  }
  return merged.map((time, i) => ({ id: `scene-${String(i + 1).padStart(3, "0")}`, time }));
}

function translateTextsToSpanish(texts, fromLang = "en") {
  if (!Array.isArray(texts) || texts.length === 0) return null;
  const src = String(fromLang || "auto").toLowerCase();
  const from = (src === "auto" || !src) ? "auto" : src;
  const clean = texts.map((t) => String(t || "").trim());

  const isValid = (arr) => Array.isArray(arr) && arr.length === clean.length && arr.every((x) => typeof x === "string" && x.trim());
  const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };
  const sleepMs = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch {} };

  // 1) Ollama local (si hay modelo instalado) — por lotes para no romper con prompts grandes
  try {
    const models = run("bash", ["-lc", "ollama list 2>/dev/null | awk 'NR>1{print $1; exit}'"]);
    const model = (models.stdout || "").trim();
    if (models.status === 0 && model) {
      const batches = chunk(clean, 20);
      const merged = [];
      let ok = true;
      for (let bi = 0; bi < batches.length; bi++) {
        const batch = batches[bi];
        let batchOk = false;
        for (let attempt = 1; attempt <= 2 && !batchOk; attempt++) {
          try {
            const prompt = "Traduce al español fielmente, manteniendo sentido y nombres propios. Devuelve SOLO un JSON array de strings, mismo orden y cantidad. Texto origen (" + from + "):\n" + JSON.stringify(batch);
            const res = run("ollama", ["run", model, prompt], { stdio: "pipe" });
            if (res.status === 0) {
              const out = (res.stdout || "").trim();
              const m = out.match(/\[[\s\S]*\]/);
              if (m) {
                const arr = JSON.parse(m[0]);
                if (Array.isArray(arr) && arr.length === batch.length && arr.every((x) => typeof x === "string" && x.trim())) {
                  merged.push(...arr.map((x) => x.trim()));
                  batchOk = true;
                }
              }
            }
          } catch {}
          if (!batchOk && attempt < 2) sleepMs(400);
        }
        if (!batchOk) { ok = false; break; }
        if (batches.length > 1) console.log(`[translate] ollama lote ${bi + 1}/${batches.length} OK`);
      }
      if (ok && isValid(merged)) return merged;
      if (model) console.warn("[translate] ollama no pudo traducir todos los lotes; se intenta fallback.");
    }
  } catch (e) {
    console.warn(`[translate] fallback ollama no disponible: ${e?.message || e}`);
  }

  // 2) Fallback: python urllib + Google translate endpoint (best effort), por lotes y con reintentos.
  const batches = chunk(clean, 15);
  const merged = [];
  for (let bi = 0; bi < batches.length; bi++) {
    const batch = batches[bi];
    let batchOut = null;
    for (let attempt = 1; attempt <= 3 && !batchOut; attempt++) {
      try {
        const py = `
import json, sys, time, urllib.parse, urllib.request
from_lang = sys.argv[1]
texts = json.loads(sys.argv[2])
out = []
for t in texts:
    last = None
    for attempt in range(3):
        try:
            q = urllib.parse.quote(t)
            url = f"https://translate.googleapis.com/translate_a/single?client=gtx&sl={urllib.parse.quote(from_lang)}&tl=es&dt=t&q={q}"
            req = urllib.request.Request(url, headers={"User-Agent":"Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=20) as r:
                data = json.loads(r.read().decode("utf-8"))
            translated = "".join(part[0] for part in (data[0] or []) if part and part[0]).strip()
            if not translated:
                raise ValueError("empty translation")
            out.append(translated)
            last = None
            break
        except Exception as e:
            last = str(e)
            time.sleep(0.4 * attempt)
    if last is not None:
        raise RuntimeError(last)
print(json.dumps(out, ensure_ascii=False))
`;
        const res = run("python3", ["-c", py, from, JSON.stringify(batch)], { stdio: "pipe" });
        if (res.status === 0) {
          const arr = JSON.parse((res.stdout || "").trim());
          if (Array.isArray(arr) && arr.length === batch.length && arr.every((x) => typeof x === "string" && x.trim())) {
            batchOut = arr.map((x) => x.trim());
          } else {
            console.warn(`[translate] lote ${bi + 1}/${batches.length} intento ${attempt}: respuesta inválida`);
          }
        } else {
          const detail = String(res.stderr || res.stdout || "").trim().slice(-300);
          console.warn(`[translate] lote ${bi + 1}/${batches.length} intento ${attempt} falló${detail ? `: ${detail}` : ""}`);
        }
      } catch (e) {
        console.warn(`[translate] lote ${bi + 1}/${batches.length} intento ${attempt} excepción: ${e?.message || e}`);
      }
      if (!batchOut && attempt < 3) sleepMs(500 * attempt);
    }
    if (!batchOut) {
      console.warn(`[translate] No se pudo traducir el lote ${bi + 1}/${batches.length} (${batch.length} cues).`);
      return null;
    }
    merged.push(...batchOut);
    if (batches.length > 1) console.log(`[translate] google lote ${bi + 1}/${batches.length} OK`);
  }
  return isValid(merged) ? merged : null;
}

function looksSpanishText(text) {
  const t = String(text || "").trim().toLowerCase();
  if (!t) return true;
  // Heurística ligera: si detecta otro idioma con confianza suficiente, no-es.
  const detected = detectLanguageFromText(t);
  if (detected === "es") return true;
  if (detected && detected !== "unknown") return false;
  // Señales rápidas de español
  if (/[áéíóúñ¿¡]/.test(t)) return true;
  const esHits = (t.match(/\b(el|la|los|las|de|que|en|y|un|una|por|con|para|no|se|su|al|del|es|son|fue|como|más|pero|también|gobierno|presidente|votos|contra|favor)\b/g) || []).length;
  const enHits = (t.match(/\b(the|and|for|that|with|this|are|was|were|from|have|has|not|you|your|mr|president|vote|votes|confirmed|without|objection)\b/g) || []).length;
  if (enHits >= 2 && enHits > esHits) return false;
  return true; // indeterminado: no forzar falso positivo
}

function redistributeTranslatedWords(originalWords, translatedText) {
  const words = Array.isArray(originalWords) ? originalWords.map((w) => ({ ...w })) : [];
  const tokens = String(translatedText || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length || !tokens.length) return words;
  const nW = words.length;
  const nT = tokens.length;
  const out = [];
  for (let j = 0; j < nW; j++) {
    const si = Math.floor(j * nT / nW);
    let ei = Math.floor((j + 1) * nT / nW);
    if (j === nW - 1) ei = nT;
    const chunk = tokens.slice(si, ei).join(" ").trim() || tokens[Math.min(j, nT - 1)] || words[j].text;
    out.push({ ...words[j], text: chunk });
  }
  return out;
}

function ensureSpanishCaptions(captions, { analysis = null, transcript = null, force = false, contextLabel = "" } = {}) {
  if (!captions || typeof captions !== "object") return { captions, changed: false, translated: false, blockedReason: null };
  const items = Array.isArray(captions.items) ? captions.items.map((it) => ({ ...it, ...(Array.isArray(it.words) ? { words: it.words.map((w) => ({ ...w })) } : {}) })) : [];
  const next = { ...captions, items, language: "es" };

  const langHint = String(captions.sourceLanguage || analysis?.transcriptionLanguage || analysis?.sourceLanguage || "auto").toLowerCase();
  let srcLang = langHint;

  // Muestra representativa (inicio + medio + fin) para no dejar pasar bloques en otro idioma.
  const sampleIndices = new Set();
  const n = items.length;
  for (let i = 0; i < Math.min(12, n); i++) sampleIndices.add(i);
  for (let i = Math.max(0, Math.floor(n / 2) - 6); i < Math.min(n, Math.floor(n / 2) + 6); i++) sampleIndices.add(i);
  for (let i = Math.max(0, n - 12); i < n; i++) sampleIndices.add(i);
  for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 20))) sampleIndices.add(i);
  const sampleItems = [...sampleIndices].sort((a,b)=>a-b).map((i) => items[i]).filter(Boolean);
  const sampleText = sampleItems.map((it) => it.sourceText || it.text || "").join(" ").trim() ||
    (Array.isArray(transcript) ? transcript.slice(0, 160).map((w) => w.text).join(" ") : "");

  if (!srcLang || srcLang === "auto") {
    const detected = detectLanguageFromText(sampleText);
    if (detected && detected !== "unknown") srcLang = detected;
  }

  const sourceIsSpanish = srcLang === "es" || srcLang === "es-es" || srcLang.startsWith("es");
  const knownNonSpanish = Boolean(srcLang) && srcLang !== "auto" && !sourceIsSpanish;

  // Evaluar texto real (no confiar ciegamente en la etiqueta).
  const sampleIsSpanish = looksSpanishText(sampleText);
  let nonSpanishCount = 0;
  let checkedCount = 0;
  let maxNonSpanishRun = 0;
  let currentRun = 0;
  for (const it of items) {
    const t = String(it.text || "").trim();
    if (!t) continue;
    checkedCount++;
    const isEs = looksSpanishText(t);
    if (!isEs) { nonSpanishCount++; currentRun++; maxNonSpanishRun = Math.max(maxNonSpanishRun, currentRun); }
    else { currentRun = 0; }
  }
  const nonSpanishRatio = checkedCount ? nonSpanishCount / checkedCount : 0;
  const hasNonSpanishBlock = maxNonSpanishRun >= 3;
  const mostlyNonSpanish = nonSpanishRatio >= 0.2;

  // Si la etiqueta dice "es" pero el texto evidencia otro idioma, no confiar en la etiqueta.
  const mislabeledAsSpanish = sourceIsSpanish && (!sampleIsSpanish || mostlyNonSpanish || hasNonSpanishBlock);
  const clearlyNonSpanish = knownNonSpanish || (!sourceIsSpanish && !sampleIsSpanish) || mislabeledAsSpanish;

  // Si ya está en español de forma consistente, solo normalizar.
  if (!clearlyNonSpanish) {
    const changed = captions.language !== "es" || captions.sourceLanguage !== (srcLang || captions.sourceLanguage || "es") || Boolean(captions.translationPending);
    next.sourceLanguage = srcLang || captions.sourceLanguage || "es";
    next.language = "es";
    next.translationPending = false;
    next.blockedReason = null;
    return { captions: next, changed, translated: false, blockedReason: null };
  }

  // Si ya fue traducido de verdad (la mayoría ES y conserva sourceText distinto), no retraducir salvo force.
  const translatedCount = items.filter((it) => it.sourceText && it.text && it.sourceText !== it.text).length;
  const translatedRatio = items.length ? translatedCount / items.length : 0;
  const alreadyTranslated = !force && translatedRatio >= 0.6 && sampleIsSpanish && nonSpanishRatio < 0.1;
  if (alreadyTranslated) {
    next.sourceLanguage = (mislabeledAsSpanish ? (detectLanguageFromText(items.map((it)=>it.sourceText||"").join(" ")) || srcLang || "auto") : (srcLang || "auto"));
    next.language = "es";
    next.translationPending = false;
    next.blockedReason = null;
    return { captions: next, changed: captions.language !== "es" || Boolean(captions.translationPending), translated: false, blockedReason: null };
  }

  const realSourceLang = mislabeledAsSpanish
    ? (detectLanguageFromText(items.slice(0, 40).map((it) => it.sourceText || it.text || "").join(" ")) || "auto")
    : (srcLang || "auto");
  const texts = items.map((it) => String(it.sourceText || it.text || "").trim());
  console.log(`Idioma no español detectado (${realSourceLang})${contextLabel ? ` en ${contextLabel}` : ""}. Traduciendo subtítulos a español...`);
  const translatedTexts = translateTextsToSpanish(texts, realSourceLang === "auto" ? "auto" : realSourceLang);
  if (!translatedTexts || translatedTexts.length !== items.length) {
    next.sourceLanguage = realSourceLang;
    next.language = "es";
    next.needsReview = true;
    next.translationPending = true;
    next.blockedReason = `No se pudieron traducir automáticamente los subtítulos (${realSourceLang} -> es).`;
    next.note = `Traducción automática fallida (${realSourceLang} -> es). Conserva sourceText original; requiere traducción/revisión manual antes de exportar.`;
    // Mantener texto original como borrador visible (marcado pendiente). No se debe publicar sin revisión.
    for (const it of items) {
      if (!it.sourceText) it.sourceText = String(it.text || "").trim();
      it.needsReview = true;
      it.translationPending = true;
    }
    next.items = items;
    return { captions: next, changed: true, translated: false, blockedReason: next.blockedReason };
  }

  for (let i = 0; i < items.length; i++) {
    const original = String(items[i].sourceText || items[i].text || "").trim();
    const translated = String(translatedTexts[i] || "").trim();
    items[i].sourceText = original;
    items[i].text = translated || original;
    if (Array.isArray(items[i].words) && items[i].words.length) {
      items[i].words = redistributeTranslatedWords(items[i].words, items[i].text);
    }
    items[i].needsReview = true;
  }

  next.items = items;
  next.sourceLanguage = realSourceLang;
  next.language = "es";
  next.needsReview = true;
  next.translationPending = false;
  next.blockedReason = null;
  next.translatedAt = nowIso();
  next.note = `Traducción automática al español desde ${realSourceLang}. IMPORTANTE: revisa fidelidad/sentido antes de exportar. sourceText conserva el original.`;
  console.log(`Subtítulos traducidos automáticamente a español (${items.length} cues).`);
  return { captions: next, changed: true, translated: true, blockedReason: null };
}

function cmdCaptions(args) {
  const slug = resolveSlug(args);
  const p = pathsFor(slug);
  ensureBaseDirs(p);
  const force = Boolean(args.force);
  if (!exists(p.transcriptJson)) throw new Error(`No existe transcript.json: ${p.transcriptJson}. Ejecuta analyze primero.`);
  if (exists(p.captionsJson) && !force) {
    throw new Error(`Ya existe ${p.captionsJson}. Usa --force para regenerarlo.`);
  }
  const raw = readJson(p.transcriptJson);
  if (raw && raw.error) {
    const detail = String(raw.detail || raw.message || raw.error || "").trim();
    throw new Error(`La transcripción contiene un error. Revisa ${p.transcriptJson} antes de generar subtítulos.${detail ? `\nDetalle: ${detail}` : ""}`);
  }
  const words = normalizeTranscript(raw);
  if (!words.length) throw new Error("La transcripción no contiene palabras.");

  const analysis = readJson(p.analysisJson, {});
  const fromRaw = String(args.from || args.language || analysis.transcriptionLanguage || analysis.sourceLanguage || "auto");
  let fromLc = fromRaw.toLowerCase();
  if (!fromLc || fromLc === "auto") {
    const sample = words.slice(0, 120).map((w) => w.text).join(" ");
    const detected = detectLanguageFromText(sample);
    if (detected && detected !== "unknown") fromLc = detected;
  }
  const sourceIsSpanish = fromLc === "es" || fromLc === "es-es" || fromLc.startsWith("es");
  const sourceIsUnknown = !fromLc || fromLc === "auto";
  const sourceKnownNonSpanish = !sourceIsUnknown && !sourceIsSpanish;
  const from = fromLc; // resolved language label
  const mode = String(args.mode || "captions-only");
  const headlineSeconds = args["headline-seconds"] ? Number(args["headline-seconds"]) : 3;
  const cues = buildCaptionCues(words, { maxSeconds: 2.4, maxChars: 56, gap: 0.45, maxWords: 7 });
  let needsReview = !sourceIsSpanish;
  const items = cues.map((c) => ({
    start: c.start,
    end: c.end,
    sourceText: c.sourceText,
    // Para idioma no español, se deja el texto original como marcador y requiere traducción/revisión.
    text: c.text,
    needsReview,
    ...(Array.isArray(c.words) && c.words.length ? { words: c.words } : {}),
  }));

  let translatedAutomatically = false;
  if (sourceKnownNonSpanish) {
    console.log(`Idioma no español detectado (${from}). Traduciendo subtítulos a español...`);
    const translatedTexts = translateTextsToSpanish(items.map((it) => it.text), from);
    if (translatedTexts && translatedTexts.length === items.length) {
      for (let i = 0; i < items.length; i++) {
        items[i].sourceText = items[i].sourceText || items[i].text;
        items[i].text = translatedTexts[i];
        if (Array.isArray(items[i].words) && items[i].words.length) {
          items[i].words = redistributeTranslatedWords(items[i].words, items[i].text);
        }
        items[i].needsReview = true; // traducción automática: requiere revisión humana
      }
      translatedAutomatically = true;
      needsReview = true;
      console.log(`Subtítulos traducidos automáticamente a español (${items.length} cues). Revisa fidelidad antes de exportar.`);
    } else {
      console.log("No se pudo traducir automáticamente. Se dejan subtítulos originales pendientes de traducción manual.");
    }
  }

  const captions = {
    version: 1,
    slug,
    createdAt: nowIso(),
    source: path.relative(ROOT, p.sourceMp4),
    sourceLanguage: from,
    language: "es",
    mode,
    style: "viral-reveal",
    headlineSeconds,
    needsReview,
    note: sourceIsSpanish
      ? "Subtítulos automáticos en español (del audio). Revisa cortes y legibilidad. Sin rótulo de título; solo marca + subtítulos."
      : (translatedAutomatically
        ? "Traducción automática al español desde audio no español. IMPORTANTE: revisa fidelidad/sentido antes de exportar. `sourceText` conserva el original. Marca needsReview=false cuando esté revisado. Solo marca + subtítulos."
        : (sourceKnownNonSpanish
          ? "IMPORTANTE: traduce cada `text` al español manteniendo sentido y fidelidad. `sourceText` conserva el original. Marca needsReview=false cuando esté revisado. Sin rótulos de título/contexto; solo marca + subtítulos en español."
          : "Idioma de origen no confirmado (auto). Verifica que los subtítulos estén en español fiel al audio; si el audio no es español, tradúcelos y conserva `sourceText`. Marca needsReview=false cuando esté revisado.")),
    items,
  };
  writeJson(p.captionsJson, captions);

  // Si existe EDL, enlazar subtítulos sin pisar otros campos.
  if (exists(p.edlJson)) {
    const edl = readJson(p.edlJson);
    edl.subtitles = {
      enabled: true,
      language: "es",
      sourceLanguage: from,
      mode,
      style: "viral-reveal",
      headlineSeconds,
      needsReview: !sourceIsSpanish,
      items: items.map(({ start, end, text, sourceText, words }) => ({ start, end, text, sourceText, ...(words ? { words } : {}) })),
    };
    writeJson(p.edlJson, edl);
    console.log(`EDL actualizada con subtítulos: ${p.edlJson}`);
  }

  console.log(`Subtítulos generados: ${p.captionsJson}`);
  if (sourceKnownNonSpanish) {
    console.log("Aviso: el audio parece no ser español. Revisa y traduce `text` en captions.es.json antes de componer/exportar. Los rótulos de titular/contexto se omitirán (se mantiene la marca).");
  } else if (sourceIsUnknown) {
    console.log("Aviso: idioma de origen no confirmado (auto). Verifica que los subtítulos estén en español y fieles al audio antes de exportar.");
  }
}

function cmdSelect(args) {
  const slug = resolveSlug(args);
  const p = pathsFor(slug);
  ensureBaseDirs(p);
  const force = Boolean(args.force);
  if (!exists(p.transcriptJson)) throw new Error(`No existe transcript.json: ${p.transcriptJson}`);
  const raw = readJson(p.transcriptJson);
  if (raw && raw.error) {
    const detail = String(raw.detail || raw.message || raw.error || "").trim();
    throw new Error(`La transcripción contiene un error. Revisa ${p.transcriptJson} antes de seleccionar.${detail ? `\nDetalle: ${detail}` : ""}`);
  }
  const words = normalizeTranscript(raw);
  const segments = transcriptToSegments(words, { maxSeconds: 20, gap: 0.8 });
  const analysis = readJson(p.analysisJson, {});
  const metadata = readJson(p.metadataJson, null);
  const sourceDuration = Number(analysis.duration) || (segments.length ? Math.max(...segments.map((s) => s.end)) : null);
  const candidates = buildCandidates(segments, { maxCandidates: 10, sourceDuration, metadata });

  // Silences info
  const silencesPath = path.join(p.work, "silences.json");
  const silencesData = exists(silencesPath) ? readJson(silencesPath, null) : null;
  const silences = silencesData?.silences || [];

  if (!exists(p.candidatesJson) || force) {
    writeJson(p.candidatesJson, {
      slug,
      createdAt: nowIso(),
      source: path.relative(ROOT, p.sourceMp4),
      segmentsCount: segments.length,
      candidates,
      silences,
      note: "Propuesta heurística inicial. Requiere revisión editorial humana.",
    });
  } else {
    console.log(`Candidates existente conservado: ${p.candidatesJson}`);
  }

  const finalCandidates = readJson(p.candidatesJson).candidates || candidates;
  const existingSubtitles = exists(p.edlJson) ? readJson(p.edlJson).subtitles : (exists(p.captionsJson) ? readJson(p.captionsJson) : null);
  if (!exists(p.edlJson) || force) {
    const edl = buildEdl({ source: path.relative(ROOT, p.sourceMp4), candidates: finalCandidates, subtitles: existingSubtitles });
    writeJson(p.edlJson, edl);
    console.log(`EDL creada: ${p.edlJson}`);
  } else {
    const edl = readJson(p.edlJson);
    if (!edl.subtitles && exists(p.captionsJson)) {
      edl.subtitles = normalizeCaptions(readJson(p.captionsJson));
      writeJson(p.edlJson, edl);
      console.log(`EDL actualizada con subtítulos existentes: ${p.captionsJson}`);
    } else {
      console.log(`EDL existente conservada: ${p.edlJson}`);
    }
  }

  const edl = readJson(p.edlJson);
  const selected = (edl.clips || []).filter((c) => c.selected);
  writeText(p.reviewMd, buildReviewMarkdown({ slug, source: edl.source, selectedClips: selected, subtitles: edl.subtitles || null, silences, cover: edl.cover || null }));
  console.log(`Revisión creada: ${p.reviewMd}`);

  const shouldTighten = args.tighten !== false && args["no-tighten"] !== true;
  if (shouldTighten) {
    const hasSilences = exists(p.silencesJson);
    const hasTranscript = exists(p.transcriptJson);
    if (hasSilences && hasTranscript) {
      console.log("\nAplicando tighten automático (micro-cortes de pausas/silencios)...");
      cmdTighten({ ...args, command: "tighten", force: Boolean(args.force) || Boolean(args.tighten) });
    } else {
      console.log("\nTighten automático omitido (faltan silences.json o transcript.json).");
    }
  }

  // Refrescar título de publicación en base al clip seleccionado (extractivo/IA con fallback).
  try {
    const p2 = pathsFor(slug);
    refreshPublishTitle({ p: p2, force: Boolean(args["refresh-title"]), reason: "select", args });
  } catch (e) {
    console.warn(`Aviso: no se pudo refrescar el título de publicación: ${e.message}`);
  }
}

function cmdTighten(args) {
  const slug = resolveSlug(args);
  const p = pathsFor(slug);
  ensureBaseDirs(p);
  if (!exists(p.edlJson)) throw new Error(`No existe EDL: ${p.edlJson}. Ejecuta select primero.`);
  if (!exists(p.transcriptJson)) throw new Error(`No existe transcript.json: ${p.transcriptJson}. Ejecuta analyze primero.`);

  const dryRun = Boolean(args["dry-run"]);
  const force = Boolean(args.force);
  const selectedOnly = !args.all;
  const minGap = args["min-gap"] !== undefined ? Number(args["min-gap"]) : 0.30;
  const minSilence = args["min-silence"] !== undefined ? Number(args["min-silence"]) : 0.45;
  const pad = args.pad !== undefined ? Number(args.pad) : 0.08;
  const minRange = args["min-range"] !== undefined ? Number(args["min-range"]) : 0.45;
  for (const [name, val] of [["min-gap", minGap], ["min-silence", minSilence], ["pad", pad], ["min-range", minRange]]) {
    if (!Number.isFinite(val) || val < 0) throw new Error(`Valor inválido para --${name}: ${args[name]}`);
  }
  if (pad * 2 >= minGap) console.log("Aviso: --pad es alto respecto a --min-gap; se aplicarán menos recortes.");

  const edl = readJson(p.edlJson);
  const raw = readJson(p.transcriptJson);
  if (raw && raw.error) {
    const detail = String(raw.detail || raw.message || raw.error || "").trim();
    throw new Error(`La transcripción contiene un error. Revisa ${p.transcriptJson} antes de tighten.${detail ? `\nDetalle: ${detail}` : ""}`);
  }
  const words = normalizeTranscript(raw);

  const silencesPath = path.join(p.work, "silences.json");
  const silencesData = exists(silencesPath) ? readJson(silencesPath, null) : null;
  const silences = Array.isArray(silencesData?.silences) ? silencesData.silences : [];

  const beforeSelected = (edl.clips || []).filter((c) => c.selected);
  const beforeDur = round2(beforeSelected.reduce((a, c) => a + clipDuration(c), 0));

  const alreadyTightened = beforeSelected.some((c) => c.tighten && !force);
  if (alreadyTightened && !dryRun) {
    console.log("Aviso: algunos clips ya tienen tighten aplicado. Se recalculará sobre los ranges actuales (usa --force para dejar explícito).");
  }

  const next = tightenEdl(edl, words, silences, { selectedOnly, minGap, minSilence, pad, minRange });
  next.tightenedAt = nowIso();
  next.tightenOptions = { minGap, minSilence, pad, minRange, selectedOnly };

  const afterSelected = (next.clips || []).filter((c) => c.selected);
  const afterDur = round2(afterSelected.reduce((a, c) => a + clipDuration(c), 0));
  const removed = round2(Math.max(0, beforeDur - afterDur));

  console.log(`Tighten (${selectedOnly ? "clips seleccionados" : "todos los clips"})`);
  console.log(`- Duración seleccionada: ${beforeDur}s -> ${afterDur}s (recortado ${removed}s)`);
  for (const clip of afterSelected) {
    const ranges = Array.isArray(clip.ranges) ? clip.ranges : [];
    const old = beforeSelected.find((c) => c.id === clip.id);
    const oldDur = old ? clipDuration(old) : null;
    console.log(`- ${clip.id}: ${ranges.length} rango(s), ${clipDuration(clip)}s${oldDur !== null ? ` (antes ${oldDur}s)` : ""}`);
  }
  if (afterDur > (TARGET.maxDuration || 120)) {
    console.log(`Aviso: la duración seleccionada (${afterDur}s) supera el máximo ${TARGET.maxDuration}s. Ajusta la EDL antes de componer.`);
  } else if (afterDur > (TARGET.preferredDuration || 60)) {
    console.log(`Aviso: la duración seleccionada (${afterDur}s) supera el objetivo de ${TARGET.preferredDuration}s (se permite hasta ${TARGET.maxDuration}s).`);
  }

  if (dryRun) {
    console.log("Dry-run: no se escribió la EDL.");
    return;
  }

  writeJson(p.edlJson, next);
  const selected = (next.clips || []).filter((c) => c.selected);
  writeText(p.reviewMd, buildReviewMarkdown({ slug, source: next.source, selectedClips: selected, subtitles: next.subtitles || null, silences, cover: next.cover || null }));
  console.log(`EDL actualizada: ${p.edlJson}`);
  console.log(`Revisión actualizada: ${p.reviewMd}`);

  try {
    refreshPublishTitle({ p, force: Boolean(args["refresh-title"]), reason: "tighten", args });
  } catch (e) {
    console.warn(`Aviso: no se pudo refrescar el título de publicación: ${e.message}`);
  }
}

function cmdCompose(args) {
  const slug = resolveSlug(args);
  const p = pathsFor(slug);
  ensureBaseDirs(p);
  const force = Boolean(args.force);
  if (!exists(p.edlJson)) throw new Error(`No existe EDL: ${p.edlJson}`);
  if (exists(p.hfIndex) && !force) {
    throw new Error(`Ya existe el proyecto HyperFrames: ${p.hfIndex}. Usa --force para regenerarlo.`);
  }
  const edl = readJson(p.edlJson);

  // Cero aire muerto por defecto: aplica tighten si hay datos y aún no se aplicó.
  if (args["no-tighten"] !== true) {
    const selectedBefore = (edl.clips || []).filter((c) => c.selected);
    const tightenAlready = selectedBefore.some((c) => c && c.tighten);
    const rawTranscript = exists(p.transcriptJson) ? readJson(p.transcriptJson) : null;
    const wordsForTighten = rawTranscript && !rawTranscript.error ? normalizeTranscript(rawTranscript) : [];
    const silencesData = exists(p.silencesJson) ? readJson(p.silencesJson, null) : null;
    const silencesForTighten = Array.isArray(silencesData?.silences) ? silencesData.silences : [];
    if (!tightenAlready && wordsForTighten.length && silencesForTighten.length) {
      const tightened = tightenEdl(edl, wordsForTighten, silencesForTighten, { selectedOnly: true, minGap: 0.30, minSilence: 0.45, pad: 0.08, minRange: 0.45 });
      writeJson(p.edlJson, tightened);
      Object.assign(edl, tightened);
      console.log("Tighten automático aplicado (cero aire muerto).");
    }
  }

  const errors = validateEdl(edl);
  if (errors.length) {
    throw new Error(`EDL inválida:\n- ${errors.join("\n- ")}`);
  }
  const selected = edl.clips.filter((c) => c.selected).sort((a, b) => {
    const aStart = Array.isArray(a.ranges) && a.ranges.length ? a.ranges[0].start : (a.start || 0);
    const bStart = Array.isArray(b.ranges) && b.ranges.length ? b.ranges[0].start : (b.start || 0);
    return aStart - bStart;
  });
  const clipsTotal = round2(selected.reduce((a, c) => {
    const ranges = Array.isArray(c.ranges) && c.ranges.length ? c.ranges : [{ start: c.start, end: c.end }];
    return a + ranges.reduce((s, r) => s + (r.end - r.start), 0);
  }, 0));
  const cover = prepareCoverAsset({ p, edl, selected, args, force });
  if (cover) {
    edl.cover = cover;
    // Persistir cover en EDL para que sea fuente de verdad / editable.
    try { writeJson(p.edlJson, { ...edl, cover }); } catch {}
  }
  const coverDur = (cover?.enabled ? (Number(cover.durationSeconds) || 0) : 0);
  const total = round2(clipsTotal + coverDur);
  const durW = durationWarnings({ clips: selected.map((c) => ({ ...c, selected: true })), cover });
  const maxAllowed = (TARGET.maxDuration || 120) + (TARGET.hardTolerance || 0);
  if (total > maxAllowed) {
    throw new Error(`Duración seleccionada ${total}s supera el máximo ${TARGET.maxDuration}s (margen ${TARGET.hardTolerance || 0}s, incluyendo portada ${coverDur}s).`);
  }
  if (durW.warnings.length) {
    for (const w of durW.warnings) console.log(`Aviso: ${w}`);
  }

  // Prefer captions.es.json (artefacto editable) sobre EDL.subtitles; fallback a EDL.
  let captions = exists(p.captionsJson) ? normalizeCaptions(readJson(p.captionsJson))
    : (edl.subtitles ? normalizeCaptions(edl.subtitles) : null);
  const analysis = exists(p.analysisJson) ? readJson(p.analysisJson, {}) : {};
  const rawTranscript = exists(p.transcriptJson) ? readJson(p.transcriptJson) : null;
  const transcriptWords = (rawTranscript && !rawTranscript.error) ? normalizeTranscript(rawTranscript) : [];

  // Siempre generar subtítulos si faltan (a partir de la transcripción).
  if (!captions && transcriptWords.length) {
    try {
      let lang = String(analysis.transcriptionLanguage || analysis.sourceLanguage || "auto").toLowerCase();
      if (!lang || lang === "auto") {
        const sample = transcriptWords.slice(0, 120).map((w) => w.text).join(" ");
        const detected = detectLanguageFromText(sample);
        if (detected && detected !== "unknown") lang = detected;
      }
      const cues = buildCaptionCues(transcriptWords, { maxSeconds: 2.4, maxChars: 56, gap: 0.45, maxWords: 7 });
      const items = cues.map((c) => ({ start: c.start, end: c.end, text: c.text, sourceText: c.sourceText, ...(Array.isArray(c.words) && c.words.length ? { words: c.words } : {}) }));
      captions = { enabled: true, language: "es", sourceLanguage: lang || "auto", mode: "captions-only", style: "viral-reveal", headlineSeconds: 3, needsReview: false, items };
    } catch (e) {
      console.warn(`No se pudieron generar subtítulos automáticos: ${e.message}`);
    }
  }

  // Regla de proyecto: subtítulos siempre en español. Si el origen no es ES, traducir y persistir.
  let captionsBlockedReason = null;
  const captionsDisabled = captions && (captions.enabled === false || (String(captions.mode || "") === "none" && Array.isArray(captions.items) && captions.items.length === 0));
  if (captions && !captionsDisabled) {
    const ensured = ensureSpanishCaptions(captions, { analysis, transcript: transcriptWords, contextLabel: p.captionsJson });
    captions = ensured.captions;
    captionsBlockedReason = ensured.blockedReason || null;
    // Persistir captions normalizados/traducidos (artefacto editable) SIEMPRE, incluso si hay bloqueo,
    // para que el caso sea recuperable (no dead-end sin archivo).
    const captionsDoc = {
      version: 1,
      slug,
      createdAt: exists(p.captionsJson) ? (readJson(p.captionsJson, {}).createdAt || nowIso()) : nowIso(),
      updatedAt: nowIso(),
      source: path.relative(ROOT, p.sourceMp4),
      sourceLanguage: captions.sourceLanguage || analysis.transcriptionLanguage || analysis.sourceLanguage || "auto",
      language: "es",
      mode: captions.mode || "captions-only",
      style: captions.style || "viral-reveal",
      headlineSeconds: Number(captions.headlineSeconds || 3),
      needsReview: Boolean(captions.needsReview),
      translationPending: Boolean(captions.translationPending) || Boolean(captionsBlockedReason),
      blockedReason: captionsBlockedReason || captions.blockedReason || null,
      note: captions.note || "Subtítulos en español. Revisa fidelidad si fueron traducidos automáticamente.",
      items: Array.isArray(captions.items) ? captions.items : [],
    };
    writeJson(p.captionsJson, captionsDoc);
    // Sincronizar también en EDL para evitar divergencias
    if (exists(p.edlJson)) {
      try {
        const edl2 = readJson(p.edlJson);
        edl2.subtitles = {
          enabled: true,
          language: "es",
          sourceLanguage: captionsDoc.sourceLanguage,
          mode: captionsDoc.mode,
          style: captionsDoc.style,
          headlineSeconds: captionsDoc.headlineSeconds,
          needsReview: captionsDoc.needsReview,
          translationPending: captionsDoc.translationPending,
          blockedReason: captionsDoc.blockedReason,
          items: captionsDoc.items,
        };
        writeJson(p.edlJson, edl2);
      } catch {}
    }
    captions = captionsDoc;
    if (captionsBlockedReason) {
      console.warn(`Aviso (${slug}): ${captionsBlockedReason}`);
      console.warn(`Se guardó ${p.captionsJson} para revisión manual. La exportación/publicación automática quedará bloqueada hasta resolver la traducción.`);
    }
  }

  if (captions?.enabled && captions.needsReview) {
    console.log("Aviso: los subtítulos están marcados como needsReview=true. Revísalos/tradúcelos al español antes de exportar.");
  }

  ensureDir(p.hfDir);
  ensureDir(p.hfCompositions);
  ensureDir(p.hfAssets);

  // Copiar (no symlink) la fuente dentro del proyecto HyperFrames para evitar
  // renders negros/sin audio cuando HyperFrames omite media fuera del proyecto.
  const assetSource = path.join(p.hfAssets, "source.mp4");
  const assetStat = fs.lstatSync(assetSource, { throwIfNoEntry: false });
  if (assetStat?.isSymbolicLink()) {
    fs.rmSync(assetSource, { force: true });
  }
  if (!exists(assetSource)) {
    fs.copyFileSync(p.sourceMp4, assetSource);
  }
  const assetBrandLogo = path.join(p.hfAssets, "el-panoramax-logo.png");
  if (!exists(BRAND_LOGO_SOURCE)) {
    throw new Error(`No existe el logotipo editorial: ${BRAND_LOGO_SOURCE}`);
  }
  if (!exists(assetBrandLogo)) {
    fs.copyFileSync(BRAND_LOGO_SOURCE, assetBrandLogo);
  }
  // Asegurar que la fuente de trabajo no conserva metadatos.
  stripMediaMetadata(p.sourceMp4);
  if (exists(assetSource) && !fs.lstatSync(assetSource).isSymbolicLink()) {
    stripMediaMetadata(assetSource);
  }

  const sourceRelPath = "assets/source.mp4";
  const html = buildCompositionHtml({ projectName: `El Panoramax — ${slug}`, sourceRelPath, selectedClips: selected, captions, cover });
  writeText(p.hfIndex, html);

  let cursor = round2(coverDur);
  let segIdx = 0;
  for (const clip of selected) {
    const ranges = Array.isArray(clip.ranges) && clip.ranges.length ? clip.ranges : [{ start: clip.start, end: clip.end }];
    for (const r of ranges) {
      segIdx++;
      const duration = round2(r.end - r.start);
      if (duration <= 0) continue;
      const sceneId = `scene-${segIdx}`;
      const scene = buildSceneHtml({ clip: { ...clip, sceneId }, sceneStart: cursor, sceneDuration: duration, captions });
      writeText(path.join(p.hfCompositions, `${sceneId}.html`), scene);
      cursor = round2(cursor + duration);
    }
  }

  const captionsLine = captions?.enabled ? `\n- Subtítulos: ${captions.language || "es"} (${captions.mode || "headline-then-captions"}, ${captions.items.length} cues, needsReview=${captions.needsReview})` : "";
  const coverLine = cover?.enabled ? `\n- Portada: ${cover.durationSeconds}s (frame ${cover.sourceFrameAt ?? "auto"}, headline: ${cover.headline ? "sí" : "no"})` : "\n- Portada: desactivada";
  writeText(path.join(p.hfDir, "README.md"), `# HyperFrames — ${slug}\n\nProyecto generado desde edit-decision-list.json.\n- Fuente: ${sourceRelPath}\n- Duración: ${total}s (clips ${clipsTotal}s + portada ${coverDur}s)\n- Clips: ${selected.length}${captionsLine}${coverLine}\n\nNo regenerar con --force si ya hiciste cambios manuales.\n`);
  console.log(`Proyecto HyperFrames creado: ${p.hfIndex}`);
  if (cover?.enabled) console.log(`Portada incluida: ${cover.image} (${cover.durationSeconds}s, frame en ${cover.sourceFrameAt ?? "auto"}s)${cover.headline ? ` — "${cover.headline}"` : " — sin headline"}`);
}

function cmdPreview(args) {
  const slug = resolveSlug(args);
  const p = pathsFor(slug);
  if (!exists(p.hfIndex)) throw new Error(`No existe proyecto HyperFrames: ${p.hfIndex}`);
  const res = hyperframes(["preview", p.hfDir, "--background"]);
  process.stdout.write(res.stdout || "");
  process.stderr.write(res.stderr || "");
  if (res.status !== 0) process.exit(res.status || 1);
}

function findSplitParts(slug) {
  const base = pathsFor(slug);
  const manifest = readJson(base.splitManifestJson, null);
  if (manifest?.parts?.length) return manifest.parts.map((p) => p.slug).filter(Boolean);
  const workRoot = path.join(REELS, "work");
  if (!exists(workRoot)) return [];
  return fs.readdirSync(workRoot)
    .filter((name) => name.startsWith(`${slug}-part-`) && exists(path.join(workRoot, name, "edit-decision-list.json")))
    .sort();
}

function snapToSilence(time, silences, { window = 0.75 } = {}) {
  if (!Array.isArray(silences) || !silences.length) return time;
  let best = time;
  let bestDist = window + 0.001;
  for (const s of silences) {
    const start = Number(s.start);
    const end = Number(s.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    // prefer cut at silence midpoint/end/start depending closeness
    const candidates = [start, end, round2((start + end) / 2)];
    for (const c of candidates) {
      const d = Math.abs(c - time);
      if (d < bestDist) { bestDist = d; best = c; }
    }
  }
  return round2(best);
}

function splitRangeByMax({ start, end, maxSeconds, silences, words }) {
  const out = [];
  let cursor = start;
  while (end - cursor > maxSeconds + 0.2) {
    const target = cursor + maxSeconds;
    let cut = snapToSilence(target, silences, { window: 1.2 });
    // fallback to nearest word boundary
    if (Math.abs(cut - target) > 1.2 && Array.isArray(words) && words.length) {
      let best = target;
      let bestDist = 2.0;
      for (const w of words) {
        const we = Number(w.end);
        if (!Number.isFinite(we) || we <= cursor + 5 || we >= end - 2) continue;
        const d = Math.abs(we - target);
        if (d < bestDist) { bestDist = d; best = we; }
      }
      cut = round2(best);
    }
    // guardrails
    if (cut <= cursor + 5) cut = round2(cursor + maxSeconds);
    if (cut >= end - 2) { cut = round2(end); }
    if (cut <= cursor || cut >= end) { out.push({ start: round2(cursor), end: round2(end) }); return out; }
    out.push({ start: round2(cursor), end: round2(cut) });
    cursor = cut;
  }
  if (end - cursor > 0.2) out.push({ start: round2(cursor), end: round2(end) });
  return out;
}

function buildAutoSplitSegments({ duration, sceneChanges, silences, words, minSeconds = 8, maxSeconds = 120 }) {
  const cutPoints = [0, ...(sceneChanges || []).map((s) => Number(s.time)).filter((t) => Number.isFinite(t) && t > 0 && t < duration), duration]
    .map((t) => round2(t))
    .sort((a, b) => a - b);
  // unique
  const pts = [];
  for (const t of cutPoints) {
    if (!pts.length || t - pts[pts.length - 1] >= 0.25) pts.push(t);
  }
  if (pts[pts.length - 1] < duration) pts.push(round2(duration));
  if (pts[0] > 0) pts.unshift(0);

  // snap boundaries (except 0 and duration) to silence
  for (let i = 1; i < pts.length - 1; i++) {
    pts[i] = Math.max(0, Math.min(duration, snapToSilence(pts[i], silences, { window: 0.75 })));
  }
  // re-sort / dedupe after snapping
  const snapped = [0];
  for (let i = 1; i < pts.length - 1; i++) {
    const t = pts[i];
    if (t > snapped[snapped.length - 1] + 0.25 && t < duration - 0.25) snapped.push(round2(t));
  }
  snapped.push(round2(duration));

  let segs = [];
  for (let i = 0; i < snapped.length - 1; i++) {
    const start = snapped[i];
    const end = snapped[i + 1];
    if (end - start > 0.2) segs.push({ start: round2(start), end: round2(end) });
  }

  // merge tiny segments
  const merged = [];
  for (const seg of segs) {
    if (!merged.length) { merged.push({ ...seg }); continue; }
    const prev = merged[merged.length - 1];
    const prevDur = prev.end - prev.start;
    const dur = seg.end - seg.start;
    if (dur < minSeconds) {
      prev.end = seg.end;
    } else if (prevDur < minSeconds) {
      prev.end = seg.end;
    } else {
      merged.push({ ...seg });
    }
  }
  // if last is tiny, merge back
  while (merged.length > 1 && (merged[merged.length - 1].end - merged[merged.length - 1].start) < minSeconds) {
    const last = merged.pop();
    merged[merged.length - 1].end = last.end;
  }
  segs = merged;

  // split too-long segments
  const finalSegs = [];
  for (const seg of segs) {
    if (seg.end - seg.start > maxSeconds + 0.2) {
      finalSegs.push(...splitRangeByMax({ ...seg, maxSeconds, silences, words }));
    } else {
      finalSegs.push(seg);
    }
  }

  return finalSegs
    .map((s, i) => ({ id: `part-${String(i + 1).padStart(3, "0")}`, start: round2(s.start), end: round2(s.end), duration: round2(s.end - s.start) }))
    .filter((s) => s.duration > 0.5);
}

function defaultCoverHeadline(selected) {
  const first = (selected || [])[0] || {};
  const raw = String(first.headline || first.title || "").trim();
  return sanitizePublishTitle(raw, 110) || cleanOriginalTitle(raw, 110) || "";
}

function prepareCoverAsset({ p, edl, selected, args, force = false }) {
  const noCover = args["no-cover"] === true || args.cover === false || String(args.cover || "").toLowerCase() === "false";
  if (noCover) {
    const existing = normalizeCover(edl?.cover);
    return existing ? { ...existing, enabled: false } : { enabled: false, durationSeconds: 0.033, mode: "auto-frame", image: "assets/cover.jpg", headline: "", showBrand: true, style: "dark-gradient", needsReview: false };
  }

  const first = (selected || [])[0] || null;
  const defaultHeadline = defaultCoverHeadline(selected);
  const existing = normalizeCover(edl?.cover);
  const explicitEnable = args.cover === true || args.cover === "true" || args["cover-frame-at"] !== undefined || args["cover-image"] !== undefined || args["cover-headline"] !== undefined || args["cover-duration"] !== undefined;
  const enabled = explicitEnable ? true : (existing ? existing.enabled : true); // por defecto activo

  const mode = args["cover-image"] ? "manual-image" : (existing?.mode || "auto-frame");
  const durationSeconds = args["cover-duration"] !== undefined
    ? Number(args["cover-duration"])
    : (existing?.durationSeconds ?? 0.033);
  const headline = args["cover-headline"] !== undefined
    ? sanitizePublishTitle(String(args["cover-headline"] || ""), 110)
    : (existing?.headline || defaultHeadline);

  let sourceFrameAt = existing?.sourceFrameAt ?? null;
  if (args["cover-frame-at"] !== undefined) sourceFrameAt = Number(args["cover-frame-at"]);
  if (sourceFrameAt === null || !Number.isFinite(sourceFrameAt)) {
    // Frame nítido cerca del inicio del primer clip seleccionado (evita frame negro/inicial).
    if (first) {
      const ranges = Array.isArray(first.ranges) && first.ranges.length ? first.ranges : [{ start: first.start || 0, end: first.end || 0 }];
      const s = Number(ranges[0]?.start || 0);
      sourceFrameAt = round2(Math.max(0, s + 0.2));
    } else {
      sourceFrameAt = 0.2;
    }
  }
  sourceFrameAt = Math.max(0, round2(sourceFrameAt));

  const coverImageName = "cover.jpg";
  const coverWorkPath = path.join(p.work, coverImageName);
  const coverAssetPath = path.join(p.hfAssets, coverImageName);
  const manualImage = args["cover-image"] ? path.resolve(String(args["cover-image"])) : null;

  ensureDir(p.work);
  ensureDir(p.hfAssets);

  const shouldBuild = force || !exists(coverWorkPath) || Boolean(args["cover-frame-at"]) || Boolean(args["cover-image"]) || !existing;
  if (shouldBuild) {
    const input = (manualImage && exists(manualImage)) ? manualImage : p.sourceMp4;
    if (manualImage && !exists(manualImage)) throw new Error(`No existe la imagen de portada: ${manualImage}`);
    if (!manualImage && !exists(p.sourceMp4)) throw new Error(`No existe fuente para extraer portada: ${p.sourceMp4}`);

    const vf = "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,eq=contrast=1.06:saturation=1.03:brightness=-0.01,unsharp=5:5:0.35:5:5:0.0,format=yuvj420p";
    const ffArgs = ["-y"];
    if (!manualImage) ffArgs.push("-ss", String(sourceFrameAt));
    ffArgs.push("-i", input, "-frames:v", "1", "-vf", vf, "-q:v", "2", coverWorkPath);
    runOrThrow("ffmpeg", ffArgs, { stdio: "pipe" });
  }

  if (!exists(coverWorkPath)) {
    console.warn(`Aviso: no se pudo generar portada en ${coverWorkPath}. Se compone sin portada.`);
    return normalizeCover({ enabled: false, durationSeconds: 0.033, mode, image: "assets/cover.jpg", sourceFrameAt, headline: headline || "", showBrand: true, style: "dark-gradient", needsReview: true });
  }

  // Copiar a assets de HyperFrames (archivo real, no symlink)
  const assetStat = fs.lstatSync(coverAssetPath, { throwIfNoEntry: false });
  if (assetStat?.isSymbolicLink()) fs.rmSync(coverAssetPath, { force: true });
  fs.copyFileSync(coverWorkPath, coverAssetPath);

  return normalizeCover({
    enabled,
    durationSeconds: round2(Number.isFinite(durationSeconds) ? durationSeconds : 0.033),
    mode,
    image: "assets/cover.jpg",
    sourceFrameAt,
    headline: headline || "",
    showBrand: true,
    style: "dark-gradient",
    needsReview: !headline,
  }, { defaultHeadline });
}

function ensureSymlinkOrCopy(target, linkPath) {
  if (exists(linkPath)) return;
  ensureDir(path.dirname(linkPath));
  try {
    fs.symlinkSync(target, linkPath);
  } catch {
    fs.copyFileSync(target, linkPath);
  }
}

function cmdSplit(args) {
  const slug = resolveSlug(args);
  const base = pathsFor(slug);
  ensureBaseDirs(base);
  if (!exists(base.sourceMp4)) throw new Error(`No existe fuente: ${base.sourceMp4}. Ejecuta ingest primero.`);
  if (!exists(base.analysisJson)) throw new Error(`No existe analysis.json: ${base.analysisJson}. Ejecuta analyze primero.`);

  const force = Boolean(args.force);
  const composeAlso = Boolean(args.export) || args.compose === true;
  const doExport = Boolean(args.export);
  const approve = String(args.approve || "");
  const minSeconds = args["min-seconds"] !== undefined ? Number(args["min-seconds"]) : 30;
  const maxSeconds = args["max-seconds"] !== undefined ? Number(args["max-seconds"]) : Number(TARGET.maxDuration || 120);
  const sceneThreshold = args["scene-threshold"] !== undefined ? Number(args["scene-threshold"]) : 0.30;
  for (const [name, val] of [["min-seconds", minSeconds], ["max-seconds", maxSeconds], ["scene-threshold", sceneThreshold]]) {
    if (!Number.isFinite(val) || val <= 0) throw new Error(`Valor inválido para --${name}: ${args[name]}`);
  }

  const analysis = readJson(base.analysisJson, {});
  const duration = Number(analysis.duration) || 0;
  if (!duration) throw new Error("No se pudo leer la duración del vídeo desde analysis.json.");

  let sceneData = exists(base.scenesJson) ? readJson(base.scenesJson, null) : null;
  if (!sceneData || !Array.isArray(sceneData.changes) || (force && !args["keep-scenes"])) {
    console.log("Detectando cambios de plano...");
    const changes = detectSceneChanges(base.sourceMp4, { threshold: sceneThreshold });
    sceneData = { slug, createdAt: nowIso(), threshold: sceneThreshold, count: changes.length, changes };
    writeJson(base.scenesJson, sceneData);
    console.log(`Cambios de plano detectados: ${changes.length}`);
  }
  const sceneChanges = Array.isArray(sceneData?.changes) ? sceneData.changes : [];

  const silencesData = exists(base.silencesJson) ? readJson(base.silencesJson, null) : null;
  const silences = Array.isArray(silencesData?.silences) ? silencesData.silences : [];
  const transcript = exists(base.transcriptJson) ? readJson(base.transcriptJson, []) : [];
  const words = Array.isArray(transcript) || (transcript && Array.isArray(transcript.segments)) || (transcript && Array.isArray(transcript.words))
    ? (function () { try { return normalizeTranscript(transcript); } catch { return []; } })()
    : [];

  const segments = buildAutoSplitSegments({
    duration,
    sceneChanges,
    silences,
    words,
    minSeconds,
    maxSeconds: Math.max(minSeconds + 1, maxSeconds),
  });
  if (!segments.length) throw new Error("No se pudieron generar segmentos de split.");

  const manifest = {
    version: 1,
    slug,
    createdAt: nowIso(),
    source: path.relative(ROOT, base.sourceMp4),
    duration,
    rule: "shot-change",
    options: { minSeconds, maxSeconds, sceneThreshold },
    sceneChanges: sceneChanges.length,
    parts: [],
  };

  console.log(`\nSplit automático por cambio de plano (${segments.length} segmentos):`);
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const partSlug = `${slug}-part-${String(i + 1).padStart(3, "0")}`;
    const part = pathsFor(partSlug);
    ensureBaseDirs(part);

    // Reutilizar fuente y metadatos
    if (!exists(part.sourceMp4) || force) {
      ensureDir(part.sourceDir);
      try {
        if (exists(part.sourceMp4)) fs.rmSync(part.sourceMp4, { force: true });
        fs.symlinkSync(base.sourceMp4, part.sourceMp4);
      } catch {
        fs.copyFileSync(base.sourceMp4, part.sourceMp4);
      }
    }
    // Copiar artefactos de análisis para no retranscribir
    for (const [src, dst] of [
      [base.inputJson, part.inputJson],
      [base.metadataJson, part.metadataJson],
      [base.analysisJson, part.analysisJson],
      [base.transcriptJson, part.transcriptJson],
      [base.silencesJson, part.silencesJson],
      [base.scenesJson, part.scenesJson],
      [base.captionsJson, part.captionsJson],
      [path.join(base.work, "news-context.json"), path.join(part.work, "news-context.json")],
      [path.join(base.work, "publish-meta.json"), path.join(part.work, "publish-meta.json")],
    ]) {
      if (exists(src) && (!exists(dst) || force)) fs.copyFileSync(src, dst);
    }

    const clip = {
      id: "clip-001",
      start: seg.start,
      end: seg.end,
      duration: seg.duration,
      speaker: "",
      location: "",
      title: suggestHeadlineFromTranscript(words, seg.start, seg.end) || "",
      headline: suggestHeadlineFromTranscript(words, seg.start, seg.end) || "",
      titlePosition: "bottom",
      quote: quoteFromTranscript(words, seg.start, seg.end),
      reason: "Segmento generado automáticamente por cambio de plano.",
      confidence: "media",
      contextNeeded: "Verificar contexto antes de publicar.",
      warnings: ["Segmento generado automáticamente por cambio de plano (sin confirmación manual). Revisar si es necesario mergear."],
      selected: true,
    };
    const edl = buildEdl({ source: path.relative(ROOT, part.sourceMp4), candidates: [clip], subtitles: exists(part.captionsJson) ? readJson(part.captionsJson) : null });
    // Force selected
    edl.clips = edl.clips.map((c) => ({ ...c, selected: true }));
    edl.summary.selectedCount = edl.clips.filter((c) => c.selected).length;
    edl.summary.selectedDuration = round2(edl.clips.filter((c) => c.selected).reduce((a, c) => a + clipDuration(c), 0));
    writeJson(part.edlJson, edl);
    writeText(part.reviewMd, buildReviewMarkdown({ slug: partSlug, source: edl.source, selectedClips: edl.clips.filter((c) => c.selected), subtitles: edl.subtitles || null, silences, cover: edl.cover || null }));

    try {
      refreshPublishTitle({ p: part, force: true, reason: "split", args });
    } catch (e) {
      console.warn(`  Aviso: no se pudo refrescar título para ${partSlug}: ${e.message}`);
    }

    manifest.parts.push({
      index: i + 1,
      slug: partSlug,
      start: seg.start,
      end: seg.end,
      duration: seg.duration,
      edl: path.relative(ROOT, part.edlJson),
      finalMp4: path.relative(ROOT, part.finalMp4),
    });

    console.log(`- ${partSlug}: ${secondsToClock(seg.start)} -> ${secondsToClock(seg.end)} (${seg.duration}s)`);

    if (composeAlso) {
      try {
        cmdCompose({ slug: partSlug, force: true });
      } catch (e) {
        console.warn(`  No se pudo componer ${partSlug}: ${e.message}`);
      }
    }
    if (doExport) {
      try {
        exportOne(partSlug, approve);
      } catch (e) {
        console.warn(`  No se pudo exportar ${partSlug}: ${e.message}`);
      }
    }
  }

  writeJson(base.splitManifestJson, manifest);
  console.log(`\nManifest guardado: ${base.splitManifestJson}`);
  console.log(`Total partes: ${manifest.parts.length}`);
  console.log("Sin confirmación manual. Si quieres unir todo: node scripts/reel.mjs merge --slug " + slug);
}

function quoteFromTranscript(words, start, end) {
  const text = (words || [])
    .filter((w) => Number(w.end) > start && Number(w.start) < end)
    .map((w) => w.text)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return text || "Transcripción no disponible para este tramo.";
}

function suggestHeadlineFromTranscript(words, start, end) {
  const text = quoteFromTranscript(words, start, end);
  if (!text || text === "Transcripción no disponible para este tramo.") return null;
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return null;
  const sentences = clean.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const ranked = (sentences.length ? sentences : [clean]).map((s) => ({ s, score: scoreSegment(s) }));
  ranked.sort((a, b) => b.score - a.score || a.s.length - b.s.length);
  for (const cand of ranked) {
    let phrase = cand.s.replace(/^["'“”¿¡\s]+/, "").replace(/["'”\s]+$/, "").trim();
    if (!phrase) continue;
    phrase = phrase.charAt(0).toUpperCase() + phrase.slice(1);
    if (phrase.length > 90) {
      const cut = phrase.slice(0, 91);
      const sep = Math.max(cut.lastIndexOf(", "), cut.lastIndexOf("; "), cut.lastIndexOf(": "), cut.lastIndexOf(" - "));
      if (sep >= 35) phrase = cut.slice(0, sep).trim();
    }
    phrase = phrase.replace(/[,:;\-\s]+$/, "").trim();
    if (phrase.length >= 12 && phrase.length <= 90) return phrase;
  }
  return null;
}

function cmdMerge(args) {
  const slug = resolveSlug(args);
  const base = pathsFor(slug);
  ensureBaseDirs(base);
  const force = Boolean(args.force);
  const outName = String(args.out || "merged");
  const outSlug = `${slug}-${outName}`.replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  const out = pathsFor(outSlug);

  let partSlugs = [];
  if (args.parts) {
    partSlugs = String(args.parts).split(",").map((s) => slugify(s.trim())).filter(Boolean);
  } else {
    partSlugs = findSplitParts(slug);
  }
  if (!partSlugs.length) throw new Error(`No se encontraron partes para mergear. Usa --parts o ejecuta split para "${slug}".`);

  const finals = [];
  for (const ps of partSlugs) {
    const p = pathsFor(ps);
    if (!exists(p.finalMp4)) throw new Error(`Falta el vídeo final de la parte ${ps}: ${p.finalMp4}. Exporta las partes primero.`);
    finals.push(p.finalMp4);
  }

  if (exists(out.finalMp4) && !force) {
    throw new Error(`Ya existe ${out.finalMp4}. Usa --force para sobrescribir.`);
  }
  ensureDir(out.published);
  ensureDir(out.work);

  // concat demuxer
  const listFile = path.join(out.work, "merge-list.txt");
  const listContent = finals.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join("\n") + "\n";
  writeText(listFile, listContent);

  const mergedTmp = path.join(out.published, "merged.tmp.mp4");
  console.log(`Mergeando ${finals.length} vídeos en ${outSlug}...`);
  // Try stream copy first
  let res = run("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", "-movflags", "+faststart", mergedTmp], { stdio: "pipe" });
  if (res.status !== 0) {
    console.log("Copy concat falló, re-codificando...");
    res = runOrThrow("ffmpeg", [
      "-y", "-f", "concat", "-safe", "0", "-i", listFile,
      "-vf", "scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,fps=30",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
      "-c:a", "aac", "-b:a", "192k",
      "-movflags", "+faststart",
      mergedTmp,
    ], { stdio: "inherit" });
  } else {
    // ensure stderr not hiding issues; but ok
  }

  fs.renameSync(mergedTmp, out.finalMp4);
  const probe = ffprobeJson(out.finalMp4);
  const dur = Number(probe.format?.duration || 0);
  writeJson(path.join(out.work, "merge.json"), {
    slug: outSlug,
    createdAt: nowIso(),
    sourceSlug: slug,
    parts: partSlugs,
    finals,
    duration: round2(dur),
    output: path.relative(ROOT, out.finalMp4),
  });
  console.log(`Merge creado: ${out.finalMp4} (${round2(dur)}s)`);
}

function exportOne(slug, approve) {
  const p = pathsFor(slug);
  if (approve !== "APROBAR VIDEO") {
    throw new Error('Exportación bloqueada. Debes pasar --approve "APROBAR VIDEO".');
  }
  if (!exists(p.hfIndex)) throw new Error(`No existe proyecto HyperFrames: ${p.hfIndex}`);
  const edl = exists(p.edlJson) ? readJson(p.edlJson) : null;
  if (edl) {
    const errors = validateEdl(edl);
    if (errors.length) throw new Error(`EDL inválida (${slug}):\n- ${errors.join("\n- ")}`);
  }

  // Regla de proyecto: subtítulos siempre en español antes de exportar.
  if (exists(p.captionsJson)) {
    const captions = normalizeCaptions(readJson(p.captionsJson));
    const captionsDisabled = captions?.enabled === false || (String(captions?.mode || "") === "none" && Array.isArray(captions?.items) && captions.items.length === 0);
    const analysis = exists(p.analysisJson) ? readJson(p.analysisJson, {}) : {};
    const rawTranscript = exists(p.transcriptJson) ? readJson(p.transcriptJson) : null;
    const transcriptWords = (rawTranscript && !rawTranscript.error) ? normalizeTranscript(rawTranscript) : [];
    if (!captionsDisabled) {
    const ensured = ensureSpanishCaptions(captions, { analysis, transcript: transcriptWords, contextLabel: p.captionsJson });
    const nextCaptions = ensured.captions;
    if (ensured.blockedReason) {
      throw new Error(`Exportación bloqueada (${slug}): ${ensured.blockedReason}. Revisa ${p.captionsJson}.`);
    }
    if (ensured.changed) {
      writeJson(p.captionsJson, {
        ...readJson(p.captionsJson, {}),
        ...nextCaptions,
        language: "es",
        updatedAt: nowIso(),
        items: Array.isArray(nextCaptions.items) ? nextCaptions.items : [],
      });
      // mantener EDL sincronizada si existe
      if (exists(p.edlJson)) {
        try {
          const edl2 = readJson(p.edlJson);
          edl2.subtitles = { ...(edl2.subtitles || {}), ...nextCaptions, language: "es" };
          writeJson(p.edlJson, edl2);
        } catch {}
      }
      console.log(`[${slug}] Subtítulos normalizados/traducidos a español antes de exportar.`);
      // Importante: el proyecto HyperFrames ya fue compuesto; si cambian subtítulos, hay que recomponer.
      throw new Error(`Los subtítulos se actualizaron a español para ${slug}. Ejecuta compose de nuevo y luego exporta (para que el render incluya la traducción).`);
    }
    // Si sigue marcado no-español por algún motivo, bloquear.
    const src = String(nextCaptions.sourceLanguage || "").toLowerCase();
    const srcIsEs = src === "es" || src === "es-es" || src.startsWith("es");
    const sampleText = (nextCaptions.items || []).slice(0, 12).map((it) => it.text || "").join(" ");
    if (!srcIsEs && !looksSpanishText(sampleText)) {
      throw new Error(`Exportación bloqueada (${slug}): los subtítulos no están en español. Revisa/traduce ${p.captionsJson}.`);
    }
    } else {
      console.log(`[${slug}] Subtítulos desactivados explícitamente (sin subtítulos).`);
    }
  }

  console.log(`\n[${slug}] Ejecutando hyperframes check...`);
  const check = hyperframes(["check", "--json"], { cwd: p.hfDir });
  process.stdout.write(check.stdout || "");
  process.stderr.write(check.stderr || "");
  if (check.status !== 0) {
    const detail = ((check.stderr || "") + "\n" + (check.stdout || "")).trim();
    const tail = detail.length > 4000 ? detail.slice(-4000) : detail;
    throw new Error(`hyperframes check falló (${slug}). Corrige errores antes de exportar.${tail ? `\n${tail}` : ""}`);
  }

  ensureDir(p.published);
  const out = p.finalMp4;
  console.log(`[${slug}] Renderizando...`);
  const render = hyperframes(["render", "--quality", "delivery", "-o", out], { cwd: p.hfDir, stdio: "inherit" });
  if (render.status !== 0) process.exit(render.status || 1);

  // Guardia: detectar renders rotos (p.ej. fuente AV1 no decodificada por el navegador => vídeo negro/sin audio).
  const renderProbe = ffprobeJson(out);
  const renderStreams = renderProbe.streams || [];
  const renderVideo = renderStreams.find((s) => s.codec_type === "video");
  const renderAudio = renderStreams.find((s) => s.codec_type === "audio");
  const renderDur = Number(renderProbe.format?.duration || 0);
  const renderBitrate = Number(renderProbe.format?.bit_rate || 0);
  const renderIssues = [];
  if (!renderVideo) renderIssues.push("el render no tiene stream de vídeo");
  if (!renderAudio) renderIssues.push("el render no tiene stream de audio (posible fuente con códec no compatible con el renderer, p.ej. AV1)");
  if (renderDur > 0 && renderBitrate > 0 && renderBitrate < 120000) {
    renderIssues.push(`bitrate sospechosamente bajo (${Math.round(renderBitrate / 1000)} kbps para ${round2(renderDur)}s); posible vídeo negro`);
  }
  if (renderIssues.length) {
    throw new Error(`Render inválido (${slug}): ${renderIssues.join("; ")}. Revisa la fuente/códec y vuelve a componer.`);
  }

  console.log(`[${slug}] Aplicando loudnorm (ffmpeg)...`);
  const loudTmp = out.replace(/\.mp4$/i, ".loudnorm.tmp.mp4");
  try {
    runOrThrow("ffmpeg", [
      "-y", "-i", out,
      "-af", "loudnorm=I=-16:TP=-1.5:LRA=11",
      "-c:v", "copy",
      "-c:a", "aac", "-b:a", "192k",
      "-movflags", "+faststart",
      loudTmp,
    ], { stdio: "inherit" });
    fs.renameSync(loudTmp, out);
  } catch (e) {
    if (exists(loudTmp)) fs.rmSync(loudTmp, { force: true });
    throw new Error(`Fallo aplicando loudnorm (${slug}): ${e.message}`);
  }

  console.log(`[${slug}] Verificando salida (resolución/fps/duración)...`);
  const probe = ffprobeJson(out);
  const v = (probe.streams || []).find((s) => s.codec_type === "video") || {};
  const w = Number(v.width || 0);
  const h = Number(v.height || 0);
  const fps = parseFps(v.r_frame_rate || v.avg_frame_rate || "30/1");
  const dur = Number(probe.format?.duration || 0);
  const issues = [];
  if (w !== 1080 || h !== 1920) issues.push(`Resolución ${w}x${h} (esperado 1080x1920)`);
  if (Math.abs(fps - 30) > 1.5) issues.push(`FPS ${fps} (esperado ~30)`);
  const maxAllowed = Number(TARGET.maxDuration || 120) + Number(TARGET.hardTolerance || 3);
  if (dur > maxAllowed) issues.push(`Duración ${round2(dur)}s (>${maxAllowed}s)`);
  if (issues.length) throw new Error(`Verificación fallida (${slug}):\n- ${issues.join("\n- ")}`);

  console.log(`[${slug}] Eliminando metadatos del vídeo final...`);
  stripMediaMetadata(out);
  console.log(`[${slug}] Exportación final creada: ${out}`);
  return out;
}

function pickUploadFile(p, explicitFile) {
  if (explicitFile) {
    const f = path.resolve(String(explicitFile));
    if (!exists(f)) throw new Error(`No existe el archivo indicado: ${f}`);
    return f;
  }
  if (exists(p.finalMp4)) return p.finalMp4;
  throw new Error(`No se encontró vídeo para subir. Exporta primero (${p.finalMp4}) o pasa --file <ruta.mp4>.`);
}

// Hashtag helpers: fuente única en ./lib/tags.mjs

function readOriginalVideoTitle(p) {
  const metadata = exists(p.metadataJson) ? readJson(p.metadataJson, null) : null;
  const input = exists(p.inputJson) ? readJson(p.inputJson, null) : null;
  const newsContextPath = path.join(p.work, "news-context.json");
  const newsContext = exists(newsContextPath) ? readJson(newsContextPath, null) : null;
  return (
    (newsContext?.video?.title && String(newsContext.video.title).trim()) ||
    (metadata?.title && String(metadata.title).trim()) ||
    (metadata?.fulltitle && String(metadata.fulltitle).trim()) ||
    (input?.title && String(input.title).trim()) ||
    ""
  );
}

function clipTextFromEdl(edl, transcriptWords) {
  const selected = Array.isArray(edl?.clips) ? edl.clips.filter((c) => c && c.selected) : [];
  const primary = selected[0] || null;
  if (!primary) return "";
  const ranges = Array.isArray(primary.ranges) && primary.ranges.length
    ? primary.ranges
    : (typeof primary.start === "number" && typeof primary.end === "number" ? [{ start: primary.start, end: primary.end }] : []);
  const rangesNorm = ranges
    .map((r) => ({ start: Number(r.start) || 0, end: Number(r.end) || 0 }))
    .filter((r) => r.end > r.start);
  const text = (transcriptWords || [])
    .filter((w) => rangesNorm.some((r) => Number(w.end) > r.start && Number(w.start) < r.end))
    .map((w) => String(w.text || ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return text || String(primary.quote || "").replace(/\s+/g, " ").trim();
}

function resolveSourceVideoUrl(p, publishMeta = null, args = {}) {
  const explicit = String(args["source-url"] || args.sourceUrl || "").trim();
  if (explicit) return explicit;
  const fromMeta = String(publishMeta?.sourceVideoUrl || publishMeta?.source?.url || "").trim();
  if (fromMeta) return fromMeta;
  const input = exists(p.inputJson) ? readJson(p.inputJson, null) : null;
  const fromInput = String(input?.url || "").trim();
  if (fromInput) return fromInput;
  const news = exists(path.join(p.work, "news-context.json")) ? readJson(path.join(p.work, "news-context.json"), null) : null;
  const fromNews = String(news?.video?.url || "").trim();
  if (fromNews) return fromNews;
  return null;
}

function refreshPublishTitle({ p, force = false, reason = "", args = {} } = {}) {
  const edl = exists(p.edlJson) ? readJson(p.edlJson, null) : null;
  if (!edl || !Array.isArray(edl.clips)) return null;
  const selected = edl.clips.filter((c) => c.selected);
  if (!selected.length) return null;

  const publishMetaPath = path.join(p.work, "publish-meta.json");
  const publishMeta = exists(publishMetaPath) ? readJson(publishMetaPath, null) : {};
  const transcriptRaw = exists(p.transcriptJson) ? readJson(p.transcriptJson, null) : null;
  const transcriptWords = normalizeTranscript(transcriptRaw);
  const originalTitle = readOriginalVideoTitle(p);
  const topicTitle = String(publishMeta?.tema || edl?.news?.tema || publishMeta?.topic || "").trim();

  // Detectar parte (split) para diferenciar ediciones del mismo vídeo original.
  const partMatch = String(p.slug || "").match(/-part-(\d+)$/i);
  const partIndex = partMatch ? Number(partMatch[1]) : null;
  let partTotal = null;
  if (partIndex) {
    const baseSlug = String(p.slug).replace(/-part-\d+$/i, "");
    const manifest = readJson(path.join(path.join(REELS, "work", baseSlug), "split-manifest.json"), null);
    if (manifest && Array.isArray(manifest.parts)) partTotal = manifest.parts.length;
  }

  const derived = derivePublishTitle({
    edl,
    transcriptWords,
    originalTitle,
    topicTitle,
    slug: p.slug,
    partIndex,
    partTotal,
  });

  // IA por defecto mediante OpenCode (modelo configurado por OpenCode o
  // OPENCODE_METADATA_MODEL). TITLE_AI_CMD permite sustituirlo por otro modelo.
  const aiDisabled = args["no-title-ai"] === true || String(process.env.TITLE_AI || "").toLowerCase() === "0";
  const configuredAiCmd = String(args["title-ai-cmd"] || process.env.TITLE_AI_CMD || "").trim();
  const aiModel = String(process.env.OPENCODE_METADATA_MODEL || "opencode/deepseek-v4.1-flash-free").trim();
  const aiCmd = configuredAiCmd || `opencode run --auto --format json${aiModel ? ` --model ${JSON.stringify(aiModel)}` : ""} "$(cat)"`;
  const aiTimeoutMs = Number(args["title-ai-timeout-ms"] || process.env.TITLE_AI_TIMEOUT_MS || 30000);
  let aiInfo = null;
  let aiTags = [];

  // Tags virales reales observados en YouTube (fuente + canales configurados). Nunca inventar.
  const clipText = clipTextFromEdl(edl, transcriptWords).slice(0, 4000);
  const sourceVideoUrl = resolveSourceVideoUrl(p, publishMeta, args);
  const tagsContext = {
    originalTitle: originalTitle || derived.originalTitle || "",
    topicTitle,
    clipText,
    newsTema: topicTitle,
    description: String(publishMeta?.description || ""),
  };
  let viralTagPlan = { selected: [], pool: [], sourceVideo: null, channels: [], entriesCount: 0 };
  try {
    viralTagPlan = planViralTags({
      sourceVideoUrl,
      configPath: path.join(ROOT, "config", "youtube-channels.json"),
      maxVideosPerChannel: 10,
      topPerChannel: 5,
      cacheDir: path.join(ROOT, "reels", "work", "_cache", "youtube-tags"),
      context: tagsContext,
      limit: 12,
      logger: console,
    });
    if (viralTagPlan.selected.length) {
      console.log(`Tags virales observados (YouTube): ${viralTagPlan.selected.join(", ")}`);
    } else {
      console.log("No se encontraron tags virales observados en YouTube; se usarán solo tags de marca/observados previos.");
    }
  } catch (err) {
    console.warn(`No se pudieron obtener tags virales de YouTube (fallback seguro): ${err.message}`);
  }

  if (!aiDisabled && aiCmd) {
    const newsTags = Array.isArray(publishMeta?.tags) ? publishMeta.tags : [];
    const metadataPrompt = buildMetadataPrompt({
      originalTitle: originalTitle || derived.originalTitle || "",
      topicTitle,
      clipText,
      newsTags,
      candidateTags: viralTagPlan.selected.length ? viralTagPlan.selected : viralTagPlan.pool.slice(0, 30).map((t) => t.tag),
    });
    const metadataAi = generateMetadataWithCommand({ cmd: aiCmd, prompt: metadataPrompt, timeoutMs: aiTimeoutMs });
    const aiCandidate = metadataAi.ok ? metadataAi.metadata?.title : "";
    const aiCandidateTags = metadataAi.ok && Array.isArray(metadataAi.metadata?.tags)
      ? metadataAi.metadata.tags : [];
    // Compatibilidad con comandos antiguos que devuelven únicamente una línea.
    const legacyAi = !aiCandidate && configuredAiCmd
      ? generateTitleWithCommand({
        cmd: aiCmd,
        prompt: buildTitlePrompt({
          originalTitle: originalTitle || derived.originalTitle || "",
          topicTitle,
          clipText,
          speaker: selected[0]?.speaker || "",
        }),
        timeoutMs: aiTimeoutMs,
      })
      : null;
    const ai = aiCandidate
      ? { ok: true, title: aiCandidate, tags: aiCandidateTags }
      : legacyAi;
    if (ai?.ok) {
      const validated = validateAiTitle(ai.title, {
        originalTitle: originalTitle || derived.originalTitle || "",
        topicTitle,
        clipText,
      });
      const aiTitle = cleanOriginalTitle(validated.title || ai.title, 100);
      const norm = (s) => String(s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
      const originalNorm = norm(derived.originalTitle || originalTitle);
      const aiNorm = norm(aiTitle);
      const originalTokens = originalNorm.split(" ").filter((t) => t.length >= 4);
      const aiTokenSet = new Set(aiNorm.split(" ").filter((t) => t.length >= 4));
      const overlap = originalTokens.filter((t) => aiTokenSet.has(t)).length;
      const overlapRatio = originalTokens.length ? overlap / originalTokens.length : 1;
      const anchor = originalNorm.slice(0, Math.min(28, originalNorm.length));
      const anchorHit = anchor && aiNorm.includes(anchor);
      // El original de YouTube manda: aceptar IA solo si mantiene ancla fuerte al original.
      const anchoredToOriginal = !originalNorm ? true : (anchorHit || overlapRatio >= 0.45);
       const lint = lintPublishTitle(aiTitle, {
         originalTitle: derived.originalTitle || originalTitle,
         topicTitle,
         clipText,
         description: String(publishMeta?.description || ""),
         slug: p.slug,
       });
      // Tags: solo los observados en YouTube (hard gate, no inventados).
      const observedPool = viralTagPlan.pool || [];
      const filteredAiTags = filterToObservedTags(ai.tags || [], observedPool);
      const droppedAiTags = (Array.isArray(ai.tags) ? ai.tags : []).filter((t) => !filteredAiTags.some((k) => tagKey(k) === tagKey(t)));
      if (droppedAiTags.length) {
        console.log(`Tags IA descartados por no observados/no permitidos: ${droppedAiTags.join(", ")}`);
      }
      if (validated.ok && aiTitle && anchoredToOriginal && lint.ok) {
        aiTags = filteredAiTags;
        aiInfo = {
          used: true, accepted: true, title: aiTitle, source: "ai", cmd: aiCmd,
          anchoredToOriginal, anchorOverlap: round2(overlapRatio), lint,
          tags: aiTags,
          droppedInventedTags: droppedAiTags,
        };
      } else {
        const reasons = [
          ...(validated.reasons || []),
          ...(!anchoredToOriginal && originalNorm ? ["desanclado-del-original"] : []),
          ...(!lint.ok ? lint.warnings.map((w) => `calidad:${w}`) : []),
        ];
        aiInfo = { used: true, accepted: false, source: "ai", cmd: aiCmd, rejectedTitle: ai.title, reasons, anchorOverlap: round2(overlapRatio), lint, droppedInventedTags: droppedAiTags };
        console.log(`Título IA rechazado (fallback): ${reasons.join(", ") || "no válido"}`);
      }
    } else {
      aiInfo = { used: true, accepted: false, source: "ai", cmd: aiCmd, error: ai?.error || metadataAi.error };
      console.log(`IA de metadatos no disponible (fallback): ${aiInfo.error}`);
    }
  }

  const finalDerived = (aiInfo?.accepted && aiInfo.title)
    ? { ...derived, title: aiInfo.title, source: "ai", aiTitle: aiInfo.title, warnings: [], qualityScore: undefined }
    : derived;

  const derivedLint = lintPublishTitle(finalDerived.title, {
    originalTitle: derived.originalTitle || originalTitle,
    topicTitle,
    clipText,
    description: String(publishMeta?.description || ""),
    slug: p.slug,
  });

  const current = String(publishMeta?.title || "").trim();
  const isGenericCurrent = isGenericPublishTitle(current, { topicTitle, slug: p.slug });
  const prevSource = String(publishMeta?.titleSource || "");
  const currentLint = current ? lintPublishTitle(current, {
    originalTitle: derived.originalTitle || originalTitle,
    topicTitle,
    clipText,
    description: String(publishMeta?.description || ""),
    slug: p.slug,
  }) : null;
  // Solo se conserva una edición manual si supera la misma puerta de calidad
  // que un título automático. Los títulos antiguos no reciben una excepción.
  const prevLooksManual = ["manual-or-existing", "manual", "edl"].includes(prevSource)
    && Boolean(currentLint?.ok);
  const shouldUpdate = force || !prevLooksManual || isGenericCurrent;
  let selectedTitle = !shouldUpdate && current ? current : finalDerived.title;
  let selectedSource = !shouldUpdate && current ? prevSource : finalDerived.source;
  let finalLint = !shouldUpdate && current ? currentLint : derivedLint;
  let titleImprovement = null;

  if (!finalLint?.ok) {
    const reasons = (finalLint?.critical || finalLint?.warnings || ["calidad-insuficiente"]).join(", ");
    console.warn(`Título no alcanza 8/10 (${finalLint?.score ?? 0}/10: ${reasons}). Intentando mejora automática...`);

    if (!aiDisabled && aiCmd) {
      const newsTags = Array.isArray(publishMeta?.tags) ? publishMeta.tags : [];
      const feedbackPrompt = buildMetadataPrompt({
        originalTitle: originalTitle || derived.originalTitle || "",
        topicTitle,
        clipText,
        newsTags,
        candidateTags: viralTagPlan.selected.length ? viralTagPlan.selected : viralTagPlan.pool.slice(0, 30).map((t) => t.tag),
      }) + `\n\nIMPORTANTE: el título anterior fue rechazado por calidad (${finalLint?.score ?? 0}/10). Problemas: ${reasons}. Corrige esos problemas manteniendo fidelidad al clip y al original, y congruencia con la descripción. Devuelve solo JSON.`;
      const retry = generateMetadataWithCommand({ cmd: aiCmd, prompt: feedbackPrompt, timeoutMs: aiTimeoutMs });
      const retryTitle = retry.ok ? String(retry?.metadata?.title || "").trim() : "";
      if (retryTitle) {
        const validated = validateAiTitle(retryTitle, { originalTitle: originalTitle || derived.originalTitle || "", topicTitle, clipText });
        const cleaned = cleanOriginalTitle(validated.title || retryTitle, 100);
        const lint = lintPublishTitle(cleaned, { originalTitle: derived.originalTitle || originalTitle, topicTitle, clipText, description: String(publishMeta?.description || ""), slug: p.slug });
        titleImprovement = { attempted: true, accepted: Boolean(validated.ok && lint.ok), score: lint.score, warnings: lint.warnings, title: cleaned };
        if (validated.ok && lint.ok) {
          selectedTitle = cleaned;
          selectedSource = "ai-improved";
          finalLint = lint;
          console.log(`Título mejorado automáticamente (${lint.score}/10): ${cleaned}`);
        } else {
          console.warn(`Mejora automática no superó la puerta (${lint.score}/10). Se elegirá el mejor candidato disponible.`);
        }
      } else {
        console.warn(`Mejora automática no disponible: ${retry?.error || "sin respuesta"}`);
        titleImprovement = { attempted: true, accepted: false, error: retry?.error || "sin respuesta" };
      }
    } else {
      console.warn("Mejora automática omitida (IA desactivada/no configurada).");
      titleImprovement = { attempted: false, reason: "ai-disabled" };
    }

    if (!finalLint?.ok) {
      const candidates = [
        { title: selectedTitle, source: selectedSource, lint: finalLint },
        { title: finalDerived.title, source: finalDerived.source || "derived", lint: derivedLint },
        { title: cleanOriginalTitle(originalTitle || "", 100), source: "original-video-title", lint: lintPublishTitle(cleanOriginalTitle(originalTitle || "", 100), { originalTitle: derived.originalTitle || originalTitle, topicTitle, clipText, description: String(publishMeta?.description || ""), slug: p.slug }) },
      ].filter((c) => String(c.title || "").trim());
      const seen = new Set();
      const uniq = [];
      for (const c of candidates) {
        const k = String(c.title || "").toLowerCase().replace(/\s+/g, " ").trim();
        if (!k || seen.has(k)) continue;
        seen.add(k);
        uniq.push(c);
      }
      uniq.sort((a, b) => (Number(b.lint?.score) || 0) - (Number(a.lint?.score) || 0));
      const best = uniq[0];
      if (best?.title) {
        selectedTitle = best.title;
        selectedSource = best.source;
        finalLint = best.lint || finalLint;
      }
      const finalReasons = (finalLint?.critical || finalLint?.warnings || ["calidad-insuficiente"]).join(", ");
      console.warn(`Título aplicado con aviso de calidad (${finalLint?.score ?? 0}/10: ${finalReasons}). No se cancela la salida/subida.`);
    }
  }

  const nextMeta = { ...(publishMeta && typeof publishMeta === "object" ? publishMeta : {}) };
  if (!nextMeta.title || shouldUpdate) nextMeta.title = selectedTitle;
  nextMeta.titleSource = selectedSource || (nextMeta.titleSource || "manual-or-existing");
  nextMeta.titleDerivedAt = nowIso();
  nextMeta.titleDerivation = {
    reason: reason || "auto",
     source: selectedSource,
    originalTitle: derived.originalTitle || "",
    topicTitle: derived.topicTitle || "",
    extractiveTitle: derived.extractiveTitle || "",
    partIndex: partIndex || undefined,
    partTotal: partTotal || undefined,
    ai: aiInfo,
     keptExisting: !shouldUpdate,
    quality: finalLint,
    improvement: titleImprovement,
  };
  const observedPool = viralTagPlan.pool || [];
  const observedSelected = viralTagPlan.selected || [];
  const safeAiTags = filterToObservedTags(aiTags, observedPool);
  // Prioridad: selección IA (pero ya filtrada al pool observado) > ranking determinista observado.
  const viralTags = (safeAiTags.length ? safeAiTags : observedSelected).slice(0, 15);

  // Hard gate final: nada inventado. Solo tags observados en YouTube + marca.
  const finalTags = [];
  const seenTag = new Set();
  const pushTag = (raw) => {
    const value = String(raw || "").trim();
    const key = tagKey(value) || value.toLowerCase();
    if (!value || !key || seenTag.has(key)) return;
    seenTag.add(key);
    finalTags.push(value);
  };
  pushTag("El Panoramax");
  for (const tag of filterToObservedTags(viralTags, observedPool)) pushTag(tag);

  // Si no hubo pool observado (yt-dlp falló / sin tags), conservar solo tags previos que ya fueran observados.
  if (observedPool.length === 0 && Array.isArray(publishMeta?.tagsObserved) && publishMeta.tagsObserved.length) {
    for (const tag of publishMeta.tagsObserved) pushTag(tag);
  }

  nextMeta.tags = finalTags.slice(0, 30);
  nextMeta.tagsSource = observedPool.length ? "youtube-observed" : (publishMeta?.tagsSource || "brand-only");
  nextMeta.tagsObservedAt = nowIso();
  nextMeta.tagsObserved = filterToObservedTags(viralTags, observedPool);
  // Mantener hashtags de descripción alineados con los tags finales (bloque corto).
  const descHashtags = selectHashtagsForDescription(nextMeta.tags, { max: 6, brand: "El Panoramax" });
  if (nextMeta.description) {
    nextMeta.description = replaceTrailingHashtagBlock(String(nextMeta.description), descHashtags);
  }
  nextMeta.descriptionHashtags = descHashtags;
  nextMeta.tagsPlan = {
    sourceVideo: viralTagPlan.sourceVideo || null,
    channels: (viralTagPlan.channels || []).slice(0, 10),
    poolSize: observedPool.length,
    entriesCount: viralTagPlan.entriesCount || 0,
    selected: finalTags.slice(0, 30),
    descriptionHashtags: descHashtags,
  };
  if (topicTitle && !nextMeta.tema) nextMeta.tema = topicTitle;
  ensureDir(p.work);
  writeJson(publishMetaPath, nextMeta);

  // Mantener la composición sincronizada con el metadato de publicación.
  const edlProjectTitle = String(edl.projectTitle || "").trim();
  const edlProjectTitleSource = String(edl.projectTitleSource || "").trim();
  const edlManualTitle = ["manual", "manual-or-existing", "edl"].includes(edlProjectTitleSource)
    && edlProjectTitle && !isGenericPublishTitle(edlProjectTitle, { topicTitle, slug: p.slug });
  const edlPublishTitleManual = String(edl?.publish?.title || "").trim();
  const edlHasExplicitPublishTitle = edlPublishTitleManual && !isGenericPublishTitle(edlPublishTitleManual, { topicTitle, slug: p.slug });
  const edlGeneric = isGenericPublishTitle(edlProjectTitle, { topicTitle, slug: p.slug });
  let edlDirty = false;
  if (!edlManualTitle && !edlHasExplicitPublishTitle && (force || edlGeneric || shouldUpdate)) {
    edl.projectTitle = nextMeta.title;
    edl.projectTitleSource = nextMeta.titleSource;
    edlDirty = true;
  }
  // Refrescar bloque de hashtags en descripciones de EDL (sin tocar el texto manual).
  if (edl.publish && typeof edl.publish === "object" && edl.publish.description) {
    const next = replaceTrailingHashtagBlock(String(edl.publish.description), descHashtags);
    if (next !== edl.publish.description) { edl.publish.description = next; edlDirty = true; }
  }
  if (edl.projectDescription) {
    const next = replaceTrailingHashtagBlock(String(edl.projectDescription), descHashtags);
    if (next !== edl.projectDescription) { edl.projectDescription = next; edlDirty = true; }
  }
  if (edlDirty) writeJson(p.edlJson, edl);

  const changed = current !== nextMeta.title;
  console.log(`Título publicación: "${nextMeta.title}"${changed ? " (actualizado)" : " (conservado)"} [${nextMeta.titleSource}]`);
  if (derived.topicTitle && derived.topicTitle !== nextMeta.title) console.log(`Tema (contexto): "${derived.topicTitle}"`);
  if (derived.originalTitle && derived.originalTitle !== nextMeta.title) console.log(`Título original (YouTube, base): "${derived.originalTitle}"`);
  if (finalLint.warnings.length) console.log(`Avisos título: ${finalLint.warnings.join(", ")}`);
  return { ...finalDerived, title: nextMeta.title, source: selectedSource, changed, publishMetaPath, ai: aiInfo, quality: finalLint };
}

function buildUploadMetadata({ p, args }) {
  let edl = exists(p.edlJson) ? readJson(p.edlJson, null) : null;
  const publishMetaPath = path.join(p.work, "publish-meta.json");
  let existing = exists(publishMetaPath) ? readJson(publishMetaPath, null) : null;

  // Toda subida sin título explícito debe pasar por la generación actual.
  // Esto corrige trabajos antiguos y evita reutilizar títulos que no alcanzan
  // la puerta de calidad.
  if (!args.title) {
    refreshPublishTitle({ p, force: true, reason: "upload", args });
    edl = exists(p.edlJson) ? readJson(p.edlJson, null) : null;
    existing = exists(publishMetaPath) ? readJson(publishMetaPath, null) : null;
  }
  const topicTitle = String(existing?.tema || edl?.news?.tema || "").trim();
  const edlPublishTitle = String(edl?.publish?.title || "").trim();
  const edlProjectTitle = String(edl?.projectTitle || "").trim();
  const edlProjectTitleSource = String(edl?.projectTitleSource || "").trim();
  const edlManualTitleSource = ["manual", "manual-or-existing", "edl"].includes(edlProjectTitleSource);
  const edlPublishTitleUsable = edlPublishTitle && !isGenericPublishTitle(edlPublishTitle, { topicTitle, slug: p.slug });
  const edlProjectTitleUsable = edlProjectTitle && !isGenericPublishTitle(edlProjectTitle, { topicTitle, slug: p.slug })
    && (edlManualTitleSource || !edlProjectTitleSource);
  const publishMeta = exists(publishMetaPath) ? readJson(publishMetaPath, null) : null;
  const selected = (edl?.clips || []).filter((c) => c.selected);
  const primary = selected[0] || (edl?.clips || [])[0] || null;

  const titleArg = args.title ? String(args.title).trim() : "";
  const metaTitle = publishMeta?.title ? String(publishMeta.title).trim() : "";
  const originalTitle = readOriginalVideoTitle(p);

  // Título canónico: prioridad a publish.title explícito de la EDL, luego
  // projectTitle manual de la EDL, luego publish-meta, y por último derivación.
  let derived = null;
  const norm = (s) => String(s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  const originalClean = cleanOriginalTitle(originalTitle, 100);
  const originalAnchor = norm(originalClean).slice(0, Math.min(28, norm(originalClean).length));
  const metaTitleAnchored = !originalAnchor || norm(metaTitle).includes(originalAnchor);
  const metaSource = String(publishMeta?.titleSource || "");
  const metaManual = metaSource === "manual-or-existing" || metaSource === "edl" || metaSource === "manual";
  const metaAi = metaSource === "ai";
  const metaTitleUsable = metaTitle && !isGenericPublishTitle(metaTitle, { topicTitle, slug: p.slug })
    && (metaManual || metaAi || metaTitleAnchored || !originalClean);
  if (!titleArg && !edlPublishTitleUsable && !edlProjectTitleUsable && !metaTitleUsable) {
    const transcriptRaw = exists(p.transcriptJson) ? readJson(p.transcriptJson, null) : null;
    const transcriptWords = normalizeTranscript(transcriptRaw);
    const partMatch = String(p.slug || "").match(/-part-(\d+)$/i);
    const partIndex = partMatch ? Number(partMatch[1]) : null;
    let partTotal = null;
    if (partIndex) {
      const baseSlug = String(p.slug).replace(/-part-\d+$/i, "");
      const manifest = readJson(path.join(path.join(REELS, "work", baseSlug), "split-manifest.json"), null);
      if (manifest && Array.isArray(manifest.parts)) partTotal = manifest.parts.length;
    }
    derived = derivePublishTitle({ edl, transcriptWords, originalTitle, topicTitle, slug: p.slug, partIndex, partTotal });
  }
  const title =
    titleArg ||
    (edlPublishTitleUsable ? edlPublishTitle : "") ||
    (edlProjectTitleUsable ? edlProjectTitle : "") ||
    (metaTitleUsable ? metaTitle : "") ||
    (derived?.title || "");

  const tagsArg = args.tags ? String(args.tags) : "";
  const tags = tagsArg
    ? tagsArg.split(",").map((t) => t.trim()).filter(Boolean)
    : (Array.isArray(publishMeta?.tags) && publishMeta.tags.length
      ? publishMeta.tags.map((t) => String(t).trim()).filter(Boolean)
      : ["El Panoramax"]);

  const descArg = args.description ? String(args.description).trim() : "";
  const edlPublishDescription = String(edl?.publish?.description || "").trim();
  let description = descArg;
  if (!description && edlPublishDescription) {
    description = edlPublishDescription;
  }
  if (!description && publishMeta?.description) {
    description = String(publishMeta.description).trim();
  }
  if (!description) {
    const lines = [];
    if (primary?.headline && !isGenericPublishTitle(primary.headline, { topicTitle, slug: p.slug })) {
      lines.push(String(primary.headline).trim());
    }
    const speaker = primary?.speaker && primary.speaker !== "Interlocutor desconocido" ? String(primary.speaker).trim() : "";
    const location = primary?.location ? String(primary.location).trim() : "";
    const ctx = [speaker, location].filter(Boolean).join(" · ");
    if (ctx) lines.push(ctx);
    if (primary?.quote) {
      const q = String(primary.quote).trim();
      if (q) lines.push("", `"${q}"`);
    }
    // Descripción: pocos hashtags relevantes. Los tags completos se envían como metadata de YouTube.
    const hashtags = selectHashtagsForDescription(tags, { max: 6, brand: "El Panoramax" });
    if (hashtags.length) {
      lines.push("");
      lines.push(hashtags.join(" "));
    }
    description = lines.join("\n").trim();
  } else if (!descArg) {
    // Los tags/hashtags se gestionan automáticamente (observados en YouTube). Si la
    // descripción guardada ya trae hashtags viejos, reemplazarlos por los actuales.
    // Se limita el bloque de descripción; los tags completos quedan en metadata.
    const hashtags = selectHashtagsForDescription(tags, { max: 6, brand: "El Panoramax" });
    description = replaceTrailingHashtagBlock(description, hashtags);
  }

  // La publicación no puede continuar con un título heredado o un título
  // explícito que no describa el clip y la descripción de este mismo slug.
  let transcriptWords = [];
  if (exists(p.transcriptJson)) {
    const transcriptRaw = readJson(p.transcriptJson, null);
    if (transcriptRaw && !transcriptRaw.error) transcriptWords = normalizeTranscript(transcriptRaw);
  }
  const clipText = clipTextFromEdl(edl, transcriptWords) || String(primary?.quote || "").trim();
  const titleQuality = lintPublishTitle(title, {
    originalTitle,
    topicTitle,
    clipText,
    description,
    slug: p.slug,
  });
  if (!titleQuality.ok) {
    const reasons = (titleQuality.critical || titleQuality.warnings || ["calidad-insuficiente"]).join(", ");
    console.warn(`Aviso de calidad de título (${titleQuality.score}/10: ${reasons}). Se continúa con la subida/publicación y se mantiene el título aplicado.`);
  }

  // Caption Instagram: empieza por el título inteligente (lo que se presenta) + descripción/contexto.
  const captionArg = args.caption ? String(args.caption).trim() : "";
  let caption = captionArg;
  if (!caption) {
    const baseDesc = String(description || "").trim();
    const titleNorm = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
    if (baseDesc && titleNorm(baseDesc).startsWith(titleNorm(title))) caption = baseDesc;
    else caption = [title, baseDesc].filter(Boolean).join("\n\n").trim();
  }

  const privacyStatus = String(args.privacy || "private").trim();
  const allowedPrivacy = new Set(["private", "unlisted", "public"]);
  if (!allowedPrivacy.has(privacyStatus)) {
    throw new Error(`--privacy inválido: "${privacyStatus}". Usa private|unlisted|public.`);
  }

  const categoryId = String(args["category-id"] || args.categoryId || "25");
  return { title, description, caption, tags, privacyStatus, categoryId, originalTitle, topicTitle, titleQuality };
}

async function cmdUpload(args) {
  const slug = resolveSlug(args);
  const p = pathsFor(slug);
  const approve = String(args.approve || "");
  if (approve !== "APROBAR UPLOAD") {
    throw new Error('Subida bloqueada. Debes pasar --approve "APROBAR UPLOAD" (la subida publica contenido en YouTube).');
  }

  const filePath = pickUploadFile(p, args.file);
  const { title, description, tags, privacyStatus, categoryId, titleQuality } = buildUploadMetadata({ p, args });

  const clientSecretPath = path.resolve(String(args["client-secret"] || path.join(ROOT, "secrets/youtube/client_secret.json")));
  const tokenPath = path.resolve(String(args["token"] || path.join(ROOT, "secrets/youtube/token.json")));

  console.log(`Subiendo a YouTube (${privacyStatus})`);
  console.log(`- archivo: ${filePath}`);
  console.log(`- título: ${title}`);
  console.log(`- client_secret: ${path.relative(ROOT, clientSecretPath)}`);
  console.log(`- token: ${path.relative(ROOT, tokenPath)}`);

  const result = await uploadVideoToYouTube({
    clientSecretPath,
    tokenPath,
    filePath,
    title,
    description,
    tags,
    privacyStatus,
    categoryId,
    onProgress: ({ loaded, total }) => {
      if (!total) return;
      const pct = ((loaded / total) * 100).toFixed(1);
      process.stdout.write(`\r  progreso: ${pct}% (${(loaded / (1024 * 1024)).toFixed(1)}/${(total / (1024 * 1024)).toFixed(1)} MB)   `);
    },
  });

  process.stdout.write("\n");
  const d = new Date(result.uploadedAt || Date.now());
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
  const ytId = String(result.id || "unknown").replace(/[^a-zA-Z0-9_-]/g, "");
  const stampedReceiptPath = path.join(p.published, `upload-${stamp}-${ytId}.json`);

  const receipt = {
    ...result,
    slug,
    file: path.relative(ROOT, filePath),
    privacyStatus,
    title,
    description,
    tags,
    titleQuality,
    categoryId,
    clientSecretPath: path.relative(ROOT, clientSecretPath),
    tokenPath: path.relative(ROOT, tokenPath),
    stampedReceipt: path.relative(ROOT, stampedReceiptPath),
  };
  const receiptPath = path.join(p.published, "upload.json");
  ensureDir(p.published);
  writeJson(receiptPath, receipt);
  writeJson(stampedReceiptPath, receipt);

  console.log(`Subida completada.`);
  console.log(`- id: ${result.id}`);
  console.log(`- url: ${result.url}`);
  console.log(`- estado: ${result.privacyStatus}`);
  console.log(`- recibo: ${receiptPath}`);
  console.log(`- recibo (sellado): ${stampedReceiptPath}`);
  return result;
}

async function cmdUploadFacebook(args) {
  const slug = resolveSlug(args);
  const p = pathsFor(slug);
  const approve = String(args.approve || "");
  if (approve !== "APROBAR UPLOAD") {
    throw new Error('Subida bloqueada. Debes pasar --approve "APROBAR UPLOAD" (la subida publica contenido en Facebook).');
  }

  const filePath = pickUploadFile(p, args.file);
  const { title, description, caption, tags } = buildUploadMetadata({ p, args: { ...args, privacy: "private" } });
  // Facebook: usar la caption (título de YouTube + descripción/contexto), igual que Instagram,
  // para que el título con el que se publica en YouTube aparezca también en la descripción.
  const fbDescription = caption || description || title;
  const state = normalizeFacebookVideoState(args.state || "DRAFT");
  const configPath = path.resolve(String(args["page-config"] || path.join(ROOT, "secrets/facebook/page.json")));
  const cfg = loadFacebookConfig({ configPath });

  console.log(`Subiendo Reel a Facebook (${state})`);
  console.log(`- archivo: ${filePath}`);
  console.log(`- título: ${title}`);
  console.log(`- page_id: ${cfg.pageId}`);
  console.log(`- config: ${path.relative(ROOT, configPath)}`);
  console.log(`- token: ${cfg.tokenPreview}`);

  const result = await uploadVideoToFacebookReel({
    configPath,
    filePath,
    title,
    description: fbDescription,
    videoState: state,
    scheduledPublishTime: args["scheduled-publish-time"] || null,
    onProgress: ({ loaded, total, phase }) => {
      if (!total) return;
      if (phase === "upload") {
        const pct = ((loaded / total) * 100).toFixed(1);
        process.stdout.write(`\r  progreso: ${pct}% (${(loaded / (1024 * 1024)).toFixed(1)}/${(total / (1024 * 1024)).toFixed(1)} MB)   `);
      }
    },
  });

  process.stdout.write("\n");
  const receipt = buildFacebookReceipt({
    result,
    slug,
    filePath,
    configPath,
    rootDir: ROOT,
    title,
    description: fbDescription,
    tags,
  });
  const receiptPath = saveFacebookReceipt({ publishedDir: p.published, receipt });

  console.log(`Subida completada.`);
  console.log(`- video_id: ${result.videoId}`);
  if (result.postId) console.log(`- post_id: ${result.postId}`);
  console.log(`- estado: ${result.videoState}`);
  console.log(`- recibo: ${receiptPath}`);
  console.log(`- nota: si el estado es DRAFT, revisa/publica el borrador en Meta Business Suite.`);
  return result;
}

async function cmdUploadInstagram(args) {
  const slug = resolveSlug(args);
  const p = pathsFor(slug);
  const approve = String(args.approve || "");
  if (approve !== "APROBAR UPLOAD") {
    throw new Error('Subida bloqueada. Debes pasar --approve "APROBAR UPLOAD" (la subida publica contenido en Instagram).');
  }

  const filePath = pickUploadFile(p, args.file);
  const meta = buildUploadMetadata({ p, args: { ...args, privacy: "private" } });
  const { title, description } = meta;
  const caption = args.caption ? String(args.caption).trim() : (meta.caption || description || title);
  const shareToFeed = args["share-to-feed"] === undefined ? undefined : Boolean(args["share-to-feed"]);

  const configPath = path.resolve(String(args["account-config"] || path.join(ROOT, "secrets/instagram/account.json")));
  const fallbackConfigPath = path.join(ROOT, "secrets/facebook/page.json");
  const cfg = loadInstagramConfig({ configPath, fallbackConfigPath });

  console.log(`Subiendo Reel a Instagram (publicación)`);
  console.log(`- archivo: ${filePath}`);
  console.log(`- caption: ${caption.slice(0, 120)}${caption.length > 120 ? "..." : ""}`);
  console.log(`- ig_user_id: ${cfg.igUserId}`);
  console.log(`- config: ${path.relative(ROOT, cfg.configPath || configPath)}`);
  console.log(`- token: ${cfg.tokenPreview}`);
  console.log("- nota: la API de Instagram no soporta borrador; este comando publica el Reel cuando Meta termina el procesado.");

  const result = await uploadVideoToInstagramReel({
    configPath,
    fallbackConfigPath,
    filePath,
    caption,
    shareToFeed,
    onProgress: ({ loaded, total, phase }) => {
      if (!total) return;
      if (phase === "upload") {
        const pct = ((loaded / total) * 100).toFixed(1);
        process.stdout.write(`\r  progreso: ${pct}% (${(loaded / (1024 * 1024)).toFixed(1)}/${(total / (1024 * 1024)).toFixed(1)} MB)   `);
      } else if (phase === "processing") {
        process.stdout.write(`\r  procesando en Meta... (${loaded}/${total})   `);
      } else if (phase === "publish") {
        process.stdout.write(`\r  publicando...                    `);
      }
    },
  });

  process.stdout.write("\n");
  const receipt = buildInstagramReceipt({
    result,
    slug,
    filePath,
    configPath: cfg.configPath || configPath,
    rootDir: ROOT,
  });
  const receiptPath = saveInstagramReceipt({ publishedDir: p.published, receipt });

  console.log(`Subida/publicación completada.`);
  console.log(`- container_id: ${result.containerId}`);
  console.log(`- media_id: ${result.mediaId}`);
  console.log(`- estado: ${result.statusCode}`);
  console.log(`- recibo: ${receiptPath}`);
  return result;
}


async function cmdUploadTikTok(args) {
  const slug = resolveSlug(args);
  const p = pathsFor(slug);
  const approve = String(args.approve || "");
  if (approve !== "APROBAR UPLOAD") {
    throw new Error('Subida bloqueada. Debes pasar --approve "APROBAR UPLOAD" (la subida envía contenido a TikTok).');
  }

  const filePath = pickUploadFile(p, args.file);
  const meta = buildUploadMetadata({ p, args: { ...args, privacy: "private" } });
  const { title, description } = meta;
  const caption = args.caption ? String(args.caption).trim() : (meta.caption || description || title);
  const mode = String(args.mode || "inbox").trim().toLowerCase() || "inbox";

  const configPath = path.resolve(String(args["account-config"] || path.join(ROOT, "secrets/tictoc/credentials.json")));
  const tokenPath = path.resolve(String(args["token"] || path.join(path.dirname(configPath), "token.json")));
  const cfg = loadTikTokConfig({ configPath });

  const isDirect = ["direct", "publish", "direct_post", "direct-post"].includes(mode);
  console.log(isDirect
    ? "Subiendo vídeo a TikTok (Direct Post)"
    : "Subiendo vídeo a TikTok (inbox/borrador, semiautomático)");
  console.log(`- archivo: ${filePath}`);
  console.log(`- modo: ${isDirect ? "direct" : "inbox"}`);
  console.log(`- caption (${caption.length} chars): ${caption.slice(0, 120)}${caption.length > 120 ? "..." : ""}`);
  console.log(`- client_key: ${cfg.clientKey}`);
  console.log(`- config: ${path.relative(ROOT, cfg.configPath || configPath)}`);
  console.log(`- token: ${path.relative(ROOT, tokenPath)}`);
  if (isDirect) {
    console.log("- nota: Direct Post envía caption/hashtags a TikTok (post_info.title). Requiere scope video.publish y app con Direct Post.");
    console.log("- nota: si la app no está auditada, TikTok puede restringir la visibilidad (normalmente privada).");
  } else {
    console.log("- nota: modo inbox => TikTok no acepta caption por API; deberás pegarlo al publicar el borrador en la app.");
  }

  const result = await uploadVideoToTikTok({
    configPath,
    tokenPath,
    filePath,
    caption,
    mode: isDirect ? "direct" : "inbox",
    privacyLevel: args["privacy-level"] || args.privacyLevel || "",
    disableComment: args["disable-comment"],
    disableDuet: args["disable-duet"],
    disableStitch: args["disable-stitch"],
    videoCoverTimestampMs: args["video-cover-timestamp-ms"],
    brandContentToggle: args["brand-content-toggle"],
    brandOrganicToggle: args["brand-organic-toggle"],
    isAigc: args["is-aigc"],
    onProgress: ({ loaded, total, phase, chunk, chunks }) => {
      if (!total) return;
      if (phase === "upload") {
        const pct = ((loaded / total) * 100).toFixed(1);
        const chunkInfo = chunks ? ` chunk ${chunk}/${chunks}` : "";
        process.stdout.write(`\r  progreso: ${pct}% (${(loaded / (1024 * 1024)).toFixed(1)}/${(total / (1024 * 1024)).toFixed(1)} MB)${chunkInfo}   `);
      } else if (phase === "init") {
        process.stdout.write("\r  iniciando subida en TikTok...   ");
      } else if (phase === "creator_info") {
        process.stdout.write("\r  consultando creator_info de TikTok...   ");
      }
    },
  });

  process.stdout.write("\n");
  const receipt = buildTikTokReceipt({
    result,
    slug,
    filePath,
    configPath: cfg.configPath || configPath,
    tokenPath,
    rootDir: ROOT,
  });
  // Guardar caption listo para copiar (útil en inbox y trazable en direct).
  receipt.caption = caption;
  receipt.captionFile = null;
  const receiptPath = saveTikTokReceipt({ publishedDir: p.published, receipt });
  const captionPath = path.join(p.published, "upload-tiktok.caption.txt");
  try {
    ensureDir(p.published);
    fs.writeFileSync(captionPath, caption + "\n", "utf8");
    const updatedReceipt = { ...receipt, captionFile: path.relative(ROOT, captionPath) };
    writeJson(receiptPath, updatedReceipt);
  } catch {
    // no bloquear la subida por fallo al guardar caption auxiliar
  }

  console.log(isDirect ? "Subida/publicación enviada a TikTok (Direct Post)." : "Subida a inbox completada.");
  console.log(`- publish_id: ${result.publishId}`);
  console.log(`- estado: ${result.status}`);
  if (result.privacyLevel) console.log(`- privacy_level: ${result.privacyLevel}`);
  if (result.creatorInfo?.username) console.log(`- creator: @${result.creatorInfo.username}${result.creatorInfo.nickname ? ` (${result.creatorInfo.nickname})` : ""}`);
  console.log(`- recibo: ${receiptPath}`);
  console.log(`- caption guardado: ${path.relative(ROOT, captionPath)}`);
  console.log("- caption (copiar/pegar):");
  console.log("----- BEGIN TIKTOK CAPTION -----");
  console.log(caption);
  console.log("----- END TIKTOK CAPTION -----");
  if (isDirect) {
    console.log("- siguiente paso: revisa el estado/publicación en TikTok (Content Posting status).");
  } else {
    console.log("- siguiente paso: abre TikTok (notificaciones/inbox), pega el caption y publica el borrador manualmente.");
  }
  return result;
}
function cmdExport(args) {
  const slug = resolveSlug(args);
  const approve = String(args.approve || "");
  if (args.all) {
    const base = pathsFor(slug);
    const manifest = readJson(path.join(base.work, "split-manifest.json"), null);
    const parts = manifest?.parts?.length ? manifest.parts.map((p) => p.slug) : findSplitParts(slug);
    if (!parts.length) throw new Error(`No se encontraron partes para "${slug}". Ejecuta split primero o pasa --parts.`);
    console.log(`Exportando ${parts.length} partes de ${slug}...`);
    const outs = [];
    for (const partSlug of parts) outs.push(exportOne(partSlug, approve));
    console.log(`\nExportación completada: ${outs.length} vídeos.`);
    return;
  }
  exportOne(slug, approve);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args.command;
  try {
    if (cmd === "help" || cmd === "--help" || args.help) return usage();
    if (cmd === "doctor") return doctor();
    if (cmd === "ingest") return cmdIngest(args);
    if (cmd === "analyze") return cmdAnalyze(args);
    if (cmd === "captions") return cmdCaptions(args);
    if (cmd === "select") return cmdSelect(args);
    if (cmd === "tighten") return cmdTighten(args);
    if (cmd === "compose") return cmdCompose(args);
    if (cmd === "split") return cmdSplit(args);
    if (cmd === "merge") return cmdMerge(args);
    if (cmd === "preview") return cmdPreview(args);
    if (cmd === "export") return cmdExport(args);
    if (cmd === "upload") return await cmdUpload(args);
    if (cmd === "upload-facebook" || cmd === "facebook-upload") return await cmdUploadFacebook(args);
    if (cmd === "upload-instagram" || cmd === "instagram-upload") return await cmdUploadInstagram(args);
    if (cmd === "upload-tiktok" || cmd === "tiktok-upload") return await cmdUploadTikTok(args);
    usage();
    process.exitCode = 1;
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
  }
}

main();
