// The app stops downloading and sharing a release its site removed (removedRelease.js; security audit 2026-11-11, row 6), and the
// server's change file reaches that through the app's own reader (releaseIndexEvents.js).
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/removedRelease.selftest.mjs
import assert from 'node:assert/strict'
import { removedRelease, removedReleaseNotice, createRemovedReleaseWatch, storedHandled } from './removedRelease.js'
import { connectReleaseIndexEvents } from './releaseIndexEvents.js'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const C = 'c'.repeat(40)
// The server's entry, as held-replay publishes it (index test/release-removed-event.test.mjs).
const entry = (kind, btih, site = 'nyaa', id = 1) => ({ id, at: '2026-11-11T20:00:00.000Z', kind, anilistId: 21, episode: 5, btih, site })

/** A watch over two held downloads that records what it did. */
function fixture (handled) {
  const paused = []
  const told = []
  const watch = createRemovedReleaseWatch({
    held: () => [{ infoHash: A, name: '[Group] Show - 05 (1080p)' }, { infoHash: B.toUpperCase(), name: '[Other] Film' }],
    pause: (hash) => { paused.push(hash) },
    tell: (notice) => { told.push(notice) },
    ...(handled ? { handled } : {})
  })
  return { watch, paused, told }
}

await ok("the server's entry is read; anything else is not a removal", () => {
  assert.deepEqual(removedRelease(entry('release-removed', A)), { btih: A, site: 'nyaa', restored: false })
  assert.deepEqual(removedRelease(entry('release-restored', A.toUpperCase(), 'sukebei')), { btih: A, site: 'sukebei', restored: true })
  for (const event of [entry('answer-changed', A), { id: 2, anilistId: 1, episode: 1, release: { btih: A } }, entry('release-removed', 'not a hash'), entry('release-removed', ''), null, undefined, {}]) {
    assert.equal(removedRelease(event), null)
  }
})

await ok('a held download whose release was removed is stopped once, and the viewer is told in one plain line', async () => {
  const { watch, paused, told } = fixture()
  assert.equal(await watch.onRemoved(removedRelease(entry('release-removed', A))), 'stopped')
  assert.deepEqual(paused, [A])
  assert.equal(told.length, 1)
  assert.equal(told[0].title, 'A download was stopped')
  assert.equal(told[0].description, '[Group] Show - 05 (1080p) was removed from Nyaa, so Shiru stopped downloading and sharing it. Its files are still on your disk; you can resume it from Downloads.')
  // A pack served for twelve episodes gives twelve entries with the same fingerprint: still one stop, one line.
  assert.equal(await watch.onRemoved(removedRelease(entry('release-removed', A, 'nyaa', 2))), 'already')
  assert.deepEqual(paused, [A])
  assert.equal(told.length, 1)
  // The held list writes its hash in capitals; the entry's is lower case.
  assert.equal(await watch.onRemoved(removedRelease(entry('release-removed', B, 'sukebei'))), 'stopped')
  assert.match(told[1].description, /^\[Other\] Film was removed from Sukebei, /)
})

await ok('a removed release the app does not hold changes nothing; a restored one is not resumed by itself and counts anew later', async () => {
  const { watch, paused, told } = fixture()
  assert.equal(await watch.onRemoved(removedRelease(entry('release-removed', C))), 'not-held')
  assert.deepEqual([paused, told], [[], []])
  await watch.onRemoved(removedRelease(entry('release-removed', A)))
  assert.equal(await watch.onRemoved(removedRelease(entry('release-restored', A))), 'restored')
  assert.deepEqual(paused, [A], 'nothing is resumed')
  assert.equal(await watch.onRemoved(removedRelease(entry('release-removed', A))), 'stopped', 'removed again later: stopped again')
  assert.equal(await watch.onRemoved(null), 'ignored')
})

await ok('an app that was closed catches up through the existence check: only a confirmed removal stops a download', async () => {
  const { watch, paused } = fixture()
  const asked = []
  const answers = { [A]: { status: 'deleted' }, [B]: { status: 'present' } }
  const result = await watch.checkHeld({ existence: async (btih, maxAge) => { asked.push([btih, maxAge]); return answers[btih] } })
  assert.deepEqual(result, { asked: 2, stopped: 1 })
  assert.deepEqual(asked, [[A, 86_400], [B, 86_400]], 'each held download once, with a day-old answer accepted')
  assert.deepEqual(paused, [A])
  // No answer, an unknown status, a failing check: nothing is stopped (owner 2026-11-05: unknown is not a refusal).
  for (const existence of [async () => null, async () => ({ status: null }), async () => { throw new Error('offline') }]) {
    const quiet = fixture()
    assert.deepEqual(await quiet.watch.checkHeld({ existence }), { asked: 2, stopped: 0 })
    assert.deepEqual(quiet.paused, [])
  }
  const capped = fixture()
  assert.equal((await capped.watch.checkHeld({ existence: async () => null, limit: 1 })).asked, 1)
})

await ok('a download the viewer resumed is not stopped again after a restart', async () => {
  const store = new Map()
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value) } }
  const first = fixture(storedHandled(storage))
  await first.watch.onRemoved({ btih: A, site: 'nyaa' })
  assert.deepEqual(first.paused, [A])
  // The app starts again; the viewer has resumed the download; the daily check still hears 'deleted'.
  const second = fixture(storedHandled(storage))
  assert.deepEqual(await second.watch.checkHeld({ existence: async () => ({ status: 'deleted' }) }), { asked: 1, stopped: 1 }, 'only the other download is asked about and stopped')
  assert.deepEqual(second.paused, [B])
  // A broken or missing storage is no failure: remembered for this run.
  const broken = storedHandled({ getItem: () => 'not json', setItem: () => { throw new Error('full') } })
  broken.add(A)
  assert.equal(broken.has(A), true)
  assert.equal(storedHandled(null).has(A), false)
})

await ok("the change file's reader hands a removal on, and never takes it for a new release", async () => {
  const body = { lastId: 3, events: [entry('release-removed', A, 'nyaa', 1), entry('answer-changed', A, 'nyaa', 2), entry('release-restored', B, 'nyaa', 3)] }
  const removed = []
  const woke = []
  let reads = 0
  const sub = connectReleaseIndexEvents({
    url: 'https://index.test/latest.json',
    fetch: async () => { reads++; return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }) },
    wake: (t) => { woke.push(t) },
    removed: (r) => { removed.push(r) },
    intervalMs: 3_600_000
  })
  for (let i = 0; i < 200 && removed.length < 2; i++) await new Promise((resolve) => setTimeout(resolve, 5))
  sub.close()
  assert.ok(reads >= 1)
  assert.deepEqual(removed, [{ btih: A, site: 'nyaa', restored: false }, { btih: B, site: 'nyaa', restored: true }])
  assert.deepEqual(woke, [{ anilistId: 21, episode: 5, kind: 'answer-changed' }], 'only the answer-changed entry wakes its episode')
  assert.deepEqual(sub.store.rowsFor({ anilistId: 21, nextEpisode: 5 }), [], 'a removal is no lead')
})

console.log(`removedRelease selftest: ${passed} passed`)
