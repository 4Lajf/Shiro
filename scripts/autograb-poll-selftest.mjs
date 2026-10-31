/**
 * One AutoGrab poll end to end (client.js `checkNow`) on a failing, then recovering nyaa.si.
 *
 * - A poll whose nyaa searches still fail after their retries writes one 'failed' grab with
 *   reason `nyaa_unavailable`, enqueues nothing (though Anime Tosho had a pickable row), never
 *   asks cache.animetosho.net, and leaves the episode unclaimed, so the next poll reruns it.
 * - The next poll, with nyaa answering on a retry, enqueues exactly what a first-try poll does.
 *
 * No network: Electron's `net` is scripted, the IPC surface is a fake ledger, and the modules
 * that reach the library, AniList or the torrent client (workQueue, listTargets, Helper,
 * enqueue) are stubbed through a resolve hook. IndexedDB is fake-indexeddb.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/autograb-poll-selftest.mjs
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const electronStub = stub(`
import { EventEmitter } from 'node:events'
export const requests = []
export const net = {
  request: (opts) => {
    requests.push(opts.url)
    const req = new EventEmitter()
    req.setHeader = () => {}
    req.abort = () => { req.aborted = true }
    req.end = () => setImmediate(() => {
      const answer = globalThis.__pollNet(opts.url)
      if (answer.hang) return
      if (answer.error) { req.emit('error', new Error(answer.error)); return }
      const res = new EventEmitter()
      res.statusCode = answer.status
      res.headers = answer.headers || {}
      req.emit('response', res)
      setImmediate(() => { if (answer.body != null) res.emit('data', Buffer.from(answer.body)); res.emit('end') })
    })
    return req
  }
}
export const ipcMain = { handle () {}, on () {} }
export const app = { getPath: () => '.' }
export default { net, ipcMain, app }
`)
const stubs = {
  '/common/modules/seasonal/grab/workQueue.js': stub(`
export async function buildGrabWorkQueue () { return (globalThis.__pollTargets || []).map(t => ({ ...t })) }
export function collectMediaTitles () { return [] }`),
  '/common/modules/seasonal/listTargets.js': stub(`
export async function getSeasonalListEntries () { return [] }
export async function getListLedgerMedia () { return [] }`),
  '/common/modules/providers/helper.js': stub('export default class Helper { static isAuthorized () { return true } }'),
  '/common/modules/seasonal/grab/enqueue.js': stub(`
export async function enqueueCandidate (args) { (globalThis.__enqueued ||= []).push(args); return { ok: true } }
export async function isAlreadyLocal () { return false }`)
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  if (specifier === 'electron') return { shortCircuit: true, url: ${JSON.stringify(electronStub)} }
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))
const untraced = []
globalThis.fetch = async (url) => { untraced.push(String(url)); throw new Error('autograb poll selftest: network disabled') }

const HASH_A = 'a'.repeat(40)
const HASH_B = 'b'.repeat(40)
const rssItem = ({ title, link, guid, hash, seeders = 0, trusted = 'No' }) => `<item>
<title>${title}</title><link>${link}</link><guid isPermaLink="true">${guid}</guid>
<pubDate>Thu, 30 Apr 2026 20:46:07 -0000</pubDate>
<nyaa:seeders>${seeders}</nyaa:seeders><nyaa:leechers>0</nyaa:leechers><nyaa:downloads>0</nyaa:downloads>
<nyaa:infoHash>${hash}</nyaa:infoHash><nyaa:categoryId>1_2</nyaa:categoryId>
<nyaa:category>Anime - English-translated</nyaa:category><nyaa:size>988.7 MiB</nyaa:size>
<nyaa:comments>0</nyaa:comments><nyaa:trusted>${trusted}</nyaa:trusted><nyaa:remake>No</nyaa:remake></item>`
const rss = (...items) => `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:atom="http://www.w3.org/2005/Atom" xmlns:nyaa="https://nyaa.si/xmlns/nyaa" version="2.0">
<channel><title>Nyaa</title><link>https://nyaa.si/</link>${items.join('\n')}</channel></rss>`
const NYAA_ROW = rssItem({ title: '[Group] Boundary Show - 01 (1080p)', link: 'https://nyaa.si/download/2104724.torrent',
  guid: 'https://nyaa.si/view/2104724', hash: HASH_A, seeders: 40, trusted: 'Yes' })
const CACHE_ROW = rssItem({ title: '[Group] Boundary Show - 01 (1080p)', link: 'https://storage.animetosho.net/nyaasi_archive/201/d94.torrent',
  guid: 'https://cache.animetosho.net/nyaasi/view/2104724', hash: HASH_A, seeders: 0 })
// A plausible, correct-looking Anime Tosho NEW row (by AniDB eid): what a partial pool would pick.
const AT_ROW = { title: '[SubsPlease] Boundary Show - 01 (1080p)', infoHash: HASH_B, link: `magnet:?xt=urn:btih:${HASH_B}`,
  guid: '417698', host: 'animetosho', seeders: 25, size: '1000000000', kind: 'torrent', trusted: true, episodeAddressed: true }
const TARGET = { anilistId: 4242, anidbEid: 7, anidbAid: 8, titles: ['Boundary Show'], rawSearchTitles: ['Boundary Show'],
  displayTitle: 'Boundary Show', cover: '', nextEpisode: 1, episodes: 12, latestAired: 12, seasonHint: 1, format: 'TV', resolution: '1080', duration: 24 }

// —— Fake ledger and IPC surface ——
const ledger = { grabs: {} }
const events = []
let atCalls = 0
const seasonal = {}
globalThis.window = globalThis
globalThis.seasonal = seasonal
globalThis.torrent = {
  inspectSeasonalCandidate: async ({ item }) => ({
    verification: { verdict: 'verified', conflicts: [], uncertainties: [] },
    preparedPayload: new Uint8Array([1]),
    fetchReason: null,
    manifest: { files: [{ path: `${item.title}.mkv`, name: `${item.title}.mkv`, length: 1_000_000_000 }] },
    deliverySelectedFileIndexes: [0]
  })
}
globalThis.__pollTargets = [TARGET]

const electron = await import(electronStub)
const nyaa = await import('../electron/src/main/seasonal/nyaa.js')
const { NYAA_GATE_POLICY, NYAA_UNAVAILABLE_REASON } = await import('../common/modules/seasonal/grab/nyaaRetry.js')
/** @param {(q: string, opts: any) => Promise<any[]>} fn */
const ipc = fn => async (q, opts) => {
  try { return { ok: true, items: await fn(q, opts) } } catch (error) { return { ok: false, items: [], error: String(error?.message || error) } }
}
Object.assign(seasonal, {
  searchNyaa: ipc(nyaa.searchNyaa),
  searchNyaaTop: ipc(nyaa.searchNyaaTop),
  searchNyaaFirstHit: async () => ({ ok: false, items: [], query: '' }),
  searchAnimetosho: async opts => { atCalls++; return { ok: true, items: opts?.eid ? [{ ...AT_ROW }] : [] } },
  searchNewznab: async () => ({ ok: false, items: [], error: 'off' }),
  nyaaExists: async () => ({ ok: true, status: 200, error: null }),
  // The Anime Tosho row names no nyaa listing of its own: its hash record names the nyaa torrent it was mirrored from (G1).
  toshoHashRecord: async () => ({ status: 200, json: JSON.stringify({ id: 1, info_hash: HASH_B, source: 'nyaa', nyaa_id: 2104725, nyaa_subdom: null }) }),
  ledgerFlags: async ({ anilistId, episode }) => {
    const ev = ledger.grabs[`${anilistId}:${episode}`]
    return { seenHash: false, claimedEpisode: !!ev && ['queued', 'downloading', 'ready'].includes(ev.status), declined: false, grabStatus: ev?.status || null,
      grabReason: ev?.reason || null, deadRetries: Number(ev?.deadRetries) || 0 }
  },
  upsertGrab: async (ev) => {
    events.push(structuredClone(ev))
    const key = `${ev.anilistId}:${ev.episode}`
    ledger.grabs[key] = { ...ledger.grabs[key], ...ev }
  },
  markSeen: async () => {},
  getQueue: async () => Object.values(ledger.grabs),
  pruneByProgress: async () => {},
  settingsUpdated: () => {},
  onQueueUpdated: () => () => {},
  getStatus: async () => ({}),
  getLedger: async () => ({ seenHashes: {}, seenGuids: {}, grabs: ledger.grabs })
})

