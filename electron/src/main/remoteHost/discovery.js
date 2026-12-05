/**
 * UDP LAN auto-discovery responder for Shiru PC Remote Host (port 41235).
 *
 * When a TV or phone on the same Wi-Fi/LAN sends a `SHIRU-DISCOVER-V1` UDP broadcast/datagram
 * to port 41235, Shiru PC answers directly to the sender with its server name, port, and LAN URL
 * (zero secrets — pairing still requires the 6-digit one-time code or Bearer token).
 */
import dgram from 'node:dgram'

export const DISCOVERY_PORT = 41235
export const DISCOVERY_MAGIC = 'SHIRU-DISCOVER-V1'

/**
 * Create a UDP discovery responder bound to `0.0.0.0:41235` (with `reuseAddr: true`).
 * @param {{
 *   port?: number,
 *   getAnnouncement: () => { serverName: string, serverKind?: string, port: number, url: string | null, tailscaleUrl?: string | null } | null,
 *   log?: (...args: any[]) => void
 * }} opts
 */
export function createLanDiscoveryResponder (opts) {
  const listenPort = Number(opts?.port) || DISCOVERY_PORT
  const log = opts?.log || (() => {})
  /** @type {dgram.Socket | null} */
  let socket = null

  function start () {
    if (socket) return Promise.resolve(true)
    return new Promise((resolve) => {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true })
      let settled = false
      const finish = (ok) => {
        if (settled) return
        settled = true
        resolve(ok)
      }
      sock.on('error', (err) => {
        log('LAN discovery error:', err?.message || err)
        if (!settled) {
          try { sock.close() } catch {}
          finish(false)
        }
      })
      sock.on('message', (msg, rinfo) => {
        const text = msg.toString('utf8').trim()
        if (!text.startsWith(DISCOVERY_MAGIC)) return
        const info = opts.getAnnouncement?.()
        if (!info || !info.url) return
        const reply = Buffer.from(JSON.stringify({
          ok: true,
          protocol: 1,
          serverKind: info.serverKind || 'shiru-pc',
          serverName: info.serverName || 'Shiru PC',
          port: info.port,
          url: info.url,
          ...(info.tailscaleUrl ? { tailscaleUrl: info.tailscaleUrl } : {})
        }), 'utf8')
        try {
          sock.send(reply, rinfo.port, rinfo.address, () => {})
        } catch {}
      })
      sock.bind(listenPort, () => {
        try { sock.setBroadcast(true) } catch {}
        socket = sock
        log(`LAN discovery listening on UDP :${listenPort}`)
        finish(true)
      })
    })
  }

  function stop () {
    const s = socket
    socket = null
    if (!s) return Promise.resolve()
    return new Promise((resolve) => {
      try {
        s.close(() => resolve())
      } catch {
        resolve()
      }
    })
  }

  return { start, stop }
}

/**
 * Send a UDP LAN discovery probe from Node (used by desktop tests & desktop discovery).
 * @param {{ port?: number, timeoutMs?: number, targetHost?: string }} [opts]
 * @returns {Promise<Array<{ serverName: string, serverKind: string, port: number, url: string, tailscaleUrl?: string }>>}
 */
export function probeLanDiscovery ({ port = DISCOVERY_PORT, timeoutMs = 1200, targetHost = '255.255.255.255' } = {}) {
  return new Promise((resolve) => {
    const found = new Map()
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    let done = false
    const finish = () => {
      if (done) return
      done = true
      try { sock.close() } catch {}
      resolve([...found.values()])
    }
    const timer = setTimeout(finish, Math.max(200, timeoutMs))
    timer.unref?.()

    sock.on('error', finish)
    sock.on('message', (msg) => {
      try {
        const data = JSON.parse(msg.toString('utf8'))
        if (data?.ok && data?.url && typeof data.url === 'string') {
          found.set(data.url, {
            serverName: String(data.serverName || 'Shiru PC'),
            serverKind: String(data.serverKind || 'shiru-pc'),
            port: Number(data.port) || 8789,
            url: data.url,
            ...(data.tailscaleUrl ? { tailscaleUrl: data.tailscaleUrl } : {})
          })
        }
      } catch {}
    })
    sock.bind(0, () => {
      try { sock.setBroadcast(true) } catch {}
      const payload = Buffer.from(DISCOVERY_MAGIC, 'utf8')
      sock.send(payload, port, targetHost, () => {})
      if (targetHost !== '127.0.0.1') {
        sock.send(payload, port, '127.0.0.1', () => {})
      }
    })
  })
}
