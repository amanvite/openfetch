const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { Readable } = require('stream');
const {
  PORT,
  TEMP_DIR,
  BROWSER_UA,
  DEFAULT_AGE_COOKIES
} = require('../config');
const { LruCache } = require('../utils/cache');
const { normalizeInputUrl } = require('../utils/url');
const { sanitizeFilename } = require('../utils/format');
const { assertSafePublicUrl, buildContentDisposition } = require('../utils/security');
const {
  ensureYtDlpBinary,
  getLocalFfmpegPath,
  resolveViaPublicPlatformApis,
  convertViaCnvCx,
  inspectViaYtDlp,
  scrapePageDeep,
  inspectDirectFile,
  inspectPageAssets
} = require('./extractor.service');

const sessionCache = new LruCache(300, 30 * 60 * 1000);
const chunkProxyStore = new LruCache(500, 30 * 60 * 1000);
const totalBytesCache = new LruCache(500, 30 * 60 * 1000);

const IS_RENDER = Boolean(process.env.RENDER);
const FRONTEND_URL = String(process.env.FRONTEND_URL || 'https://openfetch.me').replace(/\/+$/, '');
const STREAM_WINDOW_BYTES = IS_RENDER ? 1 * 1024 * 1024 : 2 * 1024 * 1024;
const PREFETCH_AHEAD = IS_RENDER ? 1 : 2;

let activeDownloads = 0;

function getEngineStats() {
  return {
    cachedSessions: sessionCache.size(),
    activeDownloads
  };
}

function buildApologyRedirect(req) {
  const host = String(req?.headers?.host || '').toLowerCase();
  if (host.startsWith('localhost:') || host.startsWith('127.0.0.1:')) {
    return '/?apology=1';
  }
  return `${FRONTEND_URL}/?apology=1`;
}

/**
 * @param {any} data
 * @returns {data is import('../../types/openfetch').InspectResult}
 */
function isValidInspectionResult(data) {
  if (!data) return false;
  if (data.kind === 'file' && data.file?.directUrl) return true;
  if (
    data.kind === 'assets' &&
    ((Array.isArray(data.assets?.files) && data.assets.files.length > 0) ||
      (Array.isArray(data.assets?.images) && data.assets.images.length > 0))
  ) {
    return true;
  }
  return Array.isArray(data.videoFormats) && data.videoFormats.length > 0;
}

function clampResolution(raw) {
  const n = parseInt(String(raw || '720'), 10);
  if (!Number.isFinite(n)) return 720;
  return Math.min(4320, Math.max(144, n));
}

function clampBitrate(raw) {
  const n = parseInt(String(raw || '192'), 10);
  if (!Number.isFinite(n)) return 192;
  return Math.min(320, Math.max(64, n));
}

/**
 * @param {string} rawUrl
 * @param {boolean} [forceRefresh=false]
 * @returns {Promise<import('../../types/openfetch').InspectResult | null>}
 */
async function inspectMediaUrl(rawUrl, forceRefresh = false) {
  const targetUrl = await assertSafePublicUrl(normalizeInputUrl(rawUrl));

  if (!forceRefresh) {
    const cached = sessionCache.get(targetUrl);
    if (isValidInspectionResult(cached)) {
      return cached;
    }
  } else {
    sessionCache.delete(targetUrl);
  }

  try {
    const directFile = await inspectDirectFile(targetUrl);
    if (isValidInspectionResult(directFile)) {
      sessionCache.set(targetUrl, directFile);
      return directFile;
    }
  } catch (err) {
    console.error('[Tier 0 File Probe Error]:', err?.message || err);
  }

  try {
    const apiData = await resolveViaPublicPlatformApis(targetUrl);
    if (apiData && apiData.videoFormats?.length > 0) {
      sessionCache.set(targetUrl, apiData);
      return apiData;
    }
  } catch (err) {
    console.error('[Tier 1 Error]:', err?.message || err);
  }

  try {
    const ytData = await inspectViaYtDlp(targetUrl);
    if (ytData && ytData.videoFormats?.length > 0) {
      sessionCache.set(targetUrl, ytData);
      return ytData;
    }
  } catch (err) {
    console.error('[Tier 2 yt-dlp Error]:', err?.message || err);
  }

  try {
    const deepData = await scrapePageDeep(targetUrl);
    if (deepData && deepData.videoFormats?.length > 0) {
      sessionCache.set(targetUrl, deepData);
      return deepData;
    }
  } catch (err) {
    console.error('[Tier 3 Deep Scrape Error]:', err?.message || err);
  }

  try {
    const pageAssets = await inspectPageAssets(targetUrl);
    if (isValidInspectionResult(pageAssets)) {
      sessionCache.set(targetUrl, pageAssets);
      return pageAssets;
    }
  } catch (err) {
    console.error('[Tier 4 Page Assets Error]:', err?.message || err);
  }

  return null;
}

