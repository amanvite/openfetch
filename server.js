const originalEmitWarning = process.emitWarning;
process.emitWarning = function (warning, ...args) {
  if (typeof warning === 'string' && warning.includes('NODE_TLS_REJECT_UNAUTHORIZED')) {
    return;
  }
  return originalEmitWarning.call(this, warning, ...args);
};
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

process.on('uncaughtException', err => {
  console.error('[OpenFetch Recoverable Exception]:', err?.message || err);
});

process.on('unhandledRejection', reason => {
  console.error('[OpenFetch Recoverable Rejection]:', reason?.message || reason);
});

const express = require('express');
const path = require('path');
const {
  PORT,
  TEMP_DIR,
  BROWSER_UA,
  BUILTIN_EXTRACTORS,
  normalizeInputUrl
} = require('./src/config');
const { initLocalBinaries } = require('./src/extractor');
const {
  inspectMediaUrl,
  streamMediaToResponse,
  handleInternalChunkProxy,
  getEngineStats
} = require('./src/downloader');
const {
  isSafePublicUrl,
  createRateLimiter,
  createConcurrencyLimiter,
  securityHeaders,
  cleanupTempDir
} = require('./src/security');

const app = express();
const PUBLIC_DIR = path.join(__dirname, 'public');
const VENDOR_DIR = path.join(PUBLIC_DIR, 'vendor');
const MAX_PROXY_IMAGE_BYTES = 10 * 1024 * 1024;

cleanupTempDir(TEMP_DIR, 20 * 60 * 1000);
const tempCleanupTimer = setInterval(() => {
  cleanupTempDir(TEMP_DIR, 20 * 60 * 1000);
}, 15 * 60 * 1000);
if (typeof tempCleanupTimer.unref === 'function') tempCleanupTimer.unref();

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(securityHeaders);
app.use(express.json({ limit: '2mb' }));

app.use('/vendor', express.static(VENDOR_DIR, {
  maxAge: '365d',
  immutable: true
}));

app.use(express.static(PUBLIC_DIR, {
  etag: true,
  maxAge: 0,
  setHeaders(res, filePath) {
    if (/\.(html|js|css)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    }
  }
}));

const infoLimiter = createRateLimiter({ windowMs: 60000, max: 15 });
const downloadLimiter = createRateLimiter({ windowMs: 60000, max: 20 });
const proxyLimiter = createRateLimiter({ windowMs: 60000, max: 60 });
const infoConcurrency = createConcurrencyLimiter(3);
const downloadConcurrency = createConcurrencyLimiter(3);

function requireLocalLoopback(req, res, next) {
  const ip = req.socket?.remoteAddress || '';
  if (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') {
    return next();
  }
  return res.status(403).end();
}

async function requireSafeTargetUrl(req, res, next) {
  const raw = req.body?.url || req.query?.url;
  if (!raw || !String(raw).trim()) {
    if (req.method === 'POST') {
      return res.status(400).json({ error: 'Please paste a video link.' });
    }
    if (req.path === '/api/download') {
      return res.redirect('/?apology=1');
    }
    return res.status(400).end();
  }

  let normalizedUrl;
  try {
    normalizedUrl = normalizeInputUrl(raw);
  } catch {
    if (req.method === 'POST') {
      return res.status(400).json({
        error: 'Please enter a valid website link (for example: youtube.com/watch?v=...).'
      });
    }
    if (req.path === '/api/download') {
      return res.redirect('/?apology=1');
    }
    return res.status(400).end();
  }

  if (!(await isSafePublicUrl(normalizedUrl))) {
    if (req.method === 'POST') {
      return res.status(400).json({ error: 'Please enter a valid public video URL.' });
    }
    if (req.path === '/api/download') {
      return res.redirect('/?apology=1');
    }
    return res.status(400).end();
  }

  req.safeTargetUrl = normalizedUrl;
  next();
}

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    name: 'OpenFetch',
    version: '10.1.0',
    runtime: 'local-node',
    uptimeSec: Math.round(process.uptime()),
    stats: getEngineStats()
  });
});

app.get('/api/extractors', (req, res) => {
  res.json({ extractors: BUILTIN_EXTRACTORS });
});

app.get('/api/proxy-image', proxyLimiter, requireSafeTargetUrl, async (req, res) => {
  try {
    const parsed = new URL(req.safeTargetUrl);
    let imgRes = await fetch(parsed.href, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Referer': parsed.origin + '/'
      },
      signal: AbortSignal.timeout(7000)
    });

    if (!imgRes.ok && parsed.hostname.includes('ytimg.com') && parsed.pathname.includes('maxresdefault')) {
      const fallbackThumb = parsed.href.replace('maxresdefault', 'hqdefault');
      imgRes = await fetch(fallbackThumb, {
        headers: { 'User-Agent': BROWSER_UA },
        signal: AbortSignal.timeout(7000)
      });
    }

    if (!imgRes.ok) return res.status(404).end();

    const contentType = (imgRes.headers.get('content-type') || '').toLowerCase();
    if (!contentType.startsWith('image/')) {
      try { imgRes.body?.cancel?.(); } catch {}
      return res.status(415).end();
    }

    const declaredLen = Number(imgRes.headers.get('content-length') || 0);
    if (declaredLen > MAX_PROXY_IMAGE_BYTES) {
      try { imgRes.body?.cancel?.(); } catch {}
      return res.status(413).end();
    }

    const buf = Buffer.from(await imgRes.arrayBuffer());
    if (buf.length > MAX_PROXY_IMAGE_BYTES) {
      return res.status(413).end();
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.send(buf);
  } catch {
    return res.status(404).end();
  }
});

app.head('/api/chunk-proxy', requireLocalLoopback, async (req, res) => {
  try {
    await handleInternalChunkProxy(req, res, true);
  } catch {
    if (!res.headersSent) res.status(502).end();
    else try { res.end(); } catch {}
  }
});

app.get('/api/chunk-proxy', requireLocalLoopback, async (req, res) => {
  try {
    await handleInternalChunkProxy(req, res, false);
  } catch {
    if (!res.headersSent) res.status(502).end();
    else try { res.end(); } catch {}
  }
});

app.post('/api/info', infoLimiter, infoConcurrency, requireSafeTargetUrl, async (req, res) => {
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

app.get('/api/download', downloadLimiter, downloadConcurrency, requireSafeTargetUrl, async (req, res) => {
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

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Endpoint not found.' });
});

app.use((err, req, res, _next) => {
  console.error('[Express Error]:', err?.message || err);
  if (!res.headersSent) {
    res.status(500).json({
      error: 'An unexpected server error occurred. Please try again.'
    });
  }
});

app.use((req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

initLocalBinaries();

const server = app.listen(PORT, () => {
  console.log(`OpenFetch v10.1 running at http://localhost:${PORT}`);
});

server.on('error', err => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Close the existing OpenFetch terminal or stop the process using port ${PORT}.`);
    process.exit(1);
  }
  console.error('[Server Error]:', err?.message || err);
});

server.timeout = 0;
server.requestTimeout = 0;
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

function shutdown() {
  clearInterval(tempCleanupTimer);
  cleanupTempDir(TEMP_DIR, 0);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);