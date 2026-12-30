import { spawnSync } from "node:child_process";

function normalizeText(s) {
  return String(s || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(s) {
  return new Set(normalizeText(s).split(" ").filter((t) => t.length >= 3));
}

function extractNumbers(s) {
  return Array.from(String(s || "").match(/\d+(?:[.,]\d+)?/g) || []).map((n) => n.replace(",", "."));
}

function extractCapitalizedNames(s) {
  // Nombres/secuencias capitalizadas (heurística). Ignora primera palabra.
  const words = String(s || "").replace(/[()\[\]"“”'¿?¡!.,:;]/g, " ").replace(/\s+/g, " ").trim().split(" ");
  const out = [];
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if (!w) continue;
    if (/^[A-ZÁÉÍÓÚÑ][a-záéíóúñüÜ]{2,}$/.test(w)) out.push(w);
  }
  return out;
}

export function buildTitlePrompt({ originalTitle = "", topicTitle = "", clipText = "", speaker = "" } = {}) {
  const src = [
    originalTitle ? `Título original del vídeo (referencia factual, no copiar literal): ${originalTitle}` : "",
    topicTitle ? `Tema/noticia (solo contexto para la descripción, NO para alargar el título): ${topicTitle}` : "",
    speaker ? `Interlocutor: ${speaker}` : "",
    clipText ? `Transcripción del clip seleccionado (fuente factual principal): ${clipText}` : "",
  ].filter(Boolean).join("\n");

  return [
    "Eres un editor de titulares para Reels informativos en español (YouTube/Facebook).",
    "Tarea: escribe UN titular corto, directo y fiel sobre lo que se ve/oye en el clip seleccionado.",
    "Reglas obligatorias (por orden de prioridad):",
    "- Prioriza lo que muestra/dice el clip. El título debe ser corto y directo (estilo: \"Calma en La Habana pese a las amenazas de Trump\").",
    "- Usa el título original solo como referencia factual para no desviar el hecho; NO lo copies literal ni lo alargues.",
    "- NO metas contexto largo en el título (el contexto va en la descripción). El título = lo esencial del clip.",
    "- Usa SOLO información presente en la fuente factual (clip/original). NO inventes nombres, cifras, cargos, lugares, causas ni consecuencias.",
    "- NO cambies el sentido, NO exageres, NO uses clickbait vacío.",
    "- NO copies la primera frase del audio literal; resume con claridad periodística.",
    "- Formato: una sola línea, sin hashtags, sin emojis, sin comillas innecesarias.",
    "- Longitud ideal 35-70 caracteres (máximo 90).",
    "- Devuelve únicamente el titular.",
    "",
    "Fuente factual:",
    src || "(sin fuente)",
  ].join("\n");
}

export function validateAiTitle(candidate, { originalTitle = "", topicTitle = "", clipText = "" } = {}) {
  const title = String(candidate || "").replace(/\s+/g, " ").trim().replace(/^["'`]+|["'`]+$/g, "");
  const reasons = [];
  if (!title) reasons.push("vacío");
  if (title.length > 100) reasons.push("demasiado-largo");
  if (/\n/.test(String(candidate || ""))) reasons.push("multilinea");

  const source = `${originalTitle}\n${topicTitle}\n${clipText}`;
  const sourceNorm = normalizeText(source);
  const sourceTokens = tokenize(source);

  // Números: no permitir números nuevos.
  for (const n of extractNumbers(title)) {
    if (!sourceNorm.includes(n.replace(".", ",")) && !sourceNorm.includes(n)) {
      reasons.push(`numero-nuevo:${n}`);
    }
  }

  // Nombres capitalizados: si no aparecen en la fuente, rechazar (salvo palabras muy comunes).
  const allow = new Set(["El","La","Los","Las","Un","Una","De","Del","En","Y","A","Por","Para","Con","Sin","No","Que","Se","Su","Sus","Es","Al","Lo","Le","Ha","Han","Fue"]);
  for (const name of extractCapitalizedNames(title)) {
    if (allow.has(name)) continue;
    const n = normalizeText(name);
    if (n && !sourceTokens.has(n) && !sourceNorm.includes(n)) {
      // permitir si es una forma presente como token parcial en fuente (p.ej. mayúsculas distintas)
      reasons.push(`nombre-nuevo:${name}`);
    }
  }

  // Bloquear si no comparte casi nada con la fuente factual.
  const titleTokens = Array.from(tokenize(title));
  const overlap = titleTokens.filter((t) => sourceTokens.has(t)).length;
  if (titleTokens.length >= 3 && overlap === 0) reasons.push("sin-solapamiento-con-fuente");

  // El título original de YouTube manda: exigir anclaje mínimo al original cuando existe.
  const originalNorm = normalizeText(originalTitle);
  if (originalNorm) {
    const originalTokens = Array.from(tokenize(originalTitle));
    const originalOverlap = originalTokens.filter((t) => titleTokens.includes(t)).length;
    const overlapRatio = originalTokens.length ? originalOverlap / originalTokens.length : 1;
    const anchor = originalNorm.slice(0, Math.min(24, originalNorm.length));
    const anchorHit = anchor && normalizeText(title).includes(anchor);
    if (originalTokens.length >= 2 && overlapRatio < 0.2 && !anchorHit) {
      reasons.push("desanclado-del-original");
    }
  }

  // Calidad mínima de forma.
  if (/[#@]/.test(title)) reasons.push("contiene-hashtag-o-mencion");
  if (/\b(INCREIBLE|INCREÍBLE|BRUTAL|BOMBA|URGENTE)\b/.test(title)) reasons.push("clickbait-vacio");
  if (normalizeText(title) === normalizeText(originalTitle)) reasons.push("copia-del-original");

  return { ok: reasons.length === 0, title, reasons };
}

export function buildMetadataPrompt({ originalTitle = "", topicTitle = "", clipText = "", newsTags = [], candidateTags = [] } = {}) {
  const observed = (Array.isArray(candidateTags) ? candidateTags : [])
    .map((t) => String(t || "").trim())
    .filter(Boolean)
    .slice(0, 40);

  const lines = [
    "Eres editor SEO de vídeos políticos informativos en español.",
    "Devuelve exclusivamente un JSON válido, sin markdown:",
    '{"title":"...","tags":["..."]}',
    "El título debe ser corto y directo sobre lo que se ve/oye en el clip (ej.: \"Calma en La Habana pese a las amenazas de Trump\").",
    "No copies el título original literal ni lo alargues con contexto; el contexto va en la descripción.",
    "No inventes nombres, cifras, cargos, lugares ni hechos. No uses hashtags en title.",
  ];

  if (observed.length) {
    lines.push(
      "REGLA CRÍTICA DE TAGS: NO INVENTES NINGÚN TAG.",
      "Elige entre 5 y 12 tags SOLO de la lista de tags reales observados en YouTube (candidatos).",
      "No crees tags nuevos, no traduzcas, no parafrasees, no combines palabras para formar tags que no estén en la lista.",
      "Si un candidato no aplica claramente al vídeo, no lo uses. Si hay pocos aplicables, devuelve solo esos.",
      `Candidatos reales observados en YouTube (únicos permitidos): ${observed.join(" | ")}`,
    );
  } else {
    lines.push(
      "No hay candidatos de tags observados en YouTube disponibles. Devuelve tags como array vacío [].",
      "No inventes tags.",
    );
  }

  lines.push(
    `Título original: ${originalTitle || "(sin título)"}`,
    `Tema de contexto: ${topicTitle || "(sin tema)"}`,
    `Transcripción: ${clipText || "(sin transcripción)"}`,
    `Tags de la noticia (solo contexto, NO usar como tags salvo que también aparezcan en candidatos): ${newsTags.join(", ") || "(ninguno)"}`,
  );
  return lines.join("\n");
}

function extractJson(text) {
  const raw = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const candidates = [raw];
  for (const line of raw.split(/\r?\n/).map((value) => value.trim()).filter(Boolean)) candidates.push(line);
  const first = raw.indexOf("{");
  const last = raw.lastIndexOf("}");
  if (first >= 0 && last > first) candidates.push(raw.slice(first, last + 1));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && (parsed.title || parsed.tags)) return parsed;
    } catch { /* probar el siguiente formato */ }
  }
  // `opencode run --format json` puede emitir eventos JSONL. Extraer el texto
  // acumulado de los eventos y volver a buscar el objeto solicitado.
  const fragments = [];
  const collect = (value) => {
    if (!value) return;
    if (typeof value === "string") {
      if (value.includes("{") || value.includes("title")) fragments.push(value);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(collect);
      return;
    }
    if (typeof value === "object") Object.values(value).forEach(collect);
  };
  for (const line of raw.split(/\r?\n/).map((value) => value.trim()).filter(Boolean)) {
    try { collect(JSON.parse(line)); } catch { /* salida de texto no JSON */ }
  }
  candidates.push(fragments.join(""));
  const combined = fragments.join("\n");
  const combinedFirst = combined.indexOf("{");
  const combinedLast = combined.lastIndexOf("}");
  if (combinedFirst >= 0 && combinedLast > combinedFirst) candidates.push(combined.slice(combinedFirst, combinedLast + 1));
  for (const candidate of candidates.slice(3)) {
    try {
      const parsed = JSON.parse(candidate.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
      if (parsed && typeof parsed === "object" && (parsed.title || parsed.tags)) return parsed;
    } catch { /* salida parcial */ }
  }
  return null;
}

export function generateMetadataWithCommand({ cmd, prompt, timeoutMs = 30000 } = {}) {
  const command = String(cmd || "").trim();
  if (!command) return { ok: false, error: "TITLE_AI_CMD vacío" };
  const res = spawnSync(command, {
    shell: true,
    input: String(prompt || ""),
    encoding: "utf8",
    timeout: Math.max(1000, Number(timeoutMs) || 30000),
    maxBuffer: 2 * 1024 * 1024,
    env: process.env,
  });
  if (res.error) return { ok: false, error: res.error.message || String(res.error) };
  if (res.status !== 0) return { ok: false, error: String(res.stderr || res.stdout || `exit ${res.status}`).trim() };
  const parsed = extractJson(res.stdout);
  if (!parsed) return { ok: false, error: "la IA no devolvió JSON válido", raw: String(res.stdout || "") };
  return { ok: true, metadata: parsed, raw: String(res.stdout || "") };
}

export function generateTitleWithCommand({ cmd, prompt, timeoutMs = 20000 } = {}) {
  const command = String(cmd || "").trim();
  if (!command) return { ok: false, error: "TITLE_AI_CMD vacío" };
  const res = spawnSync(command, {
    shell: true,
    input: String(prompt || ""),
    encoding: "utf8",
    timeout: Math.max(1000, Number(timeoutMs) || 20000),
    maxBuffer: 1024 * 1024,
    env: process.env,
  });
  if (res.error) return { ok: false, error: res.error.message || String(res.error) };
  if (res.status !== 0) {
    const msg = (res.stderr || res.stdout || "").trim();
    return { ok: false, error: msg || `exit ${res.status}` };
  }
  const out = String(res.stdout || "").trim();
  const firstLine = out.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "";
  return { ok: Boolean(firstLine), title: firstLine, raw: out, error: firstLine ? "" : "salida vacía" };
}