async function resolveUpstreamTotalBytes({ streamUrl, knownSize, userAgent, referer, cookies }) {
  const cachedInfo = totalBytesCache.get(streamUrl);
  if (cachedInfo) return cachedInfo;

  try {
    const parsed = new URL(streamUrl);
    const clen = parsed.searchParams.get('clen');
    if (clen && Number(clen) > 0) {
      const info = { totalBytes: Number(clen), supportsRanges: true };
      totalBytesCache.set(streamUrl, info);
      return info;
    }
  } catch {}

  if (knownSize && Number(knownSize) > 0) {
    const info = { totalBytes: Number(knownSize), supportsRanges: true };
    totalBytesCache.set(streamUrl, info);
    return info;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const safeStreamUrl = await assertSafePublicUrl(streamUrl);
    const isGoogleVideo = /googlevideo\.com/i.test(safeStreamUrl);
    const probe = await fetch(safeStreamUrl, {
      method: 'GET',
      headers: {
        'User-Agent': userAgent || BROWSER_UA,
        ...(!isGoogleVideo && referer ? { Referer: referer } : {}),
        ...(!isGoogleVideo && cookies ? { Cookie: cookies } : {}),
        Range: 'bytes=0-1'
      },
      redirect: 'follow',
      signal: controller.signal
    });
    clearTimeout(timer);

    const contentRange = probe.headers.get('content-range') || '';
    const m = contentRange.match(/\/(\d+)/);
    try { probe.body?.cancel?.(); } catch {}

    if (probe.status === 206 && m?.[1]) {
      const info = { totalBytes: Number(m[1]), supportsRanges: true };
      totalBytesCache.set(streamUrl, info);
      return info;
    }

    const len = Number(probe.headers.get('content-length') || 0);
    const info = { totalBytes: len > 0 ? len : 0, supportsRanges: probe.status === 206 };
    if (info.totalBytes > 0) totalBytesCache.set(streamUrl, info);
    return info;
  } catch {
    clearTimeout(timer);
    return { totalBytes: 0, supportsRanges: false };
  }
}

async function openRangeWindowResponse({ streamUrl, start, end, userAgent, referer, cookies }) {
  const safeStreamUrl = await assertSafePublicUrl(streamUrl);
  const isGoogleVideo = /googlevideo\.com/i.test(safeStreamUrl);

  for (let attempt = 0; attempt < 4; attempt++) {
    const controller = new AbortController();
    const connectTimer = setTimeout(() => controller.abort(), 15000);

    try {
      let targetHref = safeStreamUrl;
      const headers = {
        'User-Agent': userAgent || BROWSER_UA
      };

      if (isGoogleVideo) {
        const u = new URL(safeStreamUrl);
        u.searchParams.set('range', `${start}-${end}`);
        targetHref = u.href;
      } else {
        headers['Range'] = `bytes=${start}-${end}`;
        if (referer) headers['Referer'] = referer;
        if (cookies) headers['Cookie'] = cookies;
      }

      const res = await fetch(targetHref, {
        headers,
        redirect: 'follow',
        signal: controller.signal
      });

      clearTimeout(connectTimer);

      if ((!res.ok && res.status !== 206) || !res.body) {
        throw new Error(`HTTP ${res.status}`);
      }

      return res;
    } catch (err) {
      clearTimeout(connectTimer);
      if (attempt === 3) throw err;
      await new Promise(r => setTimeout(r, 200 * (attempt + 1)));
    }
  }
}

async function fetchRangeBuffer({ streamUrl, start, end, userAgent, referer, cookies }) {
  const res = await openRangeWindowResponse({ streamUrl, start, end, userAgent, referer, cookies });
  return Buffer.from(await res.arrayBuffer());
}

