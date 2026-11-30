const {
  BROWSER_UA,
  DEFAULT_AGE_COOKIES,
  MIN_VALID_VIDEO_BYTES
} = require('../config');
const {
  snapToStandardResolution,
  formatBytes,
  formatDuration,
  decodeHtmlEntities,
  humanizeUrlSlug
} = require('../utils/format');
const { runYtDlp } = require('../services/binaries.service');
const { isPreviewOrJunkUrl } = require('./stream-utils');

async function inspectViaYtDlp(targetUrl) {
  const parsed = new URL(targetUrl);
  const cleanHost = parsed.hostname.replace(/^www\./, '').toUpperCase();
  const isYouTube = /youtube\.com|youtu\.be/i.test(parsed.hostname);

  const ytArgs = [
    '--dump-single-json',
    '--no-playlist',
    '--no-warnings',
    '--no-check-certificates',
    '--geo-bypass'
  ];

  if (!isYouTube) {
    ytArgs.push(
      '--referer',
      parsed.origin + '/',
      '--user-agent',
      BROWSER_UA
    );
  }

  ytArgs.push(targetUrl);

  const rawJson = await runYtDlp(ytArgs, 40000);
  const info = JSON.parse(rawJson);

  const durationSec = Number(info.duration) || null;
  const resolutionMap = new Map();
  const audioBitratesSet = new Set();
  const streamsByRes = {};
  let bestAudioUrl = null;
  let bestAudioSize = null;
  let bestAudioUa = BROWSER_UA;
  let bestAudioScore = -1;

  (info.formats || []).forEach(f => {
    if (!f.url || !/^https?:\/\//i.test(f.url)) return;
    const hasVideo = Boolean(f.vcodec && f.vcodec !== 'none');
    const hasAudio = Boolean(f.acodec && f.acodec !== 'none');
    const isM3u8 = /\.m3u8(\?|$)/i.test(f.url) || String(f.protocol || '').includes('m3u8');

    if (hasAudio && !hasVideo) {
      if (f.abr) {
        const roundedAbr = f.abr >= 250 ? 320 : f.abr >= 150 ? 192 : 128;
        audioBitratesSet.add(roundedAbr);
      }
      if (!isM3u8) {
        const score = (f.abr || f.tbr || 128) + (/^mp4a|aac/i.test(f.acodec || '') ? 500 : 0);
        if (score > bestAudioScore) {
          bestAudioScore = score;
          bestAudioUrl = f.url;
          bestAudioSize = f.filesize || f.filesize_approx || null;
          bestAudioUa =
            f.http_headers?.['User-Agent'] ||
            f.http_headers?.['user-agent'] ||
            BROWSER_UA;
        }
      }
    }
  });

  (info.formats || []).forEach(f => {
    if (!f.url || !/^https?:\/\//i.test(f.url)) return;

    const formatUa =
      f.http_headers?.['User-Agent'] ||
      f.http_headers?.['user-agent'] ||
      BROWSER_UA;

    const hasVideo = Boolean(f.vcodec && f.vcodec !== 'none');
    const hasAudio = Boolean(f.acodec && f.acodec !== 'none');
    const isM3u8 = /\.m3u8(\?|$)/i.test(f.url) || String(f.protocol || '').includes('m3u8');

    if (hasVideo && (f.height || f.format_note || f.url)) {
      if (isPreviewOrJunkUrl(f.url) && !isM3u8) return;

      const noteMatch = String(f.format_note || f.format_id || '').match(/(\d{3,4})p?/);
      const rawDim = f.height
        ? (f.width ? Math.min(f.width, f.height) : f.height)
        : noteMatch
        ? Number(noteMatch[1])
        : 720;

      const res = snapToStandardResolution(rawDim) || 720;
      const rawVideoBytes =
        f.filesize ||
        f.filesize_approx ||
        (f.tbr && durationSec ? Math.round(((f.tbr * 1000) / 8) * durationSec) : null);

      const combinedBytes =
        rawVideoBytes && !hasAudio && bestAudioSize
          ? rawVideoBytes + bestAudioSize
          : rawVideoBytes;

      if (combinedBytes && combinedBytes > 0 && combinedBytes < MIN_VALID_VIDEO_BYTES) return;

      const isH264 = /^avc1|h264/i.test(f.vcodec || '');
      const existing = resolutionMap.get(res);

      if (!existing || (isH264 && !existing.isH264) || (isH264 === existing.isH264 && combinedBytes && !existing.sizeBytes)) {
        resolutionMap.set(res, {
          resolution: res,
          ext: 'mp4',
          isH264,
          codec: 'Video (H.264 + AAC)',
          sizeBytes: combinedBytes,
          sizeText: formatBytes(combinedBytes)
        });
      }

      if (!streamsByRes[res]) {
        streamsByRes[res] = {
          progressiveUrl: null,
          progressiveSize: null,
          videoUrl: null,
          videoSize: null,
          videoIsH264: false,
          userAgent: formatUa,
          hlsUrl: null
        };
      }

      if (isM3u8) {
        if (!streamsByRes[res].hlsUrl) {
          streamsByRes[res].hlsUrl = f.url;
          streamsByRes[res].userAgent = formatUa;
        }
      } else if (hasAudio) {
        if (!streamsByRes[res].progressiveUrl || isH264) {
          streamsByRes[res].progressiveUrl = f.url;
          streamsByRes[res].progressiveSize = f.filesize || null;
          streamsByRes[res].userAgent = formatUa;
        }
      } else {
        if (!streamsByRes[res].videoUrl || (isH264 && !streamsByRes[res].videoIsH264)) {
          streamsByRes[res].videoUrl = f.url;
          streamsByRes[res].videoSize = f.filesize || f.filesize_approx || null;
          streamsByRes[res].videoIsH264 = isH264;
          streamsByRes[res].userAgent = formatUa;
        }
      }
    }
  });

  if (resolutionMap.size === 0 && info.url && !isPreviewOrJunkUrl(info.url)) {
    const sizeBytes = info.filesize || info.filesize_approx || null;
    if (!sizeBytes || sizeBytes >= MIN_VALID_VIDEO_BYTES) {
      const res = snapToStandardResolution(info.height) || 720;
      const topUa = info.http_headers?.['User-Agent'] || BROWSER_UA;
      resolutionMap.set(res, {
        resolution: res,
        ext: 'mp4',
        codec: 'Video (H.264 + AAC)',
        sizeText: formatBytes(sizeBytes)
      });
      const isM3u8 = /\.m3u8(\?|$)/i.test(info.url);
      streamsByRes[res] = {
        progressiveUrl: isM3u8 ? null : info.url,
        progressiveSize: info.filesize || null,
        videoUrl: isM3u8 ? null : info.url,
        videoSize: info.filesize || null,
        userAgent: topUa,
        hlsUrl: isM3u8 ? info.url : null
      };
    }
  }

  const videoFormats = Array.from(resolutionMap.values()).sort((a, b) => b.resolution - a.resolution);
  if (videoFormats.length === 0) return null;

  if (!bestAudioUrl) {
    const firstProg = Object.values(streamsByRes).find(s => s.progressiveUrl || s.hlsUrl);
    bestAudioUrl = firstProg?.progressiveUrl || firstProg?.hlsUrl || null;
    bestAudioUa = firstProg?.userAgent || BROWSER_UA;
  }

  const sortedAudioRates =
    audioBitratesSet.size > 0
      ? Array.from(audioBitratesSet).sort((a, b) => b - a)
      : [320, 192, 128];

  const audioFormats = sortedAudioRates.map(rate => ({
    bitrate: rate,
    label: `${rate} kbps`,
    desc: rate >= 256 ? 'MP3 High Bitrate Audio' : rate >= 160 ? 'MP3 Standard Stereo Audio' : 'MP3 Compact Audio'
  }));

  const rawExtractor = info.extractor_key || info.extractor || '';
  const friendlyExtractor =
    !rawExtractor || /html5|generic/i.test(rawExtractor) ? cleanHost : rawExtractor;

  return {
    title: decodeHtmlEntities(String(info.title || humanizeUrlSlug(targetUrl)).replace(/\s*\(\d+\)\s*$/, '').trim()),
    extractor: friendlyExtractor,
    uploader: info.uploader || info.channel || null,
    duration: formatDuration(durationSec) || 'HD Video',
    thumbnail: info.thumbnail || '',
    resolutions: videoFormats.map(v => v.resolution),
    videoFormats,
    audioFormats,
    streamsByRes,
    bestAudioUrl,
    bestAudioSize,
    bestAudioUa,
    finalPageUrl: info.webpage_url || targetUrl,
    cookieHeader: DEFAULT_AGE_COOKIES
  };
}

module.exports = {
  inspectViaYtDlp
};