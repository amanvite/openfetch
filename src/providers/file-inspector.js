const { BROWSER_UA } = require('../config');
const { formatBytes, decodeHtmlEntities, humanizeUrlSlug } = require('../utils/format');
const { resolveAbsoluteUrl } = require('../utils/url');
const { safeFetch, sanitizeFilename } = require('../utils/security');

const IS_RENDER = Boolean(process.env.RENDER);
const MAX_SAFE_PROXY_BYTES = 25 * 1024 * 1024;
const MAX_HTML_SCAN_BYTES = 512 * 1024;

const KNOWN_HTML_VIDEO_HOST_REGEX =
  /(^|\.)(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|twitter\.com|x\.com|dailymotion\.com|dai\.ly|vimeo\.com|facebook\.com|fb\.watch|twitch\.tv|eporner\.com)$/i;

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/x-icon': 'ico',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/x-rar-compressed': 'rar',
  'application/vnd.rar': 'rar',
  'application/x-7z-compressed': '7z',
  'application/gzip': 'gz',
  'application/x-tar': 'tar',
  'application/x-iso9660-image': 'iso',
  'application/vnd.android.package-archive': 'apk',
  'application/x-msdownload': 'exe',
  'application/x-msdos-program': 'exe',
  'application/x-msi': 'msi',
  'application/x-apple-diskimage': 'dmg',
  'application/x-debian-package': 'deb',
  'application/x-rpm': 'rpm',
  'application/epub+zip': 'epub',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/json': 'json',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'text/markdown': 'md',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/wav': 'wav',
  'audio/flac': 'flac',
  'audio/ogg': 'ogg',
  'audio/aac': 'aac',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
  'video/quicktime': 'mov',
  'video/x-msvideo': 'avi'
};

const RASTER_PREVIEW_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp'
]);

const SOFTWARE_EXTS = new Set([
  'exe', 'msi', 'dmg', 'pkg', 'apk', 'aab', 'deb', 'rpm', 'appimage', 'iso', 'img', 'bat', 'sh', 'dll', 'scr', 'bin'
]);

const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz']);
const DOCUMENT_EXTS = new Set(['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'epub', 'mobi', 'txt', 'csv', 'md', 'rtf', 'odt']);
const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp', 'svg', 'ico', 'tiff']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'opus']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mkv', 'mov', 'avi', 'm4v']);

const PAGE_DOWNLOAD_EXT_REGEX =
  /\.(pdf|zip|rar|7z|tar|gz|tgz|xz|bz2|exe|msi|dmg|pkg|apk|deb|rpm|appimage|iso|epub|docx?|xlsx?|pptx?|csv|mp3|wav|flac|ogg|m4a|mp4|webm|mkv)(\?|$)/i;

function parseDispositionFilename(headerValue) {
  if (!headerValue) return null;
  const utf8Match = headerValue.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
    } catch {}
  }
  const plainMatch = headerValue.match(/filename\s*=\s*"?([^";]+)"?/i);
  if (plainMatch?.[1]) {
    return plainMatch[1].trim();
  }
  return null;
}

function extractFilenameFromUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length === 0) return null;
    const raw = decodeURIComponent(segments[segments.length - 1]);
    return raw && raw.length <= 200 ? raw : null;
  } catch {
    return null;
  }
}

function getExtension(filename, mimeType) {
  const match = String(filename || '').match(/\.([a-z0-9]{1,10})$/i);
  if (match) return match[1].toLowerCase();
  return MIME_TO_EXT[mimeType] || '';
}

/**
 * @param {string} ext
 * @param {string} mimeType
 * @returns {import('../../types/openfetch').FileCategory}
 */
