import { channel, getDataPath } from 'bridge'
import { statfs } from 'fs/promises'
import { env, stdout, stderr } from 'node:process'
import { attachCapacitorLocalIndex } from './localIndex.js'
import { installRedactedStreamWriters } from './streamRedaction.js'
import { packSubtitle } from '../../../common/modules/player/subtitleOverJson.js'

async function storageQuota (directory) {
  const { bsize, bavail } = await statfs(directory)
  return bsize * bavail
}

let client
let heartbeatId
function setHeartBeat() {
  heartbeatId = setInterval(() => channel.send('webtorrent-heartbeat'), 500)
}

// Intercept stream writes in webtorrent.js, torbox.js, and localIndex.js, redacting
// tokens before writing to Node stdout/stderr (Android logcat) and before IPC forwarding.
installRedactedStreamWriters({
  stdout,
  stderr,
  onLog: (level, message) => channel.send('torrent:log', { level, message })
})

// Embedded local search index server (persists in DATADIR/local-index across WebTorrent reloads and APK updates).
attachCapacitorLocalIndex(channel, getDataPath)

channel.on('port-init', async() => {
  clearInterval(heartbeatId)
  channel.removeAllListeners('ipc')
  channel.removeAllListeners('torrentPort')
  channel.removeAllListeners('torrent:reload')
  channel.removeAllListeners('main-heartbeat')
  await destroy()

  const port = {
    onmessage: _ => {},
    postMessage: data => {
      channel.send('ipc', { data: packSubtitle(data) })
    }
  }
  channel.on('ipc', a => port.onmessage(a))
  if (!client) {
    setHeartBeat()
    channel.on('torrentPort', () => {
      channel.emit('torrent:port', {
        ports: [port]
      })
    })
  }
  channel.on('torrent:reload', async () => await destroy(true))
  channel.on('main-heartbeat', async settings => {
    clearInterval(heartbeatId)
    await destroy()
    const { default: TorrentClient } = await import('webtorrent-client')
    client = new TorrentClient(channel, storageQuota, 'node', { ...settings, torrentPathNew: (settings.torrentPathNew || env.TMPDIR), TMPDIR: env.TMPDIR }, undefined, null, getDataPath())
  })
})

async function destroy(heartbeat = false) {
  if (client) {
    client.destroy()
    await new Promise(resolve => {
      channel.once('destroyed', resolve)
      setTimeout(resolve, 5_000).unref?.()
    })
    client = null
    if (heartbeat) setHeartBeat()
  }
}