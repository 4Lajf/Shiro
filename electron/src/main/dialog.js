import { ipcMain, dialog, BrowserWindow } from 'electron'
import { writeFile, stat, realpath } from 'fs/promises'
import path from 'path'
import * as libraryFs from './libraryFs.js'
import { listSiblingAudioTracks } from '../../../client/lib/localFileServer.js'
import { serveLibraryWatch } from './libraryWatch.js'
import { serveDatePatterns } from './datePatterns.js'
import { store } from './util.js'

export default class Dialog {

  constructor (debug) {
    libraryFs.loadLibraryRoots(store)
    const fromAppWindow = (event) => !!event?.sender && event.senderFrame?.parent === null && !!BrowserWindow.fromWebContents(event.sender)
    ipcMain.handle('common:pickFile', async (event, title) => {
      if (!fromAppWindow(event)) return { cancelled: true, error: 'Unauthorized sender' }
      const { filePaths, canceled } = await dialog.showOpenDialog({ title, properties: ['openFile'] })
      if (canceled || !filePaths.length) return { cancelled: true }
      libraryFs.addAllowedPlayer(filePaths[0])
      return { path: filePaths[0] }
    })
    ipcMain.handle('common:pickVideoFile', async (event, title = 'Choose a video file', defaultPath = undefined) => {
      if (!event?.sender || event.senderFrame?.parent !== null || !BrowserWindow.fromWebContents(event.sender)) {
        return { cancelled: true, error: 'Unauthorized sender' }
      }
      const dialogOpts = {
        title,
        properties: ['openFile'],
        filters: [
          { name: 'Video Files', extensions: [...libraryFs.VIDEO_EXT].map((ext) => ext.slice(1)) }
        ]
      }
      if (typeof defaultPath === 'string' && defaultPath.trim()) {
        dialogOpts.defaultPath = defaultPath
      }
      const { filePaths, canceled } = await dialog.showOpenDialog(dialogOpts)
      if (canceled || !filePaths.length) return { cancelled: true }
      const rawPath = filePaths[0]
      try {
        const real = await realpath(rawPath).catch(() => rawPath)
        const info = await stat(real)
        if (!info.isFile()) return { cancelled: true, error: 'Selected path is not a file' }
        const registeredReal = libraryFs.registerPickedVideoFile(real)
        if (!registeredReal) return { cancelled: true, error: 'Unsupported video file type' }
        if (real !== rawPath) libraryFs.registerPickedVideoFile(rawPath)
        return { path: registeredReal, name: path.basename(registeredReal), size: info.size }
      } catch (e) {
        return { cancelled: true, error: e?.message || 'Could not read that file' }
      }
    })
    ipcMain.handle('common:pickFolder', async (event, title) => {
      if (!fromAppWindow(event)) return { cancelled: true, error: 'Unauthorized sender' }
      const { filePaths, canceled } = await dialog.showOpenDialog({ title, properties: ['openDirectory'] })
      if (canceled || !filePaths.length) return { cancelled: true }
      if (filePaths.length) {
        let path = filePaths[0]
        if (!(path.endsWith('\\') || path.endsWith('/'))) {
          if (path.indexOf('\\') !== -1) {
            path += '\\'
          } else if (path.indexOf('/') !== -1) {
            path += '/'
          }
        }
        // Files may later be deleted inside a folder picked here, and nowhere else (libraryFs.js keeps the list).
        libraryFs.addLibraryRoots([path])
        return { path }
      }
    })
    ipcMain.handle('common:pickExtensionFolder', async (event, title = 'Choose an extension folder') => {
      if (!event?.sender || event.senderFrame?.parent !== null || !BrowserWindow.fromWebContents(event.sender)) {
        return { cancelled: true, error: 'Unauthorized sender' }
      }
      const { filePaths, canceled } = await dialog.showOpenDialog({ title, properties: ['openDirectory'] })
      if (canceled || !filePaths.length) return { cancelled: true }
      const folder = filePaths[0]
      libraryFs.addExtensionRoots([folder])
      return { path: folder }
    })
    ipcMain.handle('common:listVideoFiles', (event, roots) => fromAppWindow(event) ? libraryFs.listVideoFiles(roots) : { files: [], errors: [] })
    ipcMain.handle('common:listAudioFiles', (event, roots) => fromAppWindow(event) ? libraryFs.listAudioFiles(roots) : { files: [], errors: [] })
    ipcMain.handle('common:listSiblingAudio', async (event, videoPath) => {
      if (!fromAppWindow(event) || typeof videoPath !== 'string' || !videoPath.trim()) return []
      const check = await libraryFs.isAllowedVideoPathReal(videoPath)
      if (!check.allowed || !check.realPath) return []
      return listSiblingAudioTracks(check.realPath)
    })
    // The Library's folders are watched (libraryWatch.js): the window that named them is told when a video appears or goes
    // there, with no file name; it lists the folders itself. Naming a folder here allows nothing else in it.
    serveLibraryWatch(ipcMain, { fromApp: fromAppWindow })
    // The viewer's hand-set date and time patterns, read once now and handed to the window when it asks (datePatterns.js).
    serveDatePatterns(ipcMain)
    ipcMain.handle('common:deleteFiles', (event, paths) => {
      if (!fromAppWindow(event)) {
        return { deleted: [], failed: [{ path: '', message: 'Unauthorized sender', code: libraryFs.NOT_ALLOWED }] }
      }
      return libraryFs.deleteFiles(paths)
    })
    ipcMain.handle('common:revealInFolder', (event, filePath) => {
      if (!fromAppWindow(event)) return false
      return libraryFs.revealInFolder(filePath)
    })
    ipcMain.handle('common:pathExists', async (event, filePath) => {
      if (!fromAppWindow(event)) return true
      if (typeof filePath !== 'string' || !filePath.trim()) return true
      if (!libraryFs.isLexicallyInRegisteredRoots(filePath)) {
        const vCheck = await libraryFs.isAllowedVideoPathReal(filePath)
        if (!vCheck.allowed) return true
      }
      return libraryFs.pathExists(filePath)
    })
    ipcMain.handle('common:diskSpace', (event) => fromAppWindow(event) ? libraryFs.diskSpace() : [])
    ipcMain.handle('common:diskSpaceFor', (event, folderPath) => fromAppWindow(event) ? libraryFs.diskSpaceFor(folderPath) : null)
    ipcMain.handle('common:defaultDownloadFolder', (event) => fromAppWindow(event) ? libraryFs.defaultDownloadFolder() : null)
    ipcMain.handle('common:exportLog', async () => {
      try {
        const log = await debug.getLogContents()
        const { filePath, canceled } = await dialog.showSaveDialog({
          title: 'Select export location for the log file',
          defaultPath: `shiro-log-${new Date().toISOString().replace(/[:.]/g, '-')}.log`,
          filters: [{ name: 'Log File', extensions: ['log'] }]
        })
        if (canceled || !filePath) return { error: false, cancelled: true }
        await writeFile(filePath, log, { encoding: 'utf8', mode: 0o644 })
        return { error: false }
      } catch (error) {
        console.debug(error)
        return { error: true }
      }
    })
  }
}