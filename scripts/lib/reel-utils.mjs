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
  const raw = String(args.slug || args._[0] || "").trim();
  // Si ya es un slug seguro, respetarlo tal cual (evita truncar sufijos como -part-001).
  if (raw && /^[a-z0-9][a-z0-9-]*$/.test(raw)) return raw;
  return assertSafeSlug(slugify(raw));
}

export function secondsToClock(s) {
  const total = Math.max(0, Math.floor(s));
  const m = String(Math.floor(total / 60)).padStart(2, "0");
  const sec = String(total % 60).padStart(2, "0");
  return `${m}:${sec}`;
}

export function detectLanguageFromText(text) {
  const t = String(text || "").toLowerCase();
  if (!t.trim()) return "unknown";
  const esHints = (t.match(/\b(el|la|los|las|que|de|en|y|un|una|por|con|para|no|se|su|del|al|es|ha|son|más|pero|como|también|gobierno|porque|desde|cuando|está|han|muy|sin|sobre|este|esta|hay|sus|entre|ser|fue)\b/g) || []).length;
  const enHints = (t.match(/\b(the|and|for|that|with|this|from|have|has|was|are|not|you|your|our|they|their|will|would|about|into|there|been|thank|president|speaker|house|minutes|objection)\b/g) || []).length;
  const esChars = (t.match(/[áéíóúñ¿¡]/g) || []).length;
  const scoreEs = esHints * 2 + esChars * 3;
  const scoreEn = enHints * 2;
  if (scoreEs === 0 && scoreEn === 0) return "unknown";
  if (scoreEs >= scoreEn + 3) return "es";
  if (scoreEn >= scoreEs + 3) return "en";
  return "unknown";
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

export function buildCaptionCues(words, { maxSeconds = 2.4, maxChars = 56, gap = 0.45, maxWords = 7 } = {}) {
  if (!words.length) return [];
  const cues = [];
  let current = { start: words[0].start, end: words[0].end, texts: [words[0].text], words: [{ text: String(words[0].text), start: Number(words[0].start) || 0, end: Number(words[0].end) || 0 }] };
  const flush = () => {
    const text = current.texts.join(" ").replace(/\s+/g, " ").trim();
    if (text && current.end > current.start) {
      cues.push({
        start: round2(current.start),
        end: round2(current.end),
        sourceText: text,
        text,
        words: current.words.map((w) => ({ ...w, start: round2(w.start), end: round2(w.end) })),
      });
    }
  };
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    const nextText = [...current.texts, w.text].join(" ").replace(/\s+/g, " ").trim();
    const pause = w.start - current.end;
    const duration = w.end - current.start;
    const endsSentence = /[.!?;:]$/.test(String(current.texts[current.texts.length - 1] || "").trim());
    const wordCount = current.texts.length + 1;
    const shouldBreak = pause > gap || duration >= maxSeconds || nextText.length > maxChars || wordCount > maxWords || (endsSentence && duration >= 0.8);
    if (shouldBreak) {
      flush();
      current = { start: w.start, end: w.end, texts: [w.text], words: [{ text: String(w.text), start: Number(w.start) || 0, end: Number(w.end) || 0 }] };
      continue;
    }
    current.end = w.end;
    current.texts.push(w.text);
    current.words.push({ text: String(w.text), start: Number(w.start) || 0, end: Number(w.end) || 0 });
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
    mode: raw.mode || "captions-only",
    style: raw.style || "viral-reveal",
    headlineSeconds: typeof raw.headlineSeconds === "number" ? raw.headlineSeconds : 3,
    needsReview: Boolean(raw.needsReview),
    items: items
      .filter((it) => it && typeof it.text === "string")
      .map((it) => {
        const words = Array.isArray(it.words)
          ? it.words
              .filter((w) => w && typeof w.text === "string")
              .map((w) => ({ text: String(w.text).trim(), start: Number(w.start) || 0, end: Number(w.end) || 0 }))
              .filter((w) => w.text)
          : undefined;
        return {
          start: Number(it.start) || 0,
          end: Number(it.end) || 0,
          text: String(it.text).trim(),
          ...(it.sourceText ? { sourceText: String(it.sourceText).trim() } : {}),
          ...(words && words.length ? { words } : {}),
        };
      })
      .filter((it) => it.text && it.end > it.start),
  };
}

