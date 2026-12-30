import { tagKey } from "./youtube-tags.mjs";

export function toHashtag(tag) {
  const clean = String(tag || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]/g, "");
  return clean ? `#${clean}` : "";
}

export function buildHashtags(tags, { max = 30 } = {}) {
  const out = [];
  const seen = new Set();
  for (const raw of (Array.isArray(tags) ? tags : [])) {
    const h = toHashtag(raw);
    if (!h) continue;
    const k = h.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(h);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Hashtags para la descripción: pocos y relevantes (marca + top tags).
 * Los tags de metadata de YouTube pueden ir aparte y ser más numerosos.
 */
export function selectHashtagsForDescription(tags, { max = 6, brand = "El Panoramax" } = {}) {
  const list = Array.isArray(tags) ? tags : [];
  const brandKey = tagKey(brand) || String(brand).toLowerCase();
  const brandItems = [];
  const rest = [];
  for (const t of list) {
    const k = tagKey(t) || String(t || "").toLowerCase();
    if (!k) continue;
    if (k === brandKey) brandItems.push(t);
    else rest.push(t);
  }
  const ordered = [...(brandItems.length ? brandItems : [brand]), ...rest];
  return buildHashtags(ordered, { max });
}

export function replaceTrailingHashtagBlock(description, hashtags) {
  const base = String(description || "")
    .replace(/(?:\n|^)\s*(?:#[\p{L}\p{N}_]+(?:\s+#[\p{L}\p{N}_]+)*)\s*$/u, "")
    .trim();
  const list = Array.isArray(hashtags) ? hashtags.filter(Boolean) : [];
  if (!list.length) return base;
  return `${base}\n\n${list.join(" ")}`.trim();
}
