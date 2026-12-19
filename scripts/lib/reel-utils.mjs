import fs from "node:fs";
import path from "node:path";

export const TARGET = {
  width: 1080,
  height: 1920,
  fps: 30,
  // Política de duración: prioridad 1 min, máximo 2 min, margen flexible.
  preferredDuration: 60,
  maxDuration: 120,
  hardTolerance: 3, // margen flexible para comprobaciones de salida
};

export function slugify(input) {
  return String(input || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "noticia";
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function exists(p) {
  return fs.existsSync(p);
}

export function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function writeJson(file, value) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", "utf8");
}

export function writeText(file, value) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, value, "utf8");
}

export function readText(file, fallback = "") {
  if (!fs.existsSync(file)) return fallback;
  return fs.readFileSync(file, "utf8");
}

export function nowIso() {
  return new Date().toISOString();
}

export function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

export function round2(n) {
  return Math.round(n * 100) / 100;
}

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const args = { _: [], command: command || "help" };
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = rest[i + 1];
      if (!next || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

export function assertSafeSlug(slug) {
  if (!slug || !/^[a-z0-9][a-z0-9-]*$/.test(slug)) {
    throw new Error(
      `Slug inválido: "${slug}". Usa minúsculas, números y guiones (ej. noticia-001).`,
    );
  }
  return slug;
}

export function resolveSlug(args) {
  return assertSafeSlug(slugify(args.slug || args._[0] || ""));
}

export function secondsToClock(s) {
  const total = Math.max(0, Math.floor(s));
  const m = String(Math.floor(total / 60)).padStart(2, "0");
  const sec = String(total % 60).padStart(2, "0");
  return `${m}:${sec}`;
}

export function normalizeTranscript(raw) {
  // Accept HyperFrames word-level array [{text,start,end}] or {segments:[{start,end,text}]}
  if (Array.isArray(raw)) {
    return raw
      .filter((w) => w && typeof w.text === "string")
      .map((w, i) => ({
        id: w.id || `w${i}`,
        text: String(w.text),
        start: Number(w.start) || 0,
        end: Number(w.end) || 0,
      }));
  }
  if (raw && Array.isArray(raw.segments)) {
    const words = [];
    raw.segments.forEach((seg, i) => {
      words.push({
        id: `s${i}`,
        text: String(seg.text || "").trim(),
        start: Number(seg.start) || 0,
        end: Number(seg.end) || 0,
      });
    });
    return words;
  }
  if (raw && Array.isArray(raw.words)) return normalizeTranscript(raw.words);
  throw new Error("Formato de transcripción no reconocido.");
}

export function transcriptToSegments(words, { maxSeconds = 20, gap = 0.8 } = {}) {
  if (!words.length) return [];
  const segments = [];
  let current = { start: words[0].start, end: words[0].end, texts: [words[0].text] };
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    const pause = w.start - current.end;
    const duration = w.end - current.start;
    const shouldBreak = pause > gap || duration >= maxSeconds || /[.!?]$/.test(current.texts[current.texts.length - 1]);
    if (shouldBreak && current.texts.join(" ").trim()) {
      segments.push({
        start: round2(current.start),
        end: round2(current.end),
        text: current.texts.join(" ").replace(/\s+/g, " ").trim(),
      });
      current = { start: w.start, end: w.end, texts: [w.text] };
      continue;
    }
    current.end = w.end;
    current.texts.push(w.text);
  }
  if (current.texts.join(" ").trim()) {
    segments.push({
      start: round2(current.start),
      end: round2(current.end),
      text: current.texts.join(" ").replace(/\s+/g, " ").trim(),
    });
  }
  return segments.filter((s) => s.end > s.start && s.text);
}

export function buildCaptionCues(words, { maxSeconds = 4, maxChars = 84, gap = 0.7 } = {}) {
  if (!words.length) return [];
  const cues = [];
  let current = { start: words[0].start, end: words[0].end, texts: [words[0].text] };
  const flush = () => {
    const text = current.texts.join(" ").replace(/\s+/g, " ").trim();
    if (text && current.end > current.start) cues.push({ start: round2(current.start), end: round2(current.end), sourceText: text, text });
  };
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    const nextText = [...current.texts, w.text].join(" ").replace(/\s+/g, " ").trim();
    const pause = w.start - current.end;
    const duration = w.end - current.start;
    const endsSentence = /[.!?;:]$/.test(String(current.texts[current.texts.length - 1] || "").trim());
    const shouldBreak = pause > gap || duration >= maxSeconds || nextText.length > maxChars || (endsSentence && duration >= 1.5);
    if (shouldBreak) {
      flush();
      current = { start: w.start, end: w.end, texts: [w.text] };
      continue;
    }
    current.end = w.end;
    current.texts.push(w.text);
  }
  flush();
  return cues;
}

