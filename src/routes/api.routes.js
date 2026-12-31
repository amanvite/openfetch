const express = require('express');
const { APP_NAME, APP_VERSION } = require('../config');
const {
  createRateLimiter,
  createConcurrencyLimiter,
  requireLocalLoopback,
  requireSafeTargetUrl
} = require('../middleware/security');
const {
  inspectMediaUrl,
  streamMediaToResponse,
  handleInternalChunkProxy,
  getEngineStats
} = require('../services/downloader.service');
const {
  proxyImageToResponse,
  proxyFileDownloadToResponse
} = require('../services/image-proxy.service');

const router = express.Router();

const infoLimiter = createRateLimiter({ windowMs: 60000, max: 15 });
const downloadLimiter = createRateLimiter({ windowMs: 60000, max: 20 });
const fileDownloadLimiter = createRateLimiter({ windowMs: 60000, max: 25 });
const proxyLimiter = createRateLimiter({ windowMs: 60000, max: 60 });
const infoConcurrency = createConcurrencyLimiter(3);
const downloadConcurrency = createConcurrencyLimiter(3);

const FRONTEND_URL = String(process.env.FRONTEND_URL || 'https://openfetch.me').replace(/\/+$/, '');

function buildApologyRedirect(req) {
  const host = String(req.headers.host || '').toLowerCase();
  if (host.startsWith('localhost:') || host.startsWith('127.0.0.1:')) {
    return '/?apology=1';
  }
  return `${FRONTEND_URL}/?apology=1`;
}

router.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    name: APP_NAME,
    version: APP_VERSION,
    runtime: 'node',
    uptimeSec: Math.round(process.uptime()),
    stats: getEngineStats()
  });
});

router.get('/proxy-image', proxyLimiter, requireSafeTargetUrl({ onFail: 'status' }), async (req, res) => {
  await proxyImageToResponse(req['safeTargetUrl'], res);
});

router.get('/file-download', fileDownloadLimiter, requireSafeTargetUrl({ onFail: 'json' }), async (req, res) => {
  await proxyFileDownloadToResponse(req['safeTargetUrl'], req.query?.filename, res);
});

router.head('/chunk-proxy', requireLocalLoopback, async (req, res) => {
  try {
    await handleInternalChunkProxy(req, res, true);
  } catch {
    if (!res.headersSent) res.status(502).end();
    else try { res.end(); } catch {}
  }
});

router.get('/chunk-proxy', requireLocalLoopback, async (req, res) => {
  try {
    await handleInternalChunkProxy(req, res, false);
  } catch {
    if (!res.headersSent) res.status(502).end();
    else try { res.end(); } catch {}
  }
});

router.post('/info', infoLimiter, infoConcurrency, requireSafeTargetUrl({ onFail: 'json' }), async (req, res) => {
  const { forceRefresh = false } = req.body || {};
  const normalizedUrl = req['safeTargetUrl'];

  try {
    const info = await inspectMediaUrl(normalizedUrl, Boolean(forceRefresh));

    if (info) {
      if (info.kind === 'file') {
        if (info.file?.directUrl) {
          return res.json({
            kind: 'file',
            normalizedUrl: info.normalizedUrl || normalizedUrl,
            title: info.title,
            extractor: info.extractor,
            file: info.file
          });
        }
      } else if (info.kind === 'assets') {
        if (info.assets) {
          return res.json({
            kind: 'assets',
            normalizedUrl: info.normalizedUrl || normalizedUrl,
            title: info.title,
            extractor: info.extractor,
            assets: info.assets
          });
        }
      } else if (info.videoFormats?.length > 0) {
        return res.json({
          normalizedUrl,
          title: info.title,
          extractor: info.extractor,
          uploader: info.uploader || null,
          duration: info.duration,
          thumbnail: info.thumbnail,
          resolutions: info.resolutions,
          videoFormats: info.videoFormats,
          audioFormats: info.audioFormats
        });
      }
    }
  } catch (err) {
    console.error('[Inspect Error]:', err.message);
  }

  return res.status(422).json({
    error:
      'OpenFetch could not find any downloadable videos, files, or images on this link. Verify that the URL is publicly accessible.'
  });
});

router.get('/download', downloadLimiter, downloadConcurrency, requireSafeTargetUrl({ onFail: 'redirect' }), async (req, res) => {
  const { title = 'Video', type = 'mp4', resolution = '720', bitrate = '192' } = req.query || {};

  try {
    await streamMediaToResponse({
      url: req['safeTargetUrl'],
      title: String(title),
      type: String(type),
      resolution: String(resolution),
      bitrate: String(bitrate),
      req,
      res
    });
  } catch (err) {
    console.error('[Download Stream Error]:', err.message);
    if (!res.headersSent) {
      return res.redirect(buildApologyRedirect(req));
    }
    try { res.end(); } catch {}
  }
});

module.exports = router;