import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import bencode from 'bencode'
import parseTorrent from 'parse-torrent'
import { fetchSeederScrape, replaySeederScrapeReceipt, seederAvailability, validateSeederScrapeReceipt,
  OPENTRACKR_UDP_ENDPOINT, OPENTRACKR_SCRAPE_BUDGET_MS, OPENTRACKR_SCRAPE_VERSION } from '../common/modules/seasonal/grab/seederScrape.js'
import { fetchAnnounceScrape } from '../client/lib/announceScrape.js'
import { hydrateSeeders } from '../common/modules/seasonal/grab/hydrateSeeders.js'
import { pickAcceptableRelease } from '../common/modules/seasonal/grab/pick.js'
import { selectVerifiedRelease } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { fetchSeederScrapeResponse } from '../client/lib/seederScrapeFetch.js'

const h1 = '11'.repeat(20); const h2 = '22'.repeat(20)
const torrentInfo = { name: 'Exact Torrent', length: 1024, 'piece length': 16384, pieces: Buffer.alloc(20) }
const torrentPayload = bencode.encode({ announce: OPENTRACKR_UDP_ENDPOINT, info: torrentInfo })
const torrentHash = (await parseTorrent(torrentPayload)).infoHash
const digestBytes = bytes => createHash('sha256').update(bytes).digest('hex')
const udpPacket = (action, tx, request, response, timestamp) => ({ action, transactionId: tx,
  startedAt: timestamp, finishedAt: timestamp, requestBase64: request.toString('base64'), requestSha256: digestBytes(request),
  responseBase64: response.toString('base64'), responseSha256: digestBytes(response),
  responseAddress: '127.0.0.1', responsePort: 1337 })
const udpReceipt = seeders => {
  const timestamp = new Date().toISOString()
  const connection = Buffer.from('0102030405060708', 'hex')
  const connectRequest = Buffer.alloc(16); connectRequest.writeBigUInt64BE(0x41727101980n); connectRequest.writeUInt32BE(123, 12)
  const connectResponse = Buffer.alloc(16); connectResponse.writeUInt32BE(123, 4); connection.copy(connectResponse, 8)
  const scrapeRequest = Buffer.alloc(36); connection.copy(scrapeRequest); scrapeRequest.writeUInt32BE(2, 8)
  scrapeRequest.writeUInt32BE(456, 12); Buffer.from(torrentHash, 'hex').copy(scrapeRequest, 16)
  const scrapeResponse = Buffer.alloc(20); scrapeResponse.writeUInt32BE(2); scrapeResponse.writeUInt32BE(456, 4)
  scrapeResponse.writeUInt32BE(seeders, 8)
  return { version: OPENTRACKR_SCRAPE_VERSION, hashes: [torrentHash], endpoint: OPENTRACKR_UDP_ENDPOINT,
    budgetMs: OPENTRACKR_SCRAPE_BUDGET_MS, startedAt: timestamp, finishedAt: timestamp,
    remoteAddress: '127.0.0.1', remotePort: 1337, torrentSha256: digestBytes(torrentPayload),
    packets: [udpPacket(0, 123, connectRequest, connectResponse, timestamp),
      udpPacket(2, 456, scrapeRequest, scrapeResponse, timestamp)] }
}
const udpLive = udpReceipt(3)
assert.deepEqual([...((await validateSeederScrapeReceipt(udpLive, [torrentHash], { torrentPayload })).counts)], [[torrentHash, 3]])
assert.equal((await seederAvailability({ infoHash: torrentHash }, udpLive, torrentPayload)).status, 'measured_live')
assert.equal((await seederAvailability({ infoHash: torrentHash }, udpLive)).status, 'measurement_missing',
  'A copied UDP receipt without its raw torrent cannot certify or become an invalid-source failure')
assert.equal((await seederAvailability({ infoHash: torrentHash }, udpReceipt(0), torrentPayload)).status, 'measurement_missing',
  'Zero on one alternate tracker cannot declare a dead swarm')
assert.equal((await seederAvailability({ infoHash: torrentHash }, udpLive, torrentPayload,
  { asOfMs: Date.now() + 11 * 60_000 })).status, 'measurement_missing')
