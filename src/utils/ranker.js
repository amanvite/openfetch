const { normalizeText } = require('./query-parser');

const STOPWORDS = new Set([
  'the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'for', 'and', 'or', 'is', 'by', 'with', 'from'
]);

const CATEGORY_SOURCE_WEIGHTS = {
  video: { youtube: 75, dailymotion: 55, peertube: 50, archive: 45, nasa: 40, commons: 30, zenodo: 25 },
  audio: { youtube: 70, soundcloud: 65, librivox: 60, archive: 50, openverse: 45, commons: 30 },
  ebook: { gutenberg: 65, openlibrary: 60, archive: 55, zenodo: 35, librivox: 30 },
  papers: { arxiv: 75, openalex: 70, europepmc: 65, zenodo: 50, archive: 35 },
  software: { github: 75, fdroid: 70, gitlab: 60, archive: 45, zenodo: 35 },
  picture: { openverse: 70, commons: 65, nasa: 60, archive: 45, zenodo: 30 },
  all: { youtube: 55, github: 50, openalex: 50, arxiv: 50, gutenberg: 50, openlibrary: 48, archive: 45, openverse: 42, soundcloud: 42, peertube: 38, zenodo: 38, fdroid: 45, commons: 35, nasa: 35, dailymotion: 35, europepmc: 40, gitlab: 35, librivox: 38 }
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
  if (token.length >= 4 && word.startsWith(token)) return 0.85;
  if (word.length >= 4 && token.startsWith(word)) return 0.7;
  const maxDist = token.length >= 7 ? 2 : token.length >= 4 ? 1 : 0;
  if (maxDist > 0) {
    const dist = levenshtein(token, word, maxDist);
    if (dist <= maxDist) return dist === 1 ? 0.78 : 0.58;
  }
  return 0;
}

function significantTokens(text) {
  const all = normalizeText(text).split(' ').filter(Boolean);
  const sig = all.filter(t => !STOPWORDS.has(t));
  return sig.length > 0 ? sig : all;
}

