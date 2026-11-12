// The app stops downloading and sharing a release its site removed (removedRelease.js; security audit 2026-11-11, row 6), and the
// server's change file reaches that through the app's own reader (releaseIndexEvents.js).
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/removedRelease.selftest.mjs
import assert from 'node:assert/strict'
import { removedRelease, removedReleaseNotice, createRemovedReleaseWatch, storedHandled, storedPlace, pauseAndSee, CHECK_ROUND, NO_ANSWER_STOP } from './removedRelease.js'
import { connectReleaseIndexEvents } from './releaseIndexEvents.js'
import { createReleaseIndexClient } from './releaseIndexClient.js'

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
  assert.deepEqual(result, { asked: 2, stopped: 1, left: 0 })
  assert.deepEqual(asked, [[A, 86_400], [B, 86_400]], 'each held download once, with a day-old answer accepted')
  assert.deepEqual(paused, [A])
  // No answer, an unknown status, a failing check: nothing is stopped (owner 2026-11-05: unknown is not a refusal).
  for (const [existence, left] of [[async () => null, 0], [async () => ({ status: null }), 0], [async () => { throw new Error('offline') }, 2]]) {
    const quiet = fixture()
    assert.deepEqual(await quiet.watch.checkHeld({ existence }), { asked: 2, stopped: 0, left })
    assert.deepEqual(quiet.paused, [])
  }
})

// Owner 2026-11-11: "doing anything as final is scary". Security audit 2026-11-12: the check asked about the first 50 held
// downloads and never the rest, and a release was remembered as stopped before its pause was tried.
const H = (i) => i.toString(16).padStart(40, '0')

await ok('the catch-up check asks about every held download, 50 and then a rest, the ones not known as trusted first', async () => {
  const held = Array.from({ length: 120 }, (_, i) => ({ infoHash: H(i + 1), name: `d${i + 1}`, ...(i < 30 ? { trusted: true } : {}) }))
  const paused = []
  const asked = []
  let rests = 0
  const watch = createRemovedReleaseWatch({ held: () => held, pause: (hash) => { paused.push(hash) }, tell: () => {} })
  const result = await watch.checkHeld({
    existence: async (btih) => { asked.push(btih); return { status: btih === H(120) || btih === H(7) ? 'deleted' : 'present' } },
    rest: () => { rests++ },
    isTrusted: (btih) => btih === H(31)
  })
  assert.deepEqual(result, { asked: 120, stopped: 2, left: 0 })
  assert.equal(new Set(asked).size, 120, 'each one once')
  assert.equal(rests, Math.ceil(120 / CHECK_ROUND) - 1, 'a rest after each full round, none after the last')
  assert.equal(asked.indexOf(H(32)), 0, 'the first one asked about is not known as trusted')
  assert.deepEqual(asked.slice(-31).sort(), [...held.slice(0, 30).map((entry) => entry.infoHash), H(31)].sort(), 'the trusted ones come last')
  assert.deepEqual(paused.sort(), [H(7), H(120)].sort(), 'a removed one is stopped wherever it stands in the list')
})

await ok('a check the server stops answering ends early and the next one goes on after the last answer', async () => {
  const held = Array.from({ length: 20 }, (_, i) => ({ infoHash: H(i + 1), name: `d${i + 1}` }))
  const store = new Map()
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value) } }
  const paused = []
  const make = () => createRemovedReleaseWatch({ held: () => held, pause: (hash) => { paused.push(hash) }, tell: () => {}, place: storedPlace(storage) })
  let asked = []
  // The server answers for the first 4, then not at all.
  const first = await make().checkHeld({ existence: async (btih) => { asked.push(btih); if (asked.length > 4) throw new Error('offline'); return { status: 'present' } } })
  assert.deepEqual(first, { asked: 4 + NO_ANSWER_STOP, stopped: 0, left: 16 }, 'no answer is not an answer: those are left for the next check')
  assert.deepEqual(paused, [])
  // The app starts again (a new watch over the same storage): the check goes on with the fifth.
  asked = []
  const second = await make().checkHeld({ existence: async (btih) => { asked.push(btih); return { status: btih === H(20) ? 'deleted' : 'present' } } })
  assert.equal(asked[0], H(5), 'after the last one that got an answer')
  assert.deepEqual(second, { asked: 20, stopped: 1, left: 0 }, 'and still asks about all of them')
  assert.deepEqual(paused, [H(20)])
  // A check that asked about all starts the next one from the top.
  asked = []
  await make().checkHeld({ existence: async (btih) => { asked.push(btih); return null } })
  assert.equal(asked[0], H(1))
  // A server that knows nothing of a download has answered: nothing is left over, nothing is stopped.
  assert.deepEqual(await make().checkHeld({ existence: async () => null }), { asked: 20, stopped: 0, left: 0 })
})

