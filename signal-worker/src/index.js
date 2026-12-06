/**
 * First-party WebTorrent / P2PT WebSocket signaling tracker for Watch Together (`wss://signal.anithing.moe`).
 *
 * Implements the standard WebTorrent WebSocket tracker JSON signaling protocol used by `p2pt`,
 * sharded by `info_hash` across Cloudflare Durable Objects with WebSocket Hibernation.
 * Zero media or torrent payloads ever pass through this worker — only SDP offers/answers.
 */

const MAX_MESSAGE_BYTES = 64 * 1024
const MAX_OFFERS_PER_ANNOUNCE = 10
const MAX_PEERS_PER_ROOM = 64
const MAX_ROOMS_PER_SOCKET = 8
const MAX_ROOMS = 2000
const MAX_SOCKETS_PER_IP = 16
const SOCKET_MSG_WINDOW_MS = 10_000
const SOCKET_MSG_MAX = 60
const ANNOUNCE_INTERVAL_SEC = 120

/**
 * Pure room router for one `info_hash` swarm (also unit-tested in `signal.selftest.mjs`).
 * Manages peer registration and WebRTC offer/answer forwarding between sockets.
 */
export function createRoomRouter () {
  /** @type {Map<string, any>} peer_id -> socket */
  const peers = new Map()
  /** @type {Map<any, Set<string>>} socket -> peer_ids (at most 1 per socket per room) */
  const socketPeers = new Map()

  const send = (ws, payload) => {
    try {
      ws.send(JSON.stringify(payload))
    } catch {}
  }

  const dropSocket = (ws) => {
    const ids = socketPeers.get(ws)
    if (!ids) return
    for (const id of ids) {
      if (peers.get(id) === ws) peers.delete(id)
    }
    socketPeers.delete(ws)
  }

  const isSocketClosed = (sock) => sock && typeof sock.readyState === 'number' && sock.readyState > 1

  const registerPeer = (ws, peerId) => {
    if (!peerId || peerId.length > 128) return false
    const existingOwner = peers.get(peerId)
    if (existingOwner && existingOwner !== ws) {
      if (!isSocketClosed(existingOwner)) return false
      dropSocket(existingOwner)
    }
    let ids = socketPeers.get(ws)
    // Enforce at most 1 peer_id per socket per room: replace any prior peer_id owned by this socket.
    if (ids && !ids.has(peerId)) {
      for (const oldId of ids) {
        if (peers.get(oldId) === ws) peers.delete(oldId)
      }
      ids.clear()
    }
    if (!peers.has(peerId) && peers.size >= MAX_PEERS_PER_ROOM) return false
    peers.set(peerId, ws)
    if (!ids) {
      ids = new Set()
      socketPeers.set(ws, ids)
    }
    ids.add(peerId)
    return true
  }

  const handleMessage = (ws, rawOrMsg) => {
    let msg
    if (typeof rawOrMsg === 'string') {
      if (rawOrMsg.length > MAX_MESSAGE_BYTES) return { ok: false }
      try {
        msg = JSON.parse(rawOrMsg)
      } catch {
        return { ok: false }
      }
    } else if (rawOrMsg && typeof rawOrMsg === 'object') {
      msg = rawOrMsg
    } else {
      return { ok: false }
    }
    if (!msg || typeof msg !== 'object') return { ok: false }
    if (msg.action !== 'announce') return { ok: false }

    const infoHash = typeof msg.info_hash === 'string' ? msg.info_hash : ''
    const peerId = typeof msg.peer_id === 'string' ? msg.peer_id : ''
    if (!infoHash || !peerId || infoHash.length > 128 || peerId.length > 128) return { ok: false }

    if (msg.event === 'stopped') {
      if (peers.get(peerId) === ws) peers.delete(peerId)
      const ids = socketPeers.get(ws)
      ids?.delete(peerId)
      if (ids && ids.size === 0) socketPeers.delete(ws)
      return { ok: true, stopped: true }
    }

    // Prevent another socket from hijacking an active peer_id (but allow takeover if the old socket already closed).
    const existingOwner = peers.get(peerId)
    if (existingOwner && existingOwner !== ws) {
      if (!isSocketClosed(existingOwner)) {
        send(ws, { action: 'announce', info_hash: infoHash, 'failure reason': 'peer_id already registered' })
        return { ok: false }
      }
      dropSocket(existingOwner)
    }

    // Register peer (1 peer_id per socket per room; bounded per room to avoid memory abuse).
    if (!registerPeer(ws, peerId)) {
      send(ws, { action: 'announce', info_hash: infoHash, 'failure reason': 'room is full' })
      return { ok: false }
    }

    // 1. Answer relayed back to the offering peer.
    if (msg.answer && typeof msg.to_peer_id === 'string' && typeof msg.offer_id === 'string') {
      const target = peers.get(msg.to_peer_id)
      if (target && target !== ws) {
        send(target, {
          action: 'announce',
          info_hash: infoHash,
          offer_id: msg.offer_id,
          peer_id: peerId,
          answer: msg.answer
        })
      }
      return { ok: true, registered: true }
    }

    // 2. Standard announce response with swarm counts.
    const others = [...peers.entries()].filter(([id, sock]) => id !== peerId && sock !== ws)
    send(ws, {
      action: 'announce',
      info_hash: infoHash,
      interval: ANNOUNCE_INTERVAL_SEC,
      complete: 0,
      incomplete: peers.size
    })

    // 3. Forward WebRTC offers to other peers currently in the room.
    // Shuffle `others` (Fisher-Yates) when there are more peers than offers so lobbies with >10 peers
    // don't starve later joiners by always offering only to the first 10 insertion-ordered sockets.
    if (Array.isArray(msg.offers) && msg.offers.length && others.length) {
      const limit = Math.min(msg.offers.length, MAX_OFFERS_PER_ANNOUNCE, others.length)
      if (others.length > limit) {
        for (let i = others.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1))
          const tmp = others[i]
          others[i] = others[j]
          others[j] = tmp
        }
      }
      for (let i = 0; i < limit; i++) {
        const entry = msg.offers[i]
        if (!entry || typeof entry.offer_id !== 'string' || !entry.offer) continue
        const [, targetWs] = others[i]
        send(targetWs, {
          action: 'announce',
          info_hash: infoHash,
          offer_id: entry.offer_id,
          peer_id: peerId,
          offer: entry.offer
        })
      }
    }
    return { ok: true, registered: true }
  }

  return {
    handleMessage,
    registerPeer,
    dropSocket,
    size: () => peers.size
  }
}

