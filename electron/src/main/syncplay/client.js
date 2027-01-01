/**
 * Full Syncplay TCP client (JSON + CRLF framing) with startTLS, chat, readiness,
 * room logs, managed rooms, shared playlists, accurate ignoringOnTheFly sync, and reconnect.
 *
 * @see https://syncplay.pl/about/protocol/
 * @see https://github.com/Syncplay/syncplay/blob/master/syncplay/protocols.py
 */
import net from 'node:net'
import tls from 'node:tls'
import crypto from 'node:crypto'
import Debug from 'debug'

const debug = Debug('ui:syncplay:client')
const PING_MS = 1500
/** At most one plain answer this often: a server that itself answers every report would otherwise be answered without end. */
const ANSWER_GAP_MS = 250
const CONNECT_MS = 15_000
const PROTOCOL_VERSION = '1.2.255'
const REAL_VERSION = '1.7.5'
const MAX_LOGS = 250
/** What the room log says; `lastError` keeps the exact words. */
const NOT_ENCRYPTED_LINE = 'This server is not encrypted, so your password was not sent.'
const RECONNECT_DELAYS_MS = [3_000, 6_000, 12_000, 20_000, 30_000]

/**
 * @param {string} password
 */
export function hashPassword (password) {
  return crypto.createHash('md5').update(String(password || ''), 'utf8').digest('hex')
}

/**
 * @param {object} obj
 */
export function encodeMessage (obj) {
  return JSON.stringify(obj) + '\r\n'
}

/**
 * Format seconds as `mm:ss` or `h:mm:ss` for room activity logs.
 * @param {number} seconds
 */
export function formatClock (seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

/**
 * Split buffer into complete Syncplay JSON messages.
 * @param {string} buffer
 * @returns {{ messages: object[], rest: string }}
 */
export function parseBuffer (buffer) {
  const parts = String(buffer || '').split(/\r?\n/)
  const rest = parts.pop() || ''
  /** @type {object[]} */
  const messages = []
  for (const part of parts) {
    const line = part.trim()
    if (!line) continue
    try {
      const parsed = JSON.parse(line)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        messages.push(parsed)
      }
    } catch (e) {
      debug('bad json line', line.slice(0, 120), e)
    }
  }
  return { messages, rest }
}

export class SyncplayClient {
  /** @type {import('node:net').Socket | import('node:tls').TLSSocket | null} */
  #socket = null
  #buffer = ''
  #pingTimer = null
  #reconnectTimer = null
  #reconnectAttempt = 0
  #intentionalDisconnect = false
  #connected = false
  #helloOk = false
  #tlsUpgrading = false
  #tlsActive = false
  #receivedInitialState = false
  #reconnectDirtyPlaystate = false
  #lastPositionAt = 0
  /** When the player last said where it is. */
  #lastSampleAt = 0
  #lastDriftSeekAt = 0
  #activePlaylistFile = ''
  #clientIgnoring = 0
  #clientIgnoringAt = 0
  #serverIgnoring = 0
  #lastLatencyCalculation = null
  #lastAnswerAt = 0
  #clientRtt = 0
  #avrRtt = 0
  #playbackRate = 1
  #logSeq = 0
  /** @type {(event: string, payload: any) => void} */
  #emit

  /** Pending connect handshake */
  #pending = null

  username = ''
  room = ''
  host = ''
  port = 8999
  #password = ''
  /**
   * The operator sign-in of this room, sent again when a lost connection is back. Kept here alone, never in a snapshot or a log, and
   * forgotten on leaving, in another room, and when the server refuses it.
   * @type {{ room: string, password: string } | null}
   */
  #operator = null
  #autoReconnect = true

  /** @type {{ paused: boolean, position: number, doSeek?: boolean, setBy?: string | null }} */
  playstate = { paused: true, position: 0, doSeek: false, setBy: null }

  /** @type {{ duration: number, name: string, size: number } | null} */
  file = null

  /** @type {boolean | null} */
  isReady = null

  /** @type {Record<string, any>} */
  users = {}

  /** @type {string[]} */
  playlist = []
  /** @type {number | null} */
  playlistIndex = null

  /** @type {Record<string, any>} */
  serverFeatures = {}
  serverVersion = ''

  /** @type {Array<{ id: number, ts: number, kind: 'system' | 'chat' | 'sync' | 'file' | 'ready' | 'unready' | 'error' | 'motd', username?: string, text: string }>} */
  logs = []

  motd = ''
  lastError = ''
  reconnecting = false

  /**
   * @param {(event: string, payload: any) => void} emit
   */
  constructor (emit = () => {}) {
    this.#emit = emit
  }

  get connected () {
    return this.#connected && this.#helloOk
  }

