/**
 * A local fake Usenet server for the built-in downloader's selftests: a `node:net` server on 127.0.0.1 speaking the few commands the
 * client sends (greeting, AUTHINFO USER/PASS, BODY, QUIT). No network leaves the machine.
 *
 * Shared by usenetFetch.selftest.mjs (the downloader) and ipc.selftest.mjs (progress and cancel through the window channel).
 */
import net from 'node:net'
import tls from 'node:tls'
import { crc32 } from './yenc.js'
import { TEST_KEY, TEST_CERT } from './nntpFake.testcert.mjs'

/** The fake server's self-signed certificate, for a client that is told to trust it (`ca`). */
export { TEST_CERT }

/**
 * yEnc-encode one part of a file the way posters do (128-character lines, critical bytes escaped).
 * @param {{ data: Buffer, name: string, size: number, part: number, total: number, begin: number, crc?: number }} p
 */
export function yencPart ({ data, name, size, part, total, begin, crc }) {
  const out = []
  let line = []
  const flush = () => { out.push(Buffer.from(line)); line = [] }
  for (const b of data) {
    const v = (b + 42) & 0xff
    if (v === 0x00 || v === 0x0a || v === 0x0d || v === 0x3d) line.push(0x3d, (v + 64) & 0xff)
    else line.push(v)
    if (line.length >= 128) flush()
  }
  if (line.length) flush()
  const head = `=ybegin part=${part} total=${total} line=128 size=${size} name=${name}\r\n=ypart begin=${begin} end=${begin + data.length - 1}\r\n`
  const tail = `=yend size=${data.length} part=${part} pcrc32=${(crc ?? crc32(data)).toString(16).padStart(8, '0')}`
  return Buffer.concat([Buffer.from(head, 'latin1'), Buffer.concat(out.flatMap((l) => [l, Buffer.from('\r\n')])), Buffer.from(tail, 'latin1')])
}

/** NNTP dot-stuffing: a line starting with "." is sent as "..". */
function stuff (body) {
  const lines = []
  let start = 0
  for (let i = 0; i <= body.length; i++) {
    if (i === body.length || (body[i] === 0x0a && body[i - 1] === 0x0d)) {
      const l = body.subarray(start, i === body.length ? i : i + 1)
      lines.push(l[0] === 0x2e ? Buffer.concat([Buffer.from('.'), l]) : l)
      start = i + 1
    }
  }
  return Buffer.concat(lines)
}

/**
 * A file split into posted parts, with its NZB.
 * @param {{ name?: string, size?: number, parts?: number, seed?: number, badCrcPart?: number, declaredSize?: number }} [o]
 */
export function makePost ({ name = 'Show - 01.mkv', size = 300_000, parts = 5, seed = 7, badCrcPart = 0, declaredSize } = {}) {
  const data = Buffer.alloc(size)
  let x = seed
  for (let i = 0; i < size; i++) { x = (x * 1103515245 + 12345) >>> 0; data[i] = x >>> 24 }
  // Bytes that become a "." at a line start and the escaped values, so dot-stuffing and escapes are exercised.
  data.fill(0x04, 0, 300)
  data.fill(0xd6, 1000, 1100)
  const per = Math.ceil(size / parts)
  /** @type {Map<string, Buffer>} */
  const articles = new Map()
  const ids = []
  for (let p = 0; p < parts; p++) {
    const begin = p * per + 1
    const chunk = data.subarray(p * per, Math.min(size, (p + 1) * per))
    const id = `part${p + 1}.${seed}@fake`
    ids.push(id)
    articles.set(`<${id}>`, yencPart({ data: chunk, name, size: declaredSize ?? size, part: p + 1, total: parts, begin, crc: p + 1 === badCrcPart ? 0xdeadbeef : undefined }))
  }
  const subject = `[1/1] - "${name}" yEnc (1/${parts}) ${size}`
  const nzb = `<?xml version="1.0" encoding="iso-8859-1" ?>
<nzb xmlns="http://www.newzbin.com/DTD/2003/nzb">
<file poster="x@y.z" date="1700000000" subject="${subject.replace(/"/g, '&quot;')}">
<groups><group>alt.binaries.test</group></groups>
<segments>${ids.map((id, i) => `<segment bytes="${articles.get(`<${id}>`).length}" number="${i + 1}">${id}</segment>`).join('')}</segments>
</file></nzb>`
  return { data, articles, nzb, ids }
}

