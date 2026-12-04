// Scoped HTTP/HTTPS request helper that allows relaxed TLS only for specific media CDN calls
// instead of disabling certificate verification process-wide.

const http = require('node:http');
const https = require('node:https');

const insecureHttpsAgent = new https.Agent({
  rejectUnauthorized: false,
  keepAlive: true
});

function isTlsCertificateError(err) {
  const code = err?.cause?.code || err?.code || '';
  return [
    'DEPTH_ZERO_SELF_SIGNED_CERT',
    'SELF_SIGNED_CERT_IN_CHAIN',
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'CERT_HAS_EXPIRED',
    'ERR_TLS_CERT_ALTNAME_INVALID'
  ].includes(code);
}

function requestStreamWithRelaxedTls(targetUrl, options = {}, redirectDepth = 0) {
  const { method = 'GET', headers = {}, timeoutMs = 15000 } = options;

  if (redirectDepth > 5) {
    return Promise.reject(new Error('Too many redirects'));
  }

  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const isHttps = parsed.protocol === 'https:';
    const transport = isHttps ? https : http;

    const req = transport.request(
      parsed,
      {
        method,
        headers,
        agent: isHttps ? insecureHttpsAgent : undefined
      },
      res => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          const nextUrl = new URL(res.headers.location, targetUrl).toString();
          resolve(requestStreamWithRelaxedTls(nextUrl, options, redirectDepth + 1));
          return;
        }
        resolve(res);
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('Upstream request timed out'));
    });

    req.on('error', reject);
    req.end();
  });
}

module.exports = {
  insecureHttpsAgent,
  isTlsCertificateError,
  requestStreamWithRelaxedTls
};