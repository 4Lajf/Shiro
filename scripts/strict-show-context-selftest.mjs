// Strict benchmark in-process concurrency (SPEC-CONCURRENCY.md C1): per-show contexts.
//
// No network: real strict transports over a scripted fetch with per-request latency. Checks
// that the app path is untouched (no provider: module state as before), that the facades route
// every surface (window.seasonal, fetch, localStorage, settings, scoped caches) to the current
// show, that two shows interleaving on the event loop keep their own traces, request ids, caches
// and storage, that a shared in-flight answer resumes each waiter in its own show, and that once
// the scan forbids the standalone context every surface throws outside a show.
import assert from 'node:assert/strict'

const { scopedState, scopedStateInstalled } = await import('../common/modules/scopedState.js')
const relations = await import('../common/modules/seasonal/grab/relations.js')
const curated = await import('../common/modules/seasonal/grab/curatedSize.js')

let passed = 0
/** A valid relations snapshot whose only rule source is `id`. */
const relationsWith = (id) => relations.relationsReplaySnapshotFromText(`- ${id}|?|${id}:1 -> ${id + 1}|?|${id + 1}:1`)
const ok = (label) => { passed++; console.log(`  ok ${label}`) }

// ---------------------------------------------------------------- 1. the app path: no provider
{
  assert.equal(scopedStateInstalled(), false)
  const fallback = { mine: true }
  assert.equal(scopedState('anything', () => ({ other: true }), fallback), fallback, 'without a provider every lookup is the module state')
  const installed = relations.installRelationsSnapshotForReplay(relationsWith(101))
  assert.equal(installed.ok, true)
  assert.deepEqual(Object.keys(relations.snapshotRelationsForReplay().rules), ['101'], 'process-wide relations state, as before')
  relations.resetRelationsCacheForTest()
  assert.equal(relations.snapshotRelationsForReplay(), null)
  ok('no provider (the app): scoped modules keep one process-wide state, unchanged')
}

// ---------------------------------------------------------------- 2. facades over real transports
const {
  createStrictShowContext, currentStrictShow, forbidStandaloneStrictContext, installStrictShowFacades, runInStrictShow,
  strictShowContext, STRICT_SEASONAL_METHODS
} = await import('./strict-show-context.mjs')
const { createStrictAutoGrabTransport } = await import('../.local/scripts/strict-autograb-transport.mjs')
const { writable } = await import('simple-store-svelte')

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
/** nyaa RSS with one item named after the query, after a latency that depends on the query. */
const scriptedFetch = async (input) => {
  const url = new URL(String(input?.url || input))
  const q = url.searchParams.get('q') || url.pathname
  await sleep(q.includes('slow') ? 40 : 5)
  if (url.hostname === 'shared.example.test') return new Response('shared-answer', { status: 200 })
  const body = `<?xml version="1.0"?><rss xmlns:nyaa="https://nyaa.si/xmlns/nyaa" version="2.0"><channel>
<item><title>[G] ${q} - 01 [1080p].mkv</title><link>https://nyaa.si/download/1.torrent</link><guid>https://nyaa.si/view/1</guid>
<pubDate>Sun, 05 Apr 2026 00:00:00 -0000</pubDate><nyaa:seeders>5</nyaa:seeders><nyaa:leechers>0</nyaa:leechers><nyaa:downloads>0</nyaa:downloads>
<nyaa:infoHash>${'a'.repeat(40)}</nyaa:infoHash><nyaa:categoryId>1_2</nyaa:categoryId><nyaa:size>300.0 MiB</nyaa:size>
<nyaa:trusted>No</nyaa:trusted><nyaa:remake>No</nyaa:remake></item></channel></rss>`
  return new Response(body, { status: 200, headers: { 'content-type': 'application/rss+xml' } })
}
const storeInflight = new Map()
let runNumber = 0
const newTransport = () => createStrictAutoGrabTransport({ deterministic: true, fetchImpl: scriptedFetch, rawFetchImpl: scriptedFetch,
  storeInflight, nextRunNumber: () => ++runNumber })
const settings = writable({ adult: 'none' })
const standalone = createStrictShowContext({ id: 'standalone', transport: newTransport(), standalone: true })
globalThis.localStorage ??= { getItem: () => null, setItem () {}, removeItem () {}, clear () {} }
const fakeWindow = {}
installStrictShowFacades({ windowTarget: fakeWindow, settingsStore: settings, standaloneContext: standalone })
assert.throws(() => installStrictShowFacades({ windowTarget: fakeWindow, settingsStore: settings, standaloneContext: standalone }), /installed/)
assert.deepEqual(Object.keys(fakeWindow.seasonal), STRICT_SEASONAL_METHODS)
assert.ok(Object.isFrozen(fakeWindow.seasonal), 'bridge.js captures this object once: it is never replaced')
ok('facades install once; window.seasonal is one frozen object')

