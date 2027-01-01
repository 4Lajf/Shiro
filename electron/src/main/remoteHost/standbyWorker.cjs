'use strict'
/**
 * Lightweight zero-Chromium standby helper for Shiro PC Remote Host.
 *
 * Launched via `ELECTRON_RUN_AS_NODE=1 <Shiro.exe> remote-standby.cjs <remoteHostDir> [--watch-pid=<pid>]`.
 *
 * Lifecycle:
 * - While Shiro is running: stays idle in watch mode (0% CPU, no open port) watching Shiro's PID.
 * - When Shiro exits: binds the configured Remote Host port (default 8789) and answers:
 *     - `GET  /remote/v1/info`              (unauthenticated) -> `{ appState: "standby", capabilities: { wakeApp: true } }`
 *     - `GET  /remote/v1/status`            (Bearer auth)     -> `{ appState: "standby", capabilities: { wakeApp: true } }`
 *     - `POST /remote/v1/wake-app`          (Bearer auth)     -> releases port, spawns Shiro minimized to tray, watches PID
 *     - `POST /remote/v1/_internal/yield`   (loopback + auth) -> immediately releases port for manually-opened Shiro & watches PID
 *     - `POST /remote/v1/_internal/shutdown`(loopback + auth) -> closes port and exits cleanly
 */
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')

const PROTOCOL_VERSION = 1
const WAKE_COOLDOWN_MS = 5_000
const WATCH_POLL_MS = 1_500
const REBIND_RETRY_MS = 2_000

function readJsonSafe (file) {
  try {
    if (!fs.existsSync(file)) return null
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function timingSafeEqualStr (a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false
  const ba = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  if (ba.length !== bb.length) return false
  try {
    return crypto.timingSafeEqual(ba, bb)
  } catch {
    return false
  }
}

function normalizeRemoteAddr (raw) {
  const s = String(raw || '').trim()
  if (s.startsWith('::ffff:')) return s.slice(7)
  return s
}

function isLoopbackAddr (raw) {
  const ip = normalizeRemoteAddr(raw)
  return ip === '127.0.0.1' || ip === '::1' || ip.startsWith('127.')
}

function isTailscaleIPv4 (ip) {
  const parts = String(ip || '').split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false
  return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127
}

function isTailscaleAllowedAddr (raw) {
  const ip = normalizeRemoteAddr(raw)
  if (isLoopbackAddr(ip)) return true
  if (isTailscaleIPv4(ip)) return true
  if (ip.toLowerCase().startsWith('fd7a:115c:a1e0:')) return true
  return false
}

function isProcessAlive (pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 1) return false
  try {
    process.kill(n, 0)
    return true
  } catch (err) {
    return err?.code === 'EPERM'
  }
}

function readJsonBody (req, maxBytes = 8192) {
  return new Promise((resolve) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size <= maxBytes) chunks.push(chunk)
    })
    req.on('end', () => {
      if (size > maxBytes || !chunks.length) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        resolve({})
      }
    })
    req.on('error', () => resolve({}))
  })
}

/** See server.js: a sandboxed frame on any website says "null" too, so not from a browser on this very computer. */
function isFromHere (req) {
  const from = normalizeRemoteAddr(req.socket?.remoteAddress)
  return isLoopbackAddr(from) || from === normalizeRemoteAddr(req.socket?.localAddress)
}

function isAllowedCorsOrigin (origin, req) {
  if (!origin) return false
  if (origin === 'null') return !isFromHere(req)
  if (origin === 'file://') return true
  if (/^(capacitor|ionic):\/\/localhost$/i.test(origin)) return true
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true
  return false
}

function corsHeadersFor (req) {
  const origin = req?.headers?.origin
  const headers = {
    'referrer-policy': 'no-referrer',
    'cache-control': 'no-store'
  }
  if (origin && isAllowedCorsOrigin(origin, req)) {
    headers['access-control-allow-origin'] = origin
    headers.vary = 'Origin'
    headers['access-control-allow-headers'] = 'authorization, content-type'
    headers['access-control-allow-methods'] = 'GET, POST, OPTIONS'
    if (origin !== 'null') headers['access-control-allow-private-network'] = 'true'
  } else if (!origin) {
    headers['access-control-allow-headers'] = 'authorization, content-type'
    headers['access-control-allow-methods'] = 'GET, POST, OPTIONS'
  }
  return headers
}