async function prestageAudioTrackToFile({ audioUrl, knownSize, userAgent, referer, cookies }) {
  const maxBytes = IS_RENDER ? 15 * 1024 * 1024 : 40 * 1024 * 1024;
  const { totalBytes } = await resolveUpstreamTotalBytes({
    streamUrl: audioUrl,
    knownSize,
    userAgent,
    referer,
    cookies
  });

  if (!totalBytes || totalBytes <= 0 || totalBytes > maxBytes) {
    return null;
  }

  const tempAudioPath = path.join(
    TEMP_DIR,
    `vh_audio_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.m4a`
  );

  const partSize = 1024 * 1024;
  const parts = [];
  for (let start = 0; start < totalBytes; start += partSize) {
    parts.push({
      index: parts.length,
      start,
      end: Math.min(start + partSize - 1, totalBytes - 1)
    });
  }

  const buffers = new Array(parts.length);
  const concurrency = IS_RENDER ? 2 : 4;
  let cursor = 0;

  async function worker() {
    while (cursor < parts.length) {
      const myIdx = cursor++;
      const part = parts[myIdx];
      buffers[part.index] = await fetchRangeBuffer({
        streamUrl: audioUrl,
        start: part.start,
        end: part.end,
        userAgent,
        referer,
        cookies
      });
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, parts.length) }, () => worker()));
  fs.writeFileSync(tempAudioPath, Buffer.concat(buffers));
  return tempAudioPath;
}

async function streamDirectPipeToResponse({
  streamUrl,
  userAgent,
  referer,
  cookies,
  req,
  res,
  attachmentFilename = null,
  mimeType = 'video/mp4',
  isHead = false
}) {
  const connectController = new AbortController();
  const connectTimer = setTimeout(() => connectController.abort(), 15000);

  try {
    const safeStreamUrl = await assertSafePublicUrl(streamUrl);
    const isGoogleVideo = /googlevideo\.com/i.test(safeStreamUrl);
    const headers = {
      'User-Agent': userAgent || BROWSER_UA,
      ...(!isGoogleVideo && referer ? { Referer: referer } : {}),
      ...(!isGoogleVideo && cookies ? { Cookie: cookies } : {})
    };
    if (req.headers?.range) {
      headers['Range'] = String(req.headers.range);
    }

    const upstream = await fetch(safeStreamUrl, {
      method: isHead ? 'HEAD' : 'GET',
      headers,
      redirect: 'follow',
      signal: connectController.signal
    });
    clearTimeout(connectTimer);

    const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
    if ((!upstream.ok && upstream.status !== 206) || contentType.includes('text/html')) {
      try { upstream.body?.cancel?.(); } catch {}
      return false;
    }

    if (upstream.status === 206) {
      res.status(206);
      const upstreamRange = upstream.headers.get('content-range');
      if (upstreamRange) res.setHeader('Content-Range', upstreamRange);
    }

    if (attachmentFilename) {
      res.setHeader('Content-Disposition', buildContentDisposition(attachmentFilename));
    }
    res.setHeader('Content-Type', mimeType);
    const acceptRanges = upstream.headers.get('accept-ranges');
    if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
    const exactLen = Number(upstream.headers.get('content-length') || 0);
    if (exactLen > 0) {
      res.setHeader('Content-Length', String(exactLen));
    }
    res.setHeader('Cache-Control', 'no-store');

    if (isHead || !upstream.body) {
      res.end();
      return true;
    }

    res.flushHeaders();

    const nodeStream = Readable.fromWeb(/** @type {any} */ (upstream.body));
    nodeStream.on('error', () => {
      if (!res.writableEnded) try { res.end(); } catch {}
    });
    res.on('close', () => {
      try { nodeStream.destroy(); } catch {}
    });

    nodeStream.pipe(res);
    return true;
  } catch {
    clearTimeout(connectTimer);
    return false;
  }
}

