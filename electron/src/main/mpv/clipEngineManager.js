/**
 * On-demand, auto-updated Clip Maker add-on manager for Shiru Desktop (PC only).
 * Downloads the platform-specific static media engine into `<userData>/tools/clip-engine/`
 * only when the user enables Clip & GIF Recording (during setup, in Settings, or on first clip),
 * keeps it updated automatically while enabled, and deletes it completely from disk when turned off.
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { spawnSync } from 'node:child_process'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export const CLIP_ENGINE_RELEASE = 'b6.1.1'
export const CLIP_ENGINE_DOWNLOAD_BASE = 'https://github.com/eugeneware/ffmpeg-static/releases/download'
export const SUPPORTED_CLIP_PLATFORMS = Object.freeze(new Set([
  'win32-x64',
  'darwin-arm64',
  'darwin-x64',
  'linux-x64',
  'linux-arm64'
]))

export function getPlatformClipAsset (platform = process.platform, arch = process.arch) {
  const key = `${platform}-${arch}`
  if (!SUPPORTED_CLIP_PLATFORMS.has(key)) return null
  const binaryName = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  return {
    key,
    binaryName,
    release: CLIP_ENGINE_RELEASE,
    url: `${CLIP_ENGINE_DOWNLOAD_BASE}/${CLIP_ENGINE_RELEASE}/ffmpeg-${platform}-${arch}.gz`
  }
}

export function createClipEngineManager ({
  rootDir,
  platform = process.platform,
  arch = process.arch,
  fetchImpl = fetch,
  verifyBinaryImpl = null,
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
        await fs.promises.mkdir(engineDir, { recursive: true })
        emit({ state: 'downloading', percent: 0, downloadedBytes: 0, totalBytes: 0 })

        const res = await fetchImpl(asset.url, {
          headers: { 'user-agent': 'Shiru-ClipMaker' },
          redirect: 'follow',
          signal: controller.signal
        })
        if (!res || !res.ok || !res.body) {
          throw new Error(`Download server answered ${res?.status || 'with an error'}.`)
        }

        const totalBytes = Number(res.headers?.get?.('content-length')) || 0
        let downloadedBytes = 0
        let lastPercent = -1

        const nodeReadable = Readable.fromWeb(res.body)
        nodeReadable.on('data', (chunk) => {
          downloadedBytes += chunk.length
          const percent = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0
          if (percent !== lastPercent) {
            lastPercent = percent
            emit({ state: 'downloading', percent, downloadedBytes, totalBytes })
          }
        })

        const gunzip = zlib.createGunzip()
        const outStream = fs.createWriteStream(partPath)
        await pipeline(nodeReadable, gunzip, outStream)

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
