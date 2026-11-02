/**
 * Offline re-execution of strict v11 rows (auto/determinism R6) and the non-HTTP stored answers
 * (R7). No network: every answer is scripted.
 *
 *   - transport level: a replay-only answer store serves each request what its row recorded
 *     (by body digest), reproduces a recorded refusal and a caller-abandoned request, and sends
 *     nothing it has no record of to the network (noted as a miss);
 *   - end to end: two rows probed by the real strict probe (ani.zip, cascade, delivery walk with
 *     existence, scrapes, metadata and one seeder-scrape-v4 receipt) into a run store, then
 *     re-executed by `library-search-audit.mjs --strict-replay-probes` in a separate process with
 *     the network blocked: every row reproduces its pool, pick, skips, walk and status with no
 *     missing answer;
 *   - tamper checks: an altered stored body, a request record bound to another body, a record
 *     dropped from the trace, an edited pick and a dropped v4 receipt are each reported.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/strict-replay-selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import https from 'node:https'
import dgram from 'node:dgram'
import dns from 'node:dns'
import { syncBuiltinESMExports } from 'node:module'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { EventEmitter } from 'node:events'
import bencode from 'bencode'

const SELF = fileURLToPath(import.meta.url)
const ROOT = path.resolve(path.dirname(SELF), '..')
const sha1 = bytes => createHash('sha1').update(bytes).digest('hex')
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

// ---------------------------------------------------------------- the scripted world
const SHOWS = [
  { id: 910001, malId: 990001, aid: 880001, eid: 770001, romaji: 'Replay Alpha Shousetsu', english: 'Replay Alpha' },
  { id: 910002, malId: 990002, aid: 880002, eid: 770002, romaji: 'Replay Beta Monogatari', english: 'Replay Beta' }
]
// Two more shows, probed on their own (section 5): nyaa refuses every query of one (404, its answer
// about the query) and will not serve the other at all (403).
const EXTRA_SHOWS = [
  { id: 910003, malId: 990003, aid: 880003, eid: 770003, romaji: 'Refused Gamma Hanashi', english: 'Refused Gamma' },
  { id: 910004, malId: 990004, aid: 880004, eid: 770004, romaji: 'Forbidden Delta Hanashi', english: 'Forbidden Delta' }
]
const torrentOf = (name, size) => {
  const info = { name, 'piece length': 1 << 20, pieces: Buffer.alloc(20), length: size }
  const bytes = Buffer.from(bencode.encode({ announce: 'http://nyaa.tracker.wf:7777/announce', info }))
  return { bytes, hash: sha1(Buffer.from(bencode.encode(info))) }
}
let nextId = 2_200_000
const RELEASES = []
// Replay Beta has one release, with no listing count: the walk measures it on every tracker (v4).
const LINEUP = { 910001: [['SubsPlease', '1080p', true, 120], ['Erai-raws', '1080p', true, 40], ['ASW', '720p', false, 15]],
  910002: [['Judas', '1080p', false, null]] }
for (const show of SHOWS) {
  for (const [group, quality, trusted, seeders] of LINEUP[show.id]) {
    const title = `[${group}] ${show.english} - 01 (${quality}) [${group.slice(0, 3).toUpperCase()}]`
    const torrent = torrentOf(`${title}.mkv`, 1_400_000_000 + nextId)
    RELEASES.push({ show: show.id, id: nextId++, title, trusted, seeders, ...torrent })
  }
}
const byHash = new Map(RELEASES.map(r => [r.hash, r]))
const byId = new Map(RELEASES.map(r => [String(r.id), r]))
const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const norm = s => ` ${String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `
function rss (rows) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:atom="http://www.w3.org/2005/Atom" xmlns:nyaa="https://nyaa.si/xmlns/nyaa" version="2.0">
<channel><title>Nyaa</title><link>https://nyaa.si/</link>
${rows.map(r => `<item><title>${xml(r.title)}</title><link>https://nyaa.si/download/${r.id}.torrent</link>
<guid isPermaLink="true">https://nyaa.si/view/${r.id}</guid><pubDate>Thu, 30 Apr 2026 20:46:07 -0000</pubDate>
${r.seeders == null ? '' : `<nyaa:seeders>${r.seeders}</nyaa:seeders>`}<nyaa:leechers>0</nyaa:leechers><nyaa:downloads>0</nyaa:downloads>
<nyaa:infoHash>${r.hash}</nyaa:infoHash><nyaa:categoryId>1_2</nyaa:categoryId><nyaa:category>Anime - English-translated</nyaa:category>
<nyaa:size>1.3 GiB</nyaa:size><nyaa:comments>0</nyaa:comments><nyaa:trusted>${r.trusted ? 'Yes' : 'No'}</nyaa:trusted><nyaa:remake>No</nyaa:remake></item>`).join('\n')}
</channel></rss>`
}
const aniZip = show => ({
  titles: { 'x-jat': show.romaji, en: show.english },
  episodes: { 1: { episode: '1', episodeNumber: 1, absoluteEpisodeNumber: 1, seasonNumber: 1, anidbEid: show.eid,
    airDate: '2026-04-05', airdate: '2026-04-05', title: { en: 'Beginning' }, runtime: 24, length: 24 } },
  episodeCount: 12,
  specialCount: 0,
  mappings: { anilist_id: show.id, mal_id: show.malId, anidb_id: show.aid, type: 'TV' }
})
/** A release with no listing count gets no answer from the HTTP scrape either; every announce tracker counts it (seeder-scrape-v4). */
const scrapeBody = (hashes, { announce = false } = {}) => {
  let body = 'd5:filesd'
  for (const hash of [...hashes].sort()) {
    const release = byHash.get(hash)
    if (!release || (release.seeders == null && !announce)) continue
    body += `40:${hash}d8:completei${release.seeders ?? 7}e10:downloadedi0e10:incompletei0ee`
  }
  return Buffer.from(body + 'ee', 'latin1')
}
const percentBytes = value => {
  const out = []
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '%') { out.push(parseInt(value.slice(i + 1, i + 3), 16)); i += 2 } else out.push(value.charCodeAt(i) & 0xff)
  }
  return Buffer.from(out)
}
const scrapeHashes = url => url.split('?')[1].split('&').filter(part => part.startsWith('info_hash='))
  .map(part => percentBytes(part.slice(10)).toString('hex'))

