const { BROWSER_UA } = require('../config');
const { snapToStandardResolution } = require('../utils/format');
const { resolveAbsoluteUrl } = require('../utils/url');

function isPreviewOrJunkUrl(candidateUrl) {
  if (!candidateUrl) return true;
  return (
    /\.m3u8|_preview\.|-preview\.|\/previews\/|\/thumbs\/|\/t\/|trailer|teaser|sprite|banner|logo|_TPL_/i.test(
      candidateUrl
    ) ||
    /\.(jpg|jpeg|png|webp|gif|svg|css|js|vtt|srt|xml|html|php|json|ico)(\?|$)/i.test(candidateUrl)
  );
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
      signal: AbortSignal.timeout(5000)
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
        const bwMatch = line.match(/BANDWIDTH=(\d+)/i);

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
            variants[height] = {
              url: absVariantUrl,
              bandwidth: bwMatch ? parseInt(bwMatch[1], 10) : null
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
  parseHlsMasterManifest,
  buildStreamsByRes
};