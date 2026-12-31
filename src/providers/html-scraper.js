const path = require('path');
const fs = require('fs');
const net = require('net');
const { spawn } = require('child_process');
const {
  TEMP_DIR,
  BROWSER_UA,
  DEFAULT_AGE_COOKIES,
  MIN_VALID_VIDEO_BYTES
} = require('../config');
const {
  snapToStandardResolution,
  formatBytes,
  formatDuration,
  decodeHtmlEntities,
  humanizeUrlSlug
} = require('../utils/format');
const { resolveAbsoluteUrl } = require('../utils/url');
const {
  isPreviewOrJunkUrl,
  probeStreamSize,
  measureHlsDuration,
  parseHlsMasterManifest,
  buildStreamsByRes
} = require('./stream-utils');
const { inspectViaYtDlp } = require('./ytdlp');

function parseDurationValue(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  const str = String(raw).trim();
  if (!str) return null;
  if (/^\d+(?:\.\d+)?$/.test(str)) {
    const sec = Math.round(parseFloat(str));
    return sec > 0 ? sec : null;
  }
  const isoMatch = str.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i);
  if (isoMatch && (isoMatch[1] || isoMatch[2] || isoMatch[3])) {
    const total =
      Number(isoMatch[1] || 0) * 3600 +
      Number(isoMatch[2] || 0) * 60 +
      Number(isoMatch[3] || 0);
    return total > 0 ? total : null;
  }
  const clockMatch = str.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (clockMatch) {
    const total = clockMatch[3]
      ? Number(clockMatch[1]) * 3600 + Number(clockMatch[2]) * 60 + Number(clockMatch[3])
      : Number(clockMatch[1]) * 60 + Number(clockMatch[2]);
    return total > 0 ? total : null;
  }
  return null;
}

function extractBalancedJsonObject(rawText, markerPattern) {
  if (!rawText) return null;
  const match = rawText.match(markerPattern);
  if (!match || match.index === undefined) return null;

  const startSearch = match.index + match[0].length;
  const braceStart = rawText.indexOf('{', startSearch);
  if (braceStart === -1 || braceStart - startSearch > 80) return null;

  let depth = 0;
  let inString = false;
  let quoteChar = '';
  let escaped = false;

  for (let i = braceStart; i < rawText.length; i++) {
    const ch = rawText[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quoteChar) {
        inString = false;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      inString = true;
      quoteChar = ch;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const jsonSlice = rawText.slice(braceStart, i + 1);
        try {
          return JSON.parse(jsonSlice);
        } catch {
          return null;
        }
      }
    }
  }

  return null;
}

function extractJsonLdVideoObjects(rawHtml) {
  const results = [];
  if (!rawHtml) return results;
  const ldRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = ldRegex.exec(rawHtml)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const list = Array.isArray(parsed) ? parsed : [parsed];
      list.forEach(item => {
        if (!item) return;
        if (item['@type'] === 'VideoObject') {
          results.push(item);
        } else if (Array.isArray(item['@graph'])) {
          item['@graph'].forEach(g => {
            if (g && g['@type'] === 'VideoObject') results.push(g);
          });
        }
      });
    } catch {}
  }
  return results;
}

function stripHoverPreviewTags(rawHtml) {
  if (!rawHtml) return '';
  return rawHtml.replace(
    /<(?:video|source)[^>]*(?:data-preview|data-trailer|onmouseover|onmouseenter)[^>]*>/gi,
    ''
  );
}

function unpackDeanEdwards(html) {
  let unpackedChunks = '';
  const packedRegex = /eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]*?\}\(\s*'([\s\S]*?)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*'([\s\S]*?)'\.split\('\|'\)/gi;
  let match;
  while ((match = packedRegex.exec(html)) !== null) {
    try {
      let payload = match[1];
      const radix = parseInt(match[2], 10);
      let count = parseInt(match[3], 10);
      const symtab = match[4].split('|');

      const encodeBase = (num) => {
        const chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
        if (num < radix) {
          return num < 36 ? num.toString(36) : chars[num];
        }
        return encodeBase(Math.floor(num / radix)) + encodeBase(num % radix);
      };

      while (count--) {
        if (symtab[count]) {
          const token = encodeBase(count);
          payload = payload.replace(new RegExp(`\\b${token}\\b`, 'g'), symtab[count]);
        }
      }
      unpackedChunks += '\n' + payload;
    } catch {}
  }
  return unpackedChunks;
}

