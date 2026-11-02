// Profile v74 (owner 2026-11-01: "dont wait, dont wait on any source just note the outage and return 0"): a tracker that keeps
// missing its deadline is skipped for a cool-down and noted as an outage; its count reads unknown, never 0. The app's side
// (trackerHealth.js, the v1/v2, v4 and v5 scrapes); the strict benchmark transport's side is in strict-transport-v11-selftest.mjs.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import bencode from 'bencode'
import parseTorrent from 'parse-torrent'
import { TRACKER_ATTEMPT_MS, TRACKER_CHECK_DEADLINE_MS, TRACKER_OUTAGE_COOLDOWN_MS, TRACKER_OUTAGE_MISSES, TRACKER_OUTAGE_REASON,
  createTrackerHealth, trackerKey, trackerMissed } from '../common/modules/seasonal/grab/trackerHealth.js'
import { fetchSeederScrape, seederAvailability, validateAnnounceScrapeReceipt, validatePublicScrapeReceipt,
  validateSeederScrapeReceipt } from '../common/modules/seasonal/grab/seederScrape.js'
import { fetchAnnounceScrape, fetchPublicScrape } from '../client/lib/announceScrape.js'
import { STRICT_TRACKER_ATTEMPT_MS, STRICT_TRACKER_DEADLINE_MS, STRICT_TRACKER_OUTAGE_COOLDOWN_MS, STRICT_TRACKER_OUTAGE_MISSES,
  STRICT_TRACKER_OUTAGE_REASON } from './strict-transport-v11.mjs'

// --- One source of the numbers: the app's breaker and the benchmark transport read the same ones.
assert.equal(STRICT_TRACKER_ATTEMPT_MS, TRACKER_ATTEMPT_MS)
assert.equal(STRICT_TRACKER_DEADLINE_MS, TRACKER_CHECK_DEADLINE_MS)
assert.equal(STRICT_TRACKER_OUTAGE_MISSES, TRACKER_OUTAGE_MISSES)
assert.equal(STRICT_TRACKER_OUTAGE_COOLDOWN_MS, TRACKER_OUTAGE_COOLDOWN_MS)
assert.equal(STRICT_TRACKER_OUTAGE_REASON, TRACKER_OUTAGE_REASON)
assert.ok(TRACKER_ATTEMPT_MS < TRACKER_CHECK_DEADLINE_MS)

// --- The breaker: three misses in a row open it, once, for the cool-down; any answer closes it; keyed by host, never named.
{
  let clock = 0
  const opened = []
  const health = createTrackerHealth({ now: () => clock, onOutage: (host, until) => opened.push([host, until]) })
  const tracker = 'udp://slow.example.invalid:6969/announce'
  assert.equal(trackerKey(tracker), 'slow.example.invalid:6969')
  assert.equal(trackerKey('http://slow.example.invalid:6969/scrape?info_hash=x'), 'slow.example.invalid:6969', 'announce and scrape share a key')
  for (let i = 1; i < TRACKER_OUTAGE_MISSES; i++) { health.note(tracker, false); assert.equal(health.skip(tracker), false) }
  health.note(tracker, false)
  assert.equal(health.skip(tracker), true)
  assert.deepEqual(opened, [['slow.example.invalid:6969', TRACKER_OUTAGE_COOLDOWN_MS]], 'the outage is reported once')
  assert.deepEqual(health.outages(), [{ host: 'slow.example.invalid:6969', until: TRACKER_OUTAGE_COOLDOWN_MS, misses: TRACKER_OUTAGE_MISSES }])
  health.note(tracker, false)
  assert.equal(opened.length, 1, 'a miss while open reports nothing new')
  clock = TRACKER_OUTAGE_COOLDOWN_MS + 1
  assert.equal(health.skip(tracker), false, 'the cool-down ends')
  health.note(tracker, true)
  assert.deepEqual(health.outages(), [])
  for (let i = 0; i < TRACKER_OUTAGE_MISSES - 1; i++) health.note(tracker, false)
  health.note(tracker, true)
  health.note(tracker, false)
  assert.equal(health.skip(tracker), false, 'an answer resets the count')
  for (const [reason, missed] of [['deadline', true], ['fetch_failed', true], ['udp_failed', true], ['dns_failed', true], ['http_429', true],
    ['http_503', true], ['http_404', false], ['invalid_response', false], [null, false]]) assert.equal(trackerMissed(reason), missed, String(reason))
}