// The standalone context is the process as before.
assert.equal(currentStrictShow('x'), standalone)
assert.equal(settings.value.adult, 'none')

/** One show: a cascade run with two searches, storage, settings and a scoped cache, interleaved with the other show. */
async function show (name, query, relationId) {
  const ctx = createStrictShowContext({ id: name, transport: newTransport(), appSettings: { adult: name } })
  return runInStrictShow(ctx, async () => {
    assert.throws(() => runInStrictShow(createStrictShowContext({ id: 'inner', transport: newTransport() }), () => 1), /nested/)
    const runId = currentStrictShow('t').transport.beginRun({ targetId: name })
    globalThis.localStorage.setItem('k', name)
    assert.equal(relations.installRelationsSnapshotForReplay(relationsWith(relationId)).ok, true)
    curated.installCuratedSizeCacheSnapshotForReplay({ version: curated.CURATED_SIZE_REPLAY_SNAPSHOT_VERSION, entries: [] })
    const first = await fakeWindow.seasonal.searchNyaa(`${query} one`, {})
    await sleep(query.includes('slow') ? 0 : 30)
    const second = await fakeWindow.seasonal.searchNyaa(`${query} two`, {})
    // The traced global fetch records into this show's run.
    await (await globalThis.fetch('https://raw.githubusercontent.com/erengy/anime-relations/master/anime-relations.txt')).text().catch(() => '')
    assert.equal(strictShowContext().id, name, 'continuations stay in their own show')
    assert.equal(globalThis.localStorage.getItem('k'), name, 'own localStorage')
    assert.equal(settings.value.adult, name, 'own settings value')
    assert.deepEqual(Object.keys(relations.snapshotRelationsForReplay().rules), [String(relationId)], 'own relations graph')
    const trace = await currentStrictShow('t').transport.endRun(runId)
    return { first, second, trace }
  })
}
{
  const [a, b] = await Promise.all([show('show-a', 'alpha slow', 201), show('show-b', 'beta', 301)])
  for (const [result, query] of [[a, 'alpha slow'], [b, 'beta']]) {
    assert.ok(result.first.items.every(item => item.title.includes(`${query} one`)), 'answers go to the show that asked')
    assert.ok(result.second.items.every(item => item.title.includes(`${query} two`)))
    const searches = result.trace.requests.filter(request => request.transportMethod === 'searchNyaa')
    assert.equal(searches.length, 2)
    assert.ok(searches.every(request => decodeURIComponent(request.url).replace(/\+/g, ' ').includes(query)), 'a trace holds only its own show\'s requests')
    assert.deepEqual(result.trace.requests.map(request => request.id), result.trace.requests.map((_r, index) => index + 1), 'request ids are per show')
  }
  assert.notEqual(a.trace.runId, b.trace.runId, 'run ids stay unique across show transports')
  assert.equal(settings.value.adult, 'none', 'the standalone settings value is untouched')
  ok('two interleaved shows: own transport run, trace, request ids, storage, settings and relations graph')
}

// A promise settled in one show resumes a waiter in its own show.
{
  let release
  const gate = new Promise(resolve => { release = resolve })
  const waiter = runInStrictShow(createStrictShowContext({ id: 'waiter', transport: newTransport() }), async () => {
    await gate
    return strictShowContext().id
  })
  await runInStrictShow(createStrictShowContext({ id: 'releaser', transport: newTransport() }), async () => { release() })
  assert.equal(await waiter, 'waiter')
  ok('a continuation resumed by another show stays in its own')
}

// ---------------------------------------------------------------- 3. the scan forbids the standalone context
forbidStandaloneStrictContext()
assert.throws(() => fakeWindow.seasonal.searchNyaa('x', {}), /strict_context_missing:seasonal/)
assert.throws(() => globalThis.fetch('https://example.test/'), /strict_context_missing:fetch/)
assert.throws(() => globalThis.localStorage.getItem('k'), /strict_context_missing:localStorage/)
assert.throws(() => settings.value, /strict_context_missing:settings/)
assert.throws(() => relations.snapshotRelationsForReplay(), /strict_context_missing:state:relations/)
assert.throws(() => curated.snapshotCuratedSizeCacheForReplay(), /strict_context_missing:state:curated_size/)
assert.throws(() => runInStrictShow(standalone, () => 1), /strict_context_invalid/)
ok('outside a show, every surface throws strict_context_missing once the scan has started')

console.log(`strict show context self-test passed (${passed} checks)`)
