/**
 * On-demand, auto-updated Clip Maker add-on manager for Shiro Desktop (PC only).
 * Downloads the platform-specific static media engine into `<userData>/tools/clip-engine/`
 * only when the user enables Clip & GIF Recording (during setup, in Settings, or on first clip),
 * keeps it updated automatically while enabled, and deletes it completely from disk when turned off.
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export const CLIP_ENGINE_RELEASE = 'b6.1.1'
export const CLIP_ENGINE_DOWNLOAD_BASE = 'https://github.com/eugeneware/ffmpeg-static/releases/download'
export const CLIP_ENGINE_SHA256 = Object.freeze({
  'win32-x64': '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77',
  'darwin-arm64': '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa',
  'darwin-x64': '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106',
  'linux-x64': 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa',
  'linux-arm64': '754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0'
})
export const SUPPORTED_CLIP_PLATFORMS = Object.freeze(new Set(Object.keys(CLIP_ENGINE_SHA256)))

export function getPlatformClipAsset (platform = process.platform, arch = process.arch) {
  const key = `${platform}-${arch}`
  if (!SUPPORTED_CLIP_PLATFORMS.has(key)) return null
  const binaryName = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  return {
    key,
    binaryName,
    release: CLIP_ENGINE_RELEASE,
    sha256: CLIP_ENGINE_SHA256[key],
    url: `${CLIP_ENGINE_DOWNLOAD_BASE}/${CLIP_ENGINE_RELEASE}/ffmpeg-${platform}-${arch}.gz`
  }
}

export function createClipEngineManager ({
  rootDir,
  platform = process.platform,
  arch = process.arch,
  fetchImpl = fetch,
  verifyBinaryImpl = null,
  expectedSha256 = null,
  onChanged = () => {}
} = {}) {
  const engineDir = path.resolve(String(rootDir || ''))
  const metaPath = path.join(engineDir, 'version.json')
  const asset = getPlatformClipAsset(platform, arch)
  const binaryPath = asset ? path.join(engineDir, asset.binaryName) : ''

  let activeDownloadPromise = null
  let activeAbortController = null

  function readMeta () {
    try {
      if (!fs.existsSync(metaPath)) return null
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
      return parsed && typeof parsed === 'object' ? parsed : null
    } catch {
      return null
    }
  }

  function getInstalledBinaryPath () {
    if (!binaryPath || !fs.existsSync(binaryPath)) return ''
    return binaryPath
  }

  function getStatus () {
    const installed = Boolean(binaryPath && fs.existsSync(binaryPath))
    const meta = installed ? readMeta() : null
    const installedVersion = String(meta?.version || '')
    let sizeBytes = 0
    if (installed) {
      try { sizeBytes = fs.statSync(binaryPath).size } catch {}
    }
    return {
      supported: Boolean(asset),
      installed,
      installing: Boolean(activeDownloadPromise),
      version: installedVersion,
      targetVersion: CLIP_ENGINE_RELEASE,
      needsUpdate: installed && installedVersion !== CLIP_ENGINE_RELEASE,
      sizeBytes,
      binaryPath: installed ? binaryPath : ''
    }
  }

  function verifyExecutable (candidatePath) {
    if (typeof verifyBinaryImpl === 'function') {
      return Boolean(verifyBinaryImpl(candidatePath))
    }
    try {
      const stat = fs.statSync(candidatePath)
      if (!stat.isFile() || stat.size < 1024) return false
      const probe = spawnSync(candidatePath, ['-version'], { stdio: 'ignore', timeout: 5000, windowsHide: true })
      return probe.status === 0
    } catch {
      return false
    }
  }

  async function install ({ onProgress = () => {} } = {}) {
    if (!asset) {
      return { ok: false, error: 'Clip Maker is not supported on this computer architecture.' }
    }
    if (activeDownloadPromise) return activeDownloadPromise

    const emit = (payload) => {
      try { onProgress(payload) } catch {}
    }

    const controller = new AbortController()
    activeAbortController = controller

    activeDownloadPromise = (async () => {
      const partPath = `${binaryPath}.part`
      try {
        const pinnedSha256 = String(expectedSha256 || asset.sha256 || '').trim().toLowerCase()
        if (!/^[a-f0-9]{64}$/.test(pinnedSha256)) {
          throw new Error('Clip Maker integrity checksum is missing for this platform.')
        }

        await fs.promises.mkdir(engineDir, { recursive: true })
        emit({ state: 'downloading', percent: 0, downloadedBytes: 0, totalBytes: 0 })

        const res = await fetchImpl(asset.url, {
          headers: { 'user-agent': 'Shiro-ClipMaker' },
          redirect: 'follow',
          signal: controller.signal
        })
        if (!res || !res.ok || !res.body) {
          throw new Error('Could not download the Clip Maker add-on right now. Try again later.')
        }

        const totalBytes = Number(res.headers?.get?.('content-length')) || 0
        let downloadedBytes = 0
        let lastPercent = -1
        const hasher = crypto.createHash('sha256')

        const nodeReadable = Readable.fromWeb(res.body)
        const hashTap = new Transform({
          transform (chunk, _enc, cb) {
            hasher.update(chunk)
            downloadedBytes += chunk.length
            const percent = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0
            if (percent !== lastPercent) {
              lastPercent = percent
              emit({ state: 'downloading', percent, downloadedBytes, totalBytes })
            }
            cb(null, chunk)
          }
        })

        const gunzip = zlib.createGunzip()
        const maxUncompressedBytes = 256 * 1024 * 1024
        let uncompressedBytes = 0
        const sizeGuard = new Transform({
          transform (chunk, _enc, cb) {
            uncompressedBytes += chunk.length
            if (uncompressedBytes > maxUncompressedBytes) {
              cb(new Error('Downloaded Clip Maker add-on exceeded maximum allowed size.'))
              return
            }
            cb(null, chunk)
          }
        })
        const outStream = fs.createWriteStream(partPath)
        await pipeline(nodeReadable, hashTap, gunzip, sizeGuard, outStream)

        const actualSha256 = hasher.digest('hex')
        if (actualSha256 !== pinnedSha256) {
          throw new Error('Downloaded Clip Maker add-on failed integrity check.')
        }

        if (platform !== 'win32') {
          try { await fs.promises.chmod(partPath, 0o755) } catch {}
        }

        emit({ state: 'installing', percent: 99, downloadedBytes, totalBytes })
        if (!verifyExecutable(partPath)) {
          throw new Error('Downloaded Clip Maker add-on failed verification.')
        }

        // Replace any older version cleanly on Windows and Unix.
        try {
          await fs.promises.rm(binaryPath, { force: true })
        } catch {}
        await fs.promises.rename(partPath, binaryPath)

        const meta = {
          version: CLIP_ENGINE_RELEASE,
          platform,
          arch,
          installedAt: Date.now()
        }
        await fs.promises.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8')
        try { onChanged(true) } catch {}
        const status = getStatus()
        emit({ state: 'ready', percent: 100, downloadedBytes, totalBytes })
        return { ok: true, ...status }
      } catch (err) {
        try { await fs.promises.rm(partPath, { force: true }) } catch {}
        const aborted = err?.name === 'AbortError' || controller.signal.aborted
        const message = aborted ? 'Download cancelled.' : String(err?.message || err || 'Could not download Clip Maker add-on.')
        emit({ state: aborted ? 'removed' : 'error', percent: 0, error: message })
        return { ok: false, cancelled: aborted, error: message }
      } finally {
        activeDownloadPromise = null
        if (activeAbortController === controller) activeAbortController = null
      }
    })()

    return activeDownloadPromise
  }

  async function remove ({ onProgress = () => {} } = {}) {
    if (activeAbortController) {
      try { activeAbortController.abort() } catch {}
    }
    if (activeDownloadPromise) {
      try { await activeDownloadPromise } catch {}
    }
    try {
      await fs.promises.rm(engineDir, { recursive: true, force: true })
    } catch {}
    try { onChanged(false) } catch {}
    try { onProgress({ state: 'removed', percent: 0 }) } catch {}
    return { ok: true, ...getStatus() }
  }

  async function sync (enabled, { onProgress = () => {} } = {}) {
    if (!enabled) {
      if (fs.existsSync(engineDir)) {
        return remove({ onProgress })
      }
      return { ok: true, ...getStatus() }
    }
    const st = getStatus()
    if (!st.supported) return { ok: false, ...st }
    if (!st.installed || st.needsUpdate) {
      return install({ onProgress })
    }
    return { ok: true, ...st }
  }

  return {
    engineDir,
    binaryPath,
    getInstalledBinaryPath,
    getStatus,
    install,
    remove,
    sync
  }
}
