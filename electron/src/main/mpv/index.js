import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { app, dialog, ipcMain, shell } from 'electron'
import log from 'electron-log'
import { ElectronMpvController } from './controller.js'
import { ElectronMpvThumbnailer } from './thumbnailer.js'
import { inspectMedia, NOT_A_VIDEO } from './mediaHead.js'
import { detectSubtitleSyncTool, autoSyncSubtitleContent } from './subtitleSync.js'
import { exportAnimeClip, cancelActiveClipExport, getClipRecorderStatus } from './clipRecorder.js'
import { createClipEngineManager } from './clipEngineManager.js'
import { registerManagedFfmpegResolver, clearFfmpegPathCache } from '../remoteHost/transcode.js'
import { decodeSubtitleBytes } from '../../../../common/modules/player/subtitleEncoding.js'
import * as libraryFs from '../libraryFs.js'

const WINDOWS_RESERVED_STEM = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i

export function getDefaultClipsDir () {
  try {
    return path.join(app.getPath('videos'), 'Shiro Clips')
  } catch {
    return path.join(app.getPath('userData'), 'clips')
  }
}

export function getDefaultScreenshotDir () {
  try {
    return path.join(app.getPath('pictures'), 'Shiro')
  } catch {
    return path.join(app.getPath('userData'), 'screenshots')
  }
}

export function sanitizeScreenshotFilename (rawName = '') {
  const base = path.basename(String(rawName || '')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim()
  let stem = base.replace(/\.(png|jpe?g|webp)$/i, '').replace(/[. ]+$/, '').slice(0, 120) || `Shiro-${new Date().toISOString().replace(/[:.]/g, '-')}`
  if (WINDOWS_RESERVED_STEM.test(stem)) stem = `_${stem}`
  const extMatch = base.match(/\.(png|jpe?g|webp)$/i)
  const ext = extMatch ? extMatch[0].toLowerCase() : '.png'
  return `${stem}${ext}`
}

/** The folder screenshots go to. `isOther`: the chosen one cannot be used now (its drive is away), and this is the usual one. */
async function screenshotDirFor (folder = '') {
  const trimmed = typeof folder === 'string' ? folder.trim() : ''
  if (trimmed) {
    const resolved = path.resolve(trimmed)
    const defaultDir = path.resolve(getDefaultScreenshotDir())
    if (resolved === defaultDir) return { dir: resolved, isOther: false }
    const check = await libraryFs.isPathInRegisteredRoots(resolved)
    if (check?.allowed && check.resolvedPath) {
      return { dir: check.resolvedPath, isOther: false }
    }
  }
  return { dir: getDefaultScreenshotDir(), isOther: !!trimmed }
}

export async function saveScreenshotToDisk ({ bytes, base64, filename = '', folder = '' } = {}) {
  const buf = bytes instanceof Uint8Array
    ? Buffer.from(bytes)
    : (typeof base64 === 'string' && base64.length ? Buffer.from(base64, 'base64') : null)
  if (!buf || !buf.byteLength) return { ok: false, error: 'Empty screenshot image' }
  if (buf.byteLength > 20 * 1024 * 1024) return { ok: false, error: 'Screenshot exceeds 20 MB limit' }
  const { dir: targetDir, isOther } = await screenshotDirFor(folder)
  const safeName = sanitizeScreenshotFilename(filename)
  await fs.promises.mkdir(targetDir, { recursive: true })
  const ext = path.extname(safeName)
  const stem = safeName.slice(0, -ext.length)
  let finalPath = path.join(targetDir, safeName)
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      await fs.promises.writeFile(finalPath, buf, { flag: 'wx' })
      return { ok: true, path: finalPath, filename: path.basename(finalPath), folder: targetDir, ...(isOther ? { isOtherFolder: true } : {}) }
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err
      finalPath = path.join(targetDir, `${stem}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}${ext}`)
    }
  }
  return { ok: false, error: 'Could not allocate unique screenshot filename' }
}

/**
 * Attach Shiro's main-process `libmpv` IPC handlers to the Electron `App` instance.
 * Every channel is strictly restricted to `mainWindow`'s top-level frame (`fromMainApp`).
 * @param {any} appInstance
 */
