// A second download beside a silent one, through the download watcher itself (statusBridge.js with besideRace.js): owner
// 2026-11-12, "yes" to the next download starting beside one that has kept nothing for three minutes.
// - Three minutes with no byte of the file: the next download is asked for, once. Not for a download the viewer paused, one held
//   back behind others or while an episode is watched, nor while the computer is offline.
// - The second keeps a byte while the first is silent: the second is the episode's download, the first is removed with its
//   files (after the record names the second) and is left out of the next pick for a day.
// - The first keeps bytes again first, or both within one look: the first stays, the second is removed with its files.
// - Both silent: the first is given up at ITS twelve minutes (a note about the second does not start them again) and the second
//   is the episode's download from then on; nothing is marked failed and no further pick is asked for.
// - None could be started: asked once, and the first is given up at twelve minutes as before.
// - The second gone (removed by the viewer), the episode's record gone, the first finished, the tries used up, the first gone.
// The episode's record here merges what is written into it and clears a reason that is not restated, as the app's own does
// (electron/src/main/seasonal/ledger.js upsertGrab).
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/second-download-bridge-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/torrent.js': stub('const s = globalThis.__stores; export const stagingTorrents = s.staging, seedingTorrents = s.seeding, completedTorrents = s.completed, loadedTorrent = s.loaded, loadingSession = s.loading; export const pause = (hash) => { globalThis.__paused.push(hash); globalThis.__onPause(hash) }; export const untrack = (hash, opts) => globalThis.__untrack(hash, opts); export const dropEpisode = (hash, index) => globalThis.__dropped.push([hash, index]); export const episodeRowMemory = { recall: (hash) => (globalThis.__rows[hash] ? { rows: globalThis.__rows[hash] } : null) }'),
  '/common/modules/networking.js': stub('export const status = globalThis.__stores.network'),
  '/common/modules/seasonal/grab/enqueue.js': stub('export async function isAlreadyLocal () { return !!globalThis.__arrived }'),
  '/common/modules/seasonal/grab/notify.js': stub('export async function notifyGrabReady () {}'),
  '/common/modules/library/diskMap.js': stub('export const libraryHasEpisode = () => false'),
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
const stores = { staging: store([]), seeding: store([]), completed: store([]), loaded: store({}), loading: store(false), network: store('online') }
globalThis.__stores = stores

const START = Date.now()
let skew = 0
Date.now = () => START + skew
const MIN = 60_000

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const rows = new Map()
/** Everything that happened, in order: a note on the record, a download removed, a download paused. */
const log = []
const removed = []
globalThis.__paused = []
/** The engine's lists say that a download is paused. */
const showPaused = (hash) => { stores.staging.value = stores.staging.value.map((t) => (t.infoHash === hash ? { ...t, paused: true } : t)) }
globalThis.__onPause = showPaused
globalThis.__dropped = []
/** The rows the engine reported last, per download. */
globalThis.__rows = {}
globalThis.__untrack = (hash, opts) => {
  removed.push([hash, opts])
  log.push(`removed ${hash[0]}`)
  stores.staging.value = stores.staging.value.filter((t) => t.infoHash !== hash)
}
let looks = 0
globalThis.window = globalThis
globalThis.seasonal = {
  getQueue: async () => { looks++; return [...rows.values()].map((r) => structuredClone(r)) },
  upsertGrab: async (ev) => {
    const key = `${ev.anilistId}:${ev.episode}`
    const next = { ...rows.get(key), ...structuredClone(ev), updatedAt: Date.now() }
    if (ev.reason == null || ev.reason === '') delete next.reason
    rows.set(key, next)
    log.push(`record ${ev.hash ? ev.hash[0] : '-'} ${ev.status || '-'}${ev.beside === null ? ' no-second' : ev.beside?.hash ? ' second' : ev.beside?.none ? ' none' : ''}`)
  },
  dismissGrab: async ({ anilistId, episode }) => { rows.delete(`${anilistId}:${episode}`) },
  ledgerFlags: async ({ anilistId, episode }) => { const row = rows.get(`${anilistId}:${episode}`); return { grabStatus: row?.status || null, grabHash: row?.hash || null } }
}