for (const mutate of [
  row => { row.endpoint = 'udp://evil.invalid:1337/announce' },
  row => { row.packets[1].transactionId++ },
  row => { row.packets[1].responseBase64 = Buffer.alloc(20).toString('base64') },
  row => { row.packets[1].responseAddress = '127.0.0.2' },
  row => { row.packets[1].responsePort = 80 },
  row => { row.hashes = [h1] },
  row => { row.packets[1].requestBase64 = Buffer.alloc(36).toString('base64') },
  row => { row.packets[1].finishedAt = new Date(Date.now() + 60_000).toISOString() }
]) {
  const changed = structuredClone(udpLive); mutate(changed)
  assert.equal((await validateSeederScrapeReceipt(changed, [torrentHash], { torrentPayload })).ok, false)
}
assert.equal((await validateSeederScrapeReceipt(udpLive, [torrentHash])).ok, false, 'Raw torrent binding is mandatory')
const unrelatedTorrent = bencode.encode({ announce: OPENTRACKR_UDP_ENDPOINT,
  info: { ...torrentInfo, name: 'Wrong Work' } })
assert.equal((await validateSeederScrapeReceipt(udpLive, [torrentHash], { torrentPayload: unrelatedTorrent })).ok, false)
const unannouncedTorrent = bencode.encode({ announce: 'udp://evil.invalid:1337/announce', info: torrentInfo })
assert.equal(await fetchAnnounceScrape(unannouncedTorrent, torrentHash, { clientTrackers: [],
  httpImpl: () => { throw new Error('no request expected') }, udpImpl: () => { throw new Error('no request expected') } }), null,
  'A torrent announcing no allowlisted tracker, on a client with none, triggers no outbound scrape')
const body = rows => Buffer.concat([Buffer.from('d5:filesd'), ...rows.flatMap(([hash, count]) => [
  Buffer.from('20:'), Buffer.from(hash, 'hex'), Buffer.from(count == null ? 'de' : `d8:completei${count}ee`)
]), Buffer.from('ee')])
const mock = rows => async url => {
  const response = new Response(body(rows))
  Object.defineProperty(response, 'url', { value: url })
  return response
}
const receipt = await fetchSeederScrape([h2, h1, h1], { fetchImpl: mock([[h1, 0], [h2, 14]]) })
assert.deepEqual(receipt.hashes, [h1, h2])
assert.deepEqual([...await replaySeederScrapeReceipt(receipt, [h1, h2])], [[h1, 0], [h2, 14]])
assert.equal((await validateSeederScrapeReceipt(receipt, [h1])).ok, false)
const malformed = structuredClone(receipt)
malformed.requests[0].bodySha256 = '0'.repeat(64)
assert.equal((await validateSeederScrapeReceipt(malformed, [h1, h2])).ok, false)
{
  // A wall clock that steps back while a receipt is built (a time sync) never leaves a receipt
  // its own validator refuses (`scrape_request_timing_invalid` crashed a strict probe lane).
  const RealDate = Date
  let skew = 0
  globalThis.Date = class SteppedDate extends RealDate {
    constructor (...args) { if (args.length) super(...args); else super(RealDate.now() + skew) }
    static now () { return RealDate.now() + skew }
  }
  try {
    const stepped = await fetchSeederScrape([h1], { fetchImpl: async url => { skew -= 5_000; return mock([[h1, 3]])(url) } })
    assert.deepEqual([...await replaySeederScrapeReceipt(stepped, [h1])], [[h1, 3]], 'a receipt built across a backward clock step stays valid')
  } finally { globalThis.Date = RealDate }
}
const missing = await fetchSeederScrape([h1], { fetchImpl: mock([[h1, null], [h2, 20]]) })
assert.equal((await replaySeederScrapeReceipt(missing, [h1])).size, 0, 'Missing complete and unrelated rows cannot manufacture measurements')
const empty = await fetchSeederScrape([h1, h2], { fetchImpl: mock([]) })
assert.equal(empty.requests[0].status, 'fetched', 'An empty tracker files dictionary is a valid response')
assert.equal((await replaySeederScrapeReceipt(empty, [h1, h2])).size, 0)
assert.equal((await seederAvailability({ infoHash: h1, seederScrape: empty })).status, 'measurement_missing')
const mixed = await fetchSeederScrape([h1, h2], { fetchImpl: mock([[h2, 1]]) })
assert.deepEqual([...await replaySeederScrapeReceipt(mixed, [h1, h2])], [[h2, 1]],
  'A positive control in the same request cannot turn omitted hashes into zeroes')
