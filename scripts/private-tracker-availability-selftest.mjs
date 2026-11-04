// Private-tracker availability: a private torrent announcing no public tracker is refused
// (`private_tracker_only`, never scraped, never delivered) AND kept as `privatelyAvailable`,
// with the tracker's HOST only. The passkey in its announce URL must never reach the walk
// result, the grab ledger, the UI text or the strict report row.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import bencode from 'bencode'
import parseTorrent from 'parse-torrent'
import { privateTrackerHosts, privateTrackerOnly, torrentAnnounceFacts } from '../common/modules/seasonal/grab/seederScrape.js'
import { privatelyAvailableRecord, privateTrackerOnlyOutcome, selectVerifiedRelease, VERIFIED_SELECTION_VERSION } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { mergePrivatelyAvailable, privatelyAvailableText, sanitizePrivatelyAvailable, trackerHostLabel } from '../common/modules/seasonal/grab/privateAvailability.js'
import { deliveryWalkFailureReason, eventReasonInfo } from '../common/modules/seasonal/grab/reasons.js'
import { FRESH_UNREACHABLE_REASONS, GROUP_LABEL, NOT_PASS_GROUPS, STATE, UNREACHABLE_REASONS, addVerdict, emptyVerdictTally, reportRowVerdict, verdictLabel } from './benchmark-verdict.mjs'

const PASSKEY = '0f1e2d3c4b5a69788796a5b4c3d2e1f0'
const BAKA = `http://tracker.bakabt.me:2710/${PASSKEY}/announce.php`
const BAKA_QUERY = `https://tracker.bakabt.me/announce.php?passkey=${PASSKEY}`
const OPENTRACKR = 'udp://tracker.opentrackr.org:1337/announce'
const leaks = value => {
  const text = JSON.stringify(value)
  return text.includes(PASSKEY) || text.includes('announce.php') || text.includes('tracker.bakabt.me')
}
const torrent = (announces, { private: isPrivate = false, name = 'Boundary Show - 01.mkv', length = 734003200 } = {}) => new Uint8Array(bencode.encode({
  announce: announces[0], 'announce-list': announces.map(url => [url]),
  info: { name, length, 'piece length': 16384, pieces: Buffer.alloc(20), ...(isPrivate ? { private: 1 } : {}) }
}))
const hashOf = async payload => (await parseTorrent(payload)).infoHash

// --- Hosts only: the announce URL's path and query (where the passkey lives) never survive.
{
  assert.equal(trackerHostLabel(BAKA), 'bakabt.me')
  assert.equal(trackerHostLabel(BAKA_QUERY), 'bakabt.me')
  assert.equal(trackerHostLabel(`http://${PASSKEY}.tracker.example.org/announce`), 'example.org', 'a passkey subdomain is dropped')
  assert.equal(trackerHostLabel('http://tracker.example.co.uk:80/a'), 'example.co.uk')
  assert.equal(trackerHostLabel('udp://10.0.0.5:6969/announce'), '10.0.0.5')
  assert.equal(trackerHostLabel('not a url'), null)
  const payload = torrent([BAKA, BAKA_QUERY], { private: true })
  const facts = torrentAnnounceFacts(payload)
  assert.deepEqual(facts.otherTrackerHosts, ['bakabt.me'])
  assert.equal(Object.hasOwn(facts, 'announces'), false, 'the raw announce list never leaves torrentAnnounceFacts')
  assert.equal(leaks(facts), false)
  assert.deepEqual(privateTrackerHosts(payload), ['bakabt.me'])
  assert.deepEqual(privateTrackerHosts(torrent([BAKA, OPENTRACKR], { private: true })), [], 'not private-only: no private hosts recorded')
  // A record carrying a full announce URL (a malformed caller, a hand-edited ledger) keeps nothing of it.
  const forged = sanitizePrivatelyAvailable({ infoHash: 'a'.repeat(40), trackerHosts: [BAKA, 'bakabt.me', BAKA_QUERY],
    listing: `https://tracker.bakabt.me/download.php?passkey=${PASSKEY}`, name: 'x', extra: BAKA, announce: BAKA })
  assert.deepEqual(forged.trackerHosts, ['bakabt.me'])
  assert.equal(forged.listing, null)
  assert.equal(leaks(forged), false)
  assert.equal(sanitizePrivatelyAvailable({ infoHash: 'nope' }), null)
  assert.equal(sanitizePrivatelyAvailable({ infoHash: 'a'.repeat(40), listing: 'magnet:?xt=urn:btih:aa&tr=' + encodeURIComponent(BAKA) }).listing, null)
}

