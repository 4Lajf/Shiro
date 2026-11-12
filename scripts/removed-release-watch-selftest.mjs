// The running app's side of "stop a release its site removed" (common/modules/seasonal/grab/removedReleaseWatch.js), with the
// app's lists, pause and notice stood in for: a release counts as stopped, and the viewer is told, only once the lists show it
// paused; one the engine never pauses is not written down as stopped (owner 2026-11-11: "doing anything as final is scary";
// security audit 2026-11-12). The rule itself is tested in common/modules/seasonal/grab/removedRelease.selftest.mjs.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/removed-release-watch-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const watchdog = setTimeout(() => { console.error('removed-release-watch-selftest: hung'); process.exit(3) }, 90_000)
const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/torrent.js': stub('const s = globalThis.__lists; export const loadedTorrent = s.loaded, stagingTorrents = s.staging, seedingTorrents = s.seeding, completedTorrents = s.completed; export async function pause (hash) { globalThis.__pause(hash) }'),
  '/common/modules/bridgeShiru.js': stub('export const SEASONAL = { getQueue: async () => globalThis.__records }')
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
const sonner = ${JSON.stringify(stub('export const toast = { warning: (title, o) => { globalThis.__told.push({ title, ...o }) } }'))}
export async function resolve (specifier, context, next) {
  if (specifier === 'svelte-sonner') return { shortCircuit: true, url: sonner }
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const lists = { loaded: { value: {} }, staging: { value: [] }, seeding: { value: [] }, completed: { value: [] } }
const kept = new Map()
globalThis.__lists = lists
globalThis.__told = []
globalThis.__records = []
globalThis.localStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, String(value)) } }
const pauses = []
// The engine takes a pause as a message: its lists show it a moment later (A), or never (B).
globalThis.__pause = (hash) => {
  pauses.push(hash)
  if (hash === A) setTimeout(() => { lists.staging.value = lists.staging.value.map((row) => row.infoHash === A ? { ...row, paused: true } : row) }, 300)
}

const { onRemovedRelease } = await import('../common/modules/seasonal/grab/removedReleaseWatch.js')

lists.staging.value = [{ infoHash: A, name: '[Fake] Show - 01' }]
lists.seeding.value = [{ infoHash: B.toUpperCase(), name: '[Fake] Show - 02' }]

assert.equal(await onRemovedRelease({ btih: A, site: 'nyaa', restored: false }), 'stopped')
assert.deepEqual(pauses, [A])
assert.equal(globalThis.__told.length, 1, 'the viewer is told once')
assert.match(globalThis.__told[0].description, /\[Fake\] Show - 01 was removed from Nyaa/)
assert.deepEqual(JSON.parse(kept.get('removedReleasesHandled')), [A], 'written down as stopped once the lists showed it paused')
assert.equal(await onRemovedRelease({ btih: A, site: 'nyaa', restored: false }), 'already')
console.log('  ok a removed release is stopped, and written down as stopped, once the lists show it paused')

// The engine never pauses this one (the lists keep showing it running): after the wait it is not written down as stopped, the
// viewer is not told it was, and the next announcement tries again.
const before = Date.now()
assert.equal(await onRemovedRelease({ btih: B, site: 'nyaa', restored: false }), 'not-stopped')
assert.ok(Date.now() - before >= 10_000, 'it waited for the lists before giving up')
assert.deepEqual(JSON.parse(kept.get('removedReleasesHandled')), [A], 'not written down')
assert.equal(globalThis.__told.length, 1, 'no second notice')
lists.seeding.value = [{ infoHash: B.toUpperCase(), name: '[Fake] Show - 02', paused: true }]
assert.equal(await onRemovedRelease({ btih: B, site: 'nyaa', restored: false }), 'stopped', 'the next announcement stops it')
assert.equal(pauses.filter((hash) => hash === B).length, 2)
console.log('  ok one the engine did not pause is tried again at the next announcement')

clearTimeout(watchdog)
console.log('removed-release-watch-selftest: ok')
process.exit(0)