/**
 * Durable Object holding WebSocket connections for a single Watch Together shard/room.
 * Because `p2pt` sends `info_hash` inside the first WebSocket JSON frame (not the URL),
 * a single room hub or shard routes peers cleanly by `info_hash`.
 */
export class SignalRoom {
  constructor (ctx, env) {
    this.ctx = ctx
    this.env = env
    /** @type {Map<string, ReturnType<typeof createRoomRouter>>} info_hash -> router */
    this.rooms = new Map()
    /** @type {Map<WebSocket, Map<string, Set<string>>>} ws -> (info_hash -> peer_ids) */
    this.wsRooms = new Map()
    /** @type {Map<string, Set<WebSocket>>} clientIp -> active sockets */
    this.ipSockets = new Map()
    /** @type {Map<WebSocket, string>} ws -> clientIp */
    this.wsIp = new Map()
    /** @type {Map<WebSocket, { count: number, resetAt: number }>} per-socket message rate window */
    this.wsRates = new Map()

    // Rebuild in-memory routing maps after Durable Object hibernation wake-up.
    for (const ws of this.ctx.getWebSockets()) {
      const att = typeof ws.deserializeAttachment === 'function' ? ws.deserializeAttachment() : null
      if (typeof att?.ip === 'string' && att.ip) {
        this.#trackSocketIp(ws, att.ip)
      }
      if (!Array.isArray(att?.entries)) continue
      for (const [infoHash, peerId] of att.entries) {
        if (typeof infoHash !== 'string' || typeof peerId !== 'string') continue
        let router = this.rooms.get(infoHash)
        if (!router) {
          router = createRoomRouter()
          this.rooms.set(infoHash, router)
        }
        if (router.registerPeer(ws, peerId)) {
          this.#trackSocketEntry(ws, infoHash, peerId, false)
        }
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

  /** @param {WebSocket} ws @param {string} infoHash @param {string} peerId @param {boolean} [persist] */
  #trackSocketEntry (ws, infoHash, peerId, persist = true) {
    let byHash = this.wsRooms.get(ws)
    if (!byHash) {
      byHash = new Map()
      this.wsRooms.set(ws, byHash)
    }
    // Keep at most 1 peer_id per socket per infoHash (matching createRoomRouter).
    byHash.set(infoHash, new Set([peerId]))
    if (persist) this.#persistAttachment(ws)
  }

  /** @param {WebSocket} ws */
  #persistAttachment (ws) {
    if (typeof ws.serializeAttachment !== 'function') return
    const byHash = this.wsRooms.get(ws)
    const entries = []
    if (byHash) {
      for (const [hash, ids] of byHash) {
        for (const id of ids) entries.push([hash, id])
      }
    }
    const ip = this.wsIp.get(ws) || ''
    try {
      ws.serializeAttachment({ entries, ...(ip ? { ip } : {}) })
    } catch {}
  }

  /** @param {Request} request */
  async fetch (request) {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Watch Together WebSocket signaling tracker', { status: 200 })
    }
    const clientIp = String(request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || '').split(',')[0].trim().slice(0, 64)
    if (clientIp) {
      const existing = this.ipSockets.get(clientIp)
      if (existing && existing.size >= MAX_SOCKETS_PER_IP) {
        return new Response('Too many concurrent connections', { status: 429 })
      }
    }
    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)
    this.ctx.acceptWebSocket(server)
    if (clientIp) {
      this.#trackSocketIp(server, clientIp)
      this.#persistAttachment(server)
    }
    return new Response(null, { status: 101, webSocket: client })
  }

  /** @param {WebSocket} ws @param {string | ArrayBuffer} message */
  webSocketMessage (ws, message) {
    if (!this.#allowSocketMessage(ws)) return
    // Enforce byte/char limit BEFORE decoding or JSON parsing to prevent memory spikes.
    if (typeof message === 'string') {
      if (message.length > MAX_MESSAGE_BYTES) return
    } else if (message && typeof message.byteLength === 'number') {
      if (message.byteLength > MAX_MESSAGE_BYTES) return
    } else {
      return
    }
    const raw = typeof message === 'string' ? message : new TextDecoder().decode(message)
    if (raw.length > MAX_MESSAGE_BYTES) return
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      return
    }
    if (!parsed || typeof parsed !== 'object' || parsed.action !== 'announce') return
    const infoHash = typeof parsed.info_hash === 'string' ? parsed.info_hash : ''
    const peerId = typeof parsed.peer_id === 'string' ? parsed.peer_id : ''
    if (!infoHash || !peerId || infoHash.length > 128 || peerId.length > 128) return

    let router = this.rooms.get(infoHash)
    if (parsed.event === 'stopped') {
      if (!router) return
      router.handleMessage(ws, parsed)
      const byHash = this.wsRooms.get(ws)
      byHash?.get(infoHash)?.delete(peerId)
      if (byHash?.get(infoHash)?.size === 0) byHash.delete(infoHash)
      if (router.size() === 0) this.rooms.delete(infoHash)
      this.#persistAttachment(ws)
      return
    }

    const byHash = this.wsRooms.get(ws)
    if (!byHash?.has(infoHash) && (byHash?.size || 0) >= MAX_ROOMS_PER_SOCKET) {
      return
    }
    if (!router) {
      if (this.rooms.size >= MAX_ROOMS) return
      router = createRoomRouter()
      this.rooms.set(infoHash, router)
    }
    const outcome = router.handleMessage(ws, parsed)
    if (router.size() === 0) {
      this.rooms.delete(infoHash)
    }
    if (outcome?.registered) {
      this.#trackSocketEntry(ws, infoHash, peerId, true)
    }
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
    const ip = this.wsIp.get(ws)
    if (ip) {
      this.wsIp.delete(ws)
      const set = this.ipSockets.get(ip)
      if (set) {
        set.delete(ws)
        if (set.size === 0) this.ipSockets.delete(ip)
      }
    }
    const byHash = this.wsRooms.get(ws)
    if (!byHash) return
    for (const hash of byHash.keys()) {
      const router = this.rooms.get(hash)
      router?.dropSocket(ws)
      if (router && router.size() === 0) this.rooms.delete(hash)
    }
    this.wsRooms.delete(ws)
  }
}

export default {
  /** @param {Request} request @param {any} env */
  async fetch (request, env) {
    const url = new URL(request.url)
    if (url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, service: 'anithing-w2g-signal' }), {
        headers: { 'content-type': 'application/json' }
      })
    }
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Watch Together signaling endpoint (connect via WebSocket)', { status: 200 })
    }
    const rawShard = (url.searchParams.get('room') || url.searchParams.get('info_hash') || '').trim()
    const shard = rawShard && rawShard.length <= 128 && /^[A-Za-z0-9._:-]+$/.test(rawShard) ? `room:${rawShard}` : 'global-v1'
    const id = env.SIGNAL_ROOM.idFromName(shard)
    return env.SIGNAL_ROOM.get(id).fetch(request)
  }
}