await import('fake-indexeddb/auto')
const client = await import('../common/modules/seasonal/grab/client.js')
const { reasonInfo } = await import('../common/modules/seasonal/grab/reasons.js')

// The client's retry waits resolve at once and move its clock to when they would have woken.
const clock = { skew: 0, backoffs: [], now: () => Date.now() + clock.skew }
nyaa.setNyaaRetryDepsForTest({
  now: clock.now,
  random: () => 0.5,
  sleep: async (ms, why) => {
    if (why !== 'gate') clock.backoffs.push(ms)
    clock.skew = Math.max(clock.skew, clock.now() + Math.max(0, ms) - Date.now())
  }
})

let passed = 0
async function ok (name, fn) {
  await fn()
  passed++
  console.log(`  ok ${name}`)
}

function freshPoll () {
  nyaa.resetNyaaResponseCacheForTest()
  nyaa.resetNyaaHostGateForTest()
  clock.skew = 0
  ledger.grabs = {}
  events.length = 0
  atCalls = 0
  clock.backoffs.length = 0
  electron.requests.length = 0
  globalThis.__enqueued = []
}
const poll = () => client.checkNow({ manual: false, debug: true })
const summary = () => ({
  enqueued: (globalThis.__enqueued || []).map(e => ({ hash: e.item.infoHash, title: e.item.title, host: e.item.host, matchedEpisode: e.matchedEpisode,
    event: { ...e.event, updatedAt: 0 } })),
  events: events.map(e => ({ status: e.status, reason: e.reason, hash: e.hash, title: e.title, group: e.group }))
})
/** nyaa.si fails each query's first `failFirst` requests with `failure`, then answers NYAA_ROW. */
function scriptNyaa (failFirst, failure) {
  const seen = new Map()
  globalThis.__pollNet = url => {
    if (url.startsWith('https://cache.animetosho.net/')) return { status: 200, body: rss(CACHE_ROW) }
    if (!url.startsWith('https://nyaa.si/')) return { status: 404, body: '' }
    const n = (seen.get(url) || 0) + 1
    seen.set(url, n)
    return n <= failFirst ? failure : { status: 200, body: rss(NYAA_ROW) }
  }
}

