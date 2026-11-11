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
 *
 * Every failure carries a `code` the downloader turns into words: `AUTH_FAILED` (the server refused the login: 481/482/502 to
 * AUTHINFO, or 480 to a command), `ARTICLE_MISSING` (430), and the connection kinds (`ECONNREFUSED` and the other socket codes,
 * `ETIMEDOUT`, `CONNECTION_CLOSED`, `SERVER_REFUSED` for a greeting or reply the server would not serve).
 */
import net from 'node:net'
import tls from 'node:tls'
import Debug from 'debug'

const debug = Debug('ui:seasonal:nntp')

/** Long enough for a slow provider handshake, short enough to fail a dead host fast. */
const CONNECT_TIMEOUT_MS = 15_000
/** A command fails when the server sends nothing for this long (reset by every chunk, so a slow long body is not cut off). */
const IDLE_TIMEOUT_MS = 60_000

/** Article bodies terminate with a lone dot on its own line. */
const TERMINATOR = Buffer.from('\r\n.\r\n')

/**
 * @param {string} message
 * @param {string} code
 */
function nntpError (message, code) {
  const err = new Error(message)
  // @ts-ignore
  err.code = code
  return err
}

/**
 * Whether a string is an article's message id: printable, with no space, line break, control character or stray angle bracket,
 * at most 250 characters, with or without its own pair of angle brackets.
 * @param {unknown} value
 */
export function isMessageId (value) {
  if (typeof value !== 'string') return false
  const inner = value.startsWith('<') && value.endsWith('>') ? value.slice(1, -1) : value
  // eslint-disable-next-line no-control-regex
  return inner.length > 0 && inner.length <= 250 && !/[\u0000-\u0020\u007f<>]/.test(inner)
}

export class NntpConnection {
  /**
   * @param {{ host: string, port?: number, tls?: boolean, user?: string, pass?: string, connectTimeoutMs?: number, idleTimeoutMs?: number, ca?: string | Buffer }} opts
   */
  constructor (opts) {
    this.opts = opts
    this.socket = null
    /** Bytes received since the last command completed. */
    this.buffer = Buffer.alloc(0)
    /** @type {null | { resolve: Function, reject: Function, wantsBody: boolean, timer: any, line?: string, body?: { parts: Buffer[], len: number, tail: Buffer } }} */
    this.pending = null
    this.connected = false
    this.idleTimeoutMs = Number(opts.idleTimeoutMs) || IDLE_TIMEOUT_MS
  }

  connect () {
    return new Promise((resolve, reject) => {
      const { host, tls: useTls = true } = this.opts
      const port = Number(this.opts.port) || (useTls ? 563 : 119)
      const onError = (e) => { this.destroy(); reject(e) }

      // The certificate is always checked. `ca` adds a certificate authority to trust besides the system's (the selftest's own
      // server); nothing turns the check off. A server named by its address is matched by that address, not by a server name.
      const socket = useTls
        ? tls.connect({ host, port, ...(net.isIP(host) ? {} : { servername: host }), ...(this.opts.ca ? { ca: this.opts.ca } : {}) })
        : net.connect({ host, port })
      this.socket = socket
      socket.setTimeout(Number(this.opts.connectTimeoutMs) || CONNECT_TIMEOUT_MS)
      socket.once('error', onError)
      socket.once('timeout', () => onError(nntpError('NNTP connect timed out', 'ETIMEDOUT')))

      // The greeting arrives unsolicited, so it is read as if it were a command reply.
      this.pending = { resolve, reject, wantsBody: false, timer: null }
      socket.on('data', (chunk) => this.#onData(chunk))
      socket.once('close', () => {
        this.connected = false
        if (this.pending) {
          const p = this.pending
          this.pending = null
          clearTimeout(p.timer)
          p.reject(nntpError('NNTP connection closed', 'CONNECTION_CLOSED'))
        }
      })
      socket.once(useTls ? 'secureConnect' : 'connect', () => {
        socket.setTimeout(0)
        socket.removeListener('error', onError)
        socket.on('error', (e) => debug('socket error', e?.message))
      })
    }).then(async (greeting) => {
      if (!/^20[01]/.test(String(greeting.line))) {
        this.destroy()
        throw nntpError(`NNTP rejected connection: ${greeting.line}`, 'SERVER_REFUSED')
      }
      if (this.opts.user) {
        try {
          await this.#authenticate()
        } catch (e) {
          this.destroy()
          throw e
        }
      }
      this.connected = true
      return this
    })
  }

  async #authenticate () {
    const user = await this.command(`AUTHINFO USER ${this.opts.user}`)
    // 381 = "password required", 281 = already accepted on the username alone.
    if (/^381/.test(user.line)) {
      const pass = await this.command(`AUTHINFO PASS ${this.opts.pass || ''}`)
      if (!/^281/.test(pass.line)) throw authError(pass.line)
    } else if (!/^281/.test(user.line)) {
      throw authError(user.line)
    }
  }

