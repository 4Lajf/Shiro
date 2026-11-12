// After a restart no downloaded episode has the engine's word that its file is that episode: the word lives only while the app
// runs. AutoGrab's tracker then marked every downloaded, unwatched episode "Downloaded, but it may not be this episode" at its first
// look, and the next check handed the release over again (audit row A18, measured 2026-11-12). Now the tracker asks the engine to
// read the file from the disk first (client/lib/diskProof.js) and leaves the record alone until it answers.
// The engine's side is scripts/download-engine-selftest.mjs "restart-confirms-file-on-disk".
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/disk-proof-ask-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const watchdog = setTimeout(() => { console.error('disk-proof-ask-selftest: hung'); process.exit(3) }, 120_000)
const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/torrent.js': stub('const s = globalThis.__stores; export const stagingTorrents = s.staging, seedingTorrents = s.seeding, completedTorrents = s.completed, loadedTorrent = s.loaded, loadingSession = s.loading, awayTorrents = s.away; export const pause = async () => {}; export const proveOnDisk = (hash, id, episode) => { globalThis.__asked.push(episode + "@" + hash.slice(0, 1)); return globalThis.__engineListens }'),
  '/common/modules/networking.js': stub('export const status = globalThis.__stores.network'),
  // The engine's word, as the app holds it while it runs: after a restart there is none.
  '/common/modules/seasonal/grab/enqueue.js': stub('export async function isAlreadyLocal (id, episode) { return globalThis.__proven.has(episode) }'),
  '/common/modules/seasonal/grab/localDisk.js': stub('export function scheduleLocalDiskScan () { globalThis.__scans++ }')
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
globalThis.__asked = []
globalThis.__proven = new Set()
globalThis.__scans = 0
globalThis.__engineListens = true

const rows = new Map()
const writes = []
let looks = 0
globalThis.window = globalThis
globalThis.seasonal = {
  getQueue: async () => { looks++; return [...rows.values()].map((r) => ({ ...r })) },
  upsertGrab: async (ev) => { writes.push(`${ev.episode}:${ev.status}`); rows.set(`${ev.anilistId}:${ev.episode}`, { ...ev }) },
  dismissGrab: async ({ anilistId, episode }) => { writes.push(`${episode}:dropped`); rows.delete(`${anilistId}:${episode}`) }
}