console.log('AutoGrab poll: nyaa unavailable waits for the next poll')

freshPoll()
scriptNyaa(0, null)
const control = await poll()
const firstTry = summary()

await ok('control: nyaa.si answers at once, and the best release is enqueued', async () => {
  assert.equal(control.ok, true)
  assert.equal(firstTry.enqueued.length, 1)
  assert.deepEqual(clock.backoffs, [])
})

await ok('nyaa.si failing after its retries: one failed grab (nyaa_unavailable), nothing enqueued, no cache, not claimed', async () => {
  freshPoll()
  scriptNyaa(Infinity, { status: 503, body: '', headers: { 'retry-after': '2' } })
  const out = await poll()
  const deferred = summary()
  assert.equal(out.ok, true, String(out.error))
  assert.deepEqual(deferred.enqueued, [], 'no download from the partial pool')
  assert.deepEqual(deferred.events, [{ status: 'failed', reason: NYAA_UNAVAILABLE_REASON, hash: undefined, title: undefined, group: undefined }])
  assert.equal(reasonInfo(events[0].reason).label, 'Nyaa unavailable, retrying next check')
  assert.ok(atCalls > 0, 'Anime Tosho was asked and had a pickable row')
  assert.ok(clock.backoffs.length >= 3 && clock.backoffs.every(ms => ms >= 2000), `Retry-After honoured: ${clock.backoffs}`)
  assert.ok(electron.requests.length > 0 && electron.requests.every(url => !url.includes('cache.animetosho')), 'cache.animetosho.net is never asked')
  const flags = await seasonal.ledgerFlags({ anilistId: TARGET.anilistId, episode: 1 })
  assert.equal(flags.claimedEpisode, false, 'the episode is not held: the next poll reruns it')

  // The next poll, minutes later: the host gate's pause (NYAA_GATE_POLICY.openMs) is long over.
  // nyaa answers each query on its first retry.
  assert.ok(nyaa.nyaaHostGateSnapshotForTest('nyaa').openUntil > clock.now(), 'this poll left the host gate open')
  assert.ok(NYAA_GATE_POLICY.openMs < 5 * 60_000, 'shorter than any poll interval')
  nyaa.resetNyaaHostGateForTest()
  clock.skew = 0
  events.length = 0
  clock.backoffs.length = 0
  globalThis.__enqueued = []
  scriptNyaa(1, { status: 503, body: '' })
  const next = await poll()
  const recovered = summary()
  assert.equal(next.ok, true)
  assert.ok(clock.backoffs.length > 0, 'it did retry')
  assert.deepEqual(recovered, firstTry, 'the recovered poll enqueues exactly what a first-try poll does')
})