export function normalizeCaptions(raw) {
  if (!raw || typeof raw !== "object") return null;
  const items = Array.isArray(raw.items) ? raw.items : Array.isArray(raw.cues) ? raw.cues : [];
  return {
    enabled: raw.enabled !== false,
    language: raw.language || "es",
    sourceLanguage: raw.sourceLanguage || raw.from || null,
    mode: raw.mode || "headline-then-captions",
    headlineSeconds: typeof raw.headlineSeconds === "number" ? raw.headlineSeconds : 3,
    needsReview: Boolean(raw.needsReview),
    items: items
      .filter((it) => it && typeof it.text === "string")
      .map((it) => ({
        start: Number(it.start) || 0,
        end: Number(it.end) || 0,
        text: String(it.text).trim(),
        ...(it.sourceText ? { sourceText: String(it.sourceText).trim() } : {}),
      }))
      .filter((it) => it.text && it.end > it.start),
  };
}

export function captionsForClip(captions, clip, timelineStart) {
  if (!captions || !captions.enabled || !Array.isArray(captions.items)) return [];
  const out = [];
  for (const item of captions.items) {
    const start = Math.max(item.start, clip.start);
    const end = Math.min(item.end, clip.end);
    if (end - start < 0.15) continue;
    out.push({
      start: round2(timelineStart + (start - clip.start)),
      end: round2(timelineStart + (end - clip.start)),
      duration: round2(end - start),
      text: item.text,
      sourceText: item.sourceText || "",
    });
  }
  return out;
}

export function scoreSegment(text) {
  const t = text.toLowerCase();
  const keywords = [
    "anuncio", "anuncia", "aprob", "rechaz", "dimite", "dimisión", "crisis", "acuerdo",
    "gobierno", "congreso", "senado", "ley", "decreto", "presidente", "ministro",
    "corrup", "investig", "denuncia", "emergencia", "guerra", "seguridad", "sanidad",
    "vivienda", "empleo", "econom", "impuesto", "subida", "bajada", "cambio", "nunca",
    "siempre", "falso", "mentira", "responsabilidad", "urgente", "inmediato",
  ];
  let score = 0;
  for (const k of keywords) if (t.includes(k)) score += 2;
  score += Math.min(3, Math.floor(text.length / 80));
  if (/[0-9]/.test(t)) score += 1;
  if (/[!?]/.test(text)) score += 0.5;
  return round2(score);
}

export function buildCandidates(segments, { maxCandidates = 8, sourceDuration = null, metadata = null } = {}) {
  const speakerGuess = suggestSpeakerFromMetadata(metadata);
  const hardMax = Number(TARGET.maxDuration || 120);
  const preferred = Number(TARGET.preferredDuration || 60);
  // Para vídeos cortos (<=90s), no recortar por defecto: un solo clip con el tramo completo.
  if (sourceDuration && sourceDuration <= 90) {
    const text = segments.map((s) => s.text).join(" ").replace(/\s+/g, " ").trim();
    const fullEnd = round2(Math.max(1, Math.min(sourceDuration, 90)));
    const exceedsMax = fullEnd > hardMax;
    const safeEnd = exceedsMax ? hardMax : fullEnd;
    return [{
      id: "clip-001",
      start: 0,
      end: safeEnd,
      duration: safeEnd,
      speaker: speakerGuess.speaker,
      location: "",
      quote: text || "Transcripción no disponible; revisar manualmente.",
      reason: exceedsMax
        ? `Vídeo corto (<=90s): se intentó conservar completo, pero supera el máximo ${hardMax}s; ajusta inicio/fin para quedarte con la parte relevante.`
        : "Vídeo corto (<=90s): se conserva completo por defecto; recortar solo partes no relevantes.",
      title: suggestHeadline(text || "Declaración completa"),
      headline: suggestHeadline(text || "Declaración completa"),
      titlePosition: "bottom",
      confidence: "media",
      contextNeeded: "Verificar contexto completo antes de publicar.",
      warnings: [
        speakerGuess.speaker === "Interlocutor desconocido" ? "Interlocutor no identificado automáticamente." : `Interlocutor sugerido por metadatos (${speakerGuess.confidence} confianza): verificar.`,
        "Ubicación no verificada; dejar vacía si no se confirma.",
        "Revisar fidelidad y contexto de la declaración.",
        ...(fullEnd > preferred && !exceedsMax ? [`La duración (${fullEnd}s) supera el objetivo de ${preferred}s; prioriza ${preferred}s si no hay mucho contenido clave.`] : []),
        ...(exceedsMax ? [`La fuente supera ${hardMax}s: recorta manualmente el tramo menos relevante en la EDL.`] : []),
      ],
      score: scoreSegment(text),
      selected: true,
    }];
  }

  return segments
    .map((seg, i) => {
      const duration = round2(seg.end - seg.start);
      return {
        id: `clip-${String(i + 1).padStart(3, "0")}`,
        start: round2(seg.start),
        end: round2(seg.end),
        duration,
        speaker: speakerGuess.speaker,
        location: "",
        quote: seg.text,
        reason: "Propuesta automática inicial basada en la transcripción; requiere revisión editorial.",
        title: suggestHeadline(seg.text),
        headline: suggestHeadline(seg.text),
        titlePosition: "bottom",
        confidence: duration >= 6 && duration <= 45 ? "media" : "baja",
        contextNeeded: "Verificar contexto completo antes de publicar.",
        warnings: [
          speakerGuess.speaker === "Interlocutor desconocido" ? "Interlocutor no identificado automáticamente." : `Interlocutor sugerido por metadatos (${speakerGuess.confidence} confianza): verificar.`,
          "Ubicación no verificada; dejar vacía si no se confirma.",
          "Revisar fidelidad y contexto de la declaración.",
          ...(duration > preferred ? [`Candidato largo (${duration}s): objetivo preferente ${preferred}s.`] : []),
        ],
        score: scoreSegment(seg.text),
        selected: false,
      };
    })
    .filter((c) => c.duration >= 4 && c.duration <= hardMax)
    .sort((a, b) => b.score - a.score || a.start - b.start)
    .slice(0, maxCandidates)
    .map((c, idx) => ({ ...c, selected: idx === 0 }));
}

