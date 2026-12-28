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
const { assertSafePublicUrl } = require('../utils/security');
const { runYtDlp } = require('../services/binaries.service');
const {
  isPreviewOrJunkUrl,
  probeStreamSize,
  measureHlsDuration
} = require('./stream-utils');

function formatSizeLabel(bytes, isEstimated = false) {
  const formatted = formatBytes(bytes);
  if (!formatted) return null;
  return isEstimated ? `~${formatted}` : formatted;
}

async function inspectViaYtDlp(targetUrl) {
  const safeTargetUrl = await assertSafePublicUrl(targetUrl);
  const parsed = new URL(safeTargetUrl);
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

  ytArgs.push('--', safeTargetUrl);

  const rawJson = await runYtDlp(ytArgs, 40000);
  const info = JSON.parse(rawJson);

  let durationSec = Number(info.duration) || null;
  const resolutionMap = new Map();
  const bitrateByRes = new Map();
  const audioBitratesSet = new Set();
  const streamsByRes = {};
  let bestAudioUrl = null;
  let bestAudioSize = null;
  let bestAudioSizeEstimated = false;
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
          const exactAudio = f.filesize || null;
          const approxAudio =
            f.filesize_approx ||
            ((f.abr || f.tbr) && durationSec
              ? Math.round((((f.abr || f.tbr) * 1000) / 8) * durationSec)
              : null);
          bestAudioSize = exactAudio || approxAudio || null;
          bestAudioSizeEstimated = !exactAudio && Boolean(approxAudio);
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
      const formatBitrate = f.tbr || f.vbr || null;
      if (formatBitrate && !bitrateByRes.has(res)) {
        bitrateByRes.set(res, formatBitrate);
      }

      const exactVideoBytes = f.filesize || null;
      const approxVideoBytes =
        f.filesize_approx ||
        (formatBitrate && durationSec ? Math.round(((formatBitrate * 1000) / 8) * durationSec) : null);
      const rawVideoBytes = exactVideoBytes || approxVideoBytes || null;

      const combinedBytes =
        rawVideoBytes && !hasAudio && bestAudioSize
          ? rawVideoBytes + bestAudioSize
          : rawVideoBytes;

      const isEstimated = !exactVideoBytes || (!hasAudio && bestAudioSizeEstimated);

      if (combinedBytes && combinedBytes > 0 && combinedBytes < MIN_VALID_VIDEO_BYTES) return;

      const isH264 = /^avc1|h264/i.test(f.vcodec || '');
      const existing = resolutionMap.get(res);

      if (
        !existing ||
        (isH264 && !existing.isH264) ||
        (isH264 === existing.isH264 && combinedBytes && !existing.sizeBytes)
      ) {
        const chosenBytes = combinedBytes || existing?.sizeBytes || null;
        const chosenEstimated = combinedBytes ? isEstimated : Boolean(existing?.isEstimated);
        resolutionMap.set(res, {
          resolution: res,
          ext: 'mp4',
          isH264,
          isEstimated: chosenEstimated,
          codec: 'Video (H.264 + AAC)',
          sizeBytes: chosenBytes,
          sizeText: formatSizeLabel(chosenBytes, chosenEstimated)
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
    const exactBytes = info.filesize || null;
    const approxBytes =
      info.filesize_approx ||
      ((info.tbr || info.vbr) && durationSec
        ? Math.round((((info.tbr || info.vbr) * 1000) / 8) * durationSec)
        : null);
    const sizeBytes = exactBytes || approxBytes || null;

    if (!sizeBytes || sizeBytes >= MIN_VALID_VIDEO_BYTES) {
      const res = snapToStandardResolution(info.height) || 720;
      const topUa = info.http_headers?.['User-Agent'] || BROWSER_UA;
      resolutionMap.set(res, {
        resolution: res,
        ext: 'mp4',
        isEstimated: !exactBytes && Boolean(approxBytes),
        codec: 'Video (H.264 + AAC)',
        sizeBytes,
        sizeText: formatSizeLabel(sizeBytes, !exactBytes && Boolean(approxBytes))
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

  const finalPageUrl = info.webpage_url || safeTargetUrl;
  const unsizedFormats = videoFormats.filter(v => !v.sizeBytes).slice(0, 6);

  if (unsizedFormats.length > 0) {
    const needsDashAudioProbe =
      Boolean(bestAudioUrl && !bestAudioSize) &&
      unsizedFormats.some(v => {
        const s = streamsByRes[v.resolution];
        return Boolean(s?.videoUrl && !s?.progressiveUrl);
      });

    const probeTasks = [];

    if (needsDashAudioProbe) {
      probeTasks.push(
        probeStreamSize(bestAudioUrl, {
          userAgent: bestAudioUa,
          referer: finalPageUrl,
          cookies: DEFAULT_AGE_COOKIES
        }).then(audioBytes => {
          if (audioBytes) {
            bestAudioSize = audioBytes;
            bestAudioSizeEstimated = false;
          }
        })
      );
    }

    const probedVideoSizes = new Map();
    unsizedFormats.forEach(vf => {
      const s = streamsByRes[vf.resolution];
      const probeUrl = s?.progressiveUrl || s?.videoUrl;
      if (!probeUrl) return;

      probeTasks.push(
        probeStreamSize(probeUrl, {
          userAgent: s.userAgent || BROWSER_UA,
          referer: finalPageUrl,
          cookies: DEFAULT_AGE_COOKIES
        }).then(bytes => {
          if (bytes) {
            probedVideoSizes.set(vf.resolution, bytes);
          }
        })
      );
    });

    if (!durationSec) {
      const firstHls = Object.values(streamsByRes).find(s => s.hlsUrl)?.hlsUrl;
      if (firstHls) {
        probeTasks.push(
          measureHlsDuration(firstHls, finalPageUrl, DEFAULT_AGE_COOKIES).then(sec => {
            if (sec) durationSec = sec;
          })
        );
      }
    }

    if (probeTasks.length > 0) {
      await Promise.all(probeTasks);
    }

    unsizedFormats.forEach(vf => {
      const s = streamsByRes[vf.resolution];
      const probed = probedVideoSizes.get(vf.resolution);

      if (probed) {
        if (s?.progressiveUrl) {
          s.progressiveSize = probed;
          vf.sizeBytes = probed;
          vf.sizeText = formatSizeLabel(probed, false);
        } else {
          if (s) s.videoSize = probed;
          const total = bestAudioSize ? probed + bestAudioSize : probed;
          vf.sizeBytes = total;
          vf.sizeText = formatSizeLabel(total, bestAudioSizeEstimated);
        }
        return;
      }

      const fallbackBitrate = bitrateByRes.get(vf.resolution);
      if (fallbackBitrate && durationSec) {
        const estBytes = Math.round(((fallbackBitrate * 1000) / 8) * durationSec);
        vf.sizeBytes = estBytes;
        vf.sizeText = formatSizeLabel(estBytes, true);
      }
    });
  }

  const cleanVideoFormats = videoFormats.map(({ isEstimated, ...rest }) => rest);

  if (!bestAudioUrl) {
    const firstProg = Object.values(streamsByRes).find(s => s.progressiveUrl || s.hlsUrl);
    bestAudioUrl = firstProg?.progressiveUrl || firstProg?.hlsUrl || null;
    bestAudioUa = firstProg?.userAgent || BROWSER_UA;
  }

  const sortedAudioRates =
    audioBitratesSet.size > 0
      ? Array.from(audioBitratesSet).sort((a, b) => b - a)
      : [320, 192, 128];

  const audioFormats = sortedAudioRates.map(rate => {
    const estBytes = durationSec ? Math.round(((rate * 1000) / 8) * durationSec) : null;
    return {
      bitrate: rate,
      label: `${rate} kbps`,
      desc: rate >= 256 ? 'MP3 High Bitrate Audio' : rate >= 160 ? 'MP3 Standard Stereo Audio' : 'MP3 Compact Audio',
      sizeBytes: estBytes,
      sizeText: formatSizeLabel(estBytes, true)
    };
  });

  const rawExtractor = info.extractor_key || info.extractor || '';
  const friendlyExtractor =
    !rawExtractor || /html5|generic/i.test(rawExtractor) ? cleanHost : rawExtractor;

  return {
    title: decodeHtmlEntities(String(info.title || humanizeUrlSlug(safeTargetUrl)).replace(/\s*\(\d+\)\s*$/, '').trim()),
    extractor: friendlyExtractor,
    uploader: info.uploader || info.channel || null,
    duration: formatDuration(durationSec) || 'HD Video',
    thumbnail: info.thumbnail || '',
    resolutions: cleanVideoFormats.map(v => v.resolution),
    videoFormats: cleanVideoFormats,
    audioFormats,
    streamsByRes,
    bestAudioUrl,
    bestAudioSize,
    bestAudioUa,
    finalPageUrl,
    cookieHeader: DEFAULT_AGE_COOKIES
  };
}

module.exports = {
  inspectViaYtDlp
};