assert.equal((await seederAvailability({ infoHash: h1, seederScrape: mixed })).status, 'measurement_missing')
const sukebei = await fetchSeederScrape([h1, h2], { source: 'sukebei', fetchImpl: mock([[h1, 0], [h2, 19]]) })
assert.equal(sukebei.version, 'seeder-scrape-v2')
assert.equal(sukebei.endpoint, 'http://sukebei.tracker.wf:8888/scrape')
assert.deepEqual([...await replaySeederScrapeReceipt(sukebei, [h1, h2])], [[h1, 0], [h2, 19]])
assert.equal((await seederAvailability({ infoHash: h2, host: 'sukebei', seederScrape: sukebei })).status, 'measured_live')
assert.equal((await seederAvailability({ infoHash: h1, host: 'sukebei', seederScrape: sukebei })).status, 'measured_zero')
const sukebeiMissing = await fetchSeederScrape([h1], { source: 'sukebei', fetchImpl: mock([[h1, null]]) })
assert.equal((await replaySeederScrapeReceipt(sukebeiMissing, [h1])).size, 0,
  'Sukebei missing complete remains unknown, not zero')
assert.equal((await seederAvailability({ infoHash: h1, host: 'sukebei', seederScrape: sukebeiMissing })).status, 'measurement_missing')
for (const change of [
  receipt => { receipt.version = 'seeder-scrape-v1' },
  receipt => { receipt.endpoint = 'http://nyaa.tracker.wf:7777/scrape' },
  receipt => { receipt.requests[0].url = receipt.requests[0].url.replace('sukebei', 'nyaa') }
]) {
  const tampered = structuredClone(sukebei)
  change(tampered)
  assert.equal((await validateSeederScrapeReceipt(tampered, [h1, h2])).ok, false,
    'Tracker endpoint and receipt version must remain bound to the raw response')
}
await assert.rejects(fetchSeederScrape([h1], { source: 'unknown', fetchImpl: mock([[h1, 1]]) }), /source/i)
const item = { infoHash: h2, seeders: null, seederScrape: receipt }
const hydrated = await hydrateSeeders(item, { scrape: () => { throw new Error('Must reuse exact picker receipt') } })
assert.equal(hydrated.seeders, 14)
assert.equal(hydrated.sourceSeeders, null)
assert.equal(item.seeders, null)
let hydrateSource = null
const hydratedSukebei = await hydrateSeeders({ infoHash: h2, host: 'sukebei', seeders: null }, {
  scrape: async (hashes, { source }) => {
    hydrateSource = source
    return fetchSeederScrape(hashes, { source, fetchImpl: mock([[h2, 19]]) })
  }
})
assert.equal(hydrateSource, 'sukebei')
assert.equal(hydratedSukebei.seeders, 19)
assert.equal(hydratedSukebei.seederScrape.version, 'seeder-scrape-v2')
const stop = new AbortController(); stop.abort()
const stopped = await fetchSeederScrape([h1], { signal: stop.signal, fetchImpl: () => { throw new Error('No network after abort') } })
assert.equal(stopped.requests[0].reason, 'deadline')
assert.equal((await replaySeederScrapeReceipt(stopped, [h1])).size, 0)
const many = Array.from({ length: 30 }, (_, index) => (index + 1).toString(16).padStart(40, '0'))
const starts = []
const batched = await fetchSeederScrape(many, { fetchImpl: async url => {
  starts.push(Date.now())
  assert.ok(url.length <= 1300)
  const hashes = [...url.matchAll(/info_hash=([^&]+)/g)].map(match => match[1].replaceAll('%', '').toLowerCase())
  return mock(hashes.map(hash => [hash, 7]))(url)
} })
assert.equal(batched.requests.length, 2)
assert.ok(starts[1] - starts[0] >= 190, 'Same provider retains its inter-request gap')
assert.equal((await replaySeederScrapeReceipt(batched, many)).size, 30)
const omittedBatch = { ...batched, requests: batched.requests.slice(0, 1) }
assert.equal((await validateSeederScrapeReceipt(omittedBatch, many)).ok, false)
const activeStop = new AbortController()
let aborted = false
const interrupted = await fetchSeederScrape([h1], { signal: activeStop.signal, fetchImpl: async (url, init) => {
  setTimeout(() => activeStop.abort(), 5)
  const stream = new ReadableStream({ start (controller) {
    init.signal.addEventListener('abort', () => { aborted = true; controller.error(new Error('aborted')) }, { once: true })
  } })
  const response = new Response(stream)
  Object.defineProperty(response, 'url', { value: url })
  return response
} })
assert.equal(aborted, true)
assert.equal(interrupted.requests[0].reason, 'deadline')
assert.equal((await replaySeederScrapeReceipt(interrupted, [h1])).size, 0)
await assert.rejects(fetchSeederScrapeResponse('http://evil.test/scrape'), /Invalid seeder/)
await assert.rejects(fetchSeederScrapeResponse(receipt.requests[0].url, { signal: stop.signal }), /abort/i)
await assert.rejects(fetchSeederScrapeResponse(sukebei.requests[0].url, { signal: stop.signal }), /abort/i)
for (const invalidUrl of [
  sukebei.requests[0].url.replace(':8888', ':7777'),
  sukebei.requests[0].url.replace('/scrape?', '/announce?'),
  `${sukebei.requests[0].url}&token=x`,
  sukebei.requests[0].url.replace('sukebei.tracker.wf', 'evil.test')
]) await assert.rejects(fetchSeederScrapeResponse(invalidUrl), /Invalid seeder/)

