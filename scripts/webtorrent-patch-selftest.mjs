// The fixes Shiro carries for WebTorrent (patches/webtorrent@3.0.21.patch): the lock file names this exact patch, every change
// in it fits the installed WebTorrent, and the peer fix does what it is there for.
//
// node scripts/webtorrent-patch-selftest.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'

const root = new URL('../', import.meta.url)
const read = file => readFileSync(new URL(file, root), 'utf8').split('\r\n').join('\n')
const patch = read('patches/webtorrent@3.0.21.patch')

// pnpm applies a patch only when the lock file names it by the hash of its text (line ends as in the repository).
const hash = createHash('sha256').update(patch).digest('hex')
const lock = read('pnpm-lock.yaml')
const listed = lock.match(/\n {2}webtorrent@3\.0\.21:\n {4}hash: ([0-9a-f]+)\n/)?.[1]
// As the client package depends on it ("version: 3.0.21(patch_hash=...)") and as a package of its own.
const named = [...lock.matchAll(/[ @]3\.0\.21\(patch_hash=([0-9a-f]+)\)/g)].map(match => match[1])
assert.ok(listed && named.length >= 2, 'pnpm-lock.yaml lists the WebTorrent patch')
assert.deepEqual([...new Set([listed, ...named])], [hash], 'pnpm-lock.yaml names the patch as it is now')

/** Every change of the patch: its file, the lines it expects there and the lines it leaves. */
function changes (text) {
  const list = []
  let file = null
  let change = null
  for (const line of text.replace(/\n$/, '').split('\n')) {
    if (line.startsWith('+++ b/')) file = line.slice('+++ b/'.length)
    if (line.startsWith('diff --git') || line.startsWith('index ') || line.startsWith('--- ') || line.startsWith('+++ ')) {
      change = null
    } else if (line.startsWith('@@')) {
      change = { file, before: [], after: [] }
      list.push(change)
    } else if (change) {
      if (!line.startsWith('+')) change.before.push(line.slice(1))
      if (!line.startsWith('-')) change.after.push(line.slice(1))
    }
  }
  return list.map(({ file, before, after }) => ({ file, before: before.join('\n'), after: after.join('\n') }))
}

// The installed copy holds each change already, or holds exactly the lines the change expects (it was installed before the
// patch changed; `pnpm install` applies it).
const all = changes(patch)
assert.ok(all.length >= 3, 'the patch was read')
let pending = 0
for (const change of all) {
  const installed = read(`client/node_modules/webtorrent/${change.file}`)
  if (installed.includes(change.after)) continue
  pending++
  assert.equal(installed.split(change.before).length - 1, 1, `the change to ${change.file} fits the installed WebTorrent`)
}

// A WebRTC peer that is dropped before its connection answers (a time-out, a torrent removed) must not throw when the
// connection then reports: that was "Torrent Error: Cannot read properties of null (reading 'removeListener')" on a public
// download (walk in the app, 2026-11-10).
const guard = all.find(change => change.file === 'lib/peer.js' && change.after.includes('if (!peer.conn) return'))
assert.ok(guard, 'the patch guards the cleanup of a WebRTC peer that was dropped first')
// From here on WebTorrent is loaded as the whole patch leaves it.
register(new URL('./webtorrent-patch-node-hook.mjs', import.meta.url), { data: all })
const { default: Peer } = await import('../client/node_modules/webtorrent/lib/peer.js')
for (const report of ['error', 'connect']) {
  const connection = Object.assign(new EventEmitter(), { id: `peer-${report}`, connected: false, destroy () {} })
  const peer = Peer.createWebRTCPeer(connection, { wires: [], removePeer () {} }, {})
  peer.destroy()
  assert.doesNotThrow(() => connection.emit(report, new Error('Connection failed.')), `a dropped peer's connection reporting "${report}" ends quietly`)
}

