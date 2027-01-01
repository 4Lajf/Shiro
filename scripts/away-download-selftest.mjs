// A download whose folder cannot be reached at this start (a drive that is not plugged in) is not in the app's lists. AutoGrab's
// tracker took "not in the lists" for "removed" and dropped the episode's record, so the episode was fetched a second time. Now the
// engine names such downloads (torrent.js `awayTorrents`) and their records are left alone; a download that really is gone is still
// dropped (owner 2026-11-11: "doing anything as final is scary maybe we should likmit those cases to minimum, across the whole app?").
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/away-download-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const watchdog = setTimeout(() => { console.error('away-download-selftest: hung'); process.exit(3) }, 120_000)
const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/torrent.js': stub('const s = globalThis.__stores; export const stagingTorrents = s.staging, seedingTorrents = s.seeding, completedTorrents = s.completed, loadedTorrent = s.loaded, loadingSession = s.loading, awayTorrents = s.away; export const pause = async () => {}'),
  '/common/modules/networking.js': stub('export const status = globalThis.__stores.network'),
  '/common/modules/seasonal/grab/enqueue.js': stub('export async function isAlreadyLocal (id, episode, hash) { return !hash && globalThis.__inLibrary.has(id + ":" + episode) }'),
  '/common/modules/seasonal/grab/localDisk.js': stub('export function scheduleLocalDiskScan () {}')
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
const stores = { staging: store([]), seeding: store([]), completed: store([]), loaded: store({}), loading: store(false), network: store('online'), away: store(new Set()) }
globalThis.__stores = stores

globalThis.__inLibrary = new Set()

const AWAY = 'a'.repeat(40)
const GONE = 'b'.repeat(40)
const rows = new Map()
let looks = 0
globalThis.window = globalThis
globalThis.seasonal = {
  getQueue: async () => { looks++; return [...rows.values()].map((r) => ({ ...r })) },
  upsertGrab: async (ev) => { rows.set(`${ev.anilistId}:${ev.episode}`, { ...ev }) },
  dismissGrab: async ({ anilistId, episode }) => { rows.delete(`${anilistId}:${episode}`) }
}

const { startStatusBridge, requestStatusBridgeSync, QUEUED_NO_RELEASE_MS } = await import('../common/modules/seasonal/grab/statusBridge.js')
const until = async (ok, what) => {
  for (let i = 0; !ok(); i++) {
    if (i >= 12_000) throw new Error(`never happened: ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
/** Two looks of the tracker that began after this call (the second begins once the first has ended). */
const settle = async () => {
  const before = looks
  requestStatusBridgeSync()
  await until(() => looks > before, 'the tracker looks at the lists')
  requestStatusBridgeSync()
  await until(() => looks > before + 1, 'that look ended and the next one began')
  await new Promise((resolve) => setTimeout(resolve, 20))
}
const old = Date.now() - 60 * 60_000
const record = (episode, hash, status) => rows.set(`1:${episode}`, { anilistId: 1, episode, hash, status, updatedAt: old })

await startStatusBridge({})

// The lists are loaded and hold neither download. Three episodes of the away one (downloaded, downloading, queued), three of a
// download that is really gone.
stores.away.value = new Set([AWAY])
record(1, AWAY, 'ready')
record(2, AWAY, 'downloading')
record(3, AWAY, 'queued')
record(4, GONE, 'ready')
record(5, GONE, 'downloading')
record(6, GONE, 'queued')
await settle()
assert.deepEqual([...rows.keys()].sort(), ['1:1', '1:2', '1:3'], 'the away download keeps its three records; the gone one loses its three')
assert.equal(rows.get('1:1').status, 'ready', 'a downloaded episode of an away download still counts as downloaded')
assert.equal(rows.get('1:2').status, 'downloading')
console.log('  ok a download whose folder cannot be reached keeps its episodes; one that is gone does not')

// The next start finds the folder: the engine names nothing as away, the download is listed again, nothing changed meanwhile.
// (The list first: a look between the two changes must not find the download neither away nor listed.)
stores.seeding.value = [{ infoHash: AWAY, progress: 1, seeding: true }]
stores.away.value = new Set()
await settle()
assert.ok(rows.has('1:1'), 'still there once the download is listed again')
console.log('  ok with the folder back the records are as they were')

// A hash written in capitals is the same download.
rows.clear()
stores.seeding.value = []
stores.away.value = new Set([AWAY])
record(7, AWAY.toUpperCase(), 'ready')
await settle()
assert.ok(rows.has('1:7'))

// A "queued" record that names no release (the app closed between its two writes) stood for good: no list can answer for it,
// so the episode was never looked for again. It is dropped after a few minutes; a fresh one is left alone.
rows.clear()
stores.away.value = new Set()
rows.set('1:8', { anilistId: 1, episode: 8, status: 'queued', updatedAt: Date.now() - QUEUED_NO_RELEASE_MS - 1000 })
rows.set('1:9', { anilistId: 1, episode: 9, status: 'queued', updatedAt: Date.now() })
rows.set('1:10', { anilistId: 1, episode: 10, status: 'failed', reason: 'no_result', updatedAt: old })
await settle()
assert.deepEqual([...rows.keys()].sort(), ['1:10', '1:9'], 'the old queued record with no release is dropped; the fresh one and a failed one stay')
console.log('  ok a queued record that names no release is dropped after a few minutes')

// An episode the viewer's own Usenet app finished lies in that app's folder, where the app cannot look: its record stays, or the
// next check hands the same post over again. A file the built-in downloader saved is on the Library's list, whatever hash its
// record names; once it is gone from there the record goes, as does a record with neither.
rows.clear()
const byApp = (episode, detail, extra = {}) => rows.set(`1:${episode}`, { anilistId: 1, episode, status: 'ready', reason: 'usenet_downloaded', detail: { cause: 'usenet_downloaded', ...detail }, updatedAt: old, ...extra })
byApp(11, { by: 'nzbget' })
byApp(12, { by: 'sabnzbd' }, { hash: GONE })
byApp(13, { path: 'D:/Shows/13.mkv' }, { hash: GONE })
byApp(14, { path: 'D:/Shows/14.mkv' })
record(15, undefined, 'ready')
globalThis.__inLibrary.add('1:13')
await settle()
assert.deepEqual([...rows.keys()].sort(), ['1:11', '1:12', '1:13'])
assert.equal(rows.get('1:12').status, 'ready')
console.log('  ok an episode the viewer\'s own Usenet app finished stays taken; a saved file that is gone does not')

clearTimeout(watchdog)
console.log('away-download-selftest: ok (AutoGrab leaves a download alone while its folder cannot be reached)')
process.exit(0)
