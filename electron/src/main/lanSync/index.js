import { ipcMain } from 'electron'
import log from 'electron-log'
import { createLanSyncService } from './service.js'

/**
 * Attach automatic LAN Library Sync to Electron's main process.
 * Broadcasts & receives library data (offline list, notes, episode progress in episodes & minutes/seconds)
 * across all Shiro devices on the same local network with zero manual pairing.
 *
 * @param {import('../app.js').default} appCtx
 */
export function attachLanSync (appCtx) {
  const fromApp = (event) =>
    !!appCtx.mainWindow &&
    !appCtx.mainWindow.isDestroyed() &&
    event.sender === appCtx.mainWindow.webContents &&
    !!event.senderFrame &&
    event.senderFrame.parent === null

  function sendToRenderer (channel, payload) {
    const wc = appCtx.mainWindow?.webContents
    if (!wc || wc.isDestroyed()) return false
    try {
      wc.send(channel, payload)
      return true
    } catch {
      return false
    }
  }

  const service = createLanSyncService({
    onRemoteUpdate: (payload, peer) => {
      sendToRenderer('lanSync:remoteUpdate', { payload, peer: peer ? { deviceId: peer.deviceId, deviceName: peer.deviceName, deviceKind: peer.deviceKind, ip: peer.ip } : null })
    },
    onPeersChange: (peers) => {
      sendToRenderer('lanSync:peers', peers)
    },
    log: (...args) => log.info('[lan-sync]', ...args)
  })

  ipcMain.handle('lanSync:configure', async (event, opts = {}) => {
    if (!fromApp(event)) return null
    const enabled = opts?.enabled !== false
    if (!enabled) {
      await service.stop()
      return service.getStatus()
    }
    return service.start({
      deviceId: opts?.deviceId,
      deviceName: opts?.deviceName,
      deviceKind: opts?.deviceKind
    })
  })

  ipcMain.handle('lanSync:syncSnapshot', (event, snapshot) => {
    if (!fromApp(event)) return false
    service.updateSnapshot(snapshot)
    return true
  })

  ipcMain.handle('lanSync:broadcastDelta', (event, delta) => {
    if (!fromApp(event)) return false
    return service.broadcastDelta(delta)
  })

  ipcMain.handle('lanSync:triggerDiscovery', (event) => {
    if (!fromApp(event)) return false
    return service.triggerDiscovery()
  })

  ipcMain.handle('lanSync:getStatus', (event) => {
    if (!fromApp(event)) return null
    return service.getStatus()
  })

  appCtx.lanSync = {
    destroy: () => service.destroy(),
    getStatus: () => service.getStatus()
  }
  return appCtx.lanSync
}
