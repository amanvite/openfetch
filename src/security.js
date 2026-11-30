const dns = require('dns').promises;
const net = require('net');
const fs = require('fs');
const path = require('path');

const PRIVATE_IP_BLOCKLIST = new net.BlockList();

[
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4]
].forEach(([addr, prefix]) => {
  PRIVATE_IP_BLOCKLIST.addSubnet(addr, prefix, 'ipv4');
});

[
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8]
].forEach(([addr, prefix]) => {
  PRIVATE_IP_BLOCKLIST.addSubnet(addr, prefix, 'ipv6');
});

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'metadata.google.internal',
  'metadata'
]);

function isBlockedIpAddress(rawIp) {
  if (!rawIp) return true;
  const ip = String(rawIp).trim().toLowerCase();

  if (net.isIPv4(ip)) {
    return PRIVATE_IP_BLOCKLIST.check(ip, 'ipv4');
  }

  if (net.isIPv6(ip)) {
    if (ip.startsWith('::ffff:')) {
      const suffix = ip.slice(7);
      if (net.isIPv4(suffix)) {
        return PRIVATE_IP_BLOCKLIST.check(suffix, 'ipv4');
      }
      const hexParts = suffix.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const mappedV4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
          return PRIVATE_IP_BLOCKLIST.check(mappedV4, 'ipv4');
        }
      }
      return true;
    }
    return PRIVATE_IP_BLOCKLIST.check(ip, 'ipv6');
  }

  return true;
}

async function isSafePublicUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || BLOCKED_HOSTNAMES.has(host) || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return false;
  }

  if (net.isIP(host)) {
    return !isBlockedIpAddress(host);
  }

  try {
    const records = await dns.lookup(host, { all: true, verbatim: true });
    if (!Array.isArray(records) || records.length === 0) return false;
    return records.every(rec => !isBlockedIpAddress(rec.address));
  } catch {
    return false;
  }
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function createRateLimiter({ windowMs = 60000, max = 20, message = 'Too many requests. Please wait a moment and try again.' } = {}) {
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

function createConcurrencyLimiter(maxConcurrent = 3, message = 'Server is busy handling other requests. Please retry in a few seconds.') {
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

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
}

function cleanupTempDir(tempDir, maxAgeMs = 30 * 60 * 1000) {
  if (!tempDir || !fs.existsSync(tempDir)) return;
  const now = Date.now();

  try {
    const entries = fs.readdirSync(tempDir);
    for (const name of entries) {
      if (/^(yt-dlp|ffmpeg)/i.test(name)) continue;
      if (!/^(vh_audio_|chrome_prof_)/i.test(name)) continue;

      const fullPath = path.join(tempDir, name);
      try {
        const stat = fs.statSync(fullPath);
        if (now - stat.mtimeMs > maxAgeMs) {
          fs.rmSync(fullPath, { recursive: true, force: true });
        }
      } catch {}
    }
  } catch {}
}

module.exports = {
  isBlockedIpAddress,
  isSafePublicUrl,
  createRateLimiter,
  createConcurrencyLimiter,
  securityHeaders,
  cleanupTempDir
};