/**
 * Start a fake server.
 * @param {{
 *   articles: Map<string, Buffer>,
 *   user?: string, pass?: string,
 *   missing?: string[],
 *   dropOnce?: string[], dropAlways?: string[],
 *   delayMs?: number,
 *   maxLogins?: number,
 *   slotHoldMs?: number,
 *   greetFullAt?: number, downAfter?: number, downMs?: number,
 *   fullSays?: string, endsAfter?: number,
 *   tls?: boolean
 * }} o `greetFullAt`: with so many connections open the next one is turned away in the greeting. `downAfter`: after so many articles every
 *   line is cut, and for `downMs` none is taken. `fullSays`: what a login past `maxLogins` is told. `endsAfter`: after so many articles
 *   every line is cut and the account is turned away from then on
 */
export async function startFakeServer (o) {
  const dropped = new Set()
  /** `commands`: the command word of every line a client sent, in order. */
  const stats = { connections: 0, bodies: 0, drops: 0, refusedLogins: 0, refusedHandshakes: 0, turnedAway: 0, commands: /** @type {string[]} */ ([]) }
  let loggedIn = 0
  const sockets = new Set()
  let isDown = false
  let isEnded = false
  /** @param {any} socket */
  const onConnection = (socket) => {
    stats.connections++
    if (isDown) { socket.on('error', () => {}); socket.destroy(); return }
    if (o.greetFullAt && sockets.size >= o.greetFullAt) { stats.turnedAway++; socket.on('error', () => {}); socket.end('400 too many connections for your account\r\n'); return }
    sockets.add(socket)
    let authed = !o.user
    let counted = false
    let buf = ''
    socket.on('error', () => {})
    socket.on('close', () => {
      sockets.delete(socket)
      // A real server frees an account's slot a moment after the line closes, not at once.
      if (counted) setTimeout(() => { loggedIn-- }, o.slotHoldMs || 0)
    })
    socket.write('200 fake news ready\r\n')
    socket.on('data', async (chunk) => {
      buf += chunk.toString('latin1')
      let nl
      while ((nl = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, nl)
        buf = buf.slice(nl + 2)
        const [cmd, arg] = line.split(' ')
        stats.commands.push(cmd)
        if (/^AUTHINFO$/i.test(cmd)) {
          const [, kind, value] = line.split(' ')
          if (/^USER$/i.test(kind)) { socket._user = value; socket.write('381 password please\r\n'); continue }
          if (o.maxLogins && loggedIn >= o.maxLogins) { stats.refusedLogins++; socket.write(`${o.fullSays || '502 too many connections'}\r\n`); continue }
          if (!isEnded && socket._user === o.user && value === o.pass) { authed = true; counted = true; loggedIn++; socket.write('281 ok\r\n') } else { stats.refusedLogins++; socket.write('481 authentication rejected\r\n') }
          continue
        }
        if (/^QUIT$/i.test(cmd)) { socket.end('205 bye\r\n'); return }
        if (/^BODY$/i.test(cmd)) {
          if (!authed) { socket.write('480 login first\r\n'); continue }
          stats.bodies++
          if (o.downAfter && stats.bodies === o.downAfter + 1) {
            isDown = true
            setTimeout(() => { isDown = false }, o.downMs)
            for (const s of sockets) s.destroy()
            return
          }
          if (o.endsAfter && stats.bodies > o.endsAfter) {
            isEnded = true
            for (const s of sockets) s.destroy()
            return
          }
          if (o.delayMs) await new Promise((resolve) => setTimeout(resolve, o.delayMs))
          if (socket.destroyed) return
          const body = o.articles.get(arg)
          if (!body || o.missing?.includes(arg)) { socket.write('430 no such article\r\n'); continue }
          const payload = Buffer.concat([Buffer.from(`222 0 ${arg}\r\n`), stuff(body), Buffer.from('\r\n.\r\n')])
          const drop = o.dropAlways?.includes(arg) || (o.dropOnce?.includes(arg) && !dropped.has(arg))
          if (drop) {
            dropped.add(arg)
            stats.drops++
            // Half the body, then the line goes dead.
            socket.write(payload.subarray(0, payload.length >> 1), () => socket.destroy())
            return
          }
          socket.write(payload)
          continue
        }
        socket.write('500 what\r\n')
      }
    })
  }
  // Encrypted like a real provider's port 563, with the self-signed test certificate.
  const server = o.tls ? tls.createServer({ key: TEST_KEY, cert: TEST_CERT }, onConnection) : net.createServer(onConnection)
  server.on('tlsClientError', () => { stats.refusedHandshakes++ })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port
  return {
    port,
    stats,
    close: () => new Promise((resolve) => { for (const s of sockets) s.destroy(); server.close(() => resolve()) })
  }
}

/** A port nothing listens on (a server is opened, its port read, and closed). */
export async function deadPort () {
  const s = net.createServer()
  await new Promise((resolve) => s.listen(0, '127.0.0.1', resolve))
  const port = /** @type {import('node:net').AddressInfo} */ (s.address()).port
  await new Promise((resolve) => s.close(resolve))
  return port
}