// --- The walk: refused AND recorded, host only; a public-tracker private torrent is neither.
const target = { anilistId: 42, nextEpisode: 1, titles: ['Boundary Show'] }
const privatePayload = torrent([BAKA], { private: true })
const privateHash = await hashOf(privatePayload)
const mixedPayload = torrent([BAKA, OPENTRACKR], { private: true, name: 'Boundary Show - 01 [mixed].mkv' })
const mixedHash = await hashOf(mixedPayload)
const privateRow = { title: '[Baka] Boundary Show - 01 [BD 1080p]', infoHash: privateHash, seeders: null, host: 'animetosho',
  guid: 'https://animetosho.org/view/baka-boundary-show-01.n1', link: `magnet:?xt=urn:btih:${privateHash}&tr=${encodeURIComponent(BAKA)}` }
const mixedRow = { title: '[Mixed] Boundary Show - 01', infoHash: mixedHash, seeders: null, host: 'nyaa', guid: 'https://nyaa.si/view/7' }
const verified = (payload, name) => ({ preparedPayload: payload,
  manifest: { infoHash: 'x', name, files: [{ path: name, length: 734003200 }] },
  deliverySelectedFileIndexes: [0], deliveryWholePackFallback: false, verification: { verdict: 'verified' } })
const pick = item => ({ ok: true, item, pick: { winner: { matchedEpisode: 1 } } })
let walkRecord
{
  const walk = await selectVerifiedRelease({ items: [privateRow], target, picker: async pool => pick(pool[0]),
    inspectCandidate: async () => verified(privatePayload, 'Boundary Show - 01.mkv') })
  assert.equal(walk.version, VERIFIED_SELECTION_VERSION)
  assert.equal(walk.ok, false, 'never delivered')
  assert.deepEqual(walk.attempts.map(a => [a.decision, a.reason]), [['rejected', 'private_tracker_only']])
  assert.equal(walk.privatelyAvailable.length, 1)
  walkRecord = walk.privatelyAvailable[0]
  assert.deepEqual({ ...walkRecord, seenAt: null }, {
    version: 'privately-available-v1',
    name: privateRow.title,
    infoHash: privateHash,
    totalBytes: 734003200,
    episodes: [1],
    episodeEvidence: 'verified_files',
    selectedFiles: ['Boundary Show - 01.mkv'],
    trackerHosts: ['bakabt.me'],
    source: 'animetosho',
    listing: 'https://animetosho.org/view/baka-boundary-show-01.n1',
    seenAt: null
  })
  assert.ok(Number.isFinite(Date.parse(walkRecord.seenAt)))
  // Nothing the walk adds holds a passkey. Left out: the caller's own listing rows it hands back
  // (`initialResult` / `terminalResult` / `result`, whose magnet may name the tracker as listed) and the
  // attempt inspections (the raw torrent, in memory only; no receipt writer persists `preparedPayload`).
  const { attempts, initialResult, terminalResult, result, ...rest } = walk
  assert.equal(leaks(rest), false, 'no passkey in the walk result')
  assert.equal(leaks(walk.privatelyAvailable), false)
  assert.equal(leaks(attempts.map(({ inspection, result, ...attempt }) => attempt)), false, 'no passkey in the attempt receipts')
  assert.equal(privateTrackerOnlyOutcome(walk), true, 'the only acceptable release is private-tracker-only')
  assert.equal(deliveryWalkFailureReason(walk.reason, walk.sizeBandHold), 'delivery_unproven', 'without the private rule the copy would be wrong')
}
{
  // Unverified files: the episode comes from the listing's match, not from a file selection.
  const walk = await selectVerifiedRelease({ items: [privateRow], target, picker: async pool => pick(pool[0]),
    inspectCandidate: async () => ({ ...verified(privatePayload, 'x.mkv'), verification: { verdict: 'ambiguous' } }) })
  assert.deepEqual([walk.privatelyAvailable[0].episodes, walk.privatelyAvailable[0].episodeEvidence, walk.privatelyAvailable[0].selectedFiles],
    [[1], 'listing', []])
}
{
  // An Anime Tosho row as animetoshoParse.js builds it: guid is the numeric id, link the magnet naming the
  // passkey tracker, the page is toshoUrl. The record keeps that page, never the magnet.
  const toshoRow = { title: privateRow.title, infoHash: privateHash, seeders: null, host: 'animetosho', guid: '612345',
    toshoUrl: 'https://animetosho.org/view/baka-boundary-show-01.n612345', link: privateRow.link }
  const record = privatelyAvailableRecord({ item: toshoRow, pick: { winner: { matchedEpisode: null } }, inspection: verified(privatePayload, 'x.mkv'), target: { nextEpisode: null } })
  assert.equal(record.listing, 'https://animetosho.org/view/baka-boundary-show-01.n612345')
  assert.deepEqual([record.episodes, record.episodeEvidence], [[], 'unknown'], 'a missing episode is not episode 0')
  assert.equal(leaks(record), false)
}
{
  // A private torrent that also announces a public tracker can be downloaded: it is NOT private-only.
  assert.equal(privateTrackerOnly(mixedPayload), false)
  const walk = await selectVerifiedRelease({ items: [mixedRow], target, picker: async pool => pick(pool[0]),
    inspectCandidate: async () => verified(mixedPayload, 'Boundary Show - 01 [mixed].mkv') })
  assert.notEqual(walk.attempts[0].reason, 'private_tracker_only')
  assert.equal(walk.ok, true, 'files proven, availability unknown: the ordinary fallback delivers it')
  assert.deepEqual(walk.privatelyAvailable, [])
  assert.equal(privateTrackerOnlyOutcome(walk), false)
  assert.equal(privatelyAvailableRecord({ item: mixedRow, inspection: verified(mixedPayload, 'm.mkv'), target }), null)
}
{
  // A public release delivered after the private refusal: delivered, and the private copy is still on record.
  const publicPayload = torrent([OPENTRACKR], { name: 'Boundary Show - 01 [public].mkv' })
  const publicRow = { title: '[Pub] Boundary Show - 01', infoHash: await hashOf(publicPayload), seeders: 5 }
  const walk = await selectVerifiedRelease({ items: [privateRow, publicRow], target, picker: async pool => pick(pool[0]),
    inspectCandidate: async item => item === privateRow ? verified(privatePayload, 'a.mkv') : verified(publicPayload, 'b.mkv') })
  assert.equal(walk.ok, true)
  assert.equal(walk.privatelyAvailable.length, 1)
  assert.equal(privateTrackerOnlyOutcome(walk), false, 'a public release was acceptable')
}
{
  // Other releases that were merely unproven (metadata failed) might still be acceptable: not private-only.
  const otherRow = { title: '[Other] Boundary Show - 01', infoHash: 'b'.repeat(40), seeders: 3 }
  const walk = await selectVerifiedRelease({ items: [privateRow, otherRow], target, picker: async pool => pick(pool[0]),
    inspectCandidate: async item => item === privateRow ? verified(privatePayload, 'a.mkv') : { verification: { verdict: 'unavailable' } } })
  assert.equal(walk.ok, false)
  assert.equal(walk.privatelyAvailable.length, 1)
  assert.equal(privateTrackerOnlyOutcome(walk), false)
  // ...while a release whose files were the wrong work leaves the private one as the only acceptable one.
  const wrong = await selectVerifiedRelease({ items: [privateRow, otherRow], target, picker: async pool => pick(pool[0]),
    inspectCandidate: async item => item === privateRow ? verified(privatePayload, 'a.mkv')
      : { ...verified(torrent([OPENTRACKR], { name: 'w.mkv' }), 'w.mkv'), verification: { verdict: 'contradicted' } } })
  assert.equal(privateTrackerOnlyOutcome(wrong), true)
  assert.equal(privateTrackerOnlyOutcome({ ...wrong, reason: 'delivery_attempt_limit' }), false, 'a budget stop is not a used-up pool')
  assert.equal(privateTrackerOnlyOutcome({ ...wrong, sizeBandHold: 'attempt' }), false)
}

