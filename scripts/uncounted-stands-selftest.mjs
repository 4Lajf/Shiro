// verified-selection-v18 (`uncountedStands`, benchmark profile v40): a verified release whose swarm no tracker or peer could
// count, and that no tracker of its own announce list measured at zero, outranks every later release of lower standing (the
// owner's rules: unknown seeders count normally; a proven stronger release is never dropped for a weaker one). Measured on the
// fast-loop corpus's recorded live walks (full-d4dac591): 56 delivered shows set such a release aside first (Soredemo Sekai wa
// Utsukushii BD 1080p for Anime-Koi 720p, Futakoi [Jumonji-Giri] for AnimeCenter 522p HunSub); 35 of their v4 receipts carry
// only client-tracker zeros, 21 an own-tracker (opentrackr) zero.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import bencode from 'bencode'
import parseTorrent from 'parse-torrent'
import { ownTrackerMeasuredZero, seederAvailability } from '../common/modules/seasonal/grab/seederScrape.js'
import { fetchAnnounceScrape } from '../client/lib/announceScrape.js'
import { selectVerifiedRelease, uncountedSwarmStands, STRONGER_RELEASE_UNCOUNTED, VERIFIED_SELECTION_VERSION } from '../common/modules/seasonal/grab/verifiedSelection.js'

globalThis.fetch = async () => { throw new Error('Offline fixture') }
assert.equal(VERIFIED_SELECTION_VERSION, 'verified-selection-v21') // v19 keeps v18's hold and adds the size follow-ups' holdEveryWeaker

const OPENTRACKR = 'udp://tracker.opentrackr.org:1337/announce'
const STEALTH = 'udp://open.stealth.si:80/announce'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const torrent = (announces, name) => new Uint8Array(bencode.encode({
  announce: announces[0], 'announce-list': announces.map(url => [url]),
  info: { name, length: 1024, 'piece length': 16384, pieces: Buffer.alloc(20) }
}))
/** A v4 receipt over fake UDP trackers: `counts[announce]` is the seeder count it answers, absent = no answer. */
const v4 = async (payload, hash, client, counts) => fetchAnnounceScrape(payload, hash, {
  clientTrackers: client,
  httpImpl: async () => { throw new Error('ECONNREFUSED') },
  udpImpl: async (host, port, requested) => {
    const count = counts[`udp://${host}:${port}/announce`]
    if (count == null) throw new Error('timeout')
    const now = new Date().toISOString()
    const connection = Buffer.from('0102030405060708', 'hex')
    const connectRequest = Buffer.alloc(16); connectRequest.writeBigUInt64BE(0x41727101980n); connectRequest.writeUInt32BE(5, 12)
    const connectResponse = Buffer.alloc(16); connectResponse.writeUInt32BE(5, 4); connection.copy(connectResponse, 8)
    const scrapeRequest = Buffer.alloc(36); connection.copy(scrapeRequest); scrapeRequest.writeUInt32BE(2, 8)
    scrapeRequest.writeUInt32BE(6, 12); Buffer.from(requested, 'hex').copy(scrapeRequest, 16)
    const scrapeResponse = Buffer.alloc(20); scrapeResponse.writeUInt32BE(2); scrapeResponse.writeUInt32BE(6, 4); scrapeResponse.writeUInt32BE(count, 8)
    const packet = (action, tx, request, response) => ({ action, transactionId: tx, startedAt: now, finishedAt: now,
      requestBase64: request.toString('base64'), requestSha256: sha(request), responseBase64: response.toString('base64'),
      responseSha256: sha(response), responseAddress: '127.0.0.1', responsePort: port })
    return { remoteAddress: '127.0.0.1', packets: [packet(0, 5, connectRequest, connectResponse), packet(2, 6, scrapeRequest, scrapeResponse)] }
  }
})

