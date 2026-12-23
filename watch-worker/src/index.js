/**
 * First-party Watch Together WebSocket room relay server (`wss://watch.anithing.moe`).
 *
 * Shards each Watch Together lobby into its own Cloudflare Durable Object (`WatchRoom`) with
 * WebSocket Hibernation. Relays small JSON lobby frames (cryptographically signed host-election,
 * chat, episode index, and playback sync events) between members of the same room so clients
 * behind strict NAT / 5G CGNAT connect reliably without WebRTC punch-through failures.
 *
 * Zero video, audio, or torrent payloads ever pass through this worker.
 */

const MAX_MESSAGE_BYTES = 32 * 1024
const MAX_DATA_CHARS = 24 * 1024
const MAX_PEERS_PER_ROOM = 64
const MAX_SOCKETS_PER_IP = 16
const SOCKET_MSG_WINDOW_MS = 10_000
const SOCKET_MSG_MAX = 400
const ICE_CONFIG_WINDOW_MS = 60_000
const ICE_CONFIG_MAX = 8
const DEFAULT_TURN_TTL_SEC = 7_200
const MAX_TURN_TTL_SEC = 86_400
const DEFAULT_CF_FREE_TIER_CAP_GB = 950
const CF_TURN_FETCH_TIMEOUT_MS = 3_500
const TELEMETRY_DO_NAME = '__telemetry__'
const ROOM_ID_RX = /^[0-9a-fA-F]{16,128}$/

export const DEFAULT_STUN_SERVERS = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }
]

const toBase64 = (bytes) => {
  let out = ''
  const view = new Uint8Array(bytes)
  for (let i = 0; i < view.length; i++) out += String.fromCharCode(view[i])
  return btoa(out)
}

