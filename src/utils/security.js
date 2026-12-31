const dns = require('dns').promises;
const net = require('net');

const MAX_URL_LENGTH = 2048;

const ALLOWED_ORIGINS = new Set([
  'https://openfetch.me',
  'https://www.openfetch.me',
  'http://localhost:3000',
  'http://127.0.0.1:3000'
]);

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'instance-data'
]);

class SecurityError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = 'SecurityError';
    this.statusCode = statusCode;
  }
}

function isPrivateIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIp(rawIp) {
  if (!rawIp || typeof rawIp !== 'string') return true;
  const cleaned = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const version = net.isIP(cleaned);

  if (version === 4) return isPrivateIpv4(cleaned);
  if (version !== 6) return true;

  if (cleaned === '::' || cleaned === '::1') return true;

  if (cleaned.startsWith('::ffff:')) {
    const mapped = cleaned.slice(7);
    if (net.isIP(mapped) === 4) return isPrivateIpv4(mapped);
    const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      return isPrivateIpv4(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`);
    }
    return true;
  }

  if (
    cleaned.startsWith('fc') ||
    cleaned.startsWith('fd') ||
    cleaned.startsWith('fe8') ||
    cleaned.startsWith('fe9') ||
    cleaned.startsWith('fea') ||
    cleaned.startsWith('feb') ||
    cleaned.startsWith('ff') ||
    cleaned.startsWith('2001:db8:') ||
    cleaned.startsWith('100::')
  ) {
    return true;
  }

  return false;
}

async function assertSafePublicUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new SecurityError('A valid URL is required.', 400);
  }

  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new SecurityError('Invalid or overly long URL.', 400);
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SecurityError('Malformed URL.', 400);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SecurityError('Only HTTP and HTTPS URLs are allowed.', 400);
  }

  if (parsed.username || parsed.password) {
    throw new SecurityError('Embedded credentials in URLs are not allowed.', 400);
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const bareHost = hostname.replace(/^\[|\]$/g, '');

  if (
    !bareHost ||
    BLOCKED_HOSTNAMES.has(bareHost) ||
    bareHost.endsWith('.localhost') ||
    bareHost.endsWith('.local') ||
    bareHost.endsWith('.internal')
  ) {
    throw new SecurityError('Access to internal or restricted hosts is blocked.', 403);
  }

  if (net.isIP(bareHost)) {
    if (isPrivateIp(bareHost)) {
      throw new SecurityError('Access to private IP addresses is blocked.', 403);
    }
    return parsed.toString();
  }

  let addresses;
  try {
    addresses = await dns.lookup(bareHost, { all: true, verbatim: true });
  } catch {
    throw new SecurityError('Could not resolve target hostname.', 400);
  }

  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new SecurityError('Could not resolve target hostname.', 400);
  }

  for (const entry of addresses) {
    if (isPrivateIp(entry.address)) {
      throw new SecurityError('Target resolves to a private network address.', 403);
    }
  }

  return parsed.toString();
}

/**
 * @param {string} targetUrl
 * @param {{ method?: string, headers?: Record<string, string>, timeoutMs?: number, maxRedirects?: number, signal?: AbortSignal }} [options]
 */
async function safeFetch(
  targetUrl,
  { method = 'GET', headers = {}, timeoutMs = 8000, maxRedirects = 5, signal = undefined } = {}
) {
  let currentUrl = await assertSafePublicUrl(targetUrl);
  let currentMethod = method;
  /** @type {Record<string, string>} */
  let currentHeaders = { ...headers };

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onParentAbort = () => controller.abort();

    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
      }
      signal.addEventListener('abort', onParentAbort, { once: true });
    }

    let response;
    try {
      response = await fetch(currentUrl, {
        method: currentMethod,
        headers: currentHeaders,
        redirect: 'manual',
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      try { response.body?.cancel?.(); } catch {}
      if (!location) {
        return { response, finalUrl: currentUrl };
      }
      if (hop === maxRedirects) {
        throw new SecurityError('Too many redirects.', 400);
      }

      const prevOrigin = new URL(currentUrl).origin;
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = await assertSafePublicUrl(nextUrl);

      if (response.status === 303 && currentMethod !== 'HEAD') {
        currentMethod = 'GET';
      }

      if (new URL(currentUrl).origin !== prevOrigin) {
        /** @type {Record<string, string>} */
        const cleanedHeaders = {};
        Object.entries(currentHeaders).forEach(([k, v]) => {
          if (!/^(cookie|authorization)$/i.test(k)) cleanedHeaders[k] = v;
        });
        currentHeaders = cleanedHeaders;
      }
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  throw new SecurityError('Too many redirects.', 400);
}

function sanitizeFilename(rawName, fallback = 'download') {
  const cleaned = String(rawName || '')
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, ' ')
    .replace(/\.\.+/g, '.')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 180);

  return cleaned || fallback;
}

function buildContentDisposition(rawName, fallback = 'download') {
  const safeName = sanitizeFilename(rawName, fallback);
  const asciiFallback = safeName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || fallback;
  const utf8Encoded = encodeURIComponent(safeName)
    .replace(/['()]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/\*/g, '%2A');
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${utf8Encoded}`;
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function createRateLimiter({ windowMs = 60000, max = 30, keyPrefix = 'global' } = {}) {
  const hits = new Map();

  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits.entries()) {
      if (now >= entry.resetAt) hits.delete(key);
    }
  }, Math.max(windowMs, 30000));
  if (typeof cleanup.unref === 'function') cleanup.unref();

  return (req, res, next) => {
    const now = Date.now();
    const key = `${keyPrefix}:${getClientIp(req)}`;
    let entry = hits.get(key);

    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }

    entry.count += 1;
    const remaining = Math.max(0, max - entry.count);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (entry.count > max) {
      const retrySec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      return res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.'
      });
    }

    return next();
  };
}

function createConcurrencyLimiter(maxConcurrent = 6) {
  let active = 0;

  return (req, res, next) => {
    if (active >= maxConcurrent) {
      res.setHeader('Retry-After', '3');
      return res.status(503).json({
        error: 'Server is busy processing other requests. Please try again shortly.'
      });
    }

    active += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      active = Math.max(0, active - 1);
    };

    res.once('finish', release);
    res.once('close', release);
    return next();
  };
}

function strictCorsMiddleware(req, res, next) {
  const origin = req.headers.origin;
  const hostOrigin = req.headers.host ? `${req.protocol}://${req.headers.host}` : '';

  if (origin && (ALLOWED_ORIGINS.has(origin) || origin === hostOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
  }

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  return next();
}

function securityHeadersMiddleware(req, res, next) {
  res.removeHeader('X-Powered-By');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  if (req.path.startsWith('/api/')) {
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  }

  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  return next();
}

module.exports = {
  MAX_URL_LENGTH,
  SecurityError,
  isPrivateIp,
  assertSafePublicUrl,
  safeFetch,
  sanitizeFilename,
  buildContentDisposition,
  createRateLimiter,
  createConcurrencyLimiter,
  strictCorsMiddleware,
  securityHeadersMiddleware
};