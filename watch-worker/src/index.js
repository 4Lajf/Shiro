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

/**
 * Mint short-lived ICE servers (always public STUN, plus optional TURN fallback when configured).
 * Supports either:
 * - Self-hosted `coturn` stateless HMAC-SHA1 (`TURN_URLS` + `TURN_SECRET`), or
 * - Cloudflare Realtime TURN (`CF_TURN_TOKEN_ID` + `CF_TURN_API_TOKEN`).
 *
 * @param {Record<string, any>} env
 * @param {{ peerId?: string, nowSec?: number, fetchImpl?: typeof fetch }} [opts]
 * @returns {Promise<Array<{ urls: string | string[], username?: string, credential?: string }>>}
 */
export async function buildIceServers (env = {}, { peerId = 'peer', nowSec = Math.floor(Date.now() / 1000), fetchImpl = globalThis.fetch } = {}) {
  const servers = DEFAULT_STUN_SERVERS.map((entry) => ({ urls: [...entry.urls] }))
  const ttlRaw = Number(env?.TURN_TTL_SEC)
  const ttl = Number.isFinite(ttlRaw) && ttlRaw >= 60 ? Math.min(MAX_TURN_TTL_SEC, Math.floor(ttlRaw)) : DEFAULT_TURN_TTL_SEC

  const turnUrls = String(env?.TURN_URLS || '')
    .split(',')
    .map((u) => u.trim())
    .filter((u) => /^turns?:[^,\s]+$/i.test(u))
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
  }

  const cfTokenId = typeof env?.CF_TURN_TOKEN_ID === 'string' ? env.CF_TURN_TOKEN_ID.trim() : ''
  const cfApiToken = typeof env?.CF_TURN_API_TOKEN === 'string' ? env.CF_TURN_API_TOKEN.trim() : ''
  if (cfTokenId && cfApiToken && typeof fetchImpl === 'function') {
    try {
      const resp = await fetchImpl(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(cfTokenId)}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${cfApiToken}`,
            'content-type': 'application/json'
          },
          body: JSON.stringify({ ttl })
        }
      )
      if (resp && resp.ok) {
        const body = await resp.json()
        const list = Array.isArray(body?.iceServers) ? body.iceServers : (body?.iceServers ? [body.iceServers] : [])
        for (const item of list) {
          if (item && (typeof item.urls === 'string' || Array.isArray(item.urls))) {
            servers.push(item)
          }
        }
      }
    } catch {}
  }

  return servers
}

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, HEAD, OPTIONS',
  'access-control-allow-headers': 'Content-Type'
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

  /** @param {Request} request */
  async fetch (request) {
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
      buildIceServers(this.env, { peerId }).then((iceServers) => {
        if (ws.readyState > 1) return
        try {
          ws.send(JSON.stringify({ type: 'ice_config', ...(reqId ? { reqId } : {}), iceServers }))
        } catch {}
      }).catch(() => {})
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
