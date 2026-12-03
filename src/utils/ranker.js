// Multi-signal fuzzy relevance ranker that prioritizes exact primary titles, full token coverage, and direct files.

const { normalizeText } = require('./query-parser');

const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'for', 'and', 'or', 'is', 'by', 'with', 'from'
]);

const CATEGORY_SOURCE_WEIGHTS = {
  video: { archive: 65, nasa: 55, commons: 45, zenodo: 35 },
  audio: { librivox: 65, archive: 60, openverse: 50, commons: 40, nasa: 35 },
  ebook: { gutenberg: 70, openlibrary: 65, archive: 60, zenodo: 35, librivox: 30 },
  papers: { arxiv: 75, openalex: 72, europepmc: 65, zenodo: 55, archive: 35 },
  software: { github: 75, fdroid: 72, gitlab: 62, archive: 48, zenodo: 35 },
  picture: { openverse: 70, commons: 68, nasa: 62, archive: 45, zenodo: 30 },
  all: {
    gutenberg: 58,
    openlibrary: 56,
    archive: 55,
    arxiv: 55,
    openalex: 54,
    github: 54,
    fdroid: 50,
    openverse: 48,
    commons: 46,
    nasa: 44,
    zenodo: 44,
    europepmc: 44,
    librivox: 44,
    gitlab: 40
  }
};