const target = { anilistId: 42, titles: ['Boundary Show'], rawSearchTitles: ['Boundary Show'], nextEpisode: 1,
  episodes: 12, latestAired: 12, seasonHint: 1, format: 'TV', resolution: '1080', duration: 24 }
const items = [h1, h2].map((hash, i) => ({ title: `[SubsPlease] Boundary Show - 01 (1080p) [${i}]`, infoHash: hash,
  seeders: null, trusted: true, size: '1 GiB', kind: 'torrent', host: 'nyaa' }))
const original = JSON.stringify(items)
let scrapes = 0
const pick = await pickAcceptableRelease(items, target, { enabled: true, resolution: '1080', groupAllow: [], groupDeny: [] }, {
  isSeenHash: () => false, isClaimed: () => false,
  scrapeSeeders: async hashes => { scrapes++; return fetchSeederScrape(hashes, { fetchImpl: mock([[h1, 0], [h2, 14]]) }) }
})
assert.equal(pick.ok, true, JSON.stringify(pick))
assert.equal(pick.item.infoHash, h2)
assert.equal(pick.item.seeders, null, 'Source count stays immutable while rank uses tracker count')
assert.equal(pick.pick.seederScrapes.length, 1)
assert.equal(scrapes, 1)
assert.equal(JSON.stringify(items), original)

const splitSources = [{ ...items[0], host: 'nyaa' }, { ...items[1], host: 'sukebei' }]
const routed = []
const splitPick = await pickAcceptableRelease(splitSources, target,
  { enabled: true, resolution: '1080', groupAllow: [], groupDeny: [] }, {
    isSeenHash: () => false, isClaimed: () => false,
    scrapeSeeders: async (hashes, { source }) => {
      routed.push({ source, hashes })
      return fetchSeederScrape(hashes, { source,
        fetchImpl: mock([[source === 'nyaa' ? h1 : h2, source === 'nyaa' ? 0 : 19]]) })
    }
  })
assert.deepEqual(routed, [{ source: 'nyaa', hashes: [h1] }, { source: 'sukebei', hashes: [h2] }])
assert.equal(splitPick.ok, true)
assert.equal(splitPick.item.infoHash, h2)
assert.equal(splitPick.pick.seederScrapes.length, 2)
assert.deepEqual(splitPick.pick.seederScrapes.map(row => row.version), ['seeder-scrape-v1', 'seeder-scrape-v2'])
assert.equal(splitSources[0].seeders, null)
assert.equal(splitSources[1].seeders, null)