// --- v1/v2 (nyaa's own tracker): a tracker whose breaker is open is not asked; the batch reads `tracker_outage`, unknown.
{
  const hash = 'ab'.repeat(20)
  let asked = 0
  const failing = async () => { asked++; throw new Error('ETIMEDOUT') }
  const health = createTrackerHealth({ now: () => 0 })
  for (let i = 0; i < TRACKER_OUTAGE_MISSES; i++) {
    const receipt = await fetchSeederScrape([hash], { fetchImpl: failing, health })
    assert.equal(receipt.requests[0].reason, 'fetch_failed')
  }
  assert.equal(asked, TRACKER_OUTAGE_MISSES)
  const skipped = await fetchSeederScrape([hash], { fetchImpl: failing, health })
  assert.equal(asked, TRACKER_OUTAGE_MISSES, 'not asked while open')
  assert.equal(skipped.requests[0].reason, TRACKER_OUTAGE_REASON)
  assert.equal(skipped.requests[0].httpStatus, null)
  assert.equal((await validateSeederScrapeReceipt(skipped, [hash])).ok, true, 'the outage receipt is valid')
  const availability = await seederAvailability({ infoHash: hash, seeders: null }, skipped)
  assert.notEqual(availability.status, 'measured_zero', 'an outage is never a zero')
  assert.equal(availability.seeders, null)
  // Without a breaker (the strict benchmark's own scrape, which keeps the answers it got) nothing is skipped.
  await fetchSeederScrape([hash], { fetchImpl: failing })
  assert.equal(asked, TRACKER_OUTAGE_MISSES + 1)
}

// --- v4 / v5: an open breaker skips the tracker; its row is `tracker_outage`; the receipt validates; the others still count.
const OPENTRACKR = 'udp://tracker.opentrackr.org:1337/announce'
const STEALTH = 'udp://open.stealth.si:80/announce'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const payload = new Uint8Array(bencode.encode({ announce: OPENTRACKR, 'announce-list': [[OPENTRACKR], [STEALTH]],
  info: { name: 'Deadline Show - 01.mkv', length: 1024, 'piece length': 16384, pieces: Buffer.alloc(20) } }))
const hash = (await parseTorrent(payload)).infoHash
/** A fake UDP tracker: `slow` never answers (the exchange fails at once, as a deadline would); the other counts 4 seeders. */
const udpImpl = slow => async (host, port, requested) => {
  if (`udp://${host}:${port}/announce` === slow) throw new Error('udp_failed')
  const hashes = Array.isArray(requested) ? requested : [requested]
  const now = new Date().toISOString()
  const connection = Buffer.from('0102030405060708', 'hex')
  const connectRequest = Buffer.alloc(16); connectRequest.writeBigUInt64BE(0x41727101980n); connectRequest.writeUInt32BE(5, 12)
  const connectResponse = Buffer.alloc(16); connectResponse.writeUInt32BE(5, 4); connection.copy(connectResponse, 8)
  const scrapeRequest = Buffer.alloc(16 + 20 * hashes.length); connection.copy(scrapeRequest); scrapeRequest.writeUInt32BE(2, 8); scrapeRequest.writeUInt32BE(6, 12)
  hashes.forEach((value, i) => Buffer.from(value, 'hex').copy(scrapeRequest, 16 + 20 * i))
  const scrapeResponse = Buffer.alloc(8 + 12 * hashes.length); scrapeResponse.writeUInt32BE(2); scrapeResponse.writeUInt32BE(6, 4)
  hashes.forEach((_value, i) => scrapeResponse.writeUInt32BE(4, 8 + 12 * i))
  const packet = (action, tx, request, response) => ({ action, transactionId: tx, startedAt: now, finishedAt: now,
    requestBase64: request.toString('base64'), requestSha256: sha(request), responseBase64: response.toString('base64'),
    responseSha256: sha(response), responseAddress: '127.0.0.1', responsePort: port })
  return { remoteAddress: '127.0.0.1', packets: [packet(0, 5, connectRequest, connectResponse), packet(2, 6, scrapeRequest, scrapeResponse)] }
}
const httpImpl = async () => { throw new Error('ECONNREFUSED') }
{
  const health = createTrackerHealth({ now: () => 0 })
  const ask = () => fetchAnnounceScrape(payload, hash, { clientTrackers: [OPENTRACKR, STEALTH], udpImpl: udpImpl(STEALTH), httpImpl, health })
  for (let i = 0; i < TRACKER_OUTAGE_MISSES; i++) await ask()
  assert.equal(health.skip(STEALTH), true)
  assert.equal(health.skip(OPENTRACKR), false, 'a tracker that answers stays in')
  const receipt = await ask()
  const row = receipt.trackers.find(each => each.announce === STEALTH)
  assert.equal(row.reason, TRACKER_OUTAGE_REASON)
  assert.deepEqual(row.packets, [])
  const checked = await validateAnnounceScrapeReceipt(receipt, [hash], payload)
  assert.equal(checked.ok, true, checked.reason)
  assert.deepEqual([...checked.counts], [[hash, 4]], "the other trackers' counts stand")
  const publicReceipt = await fetchPublicScrape([hash], { clientTrackers: [OPENTRACKR, STEALTH], udpImpl: udpImpl(STEALTH), httpImpl, health })
  assert.equal(publicReceipt.entries[0].trackers.find(each => each.announce === STEALTH).reason, TRACKER_OUTAGE_REASON)
  assert.equal((await validatePublicScrapeReceipt(publicReceipt, [hash])).ok, true)
  // An injected transport (the strict benchmark replaying stored answers) gets no breaker unless it passes one.
  const injected = await fetchAnnounceScrape(payload, hash, { clientTrackers: [OPENTRACKR, STEALTH], udpImpl: udpImpl(null), httpImpl })
  assert.ok(injected.trackers.every(each => each.reason !== TRACKER_OUTAGE_REASON))
}

