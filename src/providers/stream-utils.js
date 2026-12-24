const { BROWSER_UA } = require('../config');
const { snapToStandardResolution } = require('../utils/format');
const { resolveAbsoluteUrl } = require('../utils/url');

const IS_RENDER = Boolean(process.env.RENDER);

function isPreviewOrJunkUrl(candidateUrl) {
  if (!candidateUrl) return true;
  return (
    /\.m3u8|_preview\.|-preview\.|\/previews\/|\/thumbs\/|\/t\/|trailer|teaser|sprite|banner|logo|_TPL_/i.test(
      candidateUrl
    ) ||
    /\.(jpg|jpeg|png|webp|gif|svg|css|js|vtt|srt|xml|html|php|json|ico)(\?|$)/i.test(candidateUrl)
  );
}

async function probeStreamSize(
  streamUrl,
  { userAgent = BROWSER_UA, referer = '', cookies = '', timeoutMs = IS_RENDER ? 3500 : 2000 } = {}
) {
  if (!streamUrl || !/^https?:\/\//i.test(streamUrl) || /\.m3u8(\?|$)/i.test(streamUrl)) {
    return null;
  }

  try {
    const parsed = new URL(streamUrl);
    const clen = Number(parsed.searchParams.get('clen') || 0);
    if (clen >= 10000) return clen;
  } catch {}

  const isGoogleVideo = /googlevideo\.com/i.test(streamUrl);
  const baseHeaders = {
    'User-Agent': userAgent || BROWSER_UA,
    ...(!isGoogleVideo && referer ? { Referer: referer } : {}),
    ...(!isGoogleVideo && cookies ? { Cookie: cookies } : {})
  };

  const rangeController = new AbortController();
  const rangeTimer = setTimeout(() => rangeController.abort(), timeoutMs);

  try {
    const rangeRes = await fetch(streamUrl, {
      method: 'GET',
      headers: { ...baseHeaders, Range: 'bytes=0-0' },
      redirect: 'follow',
      signal: rangeController.signal
    });
    clearTimeout(rangeTimer);

    const status = rangeRes.status;
    const ct = (rangeRes.headers.get('content-type') || '').toLowerCase();
    const contentRange = rangeRes.headers.get('content-range') || '';
    const contentLen = Number(rangeRes.headers.get('content-length') || 0);

    try { rangeRes.body?.cancel?.(); } catch {}
    try { rangeController.abort(); } catch {}

    if (
      (rangeRes.ok || status === 206) &&
      !ct.includes('text/html') &&
      !ct.includes('text/plain') &&
      !ct.includes('application/json')
    ) {
      const match = contentRange.match(/\/(\d+)/);
      const total = match ? Number(match[1]) : status === 200 ? contentLen : 0;
      if (total >= 10000) return total;
    }
  } catch {
    clearTimeout(rangeTimer);
  }

  try {
    const headRes = await fetch(streamUrl, {
      method: 'HEAD',
      headers: baseHeaders,
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs)
    });
    const ct = (headRes.headers.get('content-type') || '').toLowerCase();
    if (
      headRes.ok &&
      !ct.includes('text/html') &&
      !ct.includes('text/plain') &&
      !ct.includes('application/json')
    ) {
      const len = Number(headRes.headers.get('content-length') || 0);
      if (len >= 10000) return len;
    }
  } catch {}

  return null;
}

