const { BROWSER_UA, MAX_PROXY_IMAGE_BYTES } = require('../config');

async function proxyImageToResponse(targetUrl, res) {
  try {
    const parsed = new URL(targetUrl);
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
}

module.exports = {
  proxyImageToResponse
};