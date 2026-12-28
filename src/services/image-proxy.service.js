const { BROWSER_UA } = require('../config');
const {
  SecurityError,
  safeFetch,
  buildContentDisposition
} = require('../utils/security');
const {
  MAX_SAFE_PROXY_BYTES,
  SOFTWARE_EXTS,
  RASTER_PREVIEW_MIMES
} = require('../providers/file-inspector');

const MAX_IMAGE_PROXY_BYTES = 10 * 1024 * 1024;

async function streamLimitedBody(response, res, maxBytes) {
  if (!response.body) {
    res.end();
    return;
  }

  const reader = response.body.getReader();
  let bytesSent = 0;

  const onClientClose = () => {
    try { reader.cancel(); } catch {}
  };
  res.once('close', onClientClose);

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytesSent += value.byteLength;
      if (bytesSent > maxBytes) {
        try { await reader.cancel(); } catch {}
        res.destroy();
        return;
      }
      if (!res.write(Buffer.from(value))) {
        await new Promise(resolve => res.once('drain', resolve));
      }
    }
    res.end();
  } catch {
    if (!res.headersSent) {
      res.status(502).end();
    } else {
      res.destroy();
    }
  } finally {
    res.off('close', onClientClose);
  }
}

async function proxyImageToResponse(targetUrl, res) {
  try {
    const { response } = await safeFetch(targetUrl, {
      method: 'GET',
      headers: {
        'User-Agent': BROWSER_UA,
        'Accept': 'image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5'
      },
      timeoutMs: 8000
    });

    if (!response.ok) {
      try { response.body?.cancel?.(); } catch {}
      return res.status(response.status === 404 ? 404 : 502).end();
    }

    const mime = (response.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
    if (!RASTER_PREVIEW_MIMES.has(mime)) {
      try { response.body?.cancel?.(); } catch {}
      return res.status(415).end();
    }

    const contentLen = Number(response.headers.get('content-length') || 0);
    if (contentLen > MAX_IMAGE_PROXY_BYTES) {
      try { response.body?.cancel?.(); } catch {}
      return res.status(413).end();
    }

    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    if (contentLen > 0) res.setHeader('Content-Length', String(contentLen));

    await streamLimitedBody(response, res, MAX_IMAGE_PROXY_BYTES);
  } catch (err) {
    if (!res.headersSent) {
      if (err instanceof SecurityError) {
        return res.status(err.statusCode).end();
      }
      return res.status(502).end();
    }
    try { res.end(); } catch {}
  }
}

async function proxyFileDownloadToResponse(targetUrl, requestedName, res) {
  try {
    const cleanRequested = String(requestedName || '').trim();
    const extFromName = (cleanRequested.match(/\.([a-z0-9]{1,10})$/i)?.[1] || '').toLowerCase();

    if (SOFTWARE_EXTS.has(extFromName) || extFromName === 'svg') {
      const { response, finalUrl } = await safeFetch(targetUrl, {
        method: 'HEAD',
        headers: { 'User-Agent': BROWSER_UA },
        timeoutMs: 6000
      });
      try { response.body?.cancel?.(); } catch {}
      return res.redirect(302, finalUrl);
    }

    const { response, finalUrl } = await safeFetch(targetUrl, {
      method: 'GET',
      headers: { 'User-Agent': BROWSER_UA },
      timeoutMs: 12000
    });

    if (!response.ok) {
      try { response.body?.cancel?.(); } catch {}
      return res.status(502).json({ error: 'Unable to fetch the requested file.' });
    }

    const mime = (response.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
    const urlExt = (new URL(finalUrl).pathname.match(/\.([a-z0-9]{1,10})$/i)?.[1] || '').toLowerCase();
    const contentLen = Number(response.headers.get('content-length') || 0);

    if (
      SOFTWARE_EXTS.has(urlExt) ||
      mime === 'image/svg+xml' ||
      mime === 'text/html' ||
      mime === 'application/xhtml+xml' ||
      /msdownload|android\.package|apple-diskimage|debian-package|iso9660/i.test(mime) ||
      contentLen > MAX_SAFE_PROXY_BYTES
    ) {
      try { response.body?.cancel?.(); } catch {}
      return res.redirect(302, finalUrl);
    }

    const fallbackName = new URL(finalUrl).pathname.split('/').filter(Boolean).pop() || 'download';
    res.setHeader('Content-Type', mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', buildContentDisposition(cleanRequested || fallbackName));
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    if (contentLen > 0) res.setHeader('Content-Length', String(contentLen));

    await streamLimitedBody(response, res, MAX_SAFE_PROXY_BYTES);
  } catch (err) {
    if (!res.headersSent) {
      if (err instanceof SecurityError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      return res.status(502).json({ error: 'Download interrupted.' });
    }
    try { res.end(); } catch {}
  }
}

module.exports = {
  proxyImageToResponse,
  proxyFileDownloadToResponse
};