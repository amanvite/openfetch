const express = require('express');
const path = require('path');
const apiRoutes = require('./routes/api.routes');
const { securityHeaders } = require('./middleware/security');
const { notFoundApiHandler, errorHandler } = require('./middleware/error-handler');

const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const VENDOR_DIR = path.join(PUBLIC_DIR, 'vendor');

const DEFAULT_ALLOWED_ORIGINS = new Set([
  'https://openfetch.me',
  'https://www.openfetch.me',
  'http://localhost:3000',
  'http://127.0.0.1:3000'
]);

function isAllowedOrigin(origin) {
  if (!origin) return false;
  if (DEFAULT_ALLOWED_ORIGINS.has(origin)) return true;

  const extra = String(process.env.CORS_ORIGINS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (extra.includes(origin)) return true;

  // Restrict preview access strictly to OpenFetch deployments on Vercel.
  if (/^https:\/\/openfetch(?:-[a-z0-9-]+)?\.vercel\.app$/i.test(origin)) return true;
  return false;
}

function apiCors(req, res, next) {
  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  next();
}

function createApp() {
  const app = express();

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

  app.use('/api', apiCors, apiRoutes);
  app.use('/api', notFoundApiHandler);
  app.use(errorHandler);

  app.use((req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });

  return app;
}

module.exports = {
  createApp
};