// --- The grab state the UI reads: merged per episode, host only, and one line of status text.
{
  const later = { ...walkRecord, seenAt: new Date(Date.parse(walkRecord.seenAt) + 1000).toISOString(), name: 'renamed' }
  const other = { ...walkRecord, infoHash: 'c'.repeat(40) }
  const merged = mergePrivatelyAvailable([walkRecord, other], [later, { infoHash: 'junk' }])
  assert.deepEqual(merged.map(r => [r.infoHash, r.name]), [[privateHash, 'renamed'], ['c'.repeat(40), walkRecord.name]])
  assert.equal(mergePrivatelyAvailable(Array.from({ length: 30 }, (_, i) => ({ ...walkRecord, infoHash: i.toString(16).padStart(40, '0') })), []).length, 10)
  assert.equal(privatelyAvailableText([walkRecord]), 'Only available on a private tracker (bakabt.me).')
  assert.equal(privatelyAvailableText([]), '')
  const event = { anilistId: 42, episode: 1, status: 'failed', reason: 'private_tracker_only', privatelyAvailable: [walkRecord],
    detail: { cause: 'candidate_pool_exhausted', attempts: [] }, updatedAt: 1 }
  const info = eventReasonInfo(event)
  assert.equal(info.label, 'Only on a private tracker')
  assert.equal(info.detailMessage, 'Only available on a private tracker (bakabt.me).')
  assert.equal(leaks(event), false)
  assert.equal(leaks(info), false)
  assert.equal(eventReasonInfo({ ...event, reason: 'delivery_unverified' }).detailMessage, '', 'other failures keep their own copy')
  // AutoGrab refuses a private-only pick of the server's, served or ranked (servedDelivery.js; its selftest runs both), and the Electron
  // ledger keeps the copies (source pin: the module does not load outside its runtime).
  const served = readFileSync(new URL('../common/modules/seasonal/grab/servedDelivery.js', import.meta.url), 'utf8')
  assert.match(served, /cause: 'served_delivery_private'/)
  assert.match(served, /cause: 'ranked_pick_private'/)
  const ledger = readFileSync(new URL('../electron/src/main/seasonal/ledger.js', import.meta.url), 'utf8')
  assert.match(ledger, /mergePrivatelyAvailable\(cache\.grabs\[key\]\?\.privatelyAvailable, event\.privatelyAvailable\)/)
}