function synthWordsForCue(text, start, end) {
  const parts = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const total = Math.max(0.2, end - start);
  const step = total / parts.length;
  return parts.map((textPart, i) => ({
    text: textPart,
    start: round2(start + (i * step)),
    end: round2(i === parts.length - 1 ? end : start + ((i + 1) * step)),
  }));
}

export function captionsForClip(captions, clip, timelineStart) {
  if (!captions || !captions.enabled || !Array.isArray(captions.items)) return [];
  const out = [];
  for (const item of captions.items) {
    const start = Math.max(item.start, clip.start);
    const end = Math.min(item.end, clip.end);
    if (end - start < 0.15) continue;
    const cueStart = round2(timelineStart + (start - clip.start));
    const cueEnd = round2(timelineStart + (end - clip.start));
    const cueDuration = round2(end - start);

    // Palabras: si hay timings y el texto coincide con el original, usarlos.
    // Si es traducción (text != sourceText) o no hay timings, repartir proporcionalmente sobre el texto mostrado.
    const hasWords = Array.isArray(item.words) && item.words.length > 0;
    const isTranslation = Boolean(item.sourceText && item.sourceText.trim() && item.sourceText.trim() !== item.text.trim());
    let words;
    if (hasWords && !isTranslation) {
      words = item.words
        .map((w) => {
          const ws = Math.max(w.start, clip.start);
          const we = Math.min(w.end, clip.end);
          if (we - ws < 0.03) return null;
          return {
            text: w.text,
            start: round2(timelineStart + (ws - clip.start)),
            end: round2(timelineStart + (we - clip.start)),
          };
        })
        .filter(Boolean);
      if (!words.length) words = synthWordsForCue(item.text, cueStart, cueEnd);
    } else {
      words = synthWordsForCue(item.text, cueStart, cueEnd);
    }

    out.push({
      start: cueStart,
      end: cueEnd,
      duration: cueDuration,
      text: item.text,
      sourceText: item.sourceText || "",
      words,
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
    const autoHeadline = suggestHeadline(text);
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
      title: autoHeadline,
      headline: autoHeadline,
      titlePosition: "bottom",
      confidence: "media",
      contextNeeded: "Verificar contexto completo antes de publicar.",
      warnings: [
        speakerGuess.speaker === "Interlocutor desconocido" ? "Interlocutor no identificado automáticamente." : `Interlocutor sugerido por metadatos (${speakerGuess.confidence} confianza): verificar.`,
        "Ubicación no verificada; dejar vacía si no se confirma.",
        "Revisar fidelidad y contexto de la declaración.",
        ...(fullEnd > preferred && !exceedsMax ? [`La duración (${fullEnd}s) supera el objetivo de ${preferred}s; prioriza ${preferred}s si no hay mucho contenido clave.`] : []),
        ...(exceedsMax ? [`La fuente supera ${hardMax}s: recorta manualmente el tramo menos relevante en la EDL.`] : []),
        ...(!autoHeadline ? ["No se generó titular automático corto; déjalo vacío o escribe una frase corta manual."] : []),
      ],
      score: scoreSegment(text),
      selected: true,
    }];
  }

  return segments
    .map((seg, i) => {
      const duration = round2(seg.end - seg.start);
      const autoHeadline = suggestHeadline(seg.text);
      return {
        id: `clip-${String(i + 1).padStart(3, "0")}`,
        start: round2(seg.start),
        end: round2(seg.end),
        duration,
        speaker: speakerGuess.speaker,
        location: "",
        quote: seg.text,
        reason: "Propuesta automática inicial basada en la transcripción; requiere revisión editorial.",
        title: autoHeadline,
        headline: autoHeadline,
        titlePosition: "bottom",
        confidence: duration >= 6 && duration <= 45 ? "media" : "baja",
        contextNeeded: "Verificar contexto completo antes de publicar.",
        warnings: [
          speakerGuess.speaker === "Interlocutor desconocido" ? "Interlocutor no identificado automáticamente." : `Interlocutor sugerido por metadatos (${speakerGuess.confidence} confianza): verificar.`,
          "Ubicación no verificada; dejar vacía si no se confirma.",
          "Revisar fidelidad y contexto de la declaración.",
          ...(duration > preferred ? [`Candidato largo (${duration}s): objetivo preferente ${preferred}s.`] : []),
          ...(!autoHeadline ? ["No se generó titular automático corto; déjalo vacío o escribe una frase corta manual."] : []),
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

function toShortPhrase(text, max = 90) {
  const clean = String(text || "").replace(/\s+/g, " ").trim().replace(/^["'“”¿¡\s]+/, "").replace(/["'”\s]+$/, "");
  if (!clean) return null;
  const sentences = clean.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const ranked = (sentences.length ? sentences : [clean]).map((s) => ({ s, score: scoreSegment(s) }));
  ranked.sort((a, b) => b.score - a.score || a.s.length - b.s.length);
  for (const cand of ranked) {
    let phrase = cand.s.replace(/^["'“”¿¡\s]+/, "").replace(/["'”\s]+$/, "").trim();
    if (!phrase) continue;
    phrase = phrase.charAt(0).toUpperCase() + phrase.slice(1);
    // cortar por separadores naturales si queda largo
    if (phrase.length > max) {
      const cut = phrase.slice(0, max + 1);
      const sep = Math.max(cut.lastIndexOf(", "), cut.lastIndexOf("; "), cut.lastIndexOf(": "), cut.lastIndexOf(" - "));
      if (sep >= 35) phrase = cut.slice(0, sep).trim();
    }
    phrase = phrase.replace(/[,:;\-\s]+$/, "").trim();
    if (phrase.length >= 12 && phrase.length <= max) return phrase;
  }
  // último intento: primera cláusula corta del texto original
  let first = (sentences[0] || clean).replace(/^["'“”¿¡\s]+/, "").trim();
  const clause = first.split(/(?<=[.!?])\s+|[;:]\s+|,\s+/)[0]?.trim() || first;
  if (clause.length >= 12 && clause.length <= max) {
    const out = (clause.charAt(0).toUpperCase() + clause.slice(1)).replace(/[,:;\-\s]+$/, "").trim();
    if (out.length <= max) return out;
  }
  return null;
}

export function suggestTitle(text) {
  return toShortPhrase(text, 72) || "";
}

export function suggestHeadline(text) {
  return toShortPhrase(text, 90) || "";
}

function normalizeSpaces(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

function normalizeText(s) {
  return String(s || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function sanitizePublishTitle(text, max = 100) {
  let t = normalizeSpaces(text)
    .replace(/^["'“”¿¡\s]+/, "")
    .replace(/["'”\s]+$/, "")
    .replace(/\s*[|·•]\s*(El Panoramax|Reel|Shorts?)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return "";
  // recorte suave por separador natural
  if (t.length > max) {
    const cut = t.slice(0, max + 1);
    const sep = Math.max(cut.lastIndexOf(" | "), cut.lastIndexOf(" - "), cut.lastIndexOf(": "), cut.lastIndexOf("; "), cut.lastIndexOf(", "));
    if (sep >= 35) t = cut.slice(0, sep).trim();
    else t = cut.slice(0, max).trim();
  }
  t = t.replace(/[,:;\-\s]+$/, "").trim();
  if (t.length > 0) t = t.charAt(0).toUpperCase() + t.slice(1);
  return t;
}

function transcriptTextForRanges(words, ranges) {
  const rangesNorm = (Array.isArray(ranges) ? ranges : [])
    .map((r) => ({ start: Number(r.start) || 0, end: Number(r.end) || 0 }))
    .filter((r) => r.end > r.start);
  if (!rangesNorm.length) return "";
  return (words || [])
    .filter((w) => rangesNorm.some((r) => Number(w.end) > r.start && Number(w.start) < r.end))
    .map((w) => String(w.text || ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeForTitleMatch(text) {
  const stop = new Set(["para","como","pero","este","esta","esto","estos","estas","cuando","porque","sobre","desde","entre","hasta","donde","tambien","también","solo","sólo","tiene","tienen","hacer","dice","dijo","ante","tras","unos","unas","ellos","ellas","seria","sería","muy","mas","más","menos","aqui","aquí","alla","allí","cada","todo","toda","todos","todas","otra","otro","otros","otras"]);
  return Array.from(new Set(normalizeText(text).split(" ").filter((t) => t.length >= 4 && !stop.has(t))));
}

function titleSpecificityScore(title) {
  const t = normalizeSpaces(title);
  if (!t) return -1;
  const tokens = tokenizeForTitleMatch(t);
  const hasNumber = /\d/.test(t) ? 1 : 0;
  const hasNameLike = /\b[A-ZÁÉÍÓÚÑ][a-záéíóúñüÜ]+(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñüÜ]+)+/.test(t) ? 1.5 : 0;
  const lenScore = Math.min(2, t.length / 40);
  return tokens.length + hasNumber + hasNameLike + lenScore;
}

export function derivePublishTitle({ edl = null, transcriptWords = [], originalTitle = "", topicTitle = "", slug = "" } = {}) {
  const topic = sanitizePublishTitle(topicTitle || "", 100);
  const original = sanitizePublishTitle(originalTitle || "", 100);
  const selected = Array.isArray(edl?.clips) ? edl.clips.filter((c) => c && c.selected) : [];
  const primary = selected[0] || null;

  // 1) Si el usuario ya curó un headline/título en la EDL y no es genérico, respetarlo.
  const curated = sanitizePublishTitle(primary?.headline || primary?.title || "", 100);
  const curatedIsTopic = topic && curated && normalizeText(curated) === normalizeText(topic);

  // 2) Titular extractivo desde lo que realmente se dice en el clip seleccionado.
  let extractive = "";
  if (primary) {
    const ranges = Array.isArray(primary.ranges) && primary.ranges.length
      ? primary.ranges
      : (typeof primary.start === "number" && typeof primary.end === "number" ? [{ start: primary.start, end: primary.end }] : []);
    const clipText = transcriptTextForRanges(transcriptWords, ranges) || normalizeSpaces(primary.quote || "");
    extractive = sanitizePublishTitle(suggestHeadline(clipText) || suggestTitle(clipText) || "", 100);
  }

  // 3) Base "título original del vídeo" + ajuste por especificidad del clip.
  // Regla: priorizar un título con sentido y fiel al clip; usar el título original como base
  // cuando ya encaja o cuando no hay señal extractiva fiable.
  const originalTokens = new Set(tokenizeForTitleMatch(original));
  const extractiveTokens = tokenizeForTitleMatch(extractive);
  const originalMatchesClip = extractiveTokens.length
    ? extractiveTokens.filter((t) => originalTokens.has(t)).length >= Math.min(2, extractiveTokens.length)
    : false;

  let title = "";
  let source = "fallback";

  if (curated && !curatedIsTopic) {
    title = curated;
    source = "edl";
  } else if (extractive && (!original || !originalMatchesClip || titleSpecificityScore(extractive) >= titleSpecificityScore(original) + 0.5)) {
    // El clip es más específico: usar extractivo (fiel al audio), que es "modificación" respecto al título original genérico.
    title = extractive;
    source = "clip-transcript";
  } else if (original) {
    title = original;
    source = "original-video-title";
  } else if (extractive) {
    title = extractive;
    source = "clip-transcript";
  } else if (topic) {
    title = topic;
    source = "news-topic";
  } else {
    title = sanitizePublishTitle(String(slug || "").replace(/[-_]+/g, " "), 100) || "Reel";
    source = "slug";
  }

  return {
    title,
    source,
    topicTitle: topic,
    originalTitle: original,
    extractiveTitle: extractive,
  };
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
  const hardTolerance = Number(opts.hardTolerance ?? TARGET.hardTolerance ?? 0);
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
    // El titular en pantalla es opcional: si no hay frase corta fiable, se omite.
    if (clip.selected) total += clipDur;
  }
  total = round2(total);
  if (total > hardMax + hardTolerance) errors.push(`Duración seleccionada ${total}s supera el máximo ${hardMax}s (margen ${hardTolerance}s).`);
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
  const hardTolerance = Number(opts.hardTolerance ?? TARGET.hardTolerance ?? 0);
  const selected = (edl?.clips || []).filter((c) => c.selected);
  const total = round2(selected.reduce((a, c) => a + clipDuration(c), 0));
  const warnings = [];
  if (total > hardMax + hardTolerance) warnings.push(`Duración ${total}s supera el máximo ${hardMax}s (margen ${hardTolerance}s).`);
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
  // Regla editorial: sin rótulo de título de noticia; siempre subtítulos en español.
  const captionMode = captionConfig?.enabled ? "captions-only" : "none";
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
    .map((s) => {
      const showHeadline = false; // sin rótulo de título de noticia
      const showContext = false; // sin rótulos de contexto; solo marca + subtítulos
      const headline = "";
      return `      <div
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
          clipTitle: headline,
          headline,
          speaker: showContext ? (s.speaker || "") : "",
          location: showContext ? (s.location || "") : "",
          sourceStart: s.sourceStart,
          titlePosition: s.titlePosition || "bottom",
          headlineSeconds: 9999,
          subtitleMode: captionMode,
        }).replaceAll("'", "&#39;")}'
      ></div>`;
    })
    .join("\n");

  const videoClips = segments
    .map((s, idx) => {
      const anim = idx % 2 === 0 ? "punchIn" : "punchOut";
      return `      <video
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
        style="position:absolute;left:0;top:0;width:${TARGET.width}px;height:${TARGET.height}px;object-fit:cover;z-index:${s.index};transform-origin:center center;animation:${anim} ${Math.max(s.duration, 0.5)}s linear forwards;"
      ></video>`;
    })
    .join("\n");

  let captionClips = "";
  if (captionConfig?.enabled && captionConfig.items.length) {
    const blocks = [];
    for (const s of segments) {
      const cueSource = { start: s.sourceStart, end: s.sourceEnd };
      const cues = captionsForClip(captionConfig, cueSource, s.timelineStart);
      const minStart = s.timelineStart;
      const maxEnd = round2(s.timelineStart + s.duration);
      for (let i = 0; i < cues.length; i++) {
        const cue = { ...cues[i] };
        if (cue.end <= minStart) continue;
        if (cue.start < minStart) cue.start = minStart;
        if (cue.end > maxEnd) cue.end = maxEnd;
        cue.duration = round2(cue.end - cue.start);
        if (cue.duration < 0.12) continue;
        const cueId = `caption-${s.index}-${i + 1}`;
        const words = Array.isArray(cue.words) && cue.words.length ? cue.words : synthWordsForCue(cue.text, cue.start, cue.end);
        const nextCueStart = cues[i + 1] ? Math.max(cue.start, Number(cues[i + 1].start) || cue.end) : maxEnd;
        const lastHoldEnd = Math.min(maxEnd, nextCueStart - 0.04, Math.max(cue.end, cue.end + 0.45));

        // Reveal palabra por palabra: un clip por paso, acumulando palabras.
        // Importante: los clips comparten posición/z-index, así que NO pueden solaparse.
        const frameGap = 1 / TARGET.fps; // 1 frame a 30fps
        const steps = [];
        for (let wi = 0; wi < words.length; wi++) {
          const w = words[wi];
          const next = words[wi + 1];
          let stepStart = Math.max(cue.start, Number(w.start) || cue.start);
          let stepEnd = next
            ? Math.max(stepStart + 0.12, Number(next.start) || Number(w.end) || stepStart + 0.25)
            : Math.max(cue.end, lastHoldEnd);
          if (wi === words.length - 1) stepEnd = Math.max(stepEnd, lastHoldEnd, cue.end);
          const hardEnd = next
            ? Math.min(cue.end, maxEnd, Math.max(stepStart + frameGap, (Number(next.start) || stepStart + frameGap) - frameGap))
            : Math.min(maxEnd, Math.max(cue.end, nextCueStart - frameGap));
          stepEnd = Math.min(stepEnd, hardEnd);
          if (stepEnd <= stepStart) stepEnd = Math.min(hardEnd, stepStart + frameGap);
          steps.push({ wi, stepStart, stepEnd, hardEnd });
        }

        // Segunda pasada: garantizar no solape entre pasos consecutivos.
        for (let i = 0; i < steps.length - 1; i++) {
          const cur = steps[i];
          const nxt = steps[i + 1];
          const maxEndByNext = nxt.stepStart - frameGap;
          if (cur.stepEnd > maxEndByNext) cur.stepEnd = Math.max(cur.stepStart + 0.02, maxEndByNext);
        }
        // Ajuste final por límites.
        for (let i = 0; i < steps.length; i++) {
          const cur = steps[i];
          const nextStep = steps[i + 1];
          const cap = nextStep ? (nextStep.stepStart - frameGap) : Math.min(maxEnd, Math.max(cue.end, nextCueStart - frameGap));
          if (cur.stepEnd > cap) cur.stepEnd = cap;
          if (cur.stepStart >= cur.stepEnd) {
            const minEnd = cur.stepStart + 0.02;
            if (!nextStep || minEnd <= nextStep.stepStart - frameGap) cur.stepEnd = Math.min(cap, minEnd);
            else cur.stepEnd = cur.stepStart; // se omite
          }
        }

        let prevEnd = -1;
        for (let i = 0; i < steps.length; i++) {
          const { wi } = steps[i];
          let { stepStart, stepEnd } = steps[i];
          const nextStep = steps[i + 1];
          if (prevEnd >= 0 && stepStart < prevEnd + frameGap) stepStart = round2(prevEnd + frameGap);
          if (stepStart < cue.start) stepStart = cue.start;
          const cap = nextStep ? (nextStep.stepStart - frameGap) : Math.min(maxEnd, Math.max(cue.end, nextCueStart - frameGap));
          if (stepEnd > cap) stepEnd = cap;
          if (stepEnd <= stepStart) continue;

          let startR = round2(stepStart);
          let endR = round2(stepEnd);
          if (endR <= startR) endR = round2(startR + 0.02);
          if (nextStep) {
            const nextStartR = round2(Math.max(nextStep.stepStart, startR + 0.02));
            if (endR > round2(nextStartR - 0.01)) endR = round2(Math.max(startR + 0.02, nextStartR - 0.04));
          }
          const stepDur = round2(endR - startR);
          if (stepDur < 0.02) continue;

          const renderedWords = words.map((ww, idx) => {
            const cls = idx < wi ? "word shown" : idx === wi ? "word active" : "word pending";
            return `<span class="${cls}">${escapeHtml(ww.text)}</span>`;
          }).join(" ");

          blocks.push(`      <div id="${cueId}-w${wi + 1}" class="clip caption-cue caption-reveal" data-start="${startR}" data-duration="${stepDur}" data-track-index="3" data-track-kind="graphics" style="position:absolute;left:64px;right:140px;bottom:360px;z-index:30;pointer-events:none;">
        <div class="caption-inner"><p class="caption-text">${renderedWords}</p></div>
      </div>`);
          prevEnd = startR + stepDur;
        }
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
      #root { position: absolute; inset: 0; width: ${TARGET.width}px; height: ${TARGET.height}px; overflow: hidden; background: #000; font-family: "Inter", "Arial Black", "Helvetica Neue", Arial, sans-serif; }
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
      .caption-cue { display:flex; align-items:flex-end; justify-content:center; }
      .caption-inner {
        background: rgba(0,0,0,0.72);
        padding: 16px 20px;
        box-shadow: 0 10px 28px rgba(0,0,0,0.35);
        max-width: 100%;
        border-radius: 6px;
        text-align: center;
        margin: 0 auto;
      }
      .caption-text {
        margin: 0;
        color: #fff;
        font-size: 58px;
        line-height: 1.08;
        font-weight: 900;
        letter-spacing: -0.01em;
        -webkit-font-smoothing: antialiased;
        text-wrap: balance;
        text-shadow: 0 2px 10px rgba(0,0,0,0.55), 0 0 2px rgba(0,0,0,0.9);
        text-align: center;
      }
      .word { display: inline-block; padding: 0 0.08em; transition: none; }
      .word.pending { opacity: 0; transform: translateY(18px) scale(0.96); filter: blur(2px); }
      .word.shown { opacity: 1; transform: translateY(0) scale(1); color: #ffffff; }
      .word.active {
        opacity: 1;
        transform: translateY(-2px) scale(1.04);
        color: #ffe24a;
        text-shadow: 0 2px 10px rgba(0,0,0,0.65), 0 0 18px rgba(255,226,74,0.25);
        animation: wordPop 0.12s ease-out;
      }
      @keyframes wordPop {
        0% { transform: translateY(14px) scale(0.92); opacity: 0.6; filter: blur(1px); }
        100% { transform: translateY(-2px) scale(1.04); opacity: 1; filter: blur(0); }
      }
      @keyframes punchIn {
        0% { transform: scale(1.0); }
        100% { transform: scale(1.045); }
      }
      @keyframes punchOut {
        0% { transform: scale(1.045); }
        100% { transform: scale(1.0); }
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
  const id = clip.sceneId;
  // Regla editorial: sin rótulos de título/contexto; solo marca + subtítulos.
  const showContext = false;
  const showHeadline = false;
  const headlineFadeStart = Math.max(0.4, sceneDuration - 0.25);
  const topBlock = "";
  const bottomBlock = "";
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
        ${showHeadline ? `<div id="${id}-gradient-bottom" class="gradient-bottom clip" data-start="0" data-duration="${sceneDuration}"></div>` : ""}${topBlock}${bottomBlock}
      </div>
      <script>
        window.__timelines = window.__timelines || {};
        const tl = gsap.timeline({ paused: true });
        ${showContext ? `tl.fromTo("#${id}-top-inner", { opacity: 0, y: -24 }, { opacity: 1, y: 0, duration: 0.32, ease: "power2.out" }, 0);
        tl.to("#${id}-top-inner", { opacity: 0, duration: 0.22, ease: "power2.in" }, Math.max(0.4, ${sceneDuration} - 0.22));` : ""}
        ${showHeadline ? `tl.fromTo("#${id}-bottom-inner", { opacity: 0, y: 36 }, { opacity: 1, y: 0, duration: 0.35, ease: "power2.out" }, 0.06);
        tl.to("#${id}-bottom-inner", { opacity: 0, duration: 0.25, ease: "power2.in" }, ${headlineFadeStart});` : ""}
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
  const minGap = Number.isFinite(opts.minGap) ? opts.minGap : 0.30;
  const minSilence = Number.isFinite(opts.minSilence) ? opts.minSilence : 0.45;
  const pad = Number.isFinite(opts.pad) ? opts.pad : 0.08;
  const minRange = Number.isFinite(opts.minRange) ? opts.minRange : 0.45;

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
          minGap: Number.isFinite(opts.minGap) ? opts.minGap : 0.30,
          minSilence: Number.isFinite(opts.minSilence) ? opts.minSilence : 0.45,
          pad: Number.isFinite(opts.pad) ? opts.pad : 0.08,
          minRange: Number.isFinite(opts.minRange) ? opts.minRange : 0.45,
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