await ok('a release is remembered as stopped only once its pause happened', async () => {
  for (const failing of [async () => { throw new Error('engine busy') }, async () => false]) {
    const told = []
    const handled = new Set()
    let calls = 0
    const watch = createRemovedReleaseWatch({
      held: () => [{ infoHash: A, name: 'Fake' }],
      pause: async () => { calls++; return calls === 1 ? failing() : undefined },
      tell: (notice) => { told.push(notice) },
      handled
    })
    assert.equal(await watch.onRemoved({ btih: A, site: 'nyaa' }), 'not-stopped')
    assert.equal(handled.has(A), false, 'not remembered: it is still running')
    assert.deepEqual(told, [], 'and the viewer is not told it was stopped')
    // The daily check hears 'deleted' again and tries the pause again.
    assert.deepEqual(await watch.checkHeld({ existence: async () => ({ status: 'deleted' }) }), { asked: 1, stopped: 1, left: 0 })
    assert.equal(handled.has(A), true)
    assert.equal(told.length, 1)
    assert.equal(calls, 2)
  }
  // A check whose pause did not happen says so: the next check comes soon.
  const stuck = createRemovedReleaseWatch({ held: () => [{ infoHash: A, name: 'Fake' }], pause: async () => false, tell: () => {} })
  assert.deepEqual(await stuck.checkHeld({ existence: async () => ({ status: 'deleted' }) }), { asked: 1, stopped: 0, left: 1 })
  // An announcement and a check at the same moment stop a download once.
  let pauses = 0
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const told = []
  const twice = createRemovedReleaseWatch({ held: () => [{ infoHash: A, name: 'Fake' }], pause: async () => { pauses++; await gate }, tell: (notice) => { told.push(notice) } })
  const one = twice.onRemoved({ btih: A, site: 'nyaa' })
  const two = twice.onRemoved({ btih: A, site: 'nyaa' })
  release()
  assert.deepEqual([await one, await two], ['stopped', 'already'])
  assert.equal(pauses, 1)
  assert.equal(told.length, 1)
})

await ok('the pause is seen in the lists: a download they still show running was not stopped', async () => {
  // The engine pauses it after a moment: the lists show it paused on the third look.
  let looks = 0
  let asks = 0
  assert.equal(await pauseAndSee({ ask: () => { asks++ }, running: () => ++looks < 3, sleep: async () => {} }), true)
  assert.equal(asks, 1)
  // It never does: false after the wait, and the release is not remembered as stopped.
  const waits = []
  assert.equal(await pauseAndSee({ ask: () => {}, running: () => true, waitMs: 1000, stepMs: 250, sleep: async (ms) => { waits.push(ms) } }), false)
  assert.deepEqual(waits, [250, 250, 250, 250])
  const handled = new Set()
  const watch = createRemovedReleaseWatch({ held: () => [{ infoHash: A, name: 'Fake' }], pause: () => pauseAndSee({ ask: () => {}, running: () => true, waitMs: 0, sleep: async () => {} }), tell: () => {}, handled })
  assert.equal(await watch.onRemoved({ btih: A, site: 'nyaa' }), 'not-stopped')
  assert.equal(handled.has(A), false)
})

await ok('the server\'s own "not served" and no answer at all are told apart when asked to be', async () => {
  const answers = { [A]: () => new Response(JSON.stringify({ nyaa: 5, status: 'deleted' }), { status: 200 }), [B]: () => new Response('', { status: 404 }), [C]: () => new Response('', { status: 503 }) }
  const client = createReleaseIndexClient({ base: 'https://index.test', fetch: async (url) => { const hash = String(url).split('/releases/')[1]?.slice(0, 40); if (!answers[hash]) throw new Error('no connection'); return answers[hash]() } })
  const D = 'd'.repeat(40)
  assert.equal((await client.existence(A, 86_400, { unreached: 'throw' })).status, 'deleted')
  assert.equal(await client.existence(B, 86_400, { unreached: 'throw' }), null, 'not served: an answer')
  await assert.rejects(client.existence(C, 86_400, { unreached: 'throw' }), 'the server failing is no answer')
  await assert.rejects(client.existence(D, 86_400, { unreached: 'throw' }), 'no connection is no answer')
  // Everyone else's question is unchanged: null, never a rejection.
  assert.equal(await client.existence(C), null)
  assert.equal(await client.existence(D), null)
})

await ok('a download the viewer resumed is not stopped again after a restart', async () => {
  const store = new Map()
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value) } }
  const first = fixture(storedHandled(storage))
  await first.watch.onRemoved({ btih: A, site: 'nyaa' })
  assert.deepEqual(first.paused, [A])
  // The app starts again; the viewer has resumed the download; the daily check still hears 'deleted'.
  const second = fixture(storedHandled(storage))
  assert.deepEqual(await second.watch.checkHeld({ existence: async () => ({ status: 'deleted' }) }), { asked: 1, stopped: 1, left: 0 }, 'only the other download is asked about and stopped')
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