function classifyFile(ext, mimeType) {
  const e = (ext || '').toLowerCase();
  const m = (mimeType || '').toLowerCase();
  if (SOFTWARE_EXTS.has(e) || /msdownload|android\.package|apple-diskimage|debian-package|iso9660/i.test(m)) {
    return 'software';
  }
  if (IMAGE_EXTS.has(e) || m.startsWith('image/')) return 'image';
  if (VIDEO_EXTS.has(e) || m.startsWith('video/')) return 'video';
  if (AUDIO_EXTS.has(e) || m.startsWith('audio/')) return 'audio';
  if (ARCHIVE_EXTS.has(e) || /zip|rar|7z|tar|gzip/i.test(m)) return 'archive';
  if (DOCUMENT_EXTS.has(e) || m === 'application/pdf' || m.startsWith('text/')) return 'document';
  return 'file';
}

function isProxyEligible(category, ext, sizeBytes) {
  if (category === 'software' || SOFTWARE_EXTS.has(ext) || ext === 'svg') return false;
  if (sizeBytes && sizeBytes > MAX_SAFE_PROXY_BYTES) return false;
  return category === 'image' || category === 'document' || category === 'audio' || Boolean(sizeBytes && sizeBytes <= MAX_SAFE_PROXY_BYTES);
}

async function probeFileMetadata(targetUrl, timeoutMs = IS_RENDER ? 5500 : 4000) {
  let headAttempt = null;
  try {
    headAttempt = await safeFetch(targetUrl, {
      method: 'HEAD',
      headers: { 'User-Agent': BROWSER_UA },
      timeoutMs
    });
  } catch {}

  let response = headAttempt?.response || null;
  let finalUrl = headAttempt?.finalUrl || targetUrl;

  const needsRangeFallback =
    !response ||
    !response.ok ||
    !response.headers.get('content-type') ||
    !Number(response.headers.get('content-length') || 0);

  if (needsRangeFallback) {
    try {
      const rangeAttempt = await safeFetch(finalUrl, {
        method: 'GET',
        headers: { 'User-Agent': BROWSER_UA, Range: 'bytes=0-0' },
        timeoutMs
      });
      if (rangeAttempt.response.ok || rangeAttempt.response.status === 206) {
        try { rangeAttempt.response.body?.cancel?.(); } catch {}
        response = rangeAttempt.response;
        finalUrl = rangeAttempt.finalUrl;
      } else {
        try { rangeAttempt.response.body?.cancel?.(); } catch {}
      }
    } catch {}
  }

  if (!response || (!response.ok && response.status !== 206)) return null;

  const rawContentType = (response.headers.get('content-type') || '').toLowerCase();
  const mimeType = rawContentType.split(';')[0].trim();
  const contentDisp = response.headers.get('content-disposition') || '';
  const contentRange = response.headers.get('content-range') || '';
  const rangeTotal = contentRange.match(/\/(\d+)/)?.[1];
  const headerLen = Number(response.headers.get('content-length') || 0);
  const sizeBytes = rangeTotal
    ? Number(rangeTotal)
    : response.status === 200 && headerLen > 0
    ? headerLen
    : null;

  return { finalUrl, mimeType, contentDisp, sizeBytes };
}

/**
 * @param {string} targetUrl
 * @returns {Promise<import('../../types/openfetch').FileInspectResult | null>}
 */
