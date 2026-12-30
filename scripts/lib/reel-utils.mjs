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

function stripTrailingJunk(s) {
  return String(s || "")
    .replace(/\s*[|·•—–]+\s*$/g, "")
    .replace(/\s*[-:;,]\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeShoutingTitle(text) {
  const t = normalizeSpaces(text);
  if (!t) return t;
  const letters = (t.match(/\p{L}/gu) || []);
  if (letters.length < 12) return t;
  const upper = letters.filter((ch) => ch === ch.toUpperCase() && ch !== ch.toLowerCase()).length;
  const ratio = upper / letters.length;
  if (ratio < 0.72) return t;

  const acronymAllow = new Set(["PSOE", "PP", "VOX", "UGT", "CCOO", "ERC", "PNV", "BILDU", "EH", "UP", "IU", "JXCAT", "JUNTS", "CUP", "PCE", "CS", "ONU", "UE", "OTAN", "IVA", "IRPF", "PIB", "BOE", "TS", "TC", "CGPJ", "FMI", "BBC", "CNN", "RTVE", "TVE", "EEUU", "MIR", "DANA", "AVE", "SNCF", "CASO", "VITO"]); // VITO no es sigla, pero evitamos false set; se filtra abajo
  // limpiar accidental
  acronymAllow.delete("VITO");
  acronymAllow.delete("CASO");

  // Sentence case (no Title Case): solo primera letra y tras puntuación fuerte.
  const lower = t.toLocaleLowerCase("es-ES");
  let out = lower.replace(/(^|[.!?¡¿]\s+|["“(])(\p{L})/gu, (m, p, ch) => p + ch.toLocaleUpperCase("es-ES"));
  // Asegurar primera letra mayúscula
  out = out.replace(/^(\s*["“(]*)(\p{L})/u, (m, p, ch) => p + ch.toLocaleUpperCase("es-ES"));

  // Restaurar siglas conocidas.
  out = out.split(/(\s+)/).map((token) => {
    const raw = token.replace(/^[^0-9\p{L}.]+|[^0-9\p{L}.]+$/gu, "");
    const rawUpper = raw.toLocaleUpperCase("es-ES").replace(/\./g, "");
    if (!raw) return token;
    if (acronymAllow.has(rawUpper)) return token.replace(raw, rawUpper);
    return token;
  }).join("");

  return out;
}

function hasUnbalancedQuotes(s) {
  const dq = (String(s || "").match(/"/g) || []).length;
  const sq = (String(s || "").match(/'/g) || []).length;
  return dq % 2 === 1 || sq % 2 === 1;
}

function trimToTitleLimit(text, max = 100) {
  let t = normalizeSpaces(text);
  if (!t) return "";
  if (t.length <= max) return stripTrailingJunk(t);
  const cut = t.slice(0, max + 1);
  const seps = [
    cut.lastIndexOf(" | "),
    cut.lastIndexOf(" — "),
    cut.lastIndexOf(" - "),
    cut.lastIndexOf(": "),
    cut.lastIndexOf("; "),
    cut.lastIndexOf(", "),
    cut.lastIndexOf(" "),
  ];
  const sep = Math.max(...seps);
  t = (sep >= 35 ? cut.slice(0, sep) : cut.slice(0, max)).trim();
  t = stripTrailingJunk(t);
  // Evitar terminación rota (preposición/artículo suelto al final).
  const weakEnd = /^(de|del|al|a|ante|bajo|con|contra|en|entre|hacia|hasta|para|por|según|sin|sobre|tras|y|o|u|e|que|el|la|los|las|un|una|unos|unas|su|sus|lo|le|se|es|son|ha|han)$/i;
  let words = t.split(/\s+/).filter(Boolean);
  while (words.length > 4 && weakEnd.test(words[words.length - 1].replace(/[^\p{L}]/gu, ""))) {
    words.pop();
  }
  t = words.join(" ").trim();
  t = stripTrailingJunk(t);
  if (hasUnbalancedQuotes(t)) {
    const dq = (t.match(/"/g) || []).length;
    if (dq % 2 === 1) t = t.replace(/"([^"]*)$/, "$1").trim();
    const sq = (t.match(/'/g) || []).length;
    if (sq % 2 === 1) t = t.replace(/'([^']*)$/, "$1").trim();
    t = stripTrailingJunk(t);
  }
  return t;
}

export function sanitizePublishTitle(text, max = 100) {
  let t = normalizeSpaces(text)
    .replace(/^["'“”¿¡\s]+/, "")
    .replace(/["'”\s]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return "";
  t = stripChannelJunkSuffix(t);
  t = normalizeShoutingTitle(t);
  t = trimToTitleLimit(t, max);
  t = stripTrailingJunk(t);
  if (t.length > 0) t = t.charAt(0).toLocaleUpperCase("es-ES") + t.slice(1);
  return t;
}

function stripChannelJunkSuffix(text) {
  let t = normalizeSpaces(text);
  if (!t) return t;
  // Quitar sufijos de marca propios
  t = t.replace(/\s*[|·•]\s*(El Panoramax|Reel|Shorts?)\s*$/ig, "").trim();
  // Quitar sufijo tipo " | Canal 24h" / " · Programa" (patrón típico YouTube)
  const pipeParts = t.split(/\s*[|·•]\s*/);
  if (pipeParts.length > 1) {
    const last = pipeParts[pipeParts.length - 1].trim();
    const head = pipeParts.slice(0, -1).join(" | ").trim();
    const lastWords = last.split(/\s+/).filter(Boolean).length;
    const looksChannelish = lastWords <= 6 && !/[.!?]/.test(last) && head.length >= 10;
    if (looksChannelish) t = head;
  }
  // Quitar sufijos "- YouTube" / "en YouTube"
  t = t.replace(/\s*[-–—]\s*YouTube\s*$/i, "").trim();
  return t;
}

export function cleanOriginalTitle(text, max = 100) {
  let t = normalizeSpaces(text)
    .replace(/^["'“”¿¡\s]+/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return "";

  t = stripChannelJunkSuffix(t);

  // Normalizar gritos de canal (ALL CAPS) antes de recortar.
  t = normalizeShoutingTitle(t);

  // Quitar comilla final suelta típica de títulos truncados: ..."normalidad
  const dq = (t.match(/"/g) || []).length;
  if (dq % 2 === 1) {
    if (/"[^"]+$/.test(t) && !t.endsWith('"')) t = `${t}"`;
    else t = t.replace(/"([^"]*)$/, "$1").trim();
  }
  const sq = (t.match(/'/g) || []).length;
  if (sq % 2 === 1) t = t.replace(/'([^']*)$/, "$1").trim();

  t = trimToTitleLimit(t, max);
  t = stripTrailingJunk(t);
  if (t.length > 0) t = t.charAt(0).toLocaleUpperCase("es-ES") + t.slice(1);
  return t;
}

export function isSlugLikeTitle(text, slug = "") {
  const t = normalizeSpaces(text);
  if (!t) return false;
  const norm = normalizeText(t);
  const slugNorm = normalizeText(String(slug || "").replace(/[-_]+/g, " "));
  if (slugNorm && norm === slugNorm) return true;
  if (slugNorm && slugNorm.length >= 12 && (norm.includes(slugNorm) || slugNorm.includes(norm))) return true;
  if (/^auto\s+\d{8}\b/i.test(t)) return true;
  // Título generado a partir del slug (espacios en vez de guiones, puede llevar sufijo part-xxx)
  if (/^auto\s+\d{8}\b/i.test(String(slug || "")) && norm === slugNorm) return true;
  return false;
}

export function isGenericPublishTitle(text, { topicTitle = "", slug = "" } = {}) {
  const t = sanitizePublishTitle(text, 140);
  if (!t) return true;
  const norm = normalizeText(t);
  const topicNorm = normalizeText(topicTitle || "");
  if (topicNorm && norm === topicNorm) return true;
  if (isSlugLikeTitle(t, slug)) return true;
  if (/^(reel|clip|video|parte|segmento)(\s+\d+)?$/i.test(t)) return true;
  // Muy genérico / sin hecho concreto
  if (/^(declaraciones?|comparecencia|rueda de prensa|entrevista|acto|discurso|mensaje)(\s|$)/i.test(t) && t.split(/\s+/).length <= 5) return true;
  return false;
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

function looksBrokenTitle(text) {
  const t = normalizeSpaces(text);
  if (!t) return true;
  if (/[,:;\-]$/.test(t)) return true;
  if (/\b(de|del|la|el|los|las|y|a|en|que|con|por|para|su|sus|un|una)\s*$/i.test(t)) return true;
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length < 3) return true;
  return false;
}

function clipAngleFromText(text, { max = 56 } = {}) {
  const clean = normalizeSpaces(text).replace(/^["'“”¿¡\s]+/, "").replace(/["'”\s]+$/, "");
  if (!clean) return "";
  const parts = clean
    .split(/(?<=[.!?])\s+|\s+[—-]\s+|[;:]\s+/)
    .map((s) => normalizeSpaces(s))
    .filter((s) => s.length >= 12);
  const pick = parts[0] || clean;
  let out = pick;
  if (out.length > max) {
    const cut = out.slice(0, max + 1);
    const sep = Math.max(cut.lastIndexOf(", "), cut.lastIndexOf(" "), cut.lastIndexOf("; "));
    out = (sep >= 20 ? cut.slice(0, sep) : cut.slice(0, max)).trim();
  }
  out = stripTrailingJunk(out);
  if (out.length < 12) return "";
  return out.charAt(0).toLocaleUpperCase("es-ES") + out.slice(1);
}

function titleAnchorScore(candidate, originalTitle) {
  const cand = normalizeText(candidate);
  const orig = normalizeText(originalTitle);
  if (!cand || !orig) return 0;
  if (cand === orig) return 1;
  const origTokens = tokenizeForTitleMatch(originalTitle);
  const candTokens = tokenizeForTitleMatch(candidate);
  if (!origTokens.length) return cand.includes(orig.slice(0, Math.min(20, orig.length))) ? 0.6 : 0;
  const overlap = origTokens.filter((t) => candTokens.includes(t)).length;
  const ratio = overlap / origTokens.length;
  const prefix = orig.slice(0, Math.min(28, orig.length));
  const prefixHit = prefix && cand.includes(prefix) ? 0.25 : 0;
  return Math.min(1, ratio * 0.85 + prefixHit);
}

function titleMeaningfulTokens(text) {
  const stop = new Set([
    "para", "como", "pero", "este", "esta", "esto", "estos", "estas", "cuando",
    "porque", "sobre", "desde", "entre", "hasta", "donde", "tambien", "también",
    "solo", "sólo", "tiene", "tienen", "hacer", "dice", "dijo", "ante", "tras",
    "unos", "unas", "ellos", "ellas", "seria", "sería", "muy", "mas", "más",
    "menos", "aqui", "aquí", "alla", "allí", "cada", "todo", "toda", "todos",
    "todas", "otra", "otro", "otros", "otras", "hacia",
  ]);
  return tokenizeForTitleMatch(text).filter((token) => !stop.has(token));
}

function tokenOverlap(left, right) {
  const a = new Set(titleMeaningfulTokens(left));
  const b = new Set(titleMeaningfulTokens(right));
  if (!a.size || !b.size) return 0;
  return [...a].filter((token) => b.has(token)).length;
}

function stripMetadataHashtags(text) {
  return String(text || "").replace(/#[\p{L}\p{N}_-]+/gu, " ").replace(/\s+/g, " ").trim();
}

function looksEnglishTitle(text) {
  return /\b(the|and|for|this|that|with|about|hostile|aggressive|totalitarian|dictatorship|joy|play|best|game|goal|remember)\b/
    .test(normalizeText(text));
}

function looksTranscriptFragment(text) {
  const t = normalizeSpaces(text);
  if (!t) return true;
  if (/^(y|e|pero|bueno|entonces|así|asi|para nosotros|lo primero|a partir de ahí)\b/i.test(t)) return true;
  if (/[,:;\-]$/.test(t)) return true;
  return /\b(de|del|la|el|los|las|y|a|en|que|con|por|para|su|sus|un|una)\s*$/i.test(t);
}

export function scorePublishTitle(title, {
  originalTitle = "",
  topicTitle = "",
  clipText = "",
  description = "",
  slug = "",
} = {}) {
  const t = normalizeSpaces(title);
  if (!t) return { ok: false, score: 0, warnings: ["vacío"], critical: ["vacío"] };

  const warnings = [];
  const critical = [];
  const source = [originalTitle, topicTitle, clipText].filter(Boolean).join(" ");
  const sourceOverlap = tokenOverlap(t, source);
  // Los hashtags de metadata no son evidencia editorial de coherencia.
  const descriptionOverlap = description ? tokenOverlap(t, stripMetadataHashtags(description)) : null;
  const meaningful = titleMeaningfulTokens(t);

  if (t.length < 20) warnings.push("demasiado-corto");
  if (t.length > 100) warnings.push("demasiado-largo");
  if (t.length > 72) warnings.push("largo-para-preview");
  if (/[,:;\-|]$/.test(t)) { warnings.push("terminación-rota"); critical.push("terminación-rota"); }
  if (/\b(de|del|la|el|los|las|y|a|en|que|con|por|para|su|sus|un|una)\s*$/i.test(t)) {
    warnings.push("terminación-incompleta");
    critical.push("terminación-incompleta");
  }
  if (hasUnbalancedQuotes(t)) warnings.push("comillas-desbalanceadas");
  const letters = (t.match(/\p{L}/gu) || []);
  const upper = letters.filter((ch) => ch === ch.toUpperCase() && ch !== ch.toLowerCase()).length;
  if (letters.length >= 12 && upper / letters.length > 0.72) warnings.push("exceso-mayúsculas");
  if (isGenericPublishTitle(t, { topicTitle, slug })) { warnings.push("genérico"); critical.push("genérico"); }
  if (looksEnglishTitle(t)) { warnings.push("idioma-no-español"); critical.push("idioma-no-español"); }
  if (looksTranscriptFragment(t)) { warnings.push("fragmento-de-transcripción"); critical.push("fragmento-de-transcripción"); }
  if (meaningful.length < 3) { warnings.push("poca-especificidad"); critical.push("poca-especificidad"); }
  if (source && sourceOverlap === 0) { warnings.push("sin-solapamiento-con-fuente"); critical.push("sin-solapamiento-con-fuente"); }
  if (description && descriptionOverlap === 0) {
    warnings.push("incongruente-con-descripcion");
    critical.push("incongruente-con-descripcion");
  }
  if (/\b(increíble|increible|brutal|bomba|impactante|no te lo vas a creer)\b/i.test(t)) {
    warnings.push("clickbait");
    critical.push("clickbait");
  }
  if (originalTitle && titleAnchorScore(t, originalTitle) < 0.15 && tokenOverlap(t, clipText) < 2) {
    warnings.push("poco-anclado-a-la-fuente");
    critical.push("poco-anclado-a-la-fuente");
  }

  let score = 10;
  if (t.length < 20 || t.length > 100) score -= 1;
  if (t.length > 72) score -= 0.5;
  if (meaningful.length < 3) score -= 2;
  else if (meaningful.length < 5) score -= 0.5;
  if (source && sourceOverlap === 0) score -= 3;
  else if (source && sourceOverlap === 1) score -= 1.5;
  if (description && descriptionOverlap === 0) score -= 3;
  if (isGenericPublishTitle(t, { topicTitle, slug })) score -= 2;
  if (looksEnglishTitle(t)) score -= 3;
  if (looksTranscriptFragment(t)) score -= 1.5;
  if (critical.length) score -= Math.min(3, critical.length * 0.5);
  if (t.length >= 35 && t.length <= 72) score += 0.5;
  score = Math.max(0, Math.min(10, Math.round(score * 10) / 10));

  return {
    ok: score >= 8 && critical.length === 0,
    score,
    warnings,
    critical: [...new Set(critical)],
    sourceOverlap,
    descriptionOverlap,
    meaningfulTokenCount: meaningful.length,
  };
}

export function lintPublishTitle(title, options = {}) {
  return scorePublishTitle(title, options);
}

function clipIsSpecificForPart(clipText, originalTitle) {
  const clipTokens = tokenizeForTitleMatch(clipText);
  const origTokens = new Set(tokenizeForTitleMatch(originalTitle));
  if (!clipTokens.length) return false;
  const novel = clipTokens.filter((t) => !origTokens.has(t));
  return novel.length >= 2;
}

export function derivePublishTitle({ edl = null, transcriptWords = [], originalTitle = "", topicTitle = "", slug = "", partIndex = null, partTotal = null } = {}) {
  const topic = cleanOriginalTitle(topicTitle || "", 100);
  const original = cleanOriginalTitle(originalTitle || "", 100);
  const selected = Array.isArray(edl?.clips) ? edl.clips.filter((c) => c && c.selected) : [];
  const primary = selected[0] || null;
  const nParts = Number(partTotal) || 0;
  const partNum = Number(partIndex) || 0;
  const isMultiPart = partNum > 0 && (nParts > 1 || nParts === 0);

  // 1) Edición manual humana: máxima prioridad (decisión editorial).
  const curated = sanitizePublishTitle(primary?.headline || primary?.title || "", 100);
  const curatedManual = curated && !isGenericPublishTitle(curated, { topicTitle: topic, slug });

  // 2) Señal extractiva del clip (solo apoyo factual, nunca inventa).
  let extractive = "";
  let clipText = "";
  if (primary) {
    const ranges = Array.isArray(primary.ranges) && primary.ranges.length
      ? primary.ranges
      : (typeof primary.start === "number" && typeof primary.end === "number" ? [{ start: primary.start, end: primary.end }] : []);
    clipText = transcriptTextForRanges(transcriptWords, ranges) || normalizeSpaces(primary.quote || "");
    extractive = sanitizePublishTitle(suggestHeadline(clipText) || suggestTitle(clipText) || "", 100);
  }

  let title = "";
  let source = "fallback";
  const warnings = [];

  if (curatedManual) {
    // Respeta la edición humana. Si además ancla al original, mejor; si no, igual se respeta.
    title = curated;
    source = "edl";
    if (original && titleAnchorScore(curated, original) < 0.15) warnings.push("curated-desanclado-del-original");
  } else if (original) {
    // Regla principal: el título original de YouTube es la BASE (máximo peso).
    title = original;
    source = "original-video-title";

    const broken = looksBrokenTitle(original);
    const originalLint = lintPublishTitle(original, { originalTitle: original, topicTitle: topic, slug });

    if (broken) {
      // Original roto/truncado: no publicarlo tal cual. Preferir extractivo factual del clip.
      if (extractive) {
        title = sanitizePublishTitle(extractive, 100);
        source = "clip-transcript";
      } else {
        // Sin extractivo: salvar el núcleo del original.
        title = trimToTitleLimit(original, 90) || original;
        source = "original-video-title";
      }
    } else if (isMultiPart) {
      // Multi-parte: base = original (peso máximo). Añadir ángulo del clip solo si aporta diferenciación real.
      const angle = clipAngleFromText(clipText, { max: 52 });
      const canDifferentiate = angle && clipIsSpecificForPart(clipText, original) && titleAnchorScore(angle, original) < 0.95;
      if (canDifferentiate) {
        const base = trimToTitleLimit(original, 58);
        const combined = sanitizePublishTitle(`${base}: ${angle}`, 100);
        if (combined && titleAnchorScore(combined, original) >= 0.35) {
          title = combined;
          source = "original-video-title+clip";
        } else {
          title = original;
          source = "original-video-title";
        }
      } else {
        // Sin ángulo fiable: mantener original. (La diferenciación real es el clip/parte.)
        title = original;
        source = "original-video-title";
      }
    } else {
      // Caso normal: el original es el ancla factual. La IA puede reescribirlo
      // con el clip, pero el fallback local nunca usa una frase arbitraria del
      // audio como titular.
      const genericOriginal = isGenericPublishTitle(original, { topicTitle: topic, slug }) || titleSpecificityScore(original) < 3.5;

      if (genericOriginal && extractive) {
        // Original genérico: usar extractivo factual del clip.
        title = extractive;
        source = "clip-transcript";
      } else {
        title = original;
        source = "original-video-title";
      }
    }
  } else if (extractive) {
    // Sin original: usar extractivo del clip (factual).
    title = extractive;
    source = "clip-transcript";
  } else {
    // Sin fuente factual no se inventa un título a partir del tema o del slug.
    // La puerta de calidad marcará el trabajo para revisión.
    title = "";
    source = "needs-review";
  }

  // Garantía final: título limpio; nunca usar slug/tema como título de reserva.
  title = sanitizePublishTitle(title, 100) || cleanOriginalTitle(original, 100) || "";
  const lint = lintPublishTitle(title, { originalTitle: original, topicTitle: topic, slug });

  return {
    title,
    source,
    topicTitle: topic,
    originalTitle: original,
    extractiveTitle: extractive,
    warnings: [...warnings, ...lint.warnings],
    qualityScore: lint.score,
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

export function buildEdl({ source, candidates, subtitles = null, cover = null }) {
  const selected = candidates.filter((c) => c.selected);
  const clipsTotal = round2(selected.reduce((a, c) => a + clipDuration(c), 0));
  const normalizedCover = cover ? normalizeCover(cover) : null;
  const coverDur = normalizedCover?.enabled ? (Number(normalizedCover.durationSeconds) || 0) : 0;
  const total = round2(clipsTotal + coverDur);
  const edl = {
    version: 1,
    source,
    format: { ...TARGET },
    createdAt: nowIso(),
    approved: false,
    approvalPhraseRequired: "APROBAR VIDEO",
    ...(normalizedCover ? { cover: normalizedCover } : {}),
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
      selectedDuration: clipsTotal,
      selectedDurationWithCover: total,
      coverDuration: round2(coverDur),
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
  const cover = normalizeCover(edl.cover);
  const coverDur = (cover?.enabled ? (Number(cover.durationSeconds) || 0) : 0);
  if (cover?.enabled) {
    if (!(cover.durationSeconds > 0) || cover.durationSeconds > 5) errors.push("cover.durationSeconds debe estar entre 0.033 y 5.");
    if (cover.mode && !["auto-frame", "manual-image"].includes(cover.mode)) errors.push(`cover.mode no soportado: ${cover.mode}`);
    if (cover.image && typeof cover.image !== "string") errors.push("cover.image debe ser una ruta string.");
    // headline es opcional (fallback visual solo marca+frame), pero si existe debe ser corto/factual-formatted.
    if (cover.headline && String(cover.headline).length > 140) errors.push("cover.headline demasiado largo (máx. 140).");
  }
  total = round2(total + coverDur);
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
  const clipTotal = round2(selected.reduce((a, c) => a + clipDuration(c), 0));
  const coverDur = coverDurationSeconds(edl);
  const total = round2(clipTotal + coverDur);
  const warnings = [];
  if (total > hardMax + hardTolerance) warnings.push(`Duración ${total}s supera el máximo ${hardMax}s (margen ${hardTolerance}s).`);
  else if (total > preferred) warnings.push(`Duración ${total}s supera el objetivo preferente de ${preferred}s (se permite hasta ${hardMax}s si hay contenido importante).`);
  return { total, clipTotal, coverDuration: coverDur, preferred, hardMax, warnings };
}

export function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function normalizeCover(raw, { defaultHeadline = "" } = {}) {
  if (!raw || typeof raw !== "object") return null;
  const enabled = raw.enabled !== false;
  const durationSecondsRaw = Number(raw.durationSeconds);
  // 1 fotograma a 30fps por defecto (~0.033s); permitir 0.033-5s
  const durationSeconds = Number.isFinite(durationSecondsRaw)
    ? clamp(round2(durationSecondsRaw), 0.033, 5)
    : 0.033;
  const headline = sanitizePublishTitle(String(raw.headline || defaultHeadline || ""), 110) || "";
  const mode = raw.mode === "manual-image" ? "manual-image" : "auto-frame";
  const image = typeof raw.image === "string" && raw.image.trim() ? raw.image.trim() : "assets/cover.jpg";
  const sourceFrameAt = Number.isFinite(Number(raw.sourceFrameAt)) ? Math.max(0, round2(Number(raw.sourceFrameAt))) : null;
  return {
    enabled,
    durationSeconds,
    mode,
    image,
    ...(sourceFrameAt !== null ? { sourceFrameAt } : {}),
    headline,
    showBrand: raw.showBrand !== false,
    style: raw.style || "dark-gradient",
    needsReview: Boolean(raw.needsReview),
  };
}

export function coverDurationSeconds(edlOrCover) {
  const cover = edlOrCover && edlOrCover.cover && typeof edlOrCover.cover === "object" && !("enabled" in edlOrCover)
    ? normalizeCover(edlOrCover.cover)
    : normalizeCover(edlOrCover?.cover || edlOrCover);
  if (!cover || !cover.enabled) return 0;
  return Number(cover.durationSeconds) || 0;
}

export function buildCompositionHtml({ projectName, sourceRelPath, selectedClips, captions = null, cover = null }) {
  const captionConfig = captions ? normalizeCaptions(captions) : null;
  // Regla editorial: sin rótulo de título de noticia; siempre subtítulos en español.
  const captionMode = captionConfig?.enabled ? "captions-only" : "none";
  const headlineSeconds = captionConfig?.headlineSeconds ?? 3;
  const coverConfig = normalizeCover(cover);
  const coverDur = (coverConfig?.enabled ? (Number(coverConfig.durationSeconds) || 0) : 0);

  // Expand ranges
  const segments = [];
  let cursor = round2(coverDur);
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
        // Solución: clips contiguos con frontera compartida (end[i] == start[i+1]) => sin huecos ni solapes.
        const minStep = 0.02;
        const steps = [];
        for (let wi = 0; wi < words.length; wi++) {
          const w = words[wi];
          const next = words[wi + 1];
          const rawStart = Math.max(cue.start, Number(w.start) || cue.start);
          const rawNextStart = next ? Math.max(cue.start, Number(next.start) || Number(w.end) || rawStart + minStep) : null;
          steps.push({ wi, rawStart, rawNextStart });
        }

        const maxEndCap = Math.min(maxEnd, nextCueStart);
        const holdEnd = Math.min(maxEndCap, Math.max(cue.end, cue.end + 0.45));
        // Si el siguiente cue está cerca, unir de forma contigua para evitar parpadeo; si hay pausa larga, respetar silencio.
        const endCap = (nextCueStart - cue.end <= 0.5) ? maxEndCap : holdEnd;
        let cursor = cue.start;
        let prevEndR = null;
        for (let i = 0; i < steps.length; i++) {
          const { wi, rawStart, rawNextStart } = steps[i];
          const isLast = i === steps.length - 1;
          const start = Math.max(cursor, rawStart);
          let end = isLast ? endCap : Math.max(start + minStep, rawNextStart ?? (start + minStep));
          const hardCap = isLast ? endCap : Math.min(maxEndCap, Math.max(start + minStep, rawNextStart ?? end));
          end = Math.min(end, hardCap);
          if (end - start < minStep) {
            if (isLast && endCap - cursor >= minStep) {
              // extender último paso hasta el final disponible
              end = endCap;
            } else {
              // paso degenerado: mantener cursor (se fusiona visualmente con el siguiente)
              continue;
            }
          }

          // Contigüidad exacta tras redondeo: reutilizar frontera anterior (sin gap, sin solape).
          const startR = prevEndR !== null ? prevEndR : round2(Math.max(cue.start, start));
          let endR = round2(isLast ? Math.max(end, endCap) : end);
          if (endR <= startR) {
            // solo si hay margen real tras redondeo; si no, saltar sin avanzar frontera
            const minEndR = round2(startR + minStep);
            if (isLast && endCap > startR) endR = round2(endCap);
            else if (minEndR > startR && minEndR <= round2(hardCap)) endR = minEndR;
            else continue;
          }
          const stepDur = round2(endR - startR);
          if (stepDur < minStep) continue;

          const renderedWords = words.map((ww, idx) => {
            const cls = idx < wi ? "word shown" : idx === wi ? "word active" : "word pending";
            return `<span class="${cls}">${escapeHtml(ww.text)}</span>`;
          }).join(" ");

          blocks.push(`      <div id="${cueId}-w${wi + 1}" class="clip caption-cue caption-reveal" data-start="${startR}" data-duration="${stepDur}" data-track-index="3" data-track-kind="graphics" style="position:absolute;left:64px;right:140px;bottom:360px;z-index:30;pointer-events:none;">
        <div class="caption-inner"><p class="caption-text">${renderedWords}</p></div>
      </div>`);
          prevEndR = endR;
          cursor = endR; // frontera compartida: siguiente empieza exactamente donde termina este
        }
      }
    }
    captionClips = blocks.join("\n");
  }

  let coverHtml = "";
  if (coverConfig?.enabled && coverDur > 0) {
    const coverImage = escapeHtml(coverConfig.image || "assets/cover.jpg");
    const coverHeadline = escapeHtml(String(coverConfig.headline || "").trim());
    const coverHeadlineBlock = coverHeadline
      ? `        <div class="cover-bottom">
          <p class="cover-headline">${coverHeadline}</p>
        </div>`
      : "";
    coverHtml = `      <div id="cover" class="clip" data-start="0" data-duration="${coverDur}" data-track-index="5" data-track-kind="graphics" style="position:absolute;inset:0;z-index:50;overflow:hidden;background:#000;">
        <img src="${coverImage}" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center 28%;filter:contrast(1.06) saturate(1.03) brightness(0.92);" />
        <div class="cover-gradient-top"></div>
        <div class="cover-gradient-bottom"></div>
        <div class="cover-vignette"></div>
${coverHeadlineBlock}
      </div>`;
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
        width: 360px; height: auto; display: block;
        padding: 12px 16px 11px;
        background: rgba(255,255,255,0.94);
        border-radius: 2px;
        box-sizing: content-box;
        object-fit: contain; object-position: left top;
        filter: drop-shadow(0 2px 6px rgba(0,0,0,0.28));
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
      .cover-gradient-top { position:absolute; left:0; right:0; top:0; height:420px; background: linear-gradient(180deg, rgba(0,0,0,0.62) 0%, rgba(0,0,0,0.0) 100%); z-index:2; }
      .cover-gradient-bottom { position:absolute; left:0; right:0; bottom:0; height:980px; background: linear-gradient(180deg, rgba(0,0,0,0.0) 0%, rgba(0,0,0,0.45) 28%, rgba(0,0,0,0.88) 100%); z-index:2; }
      .cover-vignette { position:absolute; inset:0; background: radial-gradient(ellipse at center, rgba(0,0,0,0.0) 35%, rgba(0,0,0,0.35) 100%); z-index:2; }
      .cover-bottom { position:absolute; left:64px; right:140px; bottom:360px; z-index:3; display:flex; flex-direction:column; gap:18px; }
      .cover-kicker {
        align-self:flex-start;
        background:#ffe24a; color:#111;
        padding:10px 14px; font-size:24px; font-weight:900; letter-spacing:0.04em;
        box-shadow: 0 6px 18px rgba(0,0,0,0.25);
      }
      .cover-headline {
        color:#fff;
        font-size:72px; line-height:1.02; font-weight:900; letter-spacing:-0.02em;
        text-wrap: balance;
        text-shadow: 0 4px 22px rgba(0,0,0,0.7), 0 1px 2px rgba(0,0,0,0.9);
        max-width: 100%;
      }
      .safe-note { position:absolute; inset:0; pointer-events:none; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="${TARGET.width}" data-height="${TARGET.height}" data-fps="${TARGET.fps}">
${videoClips}
${sceneHosts}
${captionClips}
${coverHtml}
      <img id="brand-label" class="brand clip" data-start="0" data-duration="${total}" data-track-index="2" data-track-kind="graphics" src="assets/el-panoramax-logo.png" alt="El Panoramax" />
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

export function buildReviewMarkdown({ slug, source, selectedClips, subtitles = null, silences = [], cover = null }) {
  const clipsTotal = round2(selectedClips.reduce((a, c) => a + clipDuration(c), 0));
  const coverNorm = normalizeCover(cover);
  const coverDur = (coverNorm?.enabled ? (Number(coverNorm.durationSeconds) || 0) : 0);
  const total = round2(clipsTotal + coverDur);
  const preferred = Number(TARGET.preferredDuration || 60);
  const hardMax = Number(TARGET.maxDuration || 120);
  const lines = [
    `# Revisión editorial — ${slug}`,
    "",
    `Fuente: ${source}`,
    `Duración seleccionada: ${total}s (objetivo ${preferred}s, máximo ${hardMax}s)`,
  ];
  if (coverDur > 0) {
    lines.push(`Portada (primer fotograma): sí (${coverDur}s, modo ${coverNorm.mode}, headline: ${coverNorm.headline ? `"${coverNorm.headline}"` : "(sin texto)"})`);
  }
  lines.push("", "## Clips seleccionados", "");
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
  lines.push("- [ ] ¿La portada (primer fotograma) tiene imagen nítida y gancho fiel? (sin inventar texto)");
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
