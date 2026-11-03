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
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import bencode from 'bencode'

const SELF = fileURLToPath(import.meta.url)
const sha1 = bytes => createHash('sha1').update(bytes).digest('hex')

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

const { openResponseStore, openResponseStoreArchive, RESPONSE_STORE_DIRECTORY } = await import('./strict-response-store.mjs')
const { createStrictAutoGrabTransport } = await import('../.local/scripts/strict-autograb-transport.mjs')
const { createReplayAnswerStore, strictReplayPlan } = await import('./strict-replay.mjs')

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
  // The rows' own probe and re-execution ran AutoGrab's search, which the app no longer has (owner 2026-11-02): the built-in
  // Shiru source replaced it, so no row is probed here.
  store.close()
  networkOpen = false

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

  // ---------------------------------------------------------------- 4. v4 receipts and magnets are answer-driven
  networkOpen = true
  {
    const { fetchAnnounceScrape } = await import('../client/lib/announceScrape.js')
    const { seederAvailability } = await import('../common/modules/seasonal/grab/seederScrape.js')
    const { outOfRunTransportIssues } = await import('./strict-transport-v11.mjs')
    // Two local UDP trackers in the client's default list (unprivileged ports), the torrent's own.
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
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
process.exit(0)
