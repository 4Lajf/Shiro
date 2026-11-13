import { ipcMain, dialog } from 'electron'
import { writeFile } from 'fs/promises'
import * as libraryFs from './libraryFs.js'
import { serveLibraryWatch } from './libraryWatch.js'
import { serveDatePatterns } from './datePatterns.js'
import { store } from './util.js'

export default class Dialog {

  constructor (debug) {
    libraryFs.loadLibraryRoots(store)
    ipcMain.handle('common:pickFile', async (event, title) => {
      const { filePaths, canceled } = await dialog.showOpenDialog({ title, properties: ['openFile'] })
      if (canceled || !filePaths.length) return { cancelled: true }
      return { path: filePaths[0] }
    })
    ipcMain.handle('common:pickFolder', async (event, title) => {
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
    ipcMain.handle('common:listVideoFiles', (_e, roots) => libraryFs.listVideoFiles(roots))
    // The Library's folders are watched (libraryWatch.js): the window that named them is told when a video appears or goes
    // there, with no file name; it lists the folders itself. Naming a folder here allows nothing else in it.
    serveLibraryWatch(ipcMain)
    // The viewer's hand-set date and time patterns, read once now and handed to the window when it asks (datePatterns.js).
    serveDatePatterns(ipcMain)
    ipcMain.handle('common:deleteFiles', (_e, paths) => libraryFs.deleteFiles(paths))
    ipcMain.handle('common:revealInFolder', (_e, filePath) => libraryFs.revealInFolder(filePath))
    ipcMain.handle('common:pathExists', (_e, filePath) => libraryFs.pathExists(filePath))
    ipcMain.handle('common:diskSpace', () => libraryFs.diskSpace())
    ipcMain.handle('common:defaultDownloadFolder', () => libraryFs.defaultDownloadFolder())
    ipcMain.handle('common:exportLog', async () => {
      try {
        const log = await debug.getLogContents()
        const { filePath, canceled } = await dialog.showSaveDialog({
          title: 'Select export location for the log file',
          defaultPath: `shiru-log-${new Date().toISOString().replace(/[:.]/g, '-')}.log`,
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