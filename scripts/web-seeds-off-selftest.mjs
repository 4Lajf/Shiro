// The engine asks no address a release names for its pieces (security audit 2026-11-12, row 13). A release can list "web
// seeds": addresses to fetch pieces from over HTTP. The engine then requests them, whatever they are, the viewer's own network
// included. Web seeds are off: pieces come from peers only.
//
// The app's real engine (client/core/webtorrent.js) and a release whose web seed is a server in this test: with web seeds
// on, the engine asks that server within a moment of the release being added (shown first with the plain library); the
// app's engine never does.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/web-seeds-off-selftest.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import bencode from 'bencode'
import WebTorrent from '../client/node_modules/webtorrent/index.js'

register(new URL('./torrent-worker-node-hook.mjs', import.meta.url))
const { default: TorrentClient } = await import('../client/core/webtorrent.js')

let finished = false
process.on('exit', () => { if (!finished) { console.error('web-seeds-off selftest: stopped before its end'); process.exitCode = 1 } })
const timeout = setTimeout(() => { console.error('web-seeds-off selftest exceeded 2 minutes'); process.exit(1) }, 120_000)

const root = mkdtempSync(path.join(tmpdir(), 'shiru-web-seeds-'))
const asked = []
const server = http.createServer((req, res) => { asked.push(req.url); res.statusCode = 404; res.end() })
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const seedAddress = (who) => `http://127.0.0.1:${server.address().port}/${who}/`
const content = Buffer.alloc(40_000, 0x41)
const pieces = Buffer.concat([0, 1, 2].map((i) => createHash('sha1').update(content.subarray(i * 16384, (i + 1) * 16384)).digest()))
/** A release of one file whose only source is the web seed. */
const release = (name, who) => Buffer.from(bencode.encode({ info: { name: Buffer.from(name), 'piece length': 16384, pieces, length: content.length }, 'url-list': [Buffer.from(seedAddress(who))] }))
const localOnly = { dht: false, tracker: false, lsd: false, utp: false, natUpnp: false, natPmp: false }
const moment = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const plain = new WebTorrent(localOnly)
const ipc = new EventEmitter()
ipc.send = () => {}
const worker = new TorrentClient(ipc, async () => Infinity, 'node', {
  dht: false, torrentUTP: false, torrentPeX: false, maxConns: 20, downloadLimit: -1, uploadLimit: -1, torrentPort: 0, dhtPort: 0,
  torrentPersist: true, torrentStreamedDownload: false, torrentPathNew: path.join(root, 'app'), trackers: [], seedingLimit: 1, playerPath: ''
}, null)
worker.lsd = false
ipc.emit('torrent:port', { ports: [{ postMessage: () => {} }] })
worker.on('error', () => {})
try {
  // The hazard: the plain library, as it comes, asks the address the release names.
  const there = plain.add(release('Plain - 01.mkv', 'plain'), { path: path.join(root, 'plain'), announce: [] })
  await once(there, 'ready')
  for (let waited = 0; waited < 10_000 && !asked.length; waited += 50) await moment(50)
  assert.ok(asked.length > 0, 'with web seeds on, the release\'s address is asked')
  assert.ok(asked.every((url) => url.startsWith('/plain/')))
  await new Promise((resolve) => plain.destroy(resolve))

  // The app's engine: the same release, wanted whole. Nothing is asked of the address it names.
  asked.length = 0
  assert.equal(worker.enableWebSeeds, false)
  const here = worker.add(release('App - 01.mkv', 'app'), { path: path.join(root, 'app'), announce: [] })
  await once(here, 'ready')
  here.select(0, here.pieces.length - 1)
  await moment(3_000)
  assert.deepEqual(asked.filter((url) => url.startsWith('/app/')), [], 'the app\'s engine asks no web seed')
  console.log('  ok a release\'s web seed is asked by the plain library and never by the app\'s engine')
  console.log('web-seeds-off selftest: 1 passed')
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  clearTimeout(timeout)
  finished = true
  const gone = once(ipc, 'destroyed')
  worker.destroy()
  await Promise.race([gone, moment(10_000)])
  await new Promise((resolve) => server.close(resolve))
  if (path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('shiru-web-seeds-')) rmSync(root, { recursive: true, force: true })
}
process.exit(process.exitCode || 0)
