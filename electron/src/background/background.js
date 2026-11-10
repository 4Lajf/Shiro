import { ipcRenderer } from 'electron'
import { statfs } from 'fs/promises'
import { reportUncaught } from '../main/workerExit.js'

// For the app's log, should this process end: the main process names the last error nothing caught here.
reportUncaught(process, (channel, text) => ipcRenderer.send(channel, text))

async function storageQuota (directory) {
  const { bsize, bavail } = await statfs(directory)
  return bsize * bavail
}

let heartbeatId
let clientGeneration = 0
function setHeartBeat() {
  clearInterval(heartbeatId)
  heartbeatId = setInterval(() => ipcRenderer.send('webtorrent-heartbeat'), 500)
}

setHeartBeat()
ipcRenderer.on('main-heartbeat', async (event, settings) => {
  clearInterval(heartbeatId)
  const generation = ++clientGeneration
  const previous = globalThis.client
  if (previous && !previous.destroyed) {
    try { previous.destroy() } catch (_) {}
  }
  const { default: TorrentClient } = await import('webtorrent-client')
  // A second heartbeat can arrive while webpack is resolving the client module. Only the
  // newest request gets a worker; otherwise two live clients can both emit File#done events.
  if (generation !== clientGeneration) return
  globalThis.client = new TorrentClient(ipcRenderer, storageQuota, 'node', settings)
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