const { startStatusBridge, requestStatusBridgeSync, diskProofAnswered } = await import('../common/modules/seasonal/grab/statusBridge.js')
const { createDiskProofAsks, diskProofKey, DISK_PROOF_WAIT_MS, DISK_PROOF_AGAIN_MS, DISK_PROOF_MAX_YES } = await import('../common/modules/seasonal/grab/diskProofAsks.js')
const until = async (ok, what) => {
  for (let i = 0; !ok(); i++) {
    if (i >= 12_000) throw new Error(`never happened: ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
/** Two looks of the tracker that began after this call, and the short wait a look makes for a download that just finished. */
const settle = async () => {
  const before = looks
  requestStatusBridgeSync()
  await until(() => looks > before, 'the tracker looks at the lists')
  requestStatusBridgeSync()
  await until(() => looks > before + 1, 'that look ended and the next one began')
  await new Promise((resolve) => setTimeout(resolve, 450))
}
const SHARED = 'a'.repeat(40)
const FINISHED = 'b'.repeat(40)
const old = Date.now() - 60 * 60_000
const record = (episode, hash, status, more = {}) => rows.set(`1:${episode}`, { anilistId: 1, episode, hash, status, updatedAt: old, ...more })
const answer = (episode, hash, proven) => diskProofAnswered({ infoHash: hash, targetMediaId: 1, targetEpisode: episode, proven })

// A new run of the app: two downloaded episodes, their downloads in the lists (one shared, one in the finished list), no word
// from the engine yet.
record(1, SHARED, 'ready')
record(2, FINISHED, 'ready')
stores.seeding.value = [{ infoHash: SHARED, progress: 1, done: true }]
stores.completed.value = [{ infoHash: FINISHED, progress: 1, incomplete: false }]
await startStatusBridge({})
await settle()
await settle()
assert.deepEqual(globalThis.__asked.sort(), ['1@a', '2@b'], 'the engine is asked once for each downloaded episode, however often the tracker looks')
assert.deepEqual(writes, [], 'and no record is touched while it reads')
assert.equal(rows.get('1:1').status, 'ready')
console.log('  ok after a restart a downloaded episode keeps its record while the engine reads its file')

// The engine confirms episode 1 (its proof arrives first, then the yes) and cannot confirm episode 2.
globalThis.__proven.add(1)
answer(1, SHARED, true)
answer(2, FINISHED, false)
await settle()
assert.equal(rows.get('1:1').status, 'ready', 'a confirmed episode stays downloaded')
assert.equal(`${rows.get('1:2').status}/${rows.get('1:2').reason}`, 'failed/delivery_unverified', 'one the engine could not confirm is marked as before')
assert.equal(globalThis.__scans, 1, 'the "on disk" marks are read again after a yes')
assert.deepEqual(globalThis.__asked.length, 2, 'a no is not asked about again')
console.log('  ok a yes keeps the episode downloaded, a no marks it as before')

// An episode marked that way by an earlier version gets its mark back once the engine confirms its file.
record(3, SHARED, 'failed', { reason: 'delivery_unverified', detail: { cause: 'delivery_unverified' } })
await settle()
assert.ok(globalThis.__asked.includes('3@a'), 'an episode marked "may not be this episode" is asked about too')
assert.equal(rows.get('1:3').status, 'failed', 'and stays as it is until the answer')
globalThis.__proven.add(3)
answer(3, SHARED, true)
await settle()
assert.equal(rows.get('1:3').status, 'ready', 'confirmed: it counts as downloaded again')
console.log('  ok an episode that lost its mark at an earlier start gets it back')

// An answer nobody asked for changes nothing.
const before = writes.length
answer(9, SHARED, false)
await settle()
assert.equal(writes.length, before)

// Where the engine cannot be asked, an unproven episode is marked at once, as it always was.
globalThis.__engineListens = false
record(4, SHARED, 'ready')
await settle()
assert.equal(`${rows.get('1:4').status}/${rows.get('1:4').reason}`, 'failed/delivery_unverified')
console.log('  ok with no engine to ask, nothing waits')

// The questions themselves: one at a time, an unanswered one ends as a no, a yes that left no proof is asked again a few times.
{
  const asks = createDiskProofAsks()
  const key = diskProofKey({ anilistId: 1, episode: 5 }, SHARED.toUpperCase())
  assert.equal(key, diskProofKey({ anilistId: '1', episode: '5' }, SHARED), 'a hash in capitals and numbers as text are the same question')
  assert.equal(asks.next(key, 0), 'ask')
  asks.asked(key, 0)
  assert.equal(asks.next(key, DISK_PROOF_WAIT_MS - 1), 'wait')
  assert.equal(asks.next(key, DISK_PROOF_WAIT_MS), 'no', 'an engine that never answers is not waited for')
  let askedAt = DISK_PROOF_WAIT_MS
  asks.asked(key, askedAt)
  for (let yes = 1; yes <= DISK_PROOF_MAX_YES; yes++) {
    assert.equal(asks.answered(key, true), true)
    assert.equal(asks.answered(key, false), false, 'a second answer to one question is not taken')
    if (yes === DISK_PROOF_MAX_YES) {
      assert.equal(asks.next(key, askedAt + DISK_PROOF_AGAIN_MS), 'no', 'a yes that leaves no proof again and again ends as a no')
      break
    }
    assert.equal(asks.next(key, askedAt + DISK_PROOF_AGAIN_MS - 1), 'wait')
    assert.equal(asks.next(key, askedAt + DISK_PROOF_AGAIN_MS), 'ask', 'a yes whose proof is gone is asked again after a while')
    askedAt += DISK_PROOF_AGAIN_MS
    asks.asked(key, askedAt)
  }
  console.log('  ok the questions end: unanswered, or answered yes with no proof')
}

clearTimeout(watchdog)
console.log('disk-proof-ask-selftest: ok (a downloaded episode is confirmed from the disk before its record is touched)')
process.exit(0)