await ok('a recovered retry on a fresh poll (429, Retry-After: 3) is exactly a first-try success', async () => {
  freshPoll()
  scriptNyaa(1, { status: 429, body: '', headers: { 'retry-after': '3' } })
  const out = await poll()
  assert.equal(out.ok, true)
  assert.ok(clock.backoffs.length > 0 && clock.backoffs.every(ms => ms >= 3000), `Retry-After honoured: ${clock.backoffs}`)
  assert.deepEqual(summary(), firstTry)
})

await ok('one query nyaa never answers in time defers only its own show (never the shows after it); after 3 polls it reads as no rows', async () => {
  // Recorded: 25 long OR / breadth queries timed out at 6 s in every master run that asked them.
  const show = (anilistId, name) => ({ ...TARGET, anilistId, anidbEid: anilistId * 10, anidbAid: anilistId * 10 + 1,
    titles: [name], rawSearchTitles: [name], displayTitle: name })
  const SLOW = show(5101, 'Slowquery Show')
  const HEALTHY = show(5202, 'Healthy Show')
  const row = (name, id, hash) => rssItem({ title: `[Group] ${name} - 01 (1080p)`, link: `https://nyaa.si/download/${id}.torrent`,
    guid: `https://nyaa.si/view/${id}`, hash, seeders: 40, trusted: 'Yes' })
  let slowUrl = null
  const asked = { slow: 0, healthy: 0 }
  globalThis.__pollNet = url => {
    if (!url.startsWith('https://nyaa.si/')) return { status: 404, body: '' }
    const q = decodeURIComponent(url.replace(/\+/g, ' '))
    if (/Slowquery/.test(q)) {
      asked.slow++
      // Only this show's first query hangs, every time it is asked.
      if (slowUrl == null || slowUrl === url) { slowUrl = url; return { hang: true } }
      return { status: 200, body: rss(row('Slowquery Show', 5000001, 'c'.repeat(40))) }
    }
    if (/Healthy/.test(q)) { asked.healthy++; return { status: 200, body: rss(row('Healthy Show', 5000002, 'd'.repeat(40))) } }
    return { status: 200, body: rss() }
  }
  nyaa.resetNyaaSlowQueriesForTest()
  globalThis.__pollTargets = [SLOW, HEALTHY]
  try {
    const polls = []
    for (let n = 1; n <= 3; n++) {
      // Each poll minutes after the last: response cache and gate state are long gone, the slow-query log is not.
      freshPoll()
      asked.slow = 0
      asked.healthy = 0
      const out = await poll()
      assert.equal(out.ok, true, String(out.error))
      polls.push({ ...summary(), asked: { ...asked }, gateOpenUntil: nyaa.nyaaHostGateSnapshotForTest('nyaa').openUntil,
        slowAsked: electron.requests.filter(url => url === slowUrl).length })
    }
    for (const [i, p] of polls.entries()) {
      assert.ok(p.asked.healthy > 0, `poll ${i + 1}: Healthy Show's nyaa was asked`)
      assert.ok(p.enqueued.some(e => e.title.includes('Healthy Show')), `poll ${i + 1}: Healthy Show is picked (${JSON.stringify(p.events)})`)
      assert.equal(p.gateOpenUntil, 0, `poll ${i + 1}: a query timing out does not close nyaa to every other show`)
    }
    for (const p of polls.slice(0, 2)) {
      assert.deepEqual(p.events.filter(e => e.status === 'failed').map(e => e.reason), [NYAA_UNAVAILABLE_REASON], 'only the slow show waits')
    }
    assert.equal(polls[0].slowAsked, 2, 'poll 1: the usual short attempts')
    assert.equal(polls[1].slowAsked, 1, 'poll 2: one long attempt for a query that timed out before')
    assert.equal(polls[2].slowAsked, 1, 'poll 3: still asked')
    assert.deepEqual(polls[2].events.filter(e => e.status === 'failed'), [], 'poll 3: the query is read as no rows, nothing is deferred')
    assert.ok(polls[2].enqueued.some(e => e.title.includes('Slowquery Show')), 'poll 3: the slow show is picked from its other queries')
  } finally {
    globalThis.__pollTargets = [TARGET]
    nyaa.resetNyaaSlowQueriesForTest()
  }
})

