// The fixes Shiru carries for WebTorrent (patches/webtorrent@3.0.21.patch): the lock file names this exact patch, every change
// in it fits the installed WebTorrent, and the peer fix does what it is there for.
//
// node scripts/webtorrent-patch-selftest.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'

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
register(new URL('./webtorrent-patch-node-hook.mjs', import.meta.url), { data: guard })
const { default: Peer } = await import('../client/node_modules/webtorrent/lib/peer.js')
for (const report of ['error', 'connect']) {
  const connection = Object.assign(new EventEmitter(), { id: `peer-${report}`, connected: false, destroy () {} })
  const peer = Peer.createWebRTCPeer(connection, { wires: [], removePeer () {} }, {})
  peer.destroy()
  assert.doesNotThrow(() => connection.emit(report, new Error('Connection failed.')), `a dropped peer's connection reporting "${report}" ends quietly`)
}

console.log(`webtorrent-patch selftest: ok${pending ? ` (${pending} change(s) of the patch are not in the installed copy yet: run pnpm install)` : ''}`)
