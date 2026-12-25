import { ipcRenderer } from 'electron'
import { statfs } from 'fs/promises'
import { reportUncaught } from '../main/workerExit.js'
import { watchParent } from '../main/parentWatch.js'

// For the app's log, should this process end: the main process names the last error nothing caught here.
reportUncaught(process, (channel, text) => ipcRenderer.send(channel, text))

// The app's main process gone (killed, crashed): this window has nobody to download for and must not stay behind using a
// processor. The client gets a moment to close its files, then the process ends.
watchParent({
  exit: () => {
    try { globalThis.client?.destroy() } catch (_) {}
    setTimeout(() => process.exit(0), 1_500)
  }
})

async function storageQuota (directory) {
  const { bsize, bavail } = await statfs(directory)
  return bsize * bavail
}

let heartbeatId
let clientGeneration = 0
let activeLocalFile = null
let latestMainAllowlist = null
function setHeartBeat() {
  clearInterval(heartbeatId)
  heartbeatId = setInterval(() => ipcRenderer.send('webtorrent-heartbeat'), 500)
}

setHeartBeat()
ipcRenderer.on('main:allowlistUpdate', (_event, allowlist) => {
  if (!allowlist || typeof allowlist !== 'object') return
  latestMainAllowlist = allowlist
  if (globalThis.client && !globalThis.client.destroyed) {
    globalThis.client.setMainAllowlist?.(allowlist)
  }
})
ipcRenderer.on('main-heartbeat', async (event, settings) => {
  clearInterval(heartbeatId)
  const generation = ++clientGeneration
  const previous = globalThis.client
  if (previous && !previous.destroyed) {
    try { previous.destroy() } catch (_) {}
  }
  const initialAllowlist = settings?._mainAllowlist || latestMainAllowlist
  if (initialAllowlist) latestMainAllowlist = initialAllowlist
  const cleanSettings = settings && typeof settings === 'object' ? { ...settings } : {}
  delete cleanSettings._mainAllowlist
  const dataFolder = typeof cleanSettings._dataFolder === 'string' ? cleanSettings._dataFolder : ''
  delete cleanSettings._dataFolder
  const { default: TorrentClient } = await import('webtorrent-client')
  // A second heartbeat can arrive while webpack is resolving the client module. Only the
  // newest request gets a worker; otherwise two live clients can both emit File#done events.
  if (generation !== clientGeneration) return
  globalThis.client = new TorrentClient(ipcRenderer, storageQuota, 'node', cleanSettings, undefined, latestMainAllowlist || initialAllowlist, dataFolder)
  if (activeLocalFile) {
    globalThis.client.openLocalFile?.(activeLocalFile)
  }
})
ipcRenderer.on('torrent:reload', async () => {
  const generation = ++clientGeneration
  globalThis.client?.destroy()
  await new Promise(resolve => {
    ipcRenderer.once('destroyed', resolve)
    setTimeout(resolve, 5000).unref?.()
  })
  // A fresh main-heartbeat may have installed a newer client while the destroyed worker was
  // settling. Its reload continuation must not restart a heartbeat for the obsolete client.
  if (generation !== clientGeneration) return
  setHeartBeat()
})
globalThis.clearActiveLocalFile = () => {
  activeLocalFile = null
}
ipcRenderer.on('local:open', (_event, file) => {
  activeLocalFile = file
  if (globalThis.client && !globalThis.client.destroyed) {
    globalThis.client.openLocalFile?.(file)
  }
})