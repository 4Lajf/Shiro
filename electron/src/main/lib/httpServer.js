/**
 * Shared HTTP server lifecycle and JSON body reading helpers for Electron embedded
 * servers (`remoteHost/server.js`, `localIndex/server.js`, `lanSync/service.js`).
 */
import http from 'node:http'

/**
 * Start an HTTP server on `bindHost:targetPort` and attach a post-listening runtime
 * error listener so socket/server errors never become unhandled EventEmitter crashes.
 * @param {(req: http.IncomingMessage, res: http.ServerResponse) => void} handler
 * @param {string} bindHost
 * @param {number} targetPort
 * @param {(err: any) => void} [onRuntimeError]
 * @returns {Promise<{ server: http.Server, port: number }>}
 */
export function listenHttpServer (handler, bindHost, targetPort, onRuntimeError = () => {}) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(handler)
    const onError = (err) => {
      srv.removeListener('listening', onListening)
      reject(err)
    }
    const onListening = () => {
      srv.removeListener('error', onError)
      srv.on('error', (err) => {
        try { onRuntimeError(err) } catch {}
      })
      const addr = srv.address()
      resolve({ server: srv, port: typeof addr === 'object' && addr ? addr.port : targetPort })
    }
    srv.once('error', onError)
    srv.once('listening', onListening)
    srv.listen(targetPort, bindHost)
  })
}

/**
 * Gracefully close an HTTP server, dropping keep-alive sockets if supported.
 * @param {http.Server | null | undefined} srv
 */
export async function closeHttpServer (srv) {
  if (!srv) return
  await new Promise((resolve) => {
    try {
      srv.close(() => resolve())
      srv.closeAllConnections?.()
    } catch {
      resolve()
    }
  })
}

/**
 * Read and parse a size-bounded JSON request body.
 * Rejects with `err.status = 413` if `maxBytes` is exceeded or `err.status = 400` on invalid JSON.
 * @param {http.IncomingMessage} req
 * @param {number} maxBytes
 * @param {string} [invalidMessage='Invalid JSON body']
 * @returns {Promise<any>}
 */
export function readJsonBody (req, maxBytes, invalidMessage = 'Invalid JSON body') {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', (chunk) => {
      total += chunk.length
      if (total > maxBytes) {
        const err = new Error('Payload too large')
        err.status = 413
        req.destroy()
        reject(err)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!chunks.length) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        const err = new Error(invalidMessage)
        err.status = 400
        reject(err)
      }
    })
    req.on('error', (err) => reject(err))
  })
}

/**
 * The addresses one server listens on: every one (`lan`), this PC only, or this PC and its Tailscale address, which comes and goes with
 * Tailscale and is looked at again every half minute.
 * @param {{
 *   listenOn: (host: string, port: number) => Promise<{ server: http.Server, port: number }>,
 *   tailscaleIpNow: () => string | null | undefined,
 *   log?: (...args: any[]) => void,
 *   onChange?: () => void
 * }} opts `onChange`: the Tailscale address was added while the server runs
 */
export function createServerAddresses ({ listenOn, tailscaleIpNow, log = () => {}, onChange = () => {} }) {
  /** @type {http.Server | null} */
  let main = null
  /** @type {{ ip: string, server: http.Server } | null} */
  let tailscale = null
  let port = 0
  /** Goes up when the addresses are given up: an address that is still being taken then is not kept. */
  let session = 0
  let isFollowing = false
  /** @type {ReturnType<typeof setInterval> | null} */
  let watchTimer = null
  /** @type {Promise<void> | null} */
  let syncing = null

  /** @param {string} exposeMode @param {number} targetPort @returns {Promise<number>} the port it got */
  async function open (exposeMode, targetPort) {
    const taken = await listenOn(exposeMode === 'lan' ? '0.0.0.0' : '127.0.0.1', targetPort)
    main = taken.server
    port = taken.port
    if (exposeMode === 'tailscale') {
      isFollowing = true
      await sync({ isStarting: true })
      watchTimer = setInterval(() => { sync().catch(() => {}) }, 30_000)
      watchTimer.unref?.()
    }
    return port
  }

  async function follow (isStarting) {
    const mine = session
    const ip = tailscaleIpNow()
    if (ip && tailscale?.ip === ip) return
    if (tailscale) {
      const { server } = tailscale
      tailscale = null
      await closeHttpServer(server)
    }
    if (!ip || mine !== session) return
    try {
      const { server } = await listenOn(ip, port)
      if (mine !== session) return await closeHttpServer(server)
      tailscale = { ip, server }
      if (isStarting) return
      log(`attached Tailscale listener on http://${ip}:${port}`)
      onChange()
    } catch (err) {
      log(`could not bind Tailscale IP ${ip}:${port}:`, err?.message || err)
    }
  }

  /** Takes the Tailscale address it has now, and leaves one it no longer has. */
  async function sync ({ isStarting = false } = {}) {
    if (!isFollowing || syncing) return
    const run = follow(isStarting)
    syncing = run
    try { await run } finally { if (syncing === run) syncing = null }
  }

  async function close () {
    session++
    isFollowing = false
    if (watchTimer) { clearInterval(watchTimer); watchTimer = null }
    await syncing?.catch(() => {})
    const open = [main, tailscale?.server]
    main = null
    tailscale = null
    for (const server of open) await closeHttpServer(server)
  }

  return {
    open,
    sync,
    close,
    get servers () { return [main, tailscale?.server].filter(Boolean) },
    get tailscaleIp () { return tailscale?.ip || null }
  }
}