// --- The strict report: its own verdict category, replayed through the production functions.
{
  // Owner decision (2026-10-19): private-tracker-only is UNREACHABLE, outside the denominator.
  assert.ok(!NOT_PASS_GROUPS.includes('private_tracker_only'))
  assert.equal(GROUP_LABEL.private_tracker_only, undefined)
  assert.ok(UNREACHABLE_REASONS.includes('private_tracker_only'))
  assert.ok(FRESH_UNREACHABLE_REASONS.includes('private_tracker_only'))
  const probe = { id: 1, status: 'miss', probedAt: '2026-10-19T00:00:00.000Z', productionSelection: { ok: false, reason: 'candidate_pool_exhausted',
    deliverySelection: { reason: 'candidate_pool_exhausted', attempts: [
      { decision: 'rejected', reason: 'private_tracker_only', selectedFileVerification: { verification: { conflicts: [] } } },
      { decision: 'rejected', reason: 'contradicted_delivery', selectedFileVerification: { verification: { conflicts: ['wrong_season'] } } }] } } }
  const verdict = reportRowVerdict({ delta: { noSelection: 1, privateTrackerOnly: 1 }, probe })
  assert.deepEqual([verdict.state, verdict.reason], [STATE.UNREACHABLE, 'private_tracker_only'],
    'unreachable, and a refused wrong-season release does not turn it into wrong series')
  assert.equal(verdictLabel('private_tracker_only'), 'Only on a private tracker')
  const plain = reportRowVerdict({ delta: { noSelection: 1 }, probe })
  assert.notEqual(plain.group, 'private_tracker_only', 'without the replayed outcome the row keeps its old verdict')
  const tally = addVerdict(emptyVerdictTally(), verdict)
  assert.equal(tally.unreachable.private_tracker_only, 1)
  assert.equal(tally.notPass.private_tracker_only, undefined)
  // The report row carries the replay's records: host only.
  const reportRow = { id: 1, verdict: verdict.state, verdictReason: verdict.reason, verdictGroup: verdict.group, privatelyAvailable: [walkRecord] }
  assert.equal(leaks(reportRow), false, 'no passkey in the report row')
  // The report rebuilds the record from the saved torrent + its replayed selection with the walk's own function,
  // shaped exactly as replayVerifiedDeliverySelection hands it over: the same record comes back.
  const replayed = privatelyAvailableRecord({ item: privateRow, pick: { winner: { matchedEpisode: 1 } }, target, seenAt: walkRecord.seenAt,
    inspection: { preparedPayload: new Uint8Array(Buffer.from(privatePayload)), manifest: verified(privatePayload, 'Boundary Show - 01.mkv').manifest,
      deliverySelectedFileIndexes: [0], deliveryWholePackFallback: false, verification: { verdict: 'verified' } } })
  assert.deepEqual(replayed, walkRecord)
  // No hand-copied rule: the report imports both production functions and defines neither.
  const report = readFileSync(new URL('./seasonal-benchmark-report.mjs', import.meta.url), 'utf8')
  assert.match(report, /privatelyAvailableRecord, privateTrackerOnlyOutcome \} = await import\('\.\.\/common\/modules\/seasonal\/grab\/verifiedSelection\.js'\)/)
  assert.doesNotMatch(report, /function (privatelyAvailableRecord|privateTrackerOnlyOutcome|privateTrackerHosts|trackerHostLabel)\b/)
  assert.match(report, /if \(privateTrackerOnlyOutcome\(\{ ok: false, reason: selection\.deliverySelection\.reason/)
  assert.match(report, /summary\.counts\.privateTrackerOnly\+\+/)
}

console.log('PASS private tracker availability: refused and recorded host-only, public-tracker private torrents delivered, report category')
