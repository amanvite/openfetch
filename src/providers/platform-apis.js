const { BROWSER_UA, DEFAULT_AGE_COOKIES } = require('../config');
const {
  snapToStandardResolution,
  formatBytes,
  formatDuration,
  decodeHtmlEntities,
  humanizeUrlSlug
} = require('../utils/format');
const { resolveYouTubeViaCnvCx } = require('./youtube');
const {
  probeStreamSize,
  measureHlsDuration,
  parseHlsMasterManifest,
  buildStreamsByRes
} = require('./stream-utils');

function formatSizeLabel(bytes, isEstimated = false) {
  const formatted = formatBytes(bytes);
  if (!formatted) return null;
  return isEstimated ? `~${formatted}` : formatted;
}

function buildAudioFormats(durationSec) {
  return [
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
}

function parsePageDuration(html) {
  if (!html) return null;
  const isoMatch = html.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i);
  if (isoMatch && (isoMatch[1] || isoMatch[2] || isoMatch[3])) {
    const total =
      Number(isoMatch[1] || 0) * 3600 +
      Number(isoMatch[2] || 0) * 60 +
      Number(isoMatch[3] || 0);
    if (total > 0) return total;
  }
  const numMatch = html.match(/(?:video:duration|og:video:duration)["'][^>]+content=["'](\d+)["']/i);
  if (numMatch?.[1]) {
    const sec = Number(numMatch[1]);
    if (sec > 0) return sec;
  }
  return null;
}

