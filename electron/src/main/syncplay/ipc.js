import { ipcMain } from 'electron'
import { SyncplayClient } from './client.js'
import Debug from 'debug'

const debug = Debug('ui:syncplay:ipc')

/**
 * @param {{ mainWindow: import('electron').BrowserWindow }} appCtx
 */
export function registerSyncplayIpc (appCtx) {
  /** @type {SyncplayClient | null} */
  let client = null

  const emit = (event, payload) => {
    try {
      appCtx.mainWindow?.webContents?.send('syncplay:event', { event, payload })
    } catch (e) {
      debug('emit failed', e)
    }
  }

  const getClient = () => {
    if (!client) client = new SyncplayClient(emit)
    return client
  }

  ipcMain.handle('syncplay:connect', async (_e, opts) => {
    try {
      return await getClient().connect(opts || {})
    } catch (e) {
      debug('connect failed', e)
      return { ok: false, error: e?.message || 'connect failed' }
    }
  })

  ipcMain.handle('syncplay:disconnect', async () => {
    client?.disconnect()
    return { ok: true }
  })

  ipcMain.handle('syncplay:getState', async () => {
    return client?.snapshot() || { connected: false }
  })

  ipcMain.on('syncplay:setPlaystate', (_e, state) => {
    client?.setPlaystate(state || {})
  })

  ipcMain.on('syncplay:setFile', (_e, file) => {
    client?.setFile(file || null)
  })

  appCtx.mainWindow?.on('closed', () => {
    client?.disconnect()
    client = null
  })
}