// --- Which zeros count: only a tracker of the torrent's own announce list.
const payload = torrent([OPENTRACKR], 'Cobalt Journey - 01.mkv')
const hash = (await parseTorrent(payload)).infoHash
const item = { title: '[Grp] Cobalt Journey - 01', infoHash: hash, seeders: null, kind: 'torrent' }
const clientOnlyZero = await v4(payload, hash, [OPENTRACKR, STEALTH], { [STEALTH]: 0 })
const ownZero = await v4(payload, hash, [OPENTRACKR, STEALTH], { [OPENTRACKR]: 0 })
assert.equal((await seederAvailability(item, clientOnlyZero, payload)).status, 'measurement_missing')
assert.equal((await seederAvailability(item, ownZero, payload)).status, 'measurement_missing', 'one own zero is no dead swarm')
assert.equal(await ownTrackerMeasuredZero(item, [clientOnlyZero], payload), false, "a client tracker's zero is no measurement")
assert.equal(await ownTrackerMeasuredZero(item, [ownZero], payload), true, 'an own tracker measured zero')
assert.equal(await ownTrackerMeasuredZero(item, [ownZero], null), true, 'a torrent-bound receipt without its torrent fails closed')
assert.equal(await ownTrackerMeasuredZero(item, [], null), false, 'no receipt at all: nobody measured zero')
assert.equal(await ownTrackerMeasuredZero({ ...item, seeders: 0 }, [], null), true, "a listing zero is the listing's own tracker")
assert.equal(await ownTrackerMeasuredZero(item, [{ ...clientOnlyZero, trackers: [] }], payload), true, 'an unreadable receipt fails closed')
assert.equal(await uncountedSwarmStands(item, [clientOnlyZero], payload), true)
assert.equal(await uncountedSwarmStands(item, [ownZero], payload), false)

// --- The walk.
const target = { anilistId: 20001, titles: ['Cobalt Journey'], rawSearchTitles: ['Cobalt Journey'], format: 'TV',
  nextEpisode: 1, latestAired: 12, episodes: 12, seasonHint: 1, duration: 24, enabled: true }
const settings = { enabled: true, resolution: '1080', autoGrabSize: 'standard', allowUntrustedDownloads: true, groups: [], perShow: {} }
const BASE = { oversizeWalkProof: true, sizeOrdersOnly: true }
const STANDS = { ...BASE, uncountedStands: true }
let n = 100
const row = (group, resolution, seeders, extra = {}) => ({ title: `${group ? `[${group}] ` : ''}Cobalt Journey - 01 [${resolution}p]`,
  infoHash: (n++).toString(16).padStart(40, '0'), seeders, kind: 'torrent', host: 'other', group, resolution, ...extra })
const picker = async (pool) => pool[0]
  ? { ok: true, item: pool[0], parsed: { releaseGroup: pool[0].group || '', resolution: pool[0].resolution }, pick: {} }
  : { ok: false, reason: 'no_acceptable_release' }
const verified = (r, extra = {}) => ({ manifest: { infoHash: r.infoHash, files: [{ path: 'Cobalt Journey - 01.mkv', length: 1e9 }] },
  deliverySelectedFileIndexes: [0], deliveryWholePackFallback: false, verification: { verdict: 'verified' }, ...extra })
const walk = (items, ledger, inspect = async r => verified(r)) => selectVerifiedRelease({ items, target, settings, ledger, picker, inspectCandidate: inspect })

