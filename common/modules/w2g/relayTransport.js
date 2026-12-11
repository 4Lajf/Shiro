/**
 * Primary Watch Together WebSocket room relay transport (`wss://watch.anithing.moe`).
 *
 * Exposes the same peer-channel surface as `p2pt` (`peers`, `on('peerconnect'|'msg'|'peerclose')`,
 * `start()`, `send(peer, text)`, `requestMorePeers()`, `destroy()`), so `W2GCoreClient` and
 * `lobbyHost.js` keep 100% of their cryptographic key-proofs, signed host chain, signed chat,
 * and trust prompts while running over a reliable single-socket relay instead of WebRTC P2P.
 *
 * Emits `'fallback'` if the initial connection fails/times out or if mid-session reconnects are
 * exhausted, allowing `W2GCoreClient` to fall back cleanly to peer-to-peer (`p2pt`).
 */

const DEFAULT_CONNECT_TIMEOUT_MS = 4_500
const DEFAULT_PING_INTERVAL_MS = 25_000
const DEFAULT_MAX_RECONNECTS = 3
const DEFAULT_RECONNECT_BASE_MS = 1_000
const DEFAULT_ICE_TIMEOUT_MS = 3_500

export const FALLBACK_STUN_SERVERS = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }
]

/**
 * Build the room WebSocket URL from a base relay URL and lobby code.
 * @param {string} baseUrl
 * @param {string} code
 */
export function buildWatchRelayUrl (baseUrl, code) {
  const cleanBase = String(baseUrl || '').trim().replace(/\/+$/, '')
  const cleanCode = String(code || '').trim().toLowerCase()
  if (!cleanBase || !cleanCode) return ''
  return `${cleanBase}/room/${encodeURIComponent(cleanCode)}`
}

export class WatchRelayTransport {
  /** @type {Record<string, Record<string, { id: string, channelName: string, connected: boolean, destroy: () => void }>>} */
  peers = {}
  connected = false
  destroyed = false
  peerId = null
  /** Most recent measured round-trip time to the watch relay in ms. */
  rttMs = 0
  /** Estimated `serverTimeMs - localDateNowMs` from NTP-style ping/pong samples. */
  clockOffsetMs = 0
  /** True once at least one pong sample has calibrated `clockOffsetMs`. */
  clockSynced = false

  #url
  #WebSocketImpl
  #connectTimeoutMs
  #pingIntervalMs
  #maxReconnects
  #reconnectBaseMs
  #debug
  #handlers = new Map()
  #ws = null
  #connectTimer = null
  #pingTimer = null
  #reconnectTimer = null
  #everConnected = false
  #reconnectAttempts = 0
  #fellBack = false
  #lastPingSentAt = 0
  #bestRttMs = Infinity
  #iceSeq = 0
  #pendingIce = new Map()

  /**
   * @param {string} relayUrl
   * @param {string} code
   * @param {{
   *   WebSocket?: typeof WebSocket,
   *   connectTimeoutMs?: number,
   *   pingIntervalMs?: number,
   *   maxReconnects?: number,
   *   reconnectBaseMs?: number,
   *   debug?: (...args: any[]) => void
   * }} [options]
   */
  constructor (relayUrl, code, options = {}) {
    this.#url = buildWatchRelayUrl(relayUrl, code)
    this.#WebSocketImpl = options.WebSocket || globalThis.WebSocket
    this.#connectTimeoutMs = Number.isFinite(options.connectTimeoutMs) && options.connectTimeoutMs > 0
      ? options.connectTimeoutMs
      : DEFAULT_CONNECT_TIMEOUT_MS
    this.#pingIntervalMs = Number.isFinite(options.pingIntervalMs) && options.pingIntervalMs > 0
      ? options.pingIntervalMs
      : DEFAULT_PING_INTERVAL_MS
    this.#maxReconnects = Number.isInteger(options.maxReconnects) && options.maxReconnects >= 0
      ? options.maxReconnects
      : DEFAULT_MAX_RECONNECTS
    this.#reconnectBaseMs = Number.isFinite(options.reconnectBaseMs) && options.reconnectBaseMs >= 0
      ? options.reconnectBaseMs
      : DEFAULT_RECONNECT_BASE_MS
    this.#debug = typeof options.debug === 'function' ? options.debug : () => {}
  }

  /** @param {string} event @param {(...args: any[]) => void} fn */
  on (event, fn) {
    let set = this.#handlers.get(event)
    if (!set) {
      set = new Set()
      this.#handlers.set(event, set)
    }
    set.add(fn)
    return this
  }

  #emit (event, ...args) {
    const set = this.#handlers.get(event)
    if (!set) return
    for (const fn of [...set]) {
      try { fn(...args) } catch (err) { this.#debug('relay listener error (%s): %o', event, err) }
    }
  }

