const test = require('node:test');
const assert = require('node:assert/strict');

const {
  isBlockedIpAddress,
  isSafePublicUrl,
  createRateLimiter
} = require('../src/security');
const { extractYouTubeVideoId } = require('../src/providers/youtube');
const {
  isPreviewOrJunkUrl,
  buildStreamsByRes
} = require('../src/providers/stream-utils');
const extractor = require('../src/extractor');

test('isBlockedIpAddress blocks private, loopback, and metadata IPs', () => {
  assert.equal(isBlockedIpAddress('127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('10.0.0.5'), true);
  assert.equal(isBlockedIpAddress('172.16.0.1'), true);
  assert.equal(isBlockedIpAddress('192.168.1.10'), true);
  assert.equal(isBlockedIpAddress('169.254.169.254'), true);
  assert.equal(isBlockedIpAddress('::1'), true);
  assert.equal(isBlockedIpAddress('::ffff:127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('8.8.8.8'), false);
  assert.equal(isBlockedIpAddress('1.1.1.1'), false);
});

test('isSafePublicUrl blocks non-http schemes and internal hosts', async () => {
  assert.equal(await isSafePublicUrl('http://127.0.0.1:3000/api/health'), false);
  assert.equal(await isSafePublicUrl('http://localhost:3000'), false);
  assert.equal(await isSafePublicUrl('http://169.254.169.254/latest/meta-data/'), false);
  assert.equal(await isSafePublicUrl('file:///etc/passwd'), false);
  assert.equal(await isSafePublicUrl('javascript:alert(1)'), false);
  assert.equal(await isSafePublicUrl('http://1.1.1.1/video.mp4'), true);
});

test('createRateLimiter enforces per-IP limits', () => {
  const limiter = createRateLimiter({ windowMs: 60000, max: 2 });
  const req = { headers: {}, ip: '203.0.113.10' };

  let nextCalls = 0;
  let lastStatus = 200;
  const makeRes = () => ({
    setHeader() {},
    status(code) {
      lastStatus = code;
      return { json() {} };
    }
  });

  limiter(req, makeRes(), () => { nextCalls++; });
  limiter(req, makeRes(), () => { nextCalls++; });
  limiter(req, makeRes(), () => { nextCalls++; });

  assert.equal(nextCalls, 2);
  assert.equal(lastStatus, 429);
});

test('extractYouTubeVideoId handles standard, shorts, embed, and youtu.be URLs', () => {
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ?t=10'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://music.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://vimeo.com/12345678'), null);
});

test('stream-utils filters junk URLs and builds stream maps', () => {
  assert.equal(isPreviewOrJunkUrl('https://cdn.example.com/thumbs/1.jpg'), true);
  assert.equal(isPreviewOrJunkUrl('https://cdn.example.com/video_preview.mp4'), true);
  assert.equal(isPreviewOrJunkUrl('https://cdn.example.com/videos/720p.mp4'), false);

  const map = buildStreamsByRes(
    { 720: { url: 'https://cdn.example.com/720.mp4', filesize: 5000000 } },
    { 1080: { url: 'https://cdn.example.com/1080.m3u8' } },
    []
  );
  assert.equal(map[720].progressiveUrl, 'https://cdn.example.com/720.mp4');
  assert.equal(map[1080].hlsUrl, 'https://cdn.example.com/1080.m3u8');
});

test('extractor facade preserves all expected exports', () => {
  const expected = [
    'initLocalBinaries',
    'ensureYtDlpBinary',
    'getLocalFfmpegPath',
    'runYtDlp',
    'parseHlsMasterManifest',
    'resolveViaPublicPlatformApis',
    'convertViaCnvCx',
    'inspectViaYtDlp',
    'scrapePageDeep'
  ];
  for (const name of expected) {
    assert.equal(typeof extractor[name], 'function', `Missing export: ${name}`);
  }
});