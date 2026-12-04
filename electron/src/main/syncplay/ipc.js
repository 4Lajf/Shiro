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

  const fromMain = (event) => (
    event?.sender === appCtx.mainWindow?.webContents &&
    event?.senderFrame?.parent === null
  )

  const getClient = () => {
    if (!client) client = new SyncplayClient(emit)
    return client
  }

  ipcMain.handle('syncplay:connect', async (e, opts) => {
    if (!fromMain(e)) return { ok: false, error: 'Unauthorized sender' }
    try {
      return await getClient().connect(opts || {})
    } catch (err) {
      debug('connect failed', err)
      return { ok: false, error: err?.message || 'connect failed' }
    }
  })

  ipcMain.handle('syncplay:disconnect', async (e) => {
    if (!fromMain(e)) return { ok: false, error: 'Unauthorized sender' }
    client?.disconnect()
    return { ok: true }
  })

  ipcMain.handle('syncplay:getState', async (e) => {
    if (!fromMain(e)) return { connected: false }
    return client?.snapshot() || { connected: false }
  })

  ipcMain.on('syncplay:setPlaystate', (e, state) => {
    if (!fromMain(e)) return
    client?.setPlaystate(state || {})
  })

  ipcMain.on('syncplay:updatePosition', (e, state) => {
    if (!fromMain(e)) return
    client?.updatePosition(state || {})
  })

  ipcMain.on('syncplay:setFile', (e, file) => {
    if (!fromMain(e)) return
    client?.setFile(file || null)
  })

  ipcMain.handle('syncplay:sendChat', async (e, message) => {
    if (!fromMain(e)) return { ok: false, error: 'Unauthorized sender' }
    return client?.sendChat(message) || { ok: false, error: 'Not connected' }
  })

  ipcMain.handle('syncplay:setReady', async (e, opts) => {
    if (!fromMain(e)) return { ok: false, error: 'Unauthorized sender' }
    const { isReady, manuallyInitiated = true } = opts || {}
    return client?.setReady(!!isReady, manuallyInitiated) || { ok: false, error: 'Not connected' }
  })

  ipcMain.handle('syncplay:changeRoom', async (e, room) => {
    if (!fromMain(e)) return { ok: false, error: 'Unauthorized sender' }
    return client?.changeRoom(room) || { ok: false, error: 'Not connected' }
  })

  ipcMain.handle('syncplay:authenticateController', async (e, opts) => {
    if (!fromMain(e)) return { ok: false, error: 'Unauthorized sender' }
    const { password, room } = opts || {}
    return client?.authenticateController(password, room) || { ok: false, error: 'Not connected' }
  })

  ipcMain.handle('syncplay:setPlaylist', async (e, files) => {
    if (!fromMain(e)) return { ok: false, error: 'Unauthorized sender' }
    return client?.setPlaylist(files) || { ok: false, error: 'Not connected' }
  })

  ipcMain.handle('syncplay:setPlaylistIndex', async (e, index) => {
    if (!fromMain(e)) return { ok: false, error: 'Unauthorized sender' }
    return client?.setPlaylistIndex(index) || { ok: false, error: 'Not connected' }
  })

  ipcMain.on('syncplay:requestList', (e) => {
    if (!fromMain(e)) return
    client?.requestList()
  })

  appCtx.mainWindow?.on('closed', () => {
    client?.disconnect()
    client = null
  })
}