// Availability fallback must revisit the resolution ladder after a dead scrape.
const fallbackSettings = { autoGrabSize: 'standard', enabled: true, resolution: '1080', groupAllow: [], groupDeny: [] }
const high = { ...items[0], title: '[SubsPlease] Boundary Show - 01 (1080p)' }
const low = { ...items[1], title: '[SubsPlease] Boundary Show - 01 (720p)', seeders: 5 }
async function pickRungs (rows, counts = [[h1, 0], [h2, 0]]) {
  let calls = 0
  const result = await pickAcceptableRelease(rows, target, fallbackSettings, {
    scrapeSeeders: async hashes => { calls++; return fetchSeederScrape(hashes, { fetchImpl: mock(counts) }) }
  })
  return { result, calls }
}
for (const rows of [[high, low], [low, high]]) {
  const { result, calls } = await pickRungs(rows)
  assert.equal(result.ok, true)
  assert.equal(result.item.infoHash, h2, 'Dead preferred rung falls back to measured-live 720p')
  assert.equal(result.event.resolutionFallback, true)
  assert.equal(result.pick.winner.resolutionUsed, '720')
  assert.equal(result.pick.seederScrapes.length, 1)
  assert.equal(calls, 1)
  assert.ok(result.skips.some(row => row.hash === h1 && row.reason === 'no_seeders'))
}
for (const seeders of [0, null, 100]) {
  const { result, calls } = await pickRungs([{ ...high, seeders: 5 }, { ...low, seeders }])
  assert.equal(result.item.infoHash, h1, 'A live preferred rung is never displaced by a fallback')
  assert.equal(calls, 0)
}
for (const forbidden of [
  { ...low, title: '[SubsPlease] Unrelated Work - 01 (720p)' },
  { ...low, title: '[SubsPlease] Boundary Show - 02 (720p)' },
  { ...low, title: '[SubsPlease] Unrelated Work - 01 (720p)', size: '20 GiB' },
  { ...low, size: '20 GiB', seeders: 0 },
  { ...low, seeders: 0 }
]) {
  const { result } = await pickRungs([high, forbidden])
  assert.equal(result.ok, false, `Fallback cannot bypass gates: ${forbidden.title} / ${forbidden.size} / ${forbidden.seeders}`)
}
// Above the size ceiling is the one gate with a second tier: once the in-band row is measured
// dead, the live oversized row is taken (smallest first) and says so; strict callers still refuse.
const oversizedLow = { ...low, size: '20 GiB' }
const sizeFallback = await pickRungs([high, oversizedLow])
assert.equal(sizeFallback.result.item?.infoHash, h2, 'A dead in-band rung falls through to the live oversized tier')
assert.equal(sizeFallback.calls, 1, 'The in-band rung is measured before an oversized row is considered')
assert.equal(sizeFallback.result.pick.sizeFallback.ceiling, 'standard')
let strictCalls = 0
const strictSize = await pickAcceptableRelease([high, oversizedLow], target, fallbackSettings, {
  oversizeFallback: false,
  scrapeSeeders: async hashes => { strictCalls++; return fetchSeederScrape(hashes, { fetchImpl: mock([[h1, 0], [h2, 0]]) }) }
})
assert.equal(strictSize.ok, false, 'The strict picker still refuses the oversized row')
assert.equal(strictCalls, 1)
const allDeadRungs = await pickRungs([high, { ...low, seeders: null }])
assert.equal(allDeadRungs.result.ok, false)
assert.equal(allDeadRungs.result.reason, 'no_seeders')
assert.equal(allDeadRungs.calls, 2, 'Each unmeasured rung is measured once')
assert.equal(allDeadRungs.result.pick.deadOnly, 2)
const unlabelled = { ...low, title: '[SubsPlease] Boundary Show - 01' }
assert.equal((await pickRungs([high, unlabelled])).result.item.infoHash, h2,
  'A live unlabelled release remains reachable after labelled rungs die')
assert.equal((await pickRungs([{ ...high, seeders: 5 }, unlabelled])).result.item.infoHash, h1,
  'An unlabelled release cannot displace a live preferred rung')

const verified = { manifest: { files: [{ path: 'Boundary Show - 01.mkv' }] }, deliverySelectedFileIndexes: [0],
  deliveryWholePackFallback: false, verification: { verdict: 'verified' } }
const selection = await selectVerifiedRelease({ items, initialResult: { ok: true, item: items[0] },
  picker: async remaining => ({ ok: true, item: remaining[0] }),
  inspectCandidate: async item => ({ ...verified, seederScrape: receipt }) })
