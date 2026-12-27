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

const STOPWORDS = new Set([
  "el", "la", "los", "las", "un", "una", "unos", "unas", "de", "del", "al", "y", "o", "u",
  "en", "con", "por", "para", "que", "se", "su", "sus", "a", "ante", "tras", "sobre", "entre",
  "sin", "no", "si", "ya", "mas", "muy", "como", "pero", "tambien", "este", "esta", "estos",
  "estas", "ese", "esa", "ha", "han", "hay", "fue", "son", "ser", "es", "lo", "le", "les",
  "desde", "hasta", "contra", "cuando", "donde", "quien", "porque",
  "the", "and", "for", "with", "from",
]);

// Tokens/palabras demasiado genéricas para ser evidencia suficiente por sí solas.
const GENERIC_TAG_TOKENS = new Set([
  "espana", "europa", "politica", "gobierno", "estado", "seguridad", "justicia", "policia",
  "investigacion", "datos", "parlamento", "congreso", "senado", "directo", "premios",
  "navidad", "mundo", "nacional", "internacional", "ultima", "hora", "breaking", "news",
  "horizonte", "economia", "sociedad", "empresa", "empresas", "sucesos", "video", "videos",
  "actualidad", "hoy", "nuevo", "nueva", "anos", "ano", "parte", "caso", "paises", "pais",
  "gente", "personas", "millones", "declara", "declaraciones", "entrevista",
]);

// Tags completos normalizados que no deben considerarse evidencia por sí mismos.
const GENERIC_TAG_NORMS = new Set([
  "espana", "europa", "politica", "gobierno", "seguridad", "justicia", "policia",
  "investigacion", "datos", "parlamento", "congreso", "senado", "en directo", "directo",
  "premios", "navidad", "breaking news", "horizonte", "economia", "sociedad", "mundo",
  "nacional", "internacional", "ultima hora", "congreso de los diputados", "estados unidos",
  "partido popular", // genérico como etiqueta de canal político; útil solo como apoyo, no como ancla
]);

// Entidades cortas válidas (siglas/nombres propios) que sí pueden ser ancla aunque sean cortas.
const ALLOWED_SHORT_ENTITIES = new Set([
  "pp", "psoe", "vox", "onu", "otan", "ue", "bce", "fmi", "erc", "pnv", "bildu", "sumar",
  "ciu", "junts", "upn", "pr", "cc", "bnb", "upa", "tve", "rtve",
]);

