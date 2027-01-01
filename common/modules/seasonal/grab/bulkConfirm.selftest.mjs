/**
 * Selftest for bulk auto-download confirmation gate (`bulkConfirm.js`).
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/bulkConfirm.selftest.mjs
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import {
  BULK_CONFIRM_THRESHOLD,
  bulkGrabPrompt,
  registerBulkConfirmUi,
  isBulkConfirmUiMounted,
  needsBulkConfirm,
  needsMissingConfirm,
  needsPackConfirm,
  estimateBulkDownloadBytes,
  assessDiskFit,
  confirmBulkGrab,
  confirmDownloadPlan,
  resolveBulkGrab
} from './bulkConfirm.js'

const makeTargets = (n) => Array.from({ length: n }, (_, i) => ({
  anilistId: 1000 + i,
  nextEpisode: i + 1,
  displayTitle: `Show ${i + 1}`
}))

assert.equal(BULK_CONFIRM_THRESHOLD, 5)
assert.equal(needsBulkConfirm(makeTargets(4)), false)
assert.equal(needsBulkConfirm(makeTargets(5)), true)
assert.equal(needsBulkConfirm(makeTargets(8)), true)

// Headless (no UI mounted): auto-approves immediately so tests never hang.
assert.equal(isBulkConfirmUiMounted(), false)
{
  const targets = makeTargets(6)
  const approved = await confirmBulkGrab(targets)
  assert.deepEqual(approved, targets)
  assert.equal(bulkGrabPrompt.value, null)
}

// With UI mounted: < 5 targets auto-approve without opening the dialog.
const unregister = registerBulkConfirmUi()
assert.equal(isBulkConfirmUiMounted(), true)
{
  const four = makeTargets(4)
  const approved = await confirmBulkGrab(four)
  assert.deepEqual(approved, four)
  assert.equal(bulkGrabPrompt.value, null)
}

// With UI mounted: >= 5 targets open the dialog and return the user's chosen subset.
{
  const six = makeTargets(6)
  const pending = confirmBulkGrab(six, { overflowCount: 2, source: 'auto' })
  assert.ok(bulkGrabPrompt.value, 'dialog prompt is open')
  assert.equal(bulkGrabPrompt.value.targets.length, 6)
  assert.equal(bulkGrabPrompt.value.overflowCount, 2)
  assert.equal(bulkGrabPrompt.value.source, 'auto')

  const chosen = [six[0], six[2], six[4]]
  resolveBulkGrab(chosen)
  assert.equal(bulkGrabPrompt.value, null)
  assert.deepEqual(await pending, chosen)
}

// Cancelling resolves to an empty array.
{
  const five = makeTargets(5)
  const pending = confirmBulkGrab(five, { source: 'manual' })
  assert.equal(bulkGrabPrompt.value?.source, 'manual')
  resolveBulkGrab([])
  assert.deepEqual(await pending, [])
}

// Storage-aware estimation and disk fit checks.
{
  const GB = 1024 ** 3
  const eps = [
    { anilistId: 1, nextEpisode: 1, duration: 24 },
    { anilistId: 1, nextEpisode: 2, duration: 48 },
    { anilistId: 1, nextEpisode: 3, exactBytes: 2 * GB }
  ]
  const estStandard = estimateBulkDownloadBytes(eps, { sizeBand: 'standard' })
  assert.ok(estStandard.minBytes > 2 * GB && estStandard.maxBytes > estStandard.minBytes && estStandard.isExact === false && estStandard.count === 3)
  const estTiny = estimateBulkDownloadBytes(eps, { sizeBand: 'tiny' })
  const estHuge = estimateBulkDownloadBytes(eps, { sizeBand: 'huge' })
  assert.ok(estTiny.maxBytes < estStandard.maxBytes && estStandard.maxBytes < estHuge.maxBytes, 'size bands scale estimated episodes')

  assert.equal(assessDiskFit({ minBytes: 4 * GB, maxBytes: 4 * GB, freeBytes: 80 * GB, totalBytes: 500 * GB }).severity, 'ok')
  assert.equal(assessDiskFit({ minBytes: 4 * GB, maxBytes: 4 * GB, freeBytes: 5 * GB, totalBytes: 500 * GB }).severity, 'low')
  assert.equal(assessDiskFit({ minBytes: 6 * GB, maxBytes: 6 * GB, freeBytes: 5 * GB, totalBytes: 500 * GB }).severity, 'insufficient')
  assert.equal(assessDiskFit({ minBytes: 3 * GB, maxBytes: 3 * GB, freeBytes: 5 * GB, totalBytes: 500 * GB, queuedBytes: 3 * GB }).severity, 'insufficient', 'existing queued bytes count against free space')
  assert.equal(assessDiskFit({ minBytes: 3 * GB, maxBytes: 3 * GB, freeBytes: null }).severity, 'unknown')

  assert.equal(needsMissingConfirm([{ anilistId: 1, nextEpisode: 1 }], { sizeBand: 'standard', freeBytes: 100 * GB }), false)
  assert.equal(needsMissingConfirm([{ anilistId: 1, nextEpisode: 1 }, { anilistId: 1, nextEpisode: 2 }], { freeBytes: 100 * GB }), true)
  assert.equal(needsMissingConfirm([{ anilistId: 1, nextEpisode: 1, exactBytes: 3 * GB }], { freeBytes: 100 * GB }), true)
  assert.equal(needsMissingConfirm([{ anilistId: 1, nextEpisode: 1 }], { freeBytes: 1 * GB }), true)
  assert.equal(needsPackConfirm(2 * GB, { freeBytes: 100 * GB }), false)
  assert.equal(needsPackConfirm(6 * GB, { freeBytes: 100 * GB }), true)
  assert.equal(needsPackConfirm(2 * GB, { freeBytes: 3 * GB }), true)
}

// Structured confirmDownloadPlan with sizeOverride & cancel.
{
  const two = makeTargets(2)
  const pending = confirmDownloadPlan({
    mode: 'show',
    title: 'Download entire anime',
    targets: two,
    sizeBand: 'standard'
  })
  assert.equal(bulkGrabPrompt.value?.mode, 'show')
  resolveBulkGrab({ confirmed: true, targets: [two[0]], sizeOverride: 'tiny' })
  const decision = await pending
  assert.deepEqual(decision, { confirmed: true, targets: [two[0]], sizeOverride: 'tiny' })
}

unregister()
assert.equal(isBulkConfirmUiMounted(), false)

// The stored run of several episodes (bulkQueue.js), over stand-ins for the grab itself and the connection.
{
  const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
  const stubs = {
    '/common/modules/cache.js': stub('export const cache = { getMedia: () => null }'),
    '/common/modules/bridge.js': stub('export const COMMON = {}'),
    '/common/modules/networking.js': stub('export const status = { get value () { return globalThis.__net } }'),
    '/common/modules/seasonal/settings.js': stub('export const getSeasonalSettings = () => ({})'),
    '/common/modules/seasonal/grab/ownNumbers.js': stub('export const startOwnNumbers = () => {}, knowNumbers = async () => {}'),
    '/common/modules/seasonal/grab/client.js': stub('export const grabShow = (o) => globalThis.__grab(o)')
  }
  register(stub(`
  const stubs = ${JSON.stringify(stubs)}
  export async function resolve (specifier, context, next) {
    const resolved = await next(specifier, context)
    for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
    return resolved
  }`))
  const kept = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)) } } })
  const stored = () => JSON.parse(kept.get('shiro.bulkDownloadQueue') || '[]').map((j) => [j.anilistId, j.remaining])
  // The wait before a run goes on, ended by hand.
  const waits = []
  const realTimeout = globalThis.setTimeout
  globalThis.setTimeout = (fn, ms, ...rest) => (ms >= 10_000 ? (waits.push(fn), { unref () {} }) : realTimeout(fn, ms, ...rest))
  const until = async (done) => { for (let i = 0; i < 400 && !done(); i++) await new Promise((resolve) => realTimeout(resolve, 5)) }
  const grabbed = []
  const took = { ok: true, enqueued: 1, matched: 1, group: 'Group' }
  const missed = (reason) => ({ ok: true, enqueued: 0, matched: 0, reason, picker: { anilistId: 7, episode: 1, reason } })
  globalThis.__net = 'online'
  const { startBulkDownloadJob, resumePendingBulkJobs, cancelBulkDownloadJob, bulkDownloadJobs } = await import('./bulkQueue.js')

  // Found again after a restart with no connection: nothing is asked and no episode is dropped; the run goes on once it is back.
  kept.set('shiro.bulkDownloadQueue', JSON.stringify([{ id: 'a', anilistId: 7, episodes: [1, 2, 3], remaining: [2, 3], total: 3, done: 1, enqueued: 1, lockedGroup: 'Group', sizeOverride: null }]))
  globalThis.__net = 'offline'
  globalThis.__grab = async (o) => { grabbed.push(o.episode); return globalThis.__net === 'offline' ? missed('index_unavailable') : took }
  resumePendingBulkJobs()
  await until(() => waits.length)
  assert.deepEqual([grabbed, stored()], [[], [[7, [2, 3]]]])
  globalThis.__net = 'online'
  waits.shift()()
  await until(() => !stored().length)
  assert.deepEqual([grabbed, stored()], [[2, 3], []])

  // The search does not answer: the episode stays first in line. An answer that there is nothing moves on to the next episode.
  grabbed.length = 0
  const answers = [missed('index_busy'), missed('no_result'), took]
  globalThis.__grab = async (o) => { grabbed.push(o.episode); return answers.shift() }
  const held = await startBulkDownloadJob({ anilistId: 7, episodes: [1, 2] })
  assert.deepEqual([held.ok, held.picker.reason, stored()], [false, 'index_busy', [[7, [1, 2]]]])
  /** How many episodes the Downloads drawer says were not available, each time the list changed. */
  const failures = []
  const watching = bulkDownloadJobs.subscribe((jobs) => { if (jobs[0]) failures.push(jobs[0].failed) })
  waits.shift()()
  await until(() => !stored().length)
  watching()
  assert.deepEqual(grabbed, [1, 1, 2])
  assert.equal(failures.at(-1), 1, 'the episode nothing was found for is counted, the one only asked again is not')

  // The download engine is not up yet (right after a start): the episode stays first in line.
  grabbed.length = 0
  const starts = [{ ...missed('enqueue_failed'), engineAway: true }, took]
  globalThis.__grab = async (o) => { grabbed.push(o.episode); return starts.shift() }
  assert.equal((await startBulkDownloadJob({ anilistId: 7, episodes: [1] })).ok, false)
  assert.deepEqual(stored(), [[7, [1]]])
  waits.shift()()
  await until(() => !stored().length)
  assert.deepEqual(grabbed, [1, 1])

  // A second run for the same show, while the first goes on, takes nothing from it and asks for no episode twice.
  grabbed.length = 0
  let release
  const first = new Promise((resolve) => { release = resolve })
  globalThis.__grab = async (o) => { grabbed.push(o.episode); if (o.episode === 1) await first; return took }
  const one = startBulkDownloadJob({ anilistId: 7, episodes: [1, 2, 3] })
  await until(() => grabbed.length)
  const two = startBulkDownloadJob({ anilistId: 7, episodes: [3, 4] })
  release()
  await Promise.all([one, two])
  assert.deepEqual([grabbed, stored()], [[1, 2, 3, 4], []])

  // Cancelled while it waits: it does not start again.
  grabbed.length = 0
  globalThis.__grab = async (o) => { grabbed.push(o.episode); return missed('index_unavailable') }
  await startBulkDownloadJob({ anilistId: 7, episodes: [1] })
  cancelBulkDownloadJob(bulkDownloadJobs.value[0].id)
  waits.shift()()
  await new Promise((resolve) => realTimeout(resolve, 30))
  assert.deepEqual([grabbed, stored()], [[1], []])

  // An episode whose check breaks every time does not hold the run for good.
  grabbed.length = 0
  waits.length = 0
  globalThis.__grab = async (o) => { grabbed.push(o.episode); return o.episode === 1 ? { ok: false, error: 'broke', enqueued: 0 } : took }
  await startBulkDownloadJob({ anilistId: 7, episodes: [1, 2] })
  while (stored().length) {
    await until(() => waits.length)
    assert.ok(waits.length, 'it is asked for again')
    const tries = grabbed.length
    waits.shift()()
    await until(() => (waits.length || !stored().length) && grabbed.length > tries)
  }
  assert.deepEqual(grabbed, [1, 1, 1, 1, 1, 2])

  // The viewer closes the question about where downloads go (or mobile data): the whole run ends there. A new run asks afresh.
  grabbed.length = 0
  waits.length = 0
  const closes = [took, { ok: true, cancelled: true, enqueued: 0, matched: 0 }]
  globalThis.__grab = async (o) => { grabbed.push(o.episode); return closes.shift() || took }
  const closed = await startBulkDownloadJob({ anilistId: 7, episodes: [1, 2, 3, 4] })
  assert.deepEqual([grabbed, stored(), waits.length], [[1, 2], [], 0])
  assert.deepEqual([closed.cancelled, closed.enqueued], [true, 1])
  await startBulkDownloadJob({ anilistId: 7, episodes: [2, 3] })
  assert.deepEqual(grabbed, [1, 2, 2, 3])
  globalThis.setTimeout = realTimeout
}

console.log('bulkConfirm selftest: ok')
