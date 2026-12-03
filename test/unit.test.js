const test = require('node:test');
const assert = require('node:assert/strict');

const { LruCache } = require('../src/utils/cache');
const {
  snapToStandardResolution,
  formatBytes,
  formatDuration,
  sanitizeFilename
} = require('../src/utils/format');
const {
  normalizeInputUrl,
  isBlockedIpAddress,
  isSafePublicUrl
} = require('../src/utils/url');
const { parseSearchQuery } = require('../src/utils/query-parser');
const { rankSearchResults } = require('../src/utils/ranker');
const { createRateLimiter } = require('../src/middleware/security');
const { extractYouTubeVideoId } = require('../src/providers/youtube');
const { isPreviewOrJunkUrl, buildStreamsByRes } = require('../src/providers/stream-utils');
const extractor = require('../src/services/extractor.service');

test('LruCache evicts least recently used entry', () => {
  const cache = new LruCache(2, 60000);
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.get('a'), 1);
  cache.set('c', 3);
  assert.equal(cache.get('b'), null);
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('c'), 3);
});

test('format utilities handle resolution, sizes, duration, and filenames', () => {
  assert.equal(snapToStandardResolution(1078), 1080);
  assert.equal(snapToStandardResolution(80), null);
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatBytes(1000), null);
  assert.equal(formatDuration(125), '2:05');
  assert.equal(formatDuration(3661), '1:01:01');
  assert.equal(sanitizeFilename('My: Video/Title?', '720p', 'mp4'), 'My Video Title_720p.mp4');
});

test('url utilities normalize and block internal IPs and hosts', async () => {
  assert.equal(normalizeInputUrl('youtube.com/watch?v=dQw4w9WgXcQ'), 'https://youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(isBlockedIpAddress('127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('10.0.0.5'), true);
  assert.equal(isBlockedIpAddress('169.254.169.254'), true);
  assert.equal(isBlockedIpAddress('::1'), true);
  assert.equal(isBlockedIpAddress('8.8.8.8'), false);

  assert.equal(await isSafePublicUrl('http://127.0.0.1:3000/api/health'), false);
  assert.equal(await isSafePublicUrl('http://localhost:3000'), false);
  assert.equal(await isSafePublicUrl('file:///etc/passwd'), false);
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

test('extractYouTubeVideoId parses standard, shorts, and youtu.be URLs', () => {
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ?t=10'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://vimeo.com/12345678'), null);
});

test('stream-utils and extractor service exports remain intact', () => {
  assert.equal(isPreviewOrJunkUrl('https://cdn.example.com/thumbs/1.jpg'), true);
  assert.equal(isPreviewOrJunkUrl('https://cdn.example.com/videos/720p.mp4'), false);

  const map = buildStreamsByRes(
    { 720: { url: 'https://cdn.example.com/720.mp4', filesize: 5000000 } },
    {},
    []
  );
  assert.equal(map[720].progressiveUrl, 'https://cdn.example.com/720.mp4');
  assert.equal(typeof extractor.inspectViaYtDlp, 'function');
  assert.equal(typeof extractor.convertViaCnvCx, 'function');
});

test('parseSearchQuery extracts intent, creator, year, quotes, and format cleanly', () => {
  const book = parseSearchQuery('download atomic habits by james clear epub');
  assert.equal(book.titleQuery, 'atomic habits');
  assert.equal(book.creatorHint, 'james clear');
  assert.equal(book.requestedFormat, 'epub');
  assert.equal(book.detectedCat, 'ebook');

  const quoted = parseSearchQuery('"Clean Code" pdf');
  assert.equal(quoted.exactPhrase, 'Clean Code');
  assert.equal(quoted.requestedFormat, 'pdf');

  const orwell = parseSearchQuery('1984');
  assert.equal(orwell.titleQuery, '1984');
  assert.equal(orwell.yearHint, null);

  const movie = parseSearchQuery('interstellar 2014 full movie');
  assert.equal(movie.yearHint, 2014);
  assert.equal(movie.detectedCat, 'video');
});

test('rankSearchResults ranks primary titles first and demotes study guides', () => {
  const parsed = parseSearchQuery('atomic habits by james clear');
  const items = [
    {
      source: 'archive',
      id: '1',
      title: 'Summary of Atomic Habits: Study Guide and Workbook',
      creator: 'Quick Reads',
      popScore: 25000
    },
    {
      source: 'openlibrary',
      id: '2',
      title: 'Atomic Habits: An Easy & Proven Way to Build Good Habits',
      creator: 'James Clear',
      popScore: 500,
      directLinks: [{ label: 'EPUB', url: 'https://example.com/a.epub' }]
    }
  ];
  const ranked = rankSearchResults(items, parsed, 'ebook', 'relevance');
  assert.equal(ranked[0].id, '2');
});