function sendJson (req, res, statusCode, body, extraHeaders = {}) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8')
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(payload.byteLength),
    ...corsHeadersFor(req),
    ...extraHeaders
  })
  res.end(payload)
}

function sanitizePort (raw, fallback = 8789) {
  const n = Number(raw)
  return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : fallback
}

function extractBearerToken (req) {
  const h = String(req.headers?.authorization || '').trim()
  if (/^bearer\s+/i.test(h)) return h.replace(/^bearer\s+/i, '').trim()
  return ''
}

function standbyCapabilities () {
  return {
    wakeApp: true,
    download: false,
    downloadControl: false,
    screenshots: false,
    stream: false,
    pairing: false,
    progress: false,
    events: false,
    profile: false,
    accounts: false,
    cast: false,
    drop: false,
    subtitleProxy: false,
    subtitleSync: false,
    saveSidecar: false,
    delete: false,
    transcode: false
  }
}

/**
 * Create a testable standby server controller backed by `<rootDir>/config.json` & `<rootDir>/standby.json`.
 * @param {{
 *   rootDir: string,
 *   portOverride?: number,
 *   spawnApp?: (standbyMeta: any) => number | null,
 *   onExit?: () => void,
 *   now?: () => number
 * }} opts
 */
function createStandbyController (opts) {
  const rootDir = path.resolve(String(opts.rootDir || ''))
  const configPath = path.join(rootDir, 'config.json')
  const standbyPath = path.join(rootDir, 'standby.json')
  const pidPath = path.join(rootDir, 'standby.pid')
  const nowFn = typeof opts.now === 'function' ? opts.now : () => Date.now()
  const onExit = typeof opts.onExit === 'function' ? opts.onExit : () => { process.exit(0) }

  let server = null
  let boundPort = 0
  let boundHost = ''
  let lastWakeAt = 0
  let watchPid = 0
  let watchTimer = null
  let destroyed = false

  function loadState () {
    const cfg = readJsonSafe(configPath) || {}
    const meta = readJsonSafe(standbyPath) || {}
    const port = opts.portOverride !== undefined ? Number(opts.portOverride) : sanitizePort(cfg.port, 8789)
    const exposeMode = cfg.exposeMode === 'local' || cfg.exposeMode === 'tailscale' ? cfg.exposeMode : 'lan'
    const serverName = String(cfg.serverName || os.hostname() || 'Shiro PC').trim().slice(0, 80)
    const token = typeof cfg.token === 'string' ? cfg.token : ''
    const enabled = Boolean(cfg.enabled && cfg.standbyEnabled !== false && meta.enabled !== false && token)
    return { cfg, meta, port, exposeMode, serverName, token, enabled }
  }

  function defaultSpawnApp (meta) {
    const execPath = String(meta?.appExecPath || '').trim()
    if (!execPath || !fs.existsSync(execPath)) return null
    const args = Array.isArray(meta?.appArgs) ? meta.appArgs.map(String) : ['--minimized']
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.NODE_OPTIONS
    const cwd = typeof meta?.appCwd === 'string' && fs.existsSync(meta.appCwd)
      ? meta.appCwd
      : path.dirname(execPath)
    const child = spawn(execPath, args, {
      cwd,
      env,
      detached: true,
      stdio: 'ignore',
      windowsHide: false
    })
    child.unref()
    return Number(child.pid) || null
  }

  const spawnAppFn = typeof opts.spawnApp === 'function' ? opts.spawnApp : defaultSpawnApp

  function clearWatch () {
    if (watchTimer) {
      clearTimeout(watchTimer)
      watchTimer = null
    }
  }

  function writePidFile () {
    try {
      fs.mkdirSync(rootDir, { recursive: true })
      fs.writeFileSync(pidPath, JSON.stringify({ pid: process.pid, startedAt: nowFn() }) + '\n', 'utf8')
    } catch {}
  }

  function removePidFile () {
    try {
      const cur = readJsonSafe(pidPath)
      if (!cur || Number(cur.pid) === process.pid) {
        if (fs.existsSync(pidPath)) fs.unlinkSync(pidPath)
      }
    } catch {}
  }

  let servers = []
  let tailscaleServers = new Map()
  let tailscaleWatchTimer = null
  let syncingTailscale = false

  function closeServer (srv) {
    if (!srv) return Promise.resolve()
    return new Promise((resolve) => {
      try {
        if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections()
      } catch {}
      try { srv.close(() => resolve()) } catch { resolve() }
    })
  }

  async function stopListening () {
    if (tailscaleWatchTimer) {
      clearInterval(tailscaleWatchTimer)
      tailscaleWatchTimer = null
    }
    const active = new Set(servers)
    for (const srv of tailscaleServers.values()) active.add(srv)
    servers = []
    tailscaleServers.clear()
    server = null
    boundPort = 0
    boundHost = ''
    if (!active.size) return
    await Promise.all([...active].map((srv) => closeServer(srv)))
  }

  function enterWatchMode (pid, delayMs = WATCH_POLL_MS) {
    if (destroyed) return
    clearWatch()
    watchPid = Number.isInteger(Number(pid)) && Number(pid) > 1 ? Number(pid) : 0
    const poll = async () => {
      watchTimer = null
      if (destroyed) return
      const st = loadState()
      if (!st.enabled) {
        await destroy()
        onExit()
        return
      }
      if (watchPid > 1 && isProcessAlive(watchPid)) {
        watchTimer = setTimeout(poll, WATCH_POLL_MS)
        return
      }
      watchPid = 0
      try {
        await startListening()
      } catch (err) {
        if (err && err.code === 'EADDRINUSE') {
          // If another standby helper already owns the port, exit cleanly so duplicate workers never pile up.
          try {
            const probe = await fetch(`http://127.0.0.1:${st.port}/remote/v1/info`, { signal: AbortSignal.timeout(1500) })
            if (probe.ok) {
              const info = await probe.json().catch(() => null)
              if (info?.appState === 'standby') {
                await destroy()
                onExit()
                return
              }
            }
          } catch {}
        }
        // Port may still be releasing or held by another Shiro instance; retry calmly.
        watchTimer = setTimeout(poll, REBIND_RETRY_MS)
      }
    }
    watchTimer = setTimeout(poll, Math.max(200, Number(delayMs) || WATCH_POLL_MS))
  }

  async function handleRequest (req, res) {
    const st = loadState()
    const remoteAddr = req.socket?.remoteAddress || ''
    if (st.exposeMode === 'local' && !isLoopbackAddr(remoteAddr)) {
      sendJson(req, res, 403, { ok: false, error: 'Local access only' })
      return
    }
    if (st.exposeMode === 'tailscale' && !isTailscaleAllowedAddr(remoteAddr)) {
      sendJson(req, res, 403, { ok: false, error: 'Tailscale access only' })
      return
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeadersFor(req))
      res.end()
      return
    }

    let pathname = '/'
    try {
      pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname.replace(/\/+$/, '') || '/'
    } catch {
      sendJson(req, res, 400, { ok: false, error: 'Invalid URL' })
      return
    }

    // 1. Unauthenticated discovery info
    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/remote/v1/info') {
      sendJson(req, res, 200, {
        ok: true,
        protocol: PROTOCOL_VERSION,
        serverKind: 'shiro-pc',
        serverName: st.serverName,
        appState: 'standby',
        capabilities: standbyCapabilities()
      })
      return
    }

    // All other routes require the paired Bearer token
    const providedToken = extractBearerToken(req)
    if (!timingSafeEqualStr(providedToken, st.token)) {
      sendJson(req, res, 401, { ok: false, error: 'Unauthorized' })
      return
    }

    // 2. Authenticated status probe -> reports standby clearly without auth error
    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/remote/v1/status') {
      sendJson(req, res, 200, {
        ok: true,
        protocol: PROTOCOL_VERSION,
        serverKind: 'shiro-pc',
        serverName: st.serverName,
        appState: 'standby',
        capabilities: standbyCapabilities(),
        counts: { episodes: 0, activeDownloads: 0 }
      })
      return
    }

    // 3. Internal loopback yield (Shiro opening manually takes over port 8789)
    if (req.method === 'POST' && pathname === '/remote/v1/_internal/yield') {
      if (!isLoopbackAddr(remoteAddr)) {
        sendJson(req, res, 403, { ok: false, error: 'Loopback only' })
        return
      }
      const body = await readJsonBody(req)
      const nextPid = Number(body?.pid) || 0
      sendJson(req, res, 200, { ok: true, yielded: true }, { connection: 'close' })
      res.on('finish', () => {
        stopListening().then(() => {
          enterWatchMode(nextPid, WATCH_POLL_MS)
        }).catch(() => {})
      })
      return
    }

    // 4. Internal loopback shutdown (user turned off standby or Remote Host)
    if (req.method === 'POST' && pathname === '/remote/v1/_internal/shutdown') {
      if (!isLoopbackAddr(remoteAddr)) {
        sendJson(req, res, 403, { ok: false, error: 'Loopback only' })
        return
      }
      sendJson(req, res, 200, { ok: true, shuttingDown: true }, { connection: 'close' })
      res.on('finish', () => {
        destroy().then(() => onExit()).catch(() => onExit())
      })
      return
    }

    // 5. Authenticated remote wake-app: release port & launch Shiro minimized into tray
    if (req.method === 'POST' && pathname === '/remote/v1/wake-app') {
      if (!st.enabled) {
        sendJson(req, res, 503, { ok: false, error: 'Standby wake is disabled on PC' })
        return
      }
      const now = nowFn()
      if (now - lastWakeAt < WAKE_COOLDOWN_MS) {
        sendJson(req, res, 202, { ok: true, launching: true, serverName: st.serverName })
        return
      }
      lastWakeAt = now
      sendJson(req, res, 202, { ok: true, launching: true, serverName: st.serverName }, { connection: 'close' })
      res.on('finish', () => {
        stopListening().then(() => {
          const spawnedPid = spawnAppFn(st.meta)
          // Give Shiro a few seconds to start and claim the port before polling for exit.
          enterWatchMode(spawnedPid || 0, 4_000)
        }).catch(() => {
          enterWatchMode(0, REBIND_RETRY_MS)
        })
      })
      return
    }

    // 6. Any other companion endpoint (library, downloads, events, stream) returns clear standby 503
    if (pathname.startsWith('/remote/v1/')) {
      sendJson(req, res, 503, {
        ok: false,
        appState: 'standby',
        serverName: st.serverName,
        error: `${st.serverName} is online, but Shiro is closed.`
      })
      return
    }

    sendJson(req, res, 404, { ok: false, error: 'Not found' })
  }

  function detectTailscaleBindIps () {
    const ips = []
    try {
      const nets = os.networkInterfaces() || {}
      for (const [ifName, entries] of Object.entries(nets)) {
        for (const item of (entries || [])) {
          if (!item || item.internal || !item.address) continue
          if (item.family === 'IPv4' && isTailscaleIPv4(item.address)) {
            if (!ips.includes(item.address)) ips.push(item.address)
          } else if (item.family === 'IPv6' && /^fd7a:115c:a1e0:/i.test(item.address)) {
            if (!ips.includes(item.address)) ips.push(item.address)
          } else if (/tailscale/i.test(ifName) && item.family === 'IPv4' && !ips.includes(item.address)) {
            ips.push(item.address)
          }
        }
      }
    } catch {}
    return ips
  }

  function createBoundServer (port, host) {
    const srv = http.createServer((req, res) => {
      handleRequest(req, res).catch(() => {
        try { sendJson(req, res, 500, { ok: false, error: 'Internal error' }) } catch {}
      })
    })
    return new Promise((resolve, reject) => {
      srv.once('error', reject)
      srv.listen(port, host, () => {
        srv.removeListener('error', reject)
        resolve(srv)
      })
    })
  }

  async function syncTailscaleListeners () {
    if (destroyed || !server || !boundPort || syncingTailscale) return
    syncingTailscale = true
    try {
      const st = loadState()
      if (st.exposeMode !== 'tailscale') {
        if (tailscaleWatchTimer) {
          clearInterval(tailscaleWatchTimer)
          tailscaleWatchTimer = null
        }
        const stale = [...tailscaleServers.values()]
        tailscaleServers.clear()
        servers = servers.filter((s) => !stale.includes(s))
        for (const s of stale) await closeServer(s)
        return
      }
      const desired = new Set(detectTailscaleBindIps())
      for (const [ip, srv] of [...tailscaleServers.entries()]) {
        if (!desired.has(ip)) {
          tailscaleServers.delete(ip)
          servers = servers.filter((s) => s !== srv)
          await closeServer(srv)
        }
      }
      for (const ip of desired) {
        if (destroyed || !server || !boundPort) break
        if (tailscaleServers.has(ip)) continue
        try {
          const tsSrv = await createBoundServer(boundPort, ip)
          if (destroyed || !server || !boundPort) {
            await closeServer(tsSrv)
            break
          }
          tailscaleServers.set(ip, tsSrv)
          servers.push(tsSrv)
        } catch {}
      }
    } finally {
      syncingTailscale = false
    }
  }

  async function startListening () {
    if (destroyed) return null
    if (server) return { port: boundPort, host: boundHost }
    const st = loadState()
    if (!st.enabled) {
      await destroy()
      onExit()
      return null
    }
    const primaryHost = st.exposeMode === 'lan' ? '0.0.0.0' : '127.0.0.1'
    const primarySrv = await createBoundServer(st.port, primaryHost)
    const addr = primarySrv.address()
    const resolvedPort = typeof addr === 'object' && addr ? addr.port : st.port
    servers = [primarySrv]
    server = primarySrv
    boundPort = resolvedPort
    boundHost = primaryHost
    if (st.exposeMode === 'tailscale') {
      await syncTailscaleListeners()
      if (!destroyed && server) {
        tailscaleWatchTimer = setInterval(() => { syncTailscaleListeners().catch(() => {}) }, 30_000)
        tailscaleWatchTimer.unref?.()
      }
    }
    writePidFile()
    return { port: boundPort, host: boundHost }
  }

  async function start ({ initialWatchPid = 0 } = {}) {
    writePidFile()
    if (initialWatchPid > 1 && isProcessAlive(initialWatchPid)) {
      enterWatchMode(initialWatchPid, WATCH_POLL_MS)
      return { watching: true, pid: initialWatchPid }
    }
    try {
      return await startListening()
    } catch (err) {
      if (err && err.code === 'EADDRINUSE') {
        // Port is already held (likely by running Shiro or another standby helper).
        // Check if another standby helper is already serving; if so exit cleanly so only 1 helper exists.
        const st = loadState()
        try {
          const probe = await fetch(`http://127.0.0.1:${st.port}/remote/v1/info`, { signal: AbortSignal.timeout(1500) })
          if (probe.ok) {
            const info = await probe.json().catch(() => null)
            if (info?.appState === 'standby') {
              await destroy()
              onExit()
              return null
            }
          }
        } catch {}
        enterWatchMode(0, REBIND_RETRY_MS)
        return { watching: true, pid: 0 }
      }
      throw err
    }
  }

  async function destroy () {
    destroyed = true
    clearWatch()
    await stopListening()
    removePidFile()
  }

  return {
    start,
    startListening,
    stopListening,
    enterWatchMode,
    destroy,
    getState: () => ({ listening: Boolean(server), port: boundPort, host: boundHost, watchPid })
  }
}

module.exports = { createStandbyController }

if (require.main === module) {
  const args = process.argv.slice(2)
  const rootDir = args.find((a) => !a.startsWith('--')) || ''
  const watchArg = args.find((a) => a.startsWith('--watch-pid='))
  const initialWatchPid = watchArg ? Number(watchArg.slice('--watch-pid='.length)) || 0 : 0
  if (!rootDir) {
    process.exit(1)
  }
  const ctrl = createStandbyController({ rootDir })
  const cleanExit = () => {
    ctrl.destroy().finally(() => process.exit(0))
  }
  process.on('SIGINT', cleanExit)
  process.on('SIGTERM', cleanExit)
  ctrl.start({ initialWatchPid }).catch(() => {
    process.exit(1)
  })
}