async function inspectDirectFile(targetUrl) {
  try {
    const parsed = new URL(targetUrl);
    if (
      KNOWN_HTML_VIDEO_HOST_REGEX.test(parsed.hostname) &&
      !PAGE_DOWNLOAD_EXT_REGEX.test(parsed.pathname)
    ) {
      return null;
    }
  } catch {
    return null;
  }

  const probed = await probeFileMetadata(targetUrl);
  if (!probed) return null;

  const { finalUrl, mimeType, contentDisp, sizeBytes } = probed;
  const isAttachment = /\battachment\b/i.test(contentDisp);

  if (
    !isAttachment &&
    (
      !mimeType ||
      mimeType === 'text/html' ||
      mimeType === 'application/xhtml+xml' ||
      mimeType.includes('mpegurl') ||
      mimeType === 'application/dash+xml' ||
      /\.m3u8(\?|$)/i.test(finalUrl)
    )
  ) {
    return null;
  }

  const hostLabel = new URL(finalUrl).hostname.replace(/^www\./, '').toUpperCase();
  const rawName = parseDispositionFilename(contentDisp) || extractFilenameFromUrl(finalUrl) || humanizeUrlSlug(finalUrl);
  const ext = getExtension(rawName, mimeType);
  const baseSafe = sanitizeFilename(rawName, 'file');
  const filename = ext && !baseSafe.toLowerCase().endsWith(`.${ext}`) ? `${baseSafe}.${ext}` : baseSafe;
  const category = classifyFile(ext, mimeType);
  const canPreview = RASTER_PREVIEW_MIMES.has(mimeType) || (IMAGE_EXTS.has(ext) && ext !== 'svg' && ext !== 'ico');
  const proxyEligible = isProxyEligible(category, ext, sizeBytes);

  return {
    kind: 'file',
    title: filename,
    extractor: hostLabel,
    normalizedUrl: finalUrl,
    file: {
      filename,
      ext: ext || 'file',
      mimeType: mimeType || 'application/octet-stream',
      category,
      sizeBytes,
      sizeText: formatBytes(sizeBytes),
      directUrl: finalUrl,
      canPreview,
      proxyEligible,
      isSoftware: category === 'software'
    }
  };
}

async function readBoundedText(response, maxBytes = MAX_HTML_SCAN_BYTES) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let received = 0;
  let output = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      output += decoder.decode(value, { stream: true });
      if (received >= maxBytes) {
        await reader.cancel();
        break;
      }
    }
    output += decoder.decode();
  } catch {}

  return output;
}

function pickBestSrcsetUrl(srcset) {
  if (!srcset) return null;
  const parts = srcset
    .split(',')
    .map(item => item.trim().split(/\s+/))
    .filter(p => p[0]);
  if (parts.length === 0) return null;

  parts.sort((a, b) => {
    const score = token => {
      if (!token) return 1;
      const num = parseFloat(token);
      return Number.isFinite(num) ? num : 1;
    };
    return score(b[1]) - score(a[1]);
  });

  return parts[0][0];
}

function isJunkImageCandidate(urlStr) {
  return (
    !urlStr ||
    /^data:|^blob:/i.test(urlStr) ||
    /\.svg(\?|$)|\.ico(\?|$)|favicon|sprite|pixel|spacer|tracking|analytics|doubleclick|1x1|blank\.gif|gravatar|emoji/i.test(
      urlStr
    )
  );
}

/**
 * @param {string} targetUrl
 * @returns {Promise<import('../../types/openfetch').AssetsInspectResult | null>}
 */