const asked = []
let flakyAniZip = 1
function answer (rawUrl) {
  const url = new URL(rawUrl)
  const q = url.searchParams
  const json = (value, status = 200) => ({ status, body: JSON.stringify(value), type: 'application/json' })
  if (url.hostname === 'nyaa.si') {
    if (url.pathname.startsWith('/view/')) return byId.has(url.pathname.split('/')[2]) ? { status: 200, body: '<html>view</html>' } : { status: 404, body: 'nf' }
    if (url.pathname.startsWith('/download/')) {
      const release = byId.get(url.pathname.split('/')[2].replace('.torrent', ''))
      return release ? { status: 200, body: release.bytes, type: 'application/x-bittorrent' } : { status: 404, body: 'nf' }
    }
    const query = String(q.get('q') || '').toLowerCase()
    if (query.includes('forbidden')) return { status: 403, body: 'forbidden' }
    if (query.includes('refused')) return { status: 404, body: 'nf' }
    const words = norm((q.get('q') || '').replace(/"/g, ' ')).trim().split(' ').filter(w => w.length > 3 && !['replay'].includes(w))
    const rows = RELEASES.filter(r => words.some(w => norm(r.title).includes(` ${w} `)))
    return { status: 200, body: rss(rows), type: 'application/rss+xml' }
  }
  if (url.hostname === 'sukebei.nyaa.si') return { status: 200, body: rss([]), type: 'application/rss+xml' }
  if (url.hostname === 'api.ani.zip') {
    // The first ani.zip answer is a 503: the row's record keeps the retry, the replay serves the answer.
    if (flakyAniZip-- > 0) return { status: 503, body: 'busy' }
    const show = [...SHOWS, ...EXTRA_SHOWS].find(s => s.id === Number(q.get('anilist_id')))
    return show ? json(aniZip(show)) : json({ error: 'nf' }, 404)
  }
  if (url.hostname === 'feed.animetosho.net') {
    if (url.pathname === '/api') return { status: 200, body: '<?xml version="1.0"?><rss version="2.0"><channel><title>AT</title></channel></rss>' }
    return json([])
  }
  if (url.hostname === 'releases.moe') return json({ page: 1, perPage: 50, totalItems: 0, totalPages: 0, items: [] })
  if (url.hostname === 'raw.githubusercontent.com') return { status: 200, body: '# anime-relations\n::meta\n- version: 1.3.0\n- last_modified: 2026-01-01\n::rules\n' }
  if (url.hostname === 'nyaa.tracker.wf') return { status: 200, body: scrapeBody(scrapeHashes(rawUrl)) }
  if (url.hostname === 'cp.cloudflare.com') return { status: 204, body: null }
  return { status: 404, body: 'unknown' }
}
let networkOpen = true
globalThis.window = globalThis
delete globalThis.seasonal
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : String(input?.url || input)
  if (!/^https?:/.test(url)) throw new Error(`strict-replay selftest: unexpected fetch ${url}`)
  if (!networkOpen) throw new Error(`strict-replay selftest: network closed (${url})`)
  asked.push(url)
  const a = answer(url)
  const response = new Response(a.body, { status: a.status, headers: a.type ? { 'content-type': a.type } : {} })
  Object.defineProperty(response, 'url', { value: url })
  return response
}
// Seeder-scrape-v4 asks trackers with node's own http/https clients and UDP: answer HTTP(S) from the world; DNS
// fails for every host but the local UDP trackers a test starts (`localUdpHosts`), so nothing reaches the network.
const localUdpHosts = new Set()
const fakeTrackerGet = (target, options, callback) => {
  const url = String(target)
  const done = typeof options === 'function' ? options : callback
  const request = new EventEmitter()
  queueMicrotask(() => {
    if (!networkOpen) { request.emit('error', new Error('network closed')); return }
    asked.push(url)
    const response = new EventEmitter()
    response.statusCode = 200
    response.complete = true
    request.res = response
    done(response)
    response.emit('data', scrapeBody(scrapeHashes(url), { announce: true }))
    response.emit('end')
    response.emit('close')
    request.emit('close')
  })
  return request
}
http.get = fakeTrackerGet
https.get = fakeTrackerGet
dns.promises.lookup = async (host) => {
  if (localUdpHosts.has(host)) return { address: '127.0.0.1', family: 4 }
  throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' })
}
syncBuiltinESMExports()

const { openResponseStore, openResponseStoreArchive, RESPONSE_STORE_DIRECTORY, responseStoreKey } = await import('./strict-response-store.mjs')
const { createStrictAutoGrabTransport } = await import('../.local/scripts/strict-autograb-transport.mjs')
const {
  STRICT_REEXECUTION_VERSION, createReplayAnswerStore, strictReexecutionIssues, strictReexecutionSummary, strictReplayPlan,
  announceScrapeStoreRequest
} = await import('./strict-replay.mjs')
const { listAliasOwnershipIndex } = await import('../common/modules/seasonal/grab/aliasOwnership.js')
const { ANNOUNCE_SCRAPE_VERSION } = await import('../common/modules/seasonal/grab/seederScrape.js')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-strict-replay-'))
try {
  // ---------------------------------------------------------------- 1. transport-level replay
  {
    const dir = path.join(tmp, 'unit', RESPONSE_STORE_DIRECTORY)
    const store = openResponseStore({ dir })
    const script = new Map([
      ['https://example.test/served', [{ status: 503 }, { status: 200, body: 'answer-1' }]],
      ['https://example.test/refused', [{ status: 403, body: 'no' }]],
      ['https://example.test/slow', [{ hang: true }]]
    ])
    const fetchImpl = async (url, init) => {
      const next = script.get(String(url)).shift() || { status: 200, body: 'late' }
      if (next.hang) {
        return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }))
      }
      return new Response(next.body ?? '', { status: next.status })
    }
    const live = createStrictAutoGrabTransport({ deterministic: true, fetchImpl, rawFetchImpl: fetchImpl, sleepImpl: async () => {}, random: () => 0 })
    live.useAnswerStore({ store })
    live.takeOutOfRunTrace()
    const served = await live.fetchPostCascadeVerification('https://example.test/served')
    assert.equal(await served.text(), 'answer-1')
    const refused = await live.fetchPostCascadeVerification('https://example.test/refused')
    assert.equal(refused.status, 403)
    const controller = new AbortController()
    const slow = live.fetchPostCascadeVerification('https://example.test/slow', { signal: controller.signal })
    setTimeout(() => controller.abort(new Error('caller_budget')), 30)
    await assert.rejects(slow, /caller_budget/)
    const log = live.takeOutOfRunTrace()
    store.close()
    assert.deepEqual(log.requests.map(request => [request.status, request.attempts.at(-1).error ?? null, !!request.store]),
      [[200, null, true], [403, 'HTTP 403', true], [null, 'caller_aborted', false]])
    // A 403 refusal is the host's answer: non-retryable, stored, replayed as recorded.
    const row = { strictReplay: { transport: { version: 'strict-autograb-transport-v11', requests: [], outOfRun: log } } }
    const plan = strictReplayPlan(row)
    assert.deepEqual([...plan.values()].map(queue => queue.map(outcome => outcome.kind)), [['answer'], ['answer'], ['abandoned']])

    const misses = []
    const blocked = async (url) => { replay.noteMiss({ url }); misses.push(String(url)); throw Object.assign(new Error('blocked'), { servedRetryable: false }) }
    const replay = createReplayAnswerStore(openResponseStoreArchive(dir), { abandonedWaitMs: 2_000 })
    replay.beginRow(row)
    const offline = createStrictAutoGrabTransport({ deterministic: true, fetchImpl: blocked, rawFetchImpl: blocked })
    offline.useAnswerStore({ store: replay })
    offline.takeOutOfRunTrace()
    assert.equal(await (await offline.fetchPostCascadeVerification('https://example.test/served')).text(), 'answer-1')
    assert.equal((await offline.fetchPostCascadeVerification('https://example.test/refused')).status, 403, 'a refusal reaches the caller as recorded')
    const again = new AbortController()
    const waiting = offline.fetchPostCascadeVerification('https://example.test/slow', { signal: again.signal })
    setTimeout(() => again.abort(new Error('caller_budget_again')), 30)
    await assert.rejects(waiting, /caller_budget_again/)
    await assert.rejects(offline.fetchPostCascadeVerification('https://example.test/never-recorded'), /blocked/)
    assert.deepEqual(misses, [], 'a request the row has no answer for never reaches the network implementation')
    const replayedLog = offline.takeOutOfRunTrace()
    assert.deepEqual(replayedLog.requests.map(request => [request.status, request.attempts.at(-1).error ?? null]),
      [[200, null], [403, 'HTTP 403'], [null, 'caller_aborted'], [null, 'strict_replay_network_blocked']])
    assert.deepEqual(replay.takeMisses().map(miss => miss.url), ['https://example.test/never-recorded'], 'it is noted as missing')
    assert.equal(replayedLog.requests[0].store.bodySha256, log.requests[0].store.bodySha256)
    // An abandoned request nobody ends again is a miss, not a hang.
    replay.beginRow(row)
    const stuck = createStrictAutoGrabTransport({ deterministic: true, fetchImpl: blocked, rawFetchImpl: blocked })
    const shortWait = createReplayAnswerStore(openResponseStoreArchive(dir), { abandonedWaitMs: 50 })
    shortWait.beginRow(row)
    stuck.useAnswerStore({ store: shortWait })
    await assert.rejects(stuck.fetchPostCascadeVerification('https://example.test/slow'), /replay_abandoned_request_awaited/)
    assert.equal(shortWait.takeMisses()[0].reason, 'abandoned_request_awaited')
    console.log('  transport: stored answers, refusals and abandoned requests replay as recorded; anything else is a miss')
  }

  // ---------------------------------------------------------------- 2. probe, then re-execute offline
  const progress = path.join(tmp, 'run')
  fs.mkdirSync(progress, { recursive: true })
  const libraryPath = path.join(tmp, 'library-all.json')
  const entries = SHOWS.map(show => ({
    id: show.id, idMal: show.malId,
    title: { romaji: show.romaji, english: show.english, native: null, userPreferred: show.romaji },
    synonyms: [], format: 'TV', episodes: 12, duration: 24, mediaStatus: 'FINISHED', status: 'FINISHED',
    startDate: { year: 2026, month: 4, day: 5 }, endDate: { year: 2026, month: 6, day: 21 }, seasonYear: 2026, season: 'SPRING',
    genres: ['Action'], isAdult: false, relations: { edges: [] }, listStatus: null, progress: 0
  }))
  // Replay Alpha's serial sequel is in the library, not probed: the target's relation snapshot resolves it (`sequelGraph`),
  // as it resolves an extra's parent for the parent's other extras (audit-target-v54), and the re-execution must rebuild it.
  const sequel = { ...entries[0], id: 910009, idMal: 990009,
    title: { romaji: 'Replay Alpha Shousetsu Ni', english: 'Replay Alpha Second Season', native: null, userPreferred: 'Replay Alpha Shousetsu Ni' },
    startDate: { year: 2027, month: 1, day: 10 }, endDate: { year: 2027, month: 3, day: 28 }, seasonYear: 2027, season: 'WINTER',
    relations: { edges: [{ relationType: 'PREQUEL', node: { id: 910001, type: 'ANIME', format: 'TV', episodes: 12, title: entries[0].title, synonyms: [], startDate: entries[0].startDate } }] } }
  entries[0].relations = { edges: [{ relationType: 'SEQUEL', node: { id: sequel.id, type: 'ANIME', format: 'TV', episodes: 12, title: sequel.title, synonyms: [], startDate: sequel.startDate } }] }
  const libraryEntries = [...entries, sequel]
  fs.writeFileSync(libraryPath, JSON.stringify({ entries: libraryEntries }))
  process.argv = [process.argv[0], SELF]
  const { strictReplaySelftestSeams: seams } = await import('../.local/scripts/library-search-audit.mjs')
  const store = openResponseStore({ dir: path.join(progress, RESPONSE_STORE_DIRECTORY) })
  seams.useStrictAnswerStore(store)
  // R6 pacing: a probe waits the metadata slot and retry delays in real time; a re-execution (a
  // replay-only store) answers them at once with what a zero wait would (scripts/replay-pacing-selftest.mjs
  // covers the cascade's start gaps and the scrape batch gap).
  {
    const budget = seams.createMetadataResolverBudget(60_000)
    try {
      let started = performance.now()
      assert.equal(await seams.waitWithinMetadataBudget(150, budget), true)
      assert.ok(performance.now() - started >= 145, 'a probe waits a metadata retry delay in real time')
      await seams.withStrictProbeShow(910900, async () => {
        assert.equal(await seams.waitForTorrentMetadataSlot(budget), true)
        started = performance.now()
        assert.equal(await seams.waitForTorrentMetadataSlot(budget), true)
        assert.ok(performance.now() - started >= 200, 'a probe waits its metadata pacing slot in real time')
      })
      seams.useStrictAnswerStore(createReplayAnswerStore({ entriesFor: () => [], readBody: () => null }))
      started = performance.now()
      assert.equal(await seams.waitWithinMetadataBudget(10 * 60_000, budget), true)
      await seams.withStrictProbeShow(910901, async () => {
        for (let slot = 0; slot < 5; slot++) assert.equal(await seams.waitForTorrentMetadataSlot(budget), true)
      })
      assert.ok(performance.now() - started < 1_000, 'a re-execution waits neither')
    } finally {
      seams.closeMetadataResolverBudget(budget)
      seams.useStrictAnswerStore(store)
    }
    console.log('  pacing: a probe waits the metadata slot and retry delay in real time; a re-execution does not')
  }
  const mediaById = new Map(libraryEntries.map(entry => [entry.id, entry]))
  const aliasOwnership = listAliasOwnershipIndex(libraryEntries)
  for (const entry of entries) {
    const row = await seams.probeEntryStrictAutograb(entry, { resolveMedia: id => mediaById.get(Number(id)) || null,
      aliasOwnership, progressDir: progress, runManifestFingerprint: null })
    fs.writeFileSync(path.join(progress, `probe-${entry.id}.json`), JSON.stringify(row, null, 2))
  }
  // C1 (SPEC-CONCURRENCY.md): the same rows probed all at once in this one process, each as its
  // own show (scripts/strict-show-context.mjs), decide exactly as the serial rows did, and each
  // trace holds only its own show's requests.
  {
    const concurrentProgress = path.join(tmp, 'run-concurrent')
    fs.mkdirSync(concurrentProgress, { recursive: true })
    const concurrent = await Promise.all(entries.map(entry => seams.probeEntryStrictAutograb(entry, {
      resolveMedia: id => mediaById.get(Number(id)) || null, aliasOwnership, progressDir: concurrentProgress, runManifestFingerprint: null })))
    const serial = Object.fromEntries(entries.map(entry => [entry.id, JSON.parse(fs.readFileSync(path.join(progress, `probe-${entry.id}.json`), 'utf8'))]))
    for (const row of concurrent) {
      assert.deepEqual(strictReexecutionSummary(row), strictReexecutionSummary(serial[row.id]), `row ${row.id} decides the same at once as serially`)
      const trace = row.strictReplay.transport
      assert.equal(Number(trace.meta.targetId), row.id, `row ${row.id} owns its trace`)
      assert.deepEqual(trace.requests.map(request => request.id), trace.requests.map((_request, index) => index + 1), `row ${row.id} numbers its own requests`)
    }
    assert.equal(new Set(concurrent.map(row => row.strictReplay.transport.runId)).size, concurrent.length, 'every show has its own run')
    console.log(`  ${concurrent.length} rows probed at once (one show context each) decide as the serial rows`)
  }
  store.close()
  networkOpen = false
  const rows = Object.fromEntries(entries.map(entry => [entry.id, JSON.parse(fs.readFileSync(path.join(progress, `probe-${entry.id}.json`), 'utf8'))]))
  for (const row of Object.values(rows)) {
    assert.equal(row.strictReplay.transport.version, 'strict-autograb-transport-v11')
    assert.equal(row.strictReplay.cascade.candidatePoolCount, LINEUP[row.id].length, `row ${row.id} found its releases`)
    assert.ok(row.productionSelection?.deliverySelection?.attempts?.length >= 1, `row ${row.id} walked`)
  }
  assert.equal(rows[910001].strictReplay.transport.outOfRun.requests[0].attempts.length, 2, 'the first ani.zip lookup was retried')
  // The Judas release had no listing count and no HTTP scrape answer: when the walk inspected it,
  // its receipt is a stored seeder-scrape-v4 answer.
  const announceReceipts = Object.values(rows).flatMap(row => row.productionSelection.deliverySelection.attempts)
    .map(attempt => attempt.selectedFileVerification?.seederScrape).filter(receipt => receipt?.version === ANNOUNCE_SCRAPE_VERSION)
  for (const receipt of announceReceipts) {
    const key = announceScrapeStoreRequest({ hash: receipt.hashes[0], torrentSha256: receipt.torrentSha256, clientTrackers: receipt.clientTrackers }).key
    assert.equal(openResponseStoreArchive(path.join(progress, RESPONSE_STORE_DIRECTORY)).entriesFor(key)[0]?.bodySha256,
      sha256(Buffer.from(JSON.stringify(receipt))), 'a v4 receipt is stored as the answer it was')
  }

  // Pinned mode replays the source run's runtime clock (ranking freshness, airing date), not this process's.
  {
    const original = seams.strictRuntimeClockSnapshot()
    const sourceClock = seams.createStrictRuntimeClock({ airingEvaluatedAt: original.airingEvaluatedAt - 10 * 3_600_000, airingTimeZone: 'UTC' })
    const source = path.join(tmp, 'pinned-source')
    fs.mkdirSync(path.join(source, RESPONSE_STORE_DIRECTORY), { recursive: true })
    openResponseStore({ dir: path.join(source, RESPONSE_STORE_DIRECTORY) }).close()
    assert.throws(() => seams.reuseSourceRuntimeClock(source), /no valid benchmark-manifest.json runtime clock/)
    fs.writeFileSync(path.join(source, 'benchmark-manifest.json'), JSON.stringify({ runtimeClock: sourceClock }))
    assert.deepEqual(seams.reuseSourceRuntimeClock(source), sourceClock)
    assert.deepEqual(seams.reuseSourceRuntimeClock(path.join(source, RESPONSE_STORE_DIRECTORY)), sourceClock, 'the store directory resolves to its run')
    const pinned = path.join(tmp, 'pinned-arm')
    fs.mkdirSync(pinned, { recursive: true })
    seams.installPinnedRuntimeClock({ reuseFrom: source, progress: pinned })
    assert.deepEqual(seams.strictRuntimeClockSnapshot(), sourceClock, 'the pinned arm scores on the day of the source run')
    fs.writeFileSync(path.join(pinned, 'benchmark-manifest.json'), JSON.stringify({ runtimeClock: original }))
    assert.throws(() => seams.installPinnedRuntimeClock({ reuseFrom: source, progress: pinned }), /another runtime clock/)
    const storeDir = path.join(pinned, RESPONSE_STORE_DIRECTORY)
    openResponseStore({ dir: storeDir, reuseFrom: source, runtimeClock: sourceClock }).close()
    assert.throws(() => openResponseStore({ dir: storeDir, reuseFrom: source, runtimeClock: original }), /runtime clock differs/)
    seams.setStrictRuntimeClock(original)
    console.log('  pinned mode: the runtime clock of the source run is installed, recorded and required on resume')
  }

  const hooks = pathToFileURL(path.join(ROOT, 'scripts', 'shiru-node-hooks.mjs')).href
  const audit = path.join(ROOT, '.local', 'scripts', 'library-search-audit.mjs')
  let pass = 0
  const reexecute = (library = libraryPath) => {
    const out = path.join(tmp, `replay-${++pass}.json`)
    const child = spawnSync(process.execPath, ['--import', hooks, '--experimental-default-type=module', audit,
      '--strict-replay-probes', out, '--progress', progress, '--library', library, '--replay-scratch', path.join(tmp, `scratch-${pass}`)],
    { cwd: ROOT, encoding: 'utf8', env: { ...process.env } })
    assert.equal(child.status, 0, `re-execution process failed: ${child.stderr.slice(-1500)}`)
    assert.ok(!fs.existsSync(path.join(tmp, `scratch-${pass}`)), 'the scratch directory is removed')
    const result = JSON.parse(fs.readFileSync(out, 'utf8'))
    assert.equal(result.version, STRICT_REEXECUTION_VERSION)
    return result.rows
  }
  const probeFile = id => path.join(progress, `probe-${id}.json`)
  const issuesOf = (replayed, id) => strictReexecutionIssues(JSON.parse(fs.readFileSync(probeFile(id), 'utf8')), replayed[String(id)])

  const clean = reexecute()
  for (const entry of entries) {
    assert.deepEqual(clean[String(entry.id)].misses, [], `row ${entry.id} asked for nothing it lacks`)
    assert.deepEqual(issuesOf(clean, entry.id), [], `row ${entry.id} reproduces from its answers`)
  }
  assert.deepEqual(clean[String(910001)].summary, strictReexecutionSummary(rows[910001]))
  assert.deepEqual(rows[910001].targetSnapshot.targetEvidence.sequelGraph.media.map(media => media.id), [910009], 'the sequel was resolved and frozen')
  assert.ok(rows[910001].targetSnapshot.relatedTitles.some(relation => relation.id === 910009 && relation.relationType === 'SEQUEL'))
  assert.ok(clean[String(910001)].summary.targetRelations, 'the re-execution rebuilt the relation snapshot')
  const again = reexecute()
  assert.deepEqual(again[String(910002)].summary, clean[String(910002)].summary, 'a re-execution is itself deterministic')
  console.log(`  end to end: ${entries.length} probed rows re-executed offline, identical pool, pick, skips, walk and status`)

  // ---------------------------------------------------------------- 3. tampering is reported
  const original = Object.fromEntries(entries.map(entry => [entry.id, fs.readFileSync(probeFile(entry.id))]))
  const restore = () => { for (const entry of entries) fs.writeFileSync(probeFile(entry.id), original[entry.id]) }
  const storeDir = path.join(progress, RESPONSE_STORE_DIRECTORY)
  const nyaaRecords = row => {
    const requests = row.strictReplay.transport.requests
    const once = key => requests.filter(request => request.store?.key === key).length === 1
    return requests.filter(request => request.host === 'nyaa' && request.store && request.parsedItemCount > 0 && once(request.store.key))
  }

  // (a) a stored body altered on disk: its digest no longer matches, the answer is missing.
  const target = nyaaRecords(rows[910001])[0]
  const bodyFile = path.join(storeDir, 'bodies', target.store.bodySha256.slice(0, 2), `${target.store.bodySha256}.gz`)
  const bodyBytes = fs.readFileSync(bodyFile)
  fs.writeFileSync(bodyFile, gzipSync(Buffer.from(rss([]))))
  const altered = reexecute()
  fs.writeFileSync(bodyFile, bodyBytes)
  assert.ok(altered[String(910001)].misses.some(miss => miss.url === target.url), 'the altered body is a missing answer')
  assert.ok(issuesOf(altered, 910001).includes('reexecution_answer_missing'))

  // (b) a record bound to another (real) body: the replay serves it and the pool differs.
  const swapped = JSON.parse(original[910001])
  const other = nyaaRecords(rows[910002])[0]
  const record = swapped.strictReplay.transport.requests.find(request => request.id === target.id)
  Object.assign(record, { sha256: other.store.bodySha256, byteLength: other.byteLength })
  record.store.bodySha256 = other.store.bodySha256
  record.store.key = target.store.key
  // The store holds that body under the other key only: re-key it as this request's answer.
  const archive = openResponseStoreArchive(storeDir)
  const otherEntry = archive.fullEntry(archive.entriesFor(other.store.key)[0])
  fs.appendFileSync(path.join(storeDir, 'index-tamper.jsonl'), JSON.stringify({ ...otherEntry, key: target.store.key, indexFile: undefined, lane: 'tamper' }) + '\n')
  fs.writeFileSync(probeFile(910001), JSON.stringify(swapped, null, 2))
  const rebound = reexecute()
  fs.rmSync(path.join(storeDir, 'index-tamper.jsonl'))
  restore()
  const reboundIssues = issuesOf(rebound, 910001)
  assert.ok(reboundIssues.includes('reexecution_pool_mismatch'), `a rebound body changes the pool (${reboundIssues})`)

  // (c) a request dropped from the trace: the replay asks for it and it is missing.
  const dropped = JSON.parse(original[910002])
  const droppedRecord = nyaaRecords(dropped)[0]
  dropped.strictReplay.transport.requests = dropped.strictReplay.transport.requests.filter(request => request.id !== droppedRecord.id)
  fs.writeFileSync(probeFile(910002), JSON.stringify(dropped, null, 2))
  const unrecorded = reexecute()
  assert.ok(issuesOf(unrecorded, 910002).includes('reexecution_answer_missing'))

  // (d) an edited pick and an edited walk decision in the recorded row (compared, not replayed).
  restore()
  const edited = JSON.parse(original[910001])
  assert.ok(edited.productionSelection.pick.ranked.length > 1)
  edited.productionSelection.pick.ranked = [...edited.productionSelection.pick.ranked].reverse()
  edited.productionSelection.deliverySelection.attempts[0].reason = 'edited_reason'
  assert.deepEqual(strictReexecutionIssues(edited, clean[String(910001)]).sort(), ['reexecution_pick_mismatch', 'reexecution_walk_mismatch'])

  // (e) a v4 receipt is built from each tracker's own stored answer (the receipt-level entry only
  // saves the rebuild): without it the re-execution rebuilds the same measurement; without a
  // tracker's answer too, that answer is missing.
  if (announceReceipts.length) {
    const receipt = announceReceipts[0]
    const key = announceScrapeStoreRequest({ hash: receipt.hashes[0], torrentSha256: receipt.torrentSha256, clientTrackers: receipt.clientTrackers }).key
    const owner = Object.values(rows).find(row => row.productionSelection.deliverySelection.attempts
      .some(attempt => attempt.selectedFileVerification?.seederScrape?.torrentSha256 === receipt.torrentSha256))
    const trackerAnswer = owner.strictReplay.transport.outOfRun.requests
      .find(request => request.request?.payload?.kind === 'announce_scrape' && request.method === 'GET' && request.store)
    assert.ok(trackerAnswer, 'each tracker of the v4 receipt was asked as a served, stored answer')
    const indexes = fs.readdirSync(storeDir).filter(name => name.startsWith('index-'))
    const saved = Object.fromEntries(indexes.map(name => [name, fs.readFileSync(path.join(storeDir, name), 'utf8')]))
    const without = (...keys) => {
      for (const name of indexes) {
        fs.writeFileSync(path.join(storeDir, name), saved[name].split('\n').filter(line => !keys.some(k => line.includes(k))).join('\n'))
      }
    }
    without(key)
    const rebuilt = reexecute()
    without(key, trackerAnswer.store.key)
    const missingTracker = reexecute()
    for (const name of indexes) fs.writeFileSync(path.join(storeDir, name), saved[name])
    assert.deepEqual(issuesOf(rebuilt, owner.id), [], 'the receipt rebuilt from the tracker answers is the same measurement')
    assert.ok(issuesOf(missingTracker, owner.id).includes('reexecution_answer_missing'), 'a missing tracker answer is a missing answer')
  }
  // (g) the target the re-execution rebuilt: a library that no longer resolves the sequel rebuilds another relation
  // snapshot, and a recorded snapshot edited after the probe (an extra's parent listing other `extras`) is not the one rebuilt.
  {
    const unresolved = path.join(tmp, 'library-without-sequel.json')
    fs.writeFileSync(unresolved, JSON.stringify({ entries }))
    const rebuilt = reexecute(unresolved)
    assert.ok(issuesOf(rebuilt, 910001).includes('reexecution_target_mismatch'), `an unresolved sequel is another target (${issuesOf(rebuilt, 910001)})`)
    assert.deepEqual(issuesOf(rebuilt, 910002), [], 'a row whose relations did not change still reproduces')
    const relabelled = JSON.parse(original[910001])
    relabelled.targetSnapshot.relatedTitles[0].extras = [{ id: 910010, year: 2027 }]
    assert.deepEqual(strictReexecutionIssues(relabelled, clean[String(910001)]), ['reexecution_target_mismatch'])
  }

  // (f) the comparison itself: a missing or failed re-execution is never a pass.
  assert.deepEqual(strictReexecutionIssues(rows[910001], undefined), ['reexecution_missing'])
  assert.deepEqual(strictReexecutionIssues(rows[910001], { version: STRICT_REEXECUTION_VERSION, error: 'boom', misses: [] }), ['reexecution_failed'])
  assert.deepEqual(strictReexecutionIssues(rows[910001], { version: 'other' }), ['reexecution_version_invalid'])
  assert.ok(responseStoreKey({ method: 'GET', url: target.url }) === target.store.key)
  console.log(`  tamper: altered body, rebound body, dropped record, edited pick/walk${announceReceipts.length ? ', dropped v4 receipt' : ''} each reported`)

  // ---------------------------------------------------------------- 4. v4 receipts and magnets are answer-driven
  networkOpen = true
  {
    const { fetchAnnounceScrape } = await import('../client/lib/announceScrape.js')
    const { seederAvailability } = await import('../common/modules/seasonal/grab/seederScrape.js')
    const { outOfRunTransportIssues } = await import('./strict-transport-v11.mjs')
    // Two local UDP trackers on unprivileged ports, the torrent's own: opentrackr is in the client's default list;
    // exodus.desync.com was retired in v78 (owner 2026-11-02) and must never be asked.
    const trackers = { 'tracker.opentrackr.org': { port: 1337, seeders: 4, delayMs: 10, asked: 0 }, 'exodus.desync.com': { port: 6969, seeders: 2, delayMs: 10, asked: 0 } }
    const sockets = []
    for (const [host, tracker] of Object.entries(trackers)) {
      const socket = dgram.createSocket('udp4')
      socket.on('message', (message, remote) => {
        if (message.length < 16) return
        tracker.asked++
        const action = message.readUInt32BE(8)
        const transaction = message.readUInt32BE(12)
        let out = null
        if (action === 0 && message.length === 16) {
          out = Buffer.alloc(16); out.writeUInt32BE(0, 0); out.writeUInt32BE(transaction, 4); out.writeBigUInt64BE(0x0102030405060708n, 8)
        } else if (action === 2 && message.length === 36) {
          out = Buffer.alloc(20); out.writeUInt32BE(2, 0); out.writeUInt32BE(transaction, 4); out.writeUInt32BE(tracker.seeders, 8)
        }
        if (out) setTimeout(() => socket.send(out, remote.port, remote.address), tracker.delayMs)
      })
      await new Promise((resolve, reject) => { socket.once('error', reject); socket.bind(tracker.port, '127.0.0.1', resolve) })
      sockets.push(socket)
      localUdpHosts.add(host)
    }
    try {
      const announce = Object.entries(trackers).map(([host, tracker]) => `udp://${host}:${tracker.port}/announce`)
      const info = { name: 'Announce Show - 01.mkv', 'piece length': 1 << 20, pieces: Buffer.alloc(20), length: 1_000_000 }
      const payload = new Uint8Array(bencode.encode({ announce: announce[0], 'announce-list': announce.map(url => [url]), info }))
      const hash = sha1(Buffer.from(bencode.encode(info)))
      const row = async (label, delayMs, dir) => {
        for (const tracker of Object.values(trackers)) tracker.delayMs = delayMs
        const runStore = openResponseStore({ dir: path.join(tmp, dir) })
        seams.useStrictAnswerStore(runStore)
        seams.transport.takeOutOfRunTrace({ rowStart: true })
        const receipt = await seams.strictAnnounceScrape(payload, hash)
        const log = seams.transport.takeOutOfRunTrace()
        return { label, receipt, log, runStore, dir }
      }
      // Today's single 6 s window: the same answers, slower, are a different receipt.
      for (const tracker of Object.values(trackers)) tracker.delayMs = 3_500
      const windowed = await fetchAnnounceScrape(payload, hash)
      assert.ok(windowed.trackers.some(r => r.reason === 'deadline'), 'the harness reproduces the timing-born receipt of a 6 s window')
      const fast = await row('fast', 10, 'announce-fast')
      const slow = await row('slow', 3_500, 'announce-slow')
      const rowsOf = receipt => receipt.trackers.map(r => [r.announce, r.status, r.reason])
      assert.deepEqual(rowsOf(slow.receipt), rowsOf(fast.receipt), 'the same answers make the same receipt, however slow')
      assert.ok(!slow.receipt.trackers.some(r => r.reason === 'deadline'))
      for (const { receipt } of [fast, slow]) {
        const availability = await seederAvailability({ infoHash: hash }, receipt, payload, { asOfMs: Date.parse(receipt.finishedAt) })
        assert.deepEqual([availability.status, availability.seeders], ['measured_live', 4])
      }
      assert.equal(trackers['exodus.desync.com'].asked, 0, 'a retired tracker is never asked, even when the torrent names it')
      assert.deepEqual(outOfRunTransportIssues(slow.log, { requireStore: true }), [])
      assert.ok(slow.log.requests.some(r => r.method === 'UDP' && r.store?.from === 'network'))
      // The definitive receipt is stored and served again within the row; the next row measures again.
      const asked = () => Object.values(trackers).reduce((sum, t) => sum + t.asked, 0)
      const before = asked()
      seams.useStrictAnswerStore(slow.runStore)
      const again = await seams.strictAnnounceScrape(payload, hash)
      assert.equal(asked(), before, 'stored within the row')
      assert.deepEqual(again, slow.receipt)
      seams.transport.takeOutOfRunTrace({ rowStart: true })
      await new Promise(resolve => setTimeout(resolve, 5))
      for (const tracker of Object.values(trackers)) tracker.delayMs = 10
      await seams.strictAnnounceScrape(payload, hash)
      assert.ok(asked() > before, 'a live run measures the swarm again for a later row')
      seams.transport.takeOutOfRunTrace()
      slow.runStore.close(); fast.runStore.close()

      // Magnet metadata: a swarm that answers on its second join is served, stored, and replayed.
      const torrent = torrentOf('Magnet Show - 01.mkv', 1_234_567)
      const magnet = `magnet:?xt=urn:btih:${torrent.hash}`
      const magnetStore = openResponseStore({ dir: path.join(tmp, 'magnet') })
      seams.useStrictAnswerStore(magnetStore)
      seams.transport.takeOutOfRunTrace({ rowStart: true })
      let joins = 0
      const join = async () => {
        if (++joins === 1) throw Object.assign(new Error('timeout:magnet_metadata_timeout_no_peers'), { code: 'MAGNET_TIMEOUT' })
        return { status: 200, bytes: new Uint8Array(torrent.bytes) }
      }
      const budget = () => ({ signal: new AbortController().signal, deadlineAt: performance.now() + 600_000 })
      const magnetProgress = path.join(tmp, 'magnet-progress')
      fs.mkdirSync(magnetProgress, { recursive: true })
      const fetched = await seams.strictMagnetManifest(torrent.hash, magnet, magnetProgress, budget(), { join })
      assert.equal(fetched.fetchStatus, 'fetched')
      assert.equal(joins, 2, 'a timed-out join is asked again, not a verdict')
      const magnetLog = seams.transport.takeOutOfRunTrace()
      assert.deepEqual(magnetLog.requests.map(r => [r.method, r.attempts.length, r.store?.from]), [['MAGNET', 2, 'network']])
      assert.deepEqual(outOfRunTransportIssues(magnetLog, { requireStore: true }), [])
      magnetStore.close()
      const replayStore = createReplayAnswerStore(openResponseStoreArchive(path.join(tmp, 'magnet')))
      replayStore.beginRow({ strictReplay: { transport: { version: 'strict-autograb-transport-v11', requests: [], outOfRun: magnetLog } } })
      seams.useStrictAnswerStore(replayStore)
      seams.transport.takeOutOfRunTrace({ rowStart: true })
      const replayed = await seams.strictMagnetManifest(torrent.hash, magnet, magnetProgress, budget(), { join: async () => { throw new Error('joined a swarm in a replay') } })
      assert.equal(replayed.manifestSha256, fetched.manifestSha256, 'the re-execution serves the stored metadata')
      assert.deepEqual(replayStore.takeMisses(), [])
      seams.transport.takeOutOfRunTrace()

      // A dead swarm (no peers on any join): after its window the silence is the recorded, stored
      // outcome master reads (`magnet_metadata_timeout_no_peers`), never a row deferral, and a
      // resumed row, a pinned rerun and the re-execution all read it without joining a swarm.
      const dead = torrentOf('Dead Swarm - 01.mkv', 7_654_321)
      const deadMagnet = `magnet:?xt=urn:btih:${dead.hash}`
      const deadDir = path.join(tmp, 'magnet-dead')
      const deadStore = openResponseStore({ dir: deadDir })
      seams.useStrictAnswerStore(deadStore)
      seams.transport.takeOutOfRunTrace({ rowStart: true })
      let deadJoins = 0
      const deadJoin = async () => {
        deadJoins++
        throw Object.assign(new Error('timeout:magnet_metadata_timeout_no_peers'), { code: 'MAGNET_TIMEOUT' })
      }
      const noJoin = async () => { throw new Error('joined a swarm for a stored silence') }
      const silenceOf = manifest => [manifest.fetchStatus, manifest.fetchReason, manifest.peers, manifest.manifest]
      const silence = await seams.strictMagnetManifest(dead.hash, deadMagnet, magnetProgress, budget(), { join: deadJoin, unansweredAfterMs: 1_500 })
      assert.deepEqual(silenceOf(silence), ['unavailable', 'magnet_metadata_timeout_no_peers', 0, null])
      assert.ok(deadJoins >= 2, 'the swarm is asked again within its window')
      const resumed = await seams.strictMagnetManifest(dead.hash, deadMagnet, magnetProgress, budget(), { join: noJoin, unansweredAfterMs: 1_500 })
      assert.deepEqual(silenceOf(resumed), silenceOf(silence), 'a later ask in the run reads the stored silence')
      const deadLog = seams.transport.takeOutOfRunTrace()
      assert.equal(deadLog.deferred, null, 'a dead swarm never defers the row')
      assert.ok(deadLog.requests[0].unanswered && deadLog.requests[0].attempts.length === deadJoins)
      assert.equal(deadLog.requests[1].store.from, 'run')
      // This test runs a 1.5 s window; the report requires the production 60 s one.
      assert.deepEqual(outOfRunTransportIssues(deadLog, { requireStore: true, unansweredWindows: { magnet_metadata: 1_500 } }), [])
      assert.deepEqual(outOfRunTransportIssues(deadLog, { requireStore: true }), ['out_of_run_transport_request_unanswered_invalid'])
      deadStore.close()
      // Whichever timer ended the last join (the attempt's own 30 s timeout, a swarm error), a silence
      // reads as master's reason, never the raw error text.
      for (const lastError of [new Error('timeout:30000ms'), new Error('network: swarm error')]) {
        const other = torrentOf(`Dead Swarm ${lastError.message} - 01.mkv`, 7_000_000 + lastError.message.length)
        const otherDir = path.join(tmp, `magnet-dead-${other.hash.slice(0, 8)}`)
        const otherStore = openResponseStore({ dir: otherDir })
        seams.useStrictAnswerStore(otherStore)
        seams.transport.takeOutOfRunTrace({ rowStart: true })
        const read = await seams.strictMagnetManifest(other.hash, `magnet:?xt=urn:btih:${other.hash}`, magnetProgress, budget(),
          { join: async () => { throw lastError }, unansweredAfterMs: 1_500 })
        assert.deepEqual(silenceOf(read), ['unavailable', 'magnet_metadata_timeout_no_peers', 0, null], lastError.message)
        seams.transport.takeOutOfRunTrace()
        otherStore.close()
      }
      // Pinned: another run reusing this store reads the same silence.
      const pinnedDead = openResponseStore({ dir: path.join(tmp, 'magnet-dead-pinned'), reuseFrom: deadDir })
      seams.useStrictAnswerStore(pinnedDead)
      seams.transport.takeOutOfRunTrace({ rowStart: true })
      assert.deepEqual(silenceOf(await seams.strictMagnetManifest(dead.hash, deadMagnet, magnetProgress, budget(), { join: noJoin, unansweredAfterMs: 1_500 })),
        silenceOf(silence), 'a pinned rerun freezes the silence')
      assert.equal(seams.transport.takeOutOfRunTrace().requests[0].store.from, 'reuse')
      pinnedDead.close()
      // The re-execution replays it from the row's record.
      const deadReplay = createReplayAnswerStore(openResponseStoreArchive(deadDir))
      deadReplay.beginRow({ strictReplay: { transport: { version: 'strict-autograb-transport-v11', requests: [], outOfRun: deadLog } } })
      seams.useStrictAnswerStore(deadReplay)
      seams.transport.takeOutOfRunTrace({ rowStart: true })
      assert.deepEqual(silenceOf(await seams.strictMagnetManifest(dead.hash, deadMagnet, magnetProgress, budget(), { join: noJoin, unansweredAfterMs: 1_500 })),
        silenceOf(silence), 'the re-execution reads the recorded silence')
      assert.deepEqual(deadReplay.takeMisses(), [])
      seams.transport.takeOutOfRunTrace()
    } finally {
      for (const socket of sockets) socket.close()
      localUdpHosts.clear()
    }
    console.log('  answer-driven v4 receipts (no 6 s window over the trackers) and magnet metadata (retried, stored, replayed; a dead swarm is a stored silence)')
  }
  // ---------------------------------------------------------------- 5. nyaa refusing a query vs not serving us
  {
    const { answerDrivenUndecidedRowIssues, answerDrivenCascadeNyaaUnavailable } = await import('./strict-transport-v11.mjs')
    networkOpen = true
    const dir = path.join(tmp, 'nyaa-refusals')
    fs.mkdirSync(dir, { recursive: true })
    const refusalStore = openResponseStore({ dir: path.join(dir, RESPONSE_STORE_DIRECTORY) })
    seams.useStrictAnswerStore(refusalStore)
    const extra = EXTRA_SHOWS.map(show => ({
      id: show.id, idMal: show.malId,
      title: { romaji: show.romaji, english: show.english, native: null, userPreferred: show.romaji },
      synonyms: [], format: 'TV', episodes: 12, duration: 24, mediaStatus: 'FINISHED', status: 'FINISHED',
      startDate: { year: 2026, month: 4, day: 5 }, endDate: { year: 2026, month: 6, day: 21 }, seasonYear: 2026, season: 'SPRING',
      genres: ['Action'], isAdult: false, relations: { edges: [] }, listStatus: null, progress: 0
    }))
    const extraById = new Map(extra.map(entry => [entry.id, entry]))
    const extraOwnership = listAliasOwnershipIndex(extra)
    const probed = {}
    for (const entry of extra) {
      probed[entry.id] = await seams.probeEntryStrictAutograb(entry, { resolveMedia: id => extraById.get(Number(id)) || null,
        aliasOwnership: extraOwnership, progressDir: dir, runManifestFingerprint: null })
    }
    refusalStore.close()
    networkOpen = false
    const nyaaSearches = row => row.strictReplay.transport.requests.filter(request => ['searchNyaa', 'searchNyaaTop'].includes(request.transportMethod) &&
      request.host === 'nyaa')
    // 404: nyaa's answer about each query (no rows), stored; the row is decided, as the app decides it.
    const refused = probed[910003]
    assert.ok(nyaaSearches(refused).length > 0 && nyaaSearches(refused).every(request => request.status === 404 && request.store?.from === 'network'),
      'every refused search is a stored answer')
    assert.equal(answerDrivenCascadeNyaaUnavailable(refused.strictReplay.cascade), false)
    assert.notEqual(refused.status, 'unproven_source_failure', `a refused query decides the row (${refused.status})`)
    assert.deepEqual(answerDrivenUndecidedRowIssues(refused), [])
    // 403: nyaa will not serve us. Since 2026-11-01 the cascade holds no pick for a source outage (the owner: "dont wait on any
    // source just note the outage and return 0"): its failed searches count as no rows. The strict benchmark still files the row as
    // a retryable source failure, by its own rules for a request nyaa never served (a measurement, not the app waiting).
    const forbidden = probed[910004]
    assert.ok(nyaaSearches(forbidden).length > 0 && nyaaSearches(forbidden).every(request => request.status === 403), 'nyaa answered 403')
    assert.equal(answerDrivenCascadeNyaaUnavailable(forbidden.strictReplay.cascade), false, 'the cascade no longer defers')
    assert.equal(forbidden.status, 'unproven_source_failure', 'the unserved request leaves the row retryable')
    assert.deepEqual(answerDrivenUndecidedRowIssues(forbidden), [])
    // A cascade recorded before then that ended `nyaa_unavailable` is still an undecided row; the report flags it given a verdict.
    const recordedDeferral = { ...forbidden, status: 'no_result', strictReplay: { ...forbidden.strictReplay, cascade: { pick: { deferred: 'nyaa_unavailable' } } } }
    assert.deepEqual(answerDrivenUndecidedRowIssues(recordedDeferral), ['cascade_nyaa_unavailable_row_decided'],
      'the report flags a recorded deferral given a verdict')
    console.log('  nyaa refusing a query (404) is a stored answer that decides the row; nyaa not serving us (403) holds no pick, the row stays retryable')
  }
  console.log(`strict-replay selftest passed (${asked.length} scripted answers; v4 receipts: ${announceReceipts.length})`)
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
process.exit(0)
