/**
 * Minimal Syncplay TCP client (JSON + CRLF framing) with startTLS.
 * @see https://syncplay.pl/about/protocol/
 * @see https://github.com/Syncplay/syncplay/blob/master/syncplay/protocols.py
 */
import net from 'node:net'
import tls from 'node:tls'
import crypto from 'node:crypto'
import Debug from 'debug'

const debug = Debug('ui:syncplay:client')
const PING_MS = 1500
const CONNECT_MS = 15_000
const PROTOCOL_VERSION = '1.2.255'
const REAL_VERSION = '1.7.3'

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
      messages.push(JSON.parse(line))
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
  #connected = false
  #helloOk = false
  #tlsUpgrading = false
  #clientIgnoring = 0
  #serverIgnoring = 0
  #lastLatencyCalculation = null
  #clientRtt = 0
  /** @type {(event: string, payload: any) => void} */
  #emit

  /** Pending connect handshake */
  #pending = null

  username = ''
  room = ''
  host = ''
  port = 8999
  #password = ''

  /** @type {{ paused: boolean, position: number, doSeek?: boolean }} */
  playstate = { paused: true, position: 0, doSeek: false }

  /** @type {{ duration: number, name: string, size: number } | null} */
  file = null

  /** @type {Record<string, any>} */
  users = {}

  motd = ''
  lastError = ''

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
   * @param {{ host: string, port?: number, room: string, username: string, password?: string }} opts
   * @returns {Promise<{ ok: boolean, error?: string }>}
   */
  connect (opts) {
    this.disconnect()
    const host = String(opts.host || '').trim()
    const port = Number(opts.port) || 8999
    const room = String(opts.room || '').trim()
    const username = String(opts.username || 'Shiru').trim() || 'Shiru'
    const password = opts.password ? String(opts.password) : ''

    if (!host) return Promise.resolve({ ok: false, error: 'Host is required' })
    if (!room) return Promise.resolve({ ok: false, error: 'Room is required' })

    this.host = host
    this.port = port
    this.room = room
    this.username = username
    this.#password = password
    this.lastError = ''
    this.motd = ''
    this.users = {}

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
            : `Could not reach ${host}:${port} — check firewall or try another server`
          this.lastError = err
          this.disconnect()
          finish({ ok: false, error: err })
        }
      }, CONNECT_MS)

      this.#pending = { finish, timeout, host, port, room, username, password, tryPlain: false }

      const socket = net.createConnection({ host, port })
      this.#socket = socket
      socket.setKeepAlive(true)

      socket.on('connect', () => {
        debug('tcp connected', host, port)
        this.#connected = true
        socket.setEncoding('utf8')
        // Public Syncplay servers require startTLS before Hello
        this.#send({ TLS: { startTLS: 'send' } })
      })

      this.#attachData(socket)

      socket.on('error', (err) => {
        debug('socket error', err)
        const code = err?.code || ''
        let msg = err?.message || 'Socket error'
        if (code === 'ETIMEDOUT' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH') {
          msg = `Could not reach ${host}:${port} (${code}) — port may be blocked`
        } else if (code === 'ECONNREFUSED') {
          msg = `Connection refused by ${host}:${port}`
        }
        this.lastError = msg
        this.#emit('error', { message: this.lastError })
        if (!settled) {
          finish({ ok: false, error: this.lastError })
        }
        this.disconnect()
      })

      socket.on('close', () => {
        debug('socket closed', { helloOk: this.#helloOk, upgrading: this.#tlsUpgrading })
        if (this.#tlsUpgrading) return
        if (this.#pending?.timeout) clearTimeout(this.#pending.timeout)
        const wasHello = this.#helloOk
        this.#cleanupSocket()
        this.#emit('disconnected', { intentional: !wasHello ? false : undefined })
        if (!settled) finish({ ok: false, error: this.lastError || 'Connection closed' })
      })
    })
  }

  /**
   * @param {import('node:net').Socket | import('node:tls').TLSSocket} socket
   */
  #attachData (socket) {
    socket.on('data', (chunk) => {
      this.#buffer += chunk
      const { messages, rest } = parseBuffer(this.#buffer)
      this.#buffer = rest
      for (const msg of messages) this.#handleMessage(msg)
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
        sharedPlaylists: false,
        chat: false,
        featureList: true,
        readyness: true,
        managedRooms: false
      }
    }
    if (this.#password) hello.password = hashPassword(this.#password)
    this.#send({ Hello: hello })
  }

  /**
   * Upgrade the plain socket to TLS after server accepts startTLS.
   */
  #upgradeTls () {
    const plain = this.#socket
    if (!plain || this.#tlsUpgrading) return
    this.#tlsUpgrading = true
    this.#buffer = ''

    plain.removeAllListeners('data')
    plain.setEncoding(null)

    const secure = tls.connect({
      socket: plain,
      servername: this.host,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2'
    }, () => {
      debug('tls established', secure.getProtocol?.())
      this.#tlsUpgrading = false
      this.#socket = secure
      secure.setEncoding('utf8')
      this.#attachData(secure)
      this.#sendHello()
    })

    this.#socket = secure

    secure.on('error', (err) => {
      debug('tls error', err)
      this.#tlsUpgrading = false
      this.lastError = err?.message || 'TLS error'
      this.#emit('error', { message: this.lastError })
      const finish = this.#pending?.finish
      this.disconnect()
      finish?.({ ok: false, error: this.lastError })
    })

    secure.on('close', () => {
      if (this.#tlsUpgrading) return
      debug('tls socket closed')
      const wasHello = this.#helloOk
      const finish = this.#pending?.finish
      if (this.#pending?.timeout) clearTimeout(this.#pending.timeout)
      this.#cleanupSocket()
      this.#emit('disconnected', { intentional: !wasHello ? false : undefined })
      finish?.({ ok: false, error: this.lastError || 'Connection closed' })
    })
  }

  disconnect () {
    this.#stopPing()
    this.#tlsUpgrading = false
    if (this.#pending?.timeout) clearTimeout(this.#pending.timeout)
    this.#pending = null
    if (this.#socket) {
      try { this.#socket.destroy() } catch (_) {}
    }
    this.#cleanupSocket()
  }

  #cleanupSocket () {
    this.#socket = null
    this.#buffer = ''
    this.#connected = false
    this.#helloOk = false
    this.#tlsUpgrading = false
    this.#stopPing()
  }

  /**
   * @param {{ paused: boolean, position: number, doSeek?: boolean }} state
   */
  setPlaystate (state) {
    const paused = !!state.paused
    const position = Math.max(0, Number(state.position) || 0)
    const doSeek = !!state.doSeek
    const changed =
      this.playstate.paused !== paused ||
      Math.abs(this.playstate.position - position) > 0.35 ||
      doSeek

    this.playstate = { paused, position, doSeek }
    if (!this.connected) return
    if (doSeek || changed) {
      this.#clientIgnoring += 1
      this.#sendState({ ignoringClient: true })
    }
  }

  /**
   * @param {{ duration: number, name: string, size: number } | null} file
   */
  setFile (file) {
    if (!file) {
      this.file = null
      return
    }
    this.file = {
      duration: Number(file.duration) || 0,
      name: String(file.name || 'unknown'),
      size: Number(file.size) || 0
    }
    if (!this.connected) return
    this.#send({
      Set: {
        file: {
          duration: this.file.duration,
          name: this.file.name,
          size: this.file.size
        }
      }
    })
  }

  snapshot () {
    return {
      connected: this.connected,
      host: this.host,
      port: this.port,
      room: this.room,
      username: this.username,
      motd: this.motd,
      lastError: this.lastError,
      users: { ...this.users },
      playstate: { ...this.playstate },
      file: this.file ? { ...this.file } : null
    }
  }

  #startPing () {
    this.#stopPing()
    this.#pingTimer = setInterval(() => {
      if (this.connected) this.#sendState()
    }, PING_MS)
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
    /** @type {Record<string, any>} */
    const ping = {
      clientRtt: this.#clientRtt,
      clientLatencyCalculation: Date.now() / 1000
    }
    if (this.#lastLatencyCalculation != null) {
      ping.latencyCalculation = this.#lastLatencyCalculation
    }

    /** @type {Record<string, any>} */
    const playstate = {
      paused: this.playstate.paused,
      position: this.playstate.position
    }
    if (this.playstate.doSeek) {
      playstate.doSeek = true
      this.playstate.doSeek = false
    }

    /** @type {Record<string, any>} */
    const state = { ping, playstate }

    if (opts.ignoringClient) {
      state.ignoringOnTheFly = { client: this.#clientIgnoring }
    } else if (this.#serverIgnoring) {
      state.ignoringOnTheFly = { server: this.#serverIgnoring }
      this.#serverIgnoring = 0
    }

    this.#send({ State: state })
  }

  /**
   * @param {object} msg
   */
  #handleMessage (msg) {
    if (msg.TLS) {
      const answer = msg.TLS.startTLS
      if (answer === true || answer === 'true' || (Array.isArray(answer) && answer.includes('true'))) {
        this.#upgradeTls()
      } else {
        // Server has no TLS — continue in cleartext (private servers)
        debug('server declined TLS, sending Hello in cleartext')
        this.#sendHello()
      }
      return
    }

    if (msg.Hello) {
      if (msg.Hello.username) this.username = msg.Hello.username
      if (msg.Hello.motd) this.motd = msg.Hello.motd
      if (msg.Hello.room?.name) this.room = msg.Hello.room.name
      this.#helloOk = true
      this.#startPing()
      this.#emit('hello', msg.Hello)
      this.#emit('connected', this.snapshot())
      this.#send({ List: null })
      this.#pending?.finish?.({ ok: true })
      return
    }

    if (msg.Error) {
      const err = msg.Error?.message || 'Syncplay error'
      // Official client retries without TLS when startTLS is mentioned before login
      if (/startTLS/i.test(err) && !this.#helloOk) {
        debug('TLS rejected by server message, falling back to cleartext Hello')
        this.#sendHello()
        return
      }
      this.lastError = err
      this.#emit('error', { message: this.lastError })
      if (!this.#helloOk) {
        const finish = this.#pending?.finish
        this.disconnect()
        finish?.({ ok: false, error: err })
      }
      return
    }

    if (msg.List) {
      this.#ingestList(msg.List)
      this.#emit('list', this.snapshot())
      return
    }

    if (msg.Set) {
      this.#ingestSet(msg.Set)
      this.#emit('set', this.snapshot())
      return
    }

    if (msg.State) {
      this.#handleState(msg.State)
    }
  }

  /**
   * @param {Record<string, any>} list
   */
  #ingestList (list) {
    /** @type {Record<string, any>} */
    const users = {}
    for (const [roomName, roomUsers] of Object.entries(list || {})) {
      for (const [name, info] of Object.entries(roomUsers || {})) {
        users[name] = { ...info, room: roomName }
      }
    }
    this.users = users
  }

  /**
   * @param {Record<string, any>} set
   */
  #ingestSet (set) {
    if (set.user) {
      for (const [name, info] of Object.entries(set.user)) {
        if (info?.event?.left) {
          delete this.users[name]
        } else {
          this.users[name] = { ...(this.users[name] || {}), ...info }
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
      this.#clientRtt = Math.max(0, (Date.now() / 1000) - ping.clientLatencyCalculation)
    }

    const iotf = state.ignoringOnTheFly
    if (iotf?.server) {
      this.#serverIgnoring = iotf.server
    }

    const ps = state.playstate
    if (!ps) {
      this.#sendState(iotf?.server ? { acknowledgingServer: true } : undefined)
      return
    }

    const setBy = ps.setBy
    const fromOther = setBy && setBy !== this.username && setBy !== 'Nobody'
    const doSeek = !!ps.doSeek
    const paused = !!ps.paused
    const position = Number(ps.position) || 0

    if (fromOther && (doSeek || paused !== this.playstate.paused || Math.abs(position - this.playstate.position) > 1.25)) {
      this.playstate.paused = paused
      this.playstate.position = position
      this.#emit('remotePlaystate', {
        paused,
        position,
        doSeek,
        setBy
      })
    }

    if (iotf?.server) {
      this.#sendState({ acknowledgingServer: true })
    }
  }
}
