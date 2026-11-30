const path = require('path');
const fs = require('fs');
const pkg = require('../../package.json');

const PORT = Number(process.env.PORT) || 3000;
const APP_NAME = 'OpenFetch';
const APP_VERSION = pkg.version;
const TEMP_DIR = path.resolve(__dirname, '..', '..', 'temp');

try {
  if (!fs.existsSync(TEMP_DIR)) {
    fs.mkdirSync(TEMP_DIR, { recursive: true });
  }
} catch {}

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const DEFAULT_AGE_COOKIES =
  'age_verified=1; over18=1; splash=1; disclaimer=1; verified=1; consented=1; kt_tcookie=1; platform=pc; accessAgeDisclaimerPH=1; expiredEnterModalShown=1';

const MIN_VALID_VIDEO_BYTES = 1500000;
const MAX_PROXY_IMAGE_BYTES = 10 * 1024 * 1024;
const STANDARD_HEIGHTS = [2160, 1440, 1080, 720, 480, 360, 240, 144];

module.exports = {
  PORT,
  APP_NAME,
  APP_VERSION,
  TEMP_DIR,
  BROWSER_UA,
  DEFAULT_AGE_COOKIES,
  MIN_VALID_VIDEO_BYTES,
  MAX_PROXY_IMAGE_BYTES,
  STANDARD_HEIGHTS
};