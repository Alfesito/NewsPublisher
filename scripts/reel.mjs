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
  ensureDir,
  exists,
  normalizeCaptions,
  normalizeTranscript,
  nowIso,
  parseArgs,
  readJson,
  readText,
  resolveSlug,
  round2,
  tightenEdl,
  transcriptToSegments,
  validateEdl,
  writeJson,
  writeText,
} from "./lib/reel-utils.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const REELS = path.join(ROOT, "reels");

function usage() {
  console.log(`Uso:
  node scripts/reel.mjs doctor
  node scripts/reel.mjs ingest --slug <slug> --url <youtube-url> [--brief texto] [--force]
  node scripts/reel.mjs ingest --slug <slug> --file <ruta-video> [--brief texto] [--force]
  node scripts/reel.mjs analyze --slug <slug> [--language es|auto|en|...] [--force]
  node scripts/reel.mjs captions --slug <slug> [--from auto|en|...] [--mode headline-then-captions] [--headline-seconds 3] [--force]
  node scripts/reel.mjs select --slug <slug> [--force] [--tighten]
  node scripts/reel.mjs tighten --slug <slug> [--min-gap 0.45] [--min-silence 0.7] [--pad 0.12] [--all] [--dry-run] [--force]
  node scripts/reel.mjs compose --slug <slug> [--force]
  node scripts/reel.mjs preview --slug <slug>
  node scripts/reel.mjs export --slug <slug> --approve "APROBAR VIDEO"

Notas:
- Solo se aceptan fuentes proporcionadas manualmente.
- Los comandos no sobrescriben artefactos manuales salvo --force.
- La exportación final requiere aprobación explícita.
- Para audio en otro idioma: analyze con --language auto (o idioma origen), luego captions para generar cues en español y revisarlos.
- tighten recorta pausas/silencios dentro de los clips seleccionados (micro-cortes en ranges de la EDL) para hacer el Reel más dinámico, sin eliminar palabras.`);
}

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd || ROOT,
    encoding: "utf8",
    stdio: opts.stdio || "pipe",
    env: { ...process.env, ...(opts.env || {}) },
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

function which(bin) {
  const res = run("bash", ["-lc", `command -v ${bin}`]);
  return res.status === 0 ? res.stdout.trim() : null;
}

function hasHyperframesCli() {
  const local = path.join(ROOT, ".agents/skills/hyperframes/scripts/plugin-cli.mjs");
  if (exists(local)) return { type: "local", cmd: process.execPath, baseArgs: [local] };
  const npx = which("npx");
  if (npx) return { type: "npx", cmd: npx, baseArgs: ["--yes", "hyperframes"] };
  return null;
}

function hyperframes(args, opts = {}) {
  const cli = hasHyperframesCli();
  if (!cli) throw new Error("No se encontró HyperFrames. Instala/usa el CLI local en .agents/skills/hyperframes.");
  return run(cli.cmd, [...cli.baseArgs, ...args], opts);
}

