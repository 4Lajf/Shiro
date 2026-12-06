// Copies the platform-appropriate ffmpeg binary from `ffmpeg-static` into
// `electron/resources/ffmpeg/` before Electron packaging so it ships & auto-updates
// with every Shiru Desktop release.
const { copyFileSync, chmodSync, existsSync, mkdirSync } = require('node:fs')
const path = require('node:path')

function resolveFfmpegStaticPath () {
  try {
    const p = require('ffmpeg-static')
    if (typeof p === 'string' && p && existsSync(p)) return p
  } catch {}
  return ''
}

async function ensureBundledFfmpeg ({ outDir = path.join(__dirname, '..', 'resources', 'ffmpeg') } = {}) {
  const src = resolveFfmpegStaticPath()
  if (!src) {
    console.warn('[beforePack] ffmpeg-static binary not found; skipping bundled ffmpeg copy')
    return null
  }
  const binaryName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  mkdirSync(outDir, { recursive: true })
  const dest = path.join(outDir, binaryName)
  copyFileSync(src, dest)
  if (process.platform !== 'win32') {
    try { chmodSync(dest, 0o755) } catch {}
  }
  return { binaryPath: dest }
}

module.exports = async function beforePackFfmpeg () {
  return ensureBundledFfmpeg()
}
module.exports.ensureBundledFfmpeg = ensureBundledFfmpeg