async function inspectPageAssets(targetUrl) {
  let fetched;
  try {
    fetched = await safeFetch(targetUrl, {
      method: 'GET',
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9'
      },
      timeoutMs: IS_RENDER ? 7500 : 5500
    });
  } catch {
    return null;
  }

  const { response, finalUrl } = fetched;
  if (!response.ok) {
    try { response.body?.cancel?.(); } catch {}
    return null;
  }

  const ct = (response.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('text/html') && !ct.includes('application/xhtml+xml')) {
    try { response.body?.cancel?.(); } catch {}
    return null;
  }

  const html = await readBoundedText(response, MAX_HTML_SCAN_BYTES);
  if (!html) return null;

  const hostLabel = new URL(finalUrl).hostname.replace(/^www\./, '').toUpperCase();
  const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1];
  const titleTag = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1];
  const pageTitle = decodeHtmlEntities(ogTitle || titleTag || humanizeUrlSlug(finalUrl)).trim();

  /** @type {Map<string, import('../../types/openfetch').PageAssetFile>} */
  const fileMap = new Map();
  const hrefRegex = /<(?:a|link)[^>]+href=["']([^"']+)["'][^>]*>/gi;
  let linkMatch;
  while ((linkMatch = hrefRegex.exec(html)) !== null) {
    const abs = resolveAbsoluteUrl(linkMatch[1].trim(), finalUrl);
    if (!abs || !/^https?:\/\//i.test(abs) || !PAGE_DOWNLOAD_EXT_REGEX.test(abs)) continue;
    if (fileMap.has(abs)) continue;

    const rawName = extractFilenameFromUrl(abs) || 'file';
    const ext = getExtension(rawName, '');
    const category = classifyFile(ext, '');
    fileMap.set(abs, {
      filename: sanitizeFilename(rawName, `file.${ext || 'bin'}`),
      ext: ext || 'file',
      category,
      sizeBytes: null,
      sizeText: null,
      directUrl: abs,
      proxyEligible: isProxyEligible(category, ext, null),
      isSoftware: category === 'software'
    });
  }

  /** @type {Set<string>} */
  const imageSet = new Set();
  const metaImgRegex = /<meta[^>]+(?:property|name)=["'](?:og:image|og:image:secure_url|twitter:image)["'][^>]+content=["']([^"']+)["']/gi;
  let mImg;
  while ((mImg = metaImgRegex.exec(html)) !== null) {
    const abs = resolveAbsoluteUrl(mImg[1].trim(), finalUrl);
    if (abs && /^https?:\/\//i.test(abs) && !isJunkImageCandidate(abs)) {
      imageSet.add(abs);
    }
  }

  const imgTagRegex = /<img[^>]+>/gi;
  let imgTag;
  while ((imgTag = imgTagRegex.exec(html)) !== null) {
    const tag = imgTag[0];
    const widthMatch = tag.match(/\bwidth=["']?(\d+)/i);
    const heightMatch = tag.match(/\bheight=["']?(\d+)/i);
    if (widthMatch && Number(widthMatch[1]) > 0 && Number(widthMatch[1]) < 80) continue;
    if (heightMatch && Number(heightMatch[1]) > 0 && Number(heightMatch[1]) < 80) continue;

    const srcsetMatch = tag.match(/(?:data-srcset|srcset)=["']([^"']+)["']/i);
    const srcMatch = tag.match(/(?:data-original|data-src|src)=["']([^"']+)["']/i);
    const picked = pickBestSrcsetUrl(srcsetMatch?.[1]) || srcMatch?.[1];
    if (!picked) continue;

    const abs = resolveAbsoluteUrl(picked.trim(), finalUrl);
    if (abs && /^https?:\/\//i.test(abs) && !isJunkImageCandidate(abs)) {
      imageSet.add(abs);
    }
    if (imageSet.size >= 16) break;
  }

  const files = Array.from(fileMap.values()).slice(0, 12);

  if (files.length > 0) {
    await Promise.all(
      files.slice(0, 6).map(async item => {
        try {
          const meta = await probeFileMetadata(item.directUrl, IS_RENDER ? 2500 : 1800);
          if (meta?.sizeBytes) {
            item.sizeBytes = meta.sizeBytes;
            item.sizeText = formatBytes(meta.sizeBytes);
            item.proxyEligible = isProxyEligible(item.category, item.ext, meta.sizeBytes);
          }
        } catch {}
      })
    );
  }

  /** @type {import('../../types/openfetch').PageAssetImage[]} */
  const images = Array.from(imageSet)
    .slice(0, 12)
    .map((imgUrl, idx) => {
      const rawName = extractFilenameFromUrl(imgUrl) || `image-${idx + 1}.jpg`;
      const ext = getExtension(rawName, 'image/jpeg') || 'jpg';
      return {
        filename: sanitizeFilename(rawName, `image-${idx + 1}.${ext}`),
        ext,
        directUrl: imgUrl
      };
    });

  if (files.length === 0 && images.length === 0) return null;

  return {
    kind: 'assets',
    title: pageTitle,
    extractor: hostLabel,
    normalizedUrl: finalUrl,
    assets: {
      files,
      images
    }
  };
}

module.exports = {
  MAX_SAFE_PROXY_BYTES,
  SOFTWARE_EXTS,
  RASTER_PREVIEW_MIMES,
  inspectDirectFile,
  inspectPageAssets
};