const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');

let server;
let baseUrl;

test.before(async () => {
  const app = createApp();
  await new Promise(resolve => {
    server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  if (server) {
    await new Promise(resolve => server.close(resolve));
  }
});

test('GET /api/health returns service status and security headers', async () => {
  const res = await fetch(`${baseUrl}/api/health`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  const body = await res.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.name, 'OpenFetch');
});

test('POST /api/info rejects private loopback URLs', async () => {
  const res = await fetch(`${baseUrl}/api/info`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'http://127.0.0.1:3000/api/health' })
  });
  assert.equal(res.status, 400);
});

test('GET /api/search rejects empty queries', async () => {
  const res = await fetch(`${baseUrl}/api/search?q=`);
  assert.equal(res.status, 400);
});

test('GET /api/search/files rejects non-allowlisted sources', async () => {
  const res = await fetch(`${baseUrl}/api/search/files?source=internal&id=123`);
  assert.equal(res.status, 400);
});

test('GET /api/unknown returns JSON 404', async () => {
  const res = await fetch(`${baseUrl}/api/unknown`);
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.equal(body.error, 'Endpoint not found.');
});

test('GET /about serves SPA HTML shell', async () => {
  const res = await fetch(`${baseUrl}/about`);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(text.includes('<title>OpenFetch</title>'));
});