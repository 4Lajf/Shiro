// verified-selection-v10 liveness: the multi-tracker receipt (seeder-scrape-v4), private-only
// torrents, refusals made before any fetch, and the picker's re-measurement of listing zeros.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import bencode from 'bencode'
import parseTorrent from 'parse-torrent'
import { ANNOUNCE_SCRAPE_VERSION, DEFAULT_CLIENT_SCRAPE_TRACKERS, PUBLIC_SCRAPE_TRACKERS, announceScrapeTrackers,
  announceScrapeUrl, fetchSeederScrape, normalizeAnnounceUrl, privateTrackerOnly, seederAvailability, torrentAnnounceFacts,
  validateAnnounceScrapeReceipt, validateSeederScrapeReceipt, PUBLIC_SCRAPE_MAX_HASHES, PUBLIC_SCRAPE_VERSION,
  validatePublicScrapeReceipt, ownTrackerMeasuredZero } from '../common/modules/seasonal/grab/seederScrape.js'
import { fetchAnnounceScrape, fetchPublicScrape } from '../client/lib/announceScrape.js'
import { hydrateSeeders } from '../common/modules/seasonal/grab/hydrateSeeders.js'
import { pickAcceptableRelease } from '../common/modules/seasonal/grab/pick.js'
import { attemptHoldsSizeBand, MAX_DELIVERY_ATTEMPTS, MAX_PREFLIGHT_REFUSALS, selectVerifiedRelease } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { noSeedersFreshlyMeasuredDead } from './benchmark-verdict.mjs'

const NYAA = 'http://nyaa.tracker.wf:7777/announce'
const OPENTRACKR = 'udp://tracker.opentrackr.org:1337/announce'
const STEALTH = 'udp://open.stealth.si:80/announce'
const EU = 'udp://tracker.torrent.eu.org:451/announce'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const info = name => ({ name, length: 1024, 'piece length': 16384, pieces: Buffer.alloc(20) })
const torrent = (announces, { private: isPrivate = false, name = 'Boundary Show - 01.mkv' } = {}) => new Uint8Array(bencode.encode({
  announce: announces[0], 'announce-list': announces.map(url => [url]),
  info: { ...info(name), ...(isPrivate ? { private: 1 } : {}) }
}))
const hashOf = async payload => (await parseTorrent(payload)).infoHash