console.log('AutoGrab poll: a group that is absent, and a dead-swarm cap that is used up')

await ok('a used-up dead-swarm cap: the automatic poll never searches the episode again; a hand grab still does', async () => {
  freshPoll()
  scriptNyaa(0, null)
  const key = `${TARGET.anilistId}:1`
  ledger.grabs[key] = { anilistId: TARGET.anilistId, episode: 1, status: 'skipped', reason: 'dead_swarm', deadRetries: 3, hash: 'e'.repeat(40) }
  const out = await poll()
  assert.equal(out.ok, true, String(out.error))
  assert.deepEqual(globalThis.__enqueued, [], 'nothing enqueued')
  assert.deepEqual(events, [], 'the held row is left as it is, for the banner')
  assert.equal(electron.requests.length, 0, 'and nothing was searched')
  assert.equal(out.debug?.targets?.[0]?.outcome, 'skipped_dead_swarm_cap')
  // An earlier dead pick (failed, under the cap) stays retriable.
  freshPoll()
  scriptNyaa(0, null)
  ledger.grabs[key] = { anilistId: TARGET.anilistId, episode: 1, status: 'failed', reason: 'dead_swarm', deadRetries: 1 }
  await poll()
  assert.equal(globalThis.__enqueued.length, 1, 'a dead pick under the cap is retried with the next release')
  // The user asking by hand overrides the cap.
  freshPoll()
  scriptNyaa(0, null)
  ledger.grabs[key] = { anilistId: TARGET.anilistId, episode: 1, status: 'skipped', reason: 'dead_swarm', deadRetries: 3 }
  const manual = await client.grabShow({ anilistId: TARGET.anilistId, episode: 1 })
  assert.equal(manual.ok, true, String(manual.error))
  assert.equal(globalThis.__enqueued.length, 1, 'a hand grab still runs')
  assert.equal(manual.picker, undefined, 'and took something, so there is nothing to pick')
})

