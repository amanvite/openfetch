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
const { proxyImageToResponse } = require('../services/image-proxy.service');
const { runMetaSearch, resolveItemFiles } = require('../services/search.service');

const router = express.Router();

const infoLimiter = createRateLimiter({ windowMs: 60000, max: 15 });
const downloadLimiter = createRateLimiter({ windowMs: 60000, max: 20 });
const proxyLimiter = createRateLimiter({ windowMs: 60000, max: 60 });
const searchLimiter = createRateLimiter({ windowMs: 60000, max: 30 });
const infoConcurrency = createConcurrencyLimiter(3);
const downloadConcurrency = createConcurrencyLimiter(3);

const ALLOWED_FILE_SOURCES = new Set(['archive', 'github', 'gitlab', 'fdroid', 'nasa']);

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

router.get('/search', searchLimiter, async (req, res) => {
  const { q = '', cat = 'auto', sort = 'relevance', page = '1' } = req.query || {};
  const trimmed = String(q).trim();

  if (!trimmed || trimmed.length > 200) {
    return res.status(400).json({ error: 'Please enter a valid search query.' });
  }

  try {
    const result = await runMetaSearch({
      query: trimmed,
      cat: String(cat).toLowerCase(),
      sort: String(sort).toLowerCase(),
      page: Number(page) || 1
    });
    return res.json(result);
  } catch (err) {
    console.error('[Meta-Search Error]:', err?.message || err);
    return res.status(502).json({ error: 'Search lookup failed. Please try again.' });
  }
});

router.get('/search/files', searchLimiter, async (req, res) => {
  const { source = '', id = '', cat = 'all', q = '' } = req.query || {};
  const cleanSource = String(source).toLowerCase();

  if (!ALLOWED_FILE_SOURCES.has(cleanSource) || !String(id).trim()) {
    return res.status(400).json({ error: 'Invalid file lookup request.' });
  }

  try {
    const files = await resolveItemFiles({
      source: cleanSource,
      id: String(id).trim(),
      cat: String(cat).toLowerCase(),
      query: String(q).trim()
    });
    return res.json({ files });
  } catch (err) {
    console.error('[Search Files Error]:', err?.message || err);
    return res.status(502).json({ error: 'Could not load files for this item.' });
  }
});

router.get('/proxy-image', proxyLimiter, requireSafeTargetUrl({ onFail: 'status' }), async (req, res) => {
  await proxyImageToResponse(req.safeTargetUrl, res);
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
  const normalizedUrl = req.safeTargetUrl;

  try {
    const info = await inspectMediaUrl(normalizedUrl, Boolean(forceRefresh));
    if (info && info.videoFormats?.length > 0) {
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
  } catch (err) {
    console.error('[Inspect Error]:', err.message);
  }

  return res.status(422).json({
    error:
      'We apologize, but OpenFetch could not find any downloadable video streams on this link. Please verify that the URL points directly to a public video.'
  });
});

router.get('/download', downloadLimiter, downloadConcurrency, requireSafeTargetUrl({ onFail: 'redirect' }), async (req, res) => {
  const { title = 'Video', type = 'mp4', resolution = '720', bitrate = '192' } = req.query || {};

  try {
    await streamMediaToResponse({
      url: req.safeTargetUrl,
      title,
      type,
      resolution,
      bitrate,
      req,
      res
    });
  } catch (err) {
    console.error('[Download Stream Error]:', err.message);
    if (!res.headersSent) {
      return res.redirect('/?apology=1');
    }
    try { res.end(); } catch {}
  }
});

module.exports = router;