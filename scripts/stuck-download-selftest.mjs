// A download that moves nothing is given up after five minutes and its episode is asked about again at once, so the next release
// starts without waiting for a timer. The five minutes count while the app is running: a download restored at start is not given up
// the moment it reappears. The third stuck release in a row ends the tries (the episode then waits for the viewer).
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/stuck-download-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/torrent.js': stub('const s = globalThis.__stores; export const stagingTorrents = s.staging, seedingTorrents = s.seeding, completedTorrents = s.completed, loadedTorrent = s.loaded, loadingSession = s.loading'),
  '/common/modules/seasonal/grab/enqueue.js': stub('export async function isAlreadyLocal () { return false }')
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

const store = (initial) => {
  let value = initial
  const subs = new Set()
  return { get value () { return value }, set value (next) { value = next; for (const fn of subs) fn(value) }, subscribe (fn) { subs.add(fn); fn(value); return () => subs.delete(fn) } }
}
const stores = { staging: store([]), seeding: store([]), completed: store([]), loaded: store({}), loading: store(false) }
globalThis.__stores = stores

const realNow = Date.now
let skew = 0
Date.now = () => realNow() + skew
const MIN = 60_000

const HASH = 'a'.repeat(40)
const rows = new Map()
const upserts = []
globalThis.window = globalThis
globalThis.seasonal = {
  getQueue: async () => [...rows.values()].map((r) => ({ ...r })),
  upsertGrab: async (ev) => { upserts.push({ ...ev }); rows.set(`${ev.anilistId}:${ev.episode}`, { ...ev }) },
  dismissGrab: async ({ anilistId, episode }) => { rows.delete(`${anilistId}:${episode}`) }
}

const { startStatusBridge, requestStatusBridgeSync } = await import('../common/modules/seasonal/grab/statusBridge.js')
const settle = () => new Promise((resolve) => setTimeout(resolve, 700))
const gaveUp = []

// A download queued ten minutes ago in an earlier run of the app, restored with no bytes and no peers yet.
rows.set('1:2', { anilistId: 1, episode: 2, status: 'queued', hash: HASH, updatedAt: Date.now() - 10 * MIN })
stores.staging.value = [{ infoHash: HASH, progress: 0, numSeeders: 0 }]
await startStatusBridge({ onGaveUp: (t) => gaveUp.push(t) })
await settle()
assert.deepEqual(upserts, [], 'a restored download gets its five minutes again')

// Four minutes on: still waiting. Six minutes on: given up, and the episode is asked about again.
skew += 4 * MIN
requestStatusBridgeSync()
await settle()
assert.deepEqual(upserts, [])
skew += 2 * MIN
requestStatusBridgeSync()
await settle()
assert.deepEqual(upserts.map((e) => [e.status, e.reason, e.deadRetries, e.hash]), [['failed', 'dead_swarm', 1, HASH]])
assert.deepEqual(gaveUp, [{ anilistId: 1, episode: 2 }], 'the next release is asked for at once')

// Someone in the swarm has the data, or bytes arrived: never given up.
for (const torrent of [{ infoHash: HASH, progress: 0, numSeeders: 1 }, { infoHash: HASH, progress: 0.004, numSeeders: 0 }]) {
  upserts.length = 0
  rows.set('1:2', { anilistId: 1, episode: 2, status: 'queued', hash: HASH, updatedAt: Date.now() - 10 * MIN })
  stores.staging.value = [torrent]
  await settle()
  assert.deepEqual(upserts, [], JSON.stringify(torrent))
}

// The third stuck release in a row: the tries end, nothing more is asked.
upserts.length = 0
gaveUp.length = 0
rows.set('1:2', { anilistId: 1, episode: 2, status: 'queued', hash: HASH, deadRetries: 2, updatedAt: Date.now() - 10 * MIN })
stores.staging.value = [{ infoHash: HASH, progress: 0, numSeeders: 0 }]
await settle()
assert.deepEqual(upserts.map((e) => [e.status, e.reason, e.deadRetries]), [['skipped', 'dead_swarm', 3]])
assert.deepEqual(gaveUp, [], 'the episode now waits for the viewer')

console.log('stuck-download selftest: ok')
process.exit(0)
