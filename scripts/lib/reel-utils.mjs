import fs from "node:fs";
import path from "node:path";

export const TARGET = {
  width: 1080,
  height: 1920,
  fps: 30,
  maxDuration: 55,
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
  // Para vídeos cortos (<=90s), no recortar por defecto: un solo clip con el tramo completo.
  if (sourceDuration && sourceDuration <= 90) {
    const text = segments.map((s) => s.text).join(" ").replace(/\s+/g, " ").trim();
    const fullEnd = round2(Math.max(1, Math.min(sourceDuration, 90)));
    const exceedsMax = fullEnd > 55;
    const safeEnd = exceedsMax ? 55 : fullEnd;
    return [{
      id: "clip-001",
      start: 0,
      end: safeEnd,
      duration: safeEnd,
      speaker: speakerGuess.speaker,
      location: "",
      quote: text || "Transcripción no disponible; revisar manualmente.",
      reason: exceedsMax
        ? "Vídeo corto (<=90s): se intentó conservar completo, pero el Reel permite máx. 55s; ajusta inicio/fin para quedarte con la parte relevante."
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
        ...(exceedsMax ? ["La fuente supera 55s: recorta manualmente el tramo menos relevante en la EDL."] : []),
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
        confidence: duration >= 6 && duration <= 30 ? "media" : "baja",
        contextNeeded: "Verificar contexto completo antes de publicar.",
        warnings: [
          speakerGuess.speaker === "Interlocutor desconocido" ? "Interlocutor no identificado automáticamente." : `Interlocutor sugerido por metadatos (${speakerGuess.confidence} confianza): verificar.`,
          "Ubicación no verificada; dejar vacía si no se confirma.",
          "Revisar fidelidad y contexto de la declaración.",
        ],
        score: scoreSegment(seg.text),
        selected: false,
      };
    })
    .filter((c) => c.duration >= 4 && c.duration <= 55)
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

export function buildEdl({ source, candidates }) {
  const selected = candidates.filter((c) => c.selected);
  return {
    version: 1,
    source,
    format: { ...TARGET },
    createdAt: nowIso(),
    approved: false,
    approvalPhraseRequired: "APROBAR EDICIÓN FINAL",
    clips: candidates.map((c) => ({
      id: c.id,
      start: c.start,
      end: c.end,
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
      selectedDuration: round2(selected.reduce((a, c) => a + c.duration, 0)),
    },
  };
}

export function validateEdl(edl) {
  const errors = [];
  if (!edl || typeof edl !== "object") return ["La EDL no es un objeto JSON válido."];
  if (!edl.source) errors.push("Falta source.");
  if (!Array.isArray(edl.clips) || edl.clips.length === 0) errors.push("La EDL no tiene clips.");
  const selected = (edl.clips || []).filter((c) => c.selected);
  if (selected.length === 0) errors.push("No hay clips seleccionados.");
  let total = 0;
  for (const clip of edl.clips || []) {
    if (typeof clip.start !== "number" || typeof clip.end !== "number") errors.push(`${clip.id || "clip"}: timestamps inválidos.`);
    if (clip.end <= clip.start) errors.push(`${clip.id || "clip"}: fin debe ser mayor que inicio.`);
    if (!clip.title || !String(clip.title).trim()) errors.push(`${clip.id || "clip"}: falta título.`);
    if (clip.selected) total += clip.end - clip.start;
  }
  total = round2(total);
  if (total > TARGET.maxDuration) errors.push(`Duración seleccionada ${total}s supera ${TARGET.maxDuration}s.`);
  if (total <= 0) errors.push("La duración seleccionada es 0.");
  return errors;
}

export function escapeHtml(s) {
  return String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function buildCompositionHtml({ projectName, sourceRelPath, selectedClips }) {
  const total = round2(selectedClips.reduce((acc, c) => acc + (c.end - c.start), 0));
  let cursor = 0;
  const scenes = selectedClips.map((clip, index) => {
    const duration = round2(clip.end - clip.start);
    const sceneId = `scene-${index + 1}`;
    const start = round2(cursor);
    cursor = round2(cursor + duration);
    return { ...clip, sceneId, timelineStart: start, duration, index: index + 1 };
  });

  const sceneHosts = scenes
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
          speaker: s.speaker || "Interlocutor desconocido",
          location: s.location || "",
          sourceStart: s.start,
          titlePosition: s.titlePosition || "bottom",
        }).replaceAll("'", "&#39;")}'
      ></div>`,
    )
    .join("\n");

  const videoClips = scenes
    .map(
      (s) => `      <video
        id="video-${s.index}"
        class="clip"
        data-start="${s.timelineStart}"
        data-duration="${s.duration}"
        data-media-start="${s.start}"
        data-track-index="0"
        data-has-audio="true"
        playsinline
        preload="auto"
        src="${escapeHtml(sourceRelPath)}"
        style="position:absolute;left:0;top:0;width:${TARGET.width}px;height:${TARGET.height}px;object-fit:cover;z-index:${s.index};"
      ></video>`,
    )
    .join("\n");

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
        position: absolute; left: 48px; top: 56px; z-index: 100;
        background: #d71920; color: #fff; padding: 10px 16px;
        font-size: 28px; font-weight: 800; letter-spacing: 0.04em;
      }
      .source {
        position: absolute; left: 48px; top: 118px; z-index: 100;
        background: rgba(0,0,0,0.55); color: #fff; padding: 8px 12px;
        font-size: 28px; font-weight: 600;
      }
      .safe-note { position:absolute; inset:0; pointer-events:none; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="${TARGET.width}" data-height="${TARGET.height}" data-fps="${TARGET.fps}">
${videoClips}
${sceneHosts}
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

export function buildSceneHtml({ clip, sceneStart, sceneDuration }) {
  const speaker = escapeHtml(clip.speaker || "Interlocutor desconocido");
  const location = escapeHtml(clip.location || "");
  const headline = escapeHtml(clip.headline || clip.title || "Declaración destacada");
  const context = location ? `${speaker} · ${location}` : speaker;
  const id = clip.sceneId;
  return `<!doctype html>
<html lang="es">
  <body>
    <template>
      <style>
        #root { position:absolute; inset:0; width:${TARGET.width}px; height:${TARGET.height}px; overflow:hidden; pointer-events:none; }
        .gradient-top { position:absolute; left:0; right:0; top:0; height:420px; background: linear-gradient(180deg, rgba(0,0,0,0.58) 0%, rgba(0,0,0,0) 100%); }
        .gradient-bottom { position:absolute; left:0; right:0; bottom:0; height:620px; background: linear-gradient(180deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.62) 100%); }
        .top { position:absolute; left:48px; right:48px; top:190px; }
        .bottom { position:absolute; left:48px; right:48px; bottom:170px; }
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
        <div id="${id}-gradient-top" class="gradient-top clip" data-start="0" data-duration="${sceneDuration}"></div>
        <div id="${id}-gradient-bottom" class="gradient-bottom clip" data-start="0" data-duration="${sceneDuration}"></div>

        <div id="${id}-top" class="top clip" data-start="0" data-duration="${sceneDuration}">
          <div id="${id}-top-inner" class="inner">
            <div id="${id}-speaker" class="speaker" data-var-text="speaker">${context}</div>
          </div>
        </div>

        <div id="${id}-bottom" class="bottom clip" data-start="0" data-duration="${sceneDuration}">
          <div id="${id}-bottom-inner" class="inner">
            <div id="${id}-headline" class="headline" data-var-text="headline">${headline}</div>
          </div>
        </div>
      </div>
      <script>
        window.__timelines = window.__timelines || {};
        const tl = gsap.timeline({ paused: true });
        tl.fromTo("#${id}-top-inner", { opacity: 0, y: -24 }, { opacity: 1, y: 0, duration: 0.32, ease: "power2.out" }, 0);
        tl.fromTo("#${id}-bottom-inner", { opacity: 0, y: 36 }, { opacity: 1, y: 0, duration: 0.35, ease: "power2.out" }, 0.06);
        tl.to("#${id}-top-inner", { opacity: 0, duration: 0.22, ease: "power2.in" }, Math.max(0.4, ${sceneDuration} - 0.22));
        tl.to("#${id}-bottom-inner", { opacity: 0, duration: 0.25, ease: "power2.in" }, Math.max(0.4, ${sceneDuration} - 0.25));
        window.__timelines["${id}"] = tl;
      </script>
    </template>
  </body>
</html>
`;
}

export function buildReviewMarkdown({ slug, source, selectedClips }) {
  const total = round2(selectedClips.reduce((a, c) => a + (c.end - c.start), 0));
  const lines = [
    `# Revisión editorial — ${slug}`,
    "",
    `Fuente: ${source}`,
    `Duración seleccionada: ${total}s`,
    "",
    "## Clips seleccionados",
    "",
  ];
  for (const clip of selectedClips) {
    lines.push(`- ${clip.id} [${secondsToClock(clip.start)}-${secondsToClock(clip.end)}] ${clip.speaker || "desconocido"}: ${clip.title}`);
    lines.push(`  - Motivo: ${clip.reason || ""}`);
    lines.push(`  - Contexto: ${clip.contextNeeded || "Revisar"}`);
    if (clip.warnings?.length) lines.push(`  - Advertencias: ${clip.warnings.join(" ")}`);
  }
  lines.push("", "## Checklist antes de aprobar", "");
  lines.push("- [ ] Los títulos son fieles a las declaraciones.");
  lines.push("- [ ] Los cortes conservan contexto suficiente.");
  lines.push("- [ ] Los subtítulos/títulos no tapan información relevante.");
  lines.push("- [ ] El interlocutor está identificado correctamente o marcado como desconocido.");
  lines.push("- [ ] La duración total es <= 55 s.");
  lines.push("- [ ] Hay autorización de reutilización del material.");
  lines.push("", "Exportación final solo con: `APROBAR EDICIÓN FINAL`", "");
  return lines.join("\n");
}
