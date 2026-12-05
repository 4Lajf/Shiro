import { ipcMain } from 'electron'
import log from 'electron-log'
import { ElectronMpvController } from './controller.js'
import { ElectronMpvThumbnailer } from './thumbnailer.js'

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

  appInstance.mpv = {
    controller,
    thumbnailer,
    async destroy () {
      await thumbnailer.destroy().catch(() => {})
      await controller.destroy().catch(() => {})
    }
  }
}
