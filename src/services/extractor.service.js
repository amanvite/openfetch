const {
  initLocalBinaries,
  ensureYtDlpBinary,
  getLocalFfmpegPath,
  runYtDlp
} = require('./binaries.service');
const { parseHlsMasterManifest } = require('../providers/stream-utils');
const { resolveViaPublicPlatformApis } = require('../providers/platform-apis');
const { convertViaCnvCx } = require('../providers/youtube');
const { inspectViaYtDlp } = require('../providers/ytdlp');
const { scrapePageDeep } = require('../providers/html-scraper');
const { inspectDirectFile, inspectPageAssets } = require('../providers/file-inspector');

module.exports = {
  initLocalBinaries,
  ensureYtDlpBinary,
  getLocalFfmpegPath,
  runYtDlp,
  parseHlsMasterManifest,
  resolveViaPublicPlatformApis,
  convertViaCnvCx,
  inspectViaYtDlp,
  scrapePageDeep,
  inspectDirectFile,
  inspectPageAssets
};