// A peer that only accepts TCP is reached soon with µTP on. Unpatched, WebTorrent tried µTP four times first (43 s, measured),
// and an address that was announced again between two tries started over with µTP: a new download sat with no connection
// for minutes (walk in the app, 2026-11-10; its tracker hands the address out every 15 s).
const { default: WebTorrent } = await import('../client/node_modules/webtorrent/index.js')
let reached = 'not run: µTP is not available here'
if (WebTorrent.UTP_SUPPORT) {
  const quiet = { dht: false, lsd: false, tracker: false, natUpnp: false, natPmp: false }
  const seeder = new WebTorrent({ ...quiet, utp: false })
  const leecher = new WebTorrent({ ...quiet, utp: true })
  const dir = await mkdtemp(path.join(tmpdir(), 'shiru-patch-test-'))
  try {
    const content = Object.assign(Buffer.alloc(300_000, 7), { name: 'probe.bin' })
    const seed = await new Promise(resolve => seeder.seed(content, { path: path.join(dir, 'seed'), announce: [] }, resolve))
    const torrent = await new Promise(resolve => leecher.add(seed.torrentFile, { path: dir, announce: [] }, resolve))
    const address = `127.0.0.1:${seeder.torrentPort}`
    const started = Date.now()
    const wire = new Promise(resolve => torrent.once('wire', resolve))
    torrent.addPeer(address)
    // As a tracker that is asked every 2 s would hand the address out again.
    const again = setInterval(() => torrent.addPeer(address), 2_000)
    // No time the check depends on: it ends a run in which the peer is never connected (as 12 s it was one a busy machine may not keep).
    let limitTimer
    const limit = new Promise(resolve => { limitTimer = setTimeout(resolve, 600_000, null) })
    const connected = await Promise.race([wire, limit])
    clearTimeout(limitTimer)
    clearInterval(again)
    const took = Date.now() - started
    assert.ok(connected, 'with µTP on, a peer that only accepts TCP is connected')
    assert.equal(connected.type, 'tcpOutgoing', 'over TCP')
    assert.ok(took >= 3_000, `after one µTP try (${took} ms)`)
    reached = `a TCP-only peer was connected after ${(took / 1000).toFixed(1)} s with µTP on`
  } finally {
    await new Promise(resolve => leecher.destroy(resolve))
    await new Promise(resolve => seeder.destroy(resolve))
    // Only the exact directory returned by mkdtemp.
    assert.equal(path.dirname(dir), path.resolve(tmpdir()))
    await rm(dir, { recursive: true, force: true })
  }
}

// A private torrent is kept out of local peer discovery, as WebTorrent itself keeps it out of the DHT and peer exchange.
// (Shiro's worker gives it its own trackers only: scripts/download-engine-selftest.mjs, private-release-own-trackers-only.)
assert.ok(all.some(change => change.file === 'lib/torrent.js' && change.after.includes('lsd: !this.private && this.client.lsd')), 'the patch keeps a private torrent out of local peer discovery')
{
  const quiet = { dht: false, tracker: false, utp: false, natUpnp: false, natPmp: false }
  const maker = new WebTorrent({ ...quiet, lsd: false })
  // Local peer discovery is on in this client; with the patch nothing of it starts for a private torrent.
  const client = new WebTorrent({ ...quiet, lsd: true })
  const dir = await mkdtemp(path.join(tmpdir(), 'shiru-patch-test-'))
  try {
    const content = Object.assign(Buffer.alloc(100_000, 9), { name: 'private.bin' })
    const made = await new Promise(resolve => maker.seed(content, { path: path.join(dir, 'seed'), announce: [], private: true }, resolve))
    const torrent = await new Promise(resolve => client.add(made.torrentFile, { path: dir, announce: [] }, resolve))
    assert.equal(torrent.private, true)
    assert.ok(torrent.discovery && torrent.discovery.lsd === null && !torrent.discovery.dht, 'a private torrent has no local peer discovery and no DHT')
  } finally {
    await new Promise(resolve => client.destroy(resolve))
    await new Promise(resolve => maker.destroy(resolve))
    assert.equal(path.dirname(dir), path.resolve(tmpdir()))
    await rm(dir, { recursive: true, force: true })
  }
}

console.log(`webtorrent-patch selftest: ${reached}`)
console.log(`webtorrent-patch selftest: ok${pending ? ` (${pending} change(s) of the patch are not in the installed copy yet: run pnpm install)` : ''}`)