async function measureHlsDuration(
  variantUrl,
  refererUrl,
  cookieHeader,
  timeoutMs = IS_RENDER ? 4000 : 2200
) {
  if (!variantUrl || !/^https?:\/\//i.test(variantUrl)) return null;
  try {
    const res = await fetch(variantUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        ...(refererUrl ? { Referer: refererUrl } : {}),
        ...(cookieHeader ? { Cookie: cookieHeader } : {})
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text.includes('#EXTINF:')) return null;

    let total = 0;
    const regex = /#EXTINF:\s*([\d.]+)/gi;
    let match;
    while ((match = regex.exec(text)) !== null) {
      const sec = parseFloat(match[1]);
      if (Number.isFinite(sec) && sec > 0) total += sec;
    }
    return total > 0 ? Math.round(total) : null;
  } catch {
    return null;
  }
}

async function parseHlsMasterManifest(m3u8Url, refererUrl, cookieHeader) {
  const variants = {};
  try {
    const res = await fetch(m3u8Url, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Referer': refererUrl,
        ...(cookieHeader ? { Cookie: cookieHeader } : {})
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(IS_RENDER ? 6500 : 5000)
    });
    if (!res.ok) return variants;
    const text = await res.text();
    if (!text.includes('#EXTM3U')) return variants;

    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('#EXT-X-STREAM-INF:')) {
        const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/i);
        const nameMatch = line.match(/NAME="?(2160|1440|1080|720|480|360|240|144)p?"?/i);
        const avgBwMatch = line.match(/AVERAGE-BANDWIDTH=(\d+)/i);
        const bwMatch = line.match(/(?:^|[:,])BANDWIDTH=(\d+)/i);

        let height = null;
        if (resMatch) {
          const w = parseInt(resMatch[1], 10);
          const h = parseInt(resMatch[2], 10);
          height = snapToStandardResolution(Math.min(w, h));
        } else if (nameMatch) {
          height = snapToStandardResolution(parseInt(nameMatch[1], 10));
        }

        let nextUri = null;
        for (let j = i + 1; j < lines.length; j++) {
          if (!lines[j].startsWith('#')) {
            nextUri = lines[j];
            break;
          }
        }

        if (height && nextUri) {
          const absVariantUrl = resolveAbsoluteUrl(nextUri, res.url || m3u8Url);
          if (absVariantUrl && !variants[height]) {
            const bandwidth = avgBwMatch
              ? parseInt(avgBwMatch[1], 10)
              : bwMatch
              ? parseInt(bwMatch[1], 10)
              : null;
            variants[height] = {
              url: absVariantUrl,
              bandwidth
            };
          }
        }
      }
    }

    if (Object.keys(variants).length === 0 && text.includes('#EXTINF:')) {
      const resFromUrl = m3u8Url.match(/[_/-](2160|1440|1080|720|480|360|240|144)p?\b/i);
      const h = resFromUrl ? Number(resFromUrl[1]) : 720;
      variants[h] = { url: m3u8Url, bandwidth: null };
    }
  } catch {}
  return variants;
}

function buildStreamsByRes(verifiedDirectMap = {}, hlsVariantsByRes = {}, uniqueHls = []) {
  const streamsByRes = {};

  Object.entries(verifiedDirectMap).forEach(([resKey, info]) => {
    const r = Number(resKey);
    if (!r || !info?.url) return;
    streamsByRes[r] = {
      progressiveUrl: info.url,
      progressiveSize: info.filesize || null,
      videoUrl: info.url,
      videoSize: info.filesize || null,
      userAgent: BROWSER_UA,
      hlsUrl: null
    };
  });

  Object.entries(hlsVariantsByRes).forEach(([resKey, info]) => {
    const r = Number(resKey);
    if (!r || !info?.url) return;
    if (!streamsByRes[r]) {
      streamsByRes[r] = {
        progressiveUrl: null,
        progressiveSize: null,
        videoUrl: null,
        videoSize: null,
        userAgent: BROWSER_UA,
        hlsUrl: info.url
      };
    } else if (!streamsByRes[r].hlsUrl) {
      streamsByRes[r].hlsUrl = info.url;
    }
  });

  if (Object.keys(streamsByRes).length === 0 && uniqueHls.length > 0) {
    streamsByRes[720] = {
      progressiveUrl: null,
      progressiveSize: null,
      videoUrl: null,
      videoSize: null,
      userAgent: BROWSER_UA,
      hlsUrl: uniqueHls[0]
    };
  }

  return streamsByRes;
}

module.exports = {
  isPreviewOrJunkUrl,
  probeStreamSize,
  measureHlsDuration,
  parseHlsMasterManifest,
  buildStreamsByRes
};