  /**
   * Append a structured entry to the room log (capped at MAX_LOGS).
   * @param {'system' | 'chat' | 'sync' | 'file' | 'ready' | 'unready' | 'error' | 'motd'} kind
   * @param {string} text
   * @param {string} [username]
   * @param {{ noOsd?: boolean }} [opts]
   */
  #pushLog (kind, text, username = undefined, opts = undefined) {
    const clean = String(text || '').trim()
    if (!clean) return null
    const entry = {
      id: ++this.#logSeq,
      ts: Date.now(),
      kind,
      ...(username ? { username } : {}),
      ...(opts?.noOsd ? { noOsd: true } : {}),
      text: clean
    }
    this.logs.push(entry)
    if (this.logs.length > MAX_LOGS) {
      this.logs.splice(0, this.logs.length - MAX_LOGS)
    }
    return entry
  }

  /**
   * @param {{ host: string, port?: number, room: string, username: string, password?: string, autoReconnect?: boolean, _isReconnect?: boolean }} opts
   * @returns {Promise<{ ok: boolean, error?: string }>}
   */
  connect (opts) {
    const isReconnect = !!opts?._isReconnect
    if (!isReconnect) {
      this.disconnect({ preserveLogs: false })
      this.#reconnectAttempt = 0
      this.logs = []
    } else {
      this.#teardownSocketOnly()
    }
    this.#intentionalDisconnect = false
    this.#autoReconnect = opts?.autoReconnect !== false

    const host = String(opts.host || '').trim()
    const port = opts.port == null || opts.port === '' ? 8997 : Number(opts.port)
    const room = String(opts.room || '').trim()
    const username = String(opts.username || 'Shiro').trim() || 'Shiro'
    const password = opts.password ? String(opts.password) : ''

    if (!host) return Promise.resolve({ ok: false, error: 'Host is required' })
    if (!Number.isInteger(port) || port < 1 || port > 65535) return Promise.resolve({ ok: false, error: 'Invalid port' })
    if (!room) return Promise.resolve({ ok: false, error: 'Room is required' })

    this.host = host
    this.port = port
    this.room = room
    this.username = username
    this.#password = password
    this.allowCleartext = Boolean(opts?.allowCleartext)
    this.lastError = ''
    this.motd = ''
    if (!isReconnect) {
      this.users = {}
      this.playlist = []
      this.playlistIndex = null
      this.serverFeatures = {}
      this.serverVersion = ''
      this.isReady = null
      this.file = null
      this.playstate = { paused: true, position: 0, doSeek: false, setBy: null }
      this.#reconnectDirtyPlaystate = false
      this.#lastPositionAt = 0
      this.#lastDriftSeekAt = 0
      this.#activePlaylistFile = ''
    }
    this.#receivedInitialState = false
    this.#clientIgnoring = 0
    this.#clientIgnoringAt = 0
    this.#serverIgnoring = 0
    this.#clientRtt = 0
    this.#avrRtt = 0
    this.#playbackRate = 1
    this.#tlsActive = false

    return new Promise((resolve) => {
      let settled = false
      const finish = (result) => {
        if (settled) return
        settled = true
        if (this.#pending?.timeout) clearTimeout(this.#pending.timeout)
        this.#pending = null
        resolve(result)
      }

      const timeout = setTimeout(() => {
        if (!this.#helloOk) {
          const err = this.#connected
            ? 'Syncplay handshake timed out (TLS/Hello)'
            : `Could not reach ${host}:${port}. Check firewall or try another server.`
          this.lastError = err
          finish({ ok: false, error: err })
          this.#teardownSocketOnly()
        }
      }, CONNECT_MS)

      this.#pending = { finish, timeout, host, port, room, username, password }

      const socket = net.createConnection({ host, port })
      this.#socket = socket
      socket.setKeepAlive(true)

      const onConnect = () => {
        debug('tcp connected', host, port)
        this.#connected = true
        socket.setEncoding('utf8')
        // Public Syncplay servers require startTLS before Hello
        this.#send({ TLS: { startTLS: 'send' } })
      }

      const onError = (err) => {
        if (this.#tlsUpgrading || socket !== this.#socket) return
        debug('socket error', err)
        const code = err?.code || ''
        let msg = ''
        if (code === 'ETIMEDOUT' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
          msg = `Could not reach ${host}:${port}. The port may be blocked.`
        } else if (code === 'ECONNREFUSED') {
          msg = `Connection refused by ${host}:${port}`
        } else if (code === 'ENOTFOUND') {
          msg = `Server not found: ${host}`
        }
        this.lastError = msg || err?.message || 'Socket error'
        this.#pushLog('error', msg || 'The connection to the server failed.')
        this.#emit('error', { message: this.lastError })
        if (!settled) finish({ ok: false, error: this.lastError })
      }

      const onClose = () => {
        if (this.#tlsUpgrading || socket !== this.#socket) return
        this.#handleSocketClosed(finish, settled)
      }

      socket.on('connect', onConnect)
      socket.on('error', onError)
      socket.on('close', onClose)
      this.#attachData(socket)
    })
  }

  /**
   * @param {(res: { ok: boolean, error?: string }) => void} finish
   * @param {boolean} settled
   */
  #handleSocketClosed (finish, settled) {
    debug('socket closed', { helloOk: this.#helloOk, reconnecting: this.reconnecting, intentional: this.#intentionalDisconnect })
    if (this.#pending?.timeout) clearTimeout(this.#pending.timeout)
    const wasHello = this.#helloOk
    const wasReconnecting = this.reconnecting
    const intentional = this.#intentionalDisconnect
    this.#cleanupSocket()

    if (!settled) {
      finish?.({ ok: false, error: this.lastError || 'Connection closed' })
    }

    if ((wasHello || wasReconnecting) && !intentional && this.#autoReconnect) {
      this.#scheduleNextReconnect()
      return
    }

    this.reconnecting = false
    this.#operator = null
    this.#emit('disconnected', { intentional, error: intentional ? '' : this.lastError })
  }

  #scheduleNextReconnect () {
    if (this.#reconnectTimer || this.#intentionalDisconnect) return
    if (this.#reconnectAttempt >= RECONNECT_DELAYS_MS.length) {
      this.reconnecting = false
      this.#operator = null
      this.#pushLog('error', 'Could not reconnect to Syncplay server.')
      this.#emit('disconnected', { intentional: false, error: this.lastError || 'Could not reconnect' })
      return
    }
    const delay = RECONNECT_DELAYS_MS[this.#reconnectAttempt++]
    this.reconnecting = true
    this.#pushLog('system', `Connection lost. Reconnecting in ${Math.round(delay / 1000)}s…`)
    this.#emit('state', this.snapshot())
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = null
      if (this.#intentionalDisconnect) return
      this.connect({
        host: this.host,
        port: this.port,
        room: this.room,
        username: this.username,
        password: this.#password,
        allowCleartext: this.allowCleartext,
        autoReconnect: this.#autoReconnect,
        _isReconnect: true
      }).then((res) => {
        // If connect failed via timeout (after #teardownSocketOnly detached onClose), continue the backoff chain.
        if (!res?.ok && !this.#intentionalDisconnect && !this.#reconnectTimer && this.reconnecting) {
          this.#scheduleNextReconnect()
        }
      })
    }, delay)
  }

  /**
   * @param {import('node:net').Socket | import('node:tls').TLSSocket} socket
   */
  #attachData (socket) {
    const MAX_BUFFER_BYTES = 1024 * 1024
    socket.on('data', (chunk) => {
      if (socket !== this.#socket) return
      this.#buffer += chunk
      if (this.#buffer.length > MAX_BUFFER_BYTES) {
        this.#buffer = ''
        this.lastError = 'Syncplay server sent an oversized message.'
        this.#pushLog('error', this.lastError)
        this.#emit('error', { message: this.lastError })
        this.disconnect()
        return
      }
      const { messages, rest } = parseBuffer(this.#buffer)
      this.#buffer = rest
      for (const msg of messages) {
        try {
          this.#handleMessage(msg)
        } catch (err) {
          debug('malformed syncplay message ignored', err?.message || err)
        }
      }
    })
  }

  #sendHello () {
    /** @type {Record<string, any>} */
    const hello = {
      username: this.username,
      room: { name: this.room },
      version: PROTOCOL_VERSION,
      realversion: REAL_VERSION,
      features: {
        sharedPlaylists: true,
        chat: true,
        featureList: true,
        readiness: true,
        managedRooms: true
      }
    }
    if (this.#password) hello.password = hashPassword(this.#password)
    this.#send({ Hello: hello })
  }

  #upgradeTls () {
    const plain = this.#socket
    if (!plain || this.#tlsUpgrading) return
    this.#tlsUpgrading = true
    this.#buffer = ''

    // Detach all listeners from the underlying TCP socket so close/error events only come from the TLS wrapper.
    plain.removeAllListeners('data')
    plain.removeAllListeners('error')
    plain.removeAllListeners('close')
    plain.setEncoding(null)

    const secure = tls.connect({
      socket: plain,
      servername: net.isIP(this.host) ? undefined : this.host,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2'
    }, () => {
      debug('tls established', secure.getProtocol?.())
      this.#tlsUpgrading = false
      this.#tlsActive = true
      this.#socket = secure
      secure.setEncoding('utf8')
      this.#attachData(secure)
      this.#sendHello()
    })

    this.#socket = secure

    secure.on('error', (err) => {
      if (secure !== this.#socket) return
      debug('tls error', err)
      this.#tlsUpgrading = false
      this.lastError = err?.message || 'TLS error'
      this.#pushLog('error', 'The encrypted connection to the server failed.')
      this.#emit('error', { message: this.lastError })
      const finish = this.#pending?.finish
      if (!this.#helloOk && !this.reconnecting) {
        finish?.({ ok: false, error: this.lastError })
        this.#teardownSocketOnly()
        return
      }
      // Mid-session or reconnect TLS error: let `secure.on('close')` run `#handleSocketClosed`
      // so auto-reconnect (or a clean disconnected event) fires instead of wedging the UI.
      try { secure.destroy() } catch (_) {}
    })

    secure.on('close', () => {
      if (secure !== this.#socket) return
      const finish = this.#pending?.finish
      this.#handleSocketClosed(finish, !finish)
    })
  }

  #teardownSocketOnly () {
    this.#stopPing()
    this.#tlsUpgrading = false
    const pending = this.#pending
    this.#pending = null
    if (pending?.timeout) clearTimeout(pending.timeout)
    pending?.finish?.({ ok: false, error: 'Cancelled' })
    const sock = this.#socket
    this.#socket = null
    if (sock) {
      sock.removeAllListeners('data')
      sock.removeAllListeners('error')
      sock.removeAllListeners('close')
      // Guard against asynchronous teardown errors (e.g. ECONNRESET on Windows) after removing handlers.
      sock.on('error', () => {})
      try { sock.destroy() } catch (_) {}
    }
    this.#cleanupSocket()
  }

  disconnect ({ preserveLogs = false } = {}) {
    this.#intentionalDisconnect = true
    this.reconnecting = false
    this.#operator = null
    if (this.#reconnectTimer) {
      clearTimeout(this.#reconnectTimer)
      this.#reconnectTimer = null
    }
    const wasConnected = this.#helloOk || this.#connected
    this.#teardownSocketOnly()
    if (!preserveLogs) this.logs = []
    if (wasConnected) {
      this.#emit('disconnected', { intentional: true })
    }
  }

  #cleanupSocket () {
    this.#socket = null
    this.#buffer = ''
    this.#connected = false
    this.#helloOk = false
    this.#tlsUpgrading = false
    this.#tlsActive = false
    this.#clientIgnoring = 0
    this.#serverIgnoring = 0
    this.#clientRtt = 0
    this.#avrRtt = 0
    this.#playbackRate = 1
    this.#stopPing()
  }

  /**
   * Estimate the player's current playback position by advancing from the last observed sample while playing.
   * Accounts for active smooth drift playback-rate nudging so pings stay ms-accurate between ticks.
   */
  #estimatedPosition () {
    const base = Math.max(0, Number(this.playstate.position) || 0)
    if (this.playstate.paused || !this.#lastPositionAt) return base
    const elapsedSec = Math.max(0, Math.min(3, (Date.now() - this.#lastPositionAt) / 1000))
    return Math.round((base + (elapsedSec * this.#playbackRate)) * 1000) / 1000
  }

  /**
   * While the player says nothing of where it is (it waits for data, its window is gone), this viewer goes on with the room: the room is
   * where its slowest viewer is, and one that stands still is taken for that, so everybody was taken back to it again and again.
   * Step by step from report to report, so the hours a computer slept are not counted.
   */
  #carryPosition () {
    const now = Date.now()
    if (this.playstate.paused || this.playstate.doSeek || !this.#lastPositionAt || now - this.#lastSampleAt < 2_000) return
    this.#playbackRate = 1
    const position = this.#estimatedPosition()
    this.playstate.position = this.file?.duration > 0 ? Math.max(this.playstate.position, Math.min(position, this.file.duration)) : position
    this.#lastPositionAt = now
  }

  /**
   * Silent continuous position update from the local player during playback.
   * Keeps the heartbeat ping accurate without triggering `ignoringOnTheFly` state changes.
   * @param {{ position: number, paused?: boolean, rate?: number }} state
   */
  updatePosition (state) {
    if (!state) return
    const pos = Math.round(Math.max(0, Number(state.position) || 0) * 1000) / 1000
    if (typeof state.rate === 'number' && Number.isFinite(state.rate) && state.rate > 0) {
      this.#playbackRate = Math.max(0.5, Math.min(2, state.rate))
    }
    const prevSec = Math.floor(this.playstate.position)
    this.playstate.position = pos
    this.#lastPositionAt = this.#lastSampleAt = Date.now()
    // Emit a lightweight position tick instead of shipping the full log history every second.
    if (this.connected && Math.floor(pos) !== prevSec) {
      this.#emit('position', { position: pos, paused: this.playstate.paused })
    }
  }

  /**
   * Explicit user-initiated play / pause / seek from the local player.
   * @param {{ paused: boolean, position: number, doSeek?: boolean }} state
   */
  setPlaystate (state) {
    const paused = !!state.paused
    const position = Math.round(Math.max(0, Number(state.position) || 0) * 1000) / 1000
    const doSeek = !!state.doSeek
    const pausedChanged = this.playstate.paused !== paused
    const posChanged = Math.abs(this.playstate.position - position) > 0.035
    const changed = pausedChanged || posChanged || doSeek

    if (paused) this.#playbackRate = 1
    this.playstate = { paused, position, doSeek, setBy: this.username }
    this.#lastPositionAt = this.#lastSampleAt = Date.now()
    if (!this.connected) {
      if (this.reconnecting && (doSeek || changed)) {
        this.#reconnectDirtyPlaystate = true
      }
      return
    }
    if (doSeek || changed) {
      this.#clientIgnoring += 1
      this.#clientIgnoringAt = Date.now()
      this.#sendState({ ignoringClient: true })
      if (doSeek) {
        this.#pushLog('sync', `${this.username} seeked to ${formatClock(position)}`, undefined, { noOsd: true })
      } else if (pausedChanged) {
        this.#pushLog('sync', `${this.username} ${paused ? 'paused' : 'unpaused'} at ${formatClock(position)}`, undefined, { noOsd: true })
      }
      this.#emit('state', this.snapshot())
    }
  }

  /**
   * @param {{ duration: number, name: string, size: number } | null} file
   */
  setFile (file) {
    if (!file) {
      const hadFile = !!this.file
      this.file = null
      if (this.users[this.username]) {
        this.users[this.username] = { ...this.users[this.username], file: null }
      }
      if (this.isReady === true) {
        if (this.connected) {
          this.setReady(false, false)
          return
        }
        this.isReady = false
      }
      if (hadFile && this.connected) {
        this.#emit('state', this.snapshot())
      }
      return
    }
    const next = {
      duration: Math.max(0, Number(file.duration) || 0),
      name: String(file.name || 'unknown').slice(0, this.serverFeatures?.maxFilenameLength || 250),
      size: Math.max(0, Number(file.size) || 0)
    }
    const same =
      this.file &&
      this.file.name === next.name &&
      Math.abs(this.file.duration - next.duration) < 1 &&
      this.file.size === next.size
    this.file = next
    if (!this.connected || same) return
    this.#send({
      Set: {
        file: {
          duration: this.file.duration,
          name: this.file.name,
          size: this.file.size
        }
      }
    })
    if (this.users[this.username]) {
      this.users[this.username] = { ...this.users[this.username], file: { ...this.file } }
    }
    this.#emit('state', this.snapshot())
  }

  /**
   * Send a Syncplay chat message to the current room.
   * @param {string} message
   * @returns {{ ok: boolean, error?: string }}
   */
  sendChat (message) {
    if (!this.connected) return { ok: false, error: 'Not connected' }
    if (this.serverFeatures?.chat === false) return { ok: false, error: 'Chat is disabled on this server' }
    const maxLen = Number(this.serverFeatures?.maxChatMessageLength) || 150
    const text = String(message || '').replace(/\r?\n/g, ' ').trim().slice(0, maxLen)
    if (!text) return { ok: false, error: 'Empty message' }
    this.#send({ Chat: text })
    return { ok: true }
  }

  /**
   * Set local readiness state ("Ready to watch").
   * @param {boolean} isReady
   * @param {boolean} [manuallyInitiated]
   */
  setReady (isReady, manuallyInitiated = true) {
    this.isReady = !!isReady
    if (this.users[this.username]) {
      this.users[this.username] = { ...this.users[this.username], isReady: this.isReady }
    }
    if (!this.connected) return { ok: false, error: 'Not connected' }
    this.#send({
      Set: {
        ready: {
          isReady: this.isReady,
          manuallyInitiated: !!manuallyInitiated
        }
      }
    })
    this.#emit('state', this.snapshot())
    return { ok: true }
  }

  /**
   * Switch to another room on the same server without disconnecting.
   * @param {string} room
   */
  changeRoom (room) {
    const nextRoom = String(room || '').trim()
    if (!this.connected || !nextRoom) return { ok: false, error: 'Room is required' }
    if (nextRoom === this.room) return { ok: true }
    this.room = nextRoom
    this.#operator = null
    this.users = {}
    this.playlist = []
    this.playlistIndex = null
    this.#activePlaylistFile = ''
    this.#receivedInitialState = false
    this.#send({ Set: { room: { name: nextRoom } } })
    this.#send({ List: null })
    if (this.file) {
      this.#send({ Set: { file: { ...this.file } } })
    }
    this.#pushLog('system', `Switched to room "${nextRoom}".`)
    this.#emit('state', this.snapshot())
    return { ok: true }
  }

  /**
   * Authenticate as operator for a managed (+room) room.
   * @param {string} password
   * @param {string} [room]
   */
  authenticateController (password, room = '') {
    if (!this.connected) return { ok: false, error: 'Not connected' }
    if (!this.#tlsActive && !this.allowCleartext) return { ok: false, error: 'Controller authentication requires an encrypted TLS connection.' }
    const pass = String(password || '').trim()
    if (!pass) return { ok: false, error: 'Controller password is required' }
    this.#operator = { room: String(room || this.room).trim(), password: pass }
    this.#sendOperator()
    return { ok: true }
  }

  #sendOperator () {
    this.#send({ Set: { controllerAuth: { ...this.#operator } } })
  }

  /** The connection is back: this viewer runs the room again, by the same rules as when the password was typed. */
  #signInAsOperatorAgain () {
    if (!this.#operator) return
    if (this.#operator.room !== this.room) this.#operator = null
    else if (this.#tlsActive || this.allowCleartext) this.#sendOperator()
    else {
      this.#operator = null
      this.#pushLog('error', `${NOT_ENCRYPTED_LINE} You are no longer the operator of this room.`)
    }
  }

  /**
   * Update the shared playlist files list.
   * @param {string[]} files
   */
  setPlaylist (files) {
    if (!this.connected) return { ok: false, error: 'Not connected' }
    const clean = (Array.isArray(files) ? files : []).map((f) => String(f || '').trim()).filter(Boolean)
    this.playlist = clean
    this.#send({ Set: { playlistChange: { files: clean } } })
    this.#emit('state', this.snapshot())
    return { ok: true }
  }

  /**
   * Select an index in the shared playlist.
   * @param {number} index
   */
  setPlaylistIndex (index) {
    if (!this.connected) return { ok: false, error: 'Not connected' }
    const idx = Math.floor(Number(index))
    if (!Number.isFinite(idx) || idx < 0) return { ok: false, error: 'Invalid index' }
    this.playlistIndex = idx
    this.#send({ Set: { playlistIndex: { index: idx } } })
    this.#emit('state', this.snapshot())
    return { ok: true }
  }

  requestList () {
    if (!this.connected) return
    this.#send({ List: null })
  }

  snapshot () {
    return {
      connected: this.connected,
      reconnecting: this.reconnecting,
      tls: this.#tlsActive,
      host: this.host,
      port: this.port,
      room: this.room,
      username: this.username,
      motd: this.motd,
      lastError: this.lastError,
      rttMs: Math.round((this.#avrRtt || this.#clientRtt) * 1000),
      isReady: this.isReady,
      serverVersion: this.serverVersion,
      serverFeatures: { ...this.serverFeatures },
      users: { ...this.users },
      playstate: { ...this.playstate },
      file: this.file ? { ...this.file } : null,
      playlist: [...this.playlist],
      playlistIndex: this.playlistIndex,
      logs: [...this.logs]
    }
  }

  #startPing () {
    this.#stopPing()
    this.#pingTimer = setInterval(() => {
      if (this.connected) this.#sendState()
    }, PING_MS)
    this.#pingTimer.unref?.()
  }

  #stopPing () {
    if (this.#pingTimer) {
      clearInterval(this.#pingTimer)
      this.#pingTimer = null
    }
  }

  /**
   * @param {object} obj
   */
  #send (obj) {
    if (!this.#socket || this.#socket.destroyed) return
    try {
      this.#socket.write(encodeMessage(obj))
    } catch (e) {
      debug('send failed', e)
    }
  }

  /**
   * @param {{ ignoringClient?: boolean, acknowledgingServer?: boolean }} [opts]
   */
  #sendState (opts = {}) {
    this.#carryPosition()
    /** @type {Record<string, any>} */
    const ping = {
      clientRtt: this.#avrRtt || this.#clientRtt,
      clientLatencyCalculation: Date.now() / 1000
    }
    if (this.#lastLatencyCalculation != null) {
      ping.latencyCalculation = this.#lastLatencyCalculation
      this.#lastLatencyCalculation = null
    }

    /** @type {Record<string, any>} */
    const playstate = {
      paused: this.playstate.paused,
      position: this.playstate.doSeek ? this.playstate.position : this.#estimatedPosition()
    }
    if (this.playstate.doSeek) {
      playstate.doSeek = true
      this.playstate.doSeek = false
    }

    /** @type {Record<string, any>} */
    const state = { ping, playstate }

    const iotf = {}
    if (opts.ignoringClient && this.#clientIgnoring > 0) {
      iotf.client = this.#clientIgnoring
    }
    if (opts.acknowledgingServer && this.#serverIgnoring > 0) {
      iotf.server = this.#serverIgnoring
      this.#serverIgnoring = 0
    }
    if (Object.keys(iotf).length > 0) {
      state.ignoringOnTheFly = iotf
    }

    this.#send({ State: state })
  }

  /**
   * @param {object} msg
   */
  #handleMessage (msg) {
    if (!msg || typeof msg !== 'object') return
    if (msg.TLS) {
      if (this.#tlsActive || this.#helloOk) return
      const answer = msg.TLS.startTLS
      if (answer === true || answer === 'true' || (Array.isArray(answer) && answer.includes('true'))) {
        this.#upgradeTls()
      } else if (this.#password && !this.allowCleartext) {
        this.lastError = 'Server declined TLS encryption. Refusing to send credentials in cleartext.'
        this.#pushLog('error', NOT_ENCRYPTED_LINE)
        this.#emit('error', { message: this.lastError })
        const finish = this.#pending?.finish
        finish?.({ ok: false, error: this.lastError })
        this.#teardownSocketOnly()
      } else {
        // Server has no TLS — continue in cleartext (passwordless or explicitly opted-in private servers)
        debug('server declined TLS, sending Hello in cleartext')
        this.#sendHello()
      }
      return
    }

    if (msg.Hello && typeof msg.Hello === 'object') {
      if (typeof msg.Hello.username === 'string' && msg.Hello.username.trim()) this.username = msg.Hello.username.slice(0, 128)
      if (typeof msg.Hello.motd === 'string' && msg.Hello.motd.trim()) this.motd = msg.Hello.motd.trim().slice(0, 1000)
      if (typeof msg.Hello.room?.name === 'string' && msg.Hello.room.name.trim()) this.room = msg.Hello.room.name.slice(0, 128)
      if (msg.Hello.features && typeof msg.Hello.features === 'object' && !Array.isArray(msg.Hello.features)) {
        this.serverFeatures = { ...msg.Hello.features }
      }
      this.serverVersion = (typeof msg.Hello.realversion === 'string' && msg.Hello.realversion.slice(0, 64))
        || (typeof msg.Hello.version === 'string' && msg.Hello.version.slice(0, 64))
        || ''
      this.#helloOk = true
      this.reconnecting = false
      this.#reconnectAttempt = 0
      this.#startPing()

      this.#pushLog('system', `Connected to ${this.host}:${this.port} (${this.#tlsActive ? 'encrypted' : 'not encrypted'}) in room "${this.room}" as ${this.username}.`)
      if (this.motd) {
        this.#pushLog('motd', this.motd)
      }

      this.#signInAsOperatorAgain() // first: what follows counts in a managed room only from its operator
      // Re-announce open file / readiness on connect or reconnect.
      if (this.file) {
        this.#send({ Set: { file: { ...this.file } } })
      }
      if (this.isReady != null) {
        this.#send({ Set: { ready: { isReady: this.isReady, manuallyInitiated: false } } })
      }
      // If the user paused/unpaused/seeked during a reconnect blip, assert that state once reconnected.
      if (this.#reconnectDirtyPlaystate) {
        this.#reconnectDirtyPlaystate = false
        this.#receivedInitialState = true
        this.#clientIgnoring += 1
        this.#clientIgnoringAt = Date.now()
        this.#sendState({ ignoringClient: true })
      }

      this.#emit('hello', msg.Hello)
      this.#emit('connected', this.snapshot())
      this.#send({ List: null })
      this.#pending?.finish?.({ ok: true })
      return
    }

    if (msg.Error) {
      const err = typeof msg.Error?.message === 'string' && msg.Error.message ? msg.Error.message.slice(0, 500) : 'Syncplay error'
      // Official client retries without TLS when startTLS is mentioned before login, unless a password is set without cleartext opt-in
      if (/startTLS/i.test(err) && !this.#helloOk) {
        if (this.#password && !this.allowCleartext) {
          this.lastError = 'Server rejected TLS encryption. Refusing to send credentials in cleartext.'
          this.#pushLog('error', NOT_ENCRYPTED_LINE)
          this.#emit('error', { message: this.lastError })
          const finish = this.#pending?.finish
          finish?.({ ok: false, error: this.lastError })
          this.#teardownSocketOnly()
          return
        }
        debug('TLS rejected by server message, falling back to cleartext Hello')
        this.#sendHello()
        return
      }
      this.lastError = err
      this.#pushLog('error', err)
      this.#emit('error', { message: this.lastError })
      if (!this.#helloOk) {
        const finish = this.#pending?.finish
        finish?.({ ok: false, error: err })
        this.#teardownSocketOnly()
      } else {
        this.#emit('state', this.snapshot())
      }
      return
    }

    if (msg.Chat && typeof msg.Chat === 'object') {
      const sender = typeof msg.Chat.username === 'string' && msg.Chat.username ? msg.Chat.username.slice(0, 128) : 'Unknown'
      const text = typeof msg.Chat.message === 'string' ? msg.Chat.message.slice(0, 1000) : ''
      if (text) {
        const entry = this.#pushLog('chat', text, sender)
        if (this.#helloOk) {
          this.#emit('chat', { entry, state: this.snapshot() })
        }
      }
      return
    }

    if (msg.List) {
      this.#ingestList(msg.List)
      if (this.#helloOk) this.#emit('list', this.snapshot())
      return
    }

    if (msg.Set) {
      this.#ingestSet(msg.Set)
      if (this.#helloOk) this.#emit('set', this.snapshot())
      return
    }

    if (msg.State) {
      this.#handleState(msg.State)
      this.#answerState()
    }
  }

  /**
   * The server measures the delay to us by how soon its timestamp comes back, and puts us that much further ahead. So it goes
   * back at once (unless a report sent just now carried it) and never waits for the next ping.
   */
  #answerState () {
    if (this.#lastLatencyCalculation == null) return
    const now = Date.now()
    if (this.connected && Math.abs(now - this.#lastAnswerAt) >= ANSWER_GAP_MS) {
      this.#lastAnswerAt = now
      this.#sendState()
    }
    this.#lastLatencyCalculation = null
  }

  /**
   * @param {Record<string, any>} list
   */
  #ingestList (list) {
    const MAX_USERS = 500
    const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
    /** @type {Record<string, any>} */
    const users = {}
    let count = 0
    for (const [roomName, roomUsers] of Object.entries(list || {})) {
      if (!roomUsers || typeof roomUsers !== 'object') continue
      for (const [name, info] of Object.entries(roomUsers)) {
        if (BAD_KEYS.has(name)) continue
        if (count >= MAX_USERS) break
        users[name] = { ...(info && typeof info === 'object' ? info : {}), room: roomName }
        count++
        if (name === this.username && typeof info?.isReady === 'boolean') {
          this.isReady = info.isReady
        }
      }
      if (count >= MAX_USERS) break
    }
    this.users = users
  }

  /**
   * @param {Record<string, any>} set
   */
  #ingestSet (set) {
    const MAX_USERS = 500
    const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
    if (set.user && typeof set.user === 'object') {
      for (const [name, info] of Object.entries(set.user)) {
        if (BAD_KEYS.has(name)) continue
        const prev = Object.hasOwn(this.users, name) ? this.users[name] : undefined
        const prevRoom = typeof prev?.room === 'object' ? prev.room?.name : prev?.room
        const nextRoom = typeof info?.room === 'object' ? info.room?.name : info?.room
        const targetRoom = nextRoom || prevRoom || ''
        const inThisRoom = !targetRoom || targetRoom === this.room
        if (info?.event?.left) {
          delete this.users[name]
          if (this.#helloOk && inThisRoom) this.#pushLog('system', `${name} left the room.`)
        } else {
          if (!prev && Object.keys(this.users).length >= MAX_USERS) continue
          const merged = { ...(prev || {}), ...(info && typeof info === 'object' ? info : {}) }
          if (nextRoom) merged.room = nextRoom
          this.users[name] = merged
          if (this.#helloOk) {
            if (prevRoom === this.room && nextRoom && nextRoom !== this.room) {
              this.#pushLog('system', `${name} left the room.`)
            } else if (inThisRoom) {
              if (info?.event?.joined) {
                this.#pushLog('system', `${name} joined the room.`)
              }
              if (typeof info?.file?.name === 'string' && info.file.name) {
                const safeFileName = info.file.name.slice(0, 1000)
                const dur = Number(info.file.duration) > 0 ? ` (${formatClock(info.file.duration)})` : ''
                this.#pushLog('file', `${name} opened ${safeFileName}${dur}.`)
              }
            }
          }
        }
      }
    }

    if (set.ready && typeof set.ready === 'object') {
      const rawTarget = typeof set.ready.username === 'string' && set.ready.username ? set.ready.username.slice(0, 128) : this.username
      const targetUser = BAD_KEYS.has(rawTarget) ? '' : rawTarget
      const ready = !!set.ready.isReady
      const existingUser = targetUser && Object.hasOwn(this.users, targetUser) ? this.users[targetUser] : null
      const userRoom = typeof existingUser?.room === 'object' ? existingUser.room?.name : existingUser?.room
      const inThisRoom = !userRoom || userRoom === this.room
      if (existingUser) {
        this.users[targetUser] = { ...existingUser, isReady: ready }
      }
      if (targetUser && targetUser === this.username) {
        this.isReady = ready
      }
      if (targetUser && this.#helloOk && inThisRoom) {
        const setBy = typeof set.ready.setBy === 'string' && set.ready.setBy ? set.ready.setBy.slice(0, 128) : ''
        const by = setBy && setBy !== targetUser ? ` (set by ${setBy})` : ''
        this.#pushLog(ready ? 'ready' : 'unready', `${targetUser} is ${ready ? 'ready' : 'not ready'}${by}.`, targetUser)
      }
    }

    if (typeof set.room?.name === 'string' && set.room.name.trim() && set.room.name !== this.room) {
      this.room = set.room.name.slice(0, 128)
      this.#operator = null
      if (this.#helloOk) this.#pushLog('system', `Room changed to "${this.room}".`)
    }

    if (set.controllerAuth && typeof set.controllerAuth === 'object') {
      const ok = !!set.controllerAuth.success
      const rawUser = typeof set.controllerAuth.user === 'string' && set.controllerAuth.user ? set.controllerAuth.user.slice(0, 128) : this.username
      const user = BAD_KEYS.has(rawUser) ? '' : rawUser
      if (ok && user && Object.hasOwn(this.users, user)) {
        this.users[user] = { ...this.users[user], controller: true }
      }
      const isOwnRefusal = !ok && user === this.username
      if (isOwnRefusal) this.#operator = null
      if (this.#helloOk) {
        this.#pushLog(
          ok ? 'system' : 'error',
          ok && user
            ? `${user} is now an operator of this room.`
            : isOwnRefusal ? 'The server did not accept your operator password. Enter it again to control this room.' : `${user || 'Somebody'} entered a wrong operator password.`
        )
      }
    }

    if (set.newControlledRoom && typeof set.newControlledRoom === 'object') {
      const roomName = typeof set.newControlledRoom.roomName === 'string' && set.newControlledRoom.roomName ? set.newControlledRoom.roomName.slice(0, 128) : this.room
      const pass = typeof set.newControlledRoom.password === 'string' ? set.newControlledRoom.password.slice(0, 128) : ''
      if (this.#helloOk) {
        // Keep operator password in the room log only (never flash it on the video OSD while screen-sharing).
        this.#pushLog(
          'system',
          pass ? `Created managed room "${roomName}" (operator password: ${pass}).` : `Created managed room "${roomName}".`,
          undefined,
          pass ? { noOsd: true } : undefined
        )
      }
    }

    if (set.playlistChange && typeof set.playlistChange === 'object') {
      const files = Array.isArray(set.playlistChange.files) ? set.playlistChange.files.slice(0, 500) : []
      this.playlist = files.filter((f) => typeof f === 'string').map((f) => f.slice(0, 256))
      if (this.#helloOk && typeof set.playlistChange.user === 'string' && set.playlistChange.user) {
        this.#pushLog('file', `${set.playlistChange.user.slice(0, 128)} updated the shared playlist (${this.playlist.length} items).`)
      }
    }

    if (set.playlistIndex && typeof set.playlistIndex === 'object') {
      const idx = set.playlistIndex.index
      const prevIdx = this.playlistIndex
      const prevFile = this.#activePlaylistFile
      this.playlistIndex = typeof idx === 'number' && Number.isInteger(idx) && idx >= 0 && idx < this.playlist.length ? idx : null
      const filename = this.playlistIndex != null ? (this.playlist[this.playlistIndex] || '') : ''
      this.#activePlaylistFile = filename
      const byUser = typeof set.playlistIndex.user === 'string' ? set.playlistIndex.user.slice(0, 128) : ''
      if (this.#helloOk && byUser && this.playlistIndex != null) {
        const label = filename || `#${this.playlistIndex + 1}`
        this.#pushLog('file', `${byUser} selected playlist item ${label}.`)
        const isSelf = byUser === this.username
        // Only auto-follow live peer changes after initial room state has settled so joining never hijacks playback;
        // compare both index AND filename so shifted/replaced playlists at the same numeric index still follow.
        if (!isSelf && this.#receivedInitialState && filename && (prevIdx !== this.playlistIndex || prevFile !== filename)) {
          this.#emit('playlistIndex', {
            index: this.playlistIndex,
            filename,
            user: byUser,
            isSelf: false
          })
        }
      }
    }
  }

  /**
   * @param {Record<string, any>} state
   */
  #handleState (state) {
    const ping = state.ping || {}
    if (ping.latencyCalculation != null) {
      this.#lastLatencyCalculation = ping.latencyCalculation
    }
    if (typeof ping.clientLatencyCalculation === 'number') {
      const sampleRtt = Math.max(0, Math.min(10, (Date.now() / 1000) - ping.clientLatencyCalculation))
      this.#clientRtt = sampleRtt
      this.#avrRtt = this.#avrRtt > 0
        ? (this.#avrRtt * 0.85 + sampleRtt * 0.15)
        : sampleRtt
    }
    const serverRtt = (typeof ping.serverRtt === 'number' && Number.isFinite(ping.serverRtt) && ping.serverRtt >= 0)
      ? Math.min(10, ping.serverRtt)
      : 0

    const iotf = state.ignoringOnTheFly || {}
    let shouldAckServer = false

    // Server acknowledged our local state change.
    if (iotf.client && iotf.client === this.#clientIgnoring) {
      this.#clientIgnoring = 0
      this.#clientIgnoringAt = 0
    }
    // Safety valve: never wedge indefinitely if a server drops an ignoringOnTheFly ack.
    if (this.#clientIgnoring > 0 && this.#clientIgnoringAt > 0 && (Date.now() - this.#clientIgnoringAt) > 6_000) {
      this.#clientIgnoring = 0
      this.#clientIgnoringAt = 0
    }

    // Server is forcing a state update (overrides pending clientIgnoring).
    if (iotf.server) {
      this.#serverIgnoring = iotf.server
      this.#clientIgnoring = 0
      this.#clientIgnoringAt = 0
      shouldAckServer = true
    }

    const ps = state.playstate
    if (!ps) {
      if (shouldAckServer) this.#sendState({ acknowledgingServer: true })
      return
    }

    // Ignore stale in-flight server echoes while waiting for our local state change to be acknowledged.
    if (this.#clientIgnoring > 0 && !shouldAckServer) {
      return
    }

    const setBy = ps.setBy || null
    const doSeek = !!ps.doSeek
    const paused = !!ps.paused
    const rawPosition = Math.max(0, Number(ps.position) || 0)
    // Compensate for one-way forward transit delay while playing using smoothed client RTT + serverRtt
    // (matching official Syncplay's forwardDelay; zero boost while paused so paused frames match exactly).
    let forwardDelay = 0
    if (this.#avrRtt > 0 && serverRtt > 0) {
      forwardDelay = (this.#avrRtt + serverRtt) / 4
    } else if (this.#avrRtt > 0) {
      forwardDelay = this.#avrRtt / 2
    } else if (serverRtt > 0) {
      forwardDelay = serverRtt / 2
    } else if (this.#clientRtt > 0) {
      forwardDelay = this.#clientRtt / 2
    }
    const latencyBoost = !paused ? Math.min(2, forwardDelay) : 0
    const position = Math.round((rawPosition + latencyBoost) * 1000) / 1000

    const isInitial = !this.#receivedInitialState
    this.#receivedInitialState = true

    // Joining an empty fresh room (paused at 0:00, set by nobody) while already watching mid-episode:
    // keep the viewer's current place and announce it instead of rewinding them to 0:00.
    if (isInitial && (!setBy || setBy === 'Nobody') && rawPosition === 0 && paused && this.file && this.playstate.position > 1) {
      this.#clientIgnoring += 1
      this.#clientIgnoringAt = Date.now()
      this.#sendState({ ignoringClient: true })
      this.#emit('state', this.snapshot())
      if (shouldAckServer) this.#sendState({ acknowledgingServer: true })
      return
    }

    // The same with a video this client knows nothing of yet (not announced: a download still running, or a first connect): the app,
    // which has it open, decides.
    const isEmptyRoom = isInitial && !this.file && (!setBy || setBy === 'Nobody') && rawPosition === 0 && paused

    const fromOther = !!setBy && setBy !== this.username && setBy !== 'Nobody'
    // The room's position is our own report come back: nothing to catch up with.
    const isOwnEcho = !!setBy && setBy === this.username
    const pausedChanged = paused !== this.playstate.paused
    const localEst = this.#estimatedPosition()
    const aheadBy = localEst - position
    const behindBy = position - localEst
    const drift = Math.abs(localEst - position)
    // Official Syncplay hard-seek thresholds while playing (4s ahead rewind / 5s behind fast-forward)
    // prevent repetitive hard jumps from normal 1-2s slowest-viewer / RTT jitter with mpv/VLC peers;
    // smaller playing drift (0.12s-4s) is smoothly closed via `syncHeartbeat` playback-rate nudging.
    const driftExceeded = paused ? (drift > 1.5) : (aheadBy > 4.0 || behindBy > 5.0)
    const explicitRemote = fromOther && (doSeek || pausedChanged)
    const isDriftOnly = !shouldAckServer && !isInitial && !explicitRemote && !isOwnEcho && !!this.file && driftExceeded
    // Match official Syncplay ~3s cooldown between automatic drift-only seeks so slow/buffering playback isn't hammered.
    const driftAllowed = !isDriftOnly || (Date.now() - this.#lastDriftSeekAt) >= 3_000
    const shouldApply =
      shouldAckServer ||
      isInitial ||
      (this.file
        ? (explicitRemote || (driftExceeded && driftAllowed && !isOwnEcho))
        : explicitRemote)

    if (shouldApply) {
      const prevPaused = this.playstate.paused
      const nowMs = Date.now()
      if (paused) this.#playbackRate = 1
      this.playstate = { paused, position, doSeek: false, setBy }
      this.#lastPositionAt = nowMs
      if (isDriftOnly) this.#lastDriftSeekAt = nowMs
      this.#emit('remotePlaystate', {
        paused,
        position,
        doSeek: doSeek || isInitial || driftExceeded,
        driftOnly: isDriftOnly,
        setBy,
        sentAt: nowMs,
        ...(isEmptyRoom ? { isEmptyRoom: true } : {})
      })
      if (fromOther) {
        if (doSeek) {
          this.#pushLog('sync', `${setBy} seeked to ${formatClock(rawPosition)}`, setBy)
        } else if (paused !== prevPaused) {
          this.#pushLog('sync', `${setBy} ${paused ? 'paused' : 'unpaused'} at ${formatClock(rawPosition)}`, setBy)
        }
      } else if (isInitial && (rawPosition > 0 || !paused || !!this.file)) {
        this.#pushLog('sync', `Synced to room (${paused ? 'paused' : 'playing'} at ${formatClock(rawPosition)})`)
      }
      this.#emit('state', this.snapshot())
    } else if (!this.file) {
      // No announced file yet (browsing or streaming an incomplete torrent): keep the room's live clock fresh
      // and still emit syncHeartbeat while playing so an open streaming player smoothly closes drift too.
      const secChanged = Math.floor(this.playstate.position) !== Math.floor(position) || this.playstate.paused !== paused
      this.playstate = { paused, position, doSeek: false, setBy }
      this.#lastPositionAt = Date.now()
      if (secChanged) this.#emit('position', { position, paused })
      if (!paused && !isOwnEcho) {
        this.#emit('syncHeartbeat', {
          position,
          paused: false,
          setBy,
          sentAt: Date.now(),
          rttMs: Math.round((this.#avrRtt || this.#clientRtt) * 1000)
        })
      }
    } else if (!paused && !this.playstate.paused && !isOwnEcho) {
      // Playing with a local file open and within hard-seek bounds: emit lightweight heartbeat
      // so the renderer can gently nudge playback rate (±6%) to hold continuous sub-100ms sync.
      this.#emit('syncHeartbeat', {
        position,
        paused: false,
        setBy,
        sentAt: Date.now(),
        rttMs: Math.round((this.#avrRtt || this.#clientRtt) * 1000)
      })
    }

    if (shouldAckServer) {
      this.#sendState({ acknowledgingServer: true })
    }
  }
}
