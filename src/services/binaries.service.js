// Manages local ffmpeg-static lookup and standalone yt-dlp binary provisioning.

const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { TEMP_DIR } = require('../config');

const BINARY_FILENAME =
  process.platform === 'win32'
    ? 'yt-dlp.exe'
    : process.platform === 'darwin'
    ? 'yt-dlp_macos'
    : process.arch === 'arm64'
    ? 'yt-dlp_linux_aarch64'
    : 'yt-dlp_linux';

const LOCAL_YTDLP_BIN = path.join(TEMP_DIR, BINARY_FILENAME);

let resolvedYtDlpCmd = null;
let ytdlpDownloadPromise = null;
let resolvedFfmpegPath = null;
let jsRuntimeFlagSupported = true;

function getLocalFfmpegPath() {
  if (resolvedFfmpegPath) return resolvedFfmpegPath;

  try {
    const candidate = require('ffmpeg-static');
    if (candidate && fs.existsSync(candidate)) {
      resolvedFfmpegPath = candidate;
      return resolvedFfmpegPath;
    }
  } catch {}

  const winCandidates = [
    path.join(TEMP_DIR, 'ffmpeg.exe'),
    'C:\\ffmpeg\\bin\\ffmpeg.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft\\WinGet\\Links\\ffmpeg.exe')
  ];

  for (const c of winCandidates) {
    if (c && fs.existsSync(c)) {
      resolvedFfmpegPath = c;
      return resolvedFfmpegPath;
    }
  }
  return null;
}

async function ensureYtDlpBinary() {
  if (resolvedYtDlpCmd && (resolvedYtDlpCmd === 'yt-dlp' || fs.existsSync(resolvedYtDlpCmd))) {
    return resolvedYtDlpCmd;
  }

  try {
    if (fs.existsSync(LOCAL_YTDLP_BIN) && fs.statSync(LOCAL_YTDLP_BIN).size > 5000000) {
      resolvedYtDlpCmd = LOCAL_YTDLP_BIN;
      return resolvedYtDlpCmd;
    }
  } catch {}

  const hasGlobal = await new Promise(resolve => {
    try {
      const p = spawn('yt-dlp', ['--version']);
      p.on('error', () => resolve(false));
      p.on('close', code => resolve(code === 0));
    } catch {
      resolve(false);
    }
  });

  if (hasGlobal) {
    resolvedYtDlpCmd = 'yt-dlp';
    return resolvedYtDlpCmd;
  }

  if (!ytdlpDownloadPromise) {
    ytdlpDownloadPromise = (async () => {
      const releaseUrl = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${BINARY_FILENAME}`;
      console.log(`Downloading standalone ${BINARY_FILENAME} binary into temp/ folder...`);
      const res = await fetch(releaseUrl, {
        redirect: 'follow',
        signal: AbortSignal.timeout(60000)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      fs.mkdirSync(TEMP_DIR, { recursive: true });
      const partPath = `${LOCAL_YTDLP_BIN}.part`;
      const buffer = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(partPath, buffer);
      if (process.platform !== 'win32') {
        fs.chmodSync(partPath, 0o755);
      }
      fs.renameSync(partPath, LOCAL_YTDLP_BIN);

      console.log('Standalone yt-dlp binary ready.');
      resolvedYtDlpCmd = LOCAL_YTDLP_BIN;
      return resolvedYtDlpCmd;
    })().catch(err => {
      console.error('[yt-dlp Download Error]:', err?.message || err);
      ytdlpDownloadPromise = null;
      return null;
    });
  }

  return ytdlpDownloadPromise;
}

function initLocalBinaries() {
  getLocalFfmpegPath();
  ensureYtDlpBinary();
}

function spawnYtDlpProcess(cmd, fullArgs, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let proc;
    try {
      proc = spawn(cmd, fullArgs);
    } catch (err) {
      return reject(err);
    }

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { proc.kill('SIGKILL'); } catch {}
        reject(new Error('yt-dlp timeout'));
      }
    }, timeoutMs);

    proc.on('error', err => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });

    proc.stdout.on('data', d => (stdout += d.toString()));
    proc.stderr.on('data', d => (stderr += d.toString()));

    proc.on('close', code => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        if (code === 0 && stdout.trim()) resolve(stdout);
        else reject(new Error(stderr || `yt-dlp exited with code ${code}`));
      }
    });
  });
}

async function runYtDlp(args, timeoutMs = 40000) {
  const cmd = await ensureYtDlpBinary();
  if (!cmd) throw new Error('yt-dlp binary unavailable');
  const ffmpegBin = getLocalFfmpegPath();

  const buildArgs = useJsRuntime => {
    const prefix = [];
    if (ffmpegBin) prefix.push('--ffmpeg-location', ffmpegBin);
    if (useJsRuntime && process.execPath) {
      prefix.push('--js-runtimes', `node:${process.execPath}`);
    }
    return [...prefix, ...args];
  };

  try {
    return await spawnYtDlpProcess(cmd, buildArgs(jsRuntimeFlagSupported), timeoutMs);
  } catch (err) {
    // Older yt-dlp installations reject --js-runtimes; remember and retry cleanly without it.
    if (jsRuntimeFlagSupported && /no such option:\s*--js-runtimes/i.test(err?.message || '')) {
      jsRuntimeFlagSupported = false;
      return spawnYtDlpProcess(cmd, buildArgs(false), timeoutMs);
    }
    throw err;
  }
}

module.exports = {
  getLocalFfmpegPath,
  ensureYtDlpBinary,
  initLocalBinaries,
  runYtDlp
};