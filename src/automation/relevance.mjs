import { normalizeText, uniqueTokens, matchTagInText, isGenericTag, isAnchorTag, getSpecificTokens } from "./news-tags.mjs";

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

function textHasPhrase(normText, normPhrase) {
  if (!normText || !normPhrase) return false;
  return ` ${normText} `.includes(` ${normPhrase} `);
}

function scoreTagMatch(match, where) {
  if (!match?.matched) return 0;
  const generic = Boolean(match.generic);
  const type = String(match.type || "");
  // Peso base por tipo
  let base = 0;
  if (type === "phrase") base = 3;
  else if (type === "all_tokens") base = 2.2;
  else if (type === "single_exact") base = 1.8;
  else if (type === "phrase_generic") base = 0.6;
  else if (type === "all_tokens_weak") base = 0.5;
  else if (type === "single_generic") base = 0.25;
  else base = 0;

  // Multiplicador por ubicación
  const whereMult = where === "title" ? 2 : where === "description" ? 1.2 : 0.7;
  let score = base * whereMult;

  // Los genéricos nunca deben puntuar alto
  if (generic) score = Math.min(score, where === "title" ? 0.8 : 0.4);

  return score;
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
  const allNorm = `${titleNorm} ${descNorm}`.trim();
  const tokenSetTitleDesc = new Set([...titleTokens, ...descTokens]);
  const tokenSetAll = new Set([...titleTokens, ...descTokens, ...transcriptTokens]);

  const matchedTags = [];
  let score = 0;
  let anchorInTitleOrDesc = false;
  let anchorCount = 0;
  let nonGenericEvidenceCount = 0;
  let transcriptOnlyEvidenceCount = 0;

  for (const tag of news.tagNorms || []) {
    const generic = isGenericTag(tag);
    const anchor = isAnchorTag(tag);
    const mTitle = matchTagInText(title, tag);
    const mDesc = matchTagInText(description, tag);
    const mTranscript = transcriptNorm ? matchTagInText(transcriptText, tag) : { matched: false };

    const inTitle = Boolean(mTitle.matched && (mTitle.score >= 1 || mTitle.type === "phrase"));
    const inDesc = Boolean(mDesc.matched && (mDesc.score >= 1 || mDesc.type === "phrase"));
    const inTranscript = Boolean(mTranscript.matched && (mTranscript.score >= 1 || mTranscript.type === "phrase"));

    if (!inTitle && !inDesc && !inTranscript) continue;

    let tagScore = 0;
    if (inTitle) tagScore += scoreTagMatch(mTitle, "title");
    if (inDesc) tagScore += scoreTagMatch(mDesc, "description");
    if (inTranscript) tagScore += scoreTagMatch(mTranscript, "transcript");

    // Bonus por mención repetida en título/desc (solo para match no genérico).
    if (!generic && (inTitle || inDesc)) {
      const occ = countOccurrences(allNorm, tag.norm);
      if (occ > 1) tagScore += Math.min(1.5, (occ - 1) * 0.75);
    }

    // Penalización fuerte a tags genéricos: nunca pueden ser ancla ni evidencia principal.
    if (generic) {
      tagScore = Math.min(tagScore, 0.8);
    }

    if (tagScore <= 0) continue;

    const titleOrDesc = inTitle || inDesc;
    if (!generic && titleOrDesc) {
      nonGenericEvidenceCount += 1;
      if (anchor) {
        anchorCount += 1;
        anchorInTitleOrDesc = true;
      }
    } else if (!generic && inTranscript && !titleOrDesc) {
      transcriptOnlyEvidenceCount += 1;
      // La evidencia solo por transcripción es apoyo débil.
      tagScore = Math.min(tagScore, 1.5);
    }

    score += tagScore;
    matchedTags.push({
      tag: tag.raw,
      score: Number(tagScore.toFixed(2)),
      inTitle,
      inDesc,
      inTranscript,
      generic,
      anchor,
      matchTypes: { title: mTitle.type, description: mDesc.type, transcript: mTranscript.type },
    });
  }

  // Tema: solo tokens no genéricos y preferentemente presentes en título/desc.
  const temaTokens = (news.temaTokens || []).filter((t) => t.length >= 4);
  const temaSpecific = temaTokens.filter((t) => !getSpecificTokens({ tokens: [t] }).length ? false : true);
  const temaHitsTitleDesc = temaSpecific.filter((t) => tokenSetTitleDesc.has(t));
  const temaHitsTranscriptOnly = temaSpecific.filter((t) => !tokenSetTitleDesc.has(t) && tokenSetAll.has(t));
  const temaHits = [...temaHitsTitleDesc, ...temaHitsTranscriptOnly];

  if (temaHitsTitleDesc.length >= 2) {
    score += Math.min(3, temaHitsTitleDesc.length * 1);
  } else if (temaHitsTitleDesc.length === 1 && anchorInTitleOrDesc) {
    score += 0.5; // apoyo menor, nunca evidencia principal
  }
  if (temaHitsTranscriptOnly.length >= 2 && !anchorInTitleOrDesc) {
    // apoyo muy débil
    score += Math.min(1, temaHitsTranscriptOnly.length * 0.25);
  }

  // Bonus por evidencia independiente fuerte (dos anclas, o ancla + otro específico en título/desc).
  const strongTitleDesc = matchedTags.filter((m) => !m.generic && (m.inTitle || m.inDesc) && m.score >= 2);
  if (anchorCount >= 2) score += 2;
  else if (anchorCount >= 1 && strongTitleDesc.length >= 2) score += 1;

  // Penalización si no hay evidencia no genérica en título/desc.
  const nonGenericMatches = matchedTags.filter((m) => !m.generic);
  if (matchedTags.length > 0 && nonGenericMatches.length === 0) {
    score = Math.min(score, 2.5);
  }
  if (!anchorInTitleOrDesc && nonGenericEvidenceCount <= 1) {
    // Sin ancla, exigir mucha más puntuación; cap suave.
    score = Math.min(score, score); // no-op explícito (se decide en accepted)
  }

  const resultScore = Number(score.toFixed(2));
  const hasStrongEvidence = anchorInTitleOrDesc || strongTitleDesc.length >= 2;
  const transcriptOnly = !anchorInTitleOrDesc && nonGenericEvidenceCount === 0 && transcriptOnlyEvidenceCount > 0;

  return {
    newsId: news.id,
    tema: news.tema,
    score: resultScore,
    matchedTags,
    temaHits,
    nonGenericMatchCount: nonGenericMatches.length,
    strongMatchCount: strongTitleDesc.length,
    anchorCount,
    anchorInTitleOrDesc,
    nonGenericEvidenceCount,
    transcriptOnlyEvidenceCount,
    hasStrongEvidence,
    transcriptOnly,
  };
}