function levenshtein(a, b, maxDist = 2) {
  if (a === b) return 0;
  const alen = a.length;
  const blen = b.length;
  if (Math.abs(alen - blen) > maxDist) return maxDist + 1;

  let prev = new Array(blen + 1);
  let curr = new Array(blen + 1);
  for (let j = 0; j <= blen; j++) prev[j] = j;

  for (let i = 1; i <= alen; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= blen; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[blen];
}

function tokenMatchesWord(token, word) {
  if (token === word) return 1.0;
  if (token.length >= 4 && word.startsWith(token)) return 0.86;
  if (word.length >= 4 && token.startsWith(word)) return 0.72;
  const maxDist = token.length >= 7 ? 2 : token.length >= 4 ? 1 : 0;
  if (maxDist > 0) {
    const dist = levenshtein(token, word, maxDist);
    if (dist <= maxDist) return dist === 1 ? 0.8 : 0.6;
  }
  return 0;
}

function significantTokens(text) {
  const all = normalizeText(text).split(' ').filter(Boolean);
  const sig = all.filter(t => !STOPWORDS.has(t));
  return sig.length > 0 ? sig : all;
}

function extractPrimaryTitle(rawTitle) {
  const str = String(rawTitle || '').trim();
  const base = str.split(/\s*[:(|[]\s*|\s+-\s+/)[0];
  return base && base.length >= 2 ? base : str;
}

function scoreSearchResult(item, parsed, catId) {
  const normQ = normalizeText(parsed.titleQuery || parsed.cleanQuery);
  const compactQ = normQ.replace(/\s+/g, '');
  const qTokens = significantTokens(normQ);

  const normTitle = normalizeText(item.title);
  const compactTitle = normTitle.replace(/\s+/g, '');
  const normPrimary = normalizeText(extractPrimaryTitle(item.title));
  const compactPrimary = normPrimary.replace(/\s+/g, '');

  const titleWords = normTitle.split(' ').filter(Boolean);
  const normCreator = normalizeText(item.creator);
  const creatorWords = normCreator.split(' ').filter(Boolean);

  if (!qTokens.length) return { score: 0, tier: 0 };

  let score = 0;
  let tier = 0;

  if (normTitle === normQ || (compactQ.length >= 3 && compactTitle === compactQ)) {
    score += 1500;
    tier = 4;
  } else if (normPrimary === normQ || (compactQ.length >= 3 && compactPrimary === compactQ)) {
    score += 1350;
    tier = 4;
  } else if (
    normTitle.startsWith(`${normQ} `) ||
    (compactQ.length >= 4 && compactTitle.startsWith(compactQ))
  ) {
    score += 1050;
    tier = 4;
  } else if (
    ` ${normTitle} `.includes(` ${normQ} `) ||
    (compactQ.length >= 4 && compactTitle.includes(compactQ))
  ) {
    score += 860;
    tier = 3;
  } else {
    let searchFrom = 0;
    let inOrder = true;
    let totalGap = 0;
    let firstPos = -1;

    for (const tok of qTokens) {
      let bestIdx = -1;
      for (let i = searchFrom; i < titleWords.length; i++) {
        if (tokenMatchesWord(tok, titleWords[i]) >= 0.78) {
          bestIdx = i;
          break;
        }
      }
      if (bestIdx === -1) {
        inOrder = false;
        break;
      }
      if (firstPos === -1) firstPos = bestIdx;
      else totalGap += bestIdx - searchFrom;
      searchFrom = bestIdx + 1;
    }

    if (inOrder) {
      if (totalGap === 0) {
        score += 760;
        tier = 3;
      } else if (totalGap <= 2) {
        score += 500;
        tier = 2;
      } else {
        score += 290;
        tier = 2;
      }
      if (firstPos === 0) score += 70;
    } else {
      let titleCoverage = 0;
      let combinedCoverage = 0;

      for (const tok of qTokens) {
        let bestTitle = 0;
        for (const w of titleWords) {
          const m = tokenMatchesWord(tok, w);
          if (m > bestTitle) bestTitle = m;
        }
        let bestCombined = bestTitle;
        for (const w of creatorWords) {
          const m = tokenMatchesWord(tok, w) * 0.9;
          if (m > bestCombined) bestCombined = m;
        }
        titleCoverage += bestTitle;
        combinedCoverage += bestCombined;
      }

      const titleRatio = titleCoverage / qTokens.length;
      const combinedRatio = combinedCoverage / qTokens.length;

      if (combinedRatio >= 0.92) {
        score += 520 + titleRatio * 140;
        tier = 3;
      } else if (combinedRatio >= 0.72) {
        score += 280 + combinedRatio * 110;
        tier = 2;
      } else if (combinedRatio >= 0.45) {
        score += 90 + combinedRatio * 75;
        tier = 1;
      } else {
        score += combinedRatio * 30 - 60;
        tier = 0;
      }
    }
  }

  // Exact phrase constraint requested with double quotes.
  if (parsed.exactPhrase) {
    const normPhrase = normalizeText(parsed.exactPhrase);
    if (normPhrase && !` ${normTitle} `.includes(` ${normPhrase} `)) {
      score -= 450;
      tier = Math.min(tier, 1);
    }
  }

  // Creator or author boost.
  if (parsed.creatorHint && normCreator) {
    const creatorTokens = significantTokens(parsed.creatorHint);
    const hits = creatorTokens.filter(t => creatorWords.some(w => tokenMatchesWord(t, w) >= 0.78)).length;
    if (creatorTokens.length > 0) {
      const ratio = hits / creatorTokens.length;
      score += ratio >= 0.8 ? 300 : ratio * 160;
      if (ratio >= 0.8 && tier < 3) tier = 3;
    }
  } else if (parsed.creatorHint && !normCreator) {
    score -= 60;
  }

  // Release or publication year alignment.
  if (parsed.yearHint && item.year) {
    const itemYear = parseInt(String(item.year).slice(0, 4), 10);
    if (itemYear === parsed.yearHint) score += 170;
    else if (Math.abs(itemYear - parsed.yearHint) === 1) score += 45;
  }

  // Requested format alignment.
  if (parsed.requestedFormat) {
    const fmt = parsed.requestedFormat;
    const linksText = (item.directLinks || []).map(l => `${l.label} ${l.url}`).join(' ').toLowerCase();
    const filesText = (item.preloadedFiles || []).map(f => f.ext).join(' ').toLowerCase();
    if (linksText.includes(fmt) || filesText.includes(fmt) || item.title.toLowerCase().includes(fmt)) {
      score += 130;
    }
  }

  // Concise titles should rank above bloated compilations.
  const extraWords = Math.max(0, titleWords.length - qTokens.length);
  score -= Math.min(60, extraWords * 3.5);

  const lowerTitle = (item.title || '').toLowerCase();
  if (/\b(watch and download|free download full|blogspot\.com|123movies|fmovies|torrent magnet)\b/.test(lowerTitle)) {
    score -= 240;
  }

  // Demote summaries, study guides, workbooks, and reactions unless explicitly requested.
  if (!parsed.askedForDerivative) {
    if (/\b(summary of|study guide|workbook for|cliffnotes|cliffsnotes|sparknotes|reading guide|companion to|key takeaways|book summary|unofficial guide)\b/.test(lowerTitle)) {
      score -= 260;
    }
    if (catId === 'video' && /\b(trailer|teaser|promo|reaction|review|ending explained)\b/.test(lowerTitle)) {
      score -= 130;
    }
  }

  if (catId === 'video' && /\b(1080p|720p|2160p|4k|bluray|blu-ray|hd|full movie|restored)\b/.test(lowerTitle)) {
    score += 55;
  }

  const srcWeights = CATEGORY_SOURCE_WEIGHTS[catId] || CATEGORY_SOURCE_WEIGHTS.all;
  score += srcWeights[item.source] || 20;

  if (item.directLinks && item.directLinks.length > 0) {
    score += 55;
  } else if (item.preloadedFiles && item.preloadedFiles.length > 0) {
    score += 40;
  } else if (item.iaId || item.drawerType) {
    score += 25;
  }

  const pop = Number(item.popScore) || 0;
  if (pop > 0) {
    score += Math.min(65, Math.log10(pop + 1) * 11);
  }

  return { score, tier };
}

function deduplicateResults(items) {
  const byId = new Set();
  const bySignature = new Map();
  const result = [];

  for (const item of items) {
    const idKey = item.iaId ? `ia:${item.iaId}` : `${item.source}:${item.id}`;
    if (byId.has(idKey)) continue;
    byId.add(idKey);

    const normT = normalizeText(extractPrimaryTitle(item.title)).slice(0, 65);
    const normC = normalizeText(item.creator).slice(0, 28);
    const sigKey = `${normT}|${normC}`;

    if (normT.length >= 6 && bySignature.has(sigKey)) {
      const existingIdx = bySignature.get(sigKey);
      const existing = result[existingIdx];
      const existingRichness = (existing.directLinks?.length ? 2 : 0) + (existing.thumb ? 1 : 0);
      const currentRichness = (item.directLinks?.length ? 2 : 0) + (item.thumb ? 1 : 0);
      if (currentRichness > existingRichness) {
        result[existingIdx] = item;
      }
      continue;
    }

    bySignature.set(sigKey, result.length);
    result.push(item);
  }

  return result;
}

function rankSearchResults(items, parsed, catId, sortKey = 'relevance', skipStrictFilter = false) {
  const scored = items.map(item => {
    const r = scoreSearchResult(item, parsed, catId);
    return { ...item, _score: r.score, _tier: r.tier };
  });

  let filtered = scored;
  if (!skipStrictFilter) {
    const qTokens = significantTokens(parsed.titleQuery || parsed.cleanQuery);
    const strongCount = scored.filter(i => i._tier >= 3).length;
    if (qTokens.length >= 2 && strongCount >= 4) {
      filtered = scored.filter(i => i._tier >= 2);
    } else if (scored.some(i => i._tier >= 1)) {
      filtered = scored.filter(i => i._tier >= 1 || i._score >= 110);
    }
  }

  if (sortKey === 'popular') {
    filtered.sort((a, b) => (b.popScore || 0) - (a.popScore || 0) || b._score - a._score);
  } else if (sortKey === 'newest') {
    filtered.sort((a, b) => (parseInt(b.year, 10) || 0) - (parseInt(a.year, 10) || 0) || b._score - a._score);
  } else {
    filtered.sort((a, b) => b._score - a._score);
  }

  return deduplicateResults(filtered).map(({ _score, _tier, ...clean }) => clean);
}

module.exports = {
  extractPrimaryTitle,
  scoreSearchResult,
  rankSearchResults,
  deduplicateResults
};