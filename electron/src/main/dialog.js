import { ipcMain, dialog } from 'electron'
import { writeFile } from 'fs/promises'
import * as libraryFs from './libraryFs.js'

export default class Dialog {

  constructor (debug) {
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
        // Register the picked folder as an allowed library root so later deletes
        // (which never trust renderer-supplied allowedRoots) can operate on it.
        libraryFs.addLibraryRoots([path])
        return { path }
      }
    })
    ipcMain.handle('common:listVideoFiles', (_e, roots) => libraryFs.listVideoFiles(roots))
    ipcMain.handle('common:deleteFiles', (_e, paths, allowedRoots) => libraryFs.deleteFiles(paths, allowedRoots))
    ipcMain.handle('common:revealInFolder', (_e, filePath) => libraryFs.revealInFolder(filePath))
    ipcMain.handle('common:registerLibraryRoots', (_e, roots) => libraryFs.registerLibraryRoots(roots))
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