function hyperframesOrThrow(args, opts = {}) {
  const res = hyperframes(args, opts);
  if (res.status !== 0) {
    const msg = (res.stderr || res.stdout || "").trim();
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

  console.log("\nNotas:");
  console.log("- yt-dlp es necesario solo para ingesta por URL de YouTube.");
  console.log("- La transcripción usa `npx hyperframes transcribe --model small --language es`; el primer uso puede descargar whisper-cpp/modelo.");
  console.log("- No se usan servicios de descarga web ni búsqueda automática.");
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
    stripMediaMetadata(original);
    stripMediaMetadata(p.sourceMp4);
    metadata = { type: "local", originalFile: file, copiedTo: original, metadataStripped: true };
  } else {
    sourceType = "youtube";
    const ytdlp = which("yt-dlp");
    if (!ytdlp) throw new Error("yt-dlp no está instalado. Instálalo para usar ingesta por URL (ej. brew install yt-dlp).");
    const outVideo = path.join(p.sourceDir, "video-original.%(ext)s");
    const outAudio = path.join(p.sourceDir, "audio-original.%(ext)s");

    console.log("Descargando vídeo (solo vídeo)...");
    runOrThrow(ytdlp, [
      "--no-playlist",
      "-f", "bestvideo[ext=mp4]/bestvideo/best[ext=mp4]/best",
      "-o", outVideo,
      url,
    ], { stdio: "inherit" });

    console.log("Descargando audio...");
    runOrThrow(ytdlp, [
      "--no-playlist",
      "-f", "bestaudio[ext=m4a]/bestaudio/best",
      "-o", outAudio,
      url,
    ], { stdio: "inherit" });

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

    // Eliminar metadatos de archivos multimedia descargados/generados.
    stripMediaMetadata(videoOriginal);
    if (audioOriginal) stripMediaMetadata(audioOriginal);
    stripMediaMetadata(p.sourceMp4);
    for (const leftover of fs.readdirSync(p.sourceDir)) {
      if (/\.info\.json$/i.test(leftover)) fs.rmSync(path.join(p.sourceDir, leftover), { force: true });
    }
    if (exists(p.metadataJson)) fs.rmSync(p.metadataJson, { force: true });
    metadata = { type: "youtube", sourceUrl: url, metadataStripped: true };
  }

  const input = {
    slug,
    type: sourceType,
    url: url || null,
    file: file || null,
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
    console.log(`Transcribiendo con HyperFrames/Whisper (${language})...`);
    const transcribeArgs = [
      "transcribe", p.sourceMp4,
      "--model", "small",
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
        hint: `Ejecuta manualmente: npx hyperframes transcribe <source.mp4> --model small --language ${language} --out reels/work/<slug>/transcript.json`,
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

function detectSilences(file) {
  const res = run("ffmpeg", ["-v", "info", "-i", file, "-af", "silencedetect=noise=-35dB:d=0.4", "-f", "null", "-"], { stdio: "pipe" });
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
  if (raw && raw.error) throw new Error(`La transcripción contiene un error. Revisa ${p.transcriptJson} antes de generar subtítulos.`);
  const words = normalizeTranscript(raw);
  if (!words.length) throw new Error("La transcripción no contiene palabras.");

  const analysis = readJson(p.analysisJson, {});
  const from = String(args.from || args.language || analysis.transcriptionLanguage || analysis.sourceLanguage || "auto");
  const mode = String(args.mode || "headline-then-captions");
  const headlineSeconds = args["headline-seconds"] ? Number(args["headline-seconds"]) : 3;
  const cues = buildCaptionCues(words, { maxSeconds: 4, maxChars: 84, gap: 0.7 });

  const sourceIsSpanish = from.toLowerCase() === "es";
  const items = cues.map((c) => ({
    start: c.start,
    end: c.end,
    sourceText: c.sourceText,
    // Para idioma no español, se deja el texto original como marcador y requiere traducción/revisión.
    text: c.text,
    needsReview: !sourceIsSpanish,
  }));

  const captions = {
    version: 1,
    slug,
    createdAt: nowIso(),
    source: path.relative(ROOT, p.sourceMp4),
    sourceLanguage: from,
    language: "es",
    mode,
    headlineSeconds,
    needsReview: !sourceIsSpanish,
    note: sourceIsSpanish
      ? "Subtítulos en el mismo idioma que el audio. Revisa cortes y legibilidad."
      : "IMPORTANTE: traduce cada `text` al español manteniendo sentido y fidelidad. `sourceText` conserva el original. Marca needsReview=false cuando esté revisado.",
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
      headlineSeconds,
      needsReview: !sourceIsSpanish,
      items: items.map(({ start, end, text, sourceText }) => ({ start, end, text, sourceText })),
    };
    writeJson(p.edlJson, edl);
    console.log(`EDL actualizada con subtítulos: ${p.edlJson}`);
  }

  console.log(`Subtítulos generados: ${p.captionsJson}`);
  if (!sourceIsSpanish) {
    console.log("Aviso: el audio parece no ser español. Revisa y traduce `text` en captions.es.json antes de componer/exportar.");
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
    throw new Error(`La transcripción contiene un error. Revisa ${p.transcriptJson} antes de seleccionar.`);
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
  writeText(p.reviewMd, buildReviewMarkdown({ slug, source: edl.source, selectedClips: selected, subtitles: edl.subtitles || null, silences }));
  console.log(`Revisión creada: ${p.reviewMd}`);

  if (args.tighten) {
    console.log("\nAplicando tighten (micro-cortes de pausas/silencios)...");
    cmdTighten({ ...args, command: "tighten", force: Boolean(args.force) || Boolean(args.tighten) });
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
  const minGap = args["min-gap"] !== undefined ? Number(args["min-gap"]) : 0.45;
  const minSilence = args["min-silence"] !== undefined ? Number(args["min-silence"]) : 0.7;
  const pad = args.pad !== undefined ? Number(args.pad) : 0.12;
  const minRange = args["min-range"] !== undefined ? Number(args["min-range"]) : 0.6;
  for (const [name, val] of [["min-gap", minGap], ["min-silence", minSilence], ["pad", pad], ["min-range", minRange]]) {
    if (!Number.isFinite(val) || val < 0) throw new Error(`Valor inválido para --${name}: ${args[name]}`);
  }
  if (pad * 2 >= minGap) console.log("Aviso: --pad es alto respecto a --min-gap; se aplicarán menos recortes.");

  const edl = readJson(p.edlJson);
  const raw = readJson(p.transcriptJson);
  if (raw && raw.error) throw new Error(`La transcripción contiene un error. Revisa ${p.transcriptJson} antes de tighten.`);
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
  if (afterDur > TARGET.maxDuration) {
    console.log(`Aviso: la duración seleccionada (${afterDur}s) supera ${TARGET.maxDuration}s. Ajusta la EDL antes de componer.`);
  }

  if (dryRun) {
    console.log("Dry-run: no se escribió la EDL.");
    return;
  }

  writeJson(p.edlJson, next);
  const selected = (next.clips || []).filter((c) => c.selected);
  writeText(p.reviewMd, buildReviewMarkdown({ slug, source: next.source, selectedClips: selected, subtitles: next.subtitles || null, silences }));
  console.log(`EDL actualizada: ${p.edlJson}`);
  console.log(`Revisión actualizada: ${p.reviewMd}`);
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
  const errors = validateEdl(edl);
  if (errors.length) {
    throw new Error(`EDL inválida:\n- ${errors.join("\n- ")}`);
  }
  const selected = edl.clips.filter((c) => c.selected).sort((a, b) => {
    const aStart = Array.isArray(a.ranges) && a.ranges.length ? a.ranges[0].start : (a.start || 0);
    const bStart = Array.isArray(b.ranges) && b.ranges.length ? b.ranges[0].start : (b.start || 0);
    return aStart - bStart;
  });
  const total = round2(selected.reduce((a, c) => {
    const ranges = Array.isArray(c.ranges) && c.ranges.length ? c.ranges : [{ start: c.start, end: c.end }];
    return a + ranges.reduce((s, r) => s + (r.end - r.start), 0);
  }, 0));
  if (total > TARGET.maxDuration) throw new Error(`Duración seleccionada ${total}s supera ${TARGET.maxDuration}s.`);

  // Prefer captions.es.json (artefacto editable) sobre EDL.subtitles; fallback a EDL.
  let captions = exists(p.captionsJson) ? normalizeCaptions(readJson(p.captionsJson))
    : (edl.subtitles ? normalizeCaptions(edl.subtitles) : null);
  // Si no hay captions y el audio no parece español, generar automáticamente (requiere revisión)
  if (!captions && exists(p.transcriptJson) && exists(p.analysisJson)) {
    const analysis = readJson(p.analysisJson, {});
    const lang = String(analysis.transcriptionLanguage || "es").toLowerCase();
    if (lang && lang !== "es" && lang !== "auto") {
      try {
        const raw = readJson(p.transcriptJson);
        if (raw && !raw.error) {
          const words = normalizeTranscript(raw);
          if (words.length) {
            const cues = buildCaptionCues(words, { maxSeconds: 4, maxChars: 84, gap: 0.7 });
            const items = cues.map((c) => ({ start: c.start, end: c.end, text: c.text, sourceText: c.sourceText, needsReview: true }));
            captions = { enabled: true, language: "es", sourceLanguage: lang, mode: "headline-then-captions", headlineSeconds: 3, needsReview: true, items };
            writeJson(p.captionsJson, { version: 1, slug, createdAt: nowIso(), source: path.relative(ROOT, p.sourceMp4), sourceLanguage: lang, language: "es", mode: "headline-then-captions", headlineSeconds: 3, needsReview: true, note: "Generado automáticamente desde transcripción (idioma origen no español). TRADUCE y revisa cada text al español antes de exportar.", items });
            console.log(`Subtítulos ES generados automáticamente desde transcripción (${lang}). Revisa/traduce en ${p.captionsJson}.`);
          }
        }
      } catch (e) {
        console.warn(`No se pudieron generar subtítulos automáticos: ${e.message}`);
      }
    }
  }
  if (captions?.enabled && captions.needsReview) {
    console.log("Aviso: los subtítulos están marcados como needsReview=true. Revísalos antes de exportar.");
  }

  ensureDir(p.hfDir);
  ensureDir(p.hfCompositions);
  ensureDir(p.hfAssets);

  // Copy or link source into assets for stable relative path.
  const assetSource = path.join(p.hfAssets, "source.mp4");
  const assetIsBrokenLink = fs.existsSync(assetSource) === false && fs.lstatSync(assetSource, { throwIfNoEntry: false });
  if (assetIsBrokenLink) fs.rmSync(assetSource, { force: true });
  if (!exists(assetSource)) {
    try {
      fs.symlinkSync(p.sourceMp4, assetSource);
    } catch {
      fs.copyFileSync(p.sourceMp4, assetSource);
    }
  }
  // Asegurar que la fuente de trabajo no conserva metadatos.
  stripMediaMetadata(p.sourceMp4);
  if (exists(assetSource) && !fs.lstatSync(assetSource).isSymbolicLink()) {
    stripMediaMetadata(assetSource);
  }

  const sourceRelPath = "assets/source.mp4";
  const html = buildCompositionHtml({ projectName: `El Panoramax — ${slug}`, sourceRelPath, selectedClips: selected, captions });
  writeText(p.hfIndex, html);

  let cursor = 0;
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
  writeText(path.join(p.hfDir, "README.md"), `# HyperFrames — ${slug}\n\nProyecto generado desde edit-decision-list.json.\n- Fuente: ${sourceRelPath}\n- Duración: ${total}s\n- Clips: ${selected.length}${captionsLine}\n\nNo regenerar con --force si ya hiciste cambios manuales.\n`);
  console.log(`Proyecto HyperFrames creado: ${p.hfIndex}`);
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

function cmdExport(args) {
  const slug = resolveSlug(args);
  const p = pathsFor(slug);
  const approve = String(args.approve || "");
  if (approve !== "APROBAR VIDEO") {
    throw new Error('Exportación bloqueada. Debes pasar --approve "APROBAR VIDEO".');
  }
  if (!exists(p.hfIndex)) throw new Error(`No existe proyecto HyperFrames: ${p.hfIndex}`);
  const edl = exists(p.edlJson) ? readJson(p.edlJson) : null;
  if (edl) {
    const errors = validateEdl(edl);
    if (errors.length) throw new Error(`EDL inválida:\n- ${errors.join("\n- ")}`);
  }

  console.log("Ejecutando hyperframes check...");
  const check = hyperframes(["check", "--json"], { cwd: p.hfDir });
  process.stdout.write(check.stdout || "");
  process.stderr.write(check.stderr || "");
  if (check.status !== 0) throw new Error("hyperframes check falló. Corrige errores antes de exportar.");

  ensureDir(p.published);
  const out = p.finalMp4;
  console.log("Renderizando...");
  const render = hyperframes(["render", "--quality", "delivery", "-o", out], { cwd: p.hfDir, stdio: "inherit" });
  if (render.status !== 0) process.exit(render.status || 1);

  console.log("Aplicando loudnorm (ffmpeg)...");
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
    throw new Error(`Fallo aplicando loudnorm: ${e.message}`);
  }

  console.log("Verificando salida (resolución/fps/duración)...");
  const probe = ffprobeJson(out);
  const v = (probe.streams || []).find((s) => s.codec_type === "video") || {};
  const w = Number(v.width || 0);
  const h = Number(v.height || 0);
  const fps = parseFps(v.r_frame_rate || v.avg_frame_rate || "30/1");
  const dur = Number(probe.format?.duration || 0);
  const issues = [];
  if (w !== 1080 || h !== 1920) issues.push(`Resolución ${w}x${h} (esperado 1080x1920)`);
  if (Math.abs(fps - 30) > 1.5) issues.push(`FPS ${fps} (esperado ~30)`);
  if (dur > 56) issues.push(`Duración ${round2(dur)}s (>56s)`);
  if (issues.length) throw new Error(`Verificación fallida:\n- ${issues.join("\n- ")}`);

  console.log("Eliminando metadatos del vídeo final...");
  stripMediaMetadata(out);
  console.log(`Exportación final creada: ${out}`);
}

function main() {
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
    if (cmd === "preview") return cmdPreview(args);
    if (cmd === "export") return cmdExport(args);
    usage();
    process.exitCode = 1;
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
  }
}

main();
