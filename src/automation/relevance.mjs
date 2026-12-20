import { normalizeText, tokenize, uniqueTokens } from "./news-tags.mjs";

function countOccurrences(haystack, needle) {
  if (!needle) return 0;
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) return count;
    count++;
    pos = idx + needle.length;
  }
}

function includesTokenPhrase(haystackNorm, haystackTokens, tag) {
  if (!tag.norm) return false;
  if (tag.norm.length >= 4 && haystackNorm.includes(tag.norm)) return true;
  // token overlap for multi-word tags
  const tagTokens = tag.tokens.filter((t) => t.length >= 3);
  if (!tagTokens.length) return false;
  const tokenSet = new Set(haystackTokens);
  const hits = tagTokens.filter((t) => tokenSet.has(t)).length;
  return hits >= Math.min(2, tagTokens.length) && hits === tagTokens.length;
}

export function scoreVideoAgainstNews(video, news, opts = {}) {
  const title = String(video.title || "");
  const description = String(video.description || "");
  const transcriptText = String(opts.transcriptText || "");
  const titleNorm = normalizeText(title);
  const descNorm = normalizeText(description);
  const transcriptNorm = normalizeText(transcriptText);
  const titleTokens = uniqueTokens(title);
  const descTokens = uniqueTokens(description);
  const transcriptTokens = uniqueTokens(transcriptText.slice(0, 20000));
  const allTokens = new Set([...titleTokens, ...descTokens, ...transcriptTokens]);

  const matchedTags = [];
  let score = 0;

  for (const tag of news.tagNorms || []) {
    let tagScore = 0;
    const inTitle = includesTokenPhrase(titleNorm, titleTokens, tag);
    const inDesc = includesTokenPhrase(descNorm, descTokens, tag);
    const inTranscript = transcriptNorm ? includesTokenPhrase(transcriptNorm, transcriptTokens, tag) : false;
    if (inTitle) tagScore += 5;
    if (inDesc) tagScore += 3;
    if (inTranscript) tagScore += 2;
    // small bonus for repeated mentions in title/desc
    if (inTitle || inDesc) {
      const occ = countOccurrences(`${titleNorm} ${descNorm}`, tag.norm);
      if (occ > 1) tagScore += Math.min(2, occ - 1);
    }
    if (tagScore > 0) {
      score += tagScore;
      matchedTags.push({ tag: tag.raw, score: tagScore, inTitle, inDesc, inTranscript });
    }
  }

  // Tema overlap
  const temaTokens = (news.temaTokens || []).filter((t) => t.length >= 4);
  const temaHits = temaTokens.filter((t) => allTokens.has(t));
  if (temaHits.length) {
    const temaScore = Math.min(6, temaHits.length * 1.5);
    score += temaScore;
  }

  // Specificity bonus: named entities/tags (longer phrases) matched
  const strongMatches = matchedTags.filter((m) => m.inTitle || (m.inDesc && m.score >= 3));
  if (strongMatches.length >= 2) score += 2;

  // Penalize very generic single-tag matches
  const genericTags = new Set(["espana", "politica", "politica.", "breaking news", "horizonte"]);
  const nonGenericMatches = matchedTags.filter((m) => !genericTags.has(normalizeText(m.tag)));
  if (matchedTags.length > 0 && nonGenericMatches.length === 0) {
    score = Math.min(score, 3);
  }

  return {
    newsId: news.id,
    tema: news.tema,
    score: Number(score.toFixed(2)),
    matchedTags,
    temaHits,
    nonGenericMatchCount: nonGenericMatches.length,
    strongMatchCount: strongMatches.length,
  };
}

export function rankNewsForVideo(video, newsIndex, opts = {}) {
  const minScore = Number.isFinite(opts.minScore) ? opts.minScore : 3;
  const ranked = newsIndex
    .map((news) => ({ news, ...scoreVideoAgainstNews(video, news, opts) }))
    .filter((r) => r.score >= minScore)
    .sort((a, b) => b.score - a.score || b.nonGenericMatchCount - a.nonGenericMatchCount || b.strongMatchCount - a.strongMatchCount);

  const best = ranked[0] || null;
  const second = ranked[1] || null;
  const ambiguous = Boolean(best && second && (best.score - second.score < 1.5) && best.nonGenericMatchCount <= second.nonGenericMatchCount);
  return { best, second, ambiguous, ranked: ranked.slice(0, 5) };
}
