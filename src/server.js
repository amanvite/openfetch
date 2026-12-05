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

const { PORT, APP_NAME, APP_VERSION, TEMP_DIR } = require('./config');
const { createApp } = require('./app');
const { initLocalBinaries } = require('./services/binaries.service');
const { cleanupTempDir } = require('./utils/temp');

cleanupTempDir(TEMP_DIR, 20 * 60 * 1000);
const tempCleanupTimer = setInterval(() => {
  cleanupTempDir(TEMP_DIR, 20 * 60 * 1000);
}, 15 * 60 * 1000);
if (typeof tempCleanupTimer.unref === 'function') tempCleanupTimer.unref();

initLocalBinaries();

const app = createApp();
const server = app.listen(PORT, () => {
  console.log(`${APP_NAME} v${APP_VERSION} running at http://localhost:${PORT}`);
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