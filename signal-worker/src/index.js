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
const ANNOUNCE_INTERVAL_SEC = 120

/**
 * Pure room router for one `info_hash` swarm (also unit-tested in `signal.selftest.mjs`).
 * Manages peer registration and WebRTC offer/answer forwarding between sockets.
 */
export function createRoomRouter () {
  /** @type {Map<string, any>} peer_id -> socket */
  const peers = new Map()
  /** @type {Map<any, Set<string>>} socket -> peer_ids */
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

  const handleMessage = (ws, raw) => {
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE_BYTES) return
    let msg
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return
    if (msg.action !== 'announce') return

    const infoHash = typeof msg.info_hash === 'string' ? msg.info_hash : ''
    const peerId = typeof msg.peer_id === 'string' ? msg.peer_id : ''
    if (!infoHash || !peerId || infoHash.length > 128 || peerId.length > 128) return

    if (msg.event === 'stopped') {
      if (peers.get(peerId) === ws) peers.delete(peerId)
      socketPeers.get(ws)?.delete(peerId)
      return
    }

    // Register peer (bounded per room to avoid memory abuse).
    if (!peers.has(peerId) && peers.size >= MAX_PEERS_PER_ROOM) {
      send(ws, { action: 'announce', info_hash: infoHash, 'failure reason': 'room is full' })
      return
    }
    peers.set(peerId, ws)
    let ids = socketPeers.get(ws)
    if (!ids) {
      ids = new Set()
      socketPeers.set(ws, ids)
    }
    ids.add(peerId)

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
      return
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
    if (Array.isArray(msg.offers) && msg.offers.length && others.length) {
      const limit = Math.min(msg.offers.length, MAX_OFFERS_PER_ANNOUNCE, others.length)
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
  }

  const registerPeer = (ws, peerId) => {
    if (!peerId || (!peers.has(peerId) && peers.size >= MAX_PEERS_PER_ROOM)) return false
    peers.set(peerId, ws)
    let ids = socketPeers.get(ws)
    if (!ids) {
      ids = new Set()
      socketPeers.set(ws, ids)
    }
    ids.add(peerId)
    return true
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

    // Rebuild in-memory routing maps after Durable Object hibernation wake-up.
    for (const ws of this.ctx.getWebSockets()) {
      const att = typeof ws.deserializeAttachment === 'function' ? ws.deserializeAttachment() : null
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

  /** @param {WebSocket} ws @param {string} infoHash @param {string} peerId @param {boolean} [persist] */
  #trackSocketEntry (ws, infoHash, peerId, persist = true) {
    let byHash = this.wsRooms.get(ws)
    if (!byHash) {
      byHash = new Map()
      this.wsRooms.set(ws, byHash)
    }
    let ids = byHash.get(infoHash)
    if (!ids) {
      ids = new Set()
      byHash.set(infoHash, ids)
    }
    ids.add(peerId)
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
    try {
      ws.serializeAttachment({ entries })
    } catch {}
  }

  /** @param {Request} request */
  async fetch (request) {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Watch Together WebSocket signaling tracker', { status: 200 })
    }
    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)
    this.ctx.acceptWebSocket(server)
    return new Response(null, { status: 101, webSocket: client })
  }

  /** @param {WebSocket} ws @param {string | ArrayBuffer} message */
  webSocketMessage (ws, message) {
    const raw = typeof message === 'string' ? message : new TextDecoder().decode(message)
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      return
    }
    const infoHash = typeof parsed?.info_hash === 'string' ? parsed.info_hash : ''
    const peerId = typeof parsed?.peer_id === 'string' ? parsed.peer_id : ''
    if (!infoHash) return
    let router = this.rooms.get(infoHash)
    if (!router) {
      router = createRoomRouter()
      this.rooms.set(infoHash, router)
    }
    router.handleMessage(ws, raw)
    if (peerId) {
      if (parsed.event === 'stopped') {
        const byHash = this.wsRooms.get(ws)
        byHash?.get(infoHash)?.delete(peerId)
        if (byHash?.get(infoHash)?.size === 0) byHash.delete(infoHash)
        if (router.size() === 0) this.rooms.delete(infoHash)
        this.#persistAttachment(ws)
      } else {
        this.#trackSocketEntry(ws, infoHash, peerId, true)
      }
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
    const id = env.SIGNAL_ROOM.idFromName('global-v1')
    return env.SIGNAL_ROOM.get(id).fetch(request)
  }
}
