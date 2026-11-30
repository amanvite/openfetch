function notFoundApiHandler(req, res) {
  res.status(404).json({ error: 'Endpoint not found.' });
}

function errorHandler(err, req, res, _next) {
  console.error('[Express Error]:', err?.message || err);
  if (!res.headersSent) {
    res.status(500).json({
      error: 'An unexpected server error occurred. Please try again.'
    });
  }
}

module.exports = {
  notFoundApiHandler,
  errorHandler
};