  /**
   * @param {string} line
   * @param {boolean} [wantsBody] multi-line reply terminated by `\r\n.\r\n`
   * @returns {Promise<{ line: string, body: Buffer | null }>}
   */
  command (line, wantsBody = false) {
    if (!this.socket || this.socket.destroyed) return Promise.reject(nntpError('NNTP not connected', 'CONNECTION_CLOSED'))
    if (this.pending) return Promise.reject(new Error('NNTP command already in flight'))
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null
        this.destroy()
        reject(nntpError(`NNTP command timed out: ${line.split(' ')[0]}`, 'ETIMEDOUT'))
      }, this.idleTimeoutMs)
      timer.unref?.()
      this.pending = { resolve, reject, wantsBody, timer }
      // Credentials must never reach the log.
      debug(`> ${/^AUTHINFO (PASS|USER)/i.test(line) ? line.split(' ').slice(0, 2).join(' ') + ' ***' : line}`)
      this.socket.write(line + '\r\n')
    })
  }

  /**
   * Fetch one article body by message id.
   * @param {string} messageId with or without angle brackets
   * @returns {Promise<Buffer>}
   */
  async body (messageId) {
    // The id comes from the NZB, which anyone can write. One with a line break, a space or a control character would be sent as
    // a second command under the viewer's login (security audit 2026-11-11, row 27): it names no article.
    if (!isMessageId(messageId)) throw nntpError('article missing: not a message id', 'ARTICLE_MISSING')
    const id = messageId.startsWith('<') ? messageId : `<${messageId}>`
    const res = await this.command(`BODY ${id}`, true)
    // 430 = no such article. That is the normal "this segment is missing" answer, and the
    // caller needs to tell it apart from a transport failure to decide whether to retry
    // on another provider or give up on the download.
    if (/^430/.test(res.line)) throw nntpError(`article missing: ${id}`, 'ARTICLE_MISSING')
    // 480 = this connection is not logged in (no account given, or the login lapsed).
    if (/^480/.test(res.line)) throw nntpError(`NNTP BODY needs login: ${res.line}`, 'AUTH_FAILED')
    if (!/^22[02]/.test(res.line)) throw nntpError(`NNTP BODY failed: ${res.line}`, 'SERVER_REFUSED')
    return res.body || Buffer.alloc(0)
  }

  /** @param {Buffer} chunk */
  #onData (chunk) {
    const p = this.pending
    p?.timer?.refresh?.()
    if (p?.body) {
      this.#onBodyData(chunk)
      return
    }
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk
    if (!p) return

    const nl = this.buffer.indexOf('\r\n')
    if (nl < 0) return
    const line = this.buffer.subarray(0, nl).toString('latin1')

    // A single-line reply, or a failure status on a multi-line command (it has no body to wait for).
    if (!p.wantsBody || !/^2\d\d/.test(line)) {
      this.buffer = this.buffer.subarray(nl + 2)
      this.#settle({ line, body: null })
      return
    }

    // The body is collected as a list of chunks and joined once (re-joining on every chunk copies an article many times over).
    // The stream kept starts at the status line's CRLF, so an empty body is the terminator alone.
    p.line = line
    p.body = { parts: [], len: 0, tail: Buffer.alloc(0) }
    const rest = this.buffer.subarray(nl)
    this.buffer = Buffer.alloc(0)
    this.#onBodyData(rest)
  }

  /** @param {Buffer} chunk */
  #onBodyData (chunk) {
    const p = this.pending
    const b = p.body
    // The terminator can straddle two chunks: search the previous chunk's last bytes together with this one.
    const window = b.tail.length ? Buffer.concat([b.tail, chunk]) : chunk
    const at = window.indexOf(TERMINATOR)
    b.parts.push(chunk)
    const before = b.len
    b.len += chunk.length
    if (at < 0) {
      b.tail = Buffer.from(window.subarray(Math.max(0, window.length - (TERMINATOR.length - 1))))
      return
    }
    const end = before - b.tail.length + at
    const all = Buffer.concat(b.parts, b.len)
    const body = end > 2 ? all.subarray(2, end) : Buffer.alloc(0)
    const after = all.subarray(end + TERMINATOR.length)
    this.buffer = after.length ? Buffer.from(after) : Buffer.alloc(0)
    this.#settle({ line: p.line, body: unstuffDots(body) })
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
 * A refused login. 481/482/502 to AUTHINFO are the server saying no to these credentials; any other reply (a busy or broken
 * server) is a server refusal, not a wrong password.
 * @param {string} line
 */
function authError (line) {
  return /^(481|482|502)/.test(String(line))
    ? nntpError(`NNTP auth failed: ${line}`, 'AUTH_FAILED')
    : nntpError(`NNTP auth not accepted: ${line}`, 'SERVER_REFUSED')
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
