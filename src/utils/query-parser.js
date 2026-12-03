// Parses natural-language user queries into clean search terms, constraints, and intent hints.

const FORMAT_TOKENS = new Set([
  'pdf', 'epub', 'mobi', 'cbz', 'cbr', 'djvu', 'txt',
  'mp4', 'mkv', 'avi', 'mov', 'webm', 'ogv',
  'mp3', 'flac', 'wav', 'm4a', 'ogg',
  'apk', 'exe', 'dmg', 'iso', 'zip', '7z', 'rar', 'deb', 'msi', 'appimage',
  'png', 'jpg', 'jpeg', 'webp', 'svg', 'gif', 'psd'
]);

const LEADING_FILLER_REGEX = /^(?:please\s+)?(?:download|get|find|search(?:\s+for)?|fetch|give\s+me|watch|listen(?:\s+to)?|read|free)\s+/i;

const INTENT_STRIP_REGEX =
  /\b(full\s+movie|watch\s+online|direct\s+download|free\s+download|download\s+free|research\s+paper|scientific\s+paper|pdf\s+download|mp3\s+download|mp4\s+download|download|ebook|e-book|audiobook|installer|portable|wallpaper|wallpapers)\b/gi;

const FORMAT_TO_CAT = {
  pdf: 'ebook',
  epub: 'ebook',
  mobi: 'ebook',
  cbz: 'ebook',
  cbr: 'ebook',
  djvu: 'ebook',
  mp4: 'video',
  mkv: 'video',
  avi: 'video',
  mov: 'video',
  webm: 'video',
  ogv: 'video',
  mp3: 'audio',
  flac: 'audio',
  wav: 'audio',
  m4a: 'audio',
  ogg: 'audio',
  apk: 'software',
  exe: 'software',
  dmg: 'software',
  iso: 'software',
  deb: 'software',
  msi: 'software',
  appimage: 'software',
  png: 'picture',
  jpg: 'picture',
  jpeg: 'picture',
  webp: 'picture',
  svg: 'picture',
  gif: 'picture',
  psd: 'picture'
};

