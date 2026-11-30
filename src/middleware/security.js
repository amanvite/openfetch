const { normalizeInputUrl, isSafePublicUrl } = require('../utils/url');

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
}

function createRateLimiter({
  windowMs = 60000,
  max = 20,
  message = 'Too many requests. Please wait a moment and try again.'
} = {}) {
  const hits = new Map();

  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits.entries()) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }, Math.max(windowMs, 60000));

  if (typeof cleanup.unref === 'function') cleanup.unref();

  return (req, res, next) => {
    const now = Date.now();
    const key = getClientIp(req);
    let entry = hits.get(key);

    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }

    entry.count += 1;

    if (entry.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({ error: message });
    }

    next();
  };
}

function createConcurrencyLimiter(
  maxConcurrent = 3,
  message = 'Server is busy handling other requests. Please retry in a few seconds.'
) {
  let active = 0;

  return (req, res, next) => {
    if (active >= maxConcurrent) {
      return res.status(429).json({ error: message });
    }

    active += 1;
    let released = false;
    const release = () => {
      if (!released) {
        released = true;
        active = Math.max(0, active - 1);
      }
    };

    res.once('close', release);
    res.once('finish', release);
    next();
  };
}

function requireLocalLoopback(req, res, next) {
  const ip = req.socket?.remoteAddress || '';
  if (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') {
    return next();
  }
  return res.status(403).end();
}

function requireSafeTargetUrl({ onFail = 'json' } = {}) {
  const fail = (res, message) => {
    if (onFail === 'redirect') return res.redirect('/?apology=1');
    if (onFail === 'status') return res.status(400).end();
    return res.status(400).json({ error: message });
  };

  return async (req, res, next) => {
    const raw = req.body?.url || req.query?.url;
    if (!raw || !String(raw).trim()) {
      return fail(res, 'Please paste a video link.');
    }

    let normalizedUrl;
    try {
      normalizedUrl = normalizeInputUrl(raw);
    } catch {
      return fail(res, 'Please enter a valid website link (for example: youtube.com/watch?v=...).');
    }

    if (!(await isSafePublicUrl(normalizedUrl))) {
      return fail(res, 'Please enter a valid public video URL.');
    }

    req.safeTargetUrl = normalizedUrl;
    next();
  };
}

module.exports = {
  securityHeaders,
  createRateLimiter,
  createConcurrencyLimiter,
  requireLocalLoopback,
  requireSafeTargetUrl
};