const currentMonthKey = (nowMs = Date.now()) => {
  const d = new Date(nowMs)
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

const parseTurnUrls = (env) => String(env?.TURN_URLS || '')
  .split(',')
  .map((u) => u.trim())
  .filter((u) => /^turns?:[^,\s]+$/i.test(u))

/**
 * Evaluate whether Cloudflare Realtime TURN is configured and permitted by the monthly free-tier guard.
 * @param {Record<string, any>} env
 * @param {{ monthlyCfIssued?: number }} [state]
 */
export function evaluateCfTurnGuard (env = {}, { monthlyCfIssued = 0 } = {}) {
  const cfTokenId = typeof env?.CF_TURN_TOKEN_ID === 'string' ? env.CF_TURN_TOKEN_ID.trim() : ''
  const cfApiToken = typeof env?.CF_TURN_API_TOKEN === 'string' ? env.CF_TURN_API_TOKEN.trim() : ''
  if (!cfTokenId || !cfApiToken) return { configured: false, allowed: false, reason: 'unconfigured', capGb: DEFAULT_CF_FREE_TIER_CAP_GB }

  const disabled = String(env?.CF_TURN_DISABLED || '').trim().toLowerCase()
  if (disabled === '1' || disabled === 'true' || disabled === 'yes') {
    return { configured: true, allowed: false, reason: 'disabled', capGb: DEFAULT_CF_FREE_TIER_CAP_GB }
  }

  const capGbRaw = Number(env?.CF_TURN_MONTHLY_CAP_GB)
  const capGb = Number.isFinite(capGbRaw) && capGbRaw > 0 ? capGbRaw : DEFAULT_CF_FREE_TIER_CAP_GB
  const usedGbRaw = Number(env?.CF_TURN_USED_GB)
  if (Number.isFinite(usedGbRaw) && usedGbRaw >= capGb) {
    return { configured: true, allowed: false, reason: 'monthly_gb_cap', capGb, usedGb: usedGbRaw }
  }

  const maxIssuesRaw = Number(env?.CF_TURN_MAX_MONTHLY_ISSUES)
  if (Number.isFinite(maxIssuesRaw) && maxIssuesRaw > 0 && monthlyCfIssued >= maxIssuesRaw) {
    return { configured: true, allowed: false, reason: 'monthly_issue_cap', capGb, maxIssues: maxIssuesRaw }
  }

  return { configured: true, allowed: true, reason: 'ok', capGb, cfTokenId, cfApiToken }
}

/**
 * Mint short-lived ICE servers with detailed provider metadata:
 * 1. Always public STUN first.
 * 2. Primary: Cloudflare Realtime TURN (`CF_TURN_TOKEN_ID` + `CF_TURN_API_TOKEN`) when configured
 *    and within the monthly free-tier guard (default <= 950 GB/mo).
 * 3. Automatic fallback: self-hosted `coturn` stateless HMAC-SHA1 (`TURN_URLS` + `TURN_SECRET`)
 *    is ALWAYS appended after Cloudflare TURN (or served as primary if CF is unconfigured, guarded,
 *    or errors/times out).
 *
 * @param {Record<string, any>} env
 * @param {{ peerId?: string, nowSec?: number, fetchImpl?: typeof fetch, monthlyCfIssued?: number }} [opts]
 * @returns {Promise<{ servers: Array<{ urls: string | string[], username?: string, credential?: string }>, meta: { cfAttempted: boolean, cfIssued: boolean, cfError: boolean, cfSkippedGuard: boolean, cfSkipReason: string, coturnIssued: boolean } }>}
 */
export async function buildIceServersWithMeta (env = {}, { peerId = 'peer', nowSec = Math.floor(Date.now() / 1000), fetchImpl = globalThis.fetch, monthlyCfIssued = 0 } = {}) {
  const servers = DEFAULT_STUN_SERVERS.map((entry) => ({ urls: [...entry.urls] }))
  const meta = {
    cfAttempted: false,
    cfIssued: false,
    cfError: false,
    cfSkippedGuard: false,
    cfSkipReason: '',
    coturnIssued: false
  }
  const ttlRaw = Number(env?.TURN_TTL_SEC)
  const ttl = Number.isFinite(ttlRaw) && ttlRaw >= 60 ? Math.min(MAX_TURN_TTL_SEC, Math.floor(ttlRaw)) : DEFAULT_TURN_TTL_SEC

  // 1. Primary TURN: Cloudflare Realtime TURN (global Anycast, 1 TB/mo free; guarded at <= 950 GB/mo).
  const cfGuard = evaluateCfTurnGuard(env, { monthlyCfIssued })
  if (cfGuard.configured && !cfGuard.allowed) {
    meta.cfSkippedGuard = true
    meta.cfSkipReason = cfGuard.reason
  } else if (cfGuard.allowed && typeof fetchImpl === 'function') {
    meta.cfAttempted = true
    const ac = typeof AbortController === 'function' ? new AbortController() : null
    const timer = ac ? setTimeout(() => ac.abort(), CF_TURN_FETCH_TIMEOUT_MS) : null
    try {
      const resp = await fetchImpl(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfGuard.cfTokenId)}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${cfGuard.cfApiToken}`,
            'content-type': 'application/json'
          },
          body: JSON.stringify({ ttl }),
          ...(ac ? { signal: ac.signal } : {})
        }
      )
      if (resp && resp.ok) {
        const body = await resp.json()
        const list = Array.isArray(body?.iceServers) ? body.iceServers : (body?.iceServers ? [body.iceServers] : [])
        for (const item of list) {
          if (item && (typeof item.urls === 'string' || Array.isArray(item.urls))) {
            servers.push(item)
            meta.cfIssued = true
          }
        }
        if (!meta.cfIssued) meta.cfError = true
      } else {
        meta.cfError = true
      }
    } catch {
      meta.cfError = true
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  // 2. Always-available fallback TURN: self-hosted coturn (`lycoris-new`, stateless HMAC-SHA1).
  const turnUrls = parseTurnUrls(env)
  const turnSecret = typeof env?.TURN_SECRET === 'string' ? env.TURN_SECRET.trim() : ''
  if (turnUrls.length && turnSecret && globalThis.crypto?.subtle) {
    const safePeer = String(peerId || 'peer').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32) || 'peer'
    const username = `${Math.floor(nowSec) + ttl}:${safePeer}`
    const key = await globalThis.crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(turnSecret),
      { name: 'HMAC', hash: 'SHA-1' },
      false,
      ['sign']
    )
    const sig = await globalThis.crypto.subtle.sign('HMAC', key, new TextEncoder().encode(username))
    servers.push({
      urls: turnUrls,
      username,
      credential: toBase64(sig)
    })
    meta.coturnIssued = true
  }

  return { servers, meta }
}

/**
 * Mint short-lived ICE servers (STUN + Cloudflare Realtime TURN primary when configured + coturn fallback).
 *
 * @param {Record<string, any>} env
 * @param {{ peerId?: string, nowSec?: number, fetchImpl?: typeof fetch, monthlyCfIssued?: number }} [opts]
 * @returns {Promise<Array<{ urls: string | string[], username?: string, credential?: string }>>}
 */
export async function buildIceServers (env = {}, opts = {}) {
  const { servers } = await buildIceServersWithMeta(env, opts)
  return servers
}

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, HEAD, OPTIONS',
  'access-control-allow-headers': 'Content-Type'
}

const STATS_COOKIE_NAME = 'sid'
const STATS_COOKIE_MAX_AGE = 30 * 24 * 60 * 60

/** Constant-time string comparison (hashes both inputs with SHA-256 first so length isn't leaked). */
export async function timingSafeEqualStr (a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false
  const enc = new TextEncoder()
  const [ha, hb] = await Promise.all([
    globalThis.crypto.subtle.digest('SHA-256', enc.encode(a)),
    globalThis.crypto.subtle.digest('SHA-256', enc.encode(b))
  ])
  const va = new Uint8Array(ha)
  const vb = new Uint8Array(hb)
  let diff = 0
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i]
  return diff === 0
}

const parseCookies = (header) => {
  const out = {}
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    if (k) out[k] = v
  }
  return out
}

const extractRawToken = (raw) => {
  let tok = String(raw || '').trim()
  if (!tok) return ''
  if (tok.includes('token=')) {
    try {
      const u = new URL(tok.startsWith('http') ? tok : `https://x/?${tok.replace(/^\?/, '')}`)
      const q = u.searchParams.get('token')
      if (q) tok = q.trim()
    } catch {}
  }
  return tok
}