// --- The allowlist is the client's own default tracker list (minus what cannot answer a scrape).
{
  const util = readFileSync(new URL('../common/modules/util.js', import.meta.url), 'utf8')
  const block = util.match(/ {2}trackers: \[([\s\S]*?)\n {2}\]/)?.[1]
  assert.ok(block, 'util.js default trackers')
  const defaults = [...block.matchAll(/atob\('([^']+)'\)/g)].map(match => normalizeAnnounceUrl(atob(match[1]))).filter(Boolean)
  for (const url of DEFAULT_CLIENT_SCRAPE_TRACKERS) assert.ok(defaults.includes(url), `${url} is a client default`)
  assert.ok(PUBLIC_SCRAPE_TRACKERS.every(url => normalizeAnnounceUrl(url) === url))
  assert.equal(normalizeAnnounceUrl('UDP://Tracker.OpenTrackr.org:1337/announce'), OPENTRACKR)
  assert.equal(normalizeAnnounceUrl('http://tracker.anirena.com/announce'), 'http://tracker.anirena.com:80/announce')
  assert.equal(normalizeAnnounceUrl('http://tracker.bakabt.me:2710/0123/announce.php?passkey=x'), null)
  assert.equal(normalizeAnnounceUrl('wss://tracker.openwebtorrent.com'), null)
  assert.equal(announceScrapeUrl('https://tracker.example.org:443/api/tracker/public/announce', ['11'.repeat(20)]),
    `https://tracker.example.org/api/tracker/public/scrape?info_hash=${'%11'.repeat(20)}`)
  assert.equal(announceScrapeUrl(OPENTRACKR, ['11'.repeat(20)]), null)
}

// --- Private torrents: a passkey tracker alone means nobody outside it can download the release.
{
  const baka = 'http://tracker.bakabt.me:2710/0123456789abcdef0123456789abcdef/announce.php'
  assert.equal(privateTrackerOnly(torrent([baka], { private: true })), true)
  assert.equal(privateTrackerOnly(torrent([baka, OPENTRACKR], { private: true })), false, 'a public tracker can still serve it')
  assert.equal(privateTrackerOnly(torrent([baka])), false, 'not private: DHT and peer exchange still work')
  assert.equal(privateTrackerOnly(new Uint8Array([1, 2, 3])), false)
  assert.deepEqual(torrentAnnounceFacts(torrent([baka, 'udp://evil.invalid:1/announce', OPENTRACKR])).publicAnnounces, [OPENTRACKR])
}

// --- seeder-scrape-v4: every allowlisted tracker the torrent or client announces to, bound to the raw torrent.
// The torrent announces nyaa, opentrackr and stealth itself (plus a tracker off the allowlist);
// the client adds stealth (again) and torrent.eu.org.
const payload = torrent([NYAA, OPENTRACKR, STEALTH, 'http://tracker.minglong.org:8080/announce'])
const hash = await hashOf(payload)
const client = [STEALTH, EU]
assert.deepEqual(announceScrapeTrackers(payload, client), [NYAA, STEALTH, OPENTRACKR, EU].sort())
const httpBody = count => Buffer.concat([Buffer.from('d5:filesd'), ...(count == null ? [] : [Buffer.from('20:'), Buffer.from(hash, 'hex'),
  Buffer.from(`d8:completei${count}e10:incompletei0ee`)]), Buffer.from('ee')])
const udpExchange = seeders => async (host, port, requested) => {
  assert.equal(requested, hash)
  const now = new Date().toISOString()
  const connection = Buffer.from('0102030405060708', 'hex')
  const connectRequest = Buffer.alloc(16); connectRequest.writeBigUInt64BE(0x41727101980n); connectRequest.writeUInt32BE(123, 12)
  const connectResponse = Buffer.alloc(16); connectResponse.writeUInt32BE(123, 4); connection.copy(connectResponse, 8)
  const scrapeRequest = Buffer.alloc(36); connection.copy(scrapeRequest); scrapeRequest.writeUInt32BE(2, 8)
  scrapeRequest.writeUInt32BE(456, 12); Buffer.from(hash, 'hex').copy(scrapeRequest, 16)
  const scrapeResponse = Buffer.alloc(20); scrapeResponse.writeUInt32BE(2); scrapeResponse.writeUInt32BE(456, 4); scrapeResponse.writeUInt32BE(seeders, 8)
  const packet = (action, tx, request, response) => ({ action, transactionId: tx, startedAt: now, finishedAt: now,
    requestBase64: request.toString('base64'), requestSha256: sha(request), responseBase64: response.toString('base64'),
    responseSha256: sha(response), responseAddress: '127.0.0.1', responsePort: port })
  return { remoteAddress: '127.0.0.1', packets: [packet(0, 123, connectRequest, connectResponse), packet(2, 456, scrapeRequest, scrapeResponse)] }
}
const scrape = (counts, extra = {}) => fetchAnnounceScrape(payload, hash, {
  clientTrackers: client,
  httpImpl: async url => {
    assert.equal(url, announceScrapeUrl(NYAA, [hash]))
    const count = counts[NYAA]
    if (count === 'fail') throw new Error('ECONNREFUSED')
    return { status: 200, bytes: new Uint8Array(httpBody(count)) }
  },
  udpImpl: async (host, port, requested) => {
    const url = normalizeAnnounceUrl(`udp://${host}:${port}/announce`)
    const count = counts[url]
    if (count === 'fail' || count == null) throw new Error('timeout')
    return udpExchange(count)(host, port, requested)
  },
  ...extra
})

const dead = await scrape({ [NYAA]: null, [OPENTRACKR]: 0, [STEALTH]: 0, [EU]: 'fail' })
assert.equal(dead.version, ANNOUNCE_SCRAPE_VERSION)
assert.deepEqual(dead.torrentTrackers, [NYAA, STEALTH, OPENTRACKR].sort(), "the receipt names the torrent's own allowlisted trackers")
assert.deepEqual(dead.trackers.map(row => row.announce), [NYAA, STEALTH, OPENTRACKR, EU].sort())
assert.deepEqual(dead.trackers.map(row => row.status), ['fetched', 'fetched', 'fetched', 'unavailable'])
let checked = await validateAnnounceScrapeReceipt(dead, [hash], payload)
assert.equal(checked.ok, true, checked.reason)
assert.deepEqual([...checked.counts], [[hash, 0]], "two of the torrent's own trackers answered 0 and none more: a dead swarm")
assert.equal(checked.trackerCounts.has(NYAA), false, 'nyaa answered without the hash: it never counted it')
assert.equal((await seederAvailability({ infoHash: hash }, dead, payload)).status, 'measured_zero')
assert.equal((await seederAvailability({ infoHash: hash }, dead)).status, 'measurement_missing', 'the raw torrent is mandatory')
assert.equal((await seederAvailability({ infoHash: hash }, dead, payload, { asOfMs: Date.now() + 11 * 60_000 })).status,
  'measurement_missing', 'an old receipt says nothing about the swarm now')

const oneZero = await scrape({ [NYAA]: null, [OPENTRACKR]: 0, [STEALTH]: 'fail', [EU]: 'fail' })
assert.equal((await seederAvailability({ infoHash: hash }, oneZero, payload)).status, 'measurement_missing',
  'one tracker\'s zero is not a dead swarm')
const live = await scrape({ [NYAA]: 0, [OPENTRACKR]: 0, [STEALTH]: 3, [EU]: 'fail' })
assert.deepEqual([...(await validateAnnounceScrapeReceipt(live, [hash], payload)).counts], [[hash, 3]], 'any seeder anywhere is live')
assert.equal((await seederAvailability({ infoHash: hash }, live, payload)).seeders, 3)
assert.equal((await validateSeederScrapeReceipt(live, [hash], { torrentPayload: payload })).ok, true, 'the shared validator dispatches v4')

for (const [label, mutate] of [
  ['tracker dropped', row => { row.trackers.pop() }],
  ['foreign client tracker', row => { row.clientTrackers = [...row.clientTrackers, 'udp://evil.invalid:1/announce'].sort() }],
  ['client tracker removed', row => { row.clientTrackers = [STEALTH] }],
  ['body swapped', row => { row.trackers[0].bodyBase64 = Buffer.from(httpBody(9)).toString('base64') }],
  ['http url', row => { row.trackers[0].url = row.trackers[0].url.replace('nyaa', 'evil') }],
  ['udp count', row => { row.trackers.find(t => t.announce === STEALTH).packets[1].responseBase64 = Buffer.alloc(20).toString('base64') }],
  ['udp port', row => { row.trackers.find(t => t.announce === STEALTH).remotePort = 1337 }],
  ['failure hides an answer', row => { Object.assign(row.trackers.find(t => t.announce === STEALTH), { status: 'unavailable', reason: 'whatever' }) }],
  ['torrent digest', row => { row.torrentSha256 = '0'.repeat(64) }],
  ['own trackers widened', row => { row.torrentTrackers = [...row.torrentTrackers, EU].sort() }],
  ['own trackers narrowed', row => { row.torrentTrackers = [OPENTRACKR] }],
  ['budget', row => { row.finishedAt = new Date(Date.parse(row.startedAt) + 60_000).toISOString() }]
]) {
  const changed = structuredClone(live); mutate(changed)
  assert.equal((await validateAnnounceScrapeReceipt(changed, [hash], payload)).ok, false, label)
}
{
  // A receipt written before `torrentTrackers` existed still validates: the validator reads the
  // torrent's own trackers from the raw torrent either way.
  const legacy = structuredClone(dead); delete legacy.torrentTrackers
  assert.deepEqual([...(await validateAnnounceScrapeReceipt(legacy, [hash], payload)).counts], [[hash, 0]])
}

// --- A dead swarm rests on the torrent's OWN trackers. A client-default tracker answers 0 for any
// hash it never saw, so client zeros are no evidence; a client seeder still is (the client reaches it).
{
  const OWN = 'http://sukebei.tracker.wf:8888/announce'
  const RETIRED = 'http://anidex.moe:6969/announce'
  const ANIRENA = 'http://tracker.anirena.com:80/announce'
  // The torrent also announces anidex.moe, retired in v78: never asked now, still read where an older receipt names it.
  const own = torrent([OWN, RETIRED, 'http://tracker.acgnx.se/announce'], { name: 'Mirror Only - 01.mkv' })
  const ownHash = await hashOf(own)
  const clientFour = [OPENTRACKR, STEALTH, EU, ANIRENA].sort()
  const body = count => new Uint8Array(Buffer.concat([Buffer.from('d5:filesd20:'), Buffer.from(ownHash, 'hex'),
    Buffer.from(`d8:completei${count}e10:incompletei0ee`), Buffer.from('ee')]))
  const run = (counts, ownAnswer = 'fail') => fetchAnnounceScrape(own, ownHash, {
    clientTrackers: clientFour,
    httpImpl: async url => {
      const count = url === announceScrapeUrl(OWN, [ownHash]) ? ownAnswer : counts[ANIRENA]
      if (count === 'fail') throw new Error('ECONNREFUSED')
      return { status: 200, bytes: body(count) }
    },
    udpImpl: async (host, port) => {
      const count = counts[normalizeAnnounceUrl(`udp://${host}:${port}/announce`)]
      const exchange = await udpExchange(count)(host, port, hash)
      // Re-target the canned exchange at this torrent's hash.
      const scrape = exchange.packets[1]
      const request = Buffer.from(scrape.requestBase64, 'base64'); Buffer.from(ownHash, 'hex').copy(request, 16)
      Object.assign(scrape, { requestBase64: request.toString('base64'), requestSha256: sha(request) })
      return exchange
    }
  })
  const zeros = Object.fromEntries(clientFour.map(url => [url, 0]))
  const clientOnly = await run(zeros)
  assert.deepEqual(clientOnly.torrentTrackers, [OWN])
  assert.deepEqual(clientOnly.trackers.map(row => [row.announce, row.status]),
    [OWN, ...clientFour].sort().map(url => [url, url === OWN ? 'unavailable' : 'fetched']))
  const result = await validateAnnounceScrapeReceipt(clientOnly, [ownHash], own)
  assert.equal(result.ok, true, result.reason)
  assert.equal(result.trackerCounts.size, 4, 'four client trackers answered 0')
  assert.equal((await seederAvailability({ infoHash: ownHash }, clientOnly, own)).status, 'measurement_missing',
    'own tracker unavailable plus four client zeros is not a dead swarm')
  const oneOwn = await run(zeros, 0)
  assert.equal((await seederAvailability({ infoHash: ownHash }, oneOwn, own)).status, 'measurement_missing',
    'one own zero plus client zeros is not a dead swarm')
  // An own tracker's zero counts only from a tracker the receipt names: one taken since anidex.moe retired has no own zero,
  // and one recorded before (anidex answering 0, its own nyaa mirror unavailable) still reads the zero it read then.
  assert.equal(await ownTrackerMeasuredZero({ infoHash: ownHash }, [clientOnly], own), false)
  assert.equal(await ownTrackerMeasuredZero({ infoHash: ownHash }, [oneOwn], own), true)
  const recorded = structuredClone(clientOnly)
  const zeroRow = oneOwn.trackers.find(row => row.announce === OWN)
  const retiredRow = { ...zeroRow, announce: RETIRED, url: announceScrapeUrl(RETIRED, [ownHash]), startedAt: recorded.startedAt, finishedAt: recorded.startedAt }
  recorded.trackers = [...recorded.trackers, retiredRow].sort((a, b) => a.announce < b.announce ? -1 : 1)
  recorded.torrentTrackers = [OWN, RETIRED].sort()
  const recordedCheck = await validateAnnounceScrapeReceipt(recorded, [ownHash], own)
  assert.equal(recordedCheck.ok, true, recordedCheck.reason)
  assert.equal(await ownTrackerMeasuredZero({ infoHash: ownHash }, [recorded], own), true, 'a recorded own zero from a since-retired tracker')
  const clientLive = await run({ ...zeros, [STEALTH]: 2 })
  assert.equal((await seederAvailability({ infoHash: ownHash }, clientLive, own)).seeders, 2, 'a seeder on a client tracker is live')
  const selection = { ok: false, reason: 'no_seeders', skips: [], pick: null, deliverySelection: { attempts: [
    { decision: 'rejected', reason: 'dead_swarm', selected: { infoHash: ownHash }, selectedFileVerification: { seederScrape: clientOnly } }] } }
  assert.equal(noSeedersFreshlyMeasuredDead(selection, new Date().toISOString(), { candidatePool: [{ title: 'mirror', infoHash: ownHash }] }),
    false, 'the verdict does not cover a hash on client-tracker answers alone')
}
assert.equal((await validateAnnounceScrapeReceipt(live, [hash], torrent([NYAA, OPENTRACKR], { name: 'Other.mkv' }))).ok, false,
  'a receipt cannot be moved to another torrent')
assert.equal(await fetchAnnounceScrape(torrent(['http://tracker.bakabt.me:2710/0123/announce.php'], { private: true }), await hashOf(torrent(['http://tracker.bakabt.me:2710/0123/announce.php'], { private: true })), {
  httpImpl: () => { throw new Error('no request') }, udpImpl: () => { throw new Error('no request') }
}), null, 'a private-tracker-only torrent is never scraped')
assert.equal(await fetchAnnounceScrape(payload, '22'.repeat(20), { httpImpl: () => { throw new Error('no request') } }), null,
  'the torrent must be the hash asked about')
const badBody = await scrape({ [OPENTRACKR]: 0, [STEALTH]: 0, [EU]: 0 }, { httpImpl: async () => ({ status: 200, bytes: new Uint8Array(Buffer.from('<html>')) }) })
assert.equal(badBody.trackers[0].status, 'unavailable')
assert.equal(badBody.trackers[0].reason, 'invalid_response')
assert.equal((await validateAnnounceScrapeReceipt(badBody, [hash], payload)).ok, true, 'a tracker\'s garbage is its own failure')

// --- The walk: a private torrent and a v4 dead swarm are proven unusable; inconclusive stays unknown.
const verifiedInspection = extra => ({ manifest: { files: [{ path: 'Boundary Show - 01.mkv' }] }, deliverySelectedFileIndexes: [0],
  deliveryWholePackFallback: false, verification: { verdict: 'verified' }, ...extra })
const rows = [{ title: 'Boundary Show - 01 [private]', infoHash: '1'.repeat(40), seeders: null },
  { title: 'Boundary Show - 01 [public]', infoHash: hash, seeders: null }]
const privatePayload = torrent(['http://tracker.bakabt.me:2710/0123/announce.php'], { private: true })
{
  const walk = await selectVerifiedRelease({ items: rows, picker: async pool => ({ ok: true, item: pool[0] }),
    inspectCandidate: async item => item === rows[0]
      ? verifiedInspection({ preparedPayload: privatePayload })
      : verifiedInspection({ preparedPayload: payload, seederScrape: live }) })
  assert.deepEqual(walk.attempts.map(a => [a.decision, a.reason]), [['rejected', 'private_tracker_only'], ['accepted', 'verified_delivery']],
    'a private torrent is refused and the walk moves on to a live public one')
  assert.equal(walk.result.item, rows[1])
  assert.equal(attemptHoldsSizeBand(false, 'private_tracker_only'), false, 'a private torrent leaves the band with no survivor')
}
{
  // A verified private torrent is refused even with files proven and availability unknown: it is never the fallback.
  const walk = await selectVerifiedRelease({ items: rows.slice(0, 1), picker: async pool => ({ ok: true, item: pool[0] }),
    inspectCandidate: async () => verifiedInspection({ preparedPayload: privatePayload }) })
  assert.equal(walk.ok, false)
  assert.equal(walk.attempts[0].reason, 'private_tracker_only')
}
{
  // A receipt taken for another torrent proves nothing about this one.
  const walk = await selectVerifiedRelease({ items: rows.slice(0, 1), picker: async pool => ({ ok: true, item: pool[0] }),
    inspectCandidate: async () => verifiedInspection({ preparedPayload: payload, seederScrape: dead }) })
  assert.deepEqual(walk.attempts.map(a => [a.availability.status, a.reason]), [['invalid_evidence', 'availability_invalid']])
}
{
  const own = rows.map(row => ({ ...row, infoHash: hash }))
  const walk = await selectVerifiedRelease({ items: [own[0]], picker: async pool => ({ ok: true, item: pool[0] }),
    inspectCandidate: async () => verifiedInspection({ preparedPayload: payload, seederScrape: dead }) })
  assert.equal(walk.ok, false)
  assert.deepEqual(walk.attempts.map(a => a.reason), ['dead_swarm'], 'a v4 dead swarm is refused, not delivered unknown')
  const unknown = await selectVerifiedRelease({ items: [own[0]], picker: async pool => ({ ok: true, item: pool[0] }),
    inspectCandidate: async () => verifiedInspection({ preparedPayload: payload, seederScrape: oneZero }) })
  assert.equal(unknown.ok, true)
  assert.equal(unknown.reason, 'verified_delivery_availability_unknown', 'an inconclusive v4 receipt keeps the old fallback')
  const alive = await selectVerifiedRelease({ items: [own[0]], picker: async pool => ({ ok: true, item: pool[0] }),
    inspectCandidate: async () => verifiedInspection({ preparedPayload: payload, seederScrape: live }) })
  assert.equal(alive.reason, 'verified_delivery')
}

// --- Refusals before any fetch (nyaa deleted the listing) no longer spend the 7 inspections.
{
  const pool = Array.from({ length: 30 }, (_, index) => ({ title: `Boundary Show - 01 [${index}]`, seeders: 9,
    infoHash: (index + 1).toString(16).padStart(40, '0'), host: 'nyaa', guid: `https://nyaa.si/view/${index + 1}` }))
  const deletedFirst = 6
  let inspections = 0
  const walk = await selectVerifiedRelease({ items: pool, picker: async remaining => ({ ok: true, item: remaining[0] }),
    confirmExists: async item => ({ verdict: Number(item.guid.split('/').pop()) <= deletedFirst ? 'deleted' : 'exists', url: item.guid }),
    inspectCandidate: async () => { inspections++; return verifiedInspection({ verification: { verdict: 'ambiguous' } }) } })
  assert.equal(walk.reason, 'delivery_attempt_limit')
  assert.equal(inspections, MAX_DELIVERY_ATTEMPTS, 'six deleted listings first still leave all seven inspections')
  assert.equal(walk.attempts.filter(a => a.reason === 'deleted_on_nyaa').length, deletedFirst)
  let none = 0
  const allDeleted = await selectVerifiedRelease({ items: pool, picker: async remaining => ({ ok: true, item: remaining[0] }),
    confirmExists: async item => ({ verdict: 'deleted', url: item.guid }),
    inspectCandidate: async () => { none++; return verifiedInspection() } })
  assert.equal(allDeleted.reason, 'delivery_attempt_limit')
  assert.equal(allDeleted.attempts.length, MAX_PREFLIGHT_REFUSALS, 'deleted refusals have their own bound')
  assert.equal(none, 0)
}

// --- A pool of listing zeros is re-measured once before the picker gives up.
const h1 = '11'.repeat(20); const h2 = '22'.repeat(20)
const body = rows => Buffer.concat([Buffer.from('d5:filesd'), ...rows.flatMap(([value, count]) => [
  Buffer.from('20:'), Buffer.from(value, 'hex'), Buffer.from(count == null ? 'de' : `d8:completei${count}ee`)]), Buffer.from('ee')])
const mock = rows => async url => { const response = new Response(body(rows)); Object.defineProperty(response, 'url', { value: url }); return response }
const target = { anilistId: 42, titles: ['Boundary Show'], rawSearchTitles: ['Boundary Show'], nextEpisode: 1,
  episodes: 12, latestAired: 12, seasonHint: 1, format: 'TV', resolution: '1080', duration: 24 }
const settings = { enabled: true, resolution: '1080', groupAllow: [], groupDeny: [] }
const zeros = [h1, h2].map((value, i) => ({ title: `[SubsPlease] Boundary Show - 01 (1080p) [${i}]`, infoHash: value,
  seeders: 0, trusted: true, size: '1 GiB', kind: 'torrent', host: 'nyaa' }))
{
  let calls = 0
  const plain = await pickAcceptableRelease(zeros, target, settings, { scrapeSeeders: async () => { calls++; throw new Error('no scrape') } })
  assert.equal(plain.reason, 'no_seeders')
  assert.equal(calls, 0, 'without the opt-in a listing zero is final (older benchmark profiles replay this way)')
  const confirmed = await pickAcceptableRelease(zeros, target, settings, { confirmListingZeros: true,
    scrapeSeeders: async hashes => { calls++; return fetchSeederScrape(hashes, { fetchImpl: mock([[h1, 0], [h2, 0]]) }) } })
  assert.equal(confirmed.reason, 'no_seeders')
  assert.equal(calls, 1, 'one batched scrape per host')
  assert.equal(confirmed.pick.seederScrapes.length, 1, 'the zeros now carry a receipt')
  assert.ok(noSeedersFreshlyMeasuredDead({ ok: false, reason: 'no_seeders', skips: confirmed.skips, pick: confirmed.pick },
    new Date().toISOString(), { candidatePool: zeros }), 'a re-measured all-dead pool is proven unreachable')
  assert.equal(noSeedersFreshlyMeasuredDead({ ok: false, reason: 'no_seeders', skips: plain.skips, pick: plain.pick },
    new Date().toISOString(), { candidatePool: zeros }), false, 'a listing zero alone is not proof')
  const missed = { title: 'Boundary Show Other Name 01-26 (DVD) - Central Anime', infoHash: '44'.repeat(20), seeders: 11 }
  assert.equal(noSeedersFreshlyMeasuredDead({ ok: false, reason: 'no_seeders', pick: confirmed.pick,
    skips: [...confirmed.skips, { reason: 'no_match', hash: missed.infoHash, title: missed.title }] },
  new Date().toISOString(), { candidatePool: [...zeros, missed] }), false, 'a live release the matcher refused keeps the entry reachable')
  const revived = await pickAcceptableRelease(zeros, target, settings, { confirmListingZeros: true,
    scrapeSeeders: async hashes => fetchSeederScrape(hashes, { fetchImpl: mock([[h1, 0], [h2, 12]]) }) })
  assert.equal(revived.ok, true)
  assert.equal(revived.item.infoHash, h2, 'a tracker count above zero puts a lagging listing back')
  assert.equal(revived.item.seeders, 0, 'the discovery row keeps its listing count')
  assert.equal(revived.item.seederScrape.version, 'seeder-scrape-v1')
  const hydrated = await hydrateSeeders(revived.item, { scrape: () => { throw new Error('must replay the picker receipt') } })
  assert.equal(hydrated.seeders, 12)
  assert.equal(hydrated.sourceSeeders, 0)
  const silent = await pickAcceptableRelease(zeros, target, settings, { confirmListingZeros: true,
    scrapeSeeders: async hashes => fetchSeederScrape(hashes, { fetchImpl: mock([]) }) })
  assert.equal(silent.reason, 'no_seeders', 'a tracker that does not answer leaves the listing zero standing')
  const mixed = await pickAcceptableRelease([zeros[0], { ...zeros[1], seeders: null }], target, settings, { confirmListingZeros: true,
    scrapeSeeders: async hashes => { assert.deepEqual(hashes, [h2], 'a pool with an unmeasured row scrapes only that row'); return fetchSeederScrape(hashes, { fetchImpl: mock([[h2, 4]]) }) } })
  assert.equal(mixed.item.infoHash, h2)
}

// --- The verdict counts a private refusal and a v4 dead receipt as proven unusable.
{
  const now = new Date().toISOString()
  const selection = { ok: false, reason: 'no_seeders', skips: [], pick: null, deliverySelection: { attempts: [
    { decision: 'rejected', reason: 'private_tracker_only', selected: { infoHash: '33'.repeat(20) } },
    { decision: 'rejected', reason: 'dead_swarm', selected: { infoHash: hash }, selectedFileVerification: { seederScrape: dead } }
  ] } }
  const pool = [{ title: 'private', infoHash: '33'.repeat(20) }, { title: 'dead', infoHash: hash }]
  assert.equal(noSeedersFreshlyMeasuredDead(selection, now, { candidatePool: pool }), true)
  const unanswered = structuredClone(selection)
  unanswered.deliverySelection.attempts[1].selectedFileVerification.seederScrape.trackers.forEach(row => { row.status = 'unavailable' })
  assert.equal(noSeedersFreshlyMeasuredDead(unanswered, now, { candidatePool: pool }), false, 'a v4 receipt with no two answers covers nothing')
  const unnamed = structuredClone(selection)
  delete unnamed.deliverySelection.attempts[1].selectedFileVerification.seederScrape.torrentTrackers
  assert.equal(noSeedersFreshlyMeasuredDead(unnamed, now, { candidatePool: pool }), false,
    "a v4 receipt that does not name the torrent's own trackers cannot show its zeros were theirs")
}

// --- seeder-scrape-v5 (profile v24): listing zeros nyaa's tracker kept at zero, asked again by hash on the client's trackers.
{
  const publicClient = [NYAA, OPENTRACKR, STEALTH].sort()
  const udpFor = seeders => async (host, port, requested) => {
    const now = new Date().toISOString()
    const connection = Buffer.from('0102030405060708', 'hex')
    const connectRequest = Buffer.alloc(16); connectRequest.writeBigUInt64BE(0x41727101980n); connectRequest.writeUInt32BE(123, 12)
    const connectResponse = Buffer.alloc(16); connectResponse.writeUInt32BE(123, 4); connection.copy(connectResponse, 8)
    const scrapeRequest = Buffer.alloc(36); connection.copy(scrapeRequest); scrapeRequest.writeUInt32BE(2, 8)
    scrapeRequest.writeUInt32BE(456, 12); Buffer.from(requested, 'hex').copy(scrapeRequest, 16)
    const scrapeResponse = Buffer.alloc(20); scrapeResponse.writeUInt32BE(2); scrapeResponse.writeUInt32BE(456, 4); scrapeResponse.writeUInt32BE(seeders, 8)
    const packet = (action, tx, request, response) => ({ action, transactionId: tx, startedAt: now, finishedAt: now,
      requestBase64: request.toString('base64'), requestSha256: sha(request), responseBase64: response.toString('base64'),
      responseSha256: sha(response), responseAddress: '127.0.0.1', responsePort: port })
    return { remoteAddress: '127.0.0.1', packets: [packet(0, 123, connectRequest, connectResponse), packet(2, 456, scrapeRequest, scrapeResponse)] }
  }
  // counts[hash][tracker]: a number, 'fail', or null (HTTP: answered without the hash; UDP: no reply).
  const publicScrape = counts => async hashes => fetchPublicScrape(hashes, {
    clientTrackers: publicClient,
    httpImpl: async url => {
      const requested = hashes.find(value => url === announceScrapeUrl(NYAA, [value]))
      assert.ok(requested, 'one HTTP scrape per hash')
      const count = counts[requested]?.[NYAA]
      if (count === 'fail') throw new Error('ECONNREFUSED')
      return { status: 200, bytes: new Uint8Array(body(count == null ? [] : [[requested, count]])) }
    },
    udpImpl: async (host, port, requested) => {
      const count = counts[requested]?.[normalizeAnnounceUrl(`udp://${host}:${port}/announce`)]
      if (count === 'fail' || count == null) throw new Error('timeout')
      return udpFor(count)(host, port, requested)
    }
  })
  const receipt = await publicScrape({ [h1]: { [NYAA]: 0, [OPENTRACKR]: 0, [STEALTH]: 0 }, [h2]: { [NYAA]: 0, [OPENTRACKR]: 2, [STEALTH]: 'fail' } })([h2, h1])
  assert.equal(receipt.version, PUBLIC_SCRAPE_VERSION)
  assert.deepEqual(receipt.hashes, [h1, h2])
  assert.deepEqual(receipt.entries.map(entry => entry.trackers.map(row => row.announce)), [publicClient, publicClient])
  const checked = await validatePublicScrapeReceipt(receipt, [h1, h2])
  assert.equal(checked.ok, true, checked.reason)
  assert.deepEqual([...checked.counts], [[h2, 2]], 'a seeder on any client tracker is live; zeros are no measurement')
  assert.deepEqual([...checked.answered], [[h1, 3], [h2, 2]])
  assert.equal((await validateSeederScrapeReceipt(receipt, [h1, h2])).ok, true, 'the shared validator dispatches v5')
  assert.equal((await seederAvailability({ infoHash: h2 }, receipt)).status, 'measured_live')
  assert.equal((await seederAvailability({ infoHash: h1 }, receipt)).status, 'measurement_missing', 'a v5 zero is never a dead swarm')
  for (const [label, mutate] of [
    ['entry dropped', row => { row.entries.pop() }],
    ['tracker dropped', row => { row.entries[1].trackers.pop() }],
    ['foreign client tracker', row => { row.clientTrackers = [...row.clientTrackers, 'udp://evil.invalid:1/announce'].sort() }],
    ['udp count', row => { row.entries[1].trackers.find(t => t.announce === OPENTRACKR).packets[1].responseBase64 = Buffer.alloc(20).toString('base64') }],
    ['udp hash', row => {
      const index = row.entries[1].trackers.findIndex(t => t.announce === OPENTRACKR)
      row.entries[1].trackers[index] = structuredClone(row.entries[0].trackers[index])
    }],
    ['http body', row => { row.entries[0].trackers.find(t => t.announce === NYAA).bodyBase64 = Buffer.from(body([[h1, 7]])).toString('base64') }],
    ['failure hides an answer', row => { Object.assign(row.entries[1].trackers.find(t => t.announce === OPENTRACKR), { status: 'unavailable', reason: 'whatever' }) }],
    ['entry order', row => { row.entries.reverse() }],
    ['budget', row => { row.finishedAt = new Date(Date.parse(row.startedAt) + 60_000).toISOString() }]
  ]) {
    const changed = structuredClone(receipt); mutate(changed)
    assert.equal((await validatePublicScrapeReceipt(changed, [h1, h2])).ok, false, label)
  }
  assert.equal(await fetchPublicScrape([h1], { clientTrackers: ['udp://evil.invalid:1/announce'] }), null, 'no allowlisted tracker, nothing asked')
  assert.equal(await fetchPublicScrape(Array.from({ length: PUBLIC_SCRAPE_MAX_HASHES + 1 }, (_, i) => String(i + 10).repeat(20))), null)

  const allZeroCounts = { [NYAA]: 0, [OPENTRACKR]: 0, [STEALTH]: 0 }
  // The picker: nyaa keeps both zeros, the public trackers revive h2 only.
  const nyaaZero = hashes => fetchSeederScrape(hashes, { fetchImpl: mock([[h1, 0], [h2, 0]]) })
  const sources = []
  const revived = await pickAcceptableRelease(zeros, target, settings, { confirmListingZeros: true, confirmListingZerosPublic: true,
    scrapeSeeders: async (hashes, { source } = {}) => {
      sources.push(source)
      return source === 'public' ? publicScrape({ [h1]: { [NYAA]: 0, [OPENTRACKR]: 0, [STEALTH]: 0 }, [h2]: { [NYAA]: 0, [OPENTRACKR]: 3, [STEALTH]: 1 } })(hashes) : nyaaZero(hashes)
    } })
  assert.deepEqual(sources, ['nyaa', 'public'])
  assert.equal(revived.ok, true)
  assert.equal(revived.item.infoHash, h2, 'a seeder on a client tracker revives the row')
  assert.equal(revived.item.seederScrape.version, PUBLIC_SCRAPE_VERSION)
  assert.equal((await hydrateSeeders(revived.item, { scrape: () => { throw new Error('must replay the picker receipt') } })).seeders, 3)
  assert.equal((await seederAvailability(revived.item, revived.item.seederScrape)).seeders, 3)
  const without = await pickAcceptableRelease(zeros, target, settings, { confirmListingZeros: true,
    scrapeSeeders: async (hashes, { source } = {}) => { assert.notEqual(source, 'public', 'older profiles never ask'); return nyaaZero(hashes) } })
  assert.equal(without.reason, 'no_seeders')
  const nyaaRevives = []
  await pickAcceptableRelease(zeros, target, settings, { confirmListingZeros: true, confirmListingZerosPublic: true,
    scrapeSeeders: async (hashes, { source } = {}) => { nyaaRevives.push(source); return fetchSeederScrape(hashes, { fetchImpl: mock([[h1, 0], [h2, 5]]) }) } })
  assert.deepEqual(nyaaRevives, ['nyaa'], 'a pool nyaa already revived asks nobody else')
  // Rows no listing counted (SeaDex ships none) are scraped per resolution rung; a rung nyaa measures all dead is asked again too.
  const unmeasured = zeros.map(row => ({ ...row, seeders: null }))
  const rungSources = []
  const rung = await pickAcceptableRelease(unmeasured, target, settings, { confirmListingZeros: true, confirmListingZerosPublic: true,
    scrapeSeeders: async (hashes, { source } = {}) => {
      rungSources.push(source)
      return source === 'public' ? publicScrape({ [h1]: { [NYAA]: 0, [OPENTRACKR]: 4, [STEALTH]: 0 }, [h2]: allZeroCounts })(hashes) : nyaaZero(hashes)
    } })
  assert.deepEqual(rungSources, ['nyaa', 'public'])
  assert.equal(rung.ok, true)
  assert.equal(rung.item.infoHash, h1, 'an unmeasured row nyaa counts 0 is revived by a client tracker seeder')
  assert.equal(rung.item.seederScrape.version, PUBLIC_SCRAPE_VERSION)
  assert.equal((await hydrateSeeders(rung.item, { scrape: () => { throw new Error('must replay the picker receipt') } })).seeders, 4)

  // The dead pool (v24): nyaa's zero and a v5 entry with >= 2 trackers counting the hash, none above 0.
  const allZero = { [NYAA]: 0, [OPENTRACKR]: 0, [STEALTH]: 0 }
  const deadPick = async counts => pickAcceptableRelease(zeros, target, settings, { confirmListingZeros: true, confirmListingZerosPublic: true,
    scrapeSeeders: async (hashes, { source } = {}) => source === 'public' ? publicScrape(counts)(hashes) : nyaaZero(hashes) })
  const v24 = 'all_content_verified_selection_v24'
  const dead19 = await deadPick({ [h1]: allZero, [h2]: allZero })
  assert.equal(dead19.reason, 'no_seeders')
  assert.equal(dead19.pick.seederScrapes.map(r => r.version).join(), 'seeder-scrape-v1,seeder-scrape-v5')
  const proof = (picked, policy = v24) => noSeedersFreshlyMeasuredDead({ ok: false, reason: 'no_seeders', policy, skips: picked.skips, pick: picked.pick },
    new Date().toISOString(), { candidatePool: zeros })
  assert.equal(proof(dead19), true, 'every tracker counted both hashes and none a seeder: a dead pool')
  const thin = await deadPick({ [h1]: allZero, [h2]: { [NYAA]: null, [OPENTRACKR]: 0, [STEALTH]: 'fail' } })
  assert.equal(thin.reason, 'no_seeders')
  assert.equal(proof(thin), false, 'one tracker counting h2 is not enough: the pool stays unconfirmed (fail closed)')
  const silent19 = await pickAcceptableRelease(zeros, target, settings, { confirmListingZeros: true, confirmListingZerosPublic: true,
    scrapeSeeders: async (hashes, { source } = {}) => source === 'public'
      ? publicScrape({ [h1]: { [NYAA]: 'fail', [OPENTRACKR]: 'fail', [STEALTH]: 'fail' }, [h2]: { [NYAA]: 'fail', [OPENTRACKR]: 'fail', [STEALTH]: 'fail' } })(hashes)
      : nyaaZero(hashes) })
  assert.equal(silent19.reason, 'no_seeders')
  assert.equal(proof(silent19), false, 'no public tracker answered: nyaa alone proves nothing under v24 (fail closed)')
  assert.equal(proof(without, 'all_content_verified_selection_v18'), true, 'v18 rows keep the proof they were recorded under')
  assert.equal(proof(without), false, 'a v24 row without its public receipt is unconfirmed')
}

console.log('PASS seeder liveness: v4 announce-list receipts, private-only torrents, free deletion refusals, re-measured listing zeros, public-tracker zeros (v5)')