async function streamRangeWindowsToResponse({
  streamUrl,
  knownSize,
  userAgent,
  referer,
  cookies,
  req,
  res,
  attachmentFilename = null,
  mimeType = 'video/mp4',
  isHead = false
}) {
  const isGoogleVideo = /googlevideo\.com/i.test(streamUrl);

  if (IS_RENDER && !isGoogleVideo) {
    const piped = await streamDirectPipeToResponse({
      streamUrl,
      userAgent,
      referer,
      cookies,
      req,
      res,
      attachmentFilename,
      mimeType,
      isHead
    });
    if (piped) return true;
  }

  let clientClosed = false;
  res.on('close', () => {
    clientClosed = true;
  });

  const { totalBytes, supportsRanges } = await resolveUpstreamTotalBytes({
    streamUrl,
    knownSize,
    userAgent,
    referer,
    cookies
  });

  if (totalBytes > 0 && (supportsRanges || isGoogleVideo)) {
    let startByte = 0;
    let endByte = totalBytes - 1;
    const rangeHeader = req.headers?.range;

    if (rangeHeader) {
      const match = String(rangeHeader).match(/bytes=(\d+)-(\d*)/);
      if (match) {
        startByte = parseInt(match[1], 10);
        if (match[2]) {
          endByte = Math.min(parseInt(match[2], 10), totalBytes - 1);
        }
        res.status(206);
        res.setHeader('Content-Range', `bytes ${startByte}-${endByte}/${totalBytes}`);
      }
    }

    const contentLength = Math.max(0, endByte - startByte + 1);
    if (attachmentFilename) {
      res.setHeader('Content-Disposition', buildContentDisposition(attachmentFilename));
    }
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(contentLength));
    res.setHeader('Cache-Control', 'no-store');

    if (isHead) {
      res.end();
      return true;
    }

    res.flushHeaders();

    const prefetchQueue = new Map();
    const enqueuePrefetch = (winStart) => {
      if (clientClosed || winStart > endByte || prefetchQueue.has(winStart)) return;
      const winEnd = Math.min(winStart + STREAM_WINDOW_BYTES - 1, endByte);
      const promise = openRangeWindowResponse({
        streamUrl,
        start: winStart,
        end: winEnd,
        userAgent,
        referer,
        cookies
      }).catch(() => null);
      prefetchQueue.set(winStart, { end: winEnd, promise });
    };

    let cursor = startByte;

    try {
      while (cursor <= endByte && !clientClosed && !res.writableEnded) {
        for (let k = 0; k <= PREFETCH_AHEAD; k++) {
          enqueuePrefetch(cursor + k * STREAM_WINDOW_BYTES);
        }

        const entry = prefetchQueue.get(cursor);
        prefetchQueue.delete(cursor);

        const winEnd = Math.min(cursor + STREAM_WINDOW_BYTES - 1, endByte);
        const winRes =
          (entry ? await entry.promise : null) ||
          (await openRangeWindowResponse({
            streamUrl,
            start: cursor,
            end: winEnd,
            userAgent,
            referer,
            cookies
          }));

        if (!winRes || !winRes.body) break;

        let bytesReceivedInWindow = 0;
        for await (const packet of /** @type {any} */ (winRes.body)) {
          if (clientClosed || res.writableEnded) {
            try { winRes.body.cancel(); } catch {}
            break;
          }
          const buf = Buffer.from(packet);
          bytesReceivedInWindow += buf.length;
          const canContinue = res.write(buf);
          if (!canContinue) {
            await new Promise(resolve => res.once('drain', resolve));
          }
        }

        if (bytesReceivedInWindow <= 0) break;
        cursor += bytesReceivedInWindow;
      }
    } finally {
      for (const item of prefetchQueue.values()) {
        item.promise
          .then(r => {
            if (r?.body) {
              try { r.body.cancel(); } catch {}
            }
          })
          .catch(() => {});
      }
      prefetchQueue.clear();
    }

    if (!res.writableEnded) {
      res.end();
    }
    return true;
  }

  return streamDirectPipeToResponse({
    streamUrl,
    userAgent,
    referer,
    cookies,
    req,
    res,
    attachmentFilename,
    mimeType,
    isHead
  });
}

async function handleInternalChunkProxy(req, res, isHead = false) {
  const { token } = req.query || {};
  const meta = chunkProxyStore.get(token);
  if (!meta) {
    return res.status(404).end();
  }

  await streamRangeWindowsToResponse({
    streamUrl: meta.streamUrl,
    knownSize: meta.knownSize,
    userAgent: meta.userAgent,
    referer: meta.referer,
    cookies: meta.cookies,
    req,
    res,
    attachmentFilename: null,
    mimeType: 'application/octet-stream',
    isHead
  });
}

function registerChunkProxyToken(meta) {
  const token = `cp_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  chunkProxyStore.set(token, meta);
  return `http://127.0.0.1:${PORT}/api/chunk-proxy?token=${encodeURIComponent(token)}`;
}