export function attachMpv (appInstance) {
  const controller = new ElectronMpvController(appInstance.mainWindow, log)
  const thumbnailer = new ElectronMpvThumbnailer()
  const clipEngine = createClipEngineManager({
    rootDir: path.join(app.getPath('userData'), 'tools', 'clip-engine'),
    onChanged: () => clearFfmpegPathCache()
  })
  registerManagedFfmpegResolver(() => clipEngine.getInstalledBinaryPath())

  const emitClipEngineProgress = (payload) => {
    try {
      if (appInstance.mainWindow && !appInstance.mainWindow.isDestroyed()) {
        appInstance.mainWindow.webContents.send('mpv:clipEngineProgress', payload)
      }
    } catch {}
  }

  const fromMainApp = (event) => (
    !!appInstance.mainWindow &&
    !appInstance.mainWindow.isDestroyed() &&
    event.sender === appInstance.mainWindow.webContents &&
    !!event.senderFrame &&
    event.senderFrame.parent === null
  )

  ipcMain.on('mpv:receiverReady', (event, attached) => {
    if (!fromMainApp(event)) return
    controller.setReceiverAttached(!!attached)
  })

  ipcMain.handle('mpv:init', (event, opts) => {
    if (!fromMainApp(event)) return { ok: false, error: 'Unauthorized sender' }
    return controller.init(opts)
  })

  ipcMain.on('mpv:resize', (event, width, height) => {
    if (!fromMainApp(event)) return
    controller.resize(width, height)
  })

  ipcMain.handle('mpv:load', (event, opts) => {
    if (!fromMainApp(event)) return { ok: false, error: 'Unauthorized sender' }
    return controller.load(opts)
  })

  ipcMain.handle('mpv:stop', (event) => {
    if (!fromMainApp(event)) return
    controller.stop()
    thumbnailer.stop()
  })

  ipcMain.handle('mpv:command', (event, args) => {
    if (!fromMainApp(event) || !Array.isArray(args)) return -1
    return controller.command(...args)
  })

  ipcMain.handle('mpv:setProperty', (event, name, value) => {
    if (!fromMainApp(event)) return -1
    return controller.setProperty(name, value)
  })

  ipcMain.handle('mpv:getProperty', (event, name, format) => {
    if (!fromMainApp(event)) return null
    return controller.getProperty(name, format)
  })

  ipcMain.handle('mpv:addSubtitleContent', (event, opts) => {
    if (!fromMainApp(event)) return { ok: false }
    return controller.addSubtitleContent(opts)
  })

  ipcMain.handle('mpv:getStats', (event) => {
    if (!fromMainApp(event)) return {}
    return controller.getStats()
  })

  ipcMain.handle('mpv:screenshot', (event, opts) => {
    if (!fromMainApp(event)) return null
    return controller.screenshot(opts)
  })

  ipcMain.handle('mpv:getThumbnail', (event, opts) => {
    if (!fromMainApp(event)) return null
    return thumbnailer.getThumbnail(opts)
  })

  ipcMain.handle('mpv:listShaders', (event) => {
    if (!fromMainApp(event)) return { ok: false, supported: false }
    return controller.shaderManager.listShaders()
  })

  ipcMain.handle('mpv:importShaders', async (event) => {
    if (!fromMainApp(event)) return { ok: false, cancelled: true }
    const picked = await dialog.showOpenDialog(appInstance.mainWindow, {
      title: 'Import mpv GLSL Shader(s)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'mpv GLSL Shaders', extensions: ['glsl', 'hook'] }
      ]
    })
    if (picked.canceled || !picked.filePaths?.length) {
      return { ...controller.shaderManager.listShaders(), cancelled: true, imported: [], rejected: [] }
    }
    return controller.shaderManager.importShaderFiles(picked.filePaths)
  })

  ipcMain.handle('mpv:deleteCustomShader', (event, name) => {
    if (!fromMainApp(event)) return { ok: false }
    return controller.shaderManager.deleteCustomShader(name)
  })

  ipcMain.handle('mpv:openShadersFolder', async (event) => {
    if (!fromMainApp(event)) return false
    controller.shaderManager.listShaders()
    const err = await shell.openPath(controller.shaderManager.shaderRoot)
    return !err
  })

  ipcMain.handle('mpv:getAudioDevices', (event) => {
    if (!fromMainApp(event)) return []
    return controller.getAudioDevices()
  })

  ipcMain.handle('mpv:getSubtitleText', (event) => {
    if (!fromMainApp(event)) return { primary: '', secondary: '' }
    return controller.getSubtitleText()
  })

  ipcMain.handle('mpv:saveScreenshot', async (event, opts) => {
    if (!fromMainApp(event)) return { ok: false, error: 'Unauthorized sender' }
    try {
      return await saveScreenshotToDisk(opts || {})
    } catch (err) {
      return { ok: false, error: String(err?.message || err) }
    }
  })

  ipcMain.handle('mpv:checkSubSync', (event) => {
    if (!fromMainApp(event)) return { available: false, tool: '' }
    return detectSubtitleSyncTool()
  })

  ipcMain.handle('mpv:syncSubtitle', async (event, opts) => {
    if (!fromMainApp(event)) return { ok: false, error: 'Unauthorized sender' }
    return autoSyncSubtitleContent(opts || {})
  })

  ipcMain.handle('mpv:getRecorderStatus', (event) => {
    if (!fromMainApp(event)) return { available: false, installed: false, installing: false, busy: false, folder: '' }
    const engineStatus = clipEngine.getStatus()
    const rec = getClipRecorderStatus()
    return {
      ...engineStatus,
      available: engineStatus.installed || rec.available,
      busy: rec.busy,
      folder: getDefaultClipsDir()
    }
  })

  ipcMain.handle('mpv:installClipEngine', async (event) => {
    if (!fromMainApp(event)) return { ok: false, error: 'Unauthorized sender' }
    return clipEngine.install({ onProgress: emitClipEngineProgress })
  })

  ipcMain.handle('mpv:removeClipEngine', async (event) => {
    if (!fromMainApp(event)) return { ok: false, error: 'Unauthorized sender' }
    cancelActiveClipExport()
    return clipEngine.remove({ onProgress: emitClipEngineProgress })
  })

  ipcMain.handle('mpv:syncClipEngine', async (event, enabled) => {
    if (!fromMainApp(event)) return { ok: false, error: 'Unauthorized sender' }
    if (!enabled) cancelActiveClipExport()
    return clipEngine.sync(Boolean(enabled), { onProgress: emitClipEngineProgress })
  })

  ipcMain.handle('mpv:exportClip', async (event, opts) => {
    if (!fromMainApp(event)) return { ok: false, error: 'Unauthorized sender' }
    try {
      const payload = { ...(opts || {}) }
      // Resolve current mpv file path & active subtitle index inside main process.
      const mediaInfo = controller.getActiveMediaInfo?.() || { path: '', subStreamIndex: 0 }
      if (!payload.videoPath && mediaInfo.path) {
        payload.videoPath = mediaInfo.path
      }
      // Enforce the same path & protocol boundary as mpv:load / thumbnailer / subtitleSync:
      // allow only http(s) URLs or local files inside registered library roots / active playing path.
      const rawVideoPath = String(payload.videoPath || '').trim()
      if (!rawVideoPath) {
        return { ok: false, error: 'No video is loaded.' }
      }
      if (/^[a-z][a-z0-9+.-]*:/i.test(rawVideoPath) && !/^[a-z]:[\\/]/i.test(rawVideoPath)) {
        let parsedUrl
        try { parsedUrl = new URL(rawVideoPath) } catch { parsedUrl = null }
        if (!parsedUrl || (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:')) {
          return { ok: false, error: 'Unsupported video source for clip export.' }
        }
        payload.videoPath = parsedUrl.toString()
      } else {
        const activeMatches = Boolean(mediaInfo.path && path.resolve(rawVideoPath) === path.resolve(mediaInfo.path))
        if (!activeMatches) {
          const allowed = await libraryFs.isAllowedVideoPathReal(rawVideoPath).catch(() => ({ allowed: false }))
          if (!allowed?.allowed || !allowed.realPath) {
            return { ok: false, error: 'Video file is outside authorized library folders.' }
          }
          payload.videoPath = libraryFs.exactPath(allowed.realPath)
        }
      }
      // ffmpeg follows a list that calls itself a video as well.
      const media = await inspectMedia(payload.videoPath, payload.headers)
      if (media.isRefused) return { ok: false, error: NOT_A_VIDEO }
      payload.videoPath = media.target
      payload.headers = media.headers
      if (payload.subStreamIndex === undefined && Number.isInteger(mediaInfo.subStreamIndex)) {
        payload.subStreamIndex = mediaInfo.subStreamIndex
      }
      // If an external path-loaded subtitle track was active without renderer-cached content,
      // read it safely from authorized library roots / same video folder / Shiro's mpv-subs temp dir.
      if (payload.includeSubs && !String(payload.subtitleContent || '').trim() && typeof payload.subtitlePath === 'string' && payload.subtitlePath.trim()) {
        const rawSubPath = payload.subtitlePath.trim()
        const subExt = path.extname(rawSubPath).toLowerCase()
        if (['.ass', '.ssa', '.srt', '.vtt'].includes(subExt)) {
          try {
            const realSub = await fs.promises.realpath(rawSubPath)
            const inRoot = (await libraryFs.isPathInRegisteredRoots(realSub).catch(() => ({ allowed: false })))?.allowed
            const videoDir = (!/^https?:\/\//i.test(payload.videoPath) && payload.videoPath)
              ? await fs.promises.realpath(path.dirname(payload.videoPath)).catch(() => '')
              : ''
            const inVideoDir = Boolean(videoDir && (path.dirname(realSub).toLowerCase() === videoDir.toLowerCase()))
            const subTmpBase = path.join(app.getPath('userData'), 'tmp', 'mpv-subs')
            const subTmpDir = await fs.promises.realpath(subTmpBase).catch(() => path.resolve(subTmpBase))
            const inSubTmp = realSub.toLowerCase().startsWith(subTmpDir.toLowerCase() + path.sep)
            if (inRoot || inVideoDir || inSubTmp) {
              const st = await fs.promises.stat(realSub)
              if (st.isFile() && st.size <= 25 * 1024 * 1024) {
                const rawBytes = await fs.promises.readFile(realSub)
                payload.subtitleContent = decodeSubtitleBytes(new Uint8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength))
                if (!payload.subtitleName) payload.subtitleName = path.basename(realSub)
              }
            }
          } catch {}
        }
      }
      delete payload.subtitlePath
      // Restrict output directory to Shiro's clips folder or a registered library root.
      let safeFolder = getDefaultClipsDir()
      if (typeof payload.folder === 'string' && payload.folder.trim()) {
        const resolved = path.resolve(payload.folder.trim())
        if (resolved === path.resolve(safeFolder)) {
          safeFolder = resolved
        } else {
          const check = await libraryFs.isPathInRegisteredRoots(resolved)
          if (check?.allowed && check.resolvedPath) safeFolder = check.resolvedPath
        }
      }
      payload.folder = safeFolder
      return await exportAnimeClip(payload)
    } catch (err) {
      return { ok: false, error: String(err?.message || err) }
    }
  })

  ipcMain.handle('mpv:cancelClipExport', (event) => {
    if (!fromMainApp(event)) return false
    return cancelActiveClipExport()
  })

  ipcMain.handle('mpv:openClipsFolder', async (event) => {
    if (!fromMainApp(event)) return false
    const dir = getDefaultClipsDir()
    await fs.promises.mkdir(dir, { recursive: true })
    const err = await shell.openPath(dir)
    return !err
  })

  appInstance.mpv = {
    controller,
    thumbnailer,
    async destroy () {
      cancelActiveClipExport()
      await thumbnailer.destroy().catch(() => {})
      await controller.destroy().catch(() => {})
    }
  }
}