export function rankNewsForVideo(video, newsIndex, opts = {}) {
  const minScore = Number.isFinite(opts.minScore) ? opts.minScore : 5;
  const minStrongScore = Number.isFinite(opts.minStrongScore) ? opts.minStrongScore : minScore + 2;
  const rankedAll = newsIndex
    .map((news) => ({ news, ...scoreVideoAgainstNews(video, news, opts) }))
    .sort((a, b) => b.score - a.score || b.nonGenericMatchCount - a.nonGenericMatchCount || b.anchorCount - a.anchorCount || b.strongMatchCount - a.strongMatchCount || (b.news.recencyTimestamp || 0) - (a.news.recencyTimestamp || 0));

  const accepted = rankedAll.filter((r) => {
    if (r.score < minScore) return false;
    if (r.nonGenericMatchCount <= 0) return false;
    // Regla principal: ancla en título/desc y score suficiente.
    if (r.anchorInTitleOrDesc && r.score >= minScore) return true;
    // Alternativa: 2+ evidencias específicas en título/desc y score más alto.
    if (r.nonGenericEvidenceCount >= 2 && r.strongMatchCount >= 2 && r.score >= minStrongScore) return true;
    return false;
  });

  // Una vez superado el umbral de relevancia, presentar la noticia más reciente.
  // La puntuación sigue siendo el desempate para no sustituir una coincidencia clara
  // por otra apenas relacionada.
  accepted.sort((a, b) => (b.news.recencyTimestamp || 0) - (a.news.recencyTimestamp || 0)
    || b.score - a.score
    || b.nonGenericMatchCount - a.nonGenericMatchCount
    || b.anchorCount - a.anchorCount);
  const best = accepted[0] || null;
  const second = accepted[1] || null;
  const borderlineBest = (!best && rankedAll[0] && rankedAll[0].score >= minScore) ? rankedAll[0] : null;
  const ambiguous = Boolean(best && second && (best.score - second.score < 2) && best.anchorCount <= second.anchorCount);
  const reason = best
    ? (ambiguous ? "coincidencia-ambigua" : "ok")
    : borderlineBest
      ? "evidencia-insuficiente"
      : "sin-coincidencias";

  return {
    best,
    second,
    ambiguous,
    reason,
    minScore,
    minStrongScore,
    borderlineBest,
    ranked: (accepted.length ? accepted : rankedAll).slice(0, 5),
  };
}
