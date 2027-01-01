// The stuck-download watchdog (statusBridge.js, hashRematch.js): a download that keeps nothing of its file for twelve minutes is given up
// and its episode is asked about again at once, so the next release starts without waiting for a timer.
// - It is judged by the file's own bytes: one that never started, one that stopped part-way, one with seeders connected that
//   send nothing, and one whose speed reads above zero while nothing of the file arrives (the chatter of connections).
// - The twelve minutes count while the app runs: a download restored at start is not given up the moment it reappears.
// - Not judged: a download the viewer paused, one queued behind higher-priority downloads, a slow one still receiving, and
//   anything while the computer is offline.
// - The third stuck release in a row ends the tries (the episode then waits for the viewer).
// - Not for good (owner 2026-11-11: "doing anything as final is scary"): a given-up episode gets its tries again a day later, or at
//   once when the server says there is something new for it; a download held back while an episode is watched is not stuck; and a
//   download that arrives clears the count.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/stuck-download-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/torrent.js': stub('const s = globalThis.__stores; export const stagingTorrents = s.staging, seedingTorrents = s.seeding, completedTorrents = s.completed, loadedTorrent = s.loaded, loadingSession = s.loading; export const onRefusedDownload = (fn) => { globalThis.__refused = fn }'),
  '/common/modules/networking.js': stub('export const status = globalThis.__stores.network'),
  '/common/modules/seasonal/grab/enqueue.js': stub('export async function isAlreadyLocal () { return !!globalThis.__arrived }'),
  '/common/modules/seasonal/grab/notify.js': stub('export async function notifyGrabReady () {}'),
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
  return { get value () { return value }, set value (next) { value = next; for (const fn of subs) fn(value) }, subscribe (fn) { subs.add(fn); fn(value); return () => subs.delete(fn) }, get watchers () { return subs.size } }
}
const stores = { staging: store([]), seeding: store([]), completed: store([]), loaded: store({}), loading: store(false), network: store('online') }
globalThis.__stores = stores

// The clock is this test's own: it stands still except where the test moves it (`pass`), so "four minutes" is four minutes however
// long the machine takes over a look. Nothing below waits a fixed time for the tracker either (`settle`). With the real clock running
// under the skew and fixed 250 ms waits for a look to end, the "stalled after progress" case failed on a busy PC (2026-11-10).
const START = Date.now()
let skew = 0
Date.now = () => START + skew
const MIN = 60_000

const HASH = 'a'.repeat(40)
const rows = new Map()
const upserts = []
let looks = 0
globalThis.window = globalThis
globalThis.seasonal = {
  getQueue: async () => { looks++; return [...rows.values()].map((r) => ({ ...r })) },
  upsertGrab: async (ev) => { upserts.push({ ...ev }); rows.set(`${ev.anilistId}:${ev.episode}`, { ...ev }) },
  dismissGrab: async ({ anilistId, episode }) => { rows.delete(`${anilistId}:${episode}`) }
}