  #clearTimers () {
    if (this.#connectTimer) { clearTimeout(this.#connectTimer); this.#connectTimer = null }
    if (this.#pingTimer) { clearInterval(this.#pingTimer); this.#pingTimer = null }
    if (this.#reconnectTimer) { clearTimeout(this.#reconnectTimer); this.#reconnectTimer = null }
  }

  #ensurePeer (peerId) {
    if (!peerId || typeof peerId !== 'string') return null
    const existing = this.peers[peerId]
    if (existing) {
      const first = Object.values(existing)[0]
      if (first) return first
    }
    const channelName = `relay-${peerId}`
    const peer = {
      id: peerId,
      channelName,
      connected: true,
      destroy: () => { this.#dropPeer(peerId) }
    }
    this.peers[peerId] = { [channelName]: peer }
    this.#emit('peerconnect', peer)
    return peer
  }

  #dropPeer (peerId) {
    const bucket = this.peers[peerId]
    if (!bucket) return
    delete this.peers[peerId]
    for (const peer of Object.values(bucket)) {
      if (!peer.connected) continue
      peer.connected = false
      this.#emit('peerclose', peer)
    }
  }

  #dropAllPeers () {
    for (const peerId of Object.keys(this.peers)) {
      this.#dropPeer(peerId)
    }
  }

  #triggerFallback (reason) {
    if (this.#fellBack || this.destroyed) return
    this.#fellBack = true
    this.#debug('watch relay unavailable (%s); falling back to p2p', reason)
    this.destroy()
    this.#emit('fallback', { reason })
  }

  start () {
    if (this.destroyed) return Promise.resolve()
    if (!this.#url || typeof this.#WebSocketImpl !== 'function') {
      queueMicrotask(() => this.#triggerFallback('unsupported'))
      return Promise.resolve()
    }
    this.#openSocket()
    return Promise.resolve()
  }

  #openSocket () {
    if (this.destroyed || this.#fellBack) return
    this.#clearTimers()

    let ws
    try {
      ws = new this.#WebSocketImpl(this.#url)
    } catch (err) {
      this.#debug('watch relay open threw: %o', err)
      this.#handleDisconnect('open_failed')
      return
    }
    this.#ws = ws
    let settled = false

    this.#connectTimer = setTimeout(() => {
      if (this.destroyed || this.#ws !== ws || settled) return
      settled = true
      this.#debug('watch relay connect timed out after %dms', this.#connectTimeoutMs)
      try { ws.close() } catch {}
      this.#handleDisconnect('timeout')
    }, this.#connectTimeoutMs)

    const onMessage = (evt) => {
      if (this.destroyed || this.#ws !== ws) return
      const raw = typeof evt?.data === 'string' ? evt.data : ''
      if (!raw) return
      let msg
      try { msg = JSON.parse(raw) } catch { return }
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'welcome' && typeof msg.peerId === 'string') {
        settled = true
        if (this.#connectTimer) { clearTimeout(this.#connectTimer); this.#connectTimer = null }
        this.peerId = msg.peerId
        this.connected = true
        this.#everConnected = true
        this.#reconnectAttempts = 0
        if (this.#pingTimer) clearInterval(this.#pingTimer)
        this.#pingTimer = setInterval(() => this.requestMorePeers(), this.#pingIntervalMs)
        // Calibrate RTT + server clock offset immediately upon connecting.
        this.requestMorePeers()
        this.#emit('connected', { peerId: msg.peerId, url: this.#url })
        if (Array.isArray(msg.peers)) {
          for (const id of msg.peers) {
            if (typeof id === 'string' && id && id !== msg.peerId) this.#ensurePeer(id)
          }
        }
        return
      }

      if (msg.type === 'pong') {
        const sentAt = this.#lastPingSentAt
        this.#lastPingSentAt = 0
        const serverTs = Number(msg.ts)
        if (sentAt > 0 && Number.isFinite(serverTs) && serverTs > 0) {
          const now = Date.now()
          const rtt = Math.max(0, now - sentAt)
          this.rttMs = rtt
          const sampleOffset = serverTs - (now - rtt / 2)
          if (!this.clockSynced || rtt <= this.#bestRttMs) {
            this.clockOffsetMs = Math.round(sampleOffset)
            this.#bestRttMs = Math.min(this.#bestRttMs, rtt)
            this.clockSynced = true
          } else if (rtt <= this.#bestRttMs * 1.5 + 25) {
            this.clockOffsetMs = Math.round(this.clockOffsetMs * 0.8 + sampleOffset * 0.2)
          }
        }
        return
      }

      if (msg.type === 'ice_config' && Array.isArray(msg.iceServers)) {
        const reqId = typeof msg.reqId === 'string' ? msg.reqId : ''
        if (reqId && this.#pendingIce.has(reqId)) {
          const entry = this.#pendingIce.get(reqId)
          this.#pendingIce.delete(reqId)
          clearTimeout(entry.timer)
          entry.resolve(msg.iceServers)
        } else if (this.#pendingIce.size > 0) {
          const [firstKey, entry] = this.#pendingIce.entries().next().value
          this.#pendingIce.delete(firstKey)
          clearTimeout(entry.timer)
          entry.resolve(msg.iceServers)
        }
        return
      }

      if (msg.type === 'peer_joined' && typeof msg.peerId === 'string') {
        if (msg.peerId !== this.peerId) this.#ensurePeer(msg.peerId)
        return
      }

      if (msg.type === 'peer_left' && typeof msg.peerId === 'string') {
        this.#dropPeer(msg.peerId)
        return
      }

      if (msg.type === 'msg' && typeof msg.from === 'string' && typeof msg.data === 'string') {
        if (msg.from === this.peerId) return
        const peer = this.#ensurePeer(msg.from)
        if (peer) this.#emit('msg', peer, msg.data)
      }
    }

    const onClose = () => {
      if (this.#ws !== ws) return
      settled = true
      this.#handleDisconnect('closed')
    }

    const onError = () => {
      if (this.#ws !== ws) return
      this.#debug('watch relay socket error')
      if (!this.#everConnected && !settled) {
        settled = true
        try { ws.close() } catch {}
        this.#handleDisconnect('error')
      }
    }

    if (typeof ws.addEventListener === 'function') {
      ws.addEventListener('message', onMessage)
      ws.addEventListener('close', onClose)
      ws.addEventListener('error', onError)
    } else {
      ws.onmessage = onMessage
      ws.onclose = onClose
      ws.onerror = onError
    }
  }

  #handleDisconnect (reason) {
    if (this.destroyed || this.#fellBack) return
    this.#clearTimers()
    this.#ws = null
    this.connected = false
    this.#lastPingSentAt = 0
    this.#bestRttMs = Infinity
    this.clockSynced = false

    if (!this.#everConnected) {
      this.#triggerFallback(reason)
      return
    }

    for (const [, entry] of this.#pendingIce) {
      clearTimeout(entry.timer)
      entry.resolve(FALLBACK_STUN_SERVERS.map((s) => ({ urls: [...s.urls] })))
    }
    this.#pendingIce.clear()
    this.#dropAllPeers()
    if (this.#reconnectAttempts >= this.#maxReconnects) {
      this.#triggerFallback('reconnect_exhausted')
      return
    }
    const delay = this.#reconnectBaseMs * (2 ** this.#reconnectAttempts)
    this.#reconnectAttempts++
    this.#debug('watch relay dropped (%s); reconnecting in %dms (attempt %d/%d)', reason, delay, this.#reconnectAttempts, this.#maxReconnects)
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = null
      this.#openSocket()
    }, delay)
  }

  /** @param {{ id: string, connected?: boolean }} peer @param {string} text */
  send (peer, text) {
    if (this.destroyed || !this.connected || !this.#ws || this.#ws.readyState !== 1) return Promise.resolve()
    if (!peer || typeof peer.id !== 'string' || peer.connected === false) return Promise.resolve()
    try {
      this.#ws.send(JSON.stringify({ type: 'send', to: peer.id, data: String(text) }))
    } catch (err) {
      this.#debug('watch relay send failed: %o', err)
    }
    return Promise.resolve()
  }

  /** Current wall-clock time aligned to the watch relay's clock when calibrated. */
  nowMs () {
    return this.clockSynced ? Math.round(Date.now() + this.clockOffsetMs) : Date.now()
  }

  /** Ask the watch relay for fresh ICE/TURN servers, falling back to public STUN. */
  requestIceServers (timeoutMs = DEFAULT_ICE_TIMEOUT_MS) {
    const fallback = FALLBACK_STUN_SERVERS.map((s) => ({ urls: [...s.urls] }))
    if (this.destroyed || !this.connected || !this.#ws || this.#ws.readyState !== 1) {
      return Promise.resolve(fallback)
    }
    const reqId = `ice-${++this.#iceSeq}`
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#pendingIce.delete(reqId)
        resolve(fallback)
      }, timeoutMs)
      this.#pendingIce.set(reqId, { resolve, timer })
      try {
        this.#ws.send(JSON.stringify({ type: 'ice_config', reqId }))
      } catch {
        clearTimeout(timer)
        this.#pendingIce.delete(reqId)
        resolve(fallback)
      }
    })
  }

