const { BROWSER_UA, DEFAULT_AGE_COOKIES } = require('../config');
const {
  snapToStandardResolution,
  formatBytes,
  formatDuration,
  decodeHtmlEntities
} = require('../utils/format');

const CNV_ORIGINS = ['https://mp3yt.is', 'https://frame.y2meta-uk.com'];
const YOUTUBE_VIDEO_REGEX =
  /^(?:https?:\/\/)?(?:www\.)?(?:m\.|music\.)?(?:youtu\.be\/|youtube\.com\/(?:(?:watch)?\?(?:.*&)?v(?:i)?=|(?:embed|v|vi|shorts|live)\/))([0-9A-Za-z_-]{11})/;

const YT_ESTIMATED_TOTAL_KBPS = {
  2160: 14000,
  1440: 6500,
  1080: 2900,
  720: 1500,
  480: 850,
  360: 550,
  240: 350,
  144: 200
};

function extractYouTubeVideoId(targetUrl) {
  if (!targetUrl) return null;
  const match = String(targetUrl).trim().match(YOUTUBE_VIDEO_REGEX);
  return match ? match[1] : null;
}

function parseDurationSeconds(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  const str = String(raw).trim();
  if (!str) return null;

  if (/^\d+(?:\.\d+)?$/.test(str)) {
    const sec = Math.round(parseFloat(str));
    return sec > 0 ? sec : null;
  }

  const isoMatch = str.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i);
  if (isoMatch && (isoMatch[1] || isoMatch[2] || isoMatch[3])) {
    const total =
      Number(isoMatch[1] || 0) * 3600 +
      Number(isoMatch[2] || 0) * 60 +
      Number(isoMatch[3] || 0);
    return total > 0 ? total : null;
  }

  const clockMatch = str.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (clockMatch) {
    const total = clockMatch[3]
      ? Number(clockMatch[1]) * 3600 + Number(clockMatch[2]) * 60 + Number(clockMatch[3])
      : Number(clockMatch[1]) * 60 + Number(clockMatch[2]);
    return total > 0 ? total : null;
  }

  return null;
}

function extractBalancedJson(rawText, markerPattern) {
  if (!rawText) return null;
  const match = rawText.match(markerPattern);
  if (!match || match.index === undefined) return null;

  const startSearch = match.index + match[0].length;
  const braceStart = rawText.indexOf('{', startSearch);
  if (braceStart === -1 || braceStart - startSearch > 80) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = braceStart; i < rawText.length; i++) {
    const ch = rawText[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(rawText.slice(braceStart, i + 1));
        } catch {
          return null;
        }
      }
    }
  }

  return null;
}

function formatSizeLabel(bytes, isEstimated = false) {
  const formatted = formatBytes(bytes);
  if (!formatted) return null;
  return isEstimated ? `~${formatted}` : formatted;
}