const { lostHashes } = await import('../common/modules/seasonal/grab/besideRace.js')
const { startStatusBridge, requestStatusBridgeSync, releaseRefused } = await import('../common/modules/seasonal/grab/statusBridge.js')
const { giveUpReopens, deadRetriesExhausted, GIVE_UP_REOPEN_MS, MAX_DEAD_RETRIES } = await import('../common/modules/seasonal/grab/hashRematch.js')
const gaveUp = []
/** Wait for `ok()` to hold. The limit is no time the test depends on: it only ends a run in which the awaited thing never happens. */
const until = async (ok, what) => {
  for (let i = 0; !ok(); i++) {
    if (i >= 24_000) throw new Error(`never happened: ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
/**
 * Wait until the tracker has finished a look at the lists that began after this call. A look begins by reading the episodes'
 * records (`looks`), and the tracker runs one look at a time: once a second look has begun, the first one has ended. Both begin after
 * the change the caller just made, so both see it, and the second finds nothing left to do.
 *
 * The second look may still be running when this returns. That is safe in the cases below: it read the same lists, records and
 * clock as the first, and each case leaves a state the same look changes nothing in. A case that left work for a second look
 * would need to wait for a third.
 */
const settle = async () => {
  const before = looks
  requestStatusBridgeSync()
  await until(() => looks > before, 'the tracker looks at the lists')
  requestStatusBridgeSync()
  await until(() => looks > before + 1, 'that look ended and the next one began')
}
/** Let `minutes` pass and the tracker look again. */
const pass = async (minutes) => { skew += minutes * MIN; await settle() }
/** A fresh case: the torrent leaves the lists (its wait is forgotten), then the episode's record and the lists are set. */
async function fresh (row, lists) {
  for (const key of ['staging', 'seeding', 'completed']) stores[key].value = []
  stores.loaded.value = {}
  stores.network.value = 'online'
  await settle()
  upserts.length = 0
  gaveUp.length = 0
  rows.clear()
  rows.set('1:2', { anilistId: 1, episode: 2, hash: HASH, updatedAt: Date.now(), ...row })
  for (const [key, value] of Object.entries(lists)) stores[key].value = value
  await settle()
}
const verdicts = () => upserts.filter((e) => e.reason === 'dead_swarm').map((e) => [e.status, e.deadRetries])
const idle = (extra = {}) => ({ infoHash: HASH, progress: 0, numSeeders: 0, downloadSpeed: 0, ...extra })

await startStatusBridge({ onGaveUp: (t) => gaveUp.push(t) })
// The tracker follows each list by itself. Every look below is also asked for by this test (`settle`), so the cases alone would
// pass with the tracker deaf to the lists; before, a look came only from a change of a list.
for (const key of ['staging', 'seeding', 'completed', 'loaded', 'loading']) assert.equal(stores[key].watchers, 1, `the tracker follows changes of "${key}"`)

// Queued twenty minutes ago in an earlier run of the app, restored with no bytes and no peers yet: it gets its twelve minutes again.
await fresh({ status: 'queued', updatedAt: Date.now() - 20 * MIN }, { staging: [idle()] })
assert.deepEqual(verdicts(), [], 'a restored download is not given up at once')
await pass(10)
assert.deepEqual(verdicts(), [], 'ten minutes: still waiting')
await pass(3)
assert.deepEqual(upserts.map((e) => [e.status, e.reason, e.deadRetries, e.hash]), [['failed', 'dead_swarm', 1, HASH]])
assert.deepEqual(gaveUp, [{ anilistId: 1, episode: 2 }], 'the next release is asked for at once')

// Started, then stopped part-way with nobody sending.
await fresh({ status: 'downloading' }, { staging: [idle({ progress: 0.4 })] })
await pass(13)
assert.deepEqual(verdicts(), [['failed', 1]], 'stalled after progress')
assert.equal(gaveUp.length, 1)

// Seeders are connected, but nothing arrives.
await fresh({ status: 'queued' }, { staging: [idle({ numSeeders: 3 })] })
await pass(13)
assert.deepEqual(verdicts(), [['failed', 1]], 'seeders reported but no bytes')

// Paused by the viewer (it sits in the completed list): never given up.
await fresh({ status: 'downloading' }, { completed: [{ infoHash: HASH, progress: 0.4, incomplete: true, paused: true }] })
await pass(30)
assert.deepEqual(verdicts(), [], 'paused is not stuck')
assert.equal(rows.get('1:2').reason, 'paused')

// In the finished list, not whole, and nobody paused it: nothing works on it (the server it comes from did not answer, or it was not
// started with the app). The record does not say "downloading", and after six hours the episode is looked for again.
await fresh({ status: 'downloading' }, { completed: [{ infoHash: HASH, progress: 0, incomplete: true }] })
assert.deepEqual([rows.get('1:2').status, rows.get('1:2').reason], ['queued', 'waiting_to_continue'])
await pass(5 * 60)
assert.deepEqual([rows.get('1:2').reason, gaveUp.length], ['waiting_to_continue', 0])
// It goes on by itself: downloading again.
stores.completed.value = []
stores.staging.value = [idle({ progress: 0.2 })]
await settle()
assert.deepEqual([rows.get('1:2').status, rows.get('1:2').reason], ['downloading', null])
stores.staging.value = []
stores.completed.value = [{ infoHash: HASH, progress: 0.2, incomplete: true }]
await settle()
stores.network.value = 'offline'
await pass(7 * 60)
assert.equal(rows.get('1:2').reason, 'waiting_to_continue', 'not judged while the computer is offline')
stores.network.value = 'online'
await settle()
assert.deepEqual([rows.get('1:2').status, rows.get('1:2').detail.cause, gaveUp], ['failed', 'download_stopped', [{ anilistId: 1, episode: 2 }]])

// The Download Server refused the release (the engine's word, then the download is gone): remembered for this episode, and not
// dismissed as a download that never landed. When every
// release would be refused (the pass), this one is not blamed.
await fresh({ status: 'queued' }, { staging: [idle()] })
await globalThis.__refused({ infoHash: HASH.toUpperCase(), reason: 'private' })
await until(() => rows.get('1:2').status === 'failed', 'the refusal is recorded')
stores.staging.value = []
await pass(1)
assert.deepEqual([rows.get('1:2').status, rows.get('1:2').reason, lostHashes(rows.get('1:2'))], ['failed', 'server_refused', [HASH]])
await fresh({ status: 'queued' }, { staging: [idle()] })
await releaseRefused(HASH, 'pass')
assert.deepEqual([rows.get('1:2').status, rows.get('1:2').reason, lostHashes(rows.get('1:2'))], ['failed', 'server_pass_refused', []])

// The server does not answer: the engine lists the download as waiting and asks again by itself. It says so, and is never given up.
await fresh({ status: 'downloading' }, { staging: [idle({ relay: true, waiting: true })] })
await pass(8 * 60)
assert.deepEqual([rows.get('1:2').status, rows.get('1:2').reason, gaveUp.length], ['queued', 'waiting_for_server', 0])

// A built-in Usenet download is in none of the lists: its record stands for as long as it runs.
await fresh({ status: 'queued', hash: undefined, usenetJob: 'nzb-1', nzbFailed: ['nzb:a:1'] }, {})
await pass(40)
assert.deepEqual(rows.get('1:2').nzbFailed, ['nzb:a:1'])

// Paused in staging (e.g. low disk space `noSpace: true`): stall clock stays held while paused, so resuming gets a fresh 12-minute window.
await fresh({ status: 'queued' }, { staging: [idle({ paused: true, noSpace: true })] })
await pass(30)
assert.deepEqual(verdicts(), [], 'paused low-space staging download is never marked dead_swarm')
assert.equal(rows.get('1:2').reason, 'paused')
stores.staging.value = [idle({ paused: false, noSpace: false })]
await settle()
assert.deepEqual(verdicts(), [], 'resuming after a long noSpace pause does not immediately trip dead_swarm')
await pass(10)
assert.deepEqual(verdicts(), [], 'resumed download still gets its full wait')
await pass(3)
assert.deepEqual(verdicts(), [['failed', 1]], 'only given up after 12 active minutes with no bytes')

// Queued behind higher-priority downloads: waiting, not stuck; once its turn comes it gets a full wait.
await fresh({ status: 'queued' }, { staging: [idle({ priorityPaused: true })] })
await pass(30)
assert.deepEqual(verdicts(), [], 'held behind other downloads is not stuck')
stores.staging.value = [idle({ priorityPaused: false })]
await pass(10)
assert.deepEqual(verdicts(), [])
await pass(3)
assert.deepEqual(verdicts(), [['failed', 1]])

// Slow but keeping bytes of its file: not given up, however slow. The wait counts from the last byte kept.
await fresh({ status: 'downloading' }, { staging: [idle({ progress: 0.2, keptBytes: 1_200_000_000 })] })
await pass(10)
// 300 KB more of a 6 GB file: the shown progress would not move, the bytes kept do.
stores.staging.value = [idle({ progress: 0.2, keptBytes: 1_200_300_000 })]
await settle()
await pass(10)
assert.deepEqual(verdicts(), [], 'twenty minutes in all, never twelve without a byte kept')
await pass(3)
assert.deepEqual(verdicts(), [['failed', 1]], 'twelve minutes since the last byte kept')

// 5.27: Sustained trickling with known wantedBytes (15 KiB/s on a 6.9 GiB file -> >120 h ETA): given up after 12 minutes.
await fresh({ status: 'downloading' }, { staging: [idle({ progress: 0.001, keptBytes: 1_000_000, wantedBytes: 6_920_000_000 })] })
for (let m = 1; m <= 11; m++) {
  stores.staging.value = [idle({ progress: 0.001, keptBytes: 1_000_000 + m * 900_000, wantedBytes: 6_920_000_000 })]
  await pass(1)
}
assert.deepEqual(verdicts(), [], '11 minutes of trickling: still under 12-minute window')
stores.staging.value = [idle({ progress: 0.002, keptBytes: 1_000_000 + 13 * 900_000, wantedBytes: 6_920_000_000 })]
await pass(2)
assert.deepEqual(verdicts(), [['failed', 1]], '12+ minutes of sustained trickling (>24h ETA) is given up')
assert.equal(upserts.find((e) => e.status === 'failed')?.detail?.cause, 'trickling', 'trickling cause recorded on ledger')

// 5.27: Working slow download (20 KiB/s on a 200 MiB file -> ~2.8 h ETA): NOT given up as trickling.
await fresh({ status: 'downloading' }, { staging: [idle({ progress: 0.05, keptBytes: 10_000_000, wantedBytes: 200_000_000 })] })
for (let m = 1; m <= 14; m++) {
  stores.staging.value = [idle({ progress: 0.05 + m * 0.006, keptBytes: 10_000_000 + m * 1_200_000, wantedBytes: 200_000_000 })]
  await pass(1)
}
assert.deepEqual(verdicts(), [], 'working slow download (<24h ETA) is never given up as trickling')

// A speed above zero with nothing of the file kept is not the file arriving (measured 2026-11-12: 15 of 40 downloads with 1-2
// seeders did exactly this for a quarter of an hour, and the rule before never gave them up).
await fresh({ status: 'queued' }, { staging: [idle({ downloadSpeed: 900, numSeeders: 1 })] })
await pass(10)
stores.staging.value = [idle({ downloadSpeed: 450 })]
await settle()
assert.deepEqual(verdicts(), [], 'ten minutes: still waiting')
await pass(3)
assert.deepEqual(verdicts(), [['failed', 1]], 'the speed did not start the wait again')

// An engine that reports no kept bytes: a change of its progress is read, as before.
await fresh({ status: 'downloading' }, { staging: [idle({ progress: 0.2 })] })
await pass(10)
stores.staging.value = [idle({ progress: 0.21 })]
await settle()
await pass(10)
assert.deepEqual(verdicts(), [], 'ten minutes since the last bytes')
await pass(3)
assert.deepEqual(verdicts(), [['failed', 1]])

// The computer is offline: nothing is judged, and the wait starts again once it is back.
await fresh({ status: 'queued' }, { staging: [idle()] })
stores.network.value = 'offline'
await pass(20)
assert.deepEqual(verdicts(), [], 'offline: nothing can arrive for any release')
stores.network.value = 'online'
await pass(10)
assert.deepEqual(verdicts(), [])
await pass(3)
assert.deepEqual(verdicts(), [['failed', 1]])

// A new try of the same release (the viewer's Retry) gets a full wait, however long the torrent sat idle before.
await fresh({ status: 'queued' }, { staging: [idle()] })
await pass(10)
rows.set('1:2', { ...rows.get('1:2'), updatedAt: Date.now() })
await pass(3)
assert.deepEqual(verdicts(), [], 'counted from the new try')
await pass(10)
assert.deepEqual(verdicts(), [['failed', 1]])

// The third stuck release in a row: the tries end, nothing more is asked.
await fresh({ status: 'queued', deadRetries: 2 }, { staging: [idle()] })
await pass(13)
assert.deepEqual(verdicts(), [['skipped', 3]])
assert.deepEqual(gaveUp, [], 'the episode now waits for the viewer')

// Held back while an episode is being watched ("Streamed Download" gives the watched file the whole connection): waiting, not
// stuck. Before, watching one episode for some minutes counted a stuck pick against every other download.
await fresh({ status: 'queued' }, { staging: [idle({ waiting: true })] })
await pass(30)
assert.deepEqual(verdicts(), [], 'held back while something is watched is not stuck')
stores.staging.value = [idle({ waiting: false })]
await pass(10)
assert.deepEqual(verdicts(), [], 'its twelve minutes start when it is let go')
await pass(3)
assert.deepEqual(verdicts(), [['failed', 1]])

// A download that arrives clears the count of stuck picks: a later release of the same episode starts from none.
globalThis.__arrived = true
await fresh({ status: 'downloading', deadRetries: 2 }, { seeding: [{ infoHash: HASH, progress: 1, done: true }] })
const arrived = upserts.find((e) => e.status === 'ready')
assert.ok(arrived, 'the episode is recorded as downloaded')
assert.equal(arrived.deadRetries, 0, 'and its stuck picks no longer count')
globalThis.__arrived = false

// Given up is not for good. `giveUpReopens` is what the check asks before it leaves a given-up episode alone (client.js).
const t0 = 1_800_000_000_000
const givenUp = { status: 'skipped', reason: 'dead_swarm', deadRetries: MAX_DEAD_RETRIES, updatedAt: t0 }
assert.equal(deadRetriesExhausted(givenUp), true)
assert.equal(giveUpReopens(givenUp, { now: t0 + 60_000 }), false, 'a minute later it is still left alone')
assert.equal(giveUpReopens(givenUp, { now: t0 + GIVE_UP_REOPEN_MS - 1 }), false)
assert.equal(giveUpReopens(givenUp, { now: t0 + GIVE_UP_REOPEN_MS }), true, 'a day later it gets its tries again')
assert.equal(giveUpReopens(givenUp, { now: t0 + 60_000, event: true }), true, 'at once when the server says there is something new for it')
assert.equal(giveUpReopens({ ...givenUp, status: 'failed' }, { now: t0 + 2 * GIVE_UP_REOPEN_MS }), false, 'an episode that is not given up is not what this is about')
assert.equal(giveUpReopens({ ...givenUp, reason: 'no_result' }, { event: true }), false)
assert.equal(giveUpReopens(null, { event: true }), false)
assert.equal(GIVE_UP_REOPEN_MS, 24 * 60 * 60_000, 'one day')

console.log('stuck-download selftest: ok')
process.exit(0)