function stripDiacritics(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function normalizeText(str) {
  return stripDiacritics(str)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function detectCategoryFromSignals(rawQuery, requestedFormat) {
  const q = rawQuery.toLowerCase();

  if (/\b(audiobook|librivox)\b/.test(q)) {
    return { cat: 'audio', isAudiobook: true };
  }
  if (/^\d{4}\.\d{4,5}(?:v\d+)?$/.test(rawQuery.trim()) || /\b10\.\d{4,9}\/[-._;()/:a-z0-9]+\b/i.test(rawQuery)) {
    return { cat: 'papers', isAudiobook: false };
  }
  if (/\b(paper|research paper|journal|thesis|dissertation|arxiv|doi|preprint|clinical trial|whitepaper|et al|ieee|pubmed|pmc)\b/.test(q)) {
    return { cat: 'papers', isAudiobook: false };
  }
  if (/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(rawQuery.trim())) {
    return { cat: 'software', isAudiobook: false };
  }
  if (/\b(apk|f-droid|fdroid|github|gitlab|software|installer|portable|firmware|rom|emulator|driver|plugin|open\s+source|android\s+app|v\d+\.\d+)\b/.test(q)) {
    return { cat: 'software', isAudiobook: false };
  }
  if (/\b(mp3|flac|wav|ogg|m4a|song|album|soundtrack|ost|podcast|discography|remix|audio|music|symphony|concert|mixtape)\b/.test(q)) {
    return { cat: 'audio', isAudiobook: false };
  }
  if (/\b(epub|mobi|cbz|cbr|djvu|book|ebook|e-book|novel|manga|manhwa|comic|textbook|handbook|manual|biography|autobiography)\b/.test(q)) {
    return { cat: 'ebook', isAudiobook: false };
  }
  if (/\b(mkv|mp4|avi|mov|1080p|720p|4k|2160p|bluray|blu-ray|webrip|web-dl|movie|film|season|episode|s\d{1,2}e\d{1,2}|series|anime|documentary|lecture|footage)\b/.test(q)) {
    return { cat: 'video', isAudiobook: false };
  }
  if (/\b(png|jpg|jpeg|webp|svg|psd|gif|wallpaper|wallpapers|icon|icons|vector|sprite|texture|mockup|photo|photograph|transparent|stock\s+image|illustration)\b/.test(q)) {
    return { cat: 'picture', isAudiobook: false };
  }
  if (requestedFormat && FORMAT_TO_CAT[requestedFormat]) {
    if (requestedFormat === 'pdf' && /\b(study|analysis|algorithm|model|neural|quantum|theorem|survey|review|attention)\b/.test(q)) {
      return { cat: 'papers', isAudiobook: false };
    }
    return { cat: FORMAT_TO_CAT[requestedFormat], isAudiobook: false };
  }

  return { cat: null, isAudiobook: false };
}

function parseSearchQuery(rawInput) {
  const original = String(rawInput || '').trim().replace(/\s+/g, ' ');
  if (!original) {
    return {
      original: '',
      cleanQuery: '',
      titleQuery: '',
      exactPhrase: '',
      creatorHint: '',
      yearHint: null,
      requestedFormat: null,
      detectedCat: null,
      isAudiobook: false,
      askedForDerivative: false
    };
  }

  let exactPhrase = '';
  const quotedMatch = original.match(/"([^"]{2,100})"/);
  if (quotedMatch) {
    exactPhrase = quotedMatch[1].trim();
  }

  const unquoted = original.replace(/"/g, '').replace(LEADING_FILLER_REGEX, '').trim() || original.replace(/"/g, '');
  let working = unquoted;

  let requestedFormat = null;
  const formatMatch = working.match(/(?:\.|\b)(pdf|epub|mobi|cbz|cbr|djvu|mp4|mkv|avi|mov|webm|ogv|mp3|flac|wav|m4a|ogg|apk|exe|dmg|iso|zip|7z|rar|deb|msi|appimage|png|jpg|jpeg|webp|svg|gif|psd)\b/i);
  if (formatMatch) {
    const candidate = formatMatch[1].toLowerCase();
    if (FORMAT_TOKENS.has(candidate)) {
      requestedFormat = candidate;
    }
  }

  const { cat: detectedCat, isAudiobook } = detectCategoryFromSignals(original, requestedFormat);
  const askedForDerivative = /\b(summary|study\s+guide|workbook|companion|cliffnotes|analysis|review|reaction|trailer|teaser|clip|promo|commentary)\b/i.test(original);

  // Strip intent phrases and requested format before parsing author or year modifiers.
  let cleaned = working.replace(INTENT_STRIP_REGEX, ' ');
  if (requestedFormat) {
    cleaned = cleaned.replace(new RegExp(`(?:\\.|\\b)${requestedFormat}\\b`, 'gi'), ' ');
  }
  cleaned = cleaned.replace(/\b(in|for|with|as|format|file|free|online|hd|uhd|4k|1080p|720p)\s*$/gi, ' ');
  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  if (cleaned.length >= 2) {
    working = cleaned;
  }

  let yearHint = null;
  const yearMatch = working.match(/\b(18\d{2}|19\d{2}|20[0-2]\d)\b/);
  if (yearMatch) {
    const withoutYear = working.replace(yearMatch[0], ' ').replace(/\s+/g, ' ').trim();
    if (withoutYear.length >= 3) {
      yearHint = Number(yearMatch[1]);
      working = withoutYear;
    }
  }

  let creatorHint = '';
  const authorPrefixMatch = working.match(/\bauthor:([a-z0-9 .,'&-]{2,50})$/i);
  const byMatch = working.match(/^(.+?)\s+\bby\s+([a-z0-9 .,'&-]{2,50})$/i);
  if (authorPrefixMatch) {
    creatorHint = authorPrefixMatch[1].trim();
    working = working.replace(authorPrefixMatch[0], ' ').replace(/\s+/g, ' ').trim();
  } else if (byMatch && byMatch[1].trim().length >= 2) {
    working = byMatch[1].trim();
    creatorHint = byMatch[2].trim();
  }

  const titleQuery = exactPhrase || (working.length >= 2 ? working : unquoted);
  const cleanQuery = creatorHint ? `${titleQuery} ${creatorHint}` : titleQuery;

  return {
    original,
    cleanQuery,
    titleQuery,
    exactPhrase,
    creatorHint,
    yearHint,
    requestedFormat,
    detectedCat,
    isAudiobook,
    askedForDerivative
  };
}

module.exports = {
  stripDiacritics,
  normalizeText,
  parseSearchQuery
};