assert.equal(selection.ok, true)
assert.equal(selection.attempts[0].decision, 'rejected')
assert.equal(selection.attempts[0].reason, 'dead_swarm')
assert.equal(selection.result.item.infoHash, h2)
const terminalResult = { ok: false, reason: 'no_seeders', pick: { seederScrapes: [receipt] } }
const terminal = await selectVerifiedRelease({ items, picker: async () => terminalResult, inspectCandidate: async () => { throw new Error('No metadata without candidate') } })
assert.equal(terminal.terminalResult, terminalResult)
assert.equal(terminal.attempts.length, 0)
const workerSource = readFileSync(new URL('../client/core/webtorrent.js', import.meta.url), 'utf8')
const workerMethod = workerSource.match(/  async _scrape\([\s\S]*?\n  \}/)?.[0]
assert.ok(workerMethod)
// v74: the worker's scrape takes the process's tracker breaker (trackerHealth.js) and its deadline.
const { createTrackerHealth, TRACKER_ATTEMPT_MS, TRACKER_OUTAGE_COOLDOWN_MS, trackerKey } = await import('../common/modules/seasonal/grab/trackerHealth.js')
const Worker = new Function('fetchSeederScrape', 'fetchSeederScrapeResponse', 'trackerHealth', 'TRACKER_ATTEMPT_MS', 'TRACKER_OUTAGE_COOLDOWN_MS', 'trackerKey',
  `return class { ${workerMethod} }`)(fetchSeederScrape, mock([[h1, 4]]), createTrackerHealth(), TRACKER_ATTEMPT_MS, TRACKER_OUTAGE_COOLDOWN_MS, trackerKey)
const worker = new Worker(); let dispatched
worker.dispatch = (event, detail) => { dispatched = { event, detail } }
await worker._scrape({ id: 'test', infoHashes: [h1], receipt: true })
assert.equal(dispatched.event, 'scrape_done')
assert.equal((await replaySeederScrapeReceipt(dispatched.detail.result, [h1])).get(h1), 4)
const workerNyaaReceipt = dispatched.detail.result
await worker._scrape({ id: 'sukebei-test', infoHashes: [h1], receipt: true, source: 'sukebei' })
assert.equal(dispatched.detail.result.version, 'seeder-scrape-v2')
assert.equal((await replaySeederScrapeReceipt(dispatched.detail.result, [h1])).get(h1), 4)
await worker._scrape({ id: 'invalid-source', infoHashes: [h1], receipt: true, source: 'evil' })
assert.equal(dispatched.detail.result, null, 'Invalid source completes safely without a tracker request')
await worker._scrape({ id: 'unreceipted-sukebei', infoHashes: [h1], source: 'sukebei' })
assert.equal(dispatched.detail.result, null, 'A Sukebei request cannot silently use the legacy Nyaa tracker')
for (const platform of ['electron', 'capacitor']) {
  const source = readFileSync(new URL(`../${platform}/src/preload/preload.js`, import.meta.url), 'utf8')
  const method = source.match(/scrape: \(id, infoHashes, options = \{\}\) => new Promise\(resolve => \{[\s\S]*?\n  \}\),/)?.[0]
  assert.ok(method, platform)
  const listeners = {}; let sent
  const scrape = new Function('listeners', 'send', `return ({ ${method} }).scrape`)(listeners, (type, data) => { sent = { type, data } })
  const pending = scrape('bridge-test', [h1], { receipt: true })
  assert.equal(sent.data.receipt, true)
  assert.equal(sent.data.source, undefined, 'Nyaa v1 bridge payload remains unchanged')
  listeners.scrape_done[0]({ id: 'unrelated', result: null })
  assert.equal(listeners.scrape_done.length, 1)
  listeners.scrape_done[0]({ id: 'bridge-test', result: workerNyaaReceipt })
  assert.equal(await pending, workerNyaaReceipt)
  assert.equal(listeners.scrape_done.length, 0)
  const other = scrape('bridge-sukebei', [h2], { receipt: true, source: 'sukebei' })
  assert.equal(sent.data.source, 'sukebei')
  listeners.scrape_done[0]({ id: 'bridge-sukebei', result: sukebei })
  assert.equal(await other, sukebei)
  await assert.rejects(scrape('bridge-invalid', [h1], { receipt: true, source: 'evil' }), /source/i)
  await assert.rejects(scrape('bridge-unreceipted', [h1], { source: 'sukebei' }), /receipt/i)
}
console.log('PASS shared seeder scrape: raw hash/count binding, unknown/dead distinction, native boundary, immutable ranking, zero repick, terminal receipts')


