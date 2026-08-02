/**
 * Minimal NNTP client — enough to fetch article bodies, and nothing else.
 *
 * Scope is deliberate. This exists to download an NZB whose articles are all present and
 * intact; it does not do PAR2 repair or unpacking, because those are large problems with
 * mature solutions (SABnzbd, NZBGet) that the app already hands off to. Anything this
 * cannot finish cleanly is reported as needing one of those, rather than half-solved.
 *
 * One connection per instance. Pooling lives a layer up in `usenetFetch.js`, so this file
 * stays a straight reading of the protocol.
 */
import net from 'node:net'
import tls from 'node:tls'
import Debug from 'debug'

const debug = Debug('ui:seasonal:nntp')

/** Long enough for a slow provider handshake, short enough to fail a dead host fast. */
const CONNECT_TIMEOUT_MS = 15_000
const COMMAND_TIMEOUT_MS = 60_000

/** Article bodies terminate with a lone dot on its own line. */
const TERMINATOR = Buffer.from('\r\n.\r\n')

export class NntpConnection {
  /**
   * @param {{ host: string, port?: number, tls?: boolean, user?: string, pass?: string }} opts
   */
  constructor (opts) {
    this.opts = opts
    this.socket = null
    /** Bytes received since the last command completed. */
    this.buffer = Buffer.alloc(0)
    /** @type {null | { resolve: Function, reject: Function, wantsBody: boolean, timer: any }} */
    this.pending = null
    this.connected = false
  }

  connect () {
    return new Promise((resolve, reject) => {
      const { host, tls: useTls = true } = this.opts
      const port = Number(this.opts.port) || (useTls ? 563 : 119)
      const onError = (e) => { this.destroy(); reject(e) }

      const socket = useTls
        ? tls.connect({ host, port, servername: host })
        : net.connect({ host, port })
      this.socket = socket
      socket.setTimeout(CONNECT_TIMEOUT_MS)
      socket.once('error', onError)
      socket.once('timeout', () => onError(new Error(`NNTP connect to ${host} timed out`)))

      // The greeting arrives unsolicited, so it is read as if it were a command reply.
      this.pending = { resolve, reject, wantsBody: false, timer: null }
      socket.on('data', (chunk) => this.#onData(chunk))
      socket.once('close', () => {
        this.connected = false
        if (this.pending) {
          const p = this.pending
          this.pending = null
          p.reject(new Error('NNTP connection closed'))
        }
      })
      socket.once(useTls ? 'secureConnect' : 'connect', () => {
        socket.setTimeout(0)
        socket.removeListener('error', onError)
        socket.on('error', (e) => debug('socket error', e?.message))
      })
    }).then(async (greeting) => {
      if (!/^20[01]/.test(String(greeting.line))) {
        throw new Error(`NNTP rejected connection: ${greeting.line}`)
      }
      if (this.opts.user) await this.#authenticate()
      this.connected = true
      return this
    })
  }

  async #authenticate () {
    const user = await this.command(`AUTHINFO USER ${this.opts.user}`)
    // 381 = "password required", 281 = already accepted on the username alone.
    if (/^381/.test(user.line)) {
      const pass = await this.command(`AUTHINFO PASS ${this.opts.pass || ''}`)
      if (!/^281/.test(pass.line)) throw new Error(`NNTP auth failed: ${pass.line}`)
    } else if (!/^281/.test(user.line)) {
      throw new Error(`NNTP auth failed: ${user.line}`)
    }
  }

  /**
   * @param {string} line
   * @param {boolean} [wantsBody] multi-line reply terminated by `\r\n.\r\n`
   * @returns {Promise<{ line: string, body: Buffer | null }>}
   */
  command (line, wantsBody = false) {
    if (!this.socket || this.socket.destroyed) return Promise.reject(new Error('NNTP not connected'))
    if (this.pending) return Promise.reject(new Error('NNTP command already in flight'))
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null
        this.destroy()
        reject(new Error(`NNTP command timed out: ${line.split(' ')[0]}`))
      }, COMMAND_TIMEOUT_MS)
      timer.unref?.()
      this.pending = { resolve, reject, wantsBody, timer }
      // Credentials must never reach the log.
      debug(`> ${/^AUTHINFO PASS/i.test(line) ? 'AUTHINFO PASS ***' : line}`)
      this.socket.write(line + '\r\n')
    })
  }

  /**
   * Fetch one article body by message id.
   * @param {string} messageId with or without angle brackets
   * @returns {Promise<Buffer>}
   */
  async body (messageId) {
    const id = messageId.startsWith('<') ? messageId : `<${messageId}>`
    const res = await this.command(`BODY ${id}`, true)
    // 430 = no such article. That is the normal "this segment is missing" answer, and the
    // caller needs to tell it apart from a transport failure to decide whether to retry
    // on another provider or give up on the download.
    if (/^430/.test(res.line)) {
      const err = new Error(`article missing: ${id}`)
      err.code = 'ARTICLE_MISSING'
      throw err
    }
    if (!/^22[02]/.test(res.line)) throw new Error(`NNTP BODY failed: ${res.line}`)
    return res.body || Buffer.alloc(0)
  }

  /** @param {Buffer} chunk */
  #onData (chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk
    const p = this.pending
    if (!p) return

    const nl = this.buffer.indexOf('\r\n')
    if (nl < 0) return
    const line = this.buffer.subarray(0, nl).toString('latin1')

    if (!p.wantsBody) {
      this.buffer = this.buffer.subarray(nl + 2)
      this.#settle({ line, body: null })
      return
    }

    // A failure status on a multi-line command has no body to wait for.
    if (!/^2\d\d/.test(line)) {
      this.buffer = this.buffer.subarray(nl + 2)
      this.#settle({ line, body: null })
      return
    }

    const end = this.buffer.indexOf(TERMINATOR, nl)
    if (end < 0) return
    const body = this.buffer.subarray(nl + 2, end)
    this.buffer = this.buffer.subarray(end + TERMINATOR.length)
    this.#settle({ line, body: unstuffDots(body) })
  }

  /** @param {{ line: string, body: Buffer | null }} value */
  #settle (value) {
    const p = this.pending
    this.pending = null
    if (!p) return
    clearTimeout(p.timer)
    p.resolve(value)
  }

  async quit () {
    try { if (this.connected) await this.command('QUIT') } catch { /* closing anyway */ }
    this.destroy()
  }

  destroy () {
    this.connected = false
    try { this.socket?.destroy() } catch { /* already gone */ }
    this.socket = null
  }
}

/**
 * Undo NNTP dot-stuffing: a line that legitimately starts with "." is sent as "..".
 * Missing this corrupts exactly the articles whose payload happens to align that way,
 * which is the kind of bug that shows up as one bad file in fifty.
 * @param {Buffer} body
 * @returns {Buffer}
 */
export function unstuffDots (body) {
  // Fast path: nothing to undo.
  if (body.indexOf('\r\n..') < 0 && !(body[0] === 0x2e && body[1] === 0x2e)) return body
  const out = Buffer.allocUnsafe(body.length)
  let w = 0
  let atLineStart = true
  for (let i = 0; i < body.length; i++) {
    const b = body[i]
    if (atLineStart && b === 0x2e && body[i + 1] === 0x2e) {
      i++ // skip the stuffing dot, keep the real one
      out[w++] = 0x2e
      atLineStart = false
      continue
    }
    out[w++] = b
    atLineStart = b === 0x0a
  }
  return out.subarray(0, w)
}
