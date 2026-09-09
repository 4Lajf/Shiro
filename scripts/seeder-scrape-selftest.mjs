import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fetchSeederScrape, replaySeederScrapeReceipt, validateSeederScrapeReceipt } from '../common/modules/seasonal/grab/seederScrape.js'
import { hydrateSeeders } from '../common/modules/seasonal/grab/hydrateSeeders.js'
import { pickAcceptableRelease } from '../common/modules/seasonal/grab/pick.js'
import { selectVerifiedRelease } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { fetchSeederScrapeResponse } from '../client/lib/seederScrapeFetch.js'

const h1 = '11'.repeat(20); const h2 = '22'.repeat(20)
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
const missing = await fetchSeederScrape([h1], { fetchImpl: mock([[h1, null], [h2, 20]]) })
assert.equal((await replaySeederScrapeReceipt(missing, [h1])).size, 0, 'Missing complete and unrelated rows cannot manufacture measurements')
const item = { infoHash: h2, seeders: null, seederScrape: receipt }
const hydrated = await hydrateSeeders(item, { scrape: () => { throw new Error('Must reuse exact picker receipt') } })
assert.equal(hydrated.seeders, 14)
assert.equal(hydrated.sourceSeeders, null)
assert.equal(item.seeders, null)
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
const Worker = new Function('fetchSeederScrape', 'fetchSeederScrapeResponse', `return class { ${workerMethod} }`)(fetchSeederScrape, mock([[h1, 4]]))
const worker = new Worker(); let dispatched
worker.dispatch = (event, detail) => { dispatched = { event, detail } }
await worker._scrape({ id: 'test', infoHashes: [h1], receipt: true })
assert.equal(dispatched.event, 'scrape_done')
assert.equal((await replaySeederScrapeReceipt(dispatched.detail.result, [h1])).get(h1), 4)
for (const platform of ['electron', 'capacitor']) {
  const source = readFileSync(new URL(`../${platform}/src/preload/preload.js`, import.meta.url), 'utf8')
  const method = source.match(/scrape: \(id, infoHashes, options = \{\}\) => new Promise\(resolve => \{[\s\S]*?\n  \}\),/)?.[0]
  assert.ok(method, platform)
  const listeners = {}; let sent
  const scrape = new Function('listeners', 'send', `return ({ ${method} }).scrape`)(listeners, (type, data) => { sent = { type, data } })
  const pending = scrape('bridge-test', [h1], { receipt: true })
  assert.equal(sent.data.receipt, true)
  listeners.scrape_done[0]({ id: 'unrelated', result: null })
  assert.equal(listeners.scrape_done.length, 1)
  listeners.scrape_done[0]({ id: 'bridge-test', result: dispatched.detail.result })
  assert.equal(await pending, dispatched.detail.result)
  assert.equal(listeners.scrape_done.length, 0)
}
console.log('PASS shared seeder scrape: raw hash/count binding, unknown/dead distinction, native boundary, immutable ranking, zero repick, terminal receipts')