// --- A retired tracker (owner 2026-11-02: "drop the nekobt tracker that was so slow" (v74); "we shouldnt even consider anidex.moe",
// "drop the 100% failure rate ones" (v78)) is no longer asked, and a receipt recorded before still names it and validates, so
// recorded runs replay as they were.
{
  const scrape = await import('../common/modules/seasonal/grab/seederScrape.js')
  const { PUBLIC_SCRAPE_TRACKERS, DEFAULT_CLIENT_SCRAPE_TRACKERS, RETIRED_SCRAPE_TRACKERS, announceScrapeTrackers, announceScrapeUrl } = scrape
  const { LEGACY_DEFAULT_CLIENT_SCRAPE_TRACKERS, LEGACY_DEFAULT_CLIENT_SCRAPE_TRACKER_SETS, SCRAPE_TRACKER_RETIREMENTS, scrapeTrackerAllowlistAt } = scrape
  const NEKOBT = 'https://tracker.nekobt.to:443/api/tracker/public/announce'
  const V78 = ['http://anidex.moe:6969/announce', 'http://open.acgnxtracker.com:80/announce', 'udp://exodus.desync.com:6969/announce']
  assert.deepEqual([...RETIRED_SCRAPE_TRACKERS].sort(), [NEKOBT, ...V78].sort())
  for (const url of RETIRED_SCRAPE_TRACKERS) {
    assert.ok(!PUBLIC_SCRAPE_TRACKERS.includes(url) && !DEFAULT_CLIENT_SCRAPE_TRACKERS.includes(url), url)
    assert.ok(!announceScrapeTrackers(payload, [...DEFAULT_CLIENT_SCRAPE_TRACKERS, url]).includes(url), url)
  }
  // The client lists receipts were asked with: before v74 (all four), v74-v77 (the three v78 retired), today's (none).
  assert.deepEqual(LEGACY_DEFAULT_CLIENT_SCRAPE_TRACKER_SETS.map(set => [...set]),
    [[...DEFAULT_CLIENT_SCRAPE_TRACKERS, ...V78].sort(), [...DEFAULT_CLIENT_SCRAPE_TRACKERS, NEKOBT, ...V78].sort()])
  assert.deepEqual([...LEGACY_DEFAULT_CLIENT_SCRAPE_TRACKERS], [...DEFAULT_CLIENT_SCRAPE_TRACKERS, NEKOBT, ...V78].sort())
  const retired = NEKOBT
  assert.ok(!announceScrapeTrackers(payload, [...DEFAULT_CLIENT_SCRAPE_TRACKERS, retired]).includes(retired), 'not asked even if the client announces to it')
  const fresh = await fetchAnnounceScrape(payload, hash, { clientTrackers: [OPENTRACKR, STEALTH, retired], udpImpl: udpImpl(null), httpImpl, health: null })
  assert.ok(fresh.trackers.every(row => row.announce !== retired) && !fresh.clientTrackers.includes(retired))
  assert.equal((await validateAnnounceScrapeReceipt(fresh, [hash], payload)).ok, true)
  const recorded = structuredClone(fresh)
  recorded.clientTrackers = [...recorded.clientTrackers, retired].sort()
  recorded.trackers = [...recorded.trackers, { announce: retired, protocol: 'http', url: `https://tracker.nekobt.to/api/tracker/public/scrape?info_hash=${hash.match(/../g).map(b => `%${b.toUpperCase()}`).join('')}`,
    startedAt: fresh.startedAt, finishedAt: fresh.startedAt, status: 'unavailable', reason: 'fetch_failed', httpStatus: null, bodyBase64: null, bodySha256: null }]
    .sort((a, b) => a.announce < b.announce ? -1 : 1)
  const replayed = await validateAnnounceScrapeReceipt(recorded, [hash], payload)
  assert.equal(replayed.ok, true, replayed.reason)
  const forged = structuredClone(recorded)
  forged.clientTrackers = [...forged.clientTrackers, 'udp://evil.example.invalid:1/announce'].sort()
  assert.equal((await validateAnnounceScrapeReceipt(forged, [hash], payload)).ok, false, 'only a retired tracker may be named beyond the allowlist')
  // A v74-v77 receipt names the v78-retired HTTP trackers it was asked with, and it validates.
  for (const gone of V78.filter(url => url.startsWith('http'))) {
    const era = structuredClone(fresh)
    era.clientTrackers = [...era.clientTrackers, gone].sort()
    const failed = recorded.trackers.find(row => row.announce === retired)
    era.trackers = [...era.trackers, { ...failed, announce: gone, url: announceScrapeUrl(gone, [hash]) }].sort((a, b) => a.announce < b.announce ? -1 : 1)
    const verdict = await validateAnnounceScrapeReceipt(era, [hash], payload)
    assert.equal(verdict.ok, true, `${gone}: ${verdict.reason}`)
  }
  // A private torrent whose only public tracker is anidex.moe is private-only today, and was not to a walk that ran before v78
  // (the report replays it under the allowlist of the record's profile, `scrapeTrackerRetirements`).
  assert.equal(SCRAPE_TRACKER_RETIREMENTS, 2)
  assert.deepEqual([...scrapeTrackerAllowlistAt(SCRAPE_TRACKER_RETIREMENTS)], [...PUBLIC_SCRAPE_TRACKERS].sort())
  assert.deepEqual([...scrapeTrackerAllowlistAt(0)], [...PUBLIC_SCRAPE_TRACKERS, NEKOBT, ...V78].sort())
  const info = { name: 'Anidex Only - 01.mkv', 'piece length': 16384, pieces: Buffer.alloc(20), length: 1, private: 1 }
  const anidexOnly = new Uint8Array(bencode.encode({ announce: V78[0], 'announce-list': [[V78[0]], ['http://tracker.publicbt.com/announce']], info }))
  assert.equal(scrape.privateTrackerOnly(anidexOnly), true)
  assert.deepEqual([0, 1, 2].map(k => scrape.privateTrackerOnly(anidexOnly, { allowlist: scrapeTrackerAllowlistAt(k) })), [false, false, true])
  const freshPublic = await fetchPublicScrape([hash], { clientTrackers: [OPENTRACKR, STEALTH, retired], udpImpl: udpImpl(null), httpImpl, health: null })
  assert.ok(!freshPublic.clientTrackers.includes(retired))
  assert.equal((await validatePublicScrapeReceipt(freshPublic, [hash])).ok, true)
}

console.log('PASS tracker deadline: a tracker that keeps missing its deadline is skipped as an outage, its count unknown (v74)')