async function fetchYouTubeWatchMeta(canonicalUrl) {
  try {
    const res = await fetch(canonicalUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept-Language': 'en-US,en;q=0.9',
        'Cookie': 'CONSENT=YES+cb.20230531-07-p0.en+FX+410'
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(4500)
    });
    if (!res.ok) return null;

    const html = await res.text();
    const player = extractBalancedJson(html, /ytInitialPlayerResponse\s*=\s*/);

    let durationSec =
      parseDurationSeconds(player?.videoDetails?.lengthSeconds) ||
      parseDurationSeconds(html.match(/"lengthSeconds"\s*:\s*"(\d+)"/)?.[1]) ||
      parseDurationSeconds(html.match(/<meta[^>]+itemprop=["']duration["'][^>]+content=["']([^"']+)["']/i)?.[1]);

    const exactBytesByRes = {};
    const adaptive = Array.isArray(player?.streamingData?.adaptiveFormats)
      ? player.streamingData.adaptiveFormats
      : [];
    const progressive = Array.isArray(player?.streamingData?.formats)
      ? player.streamingData.formats
      : [];

    let bestAudioBytes = 0;
    adaptive.forEach(fmt => {
      const mime = String(fmt?.mimeType || '');
      if (!mime.startsWith('audio/')) return;
      const len = Number(fmt?.contentLength || 0);
      if (len > 0 && (/audio\/mp4/i.test(mime) || bestAudioBytes === 0)) {
        if (len > bestAudioBytes || /audio\/mp4/i.test(mime)) {
          bestAudioBytes = len;
        }
      }
    });

    adaptive.forEach(fmt => {
      const mime = String(fmt?.mimeType || '');
      if (!mime.startsWith('video/')) return;
      const isH264 = /avc1/i.test(mime);
      const rawDim = fmt.height
        ? fmt.width
          ? Math.min(fmt.width, fmt.height)
          : fmt.height
        : 0;
      const resKey = snapToStandardResolution(rawDim);
      const len = Number(fmt?.contentLength || 0);
      if (!resKey || len <= 0) return;

      const total = bestAudioBytes > 0 ? len + bestAudioBytes : len;
      if (!exactBytesByRes[resKey] || (isH264 && !exactBytesByRes[resKey].isH264)) {
        exactBytesByRes[resKey] = { bytes: total, isH264 };
      }
    });

    progressive.forEach(fmt => {
      const rawDim = fmt.height
        ? fmt.width
          ? Math.min(fmt.width, fmt.height)
          : fmt.height
        : 0;
      const resKey = snapToStandardResolution(rawDim);
      const len = Number(fmt?.contentLength || 0);
      if (resKey && len > 0 && !exactBytesByRes[resKey]) {
        exactBytesByRes[resKey] = { bytes: len, isH264: true };
      }
    });

    return {
      durationSec,
      title: player?.videoDetails?.title || null,
      author: player?.videoDetails?.author || null,
      exactBytesByRes
    };
  } catch {
    return null;
  }
}

async function resolveYouTubeViaCnvCx(targetUrl) {
  const videoId = extractYouTubeVideoId(targetUrl);
  if (!videoId) return null;

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const resolutions = [1080, 720, 480, 360];
  const watchMetaPromise = fetchYouTubeWatchMeta(canonicalUrl);

  let meta = null;
  let matchedOrigin = CNV_ORIGINS[0];

  for (const origin of CNV_ORIGINS) {
    try {
      const infoRes = await fetch('https://cnv.cx/v2/getVideoInfo', {
        method: 'POST',
        headers: {
          'User-Agent': BROWSER_UA,
          'Accept': '*/*',
          'Content-Type': 'application/x-www-form-urlencoded',
          'Origin': origin,
          'Referer': `${origin}/`
        },
        body: new URLSearchParams({ link: canonicalUrl }).toString(),
        signal: AbortSignal.timeout(12000)
      });

      if (!infoRes.ok) continue;
      const data = await infoRes.json().catch(() => null);
      if (data && !data.error && (data.title || data.videoId)) {
        meta = data;
        matchedOrigin = origin;
        break;
      }
    } catch (err) {
      console.error(`[YouTube cnv.cx Info Error (${origin})]:`, err?.message || err);
    }
  }

  if (!meta) {
    try {
      const keyRes = await fetch(`https://cnv.cx/v2/sanity/key?id=${encodeURIComponent(videoId)}`, {
        headers: {
          'User-Agent': BROWSER_UA,
          'Accept': '*/*',
          'Content-Type': 'application/json',
          'Origin': CNV_ORIGINS[0],
          'Referer': `${CNV_ORIGINS[0]}/`
        },
        signal: AbortSignal.timeout(10000)
      });
      const keyData = keyRes.ok ? await keyRes.json().catch(() => null) : null;
      if (!keyData?.key) return null;

      let oembed = null;
      try {
        const oeRes = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
          { headers: { 'User-Agent': BROWSER_UA }, signal: AbortSignal.timeout(6000) }
        );
        if (oeRes.ok) oembed = await oeRes.json();
      } catch {}

      meta = {
        videoId,
        title: oembed?.title || `YouTube Video (${videoId})`,
        channelTitle: oembed?.author_name || null,
        videoTime: null,
        thumbnail: oembed?.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
      };
    } catch (err) {
      console.error('[YouTube cnv.cx Fallback Error]:', err?.message || err);
      return null;
    }
  }

  const watchMeta = await watchMetaPromise;
  const durationSec =
    parseDurationSeconds(meta.videoTime) ||
    watchMeta?.durationSec ||
    null;

  let durationText = 'HD Video';
  if (durationSec) {
    durationText = formatDuration(durationSec) || 'HD Video';
  } else if (meta.videoTime !== undefined && meta.videoTime !== null && String(meta.videoTime).trim()) {
    durationText = String(meta.videoTime).trim();
  }

  const exactBytesByRes = watchMeta?.exactBytesByRes || {};
  const videoFormats = resolutions.map(resolution => {
    const exactEntry = exactBytesByRes[resolution];
    if (exactEntry?.bytes) {
      return {
        resolution,
        ext: 'mp4',
        codec: 'Video (H.264 + AAC)',
        sizeBytes: exactEntry.bytes,
        sizeText: formatSizeLabel(exactEntry.bytes, false)
      };
    }

    const estKbps = YT_ESTIMATED_TOTAL_KBPS[resolution] || 1500;
    const estBytes = durationSec ? Math.round(((estKbps * 1000) / 8) * durationSec) : null;
    return {
      resolution,
      ext: 'mp4',
      codec: 'Video (H.264 + AAC)',
      sizeBytes: estBytes,
      sizeText: formatSizeLabel(estBytes, true)
    };
  });

  const audioFormats = [
    { bitrate: 320, label: '320 kbps', desc: 'MP3 High Bitrate Audio' },
    { bitrate: 192, label: '192 kbps', desc: 'MP3 Standard Stereo Audio' },
    { bitrate: 128, label: '128 kbps', desc: 'MP3 Compact Audio' }
  ].map(item => {
    const estBytes = durationSec ? Math.round(((item.bitrate * 1000) / 8) * durationSec) : null;
    return {
      ...item,
      sizeBytes: estBytes,
      sizeText: formatSizeLabel(estBytes, true)
    };
  });

  const thumbnail =
    meta.thumbnail && /^https?:\/\//i.test(meta.thumbnail)
      ? meta.thumbnail
      : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  return {
    provider: 'cnv_cx',
    cnvOrigin: matchedOrigin,
    videoId,
    title: decodeHtmlEntities(meta.title || watchMeta?.title || `YouTube Video (${videoId})`),
    extractor: 'YouTube',
    uploader: meta.channelTitle || watchMeta?.author || null,
    duration: durationText,
    thumbnail,
    resolutions,
    videoFormats,
    audioFormats,
    streamsByRes: {},
    bestAudioUrl: null,
    bestAudioSize: null,
    bestAudioUa: BROWSER_UA,
    finalPageUrl: canonicalUrl,
    cookieHeader: DEFAULT_AGE_COOKIES
  };
}

async function convertViaCnvCx({ videoId, url, type = 'mp4', resolution = 720, bitrate = 320, preferredOrigin = null }) {
  const resolvedId = videoId || extractYouTubeVideoId(url);
  if (!resolvedId) return null;

  const canonicalUrl = `https://www.youtube.com/watch?v=${resolvedId}`;
  const originsToTry = preferredOrigin
    ? [preferredOrigin, ...CNV_ORIGINS.filter(o => o !== preferredOrigin)]
    : CNV_ORIGINS;

  for (const origin of originsToTry) {
    try {
      const keyRes = await fetch(`https://cnv.cx/v2/sanity/key?id=${encodeURIComponent(resolvedId)}`, {
        headers: {
          'User-Agent': BROWSER_UA,
          'Accept': '*/*',
          'Content-Type': 'application/json',
          'Origin': origin,
          'Referer': `${origin}/`
        },
        signal: AbortSignal.timeout(12000)
      });

      if (!keyRes.ok) continue;
      const keyData = await keyRes.json().catch(() => null);
      if (!keyData?.key) continue;

      const body = new URLSearchParams({
        link: canonicalUrl,
        format: type === 'mp3' ? 'mp3' : 'mp4',
        audioBitrate: String(type === 'mp3' ? bitrate || 320 : 128),
        videoQuality: String(resolution || 720),
        filenameStyle: 'pretty',
        vCodec: 'h264'
      }).toString();

      const convRes = await fetch('https://cnv.cx/v2/converter', {
        method: 'POST',
        headers: {
          'User-Agent': BROWSER_UA,
          'Accept': '*/*',
          'Content-Type': 'application/x-www-form-urlencoded',
          'Origin': origin,
          'Referer': `${origin}/`,
          'key': keyData.key
        },
        body,
        signal: AbortSignal.timeout(60000)
      });

      if (!convRes.ok) continue;
      const convData = await convRes.json().catch(() => null);
      if (convData && !convData.error && convData.url) {
        return { url: convData.url, origin };
      }

      if (convData?.errorMsg) {
        console.error(`[YouTube cnv.cx Convert Error (${origin})]:`, convData.errorMsg);
      }
    } catch (err) {
      console.error(`[YouTube cnv.cx Convert Error (${origin})]:`, err?.message || err);
    }
  }

  return null;
}

module.exports = {
  extractYouTubeVideoId,
  resolveYouTubeViaCnvCx,
  convertViaCnvCx
};