const { startStatusBridge, requestStatusBridgeSync } = await import('../common/modules/seasonal/grab/statusBridge.js')
const until = async (ok, what) => {
  for (let i = 0; !ok(); i++) {
    if (i >= 24_000) throw new Error(`never happened: ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
/** Two whole looks that began after this call (statusBridge runs one at a time), then once more: a look that noted something leaves the rest to the next. */
const settle = async () => {
  for (let i = 0; i < 2; i++) {
    const before = looks
    requestStatusBridgeSync()
    await until(() => looks > before, 'the watcher looks at the lists')
    requestStatusBridgeSync()
    await until(() => looks > before + 1, 'that look ended and the next one began')
  }
}
const pass = async (minutes) => { skew += minutes * MIN; await settle() }
const row = () => rows.get('1:2')
const dl = (hash, extra = {}) => ({ infoHash: hash, progress: 0, keptBytes: 0, numSeeders: 0, downloadSpeed: 0, ...extra })

/** What the app does when asked for a second (client.js `secondBeside`), as this test's own: start `second`, or find none. */
const asked = []
let second = B
const gaveUp = []
await startStatusBridge({
  onGaveUp: (t) => gaveUp.push(t),
  onSilent: async (silent) => {
    asked.push({ ...silent })
    if (second) {
      stores.staging.value = [...stores.staging.value, dl(second)]
      await globalThis.seasonal.upsertGrab({ anilistId: silent.anilistId, episode: silent.episode, beside: { hash: second, title: 'the second', group: 'Two', link: 'magnet:?xt=urn:btih:' + second, trusted: false, startedAt: Date.now(), firstKept: silent.kept }, clockFrom: silent.since })
    } else {
      await globalThis.seasonal.upsertGrab({ anilistId: silent.anilistId, episode: silent.episode, beside: { none: true, forHash: silent.hash }, clockFrom: silent.since })
    }
  }
})

async function fresh (record, lists, { then = B } = {}) {
  for (const key of ['staging', 'seeding', 'completed']) stores[key].value = []
  stores.loaded.value = {}
  stores.network.value = 'online'
  globalThis.__arrived = false
  rows.clear()
  await settle()
  second = then
  asked.length = 0; removed.length = 0; log.length = 0; gaveUp.length = 0; globalThis.__paused.length = 0
  rows.set('1:2', { anilistId: 1, episode: 2, hash: A, title: 'the first', group: 'One', status: 'queued', updatedAt: Date.now(), ...record })
  for (const [key, value] of Object.entries(lists)) stores[key].value = value
  await settle()
}
const setKept = async (hash, keptBytes, progress = 0) => { stores.staging.value = stores.staging.value.map((t) => (t.infoHash === hash ? { ...t, keptBytes, progress: Math.max(t.progress, progress) } : t)); await settle() }

// 1. Three minutes of nothing: the next download is asked for once, with what the first holds and since when it is silent.
await fresh({}, { staging: [dl(A)] })
const silentFrom = Date.now()
await pass(2)
assert.equal(asked.length, 0, 'two minutes: nothing yet')
await pass(1)
assert.equal(asked.length, 1, 'three minutes: asked')
assert.deepEqual(asked[0], { anilistId: 1, episode: 2, hash: A, kept: 0, since: silentFrom })
assert.equal(row().beside.hash, B)
assert.equal(row().hash, A, "the episode's own download stays the first")
assert.equal(row().status, 'queued')
await pass(2)
assert.equal(asked.length, 1, 'one second at a time')
assert.deepEqual(removed, [])
//    The second keeps a byte while the first is silent: the second is the episode's download; the first goes with its files.
await setKept(B, 30_000_000, 0.05)
assert.equal(row().hash, B)
assert.equal(row().title, 'the second')
assert.equal(row().group, 'Two')
assert.equal(row().status, 'downloading')
assert.equal(row().beside, null)
assert.deepEqual(Object.keys(row().besideLost), [A], 'the first is left out of the next pick')
assert.deepEqual(removed, [[A, { destroyStore: true, onlyOwn: true }]], 'the first is removed with its partial file')
assert.ok(log.indexOf('record b downloading no-second') >= 0 && log.indexOf('record b downloading no-second') < log.indexOf('removed a'), `the record names the second before the first is removed (${log.join(' | ')})`)
assert.deepEqual(gaveUp, [], 'nothing is given up and no further pick is asked for')
assert.deepEqual(globalThis.__paused, [])

// 2. The first keeps bytes again before the second has any: the first stays, the second goes with its files.
await fresh({}, { staging: [dl(A)] })
await pass(3)
assert.equal(row().beside.hash, B)
await setKept(A, 1_000_000)
assert.equal(row().hash, A)
assert.equal(row().beside, null)
assert.deepEqual(removed, [[B, { destroyStore: true, onlyOwn: true }]])
assert.equal(row().besideLost, undefined, 'a second that goes is not held against any pick')
//    Its three minutes start again from its last byte.
await pass(2)
assert.equal(asked.length, 1)
await pass(1)
assert.equal(asked.length, 2, 'silent again for three minutes: a second is asked for again')

// 3. Both within one look: the first choice stays.
await fresh({}, { staging: [dl(A)] })
await pass(3)
stores.staging.value = stores.staging.value.map((t) => ({ ...t, keptBytes: t.infoHash === A ? 700 : 9_000_000 }))
await settle()
assert.equal(row().hash, A, 'a tie: the first choice stays')
assert.deepEqual(removed, [[B, { destroyStore: true, onlyOwn: true }]])

// 4. A download that started and then kept nothing for three minutes gets a second as well; what it held before does not count.
await fresh({ status: 'downloading' }, { staging: [dl(A, { keptBytes: 50_000_000, progress: 0.3 })] })
await pass(3)
assert.equal(asked.length, 1)
assert.equal(asked[0].kept, 50_000_000)
await setKept(B, 1)
assert.equal(row().hash, B, 'the second kept a byte; the first kept none since the second started')
assert.deepEqual(removed, [[A, { destroyStore: true, onlyOwn: true }]])

// 5. Both silent: the first is given up at ITS twelve minutes, and the second is the episode's download from then on.
await fresh({}, { staging: [dl(A)] })
await pass(3)
const secondStarted = row().beside.startedAt
await pass(8)
assert.equal(row().hash, A, 'eleven minutes: both still there')
assert.deepEqual(removed, [])
await pass(1)
assert.equal(row().hash, B, 'twelve minutes of the first: the second takes over (the note about the second did not start them again)')
assert.equal(row().status, 'queued')
assert.equal(row().deadRetries, 1, 'a stuck pick is counted')
assert.equal(row().clockFrom, secondStarted, "the second's own silence counts from its own start")
assert.deepEqual(removed, [[A, { destroyStore: true, onlyOwn: true }]])
assert.equal(row().reason, undefined, 'nothing is marked failed')
assert.deepEqual(gaveUp, [], 'and no pick is asked for: the second is already there')
//    The second, silent since its start nine minutes ago, gets the next one beside it at once, and its own twelve minutes.
assert.equal(asked.length, 2, 'the next download is asked for beside the second')
assert.equal(asked[1].hash, B)
assert.equal(asked[1].since, secondStarted)

// 6. None could be started: asked once; the first is given up at twelve minutes as before.
await fresh({}, { staging: [dl(A)] }, { then: null })
await pass(3)
assert.deepEqual(row().beside, { none: true, forHash: A })
await pass(6)
assert.equal(asked.length, 1, 'not asked again for the same download')
await pass(3)
assert.equal(row().status, 'failed')
assert.equal(row().reason, 'dead_swarm')
assert.deepEqual(gaveUp, [{ anilistId: 1, episode: 2 }], 'the next pick is asked for, as before')
assert.deepEqual(globalThis.__paused, [A], 'a download given up alone is stopped where it is, as before')
assert.deepEqual(removed, [])

// 6b. The pause is only a message, and a server's download takes seconds to end: the next pick is asked for once the lists show that
//     it stopped (a check that still finds it running takes nothing), and after a minute all the same.
globalThis.__onPause = () => {}
await fresh({}, { staging: [dl(A)] }, { then: null })
await pass(3)
await pass(9)
assert.deepEqual([row().status, globalThis.__paused, gaveUp], ['failed', [A], []], 'it still runs')
await settle()
assert.deepEqual(gaveUp, [])
showPaused(A)
await settle()
assert.deepEqual(gaveUp, [{ anilistId: 1, episode: 2 }])
await settle()
assert.equal(gaveUp.length, 1, 'asked for once')
await fresh({}, { staging: [dl(A)] }, { then: null })
await pass(3)
await pass(9)
stores.staging.value = []
await settle()
assert.equal(gaveUp.length, 1, 'gone from the lists: stopped as well')
await fresh({}, { staging: [dl(A)] }, { then: null })
await pass(3)
await pass(9)
assert.equal(gaveUp.length, 0)
await pass(1)
assert.equal(gaveUp.length, 1, 'an engine that says nothing holds the episode for a minute')
// The viewer took the episode on meanwhile: nothing is asked for.
await fresh({}, { staging: [dl(A)] }, { then: null })
await pass(3)
await pass(9)
rows.set('1:2', { ...row(), status: 'queued', hash: B, updatedAt: Date.now() })
await settle()
showPaused(A)
await settle()
assert.deepEqual(gaveUp, [])
globalThis.__onPause = showPaused

// 7. Never for a download the viewer paused, one held back, or while the computer is offline.
await fresh({ status: 'downloading' }, { completed: [{ infoHash: A, progress: 0.4, incomplete: true, paused: true }] })
await pass(10)
assert.equal(asked.length, 0, 'paused by the viewer')
await fresh({}, { staging: [dl(A, { priorityPaused: true })] })
await pass(10)
assert.equal(asked.length, 0, 'queued behind higher-priority downloads')
await fresh({}, { staging: [dl(A, { waiting: true })] })
await pass(10)
assert.equal(asked.length, 0, 'held back while an episode is watched')
await fresh({}, { staging: [dl(A)] })
stores.network.value = 'offline'
await pass(10)
assert.equal(asked.length, 0, 'offline')
stores.network.value = 'online'
await pass(2)
assert.equal(asked.length, 0, 'back online: its three minutes start again')
await pass(1)
assert.equal(asked.length, 1)

// 8. The second is removed by the viewer: noted, not asked again for this first, and the first goes on alone.
await fresh({}, { staging: [dl(A)] })
await pass(3)
stores.staging.value = stores.staging.value.filter((t) => t.infoHash !== B)
await settle()
assert.equal(row().beside.hash, B, 'a moment after: it may still be landing')
await pass(1)
assert.deepEqual(row().beside, { none: true, forHash: A })
assert.equal(row().hash, A)
await pass(5)
assert.equal(asked.length, 1)

// 9. The episode's record is gone while a second runs (the viewer removed the episode's download): the second goes too.
await fresh({}, { staging: [dl(A)] })
await pass(3)
rows.clear()
stores.staging.value = stores.staging.value.filter((t) => t.infoHash !== A)
await settle()
assert.deepEqual(removed, [[B, { destroyStore: true, onlyOwn: true }]])

// 10. The first delivers while a second runs: the second is not needed.
await fresh({}, { staging: [dl(A)] })
await pass(3)
globalThis.__arrived = true
await settle()
assert.equal(row().status, 'ready')
assert.equal(row().hash, A)
assert.equal(row().beside, null)
assert.deepEqual(removed, [[B, { destroyStore: true, onlyOwn: true }]])
globalThis.__arrived = false

// 11. The episode's tries are used up with a silent second beside the first: the episode waits for the viewer, the second goes.
await fresh({ deadRetries: 2 }, { staging: [dl(A)] })
await pass(3)
await pass(9)
assert.equal(row().status, 'skipped')
assert.equal(row().reason, 'dead_swarm')
assert.equal(row().deadRetries, 3)
assert.equal(row().beside, null)
assert.deepEqual(removed, [[B, { destroyStore: true, onlyOwn: true }]])
assert.deepEqual(gaveUp, [])

// 12. The first is in no list any more while a second runs: the second is the episode's download.
await fresh({ status: 'downloading' }, { staging: [dl(A, { keptBytes: 10, progress: 0.2 })] })
await pass(3)
stores.staging.value = stores.staging.value.filter((t) => t.infoHash !== A)
await settle()
assert.equal(row().hash, B)
assert.equal(row().beside, null)
assert.deepEqual(removed, [], 'nothing left to remove')

// 13. An automatic download whose release has several videos, none matched to the episode: it wants no file, so it is given up
//     at once (not after twelve minutes), removed (it holds nothing), its record says why, and the next release is asked for.
{
  const { eventReasonInfo, reasonInfo } = await import('../common/modules/seasonal/grab/reasons.js')
  const { wantsNoFile } = await import('../common/modules/seasonal/grab/hashRematch.js')
  const files = (wanted) => [{ index: 0, name: 'Opening Night.mkv', wanted: wanted === 0 }, { index: 1, name: 'The Long Road.mkv', wanted: wanted === 1 }]
  await fresh({}, { staging: [dl(A, { wholePackFallback: true, episodes: files(null) })] }, { then: null })
  await settle()
  assert.equal(row().status, 'failed')
  assert.equal(row().reason, 'dead_swarm', 'the stuck download\'s code: the same tries, the same day of being left out')
  assert.deepEqual(row().detail, { cause: 'no_file_for_episode' })
  assert.equal(row().deadRetries, 1)
  assert.deepEqual(removed, [[A, { destroyStore: true, onlyOwn: true }]], 'it held nothing: removed, no empty row left')
  assert.deepEqual(globalThis.__paused, [])
  assert.deepEqual(gaveUp, [{ anilistId: 1, episode: 2 }], 'the next release is asked for at once')
  assert.deepEqual(asked, [], 'no second download beside a download that wants nothing')
  assert.equal(eventReasonInfo(row()).summary, 'Shiro could not tell which file of this download is the episode, so it downloaded nothing of it and looks for another one.')
  assert.equal(eventReasonInfo({ ...row(), detail: undefined }).summary, reasonInfo('dead_swarm').summary, 'a silent download keeps its own words')
  // Not this case: a file was chosen (by the viewer), one video only, the file list not known yet, or no such flag.
  assert.equal(wantsNoFile({ wholePackFallback: true, episodes: files(1) }), false)
  assert.equal(wantsNoFile({ wholePackFallback: true, episodes: [{ index: 0, wanted: false }] }), false)
  assert.equal(wantsNoFile({ wholePackFallback: true }), false)
  assert.equal(wantsNoFile({ wholePackFallback: false, episodes: files(null) }), false)
  assert.equal(wantsNoFile(null), false)
  await fresh({}, { staging: [dl(A, { wholePackFallback: true, episodes: files(1), keptBytes: 5, progress: 0.2 })] }, { then: null })
  await pass(1)
  assert.notEqual(row().status, 'failed', 'a download with a chosen file goes on')
}

// 14. A pack that also holds finished episodes, or others still wanted: losing the race takes only this episode's file out of it. A
//     finished download is kept (R9).
{
  const pack = (...rows) => rows.map(([index, episode, done, wanted = true]) => ({ index, name: `Show - ${episode}.mkv`, episode, done, wanted }))
  const dropped = globalThis.__dropped
  const race = async (firstRows, secondRows = null) => {
    dropped.length = 0
    await fresh({}, { staging: [dl(A, { episodes: firstRows })] })
    await pass(3)
    if (secondRows) stores.staging.value = stores.staging.value.map((t) => (t.infoHash === B ? { ...t, episodes: secondRows } : t))
    await settle()
  }
  await race(pack([0, 1, true], [1, 2, false], [2, 3, false, false]))
  await setKept(B, 30_000_000, 0.05)
  assert.equal(row().hash, B)
  assert.deepEqual([removed, dropped], [[], [[A, 1]]], 'episode 1 is finished: only episode 2 leaves the pack')
  await race(pack([0, 1, false], [1, 2, false]))
  await setKept(B, 30_000_000, 0.05)
  assert.deepEqual([removed, dropped], [[], [[A, 1]]], 'episode 1 is still wanted')
  await race(pack([0, 25, true], [1, 26, false]))
  await setKept(B, 30_000_000, 0.05)
  assert.deepEqual([removed, dropped], [[], [[A, 1]]], 'a pack that counts on from the season before: the one file still running')
  await race(pack([0, 25, true], [1, 26, false], [2, 27, false]))
  await setKept(B, 30_000_000, 0.05)
  assert.deepEqual([removed, dropped], [[], []], 'which file it is cannot be told: nothing is taken away')
  await race(pack([0, 1, false, false], [1, 2, false], [2, 3, false, false]))
  await setKept(B, 30_000_000, 0.05)
  assert.deepEqual([removed, dropped], [[[A, { destroyStore: true, onlyOwn: true }]], []], 'nothing else of the pack is held: it goes whole, as before')
  await race(pack([1, 2, false]), pack([0, 1, true], [1, 2, false]))
  await setKept(A, 1_000_000)
  assert.equal(row().hash, A)
  assert.deepEqual([removed, dropped], [[], [[B, 1]]], 'the second is a pack that was here already')
  // No rows from the engine, and another episode's record names the same download: it stays.
  await fresh({}, { staging: [dl(A)] })
  rows.set('1:1', { anilistId: 1, episode: 1, hash: A, status: 'ready', updatedAt: Date.now() })
  stores.completed.value = []
  globalThis.__rows = { [A]: pack([0, 1, true], [1, 2, false]) }
  await pass(3)
  await setKept(B, 30_000_000, 0.05)
  assert.deepEqual([removed, dropped.at(-1)], [[], [A, 1]], 'the rows it reported last are read')
  globalThis.__rows = {}
}

// 15. A pack taken for several episodes at once has no file the server proved: the mark on its record lives until it is whole, and
//     then says the episode is here, also at every later look.
{
  const marked = { detail: { multiEpisodeBatch: true, wantedEpisodes: [2, 3] } }
  const files = (...episodes) => episodes.map((episode, index) => ({ index, episode, done: true, wanted: true }))
  const arrive = async (episodes) => {
    await fresh(marked, { staging: [dl(A, { keptBytes: 5, progress: 0.2 })] })
    assert.equal(row().status, 'downloading')
    stores.staging.value = []
    stores.seeding.value = [{ infoHash: A, progress: 1, done: true, episodes }]
    await settle()
    await settle()
  }
  await arrive(files(2, 3))
  assert.equal(row().status, 'ready')
  await arrive(files(14, 15))
  assert.equal(row().status, 'ready', 'a pack with its own numbers that holds a file for each')
  await arrive(files(3))
  assert.deepEqual([row().status, row().reason], ['failed', 'delivery_unverified'], 'the episode is not in it')
}

console.log('second-download bridge selftest: ok')
process.exit(0)