function scoreSearchResult(item, parsed, catId) {
  const normQ = normalizeText(parsed.titleQuery || parsed.cleanQuery);
  const compactQ = normQ.replace(/\s+/g, '');
  const qTokens = significantTokens(normQ);

  const normTitle = normalizeText(item.title);
  const compactTitle = normTitle.replace(/\s+/g, '');
  const titleWords = normTitle.split(' ').filter(Boolean);
  const normCreator = normalizeText(item.creator);
  const creatorWords = normCreator.split(' ').filter(Boolean);
  const combinedWords = [...titleWords, ...creatorWords];

  if (!qTokens.length) return { score: 0, tier: 0 };

  let score = 0;
  let tier = 0;

  if (normTitle === normQ || (compactQ.length >= 3 && compactTitle === compactQ)) {
    score += 1200;
    tier = 4;
  } else if (
    normTitle.startsWith(`${normQ} `) ||
    (compactQ.length >= 4 && compactTitle.startsWith(compactQ))
  ) {
    score += 920;
    tier = 4;
  } else if (
    ` ${normTitle} `.includes(` ${normQ} `) ||
    (compactQ.length >= 4 && compactTitle.includes(compactQ))
  ) {
    score += 740;
    tier = 3;
  } else {
    let searchFrom = 0;
    let inOrder = true;
    let totalGap = 0;
    let firstPos = -1;

    for (const tok of qTokens) {
      let bestIdx = -1;
      for (let i = searchFrom; i < titleWords.length; i++) {
        if (tokenMatchesWord(tok, titleWords[i]) >= 0.75) {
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
        score += 650;
        tier = 3;
      } else if (totalGap <= 2) {
        score += 420;
        tier = 2;
      } else {
        score += 240;
        tier = 2;
      }
      if (firstPos === 0) score += 60;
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
        score += 480 + titleRatio * 120;
        tier = 3;
      } else if (combinedRatio >= 0.7) {
        score += 260 + combinedRatio * 100;
        tier = 2;
      } else if (combinedRatio >= 0.45) {
        score += 90 + combinedRatio * 80;
        tier = 1;
      } else {
        score += combinedRatio * 40;
        tier = 0;
      }
    }
  }

  if (parsed.creatorHint && normCreator) {
    const creatorTokens = significantTokens(parsed.creatorHint);
    const hits = creatorTokens.filter(t => creatorWords.some(w => tokenMatchesWord(t, w) >= 0.75)).length;
    if (creatorTokens.length > 0) {
      const ratio = hits / creatorTokens.length;
      score += ratio >= 0.8 ? 260 : ratio * 150;
      if (ratio >= 0.8 && tier < 3) tier = 3;
    }
  }

  if (parsed.yearHint && item.year) {
    const itemYear = parseInt(String(item.year).slice(0, 4), 10);
    if (itemYear === parsed.yearHint) score += 160;
    else if (Math.abs(itemYear - parsed.yearHint) === 1) score += 45;
  }

  if (parsed.requestedFormat) {
    const fmt = parsed.requestedFormat;
    const linksText = (item.directLinks || []).map(l => `${l.label} ${l.url}`).join(' ').toLowerCase();
    const filesText = (item.preloadedFiles || []).map(f => f.ext).join(' ').toLowerCase();
    if (linksText.includes(fmt) || filesText.includes(fmt) || item.title.toLowerCase().includes(fmt)) {
      score += 110;
    }
  }

  const extraWords = Math.max(0, titleWords.length - qTokens.length);
  score -= Math.min(48, extraWords * 3);

  const lowerTitle = (item.title || '').toLowerCase();
  if (/\b(watch and download|free download full|blogspot\.com|123movies|fmovies|torrent magnet)\b/.test(lowerTitle)) {
    score -= 180;
  }

  if (catId === 'video') {
    if (/\b(1080p|720p|2160p|4k|bluray|blu-ray|hd|official|full movie)\b/.test(lowerTitle)) {
      score += 45;
    }
    if (!parsed.askedForClip && /\b(reaction|review|explained|ending explained|shorts)\b/.test(lowerTitle)) {
      score -= 85;
    }
  }

  const srcWeights = CATEGORY_SOURCE_WEIGHTS[catId] || CATEGORY_SOURCE_WEIGHTS.all;
  score += srcWeights[item.source] || 20;

  if (item.downloadMode === 'inspect' || (item.directLinks && item.directLinks.length > 0)) {
    score += 45;
  }

  const pop = Number(item.popScore) || 0;
  if (pop > 0) {
    score += Math.min(80, Math.log10(pop + 1) * 14);
  }

  return { score, tier };
}

function deduplicateResults(items) {
  const byId = new Set();
  const byTitleSource = new Map();
  const result = [];

  for (const item of items) {
    const idKey = item.iaId ? `ia:${item.iaId}` : `${item.source}:${item.id}`;
    if (byId.has(idKey)) continue;
    byId.add(idKey);

    const normT = normalizeText(item.title).slice(0, 70);
    const normC = normalizeText(item.creator).slice(0, 30);
    const sigKey = `${normT}|${normC}`;

    if (normT.length >= 6 && byTitleSource.has(sigKey)) {
      const existingIdx = byTitleSource.get(sigKey);
      const existing = result[existingIdx];
      const existingDirect = Boolean(existing.directLinks?.length || existing.downloadMode === 'inspect');
      const currentDirect = Boolean(item.directLinks?.length || item.downloadMode === 'inspect');
      if (currentDirect && !existingDirect) {
        result[existingIdx] = item;
      }
      continue;
    }

    byTitleSource.set(sigKey, result.length);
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
      filtered = scored.filter(i => i._tier >= 1 || i._score >= 95);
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
  scoreSearchResult,
  rankSearchResults,
  deduplicateResults
};