const fs = require('fs');
const path = require('path');

function cleanupTempDir(tempDir, maxAgeMs = 20 * 60 * 1000) {
  if (!tempDir || !fs.existsSync(tempDir)) return;
  const now = Date.now();

  try {
    const entries = fs.readdirSync(tempDir);
    for (const name of entries) {
      if (/^(yt-dlp|ffmpeg)/i.test(name)) continue;
      if (!/^(vh_audio_|vd_audio_|chrome_prof_)/i.test(name)) continue;

      const fullPath = path.join(tempDir, name);
      try {
        const stat = fs.statSync(fullPath);
        if (now - stat.mtimeMs > maxAgeMs) {
          fs.rmSync(fullPath, { recursive: true, force: true });
        }
      } catch {}
    }
  } catch {}
}

module.exports = {
  cleanupTempDir
};