export function suggestTitle(text) {
  const clean = String(text)
    .replace(/\s+/g, " ")
    .replace(/["""]/g, "")
    .trim();
  const words = clean.split(" ").filter(Boolean).slice(0, 9);
  if (!words.length) return "Declaración destacada";
  let title = words.join(" ");
  title = title.charAt(0).toUpperCase() + title.slice(1);
  if (clean.split(" ").length > words.length) title += "...";
  return title.slice(0, 72);
}

export function suggestHeadline(text) {
  const clean = String(text).replace(/\s+/g, " ").trim();
  if (!clean) return "Declaración destacada";
  // Prefer an informative sentence, not just the opening words.
  const sentences = clean.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const ranked = (sentences.length ? sentences : [clean]).map((s) => ({ s, score: scoreSegment(s) }));
  ranked.sort((a, b) => b.score - a.score || b.s.length - a.s.length);
  let headline = ranked[0].s;
  headline = headline.replace(/^["'“”¿¡\s]+/, "").trim();
  headline = headline.charAt(0).toUpperCase() + headline.slice(1);
  if (headline.length > 95) headline = headline.slice(0, 92).trim() + "...";
  return headline;
}

export function suggestSpeakerFromMetadata(metadata) {
  if (!metadata || typeof metadata !== "object") return { speaker: "Interlocutor desconocido", confidence: "baja" };
  const title = String(metadata.title || "");
  // Common pattern: "NAME acata..." / "NAME afirma..." / "NAME: ..."
  const m = title.match(/^([A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÑáéíóúñüÜ]+(?:\s+[A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÑáéíóúñüÜ]+){0,3})\s+(?:acata|afirma|dice|asegura|rechaza|pide|critica|defiende|responde|anuncia|valora|considera|insiste|advierte|denuncia|acusa|niega|confirma)/i);
  if (m) return { speaker: m[1].trim(), confidence: "media" };
  return { speaker: "Interlocutor desconocido", confidence: "baja" };
}

export function buildEdl({ source, candidates, subtitles = null }) {
  const selected = candidates.filter((c) => c.selected);
  const total = round2(selected.reduce((a, c) => a + clipDuration(c), 0));
  const edl = {
    version: 1,
    source,
    format: { ...TARGET },
    createdAt: nowIso(),
    approved: false,
    approvalPhraseRequired: "APROBAR VIDEO",
    clips: candidates.map((c) => ({
      id: c.id,
      ...(Array.isArray(c.ranges) && c.ranges.length ? { ranges: c.ranges } : { start: c.start, end: c.end }),
      duration: c.duration,
      speaker: c.speaker || "Interlocutor desconocido",
      location: c.location || "",
      title: c.title,
      headline: c.headline || c.title,
      titlePosition: c.titlePosition || "bottom",
      quote: c.quote,
      reason: c.reason,
      confidence: c.confidence,
      contextNeeded: c.contextNeeded,
      warnings: c.warnings || [],
      selected: Boolean(c.selected),
    })),
    summary: {
      candidateCount: candidates.length,
      selectedCount: selected.length,
      selectedDuration: total,
      preferredDuration: TARGET.preferredDuration,
      maxDuration: TARGET.maxDuration,
      overPreferred: total > (TARGET.preferredDuration || 60),
    },
  };
  if (subtitles) edl.subtitles = normalizeCaptions(subtitles);
  return edl;
}

export function validateEdl(edl, opts = {}) {
  const errors = [];
  if (!edl || typeof edl !== "object") return ["La EDL no es un objeto JSON válido."];
  if (!edl.source) errors.push("Falta source.");
  if (!Array.isArray(edl.clips) || edl.clips.length === 0) errors.push("La EDL no tiene clips.");
  const selected = (edl.clips || []).filter((c) => c.selected);
  if (selected.length === 0) errors.push("No hay clips seleccionados.");
  const hardMax = Number(opts.maxDuration ?? TARGET.maxDuration ?? 120);
  const preferred = Number(opts.preferredDuration ?? TARGET.preferredDuration ?? 60);
  const allowOverPreferred = opts.allowOverPreferred !== false;
  let total = 0;
  for (const clip of edl.clips || []) {
    const ranges = Array.isArray(clip.ranges) && clip.ranges.length
      ? clip.ranges
      : (typeof clip.start === "number" && typeof clip.end === "number" ? [{ start: clip.start, end: clip.end }] : null);
    if (!ranges) {
      errors.push(`${clip.id || "clip"}: faltan timestamps/ranges.`);
      continue;
    }
    let clipDur = 0;
    for (const r of ranges) {
      if (typeof r.start !== "number" || typeof r.end !== "number") { errors.push(`${clip.id || "clip"}: rango inválido.`); continue; }
      if (r.end <= r.start) { errors.push(`${clip.id || "clip"}: fin <= inicio en rango.`); continue; }
      clipDur += (r.end - r.start);
    }
    if (!clip.title || !String(clip.title).trim()) errors.push(`${clip.id || "clip"}: falta título.`);
    if (clip.selected) total += clipDur;
  }
  total = round2(total);
  if (total > hardMax) errors.push(`Duración seleccionada ${total}s supera el máximo ${hardMax}s.`);
  if (total <= 0) errors.push("La duración seleccionada es 0.");
  // Sobre objetivo preferente no es error (margen flexible); se reporta como warning aparte.
  if (total > preferred && allowOverPreferred) {
    // no error; caller can inspect via durationWarnings()
  }

  if (edl.subtitles && typeof edl.subtitles === "object" && edl.subtitles.enabled !== false) {
    const subs = normalizeCaptions(edl.subtitles);
    if (!subs.items.length) errors.push("Subtítulos activados pero sin items.");
    for (const [i, item] of subs.items.entries()) {
      if (typeof item.start !== "number" || typeof item.end !== "number") errors.push(`subtitle[${i}]: timestamps inválidos.`);
      if (item.end <= item.start) errors.push(`subtitle[${i}]: fin debe ser mayor que inicio.`);
      if (!item.text) errors.push(`subtitle[${i}]: falta texto.`);
    }
    if (subs.mode && !["headline-then-captions", "captions-only"].includes(subs.mode)) {
      errors.push(`subtitles.mode no soportado: ${subs.mode}`);
    }
  }
  return errors;
}

export function durationWarnings(edl, opts = {}) {
  const preferred = Number(opts.preferredDuration ?? TARGET.preferredDuration ?? 60);
  const hardMax = Number(opts.maxDuration ?? TARGET.maxDuration ?? 120);
  const selected = (edl?.clips || []).filter((c) => c.selected);
  const total = round2(selected.reduce((a, c) => a + clipDuration(c), 0));
  const warnings = [];
  if (total > hardMax) warnings.push(`Duración ${total}s supera el máximo ${hardMax}s.`);
  else if (total > preferred) warnings.push(`Duración ${total}s supera el objetivo preferente de ${preferred}s (se permite hasta ${hardMax}s si hay contenido importante).`);
  return { total, preferred, hardMax, warnings };
}

export function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function buildCompositionHtml({ projectName, sourceRelPath, selectedClips, captions = null }) {
  const captionConfig = captions ? normalizeCaptions(captions) : null;
  const captionMode = captionConfig?.mode || "headline-then-captions";
  const headlineSeconds = captionConfig?.headlineSeconds ?? 3;

  // Expand ranges
  const segments = [];
  let cursor = 0;
  let segIndex = 0;
  for (const clip of selectedClips) {
    const ranges = Array.isArray(clip.ranges) && clip.ranges.length ? clip.ranges : [{ start: clip.start, end: clip.end }];
    for (const r of ranges) {
      segIndex++;
      const dur = round2(r.end - r.start);
      if (dur <= 0) continue;
      const sceneId = `scene-${segIndex}`;
      segments.push({ ...clip, sceneId, timelineStart: round2(cursor), duration: dur, sourceStart: r.start, sourceEnd: r.end, index: segIndex });
      cursor = round2(cursor + dur);
    }
  }
  const total = round2(cursor);

  const sceneHosts = segments
    .map(
      (s) => `      <div
        id="${s.sceneId}"
        class="clip"
        data-composition-id="${s.sceneId}"
        data-composition-src="compositions/${s.sceneId}.html"
        data-start="${s.timelineStart}"
        data-duration="${s.duration}"
        data-track-index="1"
        data-track-kind="graphics"
        data-width="${TARGET.width}"
        data-height="${TARGET.height}"
        style="position:absolute;inset:0;z-index:10;"
        data-variable-values='${JSON.stringify({
          clipTitle: s.title || "",
          headline: s.headline || s.title || "",
          speaker: s.speaker || "",
          location: s.location || "",
          sourceStart: s.sourceStart,
          titlePosition: s.titlePosition || "bottom",
          headlineSeconds: (captionConfig?.enabled && captionMode === "headline-then-captions") ? headlineSeconds : 9999,
          subtitleMode: (captionConfig?.enabled ? captionMode : "none"),
        }).replaceAll("'", "&#39;")}'
      ></div>`,
    )
    .join("\n");

  const videoClips = segments
    .map(
      (s) => `      <video
        id="video-${s.index}"
        class="clip"
        data-start="${s.timelineStart}"
        data-duration="${s.duration}"
        data-media-start="${s.sourceStart}"
        data-track-index="0"
        data-has-audio="true"
        playsinline
        preload="auto"
        src="${escapeHtml(sourceRelPath)}"
        style="position:absolute;left:0;top:0;width:${TARGET.width}px;height:${TARGET.height}px;object-fit:cover;z-index:${s.index};"
      ></video>`,
    )
    .join("\n");

  let captionClips = "";
  if (captionConfig?.enabled && captionConfig.items.length) {
    const blocks = [];
    for (const s of segments) {
      const cueSource = { start: s.sourceStart, end: s.sourceEnd };
      const cues = captionsForClip(captionConfig, cueSource, s.timelineStart);
      const headlineOutAt = (captionMode === "headline-then-captions")
        ? Math.min(Math.max(0.8, headlineSeconds), Math.max(0.8, s.duration - 0.1))
        : 0;
      const minStart = (captionMode === "headline-then-captions")
        ? round2(s.timelineStart + headlineOutAt)
        : s.timelineStart;
      for (let i = 0; i < cues.length; i++) {
        const cue = { ...cues[i] };
        if (cue.end <= minStart) continue;
        if (cue.start < minStart) cue.start = minStart;
        cue.duration = round2(cue.end - cue.start);
        if (cue.duration < 0.15) continue;
        const id = `caption-${s.index}-${i + 1}`;
        blocks.push(`      <div id="${id}" class="clip caption-cue" data-start="${cue.start}" data-duration="${cue.duration}" data-track-index="3" data-track-kind="graphics" style="position:absolute;left:56px;right:140px;bottom:340px;z-index:30;pointer-events:none;">
        <div class="caption-inner"><span class="caption-text">${escapeHtml(cue.text)}</span></div>
      </div>`);
      }
    }
    captionClips = blocks.join("\n");
  }

  return `<!doctype html>
<html
  lang="es"
  data-composition-variables='[
    {"id":"brand","type":"string","label":"Marca","default":"EL PANORAMAX"}
  ]'
>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(projectName)}</title>
    <style>
      html, body { margin: 0; width: 100%; height: 100%; background: #000; overflow: hidden; }
      #root { position: absolute; inset: 0; width: ${TARGET.width}px; height: ${TARGET.height}px; overflow: hidden; background: #000; font-family: Inter, Arial, sans-serif; }
      .brand {
        position: absolute; left: 64px; top: 210px; z-index: 100;
        background: #d71920; color: #fff; padding: 10px 16px;
        font-size: 28px; font-weight: 800; letter-spacing: 0.04em;
      }
      .source {
        position: absolute; left: 48px; top: 118px; z-index: 100;
        background: rgba(0,0,0,0.55); color: #fff; padding: 8px 12px;
        font-size: 28px; font-weight: 600;
      }
      .caption-cue { display:flex; align-items:flex-end; }
      .caption-inner {
        background: rgba(0,0,0,0.82);
        padding: 18px 22px;
        box-shadow: 0 8px 24px rgba(0,0,0,0.25);
        max-width: 100%;
      }
      .caption-text {
        color: #fff;
        font-size: 40px;
        line-height: 1.2;
        font-weight: 700;
        letter-spacing: 0.01em;
        -webkit-font-smoothing: antialiased;
        text-wrap: pretty;
      }
      .safe-note { position:absolute; inset:0; pointer-events:none; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="${TARGET.width}" data-height="${TARGET.height}" data-fps="${TARGET.fps}">
${videoClips}
${sceneHosts}
${captionClips}
      <div id="brand-label" class="brand clip" data-start="0" data-duration="${total}" data-track-index="2" data-track-kind="graphics" data-var-text="brand">EL PANORAMAX</div>
    </div>
    <script src="https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js"></script>
    <script>
      window.__timelines = window.__timelines || {};
      window.__timelines["main"] = gsap.timeline({ paused: true });
    </script>
  </body>
</html>
`;
}

export function buildSceneHtml({ clip, sceneStart, sceneDuration, captions = null }) {
  const rawSpeaker = String(clip.speaker || "").trim();
  const rawLocation = String(clip.location || "").trim();
  const speakerKnown = rawSpeaker && rawSpeaker.toLowerCase() !== "interlocutor desconocido" && rawSpeaker.toLowerCase() !== "desconocido";
  const locationKnown = Boolean(rawLocation);
  const speaker = escapeHtml(rawSpeaker);
  const location = escapeHtml(rawLocation);
  const headline = escapeHtml(clip.headline || clip.title || "Declaración destacada");
  const context = speakerKnown && locationKnown
    ? `${speaker} · ${location}`
    : (speakerKnown ? speaker : (locationKnown ? location : ""));
  const showContext = Boolean(context);
  const id = clip.sceneId;
  const captionConfig = captions ? normalizeCaptions(captions) : null;
  const mode = captionConfig?.enabled ? (captionConfig.mode || "headline-then-captions") : "none";
  const headlineSeconds = (mode === "headline-then-captions") ? Math.max(1.5, Number(captionConfig?.headlineSeconds ?? 3)) : sceneDuration;
  const headlineOutAt = (mode === "headline-then-captions")
    ? Math.min(Math.max(0.8, headlineSeconds), Math.max(0.8, sceneDuration - 0.1))
    : Math.max(0.4, sceneDuration - 0.25);
  const headlineFadeStart = (mode === "headline-then-captions")
    ? Math.max(0.4, headlineOutAt - 0.25)
    : Math.max(0.4, sceneDuration - 0.25);
  const topBlock = showContext ? `
        <div id="${id}-top" class="top clip" data-start="0" data-duration="${sceneDuration}">
          <div class="inner">
            <div id="${id}-speaker" class="speaker">${context}</div>
          </div>
        </div>` : "";
  return `<!doctype html>
<html lang="es">
  <body>
    <template>
      <style>
        #root { position:absolute; inset:0; width:${TARGET.width}px; height:${TARGET.height}px; overflow:hidden; pointer-events:none; }
        .gradient-top { position:absolute; left:0; right:0; top:0; height:420px; background: linear-gradient(180deg, rgba(0,0,0,0.58) 0%, rgba(0,0,0,0) 100%); }
        .gradient-bottom { position:absolute; left:0; right:0; bottom:0; height:760px; background: linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.68) 100%); }
        .top { position:absolute; left:56px; right:140px; top:140px; }
        .bottom { position:absolute; left:56px; right:140px; bottom:340px; }
        .inner { display:flex; flex-direction:column; gap:14px; }
        .speaker {
          align-self:flex-start;
          background: rgba(0,0,0,0.72); color:#fff;
          padding:12px 16px; font-size:30px; font-weight:700; line-height:1.2;
          max-width: 100%;
        }
        .headline {
          background: rgba(0,0,0,0.80); color:#fff;
          padding:22px 24px; font-size:46px; line-height:1.15; font-weight:800;
          box-shadow: 0 8px 24px rgba(0,0,0,0.25);
        }
      </style>
      <div id="root" data-composition-id="${id}" data-width="${TARGET.width}" data-height="${TARGET.height}">
        ${showContext ? `<div id="${id}-gradient-top" class="gradient-top clip" data-start="0" data-duration="${sceneDuration}"></div>` : ""}
        <div id="${id}-gradient-bottom" class="gradient-bottom clip" data-start="0" data-duration="${sceneDuration}"></div>${showContext ? `
        <div id="${id}-top" class="top clip" data-start="0" data-duration="${sceneDuration}">
          <div id="${id}-top-inner" class="inner">
            <div id="${id}-speaker" class="speaker">${context}</div>
          </div>
        </div>` : ""}

        <div id="${id}-bottom" class="bottom clip" data-start="0" data-duration="${sceneDuration}">
          <div id="${id}-bottom-inner" class="inner">
            <div id="${id}-headline" class="headline">${headline}</div>
          </div>
        </div>
      </div>
      <script>
        window.__timelines = window.__timelines || {};
        const tl = gsap.timeline({ paused: true });
        ${showContext ? `tl.fromTo("#${id}-top-inner", { opacity: 0, y: -24 }, { opacity: 1, y: 0, duration: 0.32, ease: "power2.out" }, 0);
        tl.to("#${id}-top-inner", { opacity: 0, duration: 0.22, ease: "power2.in" }, Math.max(0.4, ${sceneDuration} - 0.22));` : ""}
        tl.fromTo("#${id}-bottom-inner", { opacity: 0, y: 36 }, { opacity: 1, y: 0, duration: 0.35, ease: "power2.out" }, 0.06);
        tl.to("#${id}-bottom-inner", { opacity: 0, duration: 0.25, ease: "power2.in" }, ${headlineFadeStart});
        window.__timelines["${id}"] = tl;
      </script>
    </template>
  </body>
</html>
`;
}

function normalizeRanges(clip) {
  if (Array.isArray(clip.ranges) && clip.ranges.length) {
    return clip.ranges
      .map((r) => ({ start: Number(r.start), end: Number(r.end) }))
      .filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start)
      .sort((a, b) => a.start - b.start);
  }
  if (typeof clip.start === "number" && typeof clip.end === "number" && clip.end > clip.start) {
    return [{ start: Number(clip.start), end: Number(clip.end) }];
  }
  return [];
}

function mergeIntervals(intervals) {
  if (!intervals.length) return [];
  const sorted = intervals
    .map((r) => ({ start: Number(r.start), end: Number(r.end) }))
    .filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start)
    .sort((a, b) => a.start - b.start);
  const out = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const last = out[out.length - 1];
    const cur = sorted[i];
    if (cur.start <= last.end + 0.001) last.end = Math.max(last.end, cur.end);
    else out.push({ ...cur });
  }
  return out;
}

function subtractInterval(window, cut) {
  // cut is an interval to remove (already padded/validated)
  const out = [];
  const a = { start: window.start, end: window.end };
  const b = { start: Math.max(a.start, cut.start), end: Math.min(a.end, cut.end) };
  if (b.end <= b.start) return [a];
  if (b.start > a.start + 0.001) out.push({ start: a.start, end: b.start });
  if (b.end < a.end - 0.001) out.push({ start: b.end, end: a.end });
  return out.filter((r) => r.end - r.start > 0.001);
}

export function computeTightRanges(window, words, silences, opts = {}) {
  const minGap = Number.isFinite(opts.minGap) ? opts.minGap : 0.45;
  const minSilence = Number.isFinite(opts.minSilence) ? opts.minSilence : 0.7;
  const pad = Number.isFinite(opts.pad) ? opts.pad : 0.12;
  const minRange = Number.isFinite(opts.minRange) ? opts.minRange : 0.6;

  const start = Number(window.start);
  const end = Number(window.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];

  // Speech intervals from transcript words that overlap this window.
  const speech = (words || [])
    .map((w) => ({ start: Number(w.start), end: Number(w.end) }))
    .filter((w) => Number.isFinite(w.start) && Number.isFinite(w.end) && w.end > w.start)
    .map((w) => ({ start: Math.max(start, w.start), end: Math.min(end, w.end) }))
    .filter((w) => w.end - w.start > 0.01);
  speech.sort((a, b) => a.start - b.start);

  const dead = [];

  // Word gaps (primary signal: no se dice nada).
  if (speech.length) {
    if (speech[0].start - start >= minGap) dead.push({ start, end: speech[0].start, reason: "gap" });
    for (let i = 1; i < speech.length; i++) {
      const prev = speech[i - 1];
      const cur = speech[i];
      const gap = cur.start - prev.end;
      if (gap >= minGap) dead.push({ start: prev.end, end: cur.start, reason: "gap" });
    }
    const last = speech[speech.length - 1];
    if (end - last.end >= minGap) dead.push({ start: last.end, end, reason: "gap" });
  } else {
    // No words in window: only cut if silencedetect confirms silence (conservative).
    // (Handled below by silences.)
  }

  // Silencedetect intervals (secondary): cut only when they don't overlap speech.
  for (const s of silences || []) {
    const ss = Number(s.start);
    const se = Number(s.end);
    const dur = Number(s.duration) || (se - ss);
    if (!Number.isFinite(ss) || !Number.isFinite(se) || se <= ss) continue;
    if (dur < minSilence) continue;
    const overlapStart = Math.max(start, ss);
    const overlapEnd = Math.min(end, se);
    if (overlapEnd - overlapStart < minSilence) continue;
    const overlapsSpeech = speech.some((w) => w.start < overlapEnd - 0.02 && w.end > overlapStart + 0.02);
    if (!overlapsSpeech) dead.push({ start: overlapStart, end: overlapEnd, reason: "silence" });
  }

  // Apply cuts with padding, conservatively.
  let keep = [{ start, end }];
  const mergedDead = mergeIntervals(dead);
  for (const d of mergedDead) {
    const cut = { start: d.start + pad, end: d.end - pad };
    if (cut.end - cut.start < 0.05) continue;
    const next = [];
    for (const w of keep) next.push(...subtractInterval(w, cut));
    // Avoid creating tiny fragments: if a cut would create a too-small range, skip that cut.
    const filtered = next.filter((r) => r.end - r.start >= minRange);
    if (filtered.length === 0) {
      // keep original keep; don't overcut
      continue;
    }
    // If we lost too much to tiny fragments, only accept if major ranges remain.
    const lostTiny = next.some((r) => r.end - r.start > 0.001 && r.end - r.start < minRange);
    if (lostTiny) {
      // Re-apply but keep tiny fragments attached by skipping this cut when it fragments badly.
      // Simple heuristic: accept filtered result (drops tiny residuals) if it covers most.
      const keptDur = filtered.reduce((a, r) => a + (r.end - r.start), 0);
      const prevDur = keep.reduce((a, r) => a + (r.end - r.start), 0);
      if (keptDur < prevDur * 0.4) continue;
      keep = filtered;
    } else {
      keep = next;
    }
  }

  keep = mergeIntervals(keep)
    .map((r) => ({ start: round2(Math.max(start, r.start)), end: round2(Math.min(end, r.end)) }))
    .filter((r) => r.end - r.start >= 0.2);

  if (!keep.length) return [{ start: round2(start), end: round2(end) }];
  return keep;
}

export function tightenEdl(edl, words, silences, opts = {}) {
  const selectedOnly = opts.selectedOnly !== false;
  const clips = (edl.clips || []).map((clip) => {
    if (selectedOnly && !clip.selected) return { ...clip };
    const windows = normalizeRanges(clip);
    if (!windows.length) return { ...clip };
    const newRanges = [];
    for (const w of windows) {
      const tightened = computeTightRanges(w, words, silences, opts);
      for (const r of tightened) newRanges.push(r);
    }
    const merged = mergeIntervals(newRanges).map((r) => ({ start: round2(r.start), end: round2(r.end) }));
    if (!merged.length) return { ...clip };
    const duration = round2(merged.reduce((a, r) => a + (r.end - r.start), 0));
    const oldDuration = clipDuration(clip);
    const removed = round2(Math.max(0, oldDuration - duration));
    const note = removed >= 0.2 ? `Auto-tighten: recortados ${removed}s de pausas/silencios.` : null;
    const warnings = Array.isArray(clip.warnings) ? [...clip.warnings] : [];
    if (note && !warnings.some((w) => w.includes("Auto-tighten"))) warnings.push(note);
    return {
      ...clip,
      ranges: merged,
      start: merged[0].start,
      end: merged[merged.length - 1].end,
      duration,
      warnings,
      tighten: {
        appliedAt: nowIso(),
        removedSeconds: removed,
        rangeCount: merged.length,
        options: {
          minGap: Number.isFinite(opts.minGap) ? opts.minGap : 0.45,
          minSilence: Number.isFinite(opts.minSilence) ? opts.minSilence : 0.7,
          pad: Number.isFinite(opts.pad) ? opts.pad : 0.12,
        },
      },
    };
  });

  const selected = clips.filter((c) => c.selected);
  return {
    ...edl,
    clips,
    summary: {
      ...(edl.summary || {}),
      candidateCount: clips.length,
      selectedCount: selected.length,
      selectedDuration: round2(selected.reduce((a, c) => a + clipDuration(c), 0)),
    },
  };
}

export function clipDuration(clip) {
  const ranges = Array.isArray(clip.ranges) && clip.ranges.length
    ? clip.ranges
    : (typeof clip.start === "number" && typeof clip.end === "number" ? [{ start: clip.start, end: clip.end }] : []);
  return round2(ranges.reduce((a, r) => a + Math.max(0, (Number(r.end) || 0) - (Number(r.start) || 0)), 0));
}

export function buildReviewMarkdown({ slug, source, selectedClips, subtitles = null, silences = [] }) {
  const total = round2(selectedClips.reduce((a, c) => a + clipDuration(c), 0));
  const preferred = Number(TARGET.preferredDuration || 60);
  const hardMax = Number(TARGET.maxDuration || 120);
  const lines = [
    `# Revisión editorial — ${slug}`,
    "",
    `Fuente: ${source}`,
    `Duración seleccionada: ${total}s (objetivo ${preferred}s, máximo ${hardMax}s)`,
    "",
    "## Clips seleccionados",
    "",
  ];
  for (const clip of selectedClips) {
    const ranges = Array.isArray(clip.ranges) && clip.ranges.length ? clip.ranges : [{ start: clip.start, end: clip.end }];
    const rangeStr = ranges.map((r) => `${secondsToClock(r.start)}-${secondsToClock(r.end)}`).join(", ");
    const cutInfo = Array.isArray(clip.ranges) && clip.ranges.length > 1 ? ` (${clip.ranges.length} cortes, ${clipDuration(clip)}s)` : "";
    lines.push(`- ${clip.id} [${rangeStr}]${cutInfo} ${clip.speaker || "desconocido"}: ${clip.title}`);
    lines.push(`  - Motivo: ${clip.reason || ""}`);
    lines.push(`  - Contexto: ${clip.contextNeeded || "Revisar"}`);
    if (clip.warnings?.length) lines.push(`  - Advertencias: ${clip.warnings.join(" ")}`);
    const hlWords = String(clip.headline || clip.title || "").trim().split(/\s+/).filter(Boolean).length;
    if (hlWords > 12) lines.push(`  - ⚠️ Headline tiene ${hlWords} palabras (recomendado <= 12).`);
  }
  if (subtitles && subtitles.enabled) {
    const subs = normalizeCaptions(subtitles);
    lines.push("", "## Subtítulos", "");
    lines.push(`- Activados: sí`);
    lines.push(`- Idioma origen: ${subs.sourceLanguage || "desconocido"}`);
    lines.push(`- Idioma subtítulos: ${subs.language || "es"}`);
    lines.push(`- Modo: ${subs.mode || "headline-then-captions"}`);
    lines.push(`- Cues: ${subs.items.length}`);
    lines.push(`- Revisión de traducción pendiente: ${subs.needsReview ? "sí" : "no"}`);
  }
  if (Array.isArray(silences) && silences.length) {
    const longSilences = silences.filter((s) => (s.duration || 0) >= 0.8);
    if (longSilences.length) {
      lines.push("", "## Silencios detectados (sugerencias)", "");
      for (const s of longSilences.slice(0, 10)) {
        lines.push(`- ${secondsToClock(s.start)}–${secondsToClock(s.end)} (${s.duration}s)`);
      }
      if (longSilences.length > 10) lines.push(`- …y ${longSilences.length - 10} más.`);
    }
  }
  lines.push("", "## Checklist antes de aprobar", "");
  lines.push("- [ ] ¿El primer segundo engancha? (inicio con frase fuerte/conflicto o gancho claro)");
  lines.push("- [ ] ¿Headline <= 12 palabras? (revisar cada clip)");
  lines.push("- [ ] ¿Hay silencios largos? (considerar recortes en EDL si aplica)");
  lines.push("- [ ] Los títulos son fieles a las declaraciones.");
  lines.push("- [ ] Los cortes conservan contexto suficiente.");
  lines.push("- [ ] Los subtítulos/títulos no tapan información relevante.");
  lines.push("- [ ] La duración total prioriza <= 60 s (máximo 120 s, margen flexible).");
  lines.push("- [ ] Hay autorización de reutilización del material.");
  if (subtitles && subtitles.enabled) {
    lines.push("- [ ] La traducción de subtítulos es fiel al audio original y está revisada.");
    lines.push("- [ ] Los subtítulos aparecen después del headline y son legibles en móvil.");
  }
  lines.push("", "Exportación final solo con: `APROBAR VIDEO`", "");
  return lines.join("\n");
}