{
  // Soredemo's shape: a BD 1080p release nobody counted, then a weaker counted 720p one.
  const strong = row('Hi10', '1080', null)
  const weak = row('Anime-Koi', '720', 2)
  const before = await walk([strong, weak], BASE)
  assert.equal(before.result.item.infoHash, weak.infoHash, 'before v18: the weaker counted release was delivered')
  const now = await walk([strong, weak], STANDS)
  assert.equal(now.ok, true)
  assert.equal(now.result.item.infoHash, strong.infoHash, 'the stronger uncounted release is delivered')
  assert.equal(now.reason, 'verified_delivery_availability_unknown')
  assert.equal(now.continuationReason, STRONGER_RELEASE_UNCOUNTED)
  assert.equal(now.finalAttemptIndex, 0)
  assert.deepEqual(now.attempts.map(attempt => attempt.reason), ['availability_unproven', STRONGER_RELEASE_UNCOUNTED])
  // Nothing more is inspected once a weaker release is held.
  let inspected = 0
  await walk([strong, weak, row('Other', '480', 9)], STANDS, async r => { inspected++; return verified(r) })
  assert.equal(inspected, 2)
}
{
  // The same standing (resolution, group standing): the counted release still wins.
  const uncounted = row('SubsPlease', '1080', null)
  const counted = row('Erai-raws', '1080', 12)
  const walked = await walk([uncounted, counted], STANDS)
  assert.equal(walked.result.item.infoHash, counted.infoHash)
  assert.equal(walked.reason, 'verified_delivery')
  // A stronger counted release after it also wins.
  const better = await walk([row('', '720', null), row('SubsPlease', '1080', 5)], STANDS)
  assert.equal(better.reason, 'verified_delivery')
  // A frame size states a resolution too (replay of cabe6132, B-Project and Merc Storia): a named 720p release nobody counted
  // never holds a no-name batch that states 1920x1080, which the comparator's tier term cannot read.
  const named720 = { ...row('BakedFish', '720', null), title: '[BakedFish] Cobalt Journey - 01 [720p][AAC].mp4' }
  const noName1080 = { ...row('', '', 4), title: 'Cobalt Journey 01-12 (1920x1080 HEVC2 AAC) (Batch)' }
  const frame = await walk([named720, noName1080], STANDS)
  assert.equal(frame.result.item.infoHash, noName1080.infoHash)
  assert.equal(frame.reason, 'verified_delivery')
  // Soredemo's shape: a tier glued to the name (`[BD_1080p]`) is still 1080p, above a known group's 720p.
  const glued = { ...row('Hi10', '', null), title: '[Hi10]_Cobalt_Journey_[BD_1080p]' }
  const known720 = { ...row('Anime-Koi', '', 3), title: '[Anime-Koi] Cobalt Journey [h264-720p]' }
  const soredemo = await walk([glued, known720], STANDS)
  assert.equal(soredemo.result.item.infoHash, glued.infoHash)
  assert.equal(soredemo.continuationReason, STRONGER_RELEASE_UNCOUNTED)
  // A counted release whose name states no resolution is never held: it may hold a better file (Naruto Shippuden Movie 2 Bonds).
  const unstated = { ...row('', '', 4), title: 'Cobalt Journey 1-12 All Episodes' }
  const quiet = await walk([named720, unstated], STANDS)
  assert.equal(quiet.result.item.infoHash, unstated.infoHash)
  // Nor is one stating a better resolution, whatever ranks above resolution (Kengan Ashura Part 2's extras-entry term).
  const better1080 = { ...row('VARYG', '', 5), title: 'COBALT JOURNEY S01 1080p NF WEB-DL DDP5.1 H 264-VARYG' }
  const kengan = await walk([named720, better1080], STANDS)
  assert.equal(kengan.result.item.infoHash, better1080.infoHash)
}
{
  // An own tracker measured it at zero: it does not stand, and the weaker counted release is delivered as before.
  const strong = { ...row('Hi10', '1080', null), infoHash: hash }
  const weak = row('Anime-Koi', '720', 2)
  const inspect = receipt => async r => r.infoHash === hash ? verified(r, { seederScrape: receipt, preparedPayload: payload }) : verified(r)
  const zeroed = await walk([strong, weak], STANDS, inspect(ownZero))
  assert.equal(zeroed.result.item.infoHash, weak.infoHash, 'an own-tracker zero keeps the old order')
  assert.deepEqual(zeroed.attempts.map(attempt => attempt.reason), ['availability_unproven', 'verified_delivery'])
  const clientZero = await walk([strong, weak], STANDS, inspect(clientOnlyZero))
  assert.equal(clientZero.result.item.infoHash, hash, "only client trackers' zeros: it stands")
  assert.equal(clientZero.continuationReason, STRONGER_RELEASE_UNCOUNTED)
}
{
  // Nothing else verifies: delivered at the end of the walk as before, whatever the flag.
  const strong = row('Hi10', '1080', null)
  const rest = [row('Anime-Koi', '720', 2), row('X', '480', 4)]
  const end = await walk([strong, ...rest], STANDS, async r => r === strong ? verified(r) : { ...verified(r), verification: { verdict: 'ambiguous' } })
  assert.equal(end.result.item.infoHash, strong.infoHash)
  assert.equal(end.continuationReason, 'candidate_pool_exhausted')
}

console.log('PASS uncounted stands: a verified release nobody could count, no own tracker at zero, outranks weaker releases (v18)')
