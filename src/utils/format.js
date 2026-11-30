const { MIN_VALID_VIDEO_BYTES, STANDARD_HEIGHTS } = require('../config');

const NAMED_ENTITIES = {
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  excl: '!',
  nbsp: ' ',
  ndash: '-',
  mdash: '-',
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
  hellip: '...',
  copy: '(c)',
  reg: '(r)'
};

function snapToStandardResolution(rawHeight) {
  const n = Number(rawHeight);
  if (!n || Number.isNaN(n) || n < 120) return null;
  if (STANDARD_HEIGHTS.includes(n)) return n;
  return STANDARD_HEIGHTS.reduce((prev, curr) =>
    Math.abs(curr - n) < Math.abs(prev - n) ? curr : prev
  );
}

function formatBytes(bytes) {
  const b = Number(bytes);
  if (!b || Number.isNaN(b) || b < MIN_VALID_VIDEO_BYTES) return null;
  const mb = b / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

function formatDuration(sec) {
  if (!sec || Number.isNaN(sec) || sec <= 0) return null;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function decodeHtmlEntities(str) {
  if (!str) return '';
  return String(str)
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&([a-zA-Z0-9]+);/g, (full, name) => {
      const lower = name.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, lower) ? NAMED_ENTITIES[lower] : '';
    })
    .trim();
}

function humanizeUrlSlug(targetUrl) {
  try {
    const parsed = new URL(targetUrl);
    const segments = parsed.pathname
      .split('/')
      .map(s => s.trim())
      .filter(s => s && !/^(video|videos|watch|look|out|go|v|embed|en|de|fr|es|\d+)$/i.test(s));

    const bestSegment = segments.sort((a, b) => b.length - a.length)[0];
    if (bestSegment && bestSegment.length > 2) {
      return decodeURIComponent(bestSegment)
        .replace(/\.(html|php|htm|mp4)$/i, '')
        .replace(/[-_]+/g, ' ')
        .replace(/\b\w/g, c => c.toUpperCase())
        .trim();
    }
    return `Video on ${parsed.hostname.replace(/^www\./, '')}`;
  } catch {
    return 'Video Stream';
  }
}

function sanitizeFilename(rawTitle, suffix = '', ext = 'mp4') {
  const cleaned = decodeHtmlEntities(rawTitle || 'Video')
    .replace(/[\u0000-\u001f"<>|:*?\\/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 85);

  const base = cleaned || 'Video_Stream';
  const tag = suffix ? `_${suffix}` : '';
  return `${base}${tag}.${ext}`;
}

module.exports = {
  snapToStandardResolution,
  formatBytes,
  formatDuration,
  decodeHtmlEntities,
  humanizeUrlSlug,
  sanitizeFilename
};