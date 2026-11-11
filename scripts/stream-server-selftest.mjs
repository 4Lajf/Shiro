// The engine's video server is for this computer only (security audit 2026-11-11, second pass, row 37). A real WebTorrent client
// with the app's server on it (client/lib/streamServer.js), asked the way the app's player, an outside player, a web page and
// another computer would ask. No tracker, DHT or outside connection.
// Run: node --experimental-default-type=module scripts/stream-server-selftest.mjs
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import WebTorrent from '../client/node_modules/webtorrent/index.js'
import { openStreamServer, streamAddress, streamOriginAllowed, STREAM_HOST } from '../client/lib/streamServer.js'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }

const dir = await mkdtemp(path.join(os.tmpdir(), 'shiru-stream-test-'))
const client = new WebTorrent({ dht: false, tracker: false, lsd: false, utp: false, natUpnp: false, natPmp: false })
client.on('error', (error) => { console.error(error); process.exitCode = 1 })
const server = openStreamServer(client, undefined, 'node')
if (!server.address()) await once(server.server, 'listening')
const { port } = server.address()

// One small "episode" for the player to ask for.
const BYTES = Buffer.from('not a real video, 0123456789 '.repeat(2000))
const file = Object.assign(BYTES, { name: 'Show - 01.mkv' })
const torrent = await new Promise((resolve) => client.seed(file, { path: dir, announce: [], name: 'Show - 01.mkv' }, resolve))
const address = streamAddress(server, torrent.files[0].streamURL)

/**
 * One request to the server, as a given asker: `host` is what the asker thinks the server is called (the Host header).
 * @returns {Promise<{ status: number, headers: object, body: Buffer } | { refused: string }>}
 */
function ask (pathname, { host = `${STREAM_HOST}:${port}`, origin, method = 'GET', connectTo = STREAM_HOST, range } = {}) {
  return new Promise((resolve) => {
    const headers = { Host: host, ...(origin !== undefined ? { Origin: origin } : {}), ...(range ? { Range: range } : {}) }
    const req = http.request({ host: connectTo, port, path: pathname, method, headers, agent: false, timeout: 5000 }, (res) => {
      const parts = []
      res.on('data', (part) => parts.push(part))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }))
      res.on('error', (error) => resolve({ refused: error.code || error.message }))
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', (error) => resolve({ refused: error.code || error.message }))
    req.end()
  })
}
const ALLOW = 'access-control-allow-origin'
const filePath = new URL(address).pathname
const indexPath = filePath.split('/').slice(0, 2).join('/')

try {
  await ok('it listens on this computer only, and the address a player gets names that host', () => {
    assert.equal(server.address().address, '127.0.0.1')
    assert.equal(STREAM_HOST, '127.0.0.1')
    assert.equal(new URL(address).host, `127.0.0.1:${port}`)
    assert.ok(address.endsWith('/Show%20-%2001.mkv'), address)
  })

  await ok('another computer on the network gets no connection', async () => {
    const outside = Object.values(os.networkInterfaces()).flat().filter((entry) => entry && entry.family === 'IPv4' && !entry.internal).map((entry) => entry.address)
    if (!outside.length) {
      console.log('     (this computer has no network address besides its own; nothing to try)')
      return
    }
    for (const ip of outside) {
      const result = await new Promise((resolve) => {
        const socket = net.connect({ host: ip, port, timeout: 3000 })
        socket.once('connect', () => { socket.destroy(); resolve('connected') })
        socket.once('timeout', () => { socket.destroy(); resolve('no answer') })
        socket.once('error', (error) => resolve(error.code || 'error'))
      })
      assert.notEqual(result, 'connected', `the server answers on ${ip}`)
    }
  })

  await ok('the app\'s player gets its video: the whole file, a part of it, and the permission its page needs', async () => {
    for (const origin of ['null', 'file://', 'http://localhost:5000', 'https://localhost', 'http://localhost', 'capacitor://localhost']) {
      const whole = await ask(filePath, { origin })
      assert.equal(whole.status, 200, `${origin}: ${JSON.stringify(whole.refused || whole.status)}`)
      assert.equal(whole.headers[ALLOW], origin, `the page at ${origin} may read it`)
      assert.ok(whole.body.equals(BYTES), 'the bytes are the file')
    }
    const part = await ask(filePath, { origin: 'null', range: 'bytes=100-199' })
    assert.equal(part.status, 206)
    assert.ok(part.body.equals(BYTES.subarray(100, 200)), 'seeking works')
    const preflight = await ask(filePath, { origin: 'null', method: 'OPTIONS' })
    assert.equal(preflight.status, 204, 'the page\'s own question before a ranged read is answered')
  })

  await ok('an outside player (no page behind the request) plays as before', async () => {
    const whole = await ask(filePath)
    assert.equal(whole.status, 200)
    assert.ok(whole.body.equals(BYTES))
    assert.equal(whole.headers[ALLOW], undefined, 'and no permission is handed out with it')
  })

  await ok('a web page gets no permission to read the list of what is loaded, or a file', async () => {
    for (const origin of ['https://evil.example', 'http://evil.example:5000', 'https://localhost.evil.example', 'http://localhost@evil.example', 'https://127.0.0.1.evil.example', 'chrome-extension://abcdefghijklmnop', '']) {
      for (const pathname of [indexPath, filePath]) {
        const answer = await ask(pathname, { origin })
        assert.equal(answer.headers?.[ALLOW], undefined, `${origin || '(empty)'} ${pathname}`)
      }
      const preflight = await ask(filePath, { origin, method: 'OPTIONS' })
      assert.equal(preflight.status, 405, `${origin || '(empty)'}: the question before a read is refused`)
      assert.equal(preflight.headers[ALLOW], undefined)
    }
    assert.equal(streamOriginAllowed('https://evil.example'), false)
    assert.equal(streamOriginAllowed(undefined), false)
    assert.equal(streamOriginAllowed('*'), false)
  })

  await ok('a web page that points its own name at this computer gets no answer at all', async () => {
    for (const host of [`evil.example:${port}`, 'evil.example', `localhost:${port}`, `127.0.0.1:${port + 1}`, `127.0.0.1.evil.example:${port}`]) {
      const answer = await ask(indexPath, { host })
      assert.ok(answer.refused, `${host}: ${JSON.stringify(answer.status)}`)
    }
    const own = await ask(indexPath)
    assert.equal(own.status, 200, 'asked by its own address it still answers')
  })
} finally {
  await new Promise((resolve) => client.destroy(resolve))
  await rm(dir, { recursive: true, force: true })
}

console.log(`stream-server selftest: ${passed} passed`)
