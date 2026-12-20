import fs from "node:fs";

export function normalizeText(input) {
  return String(input || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenize(input) {
  const stop = new Set([
    "el", "la", "los", "las", "un", "una", "unos", "unas", "de", "del", "al", "y", "o", "u",
    "en", "con", "por", "para", "que", "se", "su", "sus", "a", "ante", "tras", "sobre", "entre",
    "sin", "no", "si", "ya", "mas", "muy", "como", "pero", "tambien", "este", "esta", "estos",
    "estas", "ese", "esa", "ha", "han", "hay", "fue", "son", "ser", "es", "lo", "le", "les",
    "su", "sus", "desde", "hasta", "contra", "cuando", "donde", "quien", "que", "porque",
    "the", "and", "for", "with", "from",
  ]);
  return normalizeText(input)
    .split(" ")
    .filter((t) => t.length >= 3 && !stop.has(t));
}

export function uniqueTokens(input) {
  return [...new Set(tokenize(input))];
}

export async function loadNews({ url, file, timeoutMs = 20000 } = {}) {
  let raw;
  if (file) {
    raw = fs.readFileSync(file, "utf8");
  } else {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal, headers: { "user-agent": "el-panoramax-automation/1.0" } });
      if (!res.ok) throw new Error(`No se pudo descargar analisis_noticias.json (${res.status})`);
      raw = await res.text();
    } finally {
      clearTimeout(timer);
    }
  }
  const data = JSON.parse(raw);
  if (!Array.isArray(data)) throw new Error("analisis_noticias.json debe ser un array");
  return data.map((item) => normalizeNewsItem(item)).filter(Boolean);
}

export function normalizeNewsItem(item) {
  if (!item || typeof item !== "object") return null;
  const tema = String(item.tema || "").trim();
  if (!tema) return null;
  const tags = Array.isArray(item.tags_noticias) ? item.tags_noticias.map((t) => String(t).trim()).filter(Boolean) : [];
  const secciones = item.secciones && typeof item.secciones === "object" ? item.secciones : {};
  const contexto = String(secciones.contexto || "").trim();
  const desarrollo = String(secciones.desarrollo || "").trim();
  const newsletter = item.newsletter && typeof item.newsletter === "object" ? item.newsletter : {};
  const url = String(newsletter.elpanoramax_url || newsletter.news_url || "").trim() || null;
  return {
    id: String(item.id || ""),
    tema,
    tags,
    contexto,
    desarrollo,
    url,
    newsletter,
    raw: item,
  };
}

export function buildNewsIndex(newsItems) {
  return newsItems.map((n) => {
    const tagNorms = n.tags.map((t) => ({ raw: t, norm: normalizeText(t), tokens: uniqueTokens(t) })).filter((t) => t.norm);
    const temaTokens = uniqueTokens(n.tema);
    const contextTokens = uniqueTokens(`${n.contexto} ${n.desarrollo}`.slice(0, 4000));
    return { ...n, tagNorms, temaTokens, contextTokens };
  });
}

export async function loadTitleGateTags({ url, file, timeoutMs = 20000 } = {}) {
  let raw;
  if (file) {
    raw = fs.readFileSync(file, "utf8");
  } else {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal, headers: { "user-agent": "el-panoramax-automation/1.0" } });
      if (!res.ok) throw new Error(`No se pudo descargar tags de título (${res.status}): ${url}`);
      raw = await res.text();
    } finally {
      clearTimeout(timer);
    }
  }
  const data = JSON.parse(raw);
  const tags = Array.isArray(data)
    ? data.map((t) => (typeof t === "string" ? t : t?.tag || t?.name || t?.label || "")).filter(Boolean)
    : (data && typeof data === "object")
      ? Object.keys(data)
      : [];
  const cleaned = tags.map((t) => String(t).trim()).filter(Boolean);
  if (!cleaned.length) throw new Error("La fuente de tags de título no contiene tags válidos");
  return cleaned
    .map((rawTag) => ({ raw: rawTag, norm: normalizeText(rawTag), tokens: uniqueTokens(rawTag) }))
    .filter((t) => t.norm && t.norm.length >= 2);
}

const GENERIC_TITLE_TOKENS = new Set([
  "partido", "popular", "estados", "unidos", "general", "estado", "inteligencia",
  "artificial", "fiscalia", "europea", "congreso", "diputados", "millones",
  "datos", "seguridad", "europa", "espana", "navidad", "parlamento", "policia",
  "investigacion",
]);

export function matchTagsInText(text, tagNorms) {
  const norm = normalizeText(text);
  if (!norm) return [];
  const padded = ` ${norm} `;
  const tokenSet = new Set(uniqueTokens(text));
  const matched = [];
  for (const tag of tagNorms || []) {
    if (!tag?.norm) continue;
    const tagTokens = (tag.tokens || []).filter((t) => t.length >= 3);
    let hit = false;

    // 1) Phrase/word-boundary match (accent/case normalized).
    if (tag.norm.length >= 2 && padded.includes(` ${tag.norm} `)) hit = true;

    // 2) All significant tokens present (order independent).
    if (!hit && tagTokens.length > 0 && tagTokens.every((t) => tokenSet.has(t))) hit = true;

    // 3) Pragmatic fallback for long multi-word names: most tokens present.
    if (!hit && tagTokens.length >= 3) {
      const present = tagTokens.filter((t) => tokenSet.has(t)).length;
      if (present >= Math.ceil(tagTokens.length * 0.67) && present >= 2) hit = true;
    }

    // 4) Cualquier palabra significativa del tag presente (basta una).
    if (!hit && tagTokens.length >= 2) {
      if (tagTokens.some((t) => tokenSet.has(t))) hit = true;
    }

    if (hit) matched.push(tag.raw);
  }
  return matched;
}

// Compatibilidad: nombre anterior.
export const matchTagsInTitle = matchTagsInText;
