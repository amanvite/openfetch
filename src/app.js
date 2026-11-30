const express = require('express');
const path = require('path');
const apiRoutes = require('./routes/api.routes');
const { securityHeaders } = require('./middleware/security');
const { notFoundApiHandler, errorHandler } = require('./middleware/error-handler');

const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const VENDOR_DIR = path.join(PUBLIC_DIR, 'vendor');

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

  app.use('/api', apiRoutes);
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