/**
 * @returns {Promise<void>}
 */
function pipeProcessToResponse(proc, res, cleanFilename, mimeType, onCleanup = null) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let headersWritten = false;

    const cleanup = () => {
      try {
        proc.kill('SIGKILL');
      } catch {}
      if (typeof onCleanup === 'function') {
        try { onCleanup(); } catch {}
      }
    };

    res.on('close', () => {
      if (!res.writableEnded) {
        cleanup();
      }
    });

    res.on('error', () => cleanup());
    proc.stderr.on('data', () => {});

    proc.stdout.on('data', chunk => {
      if (!headersWritten && !res.headersSent) {
        headersWritten = true;
        res.setHeader('Content-Disposition', buildContentDisposition(cleanFilename));
        res.setHeader('Content-Type', mimeType);
        res.setHeader('Cache-Control', 'no-store');
      }
      if (!res.writableEnded) {
        const ok = res.write(chunk);
        if (!ok) {
          proc.stdout.pause();
          res.once('drain', () => {
            try { proc.stdout.resume(); } catch {}
          });
        }
      }
    });

    proc.stdout.on('error', () => cleanup());

    proc.on('error', err => {
      cleanup();
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    proc.on('close', code => {
      if (typeof onCleanup === 'function') {
        try { onCleanup(); } catch {}
      }
      if (!settled) {
        settled = true;
        if (headersWritten || code === 0) {
          if (!res.writableEnded) {
            try { res.end(); } catch {}
          }
          resolve(undefined);
        } else {
          reject(new Error(`Stream process exited with code ${code}`));
        }
      }
    });
  });
}

