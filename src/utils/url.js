const dns = require('dns').promises;
const net = require('net');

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

function normalizeInputUrl(rawInput) {
  if (!rawInput) return '';
  let trimmed = String(rawInput).trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `https://${trimmed}`;
  }
  const parsed = new URL(trimmed);
  if (!parsed.hostname || !parsed.hostname.includes('.')) {
    throw new Error('Invalid hostname');
  }
  return parsed.href;
}

function resolveAbsoluteUrl(maybeRelative, baseUrl) {
  if (!maybeRelative) return '';
  try {
    const trimmed = String(maybeRelative).trim();
    if (trimmed.startsWith('//')) {
      const parsedBase = new URL(baseUrl);
      return `${parsedBase.protocol}${trimmed}`;
    }
    return new URL(trimmed, baseUrl).href;
  } catch {
    return '';
  }
}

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
  if (
    !host ||
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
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

module.exports = {
  normalizeInputUrl,
  resolveAbsoluteUrl,
  isBlockedIpAddress,
  isSafePublicUrl
};