const makeStatsCookieHeader = (token, maxAge = STATS_COOKIE_MAX_AGE) =>
  `${STATS_COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/stats; Max-Age=${maxAge}`

const renderStatsLoginHtml = (invalid = false) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>watch.anithing.moe - Stats</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0f13;color:#e6e8ec;font:14px/1.5 system-ui,-apple-system,sans-serif}
  form{width:min(340px,88vw);padding:24px;border-radius:12px;background:#151922;border:1px solid #262c3a;display:grid;gap:12px}
  h1{margin:0;font-size:16px;font-weight:600}
  p{margin:0;color:#9aa3b2;font-size:13px}
  input{padding:10px 12px;border-radius:8px;border:1px solid #2e3647;background:#0d0f13;color:#e6e8ec;font-size:14px}
  button{padding:10px 12px;border-radius:8px;border:0;background:#ffffff;color:#0d0f13;font-weight:600;cursor:pointer}
  .err{color:#ff6b6b;font-size:13px}
</style>
</head>
<body>
  <form method="POST" action="/stats">
    <h1>watch.anithing.moe /stats</h1>
    <p>Enter access key to view TURN &amp; ICE telemetry.</p>
    ${invalid ? '<div class="err">Invalid access key.</div>' : ''}
    <input type="password" name="token" placeholder="Access key" autofocus required>
    <button type="submit">Unlock</button>
  </form>
</body>
</html>`

/**
 * Authorize a request to `/stats` using `env.STATS_TOKEN` (fail-closed when unset).
 * Supports `Authorization: Bearer`, `X-Dashboard-Token` / `X-Stats-Token`, `sid` HttpOnly cookie,
 * `?token=` query unlock, and `POST /stats` form unlock (sets cookie and 302-redirects to `/stats`).
 *
 * @param {Request} request
 * @param {Record<string, any>} env
 */
export async function authorizeStatsRequest (request, env = {}) {
  const expected = typeof env?.STATS_TOKEN === 'string' ? env.STATS_TOKEN.trim() : ''
  const url = new URL(request.url)

  if (url.searchParams.get('logout') === '1') {
    return {
      ok: false,
      response: new Response(null, {
        status: 302,
        headers: {
          location: '/stats',
          'set-cookie': makeStatsCookieHeader('', 0),
          'cache-control': 'no-store'
        }
      })
    }
  }

  if (!expected) {
    return {
      ok: false,
      response: new Response(JSON.stringify({ ok: false, error: 'stats auth not configured' }), {
        status: 401,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
      })
    }
  }

  // 1. POST form unlock (sets HttpOnly Secure cookie and redirects to clean /stats URL).
  let attemptedInvalid = false
  if (request.method === 'POST') {
    let bodyToken = ''
    try {
      const ct = String(request.headers.get('content-type') || '').toLowerCase()
      if (ct.includes('application/x-www-form-urlencoded') || ct.includes('multipart/form-data')) {
        const form = await request.formData()
        bodyToken = extractRawToken(form.get('token'))
      } else if (ct.includes('application/json')) {
        const body = await request.json()
        bodyToken = extractRawToken(body?.token)
      }
    } catch {}
    if (bodyToken && await timingSafeEqualStr(bodyToken, expected)) {
      return {
        ok: false,
        response: new Response(null, {
          status: 302,
          headers: {
            location: '/stats',
            'set-cookie': makeStatsCookieHeader(expected),
            'cache-control': 'no-store'
          }
        })
      }
    }
    attemptedInvalid = true
  }

  // 2. Query unlock (?token=...) — sets HttpOnly Secure cookie and redirects to strip token from URL.
  const qTok = extractRawToken(url.searchParams.get('token'))
  if (qTok) {
    if (await timingSafeEqualStr(qTok, expected)) {
      return {
        ok: false,
        response: new Response(null, {
          status: 302,
          headers: {
            location: '/stats',
            'set-cookie': makeStatsCookieHeader(expected),
            'cache-control': 'no-store'
          }
        })
      }
    }
    attemptedInvalid = true
  }

  // 3. Header auth (Bearer, X-Dashboard-Token, or X-Stats-Token) — ideal for curl / scripts.
  const authHeader = String(request.headers.get('authorization') || '').trim()
  const bearer = /^bearer\s+(.+)$/i.exec(authHeader)?.[1]?.trim() || ''
  const hdrTok = bearer ||
    String(request.headers.get('x-dashboard-token') || '').trim() ||
    String(request.headers.get('x-stats-token') || '').trim()
  if (hdrTok && await timingSafeEqualStr(hdrTok, expected)) {
    return { ok: true }
  }

  // 4. HttpOnly session cookie (`sid`).
  const cookies = parseCookies(request.headers.get('cookie'))
  if (cookies[STATS_COOKIE_NAME] && await timingSafeEqualStr(cookies[STATS_COOKIE_NAME], expected)) {
    return { ok: true }
  }

  // Unauthenticated: HTML login prompt for browsers, JSON 401 for API clients.
  const accept = String(request.headers.get('accept') || '')
  if (accept.includes('text/html')) {
    return {
      ok: false,
      response: new Response(renderStatsLoginHtml(attemptedInvalid), {
        status: 401,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }
      })
    }
  }
  return {
    ok: false,
    response: new Response(JSON.stringify({ ok: false, error: 'unauthorized' }), {
      status: 401,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
    })
  }
}

/** Validate a room id from `/room/<roomId>`. @param {string} raw */
export function normalizeRoomId (raw) {
  const id = String(raw || '').trim()
  if (!ROOM_ID_RX.test(id)) return ''
  return id.toLowerCase()
}

/** Generate a short unguessable peer id (works in Cloudflare Workers and Node 20+). */
function defaultMakePeerId () {
  const bytes = new Uint8Array(12)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Pure room router for one Watch Together lobby (also unit-tested in `watch.selftest.mjs`).
 * Manages peer membership and targeted/broadcast message forwarding between sockets.
 */
export function createWatchRoomRouter ({ makePeerId = defaultMakePeerId } = {}) {
  /** @type {Map<string, any>} peerId -> ws */
  const peers = new Map()
  /** @type {Map<any, string>} ws -> peerId */
  const socketPeer = new Map()

  const isSocketClosed = (sock) => sock && typeof sock.readyState === 'number' && sock.readyState > 1

  const send = (ws, payload) => {
    if (!ws || isSocketClosed(ws)) return false
    try {
      ws.send(JSON.stringify(payload))
      return true
    } catch {
      return false
    }
  }

  /** Restore a hibernated socket with its previously assigned peerId (no welcome/join rebroadcast). */
  const restoreSocket = (ws, peerId) => {
    if (!ws || typeof peerId !== 'string' || !peerId || peerId.length > 64) return false
    if (isSocketClosed(ws)) return false
    const prev = peers.get(peerId)
    if (prev && prev !== ws) {
      if (!isSocketClosed(prev)) return false
      socketPeer.delete(prev)
    }
    if (!peers.has(peerId) && peers.size >= MAX_PEERS_PER_ROOM) return false
    peers.set(peerId, ws)
    socketPeer.set(ws, peerId)
    return true
  }

  /** Add a newly connected socket, send it `welcome`, and notify existing peers with `peer_joined`. */
  const addSocket = (ws) => {
    // Prune any already-closed sockets before checking capacity.
    for (const [id, sock] of [...peers.entries()]) {
      if (isSocketClosed(sock)) {
        peers.delete(id)
        socketPeer.delete(sock)
      }
    }
    if (peers.size >= MAX_PEERS_PER_ROOM) return { ok: false, reason: 'room is full' }
    let peerId = makePeerId()
    let guard = 0
    while (peers.has(peerId) && guard++ < 8) peerId = makePeerId()
    if (peers.has(peerId)) return { ok: false, reason: 'peer id collision' }

    const existingIds = [...peers.keys()]
    peers.set(peerId, ws)
    socketPeer.set(ws, peerId)

    send(ws, { type: 'welcome', peerId, peers: existingIds })
    for (const [otherId, otherWs] of peers.entries()) {
      if (otherId === peerId || otherWs === ws) continue
      send(otherWs, { type: 'peer_joined', peerId })
    }
    return { ok: true, peerId }
  }

  /** Remove a socket and notify remaining peers with `peer_left`. */
  const dropSocket = (ws) => {
    const peerId = socketPeer.get(ws)
    if (!peerId) return null
    socketPeer.delete(ws)
    if (peers.get(peerId) === ws) peers.delete(peerId)
    for (const [, otherWs] of peers.entries()) {
      if (otherWs !== ws) send(otherWs, { type: 'peer_left', peerId })
    }
    return peerId
  }

  /** Handle one JSON frame from a connected socket. */
  const handleMessage = (ws, rawOrMsg) => {
    const from = socketPeer.get(ws)
    if (!from) return { ok: false, reason: 'unregistered' }

    let msg
    if (typeof rawOrMsg === 'string') {
      if (rawOrMsg.length > MAX_MESSAGE_BYTES) return { ok: false, reason: 'oversized' }
      try {
        msg = JSON.parse(rawOrMsg)
      } catch {
        return { ok: false, reason: 'invalid json' }
      }
    } else if (rawOrMsg && typeof rawOrMsg === 'object') {
      msg = rawOrMsg
    } else {
      return { ok: false, reason: 'invalid message' }
    }
    if (!msg || typeof msg !== 'object') return { ok: false, reason: 'invalid message' }

    if (msg.type === 'ping') {
      send(ws, { type: 'pong', ts: Date.now() })
      return { ok: true, type: 'ping' }
    }

    if (msg.type === 'send') {
      const to = typeof msg.to === 'string' ? msg.to : ''
      const data = typeof msg.data === 'string' ? msg.data : ''
      if (!to || to === from || !data || data.length > MAX_DATA_CHARS) return { ok: false, reason: 'invalid send' }
      const target = peers.get(to)
      if (!target || target === ws) return { ok: false, reason: 'unknown target' }
      const delivered = send(target, { type: 'msg', from, data })
      return { ok: delivered, type: 'send' }
    }

    if (msg.type === 'broadcast') {
      const data = typeof msg.data === 'string' ? msg.data : ''
      if (!data || data.length > MAX_DATA_CHARS) return { ok: false, reason: 'invalid broadcast' }
      let delivered = 0
      for (const [otherId, otherWs] of peers.entries()) {
        if (otherId === from || otherWs === ws) continue
        if (send(otherWs, { type: 'msg', from, data })) delivered++
      }
      return { ok: true, type: 'broadcast', delivered }
    }

    return { ok: false, reason: 'unknown type' }
  }

  return {
    addSocket,
    restoreSocket,
    dropSocket,
    handleMessage,
    peerIdOf: (ws) => socketPeer.get(ws) || null,
    size: () => peers.size
  }
}

/**
 * Durable Object holding WebSocket connections for one Watch Together room (`watch.anithing.moe/room/<roomId>`).
 */
export class WatchRoom {
  constructor (ctx, env) {
    this.ctx = ctx
    this.env = env
    this.router = createWatchRoomRouter()
    /** @type {Map<string, Set<WebSocket>>} clientIp -> active sockets */
    this.ipSockets = new Map()
    /** @type {Map<WebSocket, string>} ws -> clientIp */
    this.wsIp = new Map()
    /** @type {Map<WebSocket, { count: number, resetAt: number }>} per-socket rate window */
    this.wsRates = new Map()
    /** @type {Map<WebSocket, { count: number, resetAt: number }>} per-socket ICE/TURN mint rate window */
    this.wsIceRates = new Map()

    // Rebuild in-memory routing maps after Durable Object hibernation wake-up.
    for (const ws of this.ctx.getWebSockets()) {
      const att = typeof ws.deserializeAttachment === 'function' ? ws.deserializeAttachment() : null
      if (typeof att?.ip === 'string' && att.ip) {
        this.#trackSocketIp(ws, att.ip)
      }
      if (typeof att?.peerId === 'string' && att.peerId) {
        this.router.restoreSocket(ws, att.peerId)
      }
    }
  }

  /** @param {WebSocket} ws @param {string} ip */
  #trackSocketIp (ws, ip) {
    if (!ip) return
    let set = this.ipSockets.get(ip)
    if (!set) {
      set = new Set()
      this.ipSockets.set(ip, set)
    }
    set.add(ws)
    this.wsIp.set(ws, ip)
  }

  /** @param {WebSocket} ws */
  #allowSocketMessage (ws) {
    const now = Date.now()
    let bucket = this.wsRates.get(ws)
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + SOCKET_MSG_WINDOW_MS }
      this.wsRates.set(ws, bucket)
    }
    bucket.count++
    return bucket.count <= SOCKET_MSG_MAX
  }

  /** Read or initialize the current month's ICE issuance counters inside the singleton telemetry DO. */
  async #getTelemetryState (nowMs = Date.now()) {
    const month = currentMonthKey(nowMs)
    const empty = () => ({
      month,
      iceRequests: 0,
      cfIssued: 0,
      cfErrors: 0,
      cfSkippedGuard: 0,
      coturnIssued: 0,
      stunOnly: 0,
      lastIssuedAt: null
    })
    let state = this.telemetryState
    if (!state && this.ctx?.storage && typeof this.ctx.storage.get === 'function') {
      try { state = await this.ctx.storage.get('ice_monthly') } catch {}
    }
    if (!state || state.month !== month) state = empty()
    this.telemetryState = state
    return state
  }

  /** Persist a single ICE issuance event inside the singleton telemetry DO. */
  async #recordTelemetryEvent (meta = {}) {
    const state = await this.#getTelemetryState()
    state.iceRequests++
    if (meta.cfIssued) state.cfIssued++
    if (meta.cfError) state.cfErrors++
    if (meta.cfSkippedGuard) state.cfSkippedGuard++
    if (meta.coturnIssued) state.coturnIssued++
    if (!meta.cfIssued && !meta.coturnIssued) state.stunOnly++
    state.lastIssuedAt = new Date().toISOString()
    this.telemetryState = state
    if (this.ctx?.storage && typeof this.ctx.storage.put === 'function') {
      try { await this.ctx.storage.put('ice_monthly', state) } catch {}
    }
    return state
  }

  /** @param {Request} request */
  async fetch (request) {
    const reqUrl = new URL(request.url)
    if (reqUrl.pathname === '/_telemetry/stats') {
      const monthly = await this.#getTelemetryState()
      return new Response(JSON.stringify(monthly), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    }
    if (reqUrl.pathname === '/_telemetry/record' && request.method === 'POST') {
      let meta = {}
      try { meta = await request.json() } catch {}
      const monthly = await this.#recordTelemetryEvent(meta)
      return new Response(JSON.stringify(monthly), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Watch Together room endpoint (connect via WebSocket)', {
        status: 200,
        headers: CORS_HEADERS
      })
    }
    const clientIp = String(request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || '')
      .split(',')[0].trim().slice(0, 64)
    if (clientIp) {
      const existing = this.ipSockets.get(clientIp)
      if (existing && existing.size >= MAX_SOCKETS_PER_IP) {
        return new Response('Too many concurrent connections', { status: 429 })
      }
    }
    if (this.router.size() >= MAX_PEERS_PER_ROOM) {
      return new Response('Room is full', { status: 429 })
    }

    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)
    this.ctx.acceptWebSocket(server)

    const joined = this.router.addSocket(server)
    if (!joined.ok) {
      try { server.close(1013, joined.reason || 'room full') } catch {}
      return new Response(joined.reason || 'Room is full', { status: 429 })
    }

    if (clientIp) this.#trackSocketIp(server, clientIp)
    if (typeof server.serializeAttachment === 'function') {
      try {
        server.serializeAttachment({ peerId: joined.peerId, ...(clientIp ? { ip: clientIp } : {}) })
      } catch {}
    }

    return new Response(null, { status: 101, webSocket: client })
  }

  /** @param {WebSocket} ws */
  #allowIceConfig (ws) {
    const now = Date.now()
    let bucket = this.wsIceRates.get(ws)
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + ICE_CONFIG_WINDOW_MS }
      this.wsIceRates.set(ws, bucket)
    }
    bucket.count++
    return bucket.count <= ICE_CONFIG_MAX
  }

  /** @param {WebSocket} ws @param {string | ArrayBuffer} message */
  webSocketMessage (ws, message) {
    if (!this.#allowSocketMessage(ws)) return
    if (typeof message === 'string') {
      if (message.length > MAX_MESSAGE_BYTES) return
    } else if (message && typeof message.byteLength === 'number') {
      if (message.byteLength > MAX_MESSAGE_BYTES) return
    } else {
      return
    }
    const raw = typeof message === 'string' ? message : new TextDecoder().decode(message)
    if (raw.length > MAX_MESSAGE_BYTES) return
    let parsed = null
    try { parsed = JSON.parse(raw) } catch { return }
    if (parsed && parsed.type === 'ice_config') {
      const peerId = this.router.peerIdOf(ws)
      if (!peerId || !this.#allowIceConfig(ws)) return
      const reqId = typeof parsed.reqId === 'string' ? parsed.reqId.slice(0, 64) : undefined
      const runIce = async () => {
        let monthlyCfIssued = 0
        const maxIssuesRaw = Number(this.env?.CF_TURN_MAX_MONTHLY_ISSUES)
        if (Number.isFinite(maxIssuesRaw) && maxIssuesRaw > 0 && this.env?.WATCH_ROOM) {
          try {
            const tId = this.env.WATCH_ROOM.idFromName(TELEMETRY_DO_NAME)
            const tResp = await this.env.WATCH_ROOM.get(tId).fetch(new Request('https://internal/_telemetry/stats'))
            if (tResp && tResp.ok) {
              const st = await tResp.json()
              if (Number.isFinite(st?.cfIssued)) monthlyCfIssued = st.cfIssued
            }
          } catch {}
        }
        const { servers: iceServers, meta } = await buildIceServersWithMeta(this.env, { peerId, monthlyCfIssued })
        if (ws.readyState <= 1) {
          try {
            ws.send(JSON.stringify({ type: 'ice_config', ...(reqId ? { reqId } : {}), iceServers }))
          } catch {}
        }
        if (this.env?.WATCH_ROOM) {
          const rec = (async () => {
            try {
              const tId = this.env.WATCH_ROOM.idFromName(TELEMETRY_DO_NAME)
              await this.env.WATCH_ROOM.get(tId).fetch(new Request('https://internal/_telemetry/record', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(meta)
              }))
            } catch {}
          })()
          if (typeof this.ctx?.waitUntil === 'function') this.ctx.waitUntil(rec)
        }
      }
      const p = runIce().catch(() => {})
      if (typeof this.ctx?.waitUntil === 'function') this.ctx.waitUntil(p)
      return
    }
    this.router.handleMessage(ws, parsed)
  }

  /** @param {WebSocket} ws */
  webSocketClose (ws) {
    this.#cleanup(ws)
  }

  /** @param {WebSocket} ws */
  webSocketError (ws) {
    this.#cleanup(ws)
  }

  /** @param {WebSocket} ws */
  #cleanup (ws) {
    this.wsRates.delete(ws)
    this.wsIceRates.delete(ws)
    const ip = this.wsIp.get(ws)
    if (ip) {
      this.wsIp.delete(ws)
      const set = this.ipSockets.get(ip)
      if (set) {
        set.delete(ws)
        if (set.size === 0) this.ipSockets.delete(ip)
      }
    }
    this.router.dropSocket(ws)
  }
}

export default {
  /** @param {Request} request @param {any} env */
  async fetch (request, env) {
    const url = new URL(request.url)

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS })
    }

    if (url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, service: 'anithing-w2g-watch', protocol: 1 }), {
        headers: { 'content-type': 'application/json', ...CORS_HEADERS }
      })
    }

    if (url.pathname === '/stats') {
      const auth = await authorizeStatsRequest(request, env)
      if (!auth.ok) return auth.response
      let monthly = null
      if (env?.WATCH_ROOM) {
        try {
          const tId = env.WATCH_ROOM.idFromName(TELEMETRY_DO_NAME)
          const tResp = await env.WATCH_ROOM.get(tId).fetch(new Request('https://internal/_telemetry/stats'))
          if (tResp && tResp.ok) monthly = await tResp.json()
        } catch {}
      }
      const cfGuard = evaluateCfTurnGuard(env, { monthlyCfIssued: monthly?.cfIssued || 0 })
      const coturnConfigured = Boolean(parseTurnUrls(env).length && typeof env?.TURN_SECRET === 'string' && env.TURN_SECRET.trim())
      const primary = cfGuard.allowed ? 'cloudflare' : (coturnConfigured ? 'coturn' : 'stun-only')
      return new Response(JSON.stringify({
        ok: true,
        service: 'anithing-w2g-watch',
        protocol: 1,
        turn: {
          primary,
          cfConfigured: cfGuard.configured,
          cfAllowed: cfGuard.allowed,
          cfGuardReason: cfGuard.reason,
          cfMonthlyCapGb: cfGuard.capGb,
          coturnConfigured,
          monthly: monthly || {
            month: currentMonthKey(),
            iceRequests: 0,
            cfIssued: 0,
            cfErrors: 0,
            cfSkippedGuard: 0,
            coturnIssued: 0,
            stunOnly: 0,
            lastIssuedAt: null
          }
        }
      }), {
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
      })
    }

    if (url.pathname.startsWith('/room/')) {
      const roomId = normalizeRoomId(url.pathname.slice('/room/'.length).replace(/\/+$/, ''))
      if (!roomId) {
        return new Response(JSON.stringify({ ok: false, error: 'invalid room code' }), {
          status: 400,
          headers: { 'content-type': 'application/json', ...CORS_HEADERS }
        })
      }
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Watch Together room endpoint (connect via WebSocket)', {
          status: 200,
          headers: CORS_HEADERS
        })
      }
      const id = env.WATCH_ROOM.idFromName(roomId)
      return env.WATCH_ROOM.get(id).fetch(request)
    }

    return new Response('Watch Together relay server (watch.anithing.moe). Connect via WebSocket at /room/<lobby-code>.', {
      status: 200,
      headers: CORS_HEADERS
    })
  }
}
