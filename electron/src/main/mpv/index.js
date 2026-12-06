import { dialog, ipcMain, shell } from 'electron'
import log from 'electron-log'
import { ElectronMpvController } from './controller.js'
import { ElectronMpvThumbnailer } from './thumbnailer.js'
import { detectSubtitleSyncTool, autoSyncSubtitleContent } from './subtitleSync.js'

/**
 * Attach Shiru's main-process `libmpv` IPC handlers to the Electron `App` instance.
 * Every channel is strictly restricted to `mainWindow`'s top-level frame (`fromMainApp`).
 * @param {any} appInstance
 */
export function attachMpv (appInstance) {
  const controller = new ElectronMpvController(appInstance.mainWindow, log)
  const thumbnailer = new ElectronMpvThumbnailer()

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

  ipcMain.handle('mpv:installAnime4K', async (event) => {
    if (!fromMainApp(event)) return { ok: false, error: 'Unauthorized sender' }
    try {
      return await controller.shaderManager.installAnime4K()
    } catch (err) {
      log?.warn?.('[mpv] installAnime4K failed:', err?.message || err)
      return { ok: false, error: err?.message || 'Could not install Anime4K' }
    }
  })

  ipcMain.handle('mpv:removeAnime4K', (event) => {
    if (!fromMainApp(event)) return { ok: false }
    return controller.shaderManager.removeAnime4K()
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

  ipcMain.handle('mpv:checkSubSync', (event) => {
    if (!fromMainApp(event)) return { available: false, tool: '' }
    return detectSubtitleSyncTool()
  })

  ipcMain.handle('mpv:syncSubtitle', async (event, opts) => {
    if (!fromMainApp(event)) return { ok: false, error: 'Unauthorized sender' }
    return autoSyncSubtitleContent(opts || {})
  })

  appInstance.mpv = {
    controller,
    thumbnailer,
    async destroy () {
      await thumbnailer.destroy().catch(() => {})
      await controller.destroy().catch(() => {})
    }
  }
}