  requestMorePeers () {
    if (this.destroyed || !this.connected || !this.#ws || this.#ws.readyState !== 1) return
    try {
      this.#lastPingSentAt = Date.now()
      this.#ws.send(JSON.stringify({ type: 'ping' }))
    } catch {}
  }

  destroy () {
    if (this.destroyed) return
    this.destroyed = true
    this.connected = false
    this.#clearTimers()
    const ws = this.#ws
    this.#ws = null
    if (ws) {
      try { ws.close(1000, 'leaving') } catch {}
    }
    for (const [, entry] of this.#pendingIce) {
      clearTimeout(entry.timer)
      entry.resolve(FALLBACK_STUN_SERVERS.map((s) => ({ urls: [...s.urls] })))
    }
    this.#pendingIce.clear()
    this.#dropAllPeers()
  }
}

/**
 * Factory helper (also easily stubbed by unit tests that specifically exercise the P2P path).
 * @param {string} relayUrl
 * @param {string} code
 * @param {ConstructorParameters<typeof WatchRelayTransport>[2]} [options]
 */
export function createWatchRelay (relayUrl, code, options) {
  if (!relayUrl || typeof relayUrl !== 'string' || !relayUrl.trim()) return null
  return new WatchRelayTransport(relayUrl.trim(), code, options)
}
