import { channel, getDataPath } from 'bridge'
import { statfs } from 'fs/promises'
import { env, stdout, stderr } from 'node:process'
import { attachCapacitorLocalIndex } from './localIndex.js'
import { packSubtitle } from '../../../common/modules/player/subtitleOverJson.js'

async function storageQuota (directory) {
  const { bsize, bavail } = await statfs(directory)
  return bsize * bavail
}

let client
let heartbeatId
let clientGeneration = 0
let destroyingPromise = null
function setHeartBeat () {
  clearInterval(heartbeatId)
  heartbeatId = setInterval(() => channel.send('webtorrent-heartbeat'), 500)
}

// Intercept stream writes in webtorrent.js and forward them over IPC for logging.
const originalStderrWrite = stderr.write.bind(stderr)
stderr.write = (data, ...args) => {
  originalStderrWrite(data, ...args)
  channel.send('torrent:log', { level: 'error', message: typeof data === 'string' ? data.trim() : data.toString().trim() })
}
const originalStdoutWrite = stdout.write.bind(stdout)
stdout.write = (data, ...args) => {
  originalStdoutWrite(data, ...args)
  channel.send('torrent:log', { level: 'debug', message: typeof data === 'string' ? data.trim() : data.toString().trim() })
}

// Embedded local search index server (persists in DATADIR/local-index across WebTorrent reloads and APK updates).
attachCapacitorLocalIndex(channel, getDataPath)

channel.on('port-init', async () => {
  const generation = ++clientGeneration
  clearInterval(heartbeatId)
  channel.removeAllListeners('ipc')
  channel.removeAllListeners('torrentPort')
  channel.removeAllListeners('torrent:reload')
  channel.removeAllListeners('main-heartbeat')
  await destroy()
  if (generation !== clientGeneration) return

  const port = {
    onmessage: _ => {},
    postMessage: data => {
      channel.send('ipc', { data: packSubtitle(data) })
    }
  }
  channel.on('ipc', a => {
    const msg = a?.data
    if (msg?.type === 'stage' && msg?.data?.id && typeof msg.data.id === 'object' && typeof msg.data.id.__shiroB64Bytes === 'string') {
      msg.data.id = Buffer.from(msg.data.id.__shiroB64Bytes, 'base64')
    }
    port.onmessage(a)
  })
  channel.on('torrentPort', () => {
    channel.emit('torrent:port', {
      ports: [port]
    })
  })
  channel.on('torrent:reload', async () => {
    const reloadGen = ++clientGeneration
    clearInterval(heartbeatId)
    await destroy()
    if (reloadGen !== clientGeneration) return
    setHeartBeat()
  })
  channel.on('main-heartbeat', async settings => {
    clearInterval(heartbeatId)
    const hbGen = ++clientGeneration
    await destroy()
    if (hbGen !== clientGeneration) return
    const { default: TorrentClient } = await import('webtorrent-client')
    if (hbGen !== clientGeneration) return
    client = new TorrentClient(channel, storageQuota, 'node', { ...settings, torrentPathNew: (settings.torrentPathNew || env.TMPDIR), TMPDIR: env.TMPDIR }, undefined, null, getDataPath())
  })
  if (!client) setHeartBeat()
})

async function destroy () {
  if (destroyingPromise) {
    await destroyingPromise
    return
  }
  const prev = client
  if (!prev) return
  client = null
  destroyingPromise = (async () => {
    try { prev.destroy() } catch {}
    await new Promise(resolve => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        try { channel.removeListener?.('destroyed', done) } catch {}
        resolve()
      }
      const timer = setTimeout(done, 5_000)
      timer.unref?.()
      channel.once('destroyed', done)
    })
  })()
  try {
    await destroyingPromise
  } finally {
    destroyingPromise = null
  }
}