function decodeInlineBase64Urls(text) {
  let decodedExtras = '';
  const b64Regex = /(?:atob|base64_decode)\(\s*['"]([A-Za-z0-9+/=]{16,})['"]\s*\)/gi;
  let m;
  while ((m = b64Regex.exec(text)) !== null) {
    try {
      const dec = Buffer.from(m[1], 'base64').toString('utf8');
      if (/https?:\/\/|\/\/|\.mp4|\.m3u8|\/get_file\/|\/embed\/|\/video/i.test(dec)) {
        decodedExtras += '\n' + dec;
      }
    } catch {}
  }
  return decodedExtras;
}

function decodeKvsUrl(rawUrl, licenseCode) {
  if (!rawUrl) return '';
  if (!rawUrl.startsWith('function/0/')) return rawUrl;

  const realUrl = rawUrl.slice('function/0/'.length);
  if (!licenseCode) return realUrl;

  try {
    const cleanLicense = String(licenseCode).replace(/^\$/, '');
    let c = '';
    for (let i = 0; i < cleanLicense.length; i++) {
      c += cleanLicense[i] === '0' ? '1' : cleanLicense[i];
    }

    const s = Math.floor(c.length / 2);
    const k1 = parseInt(c.substring(0, s + 1), 10);
    const k2 = parseInt(c.substring(s), 10);
    const diff = Math.abs(k2 - k1) * 4;
    const diffStr = String(diff);
    const iLen = s + 1;

    const swapTable = [];
    for (let g = 0; g < iLen; g++) {
      for (let h = 1; h <= 4; h++) {
        const d1 = parseInt(cleanLicense[g + h - 1], 10) || 0;
        const d2 = parseInt(diffStr[g % diffStr.length], 10) || 0;
        let sum = d1 + d2;
        if (sum >= 10) sum -= 10;
        swapTable.push(sum);
      }
    }

    const urlParts = realUrl.split('/');
    const tokenIdx = urlParts.findIndex(seg => /^[0-9a-f]{32}/i.test(seg));
    if (tokenIdx === -1) return realUrl;

    const origSeg = urlParts[tokenIdx];
    const hashChars = origSeg.slice(0, 32).split('');
    for (let k = 31; k >= 0; k--) {
      const swapPos = (k + (swapTable[k] || 0)) % 32;
      const tmp = hashChars[k];
      hashChars[k] = hashChars[swapPos];
      hashChars[swapPos] = tmp;
    }

    urlParts[tokenIdx] = hashChars.join('') + origSeg.slice(32);
    return urlParts.join('/');
  } catch {
    return realUrl;
  }
}

function extractStreamsFromHtml(rawHtml, baseUrl, directStreams = {}, hlsStreams = [], trustedStreams = new Set()) {
  const cleanedHtml = stripHoverPreviewTags(rawHtml);
  const unpacked = unpackDeanEdwards(cleanedHtml);
  const b64Decoded = decodeInlineBase64Urls(cleanedHtml + '\n' + unpacked);
  const combined = cleanedHtml + '\n' + unpacked + '\n' + b64Decoded;

  const unescaped = combined
    .replace(/\\x([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u0026/gi, '&')
    .replace(/\\u002f/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&');

  let urlDecodedExtras = '';
  const encodedUrlRegex = /https?%3A%2F%2F[^\s"'<>\\&]+/gi;
  let encMatch;
  while ((encMatch = encodedUrlRegex.exec(unescaped)) !== null) {
    try {
      urlDecodedExtras += '\n' + decodeURIComponent(encMatch[0]);
    } catch {}
  }

  const fullText = unescaped + '\n' + urlDecodedExtras;

  const ldVideos = extractJsonLdVideoObjects(rawHtml);
  ldVideos.forEach(obj => {
    const u = resolveAbsoluteUrl(obj.contentUrl || '', baseUrl);
    if (u && /^https?:\/\//i.test(u)) {
      if (/\.m3u8(\?|$)/i.test(u)) {
        hlsStreams.push(u);
      } else if (!isPreviewOrJunkUrl(u)) {
        const resHit = u.match(/[_/-](2160|1440|1080|720|480|360|240)p?\b/i);
        const r = resHit ? Number(resHit[1]) : 720;
        directStreams[r] = u;
        trustedStreams.add(u);
      }
    }
  });

  const initialsObj =
    extractBalancedJsonObject(rawHtml, /window\.initials\s*=/i) ||
    extractBalancedJsonObject(rawHtml, /window\.xplayerSettings\s*=/i);

  if (initialsObj) {
    const xpSources = initialsObj?.xplayerSettings?.sources || initialsObj?.sources || {};
    const standardObj = xpSources?.standard || {};
    const hlsObj = xpSources?.hls || {};

    const mp4Candidates = [
      standardObj.h264,
      standardObj.mp4,
      standardObj.av1,
      initialsObj?.videoModel?.sources?.mp4,
      initialsObj?.videoEntity?.sources?.mp4
    ].filter(Boolean);

    mp4Candidates.forEach(srcGroup => {
      if (Array.isArray(srcGroup)) {
        srcGroup.forEach(item => {
          const u = item?.url || item?.fallback;
          const q = snapToStandardResolution(parseInt(String(item?.quality || item?.label || '720'), 10)) || 720;
          if (!u) return;
          const abs = resolveAbsoluteUrl(u, baseUrl);
          if (/\.m3u8(\?|$)/i.test(abs)) {
            hlsStreams.push(abs);
          } else if (/^https?:\/\//i.test(abs)) {
            directStreams[q] = abs;
            trustedStreams.add(abs);
          }
        });
      } else if (typeof srcGroup === 'object') {
        Object.entries(srcGroup).forEach(([k, val]) => {
          const u = typeof val === 'string' ? val : val?.url || val?.fallback;
          const q = snapToStandardResolution(parseInt(k, 10)) || 720;
          if (!u) return;
          const abs = resolveAbsoluteUrl(u, baseUrl);
          if (/\.m3u8(\?|$)/i.test(abs)) {
            hlsStreams.push(abs);
          } else if (/^https?:\/\//i.test(abs)) {
            directStreams[q] = abs;
            trustedStreams.add(abs);
          }
        });
      }
    });

    if (hlsObj && typeof hlsObj === 'object') {
      Object.values(hlsObj).forEach(entry => {
        const u = typeof entry === 'string' ? entry : entry?.url || entry?.fallback;
        if (u) hlsStreams.push(resolveAbsoluteUrl(u, baseUrl));
      });
    }
  }

  const metaStreamRegex = /<meta[^>]+(?:property|name)=["'](?:og:video|og:video:url|og:video:secure_url|twitter:player:stream)["'][^>]+content=["']([^"']+)["']/gi;
  let metaMatch;
  while ((metaMatch = metaStreamRegex.exec(fullText)) !== null) {
    const mUrl = resolveAbsoluteUrl(metaMatch[1].trim(), baseUrl);
    if (mUrl && /^https?:\/\//i.test(mUrl) && !/\.(swf|html|php)(\?|$)/i.test(mUrl)) {
      if (/\.m3u8(\?|$)/i.test(mUrl)) hlsStreams.push(mUrl);
      else if (!isPreviewOrJunkUrl(mUrl) && !directStreams[720]) directStreams[720] = mUrl;
    }
  }

  const preloadVideoRegex = /<link[^>]+as=["'](?:video|fetch)["'][^>]+href=["']([^"']+)["']/gi;
  let plMatch;
  while ((plMatch = preloadVideoRegex.exec(fullText)) !== null) {
    const pUrl = resolveAbsoluteUrl(plMatch[1].trim(), baseUrl);
    if (pUrl && /^https?:\/\//i.test(pUrl)) {
      if (/\.m3u8(\?|$)/i.test(pUrl)) hlsStreams.push(pUrl);
      else if (/\.(mp4|webm)(\?|$)/i.test(pUrl) && !isPreviewOrJunkUrl(pUrl) && !directStreams[720]) {
        directStreams[720] = pUrl;
      }
    }
  }

  const xvHigh = fullText.match(/setVideoUrlHigh\(\s*['"]([^'"]+)['"]\s*\)/i);
  const xvLow = fullText.match(/setVideoUrlLow\(\s*['"]([^'"]+)['"]\s*\)/i);
  const xvHls = fullText.match(/setVideoHLS\(\s*['"]([^'"]+)['"]\s*\)/i);
  if (xvHigh?.[1]) {
    const u = resolveAbsoluteUrl(xvHigh[1], baseUrl);
    directStreams[720] = u;
    trustedStreams.add(u);
  }
  if (xvLow?.[1]) {
    const u = resolveAbsoluteUrl(xvLow[1], baseUrl);
    directStreams[360] = u;
    trustedStreams.add(u);
  }
  if (xvHls?.[1]) hlsStreams.push(resolveAbsoluteUrl(xvHls[1], baseUrl));

  const mediaDefRegex = /"videoUrl"\s*:\s*"([^"]+)"\s*,\s*"quality"\s*:\s*"?(\d{3,4})"?/gi;
  let mdMatch;
  while ((mdMatch = mediaDefRegex.exec(fullText)) !== null) {
    const vUrl = resolveAbsoluteUrl(mdMatch[1], baseUrl);
    const q = snapToStandardResolution(mdMatch[2]);
    if (vUrl && q && /^https?:\/\//i.test(vUrl)) {
      if (/\.m3u8/i.test(vUrl)) hlsStreams.push(vUrl);
      else if (!isPreviewOrJunkUrl(vUrl)) {
        directStreams[q] = vUrl;
        trustedStreams.add(vUrl);
      }
    }
  }

  ['2160p', '1440p', '1080p', '720p', '480p', '360p', '240p'].forEach(qKey => {
    const sbMatch = fullText.match(new RegExp(`['"]?${qKey}['"]?\\s*:\\s*\\[\\s*['"]([^'"]+)['"]`, 'i'));
    if (sbMatch?.[1]) {
      const abs = resolveAbsoluteUrl(sbMatch[1], baseUrl);
      const h = parseInt(qKey, 10);
      if (/\.m3u8/i.test(abs)) hlsStreams.push(abs);
      else if (/^https?:\/\//i.test(abs) && !isPreviewOrJunkUrl(abs)) {
        directStreams[h] = abs;
        trustedStreams.add(abs);
      }
    }
  });

  const licenseMatch = fullText.match(/license_code\s*:\s*['"]([^'"]+)['"]/i);
  const licenseCode = licenseMatch ? licenseMatch[1] : '';

  const kvsKeys = [
    { key: 'video_url', defaultRes: 720, textKey: 'video_url_text' },
    { key: 'video_alt_url', defaultRes: 1080, textKey: 'video_alt_url_text' },
    { key: 'video_alt_url2', defaultRes: 1080, textKey: 'video_alt_url2_text' },
    { key: 'video_alt_url3', defaultRes: 2160, textKey: 'video_alt_url3_text' }
  ];

  kvsKeys.forEach(({ key, defaultRes, textKey }) => {
    const valMatch = fullText.match(new RegExp(`${key}\\s*:\\s*['"]([^'"]+)['"]`, 'i'));
    if (valMatch && valMatch[1]) {
      const decoded = decodeKvsUrl(valMatch[1], licenseCode);
      const absUrl = resolveAbsoluteUrl(decoded, baseUrl);
      if (absUrl && /^https?:\/\//i.test(absUrl) && !isPreviewOrJunkUrl(absUrl)) {
        const textMatch = fullText.match(new RegExp(`${textKey}\\s*:\\s*['"]([^'"]+)['"]`, 'i'));
        const resMatch =
          (textMatch && textMatch[1].match(/(2160|1440|1080|720|480|360|240)/)) ||
          absUrl.match(/[_/-](2160|1440|1080|720|480|360|240)p?\b/i);
        const res = resMatch ? Number(resMatch[1]) : defaultRes;
        directStreams[res] = absUrl;
        trustedStreams.add(absUrl);
      }
    }
  });

  const html5VideoTagRegex = /<(?:video|source)[^>]+(?:src|data-src|data-video|data-mp4)=["']([^"']+)["'][^>]*>/gi;
  let vMatch;
  while ((vMatch = html5VideoTagRegex.exec(fullText)) !== null) {
    const rawTag = vMatch[0];
    if (/data-preview|mouseover/i.test(rawTag)) continue;
    const rawSrc = vMatch[1].trim();
    if (!rawSrc || rawSrc.startsWith('blob:') || rawSrc.startsWith('data:') || rawSrc === '#') continue;
    const srcUrl = resolveAbsoluteUrl(rawSrc, baseUrl);
    if (!/^https?:\/\//i.test(srcUrl)) continue;

    if (/\.m3u8(\?|$)/i.test(srcUrl)) {
      hlsStreams.push(srcUrl);
      continue;
    }

    if (isPreviewOrJunkUrl(srcUrl)) continue;

    const labelMatch =
      rawTag.match(/(?:label|title|res|data-res|size)=["']?(2160|1440|1080|720|480|360|240|144)p?/i) ||
      srcUrl.match(/[_/-](2160|1440|1080|720|480|360|240|144)p?\b/i);
    const res = labelMatch ? Number(labelMatch[1]) : !directStreams[720] ? 720 : 480;
    if (!directStreams[res]) {
      directStreams[res] = srcUrl;
    }
  }

  const playerPropRegex = /(?:__fileurl|file|video_url|mp4_url|stream_url|contentUrl|hq_video_file|normal_video_file)\s*[:=]\s*['"]((?:https?:)?\/\/[^'"\s<>]+|\/[^'"\s<>]+)['"]/gi;
  let pMatch;
  while ((pMatch = playerPropRegex.exec(fullText)) !== null) {
    const candidate = resolveAbsoluteUrl(pMatch[1], baseUrl);
    if (!candidate || !/^https?:\/\//i.test(candidate)) continue;

    if (/\.m3u8(\?|$)/i.test(candidate)) {
      hlsStreams.push(candidate);
    } else if (!isPreviewOrJunkUrl(candidate) && (/\.(mp4|webm|m4v|mov)(\?|$)|\/get_file\/|\/stream\/|\/mp4\/|\/video/i.test(candidate))) {
      const resHit = candidate.match(/[_/-](2160|1440|1080|720|480|360|240|144)p?\b/i);
      const resKey = resHit ? Number(resHit[1]) : !directStreams[720] ? 720 : 480;
      if (!directStreams[resKey]) {
        directStreams[resKey] = candidate;
      }
    }
  }

  const m3u8Regex = /(?:https?:)?\/\/[^\s"'<>\\]+\.m3u8(?:\?[^\s"'<>\\]+)?/gi;
  let hMatch;
  while ((hMatch = m3u8Regex.exec(fullText)) !== null) {
    hlsStreams.push(resolveAbsoluteUrl(hMatch[0], baseUrl));
  }

  const directUrlRegex = /(?:https?:)?\/\/[^\s"'<>\\]+?(?:\.(?:mp4|webm|m4v)(?:\?[^\s"'<>\\]*)?|\/get_file\/[^\s"'<>\\]+)/gi;
  let uMatch;
  while ((uMatch = directUrlRegex.exec(fullText)) !== null) {
    const candidate = resolveAbsoluteUrl(uMatch[0].replace(/['",;)+]+$/, ''), baseUrl);
    if (!candidate || isPreviewOrJunkUrl(candidate)) continue;
    const resHit = candidate.match(/[_/-](2160|1440|1080|720|480|360|240|144)p?\b/i);
    const resKey = resHit ? Number(resHit[1]) : !directStreams[720] ? 720 : 480;
    if (!directStreams[resKey]) {
      directStreams[resKey] = candidate;
    }
  }

  return { directStreams, hlsStreams };
}

function findChildMediaPages(html, baseUrl) {
  const candidates = [];

  try {
    const parsed = new URL(baseUrl);
    const idMatch = parsed.pathname.match(/\/(?:video|videos|watch|v|movie|clip|look)s?\/(\d{4,12})\b/i);
    if (idMatch?.[1]) {
      candidates.push(`${parsed.origin}/embed/${idMatch[1]}`);
    }
  } catch {}

  const metaRefresh = html.match(/<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*url=([^"'\s>]+)/i);
  if (metaRefresh?.[1]) {
    candidates.push(resolveAbsoluteUrl(metaRefresh[1], baseUrl));
  }

  const locRedirect = html.match(/(?:window\.)?location(?:\.href|\.replace)?\s*(?:=|\()\s*['"]([^'"]+)['"]/i);
  if (locRedirect?.[1] && !locRedirect[1].startsWith('#') && !locRedirect[1].startsWith('javascript:')) {
    candidates.push(resolveAbsoluteUrl(locRedirect[1], baseUrl));
  }

  const iframeRegex = /<(?:iframe|embed|frame)[^>]+(?:src|data-src)=["']([^"']+)["'][^>]*>/gi;
  let iMatch;
  while ((iMatch = iframeRegex.exec(html)) !== null) {
    const src = iMatch[1];
    if (/ads|banner|doubleclick|exoclick|juicyads|traffic|chat|magsrv|realsrv|syndication|captcha|google|stripchat|chaturbate|bongacams|livejasmin/i.test(src)) {
      continue;
    }
    const abs = resolveAbsoluteUrl(src, baseUrl);
    if (abs && /^https?:\/\//i.test(abs)) {
      candidates.push(abs);
    }
  }

  return [...new Set(candidates)].slice(0, 5);
}

function findLocalBrowserExecutable() {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
        ]
      : [
          '/usr/bin/google-chrome',
          '/usr/bin/chromium-browser',
          '/usr/bin/chromium',
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
        ];

  return candidates.find(p => p && fs.existsSync(p)) || null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function inspectViaHeadlessBrowser(targetUrl) {
  const browserBin = findLocalBrowserExecutable();
  if (!browserBin) return null;

  let proc = null;
  const profileDir = path.join(TEMP_DIR, `chrome_prof_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);

  try {
    const port = await getFreePort();
    const args = [
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      '--headless=new',
      '--disable-gpu',
      '--mute-audio',
      '--no-first-run',
      '--no-default-browser-check',
      '--ignore-certificate-errors',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-blink-features=AutomationControlled',
      `--user-agent=${BROWSER_UA}`,
      targetUrl
    ];

    proc = spawn(browserBin, args, { stdio: 'ignore' });

    let wsUrl = null;
    for (let attempt = 0; attempt < 15; attempt++) {
      await new Promise(r => setTimeout(r, 300));
      try {
        const listRes = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(1000) });
        if (listRes.ok) {
          const targets = /** @type {any[]} */ (await listRes.json());
          const pageTarget = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
          if (pageTarget) {
            wsUrl = pageTarget.webSocketDebuggerUrl;
            break;
          }
        }
      } catch {}
    }

    if (!wsUrl || typeof WebSocket === 'undefined') {
      return null;
    }

    const capturedDirect = {};
    const capturedHls = new Set();
    let domResult = null;

    await new Promise(resolve => {
      const ws = new WebSocket(wsUrl);
      let msgId = 1;

      const sendCmd = (method, params = {}) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ id: msgId++, method, params }));
        }
      };

      const finish = () => {
        try { ws.close(); } catch {}
        resolve(undefined);
      };

      const timeout = setTimeout(finish, 7500);

      ws.addEventListener('open', () => {
        sendCmd('Network.enable');
        sendCmd('Page.enable');

        setTimeout(() => {
          const jsExpr = `(() => {
            try {
              document.querySelectorAll('.vjs-big-play-button, .fp-play, .kt-play, [class*="play"], [id*="play"], button').forEach(b => {
                const txt = (b.innerText || b.className || b.id || '').toLowerCase();
                if (/play|watch|enter|agree|18|yes|continue/.test(txt)) b.click();
              });
              document.querySelectorAll('video').forEach(v => {
                if (v.clientWidth >= 260 || !v.hasAttribute('data-preview')) {
                  try { v.play(); } catch {}
                }
              });
            } catch {}
            const vids = Array.from(document.querySelectorAll('video')).filter(v => {
              const rect = v.getBoundingClientRect();
              return (rect.width === 0 || rect.width >= 260) && !v.hasAttribute('data-preview');
            }).map(v => ({
              src: v.currentSrc || v.src || v.getAttribute('data-src') || '',
              label: v.getAttribute('label') || v.getAttribute('title') || ''
            })).filter(v => v.src);
            const iframes = Array.from(document.querySelectorAll('iframe')).map(f => f.src).filter(Boolean);
            return JSON.stringify({
              locationHref: window.location.href,
              title: document.title,
              cookie: document.cookie,
              html: document.documentElement.outerHTML.slice(0, 350000),
              vids,
              iframes
            });
          })()`;
          sendCmd('Runtime.evaluate', { expression: jsExpr, returnByValue: true });
        }, 3200);
      });

      ws.addEventListener('message', event => {
        try {
          const msg = JSON.parse(String(event.data));

          if (msg.method === 'Network.responseReceived') {
            const resp = msg.params?.response || {};
            const respUrl = resp.url || '';
            const mime = (resp.mimeType || '').toLowerCase();
            const contentLen = Number(resp.headers?.['content-length'] || resp.headers?.['Content-Length'] || 0);

            if (/^https?:\/\//i.test(respUrl) && !isPreviewOrJunkUrl(respUrl)) {
              if (mime.includes('mpegurl') || /\.m3u8(\?|$)/i.test(respUrl)) {
                capturedHls.add(respUrl);
              } else if (mime.startsWith('video/') && !mime.includes('mp2t')) {
                if (contentLen === 0 || contentLen >= MIN_VALID_VIDEO_BYTES) {
                  const resHit = respUrl.match(/[_/-](2160|1440|1080|720|480|360|240|144)p?\b/i);
                  const r = resHit ? Number(resHit[1]) : 720;
                  if (!capturedDirect[r]) capturedDirect[r] = respUrl;
                }
              }
            }
          }

          if (msg.result?.result?.value) {
            domResult = JSON.parse(msg.result.result.value);
            setTimeout(() => {
              clearTimeout(timeout);
              finish();
            }, 600);
          }
        } catch {}
      });

      ws.addEventListener('error', () => {
        clearTimeout(timeout);
        finish();
      });
    });

    const directStreams = { ...capturedDirect };
    const hlsStreams = [...capturedHls];
    const finalUrl = domResult?.locationHref || targetUrl;

    if (domResult?.html) {
      extractStreamsFromHtml(domResult.html, finalUrl, directStreams, hlsStreams);
    }

    (domResult?.vids || []).forEach(v => {
      if (!v.src || v.src.startsWith('blob:')) return;
      const abs = resolveAbsoluteUrl(v.src, finalUrl);
      if (/\.m3u8(\?|$)/i.test(abs)) {
        hlsStreams.push(abs);
      } else if (/^https?:\/\//i.test(abs) && !isPreviewOrJunkUrl(abs)) {
        const resHit = (v.label || abs).match(/(2160|1440|1080|720|480|360|240|144)/);
        const r = resHit ? Number(resHit[1]) : 720;
        directStreams[r] = abs;
      }
    });

    return {
      title: domResult?.title || null,
      finalUrl,
      cookieHeader: domResult?.cookie || '',
      iframes: domResult?.iframes || [],
      directStreams,
      hlsStreams: [...new Set(hlsStreams)]
    };
  } catch {
    return null;
  } finally {
    if (proc) {
      try { proc.kill('SIGKILL'); } catch {}
    }
    setTimeout(() => {
      try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
    }, 2000);
  }
}

async function verifyAndMeasureDirectStreams(directStreams, refererUrl, cookieHeader, trustedStreams = new Set()) {
  const verified = {};
  const entries = Object.entries(directStreams);

  await Promise.all(
    entries.map(async ([resKey, streamUrl]) => {
      if (isPreviewOrJunkUrl(streamUrl)) return;
      const numRes = Number(resKey) || 720;
      const isTrusted = trustedStreams.has(streamUrl);

      try {
        const probe = await fetch(streamUrl, {
          method: 'GET',
          headers: {
            'User-Agent': BROWSER_UA,
            'Referer': refererUrl,
            'Range': 'bytes=0-4095',
            ...(cookieHeader ? { Cookie: cookieHeader } : {})
          },
          redirect: 'follow',
          signal: AbortSignal.timeout(4500)
        });

        if (!probe.ok && probe.status !== 206) {
          if (isTrusted && (probe.status === 403 || probe.status === 405)) {
            const fallbackSize = await probeStreamSize(streamUrl, {
              referer: refererUrl,
              cookies: cookieHeader,
              timeoutMs: 1800
            });
            verified[numRes] = {
              url: streamUrl,
              filesize: fallbackSize && fallbackSize >= MIN_VALID_VIDEO_BYTES ? fallbackSize : null
            };
          }
          return;
        }

        const contentType = (probe.headers.get('content-type') || '').toLowerCase();
        const contentRange = probe.headers.get('content-range') || '';
        const totalMatch = contentRange.match(/\/(\d+)/);
        let totalBytes = totalMatch
          ? Number(totalMatch[1])
          : Number(probe.headers.get('content-length') || 0);

        try { probe.body?.cancel?.(); } catch {}

        if (
          contentType.includes('text/html') ||
          contentType.includes('text/plain') ||
          contentType.includes('application/json') ||
          (totalBytes > 0 && totalBytes < MIN_VALID_VIDEO_BYTES)
        ) {
          return;
        }

        if (!totalBytes) {
          const headSize = await probeStreamSize(streamUrl, {
            referer: refererUrl,
            cookies: cookieHeader,
            timeoutMs: 1500
          });
          if (headSize && headSize >= MIN_VALID_VIDEO_BYTES) {
            totalBytes = headSize;
          }
        }

        verified[numRes] = {
          url: streamUrl,
          filesize: totalBytes >= MIN_VALID_VIDEO_BYTES ? totalBytes : null
        };
      } catch {
        if (isTrusted) {
          verified[numRes] = { url: streamUrl, filesize: null };
        }
      }
    })
  );

  return verified;
}

async function fetchPageHtml(targetUrl) {
  const parsed = new URL(targetUrl);
  let html = '';
  let cookieHeader = DEFAULT_AGE_COOKIES;
  let finalPageUrl = targetUrl;

  try {
    const pageRes = await fetch(targetUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'Referer': parsed.origin + '/',
        'Cookie': DEFAULT_AGE_COOKIES
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(8500)
    });

    if (pageRes.url) finalPageUrl = pageRes.url;

    const rawCookies = pageRes.headers.getSetCookie ? pageRes.headers.getSetCookie() : [];
    if (rawCookies.length > 0) {
      cookieHeader = DEFAULT_AGE_COOKIES + '; ' + rawCookies.map(c => c.split(';')[0]).join('; ');
    } else {
      const singleCookie = pageRes.headers.get('set-cookie');
      if (singleCookie) {
        const parsedSingle = singleCookie
          .split(/,(?=\s*[a-zA-Z0-9_-]+=)/)
          .map(c => c.split(';')[0].trim())
          .join('; ');
        cookieHeader = DEFAULT_AGE_COOKIES + '; ' + parsedSingle;
      }
    }

    if (pageRes.ok) {
      html = await pageRes.text();
    }
  } catch {}

  return { html, cookieHeader, finalPageUrl };
}

async function scrapePageDeep(targetUrl) {
  const parsed = new URL(targetUrl);
  const hostLabel = parsed.hostname.replace(/^www\./, '').toUpperCase();

  let { html, cookieHeader, finalPageUrl } = await fetchPageHtml(targetUrl);

  const getMeta = prop => {
    const r1 = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i');
    const r2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, 'i');
    return (html.match(r1)?.[1] || html.match(r2)?.[1] || '').trim();
  };

  const ldVideos = extractJsonLdVideoObjects(html);
  const firstLd = ldVideos[0] || null;

  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const kvsTitleMatch = html.match(/video_title\s*:\s*['"]([^'"]+)['"]/i);
  const h1Match = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);

  let rawTitle = decodeHtmlEntities(
    getMeta('og:title') ||
      getMeta('twitter:title') ||
      (firstLd?.name ? firstLd.name : '') ||
      (kvsTitleMatch ? kvsTitleMatch[1] : '') ||
      (h1Match ? h1Match[1] : '') ||
      (titleMatch ? titleMatch[1] : '') ||
      humanizeUrlSlug(finalPageUrl)
  ).replace(/\s*\(\d+\)\s*$/, '').trim();

  const durationCandidates = [
    getMeta('video:duration'),
    getMeta('og:video:duration'),
    firstLd?.duration,
    html.match(/"duration"\s*:\s*"?(PT(?:\d+H)?(?:\d+M)?(?:\d+S)?)"?/i)?.[1],
    html.match(/(?:"duration"|video_duration|duration_sec)\s*[:=]\s*["']?(\d{1,6}(?:\.\d+)?)["']?/i)?.[1],
    html.match(/"duration"\s*:\s*"(\d{1,2}:\d{2}(?::\d{2})?)"/i)?.[1]
  ];

  let durationSec = null;
  for (const candidate of durationCandidates) {
    const sec = parseDurationValue(candidate);
    if (sec) {
      durationSec = sec;
      break;
    }
  }

  const kvsThumbMatch = html.match(/preview_url\s*:\s*['"]([^'"]+)['"]/i);
  const posterMatch = html.match(/poster=["']([^"']+\.(?:jpg|jpeg|png|webp)[^"']*)["']/i);
  const ldThumb = Array.isArray(firstLd?.thumbnailUrl) ? firstLd.thumbnailUrl[0] : firstLd?.thumbnailUrl;

  const rawThumb =
    getMeta('og:image') ||
    getMeta('twitter:image') ||
    ldThumb ||
    (kvsThumbMatch ? kvsThumbMatch[1].replace(/\\\//g, '/') : '') ||
    (posterMatch ? posterMatch[1] : '');

  const thumbnail = resolveAbsoluteUrl(rawThumb, finalPageUrl);
  const directStreams = {};
  const hlsStreams = [];
  const trustedStreams = new Set();

  if (html) {
    extractStreamsFromHtml(html, finalPageUrl, directStreams, hlsStreams, trustedStreams);
  }

  let verifiedDirectMap = await verifyAndMeasureDirectStreams(
    directStreams,
    finalPageUrl,
    cookieHeader,
    trustedStreams
  );

  const childPages = html ? findChildMediaPages(html, finalPageUrl) : [];
  if (Object.keys(verifiedDirectMap).length === 0 && hlsStreams.length === 0 && childPages.length > 0) {
    for (const childUrl of childPages) {
      try {
        const childFetched = await fetchPageHtml(childUrl);
        if (childFetched.html) {
          const childDirect = {};
          const childTrusted = new Set();
          extractStreamsFromHtml(
            childFetched.html,
            childFetched.finalPageUrl || childUrl,
            childDirect,
            hlsStreams,
            childTrusted
          );
          const childVerified = await verifyAndMeasureDirectStreams(
            childDirect,
            childFetched.finalPageUrl || childUrl,
            cookieHeader,
            childTrusted
          );
          Object.assign(verifiedDirectMap, childVerified);
          if (Object.keys(verifiedDirectMap).length > 0 || hlsStreams.length > 0) break;
        }
      } catch {}
    }
  }

  if (Object.keys(verifiedDirectMap).length === 0 && hlsStreams.length === 0) {
    const headlessData = await inspectViaHeadlessBrowser(targetUrl);
    if (headlessData) {
      if (headlessData.title && (!rawTitle || rawTitle.startsWith('Video on'))) {
        rawTitle = decodeHtmlEntities(headlessData.title);
      }
      if (headlessData.cookieHeader) {
        cookieHeader += '; ' + headlessData.cookieHeader;
      }
      if (headlessData.finalUrl) {
        finalPageUrl = headlessData.finalUrl;
      }
      (headlessData.iframes || []).forEach(iframeUrl => {
        if (!childPages.includes(iframeUrl)) childPages.push(iframeUrl);
      });
      const headlessTrusted = new Set(Object.values(headlessData.directStreams || {}));
      const headlessVerified = await verifyAndMeasureDirectStreams(
        headlessData.directStreams || {},
        finalPageUrl,
        cookieHeader,
        headlessTrusted
      );
      Object.assign(verifiedDirectMap, headlessVerified);
      (headlessData.hlsStreams || []).forEach(u => hlsStreams.push(u));
    }
  }

  if (Object.keys(verifiedDirectMap).length === 0 && hlsStreams.length === 0 && childPages.length > 0) {
    try {
      const ytChild = await inspectViaYtDlp(childPages[0]);
      if (ytChild && ytChild.videoFormats?.length > 0) {
        return {
          ...ytChild,
          title: rawTitle && !rawTitle.startsWith('Video on') ? rawTitle : ytChild.title,
          thumbnail: thumbnail || ytChild.thumbnail
        };
      }
    } catch {}
  }

  const uniqueHls = [...new Set(hlsStreams)];
  const hlsVariantsByRes = {};
  for (const m3u8Url of uniqueHls.slice(0, 3)) {
    const parsedVariants = await parseHlsMasterManifest(m3u8Url, finalPageUrl, cookieHeader);
    Object.entries(parsedVariants).forEach(([resKey, info]) => {
      if (!hlsVariantsByRes[resKey]) {
        hlsVariantsByRes[resKey] = info;
      }
    });
  }

  if (uniqueHls.length > 0 && Object.keys(hlsVariantsByRes).length === 0 && Object.keys(verifiedDirectMap).length === 0) {
    hlsVariantsByRes[720] = { url: uniqueHls[0], bandwidth: null };
  }

  if (!durationSec) {
    const firstHlsVariant = Object.values(hlsVariantsByRes)[0];
    if (firstHlsVariant?.url) {
      durationSec = await measureHlsDuration(firstHlsVariant.url, finalPageUrl, cookieHeader);
    }
  }

  const allRealResolutions = [
    ...new Set([
      ...Object.keys(verifiedDirectMap).map(Number),
      ...Object.keys(hlsVariantsByRes).map(Number)
    ])
  ]
    .filter(Boolean)
    .sort((a, b) => b - a);

  const videoFormats = allRealResolutions.map(res => {
    const directInfo = verifiedDirectMap[res];
    const hlsInfo = hlsVariantsByRes[res];
    const exactBytes = directInfo?.filesize || null;
    const estBytes =
      !exactBytes && hlsInfo?.bandwidth && durationSec
        ? Math.round((hlsInfo.bandwidth / 8) * durationSec)
        : null;
    const sizeBytes = exactBytes || estBytes || null;
    const formatted = formatBytes(sizeBytes);

    return {
      resolution: res,
      ext: 'mp4',
      codec: 'Video (H.264 + AAC)',
      sizeBytes,
      sizeText: formatted ? (exactBytes ? formatted : `~${formatted}`) : null
    };
  });

  const audioFormats =
    videoFormats.length > 0
      ? [
          { bitrate: 320, label: '320 kbps', desc: 'MP3 High Bitrate Audio' },
          { bitrate: 192, label: '192 kbps', desc: 'MP3 Standard Stereo Audio' },
          { bitrate: 128, label: '128 kbps', desc: 'MP3 Compact Audio' }
        ].map(item => {
          const estBytes = durationSec ? Math.round(((item.bitrate * 1000) / 8) * durationSec) : null;
          const formatted = formatBytes(estBytes);
          return {
            ...item,
            sizeBytes: estBytes,
            sizeText: formatted ? `~${formatted}` : null
          };
        })
      : [];

  const streamsByRes = buildStreamsByRes(verifiedDirectMap, hlsVariantsByRes, uniqueHls);
  const firstStream = Object.values(streamsByRes)[0];

  return {
    title: rawTitle || humanizeUrlSlug(finalPageUrl),
    extractor: decodeHtmlEntities(getMeta('og:site_name')) || hostLabel,
    duration: formatDuration(durationSec) || 'HD Video',
    thumbnail,
    resolutions: allRealResolutions,
    videoFormats,
    audioFormats,
    streamsByRes,
    bestAudioUrl: firstStream?.progressiveUrl || firstStream?.hlsUrl || null,
    bestAudioSize: null,
    bestAudioUa: BROWSER_UA,
    verifiedDirectMap,
    hlsVariantsByRes,
    hlsStreams: uniqueHls,
    childPages,
    finalPageUrl,
    cookieHeader
  };
}

module.exports = {
  scrapePageDeep
};