await ok('a last-played group that is absent: nothing else is taken; a hand grab opens the picker, an automatic one waits a day for the banner', async () => {
  const { rememberGroup, clearGroup } = await import('../common/modules/seasonal/grab/groupAffinity.js')
  // Just before the scripted rows' pubDate, so no row reads as released before the episode aired.
  const AIRED = Date.parse('2026-04-30T18:00:00Z')
  const DAY = 24 * 60 * 60 * 1000
  globalThis.__pollTargets = [{ ...TARGET, groupScope: 'autograb', airedAt: AIRED }]
  // Both releases in the pool ([Group] on nyaa, [SubsPlease] on Anime Tosho) are other groups.
  rememberGroup(TARGET.anilistId, 'Erai-raws', 0)
  try {
    freshPoll()
    scriptNyaa(0, null)
    const res = await client.grabShow({ anilistId: TARGET.anilistId, episode: 1, debug: true })
    assert.equal(res.ok, true, String(res.error))
    assert.deepEqual(globalThis.__enqueued, [], 'no other group is taken on the user\'s behalf')
    // Every row was refused by the group gate, not by something else.
    assert.deepEqual(Object.keys(res.debug?.targets?.[0]?.skipReasons || {}), ['wrong_group'], JSON.stringify(res.debug?.targets?.[0]?.skipReasons))
    assert.deepEqual(res.picker, { anilistId: TARGET.anilistId, episode: 1, reason: 'wrong_group' }, 'the episode goes to the picker')
    const row = ledger.grabs[`${TARGET.anilistId}:1`]
    assert.equal(row.status, 'skipped')
    assert.equal(row.reason, 'wrong_group')
    assert.equal(row.detail?.waitingFor, 'Erai-raws')
    assert.equal(row.detail?.heldUntil, AIRED + DAY, 'held until a day after airing')
    assert.equal(row.airedAt, AIRED, 'the airing time is kept on the row for the banner clock')

    freshPoll()
    scriptNyaa(0, null)
    const auto = await poll()
    assert.equal(auto.ok, true, String(auto.error))
    assert.deepEqual(globalThis.__enqueued, [])
    assert.equal(auto.picker, undefined, 'an automatic poll opens nothing')
    assert.equal(auto.misses, undefined, 'and reports no hand-asked miss')
    assert.equal(ledger.grabs[`${TARGET.anilistId}:1`]?.reason, 'wrong_group')

    // The group arrives: taken at once.
    freshPoll()
    globalThis.__pollNet = url => {
      if (!url.startsWith('https://nyaa.si/')) return { status: 404, body: '' }
      return { status: 200, body: rss(NYAA_ROW, rssItem({ title: '[Erai-raws] Boundary Show - 01 [1080p]', link: 'https://nyaa.si/download/2104725.torrent',
        guid: 'https://nyaa.si/view/2104725', hash: 'f'.repeat(40), seeders: 9, trusted: 'Yes' })) }
    }
    const arrived = await poll()
    const why = JSON.stringify({ events: summary().events, debug: (arrived.debug?.targets || []).map(t => ({ outcome: t.outcome, reason: t.reason, skipReasons: t.skipReasons, attempts: t.deliveryAttempts })) })
    assert.deepEqual(globalThis.__enqueued.map(e => e.item.infoHash), ['f'.repeat(40)], why)
  } finally {
    clearGroup(TARGET.anilistId)
    globalThis.__pollTargets = [TARGET]
  }
})

assert.deepEqual(untraced.filter(url => /nyaa|animetosho/.test(url)), [], 'no nyaa or Anime Tosho request bypasses the scripted Electron net')
console.log(`autograb poll selftest ok (${passed} checks)`)
process.exit(0)