export function tokenize(input) {
  return normalizeText(input)
    .split(" ")
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

export function uniqueTokens(input) {
  return [...new Set(tokenize(input))];
}

export function isAllowedShortEntity(norm) {
  return ALLOWED_SHORT_ENTITIES.has(String(norm || "").trim());
}

export function getSpecificTokens(tag) {
  const tokens = (tag?.tokens?.length ? tag.tokens : uniqueTokens(tag?.norm || tag?.raw || ""))
    .filter((t) => t.length >= 3);
  return tokens.filter((t) => !GENERIC_TAG_TOKENS.has(t));
}

export function isGenericTag(tagOrNorm) {
  const tag = typeof tagOrNorm === "string" ? { raw: tagOrNorm, norm: normalizeText(tagOrNorm), tokens: uniqueTokens(tagOrNorm) } : (tagOrNorm || {});
  const norm = String(tag?.norm || normalizeText(tag?.raw || "")).trim();
  if (!norm) return true;
  if (GENERIC_TAG_NORMS.has(norm)) return true;
  const specific = getSpecificTokens(tag);
  if (specific.length === 0) return true;
  // Un único token específico muy corto/genérico-like no es suficiente.
  if (specific.length === 1 && specific[0].length < 5 && !isAllowedShortEntity(specific[0])) return true;
  return false;
}

export function isAnchorTag(tagOrNorm) {
  const tag = typeof tagOrNorm === "string" ? { raw: tagOrNorm, norm: normalizeText(tagOrNorm), tokens: uniqueTokens(tagOrNorm) } : (tagOrNorm || {});
  const norm = String(tag?.norm || normalizeText(tag?.raw || "")).trim();
  if (!norm) return false;
  if (isAllowedShortEntity(norm)) return true;
  if (isGenericTag(tag)) return false;
  const specific = getSpecificTokens(tag);
  if (specific.length >= 2) return true;
  if (specific.length === 1) return specific[0].length >= 5 || isAllowedShortEntity(specific[0]);
  // Sin tokens "específicos" por lista pero norm no genérico y suficientemente largo (nombre propio compuesto raro)
  return norm.length >= 8;
}

function countTokenHits(textTokens, tagTokens) {
  const tokenSet = textTokens instanceof Set ? textTokens : new Set(textTokens || []);
  let hits = 0;
  for (const t of tagTokens || []) if (tokenSet.has(t)) hits++;
  return hits;
}

function phraseInText(normText, phraseNorm) {
  if (!normText || !phraseNorm) return false;
  return ` ${normText} `.includes(` ${phraseNorm} `);
}

export function matchTagInText(text, tag) {
  const norm = normalizeText(text);
  if (!norm) return { matched: false, type: "none", score: 0, generic: isGenericTag(tag) };
  const tagObj = typeof tag === "string" ? { raw: tag, norm: normalizeText(tag), tokens: uniqueTokens(tag) } : tag;
  const tagNorm = String(tagObj?.norm || "").trim();
  if (!tagNorm) return { matched: false, type: "none", score: 0, generic: true };

  const textTokens = uniqueTokens(norm);
  const tagTokens = (tagObj.tokens || uniqueTokens(tagNorm)).filter((t) => t.length >= 2);
  const significant = tagTokens.filter((t) => t.length >= 3);
  const specific = getSpecificTokens({ ...tagObj, tokens: tagTokens });
  const generic = isGenericTag({ ...tagObj, tokens: tagTokens });

  // 1) Frase exacta por límites de palabra (señal más fuerte).
  if (tagNorm.length >= 3 && phraseInText(norm, tagNorm)) {
    const type = generic ? "phrase_generic" : "phrase";
    return { matched: true, type, score: generic ? 1 : 3, generic, specificTokenHits: specific.length };
  }

  // 2) Todos los tokens significativos presentes (orden independiente), solo si hay >=2.
  if (significant.length >= 2) {
    const hits = countTokenHits(textTokens, significant);
    if (hits === significant.length) {
      // Si todos los tokens significativos son genéricos, no vale como evidencia.
      if (specific.length === 0) return { matched: false, type: "all_tokens_generic", score: 0, generic: true };
      return { matched: true, type: generic ? "all_tokens_weak" : "all_tokens", score: generic ? 1 : 2, generic, specificTokenHits: countTokenHits(textTokens, specific) };
    }
    return { matched: false, type: "partial", score: 0, generic, tokenHits: hits, tokenTotal: significant.length };
  }

  // 3) Tag de un solo token significativo: solo token exacto.
  if (significant.length === 1) {
    const tok = significant[0];
    const tokenSet = new Set(textTokens);
    if (tokenSet.has(tok)) {
      if (GENERIC_TAG_TOKENS.has(tok) && !isAllowedShortEntity(tok)) {
        return { matched: true, type: "single_generic", score: 0.5, generic: true, specificTokenHits: 0 };
      }
      if (tok.length < 4 && !isAllowedShortEntity(tok)) {
        return { matched: false, type: "short_token", score: 0, generic: true };
      }
      return { matched: true, type: isAllowedShortEntity(tok) || !GENERIC_TAG_TOKENS.has(tok) ? "single_exact" : "single_generic", score: (isAllowedShortEntity(tok) || tok.length >= 5) ? 2 : 1, generic: GENERIC_TAG_TOKENS.has(tok), specificTokenHits: GENERIC_TAG_TOKENS.has(tok) ? 0 : 1 };
    }
  }

  return { matched: false, type: "none", score: 0, generic };
}

export function matchTagsInText(text, tagNorms, opts = {}) {
  const minScore = Number.isFinite(opts.minScore) ? opts.minScore : 1;
  const requireAnchor = opts.requireAnchor === true;
  const allowGeneric = opts.allowGeneric === true;
  const matches = [];
  for (const tag of tagNorms || []) {
    if (!tag?.norm) continue;
    const m = matchTagInText(text, tag);
    if (!m.matched) continue;
    if (!allowGeneric && m.generic && m.score < 2) continue;
    if (m.score < minScore) continue;
    const anchor = isAnchorTag(tag);
    if (requireAnchor && !anchor) continue;
    matches.push({ raw: tag.raw, norm: tag.norm, ...m, anchor });
  }
  return matches;
}

export function matchedTagNames(matches) {
  return [...new Set((matches || []).map((m) => m.raw).filter(Boolean))];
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
  const articleDates = Array.isArray(item.articulos_referenciados)
    ? item.articulos_referenciados
      .map((article) => Date.parse(String(article?.date || "")))
      .filter((timestamp) => Number.isFinite(timestamp))
    : [];
  const analyzedAt = String(item.fecha_analisis || "").trim() || null;
  const analyzedTimestamp = Date.parse(analyzedAt);
  const newsletterTimestamp = Date.parse(String(newsletter.fecha_newsletter || "").replace(
    /^(\d{4}-\d{2}-\d{2})-(\d{2})-(\d{2})$/,
    "$1T$2:$3:00",
  ));
  const recencyTimestamp = Number.isFinite(analyzedTimestamp)
    ? analyzedTimestamp
    : (articleDates.length ? Math.max(...articleDates) : (Number.isFinite(newsletterTimestamp) ? newsletterTimestamp : 0));
  return {
    id: String(item.id || ""),
    tema,
    tags,
    contexto,
    desarrollo,
    url,
    newsletter,
    analyzedAt,
    recencyTimestamp,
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

// Compatibilidad: nombre anterior.
export const matchTagsInTitle = (text, tagNorms) => matchedTagNames(matchTagsInText(text, tagNorms, { allowGeneric: false, minScore: 2 }));