async function streamMediaToResponse({ url, title, type = 'mp4', resolution = '720', bitrate = '192', req, res }) {
  activeDownloads++;
  res.once('close', () => {
    activeDownloads = Math.max(0, activeDownloads - 1);
  });

  const safeType = String(type).toLowerCase() === 'mp3' ? 'mp3' : 'mp4';
  const targetResNum = clampResolution(resolution);
  const safeBitrate = clampBitrate(bitrate);
  const ext = safeType === 'mp3' ? 'mp3' : 'mp4';
  const suffix = safeType === 'mp3' ? `${safeBitrate}kbps` : `${targetResNum}p`;
  const cleanFilename = sanitizeFilename(title, suffix, ext);
  const mimeType = safeType === 'mp3' ? 'audio/mpeg' : 'video/mp4';

  const rawSession = sessionCache.get(url) || (await inspectMediaUrl(url));
  if (!rawSession || rawSession.kind === 'file' || rawSession.kind === 'assets') {
    return res.redirect(buildApologyRedirect(req));
  }

  /** @type {import('../../types/openfetch').VideoInspectResult} */
  const session = rawSession;

  if (session.provider === 'cnv_cx') {
    const converted = await convertViaCnvCx({
      videoId: session.videoId,
      url: session.finalPageUrl || url,
      type: safeType,
      resolution: targetResNum,
      bitrate: safeBitrate,
      preferredOrigin: session.cnvOrigin || null
    });

    if (!converted?.url) {
      return res.redirect(buildApologyRedirect(req));
    }

    let safeConvertedUrl;
    try {
      safeConvertedUrl = await assertSafePublicUrl(converted.url);
    } catch {
      return res.redirect(buildApologyRedirect(req));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);

    try {
      const upstream = await fetch(safeConvertedUrl, {
        headers: {
          'User-Agent': BROWSER_UA,
          ...(converted.origin ? { Referer: `${converted.origin}/` } : {})
        },
        redirect: 'follow',
        signal: controller.signal
      });
      clearTimeout(timer);

      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (!upstream.ok || !upstream.body || contentType.includes('text/html')) {
        return res.redirect(safeConvertedUrl);
      }

      res.setHeader('Content-Disposition', buildContentDisposition(cleanFilename));
      res.setHeader('Content-Type', mimeType);
      const exactLen = Number(upstream.headers.get('content-length') || 0);
      if (exactLen > 0) {
        res.setHeader('Content-Length', String(exactLen));
      }
      res.setHeader('Cache-Control', 'no-store');
      res.flushHeaders();

      const nodeStream = Readable.fromWeb(/** @type {any} */ (upstream.body));
      nodeStream.on('error', () => {
        if (!res.writableEnded) try { res.end(); } catch {}
      });
      res.on('close', () => {
        try { nodeStream.destroy(); } catch {}
      });

      nodeStream.pipe(res);
      return;
    } catch {
      clearTimeout(timer);
      return res.redirect(safeConvertedUrl);
    }
  }

  const refererToUse = session.finalPageUrl || url;
  const sessionCookies = session.cookieHeader || DEFAULT_AGE_COOKIES;
  const ffmpegBin = getLocalFfmpegPath();

  const streamsByRes = /** @type {Record<number, import('../../types/openfetch').StreamEntry>} */ (
    session.streamsByRes || {}
  );
  const availableRes = Object.keys(streamsByRes).map(Number).sort((a, b) => b - a);
  const chosenRes = availableRes.find(r => r <= targetResNum) || availableRes[0];
  const chosenStream = chosenRes ? streamsByRes[chosenRes] : null;

  const streamUa = chosenStream?.userAgent || BROWSER_UA;
  let ffmpegHeaders = `User-Agent: ${streamUa}\r\nReferer: ${refererToUse}\r\n`;
  if (sessionCookies) {
    ffmpegHeaders += `Cookie: ${sessionCookies}\r\n`;
  }

  if (safeType === 'mp3') {
    const audioSourceUrl =
      session.bestAudioUrl ||
      chosenStream?.progressiveUrl ||
      chosenStream?.hlsUrl ||
      chosenStream?.videoUrl;

    if (ffmpegBin && audioSourceUrl) {
      const isHlsAudio = /\.m3u8(\?|$)/i.test(audioSourceUrl);
      const inputAudioUrl = isHlsAudio
        ? audioSourceUrl
        : registerChunkProxyToken({
            streamUrl: audioSourceUrl,
            knownSize: session.bestAudioSize || chosenStream?.progressiveSize || null,
            userAgent: session.bestAudioUa || streamUa,
            referer: refererToUse,
            cookies: sessionCookies
          });

      try {
        const ffArgs = [
          '-loglevel', 'error',
          '-probesize', '512000',
          '-analyzeduration', '1000000'
        ];
        if (isHlsAudio) {
          ffArgs.push(
            '-reconnect', '1',
            '-reconnect_streamed', '1',
            '-reconnect_delay_max', '5',
            '-http_persistent', '1',
            '-multiple_requests', '1',
            '-headers', ffmpegHeaders
          );
        }
        ffArgs.push(
          '-i', inputAudioUrl,
          '-vn',
          '-acodec', 'libmp3lame',
          '-b:a', `${safeBitrate}k`,
          '-flush_packets', '1',
          '-f', 'mp3',
          'pipe:1'
        );

        const proc = spawn(ffmpegBin, ffArgs);
        await pipeProcessToResponse(proc, res, cleanFilename, 'audio/mpeg');
        return;
      } catch {}
    }
  }

  if (safeType !== 'mp3' && chosenStream?.progressiveUrl) {
    const pumped = await streamRangeWindowsToResponse({
      streamUrl: chosenStream.progressiveUrl,
      knownSize: chosenStream.progressiveSize,
      userAgent: streamUa,
      referer: refererToUse,
      cookies: sessionCookies,
      req,
      res,
      attachmentFilename: cleanFilename,
      mimeType: 'video/mp4'
    });
    if (pumped) return;
  }

  if (safeType !== 'mp3' && ffmpegBin && chosenStream) {
    if (chosenStream.videoUrl && session.bestAudioUrl && chosenStream.videoUrl !== session.bestAudioUrl) {
      let localAudioFile = null;
      try {
        localAudioFile = await prestageAudioTrackToFile({
          audioUrl: session.bestAudioUrl,
          knownSize: session.bestAudioSize || null,
          userAgent: session.bestAudioUa || streamUa,
          referer: refererToUse,
          cookies: sessionCookies
        });
      } catch {}

      const proxiedVideoUrl = registerChunkProxyToken({
        streamUrl: chosenStream.videoUrl,
        knownSize: chosenStream.videoSize || null,
        userAgent: streamUa,
        referer: refererToUse,
        cookies: sessionCookies
      });

      const audioInput =
        localAudioFile ||
        registerChunkProxyToken({
          streamUrl: session.bestAudioUrl,
          knownSize: session.bestAudioSize || null,
          userAgent: session.bestAudioUa || streamUa,
          referer: refererToUse,
          cookies: sessionCookies
        });

      const cleanupTempAudio = () => {
        if (localAudioFile && fs.existsSync(localAudioFile)) {
          fs.unlink(localAudioFile, () => {});
        }
      };

      const isWebmAudio = /mime=audio(?:%2F|\/)webm|\.webm(\?|$)/i.test(session.bestAudioUrl);
      const audioCodecArgs = isWebmAudio ? ['-c:a', 'aac', '-b:a', '128k'] : ['-c:a', 'copy'];

      try {
        const proc = spawn(ffmpegBin, [
          '-loglevel', 'error',
          '-probesize', '512000',
          '-analyzeduration', '1000000',
          '-i', proxiedVideoUrl,
          '-i', audioInput,
          '-map', '0:v:0',
          '-map', '1:a:0',
          '-c:v', 'copy',
          ...audioCodecArgs,
          '-frag_size', '131072',
          '-flush_packets', '1',
          '-f', 'mp4',
          '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
          'pipe:1'
        ]);
        await pipeProcessToResponse(proc, res, cleanFilename, 'video/mp4', cleanupTempAudio);
        return;
      } catch {
        cleanupTempAudio();
      }
    }

    const singleSource = chosenStream.hlsUrl || chosenStream.videoUrl;
    if (singleSource) {
      const isHls = /\.m3u8(\?|$)/i.test(singleSource);
      const inputUrl = isHls
        ? singleSource
        : registerChunkProxyToken({
            streamUrl: singleSource,
            knownSize: chosenStream.videoSize || null,
            userAgent: streamUa,
            referer: refererToUse,
            cookies: sessionCookies
          });

      try {
        const ffArgs = [
          '-loglevel', 'error',
          '-probesize', '512000',
          '-analyzeduration', '1000000'
        ];
        if (isHls) {
          ffArgs.push(
            '-reconnect', '1',
            '-reconnect_streamed', '1',
            '-reconnect_delay_max', '5',
            '-http_persistent', '1',
            '-multiple_requests', '1',
            '-headers', ffmpegHeaders
          );
        }
        ffArgs.push(
          '-i', inputUrl,
          '-c', 'copy'
        );
        if (isHls) {
          ffArgs.push('-bsf:a', 'aac_adtstoasc');
        }
        ffArgs.push(
          '-frag_size', '131072',
          '-flush_packets', '1',
          '-f', 'mp4',
          '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
          'pipe:1'
        );

        const proc = spawn(ffmpegBin, ffArgs);
        await pipeProcessToResponse(proc, res, cleanFilename, 'video/mp4');
        return;
      } catch {}
    }
  }

  const ytdlpCmd = await ensureYtDlpBinary();
  if (ytdlpCmd) {
    const candidateTarget = await assertSafePublicUrl(
      chosenStream?.hlsUrl ||
        chosenStream?.progressiveUrl ||
        chosenStream?.videoUrl ||
        (session.childPages || [])[0] ||
        url
    );

    const isYouTube = /youtube\.com|youtu\.be/i.test(url);
    const args = [
      '--no-playlist',
      '--no-part',
      '--no-warnings',
      '--no-check-certificates',
      '--geo-bypass',
      '--concurrent-fragments', IS_RENDER ? '4' : '16',
      '--buffer-size', '64K',
      '--http-chunk-size', IS_RENDER ? '2M' : '10M'
    ];

    if (!isYouTube) {
      args.push(
        '--referer', refererToUse,
        '--user-agent', BROWSER_UA
      );
    }

    args.push(
      '-f',
      safeType === 'mp3'
        ? 'bestaudio/best'
        : `best[height<=${targetResNum}][ext=mp4]/best[height<=${targetResNum}]/best`,
      '-o', '-',
      '--',
      candidateTarget
    );

    if (ffmpegBin) {
      args.unshift('--ffmpeg-location', ffmpegBin);
    }

    const proc = spawn(ytdlpCmd, args);
    await pipeProcessToResponse(proc, res, cleanFilename, mimeType);
    return;
  }

  if (!res.headersSent) {
    res.redirect(buildApologyRedirect(req));
  }
}

module.exports = {
  inspectMediaUrl,
  streamMediaToResponse,
  handleInternalChunkProxy,
  getEngineStats
};