async function resolveDailymotion(targetUrl) {
  const dmMatch =
    targetUrl.match(/dailymotion\.com\/(?:embed\/)?video\/([a-zA-Z0-9]+)/i) ||
    targetUrl.match(/dai\.ly\/([a-zA-Z0-9]+)/i);

  if (!dmMatch) return null;

  const videoId = dmMatch[1];
  try {
    const metaRes = await fetch(`https://www.dailymotion.com/player/metadata/video/${videoId}`, {
      headers: { 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(5000)
    });
    if (!metaRes.ok) return null;

    const meta = await metaRes.json();
    let durationSec = Number(meta.duration) || null;
    const qualities = meta.qualities || {};
    const verifiedDirectMap = {};
    const hlsStreams = [];
    const resolutionSet = new Set();

    Object.entries(qualities).forEach(([qKey, streamList]) => {
      if (!Array.isArray(streamList)) return;
      const numRes = snapToStandardResolution(parseInt(qKey, 10));
      streamList.forEach(entry => {
        if (!entry?.url) return;
        if (entry.type === 'application/x-mpegURL' || /\.m3u8/i.test(entry.url)) {
          hlsStreams.push(entry.url);
        } else if (numRes) {
          verifiedDirectMap[numRes] = { url: entry.url, filesize: null };
        }
      });
      if (numRes) resolutionSet.add(numRes);
    });

    const hlsVariantsByRes = {};
    if (hlsStreams.length > 0) {
      const parsedVariants = await parseHlsMasterManifest(hlsStreams[0], targetUrl, DEFAULT_AGE_COOKIES);
      Object.entries(parsedVariants).forEach(([resKey, info]) => {
        const r = Number(resKey);
        hlsVariantsByRes[r] = info;
        resolutionSet.add(r);
      });
    }

    if (!durationSec) {
      const firstVariant = Object.values(hlsVariantsByRes)[0];
      if (firstVariant?.url) {
        durationSec = await measureHlsDuration(firstVariant.url, targetUrl, DEFAULT_AGE_COOKIES);
      }
    }

    const directEntries = Object.entries(verifiedDirectMap);
    if (directEntries.length > 0) {
      await Promise.all(
        directEntries.map(async ([, info]) => {
          const bytes = await probeStreamSize(info.url, {
            referer: targetUrl,
            cookies: DEFAULT_AGE_COOKIES
          });
          if (bytes) info.filesize = bytes;
        })
      );
    }

    const sortedRes = Array.from(resolutionSet).filter(Boolean).sort((a, b) => b - a);
    const videoFormats = sortedRes.map(res => {
      const directInfo = verifiedDirectMap[res];
      const hlsInfo = hlsVariantsByRes[res];
      const exactBytes = directInfo?.filesize || null;
      const estBytes =
        !exactBytes && hlsInfo?.bandwidth && durationSec
          ? Math.round((hlsInfo.bandwidth / 8) * durationSec)
          : null;
      const sizeBytes = exactBytes || estBytes || null;

      return {
        resolution: res,
        ext: 'mp4',
        codec: 'Video (H.264 + AAC)',
        sizeBytes,
        sizeText: formatSizeLabel(sizeBytes, !exactBytes && Boolean(estBytes))
      };
    });

    if (videoFormats.length === 0) return null;

    const thumbs = meta.posters || {};
    const bestThumb = thumbs['1080'] || thumbs['720'] || thumbs['480'] || thumbs['360'] || '';

    const streamsByRes = buildStreamsByRes(verifiedDirectMap, hlsVariantsByRes, hlsStreams);
    const firstStream = Object.values(streamsByRes)[0];
    return {
      title: decodeHtmlEntities(meta.title || `Dailymotion Video (${videoId})`),
      extractor: 'Dailymotion',
      uploader: meta.owner?.username || 'Dailymotion',
      duration: formatDuration(durationSec) || 'HD Video',
      thumbnail: bestThumb,
      resolutions: videoFormats.map(v => v.resolution),
      videoFormats,
      audioFormats: buildAudioFormats(durationSec),
      streamsByRes,
      bestAudioUrl: firstStream?.progressiveUrl || firstStream?.hlsUrl || null,
      bestAudioSize: null,
      bestAudioUa: BROWSER_UA,
      verifiedDirectMap,
      hlsVariantsByRes,
      hlsStreams,
      childPages: [],
      finalPageUrl: targetUrl,
      cookieHeader: DEFAULT_AGE_COOKIES
    };
  } catch {
    return null;
  }
}

async function resolveEporner(targetUrl) {
  if (!/eporner\.com/i.test(targetUrl)) return null;

  try {
    const pageRes = await fetch(targetUrl, {
      headers: { 'User-Agent': BROWSER_UA, 'Cookie': DEFAULT_AGE_COOKIES },
      signal: AbortSignal.timeout(6000)
    });
    if (!pageRes.ok) return null;

    const html = await pageRes.text();
    const vidMatch = html.match(/vid\s*:\s*['"]([a-zA-Z0-9]+)['"]/i);
    const hashMatch = html.match(/hash\s*:\s*['"]([0-9a-f]{32})['"]/i);
    if (!vidMatch || !hashMatch) return null;

    const vid = vidMatch[1];
    const rawHash = hashMatch[1];
    let encodedHash = '';
    for (let i = 0; i < 32; i += 8) {
      encodedHash += parseInt(rawHash.substring(i, i + 8), 16).toString(36);
    }

    const xhrRes = await fetch(
      `https://www.eporner.com/xhr/video/${vid}?hash=${encodedHash}&device=generic&domain=www.eporner.com&fallback=false&embed=false&supportedFormats=mp4`,
      { headers: { 'User-Agent': BROWSER_UA, 'Referer': targetUrl } }
    );
    if (!xhrRes.ok) return null;

    const epData = await xhrRes.json();
    const mp4Map = epData?.sources?.mp4 || {};
    const verifiedDirectMap = {};
    const videoFormats = [];

    Object.entries(mp4Map).forEach(([label, obj]) => {
      const resMatch = label.match(/(\d{3,4})p/i);
      const res = resMatch ? snapToStandardResolution(resMatch[1]) : 720;
      if (res && obj?.src) {
        verifiedDirectMap[res] = { url: obj.src, filesize: null };
        videoFormats.push({
          resolution: res,
          ext: 'mp4',
          codec: 'Video (H.264 + AAC)',
          sizeBytes: null,
          sizeText: obj.size || null
        });
      }
    });

    videoFormats.sort((a, b) => b.resolution - a.resolution);
    if (videoFormats.length === 0) return null;

    const unsized = videoFormats.filter(v => !v.sizeText);
    if (unsized.length > 0) {
      await Promise.all(
        unsized.map(async vf => {
          const info = verifiedDirectMap[vf.resolution];
          if (!info?.url) return;
          const bytes = await probeStreamSize(info.url, {
            referer: targetUrl,
            cookies: DEFAULT_AGE_COOKIES
          });
          if (bytes) {
            info.filesize = bytes;
            vf.sizeBytes = bytes;
            vf.sizeText = formatSizeLabel(bytes, false);
          }
        })
      );
    }

    const durationSec = parsePageDuration(html);
    const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
    const ogImage = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
    const streamsByRes = buildStreamsByRes(verifiedDirectMap, {}, []);
    const firstStream = Object.values(streamsByRes)[0];

    return {
      title: decodeHtmlEntities(ogTitle ? ogTitle[1] : humanizeUrlSlug(targetUrl)),
      extractor: 'Eporner',
      uploader: 'Eporner',
      duration: formatDuration(durationSec) || 'HD Video',
      thumbnail: ogImage ? ogImage[1] : '',
      resolutions: videoFormats.map(v => v.resolution),
      videoFormats,
      audioFormats: buildAudioFormats(durationSec),
      streamsByRes,
      bestAudioUrl: firstStream?.progressiveUrl || null,
      bestAudioSize: null,
      bestAudioUa: BROWSER_UA,
      verifiedDirectMap,
      hlsVariantsByRes: {},
      hlsStreams: [],
      childPages: [],
      finalPageUrl: targetUrl,
      cookieHeader: DEFAULT_AGE_COOKIES
    };
  } catch {
    return null;
  }
}

async function resolveViaPublicPlatformApis(targetUrl) {
  const ytData = await resolveYouTubeViaCnvCx(targetUrl);
  if (ytData) return ytData;

  const dmData = await resolveDailymotion(targetUrl);
  if (dmData) return dmData;

  const epData = await resolveEporner(targetUrl);
  if (epData) return epData;

  return null;
}

module.exports = {
  resolveViaPublicPlatformApis
};