import assert from 'node:assert/strict'
import { fetchSeederScrape } from '../common/modules/seasonal/grab/seederScrape.js'
import { classifyDeliveryInspection, selectVerifiedRelease, repickLedger, MAX_DELIVERY_ATTEMPTS, VERIFIED_SELECTION_VERSION } from '../common/modules/seasonal/grab/verifiedSelection.js'
import { pickAcceptableRelease } from '../common/modules/seasonal/grab/pick.js'

const items = Array.from({ length: MAX_DELIVERY_ATTEMPTS + 2 }, (_, i) => ({ title: `Example ${i}`, seeders: 10, infoHash: (i + 1).toString(16).padStart(40, '0') }))
assert.equal(MAX_DELIVERY_ATTEMPTS, 15)
assert.equal(VERIFIED_SELECTION_VERSION, 'verified-selection-v19')
// The oversized-tier pools below were sized against the decimal 1500 MB ceiling; one unit of them is 1/1500e6 of the
// binary standard ceiling (1.5 GiB), so every row keeps its place against the band and every ratio holds.
const OVER_UNIT = 1.5 * 1024 ** 3 / 1500e6
const picked = item => ({ ok: true, item })
const inspected = (verdict, extra = {}) => ({ manifest: { files: [{ path: 'Example S01E01.mkv' }] }, deliverySelectedFileIndexes: [0], deliveryWholePackFallback: false, verification: { verdict }, ...extra })
const picker = async pool => picked(pool[0])
assert.equal(classifyDeliveryInspection(inspected('verified')), 'accepted')
for (const extra of [{ deliverySelectedFileIndexes: [] }, { deliverySelectedFileIndexes: [1] }, { deliverySelectedFileIndexes: [0, 0] }, { deliverySelectedFileIndexes: [-1] }, { deliveryWholePackFallback: true }, { manifest: null }]) {
  assert.equal(classifyDeliveryInspection(inspected('verified', extra)), 'unproven')
}
assert.equal(classifyDeliveryInspection(inspected('verified', { verification: { verdict: 'verified', torrentSafety: { verdict: 'rejected' } } })), 'rejected')
assert.equal(classifyDeliveryInspection(inspected('contradicted')), 'rejected')
assert.equal(classifyDeliveryInspection(inspected('ambiguous')), 'unproven')
assert.equal(classifyDeliveryInspection(inspected('unavailable')), 'unproven')

const initialResult = picked(items[0])
let calls = 0
const poolBefore = JSON.stringify(items)
const ledger = Object.freeze({ isSeenHash: () => false })
const success = await selectVerifiedRelease({ items: [items[0], { ...items[0], title: 'Duplicate source', infoHash: items[0].infoHash.toUpperCase() }, ...items.slice(1)], initialResult, ledger, picker: async (pool, target, settings, receivedLedger) => {
  assert.equal(receivedLedger, ledger)
  assert.ok(pool.every(item => item.infoHash !== items[0].infoHash))
  return picked(pool[0])
}, inspectCandidate: async () => inspected(++calls === 1 ? 'contradicted' : 'verified') })
assert.equal(success.ok, true)
assert.equal(success.result.item.infoHash, items[1].infoHash)
assert.equal(success.initialResult, initialResult)
assert.deepEqual(success.attempts.map(a => a.decision), ['rejected', 'accepted'])
assert.equal(JSON.stringify(items), poolBefore)

calls = 0
const limit = await selectVerifiedRelease({ items, picker, inspectCandidate: async () => { calls++; return inspected('ambiguous') } })
assert.equal(limit.ok, false)
assert.equal(limit.reason, 'delivery_attempt_limit')
assert.equal(calls, MAX_DELIVERY_ATTEMPTS)
assert.equal(limit.result, null)
assert.equal(new Set(limit.attempts.map(a => a.result.item.infoHash)).size, MAX_DELIVERY_ATTEMPTS)
assert.ok(limit.attempts.every(a => a.result.item.infoHash !== items[MAX_DELIVERY_ATTEMPTS].infoHash), 'The candidate past the attempt limit must never be inspected')

const inspectedHashes = new Set()
const lastAllowed = await selectVerifiedRelease({ items: items.flatMap(item => [item, { ...item }]),
  picker: async pool => {
    assert.ok(pool.every(item => !inspectedHashes.has(item.infoHash)), 'Every previously inspected hash and its duplicate must be locally excluded')
    return picked(pool[0])
  }, inspectCandidate: async item => {
    inspectedHashes.add(item.infoHash)
    return inspected(inspectedHashes.size === MAX_DELIVERY_ATTEMPTS ? 'verified' : 'ambiguous')
  } })
assert.equal(lastAllowed.ok, true)
assert.equal(lastAllowed.version, VERIFIED_SELECTION_VERSION)
assert.equal(lastAllowed.attempts.length, MAX_DELIVERY_ATTEMPTS)
assert.equal(lastAllowed.result.item.infoHash, items[MAX_DELIVERY_ATTEMPTS - 1].infoHash)
assert.deepEqual(lastAllowed.attempts.slice(0, -1).map(a => a.decision), Array(MAX_DELIVERY_ATTEMPTS - 1).fill('unproven'))
assert.equal(inspectedHashes.has(items[MAX_DELIVERY_ATTEMPTS].infoHash), false)

calls = 0
const transient = await selectVerifiedRelease({ items, picker, inspectCandidate: async () => { if (++calls === 1) throw new Error('source timeout'); return inspected('verified') } })
assert.equal(transient.ok, true)
assert.equal(transient.attempts[0].reason, 'delivery_unavailable')
assert.equal(transient.attempts[0].inspection.reason, 'inspection_failed')
assert.equal((await selectVerifiedRelease({ items, picker, inspectCandidate: async () => inspected('verified') })).result.item, items[0])

const exhausted = await selectVerifiedRelease({ items: items.slice(0, 1), picker, inspectCandidate: async () => inspected('unavailable') })
assert.equal(exhausted.reason, 'candidate_pool_exhausted')
const invalid = await selectVerifiedRelease({ items, initialResult: picked({ infoHash: 'bad' }), picker, inspectCandidate: async () => { throw new Error('must not inspect malformed hash') } })
assert.equal(invalid.reason, 'invalid_candidate_hash')
assert.equal(invalid.attempts.length, 0)
const repeat = await selectVerifiedRelease({ items, picker: async () => initialResult, inspectCandidate: async () => inspected('ambiguous') })
assert.equal(repeat.reason, 'repeated_candidate_hash')
assert.equal(repeat.attempts.length, 1)
const none = await selectVerifiedRelease({ items, picker: async () => ({ ok: false, reason: 'no_match' }), inspectCandidate: async () => { throw new Error('must not inspect no winner') } })
assert.equal(none.reason, 'no_match')
// Exercise the real production ranking path, not just the injected orchestration seam.
const liveFetch = globalThis.fetch
globalThis.fetch = async () => { throw new Error('This regression is offline') }
try {
  const realItems = items.slice(0, 3).map((item, i) => ({ ...item,
    title: `[SubsPlease] Example Saga - 01 (1080p) [${i + 1}AAAAAAA].mkv`,
    trusted: true, remake: false, seeders: 100 - i * 10, size: 1024 ** 3,
    link: '', guid: '', pubDate: '' }))
  let inspectedCount = 0
  const actual = await selectVerifiedRelease({ items: realItems,
    target: { anilistId: 1, nextEpisode: 1, enabled: true, titles: ['Example Saga'],
      rawSearchTitles: ['Example Saga'], searchQueries: [], progress: 0, latestAired: 1,
      behind: 0, seasonHint: 1, format: 'TV' },
    settings: { enabled: true, groups: ['SubsPlease'], trustedFirst: true, allowRemake: false,
      resolution: '1080', autoGrab: true, perShow: {} },
    inspectCandidate: async () => inspected(++inspectedCount === 1 ? 'contradicted' : 'verified') })
  assert.equal(actual.ok, true)
  assert.equal(actual.attempts.length, 2)
  assert.notEqual(actual.attempts[0].result.item.infoHash, actual.result.item.infoHash)
} finally { globalThis.fetch = liveFetch }
console.log('Verified selection: real picker, bounded retry, proof subset, duplicate hashes, exhaustion, and transient recovery passed.')

// Availability is independent of file proof. Unknown is kept as an explicit fallback;
// it never suppresses a later measured-live release that also proves the requested files.
const unknownItems = items.map(item => ({ ...item, seeders: null }))
const liveAlternative = { ...unknownItems[1], seeders: 7 }
const recovered = await selectVerifiedRelease({ items: [unknownItems[0], liveAlternative], picker,
  inspectCandidate: async () => inspected('verified') })
assert.equal(recovered.result.item, liveAlternative)
assert.equal(recovered.finalAttemptIndex, 1)
assert.deepEqual(recovered.attempts.map(a => a.reason), ['availability_unproven', 'verified_delivery'])
assert.equal(recovered.attempts[0].availability.status, 'unmeasured')
assert.equal(recovered.attempts[0].inspection.verification.verdict, 'verified')
const unknownOnly = await selectVerifiedRelease({ items: unknownItems, picker,
  inspectCandidate: async () => inspected('verified') })
assert.equal(unknownOnly.ok, true)
assert.equal(unknownOnly.reason, 'verified_delivery_availability_unknown')
assert.equal(unknownOnly.continuationReason, 'delivery_attempt_limit')
assert.equal(unknownOnly.attempts.length, MAX_DELIVERY_ATTEMPTS)
assert.equal(unknownOnly.finalAttemptIndex, 0)
assert.equal(unknownOnly.result.item, unknownItems[0])
assert.equal(unknownOnly.inspection, unknownOnly.attempts[0].inspection)
assert.ok(unknownOnly.attempts.every(a => a.decision === 'unproven'))
const unsafeAlternative = await selectVerifiedRelease({ items: [unknownItems[0], liveAlternative], picker,
  inspectCandidate: async item => inspected(item === liveAlternative ? 'contradicted' : 'verified') })
assert.equal(unsafeAlternative.result.item, unknownItems[0])
assert.equal(unsafeAlternative.finalAttemptIndex, 0)
assert.equal(unsafeAlternative.continuationReason, 'candidate_pool_exhausted')
assert.equal(unsafeAlternative.attempts[1].decision, 'rejected')
let retryCalls = 0
const unavailablePicker = await selectVerifiedRelease({ items: unknownItems,
  picker: async pool => { if (++retryCalls === 2) throw new Error('source unavailable'); return picked(pool[0]) },
  inspectCandidate: async () => inspected('verified') })
assert.equal(unavailablePicker.result.item, unknownItems[0])
assert.equal(unavailablePicker.continuationReason, 'picker_unavailable')
const zeroThenLive = await selectVerifiedRelease({ items: [{ ...items[0], seeders: 0 }, liveAlternative], picker,
  inspectCandidate: async () => inspected('verified') })
assert.equal(zeroThenLive.result.item, liveAlternative)
assert.equal(zeroThenLive.attempts[0].reason, 'dead_swarm')
const finalSlotLive = await selectVerifiedRelease({ items: unknownItems.map((item, i) => i === 6 ? { ...item, seeders: 3 } : item), picker,
  inspectCandidate: async () => inspected('verified') })
assert.equal(finalSlotLive.finalAttemptIndex, 6)
assert.equal(finalSlotLive.reason, 'verified_delivery')
const emptyProof = await selectVerifiedRelease({ items: unknownItems.slice(0, 1), picker,
  inspectCandidate: async () => inspected('verified', { deliverySelectedFileIndexes: [] }) })
assert.equal(emptyProof.ok, false)
assert.equal(emptyProof.finalAttemptIndex, null)
console.log('Availability continuation: measured-live recovery, explicit unknown fallback, seven-attempt cap, unsafe alternatives and failures passed.')

const terminalPick = { winner: null, attempts: [{ reason: 'over_size_band' }] }
let terminalCalls = 0
const terminalFallback = await selectVerifiedRelease({ items: unknownItems,
  picker: async pool => ++terminalCalls === 1 ? picked(pool[0]) : { ok: false, reason: 'over_size_band', pick: terminalPick },
  inspectCandidate: async () => inspected('verified') })
assert.equal(terminalFallback.result.item, unknownItems[0])
assert.equal(terminalFallback.finalAttemptIndex, 0)
assert.equal(terminalFallback.continuationReason, 'over_size_band')
assert.equal(terminalFallback.terminalResult.pick, terminalPick)
assert.equal(recovered.continuationReason, null)
assert.equal(recovered.terminalResult, null)
assert.equal(emptyProof.continuationReason, null)
const singleUnknown = await selectVerifiedRelease({ items: unknownItems.slice(0, 1), picker,
  inspectCandidate: async () => inspected('verified') })
assert.equal(singleUnknown.continuationReason, 'candidate_pool_exhausted')
assert.equal(singleUnknown.finalAttemptIndex, 0)
assert.equal(singleUnknown.terminalResult, null)
const chosenPayload = new Uint8Array([1, 2, 3])
const payloadFallback = await selectVerifiedRelease({ items: [unknownItems[0], liveAlternative], picker,
  inspectCandidate: async item => item === unknownItems[0] ? inspected('verified', { preparedPayload: chosenPayload }) : inspected('unavailable') })
assert.equal(payloadFallback.inspection.preparedPayload, chosenPayload)
assert.equal(payloadFallback.inspection, payloadFallback.attempts[0].inspection)
console.log('V6 terminal picker, stop reasons, explicit selected index and prepared payload contract passed.')

const mockTracker = (hash, count) => async url => {
  const body = count == null ? Buffer.from('d5:filesdee') : Buffer.concat([
    Buffer.from('d5:filesd20:'), Buffer.from(hash, 'hex'), Buffer.from(`d8:completei${count}eeee`)])
  const response = new Response(body)
  Object.defineProperty(response, 'url', { value: url })
  return response
}
const missingMeasurement = await fetchSeederScrape([unknownItems[0].infoHash], { fetchImpl: mockTracker(unknownItems[0].infoHash, null) })
const zeroMeasurement = await fetchSeederScrape([unknownItems[0].infoHash], { fetchImpl: mockTracker(unknownItems[0].infoHash, 0) })
const positiveMeasurement = await fetchSeederScrape([unknownItems[1].infoHash], { fetchImpl: mockTracker(unknownItems[1].infoHash, 4) })
const measuredZeroRecovery = await selectVerifiedRelease({ items: unknownItems.slice(0, 2), picker,
  inspectCandidate: async item => inspected('verified', { seederScrape: item === unknownItems[0] ? zeroMeasurement : positiveMeasurement }) })
assert.equal(measuredZeroRecovery.result.item, unknownItems[1])
assert.equal(measuredZeroRecovery.attempts[0].reason, 'dead_swarm')
assert.equal(measuredZeroRecovery.attempts[0].availability.status, 'measured_zero')
assert.equal(measuredZeroRecovery.attempts[1].availability.status, 'measured_live')
const measuredRecovery = await selectVerifiedRelease({ items: unknownItems.slice(0, 2), picker,
  inspectCandidate: async item => inspected('verified', { seederScrape: item === unknownItems[0] ? missingMeasurement : positiveMeasurement }) })
assert.equal(measuredRecovery.result.item, unknownItems[1])
assert.equal(measuredRecovery.attempts[0].availability.status, 'measurement_missing')
assert.equal(measuredRecovery.attempts[1].availability.status, 'measured_live')
assert.equal(measuredRecovery.attempts[1].availability.seeders, 4)
const failedMeasurement = await fetchSeederScrape([unknownItems[0].infoHash], { fetchImpl: async () => { throw new Error('offline simulated timeout') } })
const transportFallback = await selectVerifiedRelease({ items: unknownItems.slice(0, 1), picker,
  inspectCandidate: async () => inspected('verified', { seederScrape: failedMeasurement }) })
assert.equal(transportFallback.reason, 'verified_delivery_availability_unknown')
assert.equal(transportFallback.attempts[0].availability.status, 'scrape_failed')
const invalidMeasurement = structuredClone(missingMeasurement)
invalidMeasurement.requests[0].bodySha256 = '0'.repeat(64)
const invalidAvailability = await selectVerifiedRelease({ items: unknownItems.slice(0, 1), picker,
  inspectCandidate: async () => inspected('verified', { seederScrape: invalidMeasurement }) })
assert.equal(invalidAvailability.ok, false)
assert.equal(invalidAvailability.finalAttemptIndex, null)
assert.equal(invalidAvailability.attempts[0].availability.status, 'invalid_evidence')
assert.equal(invalidAvailability.attempts[0].inspection.fetchReason, 'invalid_seeder_scrape')
assert.equal(invalidAvailability.attempts[0].inspection.verification.verdict, 'unavailable')
console.log('V6 raw receipt recovery, missing measurement, failed scrape and forged receipt refusal passed.')

const productionFetch = globalThis.fetch
globalThis.fetch = async () => { throw new Error('No network in production availability regression') }
try {
  const preferredUnknown = { ...unknownItems[0], title: '[SubsPlease] Example Saga - 01 (1080p)', trusted: true, size: 1024 ** 3 }
  const lowerResolutionLive = { ...items[1], title: '[SubsPlease] Example Saga - 01 (720p)', seeders: 9, trusted: true, size: 512 * 1024 ** 2 }
  const result = await selectVerifiedRelease({ items: [preferredUnknown, lowerResolutionLive],
    target: { anilistId: 1, nextEpisode: 1, enabled: true, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'], searchQueries: [], progress: 0, latestAired: 1, behind: 0, seasonHint: 1, format: 'TV' },
    settings: { enabled: true, groups: ['SubsPlease'], trustedFirst: true, allowRemake: false, resolution: '1080', autoGrab: true, perShow: {} },
    inspectCandidate: async () => inspected('verified') })
  assert.equal(result.attempts.length, 2)
  assert.equal(result.attempts[0].result.item.infoHash, preferredUnknown.infoHash)
  assert.equal(result.attempts[0].reason, 'availability_unproven')
  assert.equal(result.result.item.infoHash, lowerResolutionLive.infoHash)
  assert.equal(result.finalAttemptIndex, 1)
  assert.equal(result.reason, 'verified_delivery')
} finally { globalThis.fetch = productionFetch }
console.log('Production picker preserves resolution policy while finding a live lower-resolution fallback.')

globalThis.fetch = async () => { throw new Error('No network in production oversize regression') }
try {
  const sizeTarget = { anilistId: 1, nextEpisode: 1, enabled: true, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'], searchQueries: [], progress: 0, latestAired: 1, behind: 0, seasonHint: 1, format: 'TV', duration: 24 }
  const sizeSettings = { enabled: true, groups: [], trustedFirst: true, allowRemake: false, resolution: '1080', autoGrab: true, perShow: {}, autoGrabSize: 'standard' }
  const inBand = { ...items[2], title: '[Fit] Example Saga - 01 (1080p)', seeders: 30, trusted: true, size: 1000e6 }
  const smallOver = { ...items[3], title: '[Over] Example Saga - 01 (1080p)', seeders: 9, trusted: true, size: 2500e6 }
  const bigOver = { ...items[4], title: '[Huge] Example Saga - 01 (1080p)', seeders: 90, trusted: true, size: 9000e6 }
  const wrongWork = { ...items[5], title: '[Fit] Other Saga - 01 (1080p)', seeders: 90, trusted: true, size: 1000e6 }
  const order = []
  const result = await selectVerifiedRelease({ items: [bigOver, wrongWork, smallOver, inBand], target: sizeTarget, settings: sizeSettings,
    inspectCandidate: async item => { order.push(item.infoHash); return inspected(item === inBand ? 'contradicted' : 'verified') } })
  assert.deepEqual(order, [inBand.infoHash, smallOver.infoHash], 'In band first; after it fails, the smallest oversized release, never the wrong work')
  assert.equal(result.ok, true)
  assert.equal(result.reason, 'verified_delivery')
  assert.equal(result.version, 'verified-selection-v19')
  assert.equal(result.finalAttemptIndex, 1)
  assert.equal(result.attempts[0].result.pick.sizeFallback, undefined)
  assert.equal(result.attempts[1].result.pick.sizeFallback.bytesPerEpisode, 2500e6)
  // With the strict opt-out the same failure ends at the refusal, as v2–v7 recorded it.
  const strict = await selectVerifiedRelease({ items: [bigOver, wrongWork, smallOver, inBand], target: sizeTarget, settings: sizeSettings,
    ledger: { oversizeFallback: false }, inspectCandidate: async item => inspected(item === inBand ? 'contradicted' : 'verified') })
  assert.equal(strict.ok, false)
  assert.equal(strict.reason, 'over_size_band')
  assert.equal(strict.attempts.length, 1)
} finally { globalThis.fetch = productionFetch }
console.log('Production picker falls back to the smallest oversized release only after the in-band release fails.')

globalThis.fetch = async () => { throw new Error('No network in production oversize identity regression') }
try {
  // Seven smaller rows that resolve (absolute numbering) but name the wrong season, against
  // one correct row; every row is above the ceiling. If size outranked the season term the
  // seven would spend every bounded inspection and the correct release would never be tried.
  const { inspectCandidateManifest } = await import('../common/modules/seasonal/grab/candidateInspection.js')
  const s2 = { anilistId: 910003, format: 'TV', nextEpisode: 4, latestAired: 12, episodes: 12, duration: 24, seasonHint: 2, enabled: true,
    titles: ['Some Show Season 2', 'Some Show 2nd Season'], rawSearchTitles: ['Some Show Season 2'], searchQueries: ['Some Show Season 2'],
    displayTitle: 'Some Show Season 2', year: 2021, absoluteEpisode: 16, progress: 0, behind: 0 }
  const rowFor = (title, size, n) => ({ title, size, seeders: 50, trusted: true, remake: false, infoHash: (0xd00 + n).toString(16).padStart(40, 'd'), link: '', guid: '', pubDate: '' })
  const pool = [rowFor('[Right] Some Show S02E04 [1080p]', 5e9, 0)]
  for (const [i, g] of ['Ga', 'Gb', 'Gc', 'Gd', 'Ge', 'Gf', 'Gg'].entries()) pool.push(rowFor(`[${g}] Some Show S01E16 [1080p]`, 2e9 + i * 1e7, i + 1))
  const inspectCandidate = async (item, pick) => inspectCandidateManifest(item, s2,
    { infoHash: item.infoHash, name: item.title, files: [{ path: item.title + '.mkv', length: item.size }] },
    { matchedEpisode: pick.pick?.winner?.matchedEpisode, fetchImpl: async () => { throw new Error('offline') } })
  for (const autoGrabSize of ['', 'standard']) {
    const s = { enabled: true, groups: [], trustedFirst: true, allowRemake: false, resolution: '1080', autoGrab: true, perShow: {}, allowUntrustedDownloads: true, autoGrabSize }
    const result = await selectVerifiedRelease({ items: pool.map(row => ({ ...row })), target: s2, settings: s, ledger: {}, inspectCandidate })
    assert.equal(result.ok, true, `${autoGrabSize || 'no ceiling'}: ${result.reason}`)
    assert.equal(result.result.item.title, '[Right] Some Show S02E04 [1080p]')
    assert.equal(result.attempts.length, 1, `${autoGrabSize || 'no ceiling'}: the correct release is the first inspection`)
    if (autoGrabSize) assert.ok(result.result.pick.sizeFallback)
  }
} finally { globalThis.fetch = productionFetch }
console.log('Oversized tier ranks identity above size: smaller wrong-season rows cannot exhaust the inspection budget.')

globalThis.fetch = async () => { throw new Error('No network in production oversize walk-proof regression') }
try {
  // v15: a release above the size preference is de-prioritised, never excluded. Under `oversizeWalkProof` (callers that
  // deliver every torrent pick through this walk) an oversized pack the listing verifier only doubts is the last tier: it is
  // tried after every in-band and listing-verified oversized row, and its files decide, as an in-band pack's do.
  const { listingVerified } = await import('../common/modules/seasonal/grab/pick.js')
  const sizeTarget = { anilistId: 1, nextEpisode: 1, enabled: true, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'], searchQueries: [], progress: 0, latestAired: 12, episodes: 12, behind: 0, seasonHint: 1, format: 'TV', duration: 24 }
  const sizeSettings = { enabled: true, groups: [], trustedFirst: true, allowRemake: false, resolution: '1080', autoGrab: true, perShow: {}, autoGrabSize: 'standard' }
  const walkLedger = { oversizeWalkProof: true }
  const inBand = { ...items[2], title: '[Fit] Example Saga - 01 (1080p)', seeders: 30, trusted: true, size: 1000e6 }
  const doubted = { ...items[3], title: '[Pack] Example Saga (BD 1080p)', seeders: 40, trusted: true, size: 30e9 }
  const verifiedOver = { ...items[4], title: '[Over] Example Saga - 01 (1080p)', seeders: 9, trusted: true, size: 9000e6 }
  assert.equal(listingVerified(doubted, sizeTarget), false, 'the pack is one the listing verifier only doubts')
  assert.equal(listingVerified(verifiedOver, sizeTarget), true)
  const run = async (pool, ledger, verdictOf) => {
    const order = []
    const result = await selectVerifiedRelease({ items: pool.map(row => ({ ...row })), target: sizeTarget, settings: sizeSettings, ledger,
      inspectCandidate: async item => { order.push(item.infoHash); return inspected(verdictOf(item.infoHash)) } })
    return { order, result }
  }
  // The in-band release fails; the doubted oversized pack is opened and its files prove the episode.
  const proven = await run([doubted, inBand], walkLedger, hash => hash === inBand.infoHash ? 'contradicted' : 'verified')
  assert.deepEqual(proven.order, [inBand.infoHash, doubted.infoHash], 'in band first, then the doubted oversized pack')
  assert.equal(proven.result.ok, true)
  assert.equal(proven.result.reason, 'verified_delivery')
  assert.equal(proven.result.result.item.infoHash, doubted.infoHash)
  assert.ok(proven.result.result.pick.sizeFallback, 'a walk-proof pick is an oversized pick, with its evidence')
  // Without the walk's word (a caller that delivers the pick unread) the listing gate is the whole proof: never opened.
  const unread = await run([doubted, inBand], {}, hash => hash === inBand.infoHash ? 'contradicted' : 'verified')
  assert.deepEqual(unread.order, [inBand.infoHash], 'no walk proof: the doubted pack is never inspected')
  assert.equal(unread.result.reason, 'over_size_band')
  // Its files are the proof: a pack whose files read ambiguous or contradicted is never delivered.
  for (const verdict of ['ambiguous', 'contradicted']) {
    const refused = await run([doubted, inBand], walkLedger, hash => hash === inBand.infoHash ? 'contradicted' : verdict)
    assert.deepEqual(refused.order, [inBand.infoHash, doubted.infoHash])
    assert.equal(refused.result.ok, false, `${verdict} files deliver nothing`)
    assert.equal(refused.result.result, null)
  }
  // Last, not merely oversized: a listing-verified oversized release is tried first even when the doubted pack is smaller per
  // episode and healthier, and an in-band release that verifies is never displaced.
  const ordered = await run([doubted, verifiedOver, inBand], walkLedger, hash => hash === doubted.infoHash ? 'verified' : 'contradicted')
  assert.deepEqual(ordered.order, [inBand.infoHash, verifiedOver.infoHash, doubted.infoHash])
  const fits = await run([doubted, inBand], walkLedger, () => 'verified')
  assert.deepEqual(fits.order, [inBand.infoHash])
  // The per-call opt-out (a held band, the RAW pass's narrowed re-pick, discovery probes) shuts this tier too.
  const strict = await run([doubted, inBand], { ...walkLedger, oversizeFallback: false }, hash => hash === inBand.infoHash ? 'contradicted' : 'verified')
  assert.deepEqual(strict.order, [inBand.infoHash])
  assert.equal(strict.result.reason, 'over_size_band')
  // Never an NZB (nothing reads its files; it downloads everything) nor a hashless torrent (the walk cannot attempt it).
  const usenetSettings = { ...sizeSettings, usenet: { enabled: true, clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'fixture', preferDelivery: 'auto' } }
  const nzb = { ...doubted, kind: 'nzb', infoHash: items[5].infoHash, link: 'http://indexer.invalid/nzb/1' }
  const hashless = { ...doubted, infoHash: '', link: 'https://example.invalid/t.torrent' }
  for (const [name, row] of [['NZB', nzb], ['hashless torrent', hashless]]) {
    const ledger = { ...walkLedger, nzbFilesPending: true }
    const fitting = await pickAcceptableRelease([{ ...row, size: 1000e6 }], sizeTarget, usenetSettings, ledger)
    assert.equal(fitting.ok, true, `control: the same ${name} in band is picked`)
    const direct = await pickAcceptableRelease([{ ...row }], sizeTarget, usenetSettings, ledger)
    assert.equal(direct.ok, false, `an oversized ${name} the listing doubts is never picked`)
    assert.equal(direct.reason, 'over_size_band')
  }
  // A release the walk already read above the ceiling and did not verify stays out: its files are known not to prove it.
  const measured = { selectedFilesOverBand: [doubted.infoHash], selectedFilesBytesPerEpisode: { [doubted.infoHash]: 2600e6 } }
  const readUnproven = await pickAcceptableRelease([{ ...doubted }], sizeTarget, sizeSettings, { ...walkLedger, packSizeBySelectedFiles: true, ...measured })
  assert.equal(readUnproven.reason, 'over_size_band')
  const readVerified = await pickAcceptableRelease([{ ...doubted }], sizeTarget, sizeSettings,
    { ...walkLedger, packSizeBySelectedFiles: true, ...measured, selectedFilesVerified: [doubted.infoHash] })
  assert.equal(readVerified.ok, true, 'a measured release whose files verified is taken, as before')
} finally { globalThis.fetch = productionFetch }
console.log('v15: an oversized release the listing only doubts is tried last under the walk\'s file proof, never unread.')

globalThis.fetch = async () => { throw new Error('No network in production oversize availability regression') }
try {
  // An in-band release passes manifest verification but its swarm is unmeasured (AnimeTosho
  // row, scrape unavailable). Unmeasured is not dead: the band still has a survivor, so the
  // continuation must not drop into the oversized tier and let a measured-live oversized
  // release displace it. Strict (v6) delivered the in-band release with availability unknown.
  const sizeTarget = { anilistId: 1, nextEpisode: 1, enabled: true, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'], searchQueries: [], progress: 0, latestAired: 1, behind: 0, seasonHint: 1, format: 'TV', duration: 24 }
  const sizeSettings = { enabled: true, groups: [], trustedFirst: true, allowRemake: false, resolution: '1080', autoGrab: true, perShow: {}, autoGrabSize: 'standard' }
  const fitUnknown = { ...unknownItems[2], title: '[Fit] Example Saga - 01 (1080p)', trusted: true, size: 1200e6 }
  const bigLive = { ...items[3], title: '[Big] Example Saga - 01 (1080p)', seeders: 40, trusted: true, size: 9000e6 }
  const order = []
  const inspectCandidate = async item => { order.push(item.infoHash); return inspected('verified') }
  for (const ledger of [{}, { oversizeFallback: false }]) {
    order.length = 0
    const result = await selectVerifiedRelease({ items: [bigLive, fitUnknown], target: sizeTarget, settings: sizeSettings, ledger, inspectCandidate })
    assert.equal(result.ok, true)
    assert.equal(result.reason, 'verified_delivery_availability_unknown')
    assert.equal(result.result.item.infoHash, fitUnknown.infoHash, 'the verified in-band release stays the delivery')
    assert.deepEqual(order, [fitUnknown.infoHash], 'no oversized release is inspected while an in-band one is held')
    assert.equal(result.terminalResult.reason, 'over_size_band')
    assert.ok(result.attempts.every(a => !a.result.pick.sizeFallback))
  }
  // The hold is in-band only: a second in-band row with a measured swarm still replaces it.
  const fitLive = { ...items[4], title: '[Fit2] Example Saga - 01 (1080p)', seeders: 9, trusted: true, size: 1100e6 }
  order.length = 0
  const better = await selectVerifiedRelease({ items: [bigLive, fitUnknown, fitLive], target: sizeTarget, settings: sizeSettings, inspectCandidate })
  assert.equal(better.reason, 'verified_delivery')
  assert.equal(better.result.item.infoHash, fitLive.infoHash)
  assert.ok(!order.includes(bigLive.infoHash))
  // The hold applies only to an in-band fallback. When nothing is in band at all, a held
  // oversized fallback does not switch the oversized tier off for the next re-pick.
  const overUnknownA = { ...unknownItems[5], title: '[OverA] Example Saga - 01 (1080p)', trusted: true, size: 2500e6 }
  const overUnknownB = { ...unknownItems[6], title: '[OverB] Example Saga - 01 (1080p)', trusted: true, size: 3000e6 }
  const overOnly = await selectVerifiedRelease({ items: [overUnknownB, overUnknownA], target: sizeTarget, settings: sizeSettings, inspectCandidate: async () => inspected('verified') })
  assert.deepEqual(overOnly.attempts.map(a => a.result.item.infoHash), [overUnknownA.infoHash, overUnknownB.infoHash])
  assert.ok(overOnly.attempts.every(a => a.reason === 'availability_unproven' && a.result.pick.sizeFallback))
  assert.equal(overOnly.reason, 'verified_delivery_availability_unknown')
  assert.equal(overOnly.result.item.infoHash, overUnknownA.infoHash)
} finally { globalThis.fetch = productionFetch }
console.log('A verified in-band release with an unmeasured swarm is never displaced by an oversized one.')

globalThis.fetch = async () => { throw new Error('No network in production oversize outcome-class regression') }
try {
  // Through verified-selection-v12 an in-band attempt that failed transiently (metadata unavailable
  // or timed out, inspection threw, availability evidence invalid) held the band: every later re-pick
  // stayed strict and the walk ended at over_size_band. From v13 that hold expires after the one
  // failed attempt, so the oversized tier runs on the next re-pick; `oversizeFallback: false` still
  // keeps the strict refusal. A fresh measured-zero swarm or a contradicted/unsafe manifest opens it too.
  const sizeTarget = { anilistId: 1, nextEpisode: 1, enabled: true, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'], searchQueries: [], progress: 0, latestAired: 1, behind: 0, seasonHint: 1, format: 'TV', duration: 24 }
  const sizeSettings = { enabled: true, groups: [], trustedFirst: true, allowRemake: false, resolution: '1080', autoGrab: true, perShow: {}, autoGrabSize: 'standard' }
  const fitHash = 'f1'.repeat(20)
  const fit2Hash = 'f2'.repeat(20)
  const bigHash = 'b9'.repeat(20)
  const fit = { title: '[Fit] Example Saga - 01 (1080p)', seeders: 30, trusted: true, size: 1200e6, infoHash: fitHash }
  const fit2 = { title: '[Fit2] Example Saga - 01 (1080p)', seeders: 25, trusted: true, size: 1100e6, infoHash: fit2Hash }
  const big = { title: '[Big] Example Saga - 01 (1080p)', seeders: 40, trusted: true, size: 9000e6, infoHash: bigHash }
  const zeroFor = async hash => fetchSeederScrape([hash], { fetchImpl: mockTracker(hash, 0) })
  const invalidFor = async hash => {
    const receipt = await fetchSeederScrape([hash], { fetchImpl: mockTracker(hash, null) })
    receipt.requests[0].bodySha256 = '0'.repeat(64)
    return receipt
  }
  const holdClasses = {
    delivery_unavailable: async () => ({ verification: { verdict: 'unavailable' }, reason: 'metadata_fetch_timeout' }),
    inspection_failed: async () => { const error = new Error('connect ETIMEDOUT'); error.code = 'ETIMEDOUT'; throw error },
    payload_missing: async () => ({ fetchReason: 'inspected_payload_missing', verification: { verdict: 'unavailable' } }),
    availability_invalid: async item => inspected('verified', { seederScrape: await invalidFor(item.infoHash) })
  }
  const expectedHoldReason = { delivery_unavailable: 'delivery_unavailable', inspection_failed: 'delivery_unavailable',
    payload_missing: 'delivery_unavailable', availability_invalid: 'availability_invalid' }
  for (const [name, inBandInspect] of Object.entries(holdClasses)) {
    const inBand = name === 'availability_invalid' ? { ...fit, seeders: null } : { ...fit }
    // v13: the hold expires after the one failed attempt; the oversized tier opens on the next re-pick.
    const order = []
    const opened = await selectVerifiedRelease({ items: [{ ...big }, { ...inBand }], target: sizeTarget, settings: sizeSettings,
      inspectCandidate: async item => { order.push(item.infoHash); return item.infoHash === fitHash ? inBandInspect(item) : inspected('verified') } })
    assert.deepEqual(order, [fitHash, bigHash], `${name}: the oversized tier opens after one failed in-band attempt`)
    assert.deepEqual(opened.attempts.map(a => a.reason), [expectedHoldReason[name], 'verified_delivery'], name)
    if (name === 'inspection_failed') assert.equal(opened.attempts[0].inspection.reason, 'inspection_failed')
    assert.ok(!opened.attempts[0].result.pick.sizeFallback && opened.attempts[1].result.pick.sizeFallback, name)
    assert.equal(opened.ok, true, name)
    assert.equal(opened.result.item.infoHash, bigHash, name)
    assert.equal(opened.sizeBandHold, null, `${name}: an expired hold is no hold`)
    // The opt-out still refuses the tier: the oversized release is never inspected.
    order.length = 0
    const strict = await selectVerifiedRelease({ items: [{ ...big }, { ...inBand }], target: sizeTarget, settings: sizeSettings, ledger: { oversizeFallback: false },
      inspectCandidate: async item => { order.push(item.infoHash); return item.infoHash === fitHash ? inBandInspect(item) : inspected('verified') } })
    assert.deepEqual(order, [fitHash], `${name}: the opt-out never inspects the oversized release`)
    assert.equal(strict.attempts[0].reason, expectedHoldReason[name], name)
    assert.equal(strict.ok, false, name)
    assert.equal(strict.reason, 'over_size_band', name)
    assert.equal(strict.terminalResult.reason, 'over_size_band', name)
    assert.equal(strict.result, null)
  }
  const openClasses = {
    dead_swarm: async item => inspected('verified', { seederScrape: await zeroFor(item.infoHash) }),
    contradicted_delivery: async () => inspected('contradicted'),
    unsafe_torrent: async () => inspected('verified', { verification: { verdict: 'verified', torrentSafety: { verdict: 'rejected' } } })
  }
  for (const [name, inBandInspect] of Object.entries(openClasses)) {
    const order = []
    const inBand = name === 'dead_swarm' ? { ...fit, seeders: null } : { ...fit }
    const result = await selectVerifiedRelease({ items: [{ ...big }, inBand], target: sizeTarget, settings: sizeSettings,
      inspectCandidate: async item => { order.push(item.infoHash); return item.infoHash === fitHash ? inBandInspect(item) : inspected('verified') } })
    assert.deepEqual(order, [fitHash, bigHash], `${name}: the oversized tier opens`)
    assert.deepEqual(result.attempts.map(a => a.reason), [name, 'verified_delivery'])
    assert.equal(result.attempts[0].decision, 'rejected')
    assert.ok(!result.attempts[0].result.pick.sizeFallback && result.attempts[1].result.pick.sizeFallback)
    assert.equal(result.ok, true)
    assert.equal(result.result.item.infoHash, bigHash)
  }
  // verified-selection-v12: files fetched and read ambiguous (or no file selected) are no deliverable survivor, since the next poll
  // reads the same files, so the oversized tier opens; the per-call opt-out still refuses it.
  for (const [name, inBandInspect] of Object.entries({
    delivery_unproven_ambiguous: async () => inspected('ambiguous'),
    delivery_unproven_no_subset: async () => inspected('verified', { deliverySelectedFileIndexes: [] })
  })) {
    const order = []
    const result = await selectVerifiedRelease({ items: [{ ...big }, { ...fit }], target: sizeTarget, settings: sizeSettings,
      inspectCandidate: async item => { order.push(item.infoHash); return item.infoHash === fitHash ? inBandInspect(item) : inspected('verified') } })
    assert.deepEqual(order, [fitHash, bigHash], `${name}: the oversized tier opens`)
    assert.deepEqual(result.attempts.map(a => a.reason), ['delivery_unproven', 'verified_delivery'], name)
    assert.ok(result.attempts[1].result.pick.sizeFallback, name)
    assert.equal(result.result.item.infoHash, bigHash, name)
    const strict = await selectVerifiedRelease({ items: [{ ...big }, { ...fit }], target: sizeTarget, settings: sizeSettings, ledger: { oversizeFallback: false },
      inspectCandidate: async item => item.infoHash === fitHash ? inBandInspect(item) : inspected('verified') })
    assert.equal(strict.reason, 'over_size_band', `${name}: the opt-out keeps the strict refusal`)
  }
  // v13: a transient in-band failure no longer holds the band. An in-band row still untried keeps its place ahead of
  // the oversized release (the band tier is picked first); once both have failed, the oversized tier runs.
  for (const [deadHash, transientHash] of [[fitHash, fit2Hash], [fit2Hash, fitHash]]) {
    const items = () => [{ ...big }, { ...fit, seeders: fitHash === deadHash ? null : fit.seeders },
      { ...fit2, seeders: fit2Hash === deadHash ? null : fit2.seeders }]
    const order = []
    const inspectCandidate = async item => {
      order.push(item.infoHash)
      if (item.infoHash === deadHash) return inspected('verified', { seederScrape: await zeroFor(item.infoHash) })
      if (item.infoHash === transientHash) return { verification: { verdict: 'unavailable' }, reason: 'metadata_fetch_timeout' }
      return inspected('verified')
    }
    const result = await selectVerifiedRelease({ items: items(), target: sizeTarget, settings: sizeSettings, inspectCandidate })
    assert.equal(order.length, 3)
    assert.equal(order[2], bigHash, 'both in-band rows are tried before the oversized one')
    assert.deepEqual(result.attempts.slice(0, 2).map(a => a.reason).sort(), ['dead_swarm', 'delivery_unavailable'])
    assert.equal(result.ok, true)
    assert.ok(result.result.pick.sizeFallback)
    // The opt-out keeps the strict refusal.
    order.length = 0
    const strict = await selectVerifiedRelease({ items: items(), target: sizeTarget, settings: sizeSettings, ledger: { oversizeFallback: false }, inspectCandidate })
    assert.ok(!order.includes(bigHash))
    assert.equal(strict.ok, false)
    assert.equal(strict.reason, 'over_size_band')
  }
  // Both in-band rows proven unusable: the tier opens.
  const bothDead = await selectVerifiedRelease({ items: [{ ...big }, { ...fit, seeders: null }, { ...fit2 }], target: sizeTarget, settings: sizeSettings,
    inspectCandidate: async item => item.infoHash === fitHash ? inspected('verified', { seederScrape: await zeroFor(item.infoHash) })
      : item.infoHash === fit2Hash ? inspected('contradicted') : inspected('verified') })
  assert.deepEqual(bothDead.attempts.map(a => a.result.item.infoHash).slice(-1), [bigHash])
  assert.equal(bothDead.ok, true)
  assert.ok(bothDead.result.pick.sizeFallback)
} finally { globalThis.fetch = productionFetch }
console.log('The oversized tier opens after one failed in-band attempt (v13); the opt-out keeps the strict ceiling.')

globalThis.fetch = async () => { throw new Error('No network in production undeliverable-survivor regression') }
try {
  // Re-picks draw only from rows this walk can deliver (v1-hashed torrents). The picker's
  // oversized tier runs only when nothing in band survives, so an in-band row the walk can
  // never attempt (an NZB, or a hashless torrent) that the picker still accepts keeps the
  // band alive: a dead in-band torrent must end at over_size_band, not an oversized grab.
  const sizeTarget = { anilistId: 1, nextEpisode: 1, enabled: true, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'], searchQueries: [], progress: 0, latestAired: 1, behind: 0, seasonHint: 1, format: 'TV', duration: 24 }
  const usenet = { enabled: true, clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'fixture', preferDelivery: 'auto' }
  const sizeSettings = { enabled: true, groups: [], trustedFirst: true, allowRemake: false, resolution: '1080', autoGrab: true, perShow: {}, autoGrabSize: 'standard', usenet }
  const fitHash = 'f1'.repeat(20)
  const bigHash = 'b9'.repeat(20)
  const fit = { title: '[Fit] Example Saga - 01 (1080p)', seeders: 30, trusted: true, size: 1200e6, infoHash: fitHash }
  const big = { title: '[Big] Example Saga - 01 (1080p)', seeders: 40, trusted: true, size: 9000e6, infoHash: bigHash }
  const nzb = { title: '[Fit] Example Saga - 01 (1080p)', kind: 'nzb', size: 1150e6, link: 'http://indexer.invalid/nzb/1' }
  const hashless = { title: '[Fit2] Example Saga - 01 (1080p)', seeders: 20, trusted: true, size: 1150e6, link: 'https://example.invalid/t.torrent' }
  const deadFit = async item => item.infoHash === fitHash
    ? inspected('verified', { seederScrape: await fetchSeederScrape([fitHash], { fetchImpl: mockTracker(fitHash, 0) }) })
    : inspected('verified')
  const walk = async (extra, settings = sizeSettings) => {
    const items = [{ ...big }, { ...fit }, ...extra.map(row => ({ ...row }))]
    // client.js: the initial pick ranks the whole pool, NZB rows included.
    const initialResult = await pickAcceptableRelease(items.map(row => ({ ...row })), sizeTarget, settings, {})
    assert.equal(initialResult.item.infoHash, fitHash, 'the in-band torrent is the initial pick')
    const order = []
    const result = await selectVerifiedRelease({ items, target: sizeTarget, settings, initialResult,
      inspectCandidate: async item => { order.push(item.infoHash); return deadFit(item) } })
    return { order, result }
  }
  for (const [name, row] of [['in-band NZB', nzb], ['in-band hashless torrent', hashless]]) {
    const { order, result } = await walk([row])
    assert.deepEqual(order, [fitHash], `${name}: the oversized release is never inspected`)
    assert.deepEqual(result.attempts.map(a => a.reason), ['dead_swarm'])
    assert.equal(result.ok, false, name)
    assert.equal(result.reason, 'over_size_band', name)
  }
  // The probe is the strict picker itself: a row it would not take holds nothing.
  for (const [name, row, settings] of [
    ['oversized NZB', { ...nzb, size: 9500e6 }],
    ['dead hashless torrent', { ...hashless, seeders: 0 }],
    ['oversized hashless torrent', { ...hashless, size: 9500e6 }],
    ['NZB for a different show', { ...nzb, title: '[Fit] Unrelated Story - 01 (1080p)' }],
    ['NZB with Usenet disabled', nzb, { ...sizeSettings, usenet: { ...usenet, enabled: false } }]
  ]) {
    const { order, result } = await walk([row], settings)
    assert.deepEqual(order, [fitHash, bigHash], `${name}: the oversized tier opens`)
    assert.equal(result.ok, true, name)
    assert.equal(result.result.item.infoHash, bigHash, name)
    assert.ok(result.result.pick.sizeFallback, name)
  }
  // A probe that throws holds the band.
  let probes = 0
  const throwing = await selectVerifiedRelease({ items: [{ ...big }, { ...fit }, { ...nzb }], target: sizeTarget, settings: sizeSettings,
    initialResult: await pickAcceptableRelease([{ ...big }, { ...fit }, { ...nzb }], sizeTarget, sizeSettings, {}),
    picker: async (rows, ...rest) => {
      if (rows.some(row => row.kind === 'nzb')) { probes++; throw new Error('probe failed') }
      return pickAcceptableRelease(rows, ...rest)
    },
    inspectCandidate: deadFit })
  assert.equal(probes, 1)
  assert.equal(throwing.reason, 'over_size_band')
} finally { globalThis.fetch = productionFetch }
console.log('An in-band NZB or hashless torrent the picker accepts keeps the oversized tier shut after an in-band torrent dies.')

globalThis.fetch = async () => { throw new Error('No network in production fallback-language oversize regression') }
try {
  // Once the English in-band torrent is gone, a narrowed re-pick falls through to the RAW /
  // non-English pass, which the full-pool picker never reaches while it holds an accepted
  // English row (it reports no_seeders instead). The oversized tier must stay shut there, or
  // the walk downloads a 9 GB RAW release no full-pool pick would take.
  const sizeTarget = { anilistId: 1, nextEpisode: 1, enabled: true, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'], searchQueries: [], progress: 0, latestAired: 1, behind: 0, seasonHint: 1, format: 'TV', duration: 24 }
  const sizeSettings = { enabled: true, groups: [], trustedFirst: true, allowRemake: false, resolution: '1080', autoGrab: true, perShow: {}, autoGrabSize: 'standard', usenet: { enabled: false } }
  const fitHash = 'f1'.repeat(20)
  const rawHash = 'a7'.repeat(20)
  const rawFitHash = 'a8'.repeat(20)
  const bigHash = 'b9'.repeat(20)
  const fit = { title: '[Fit] Example Saga - 01 (1080p)', seeders: 30, trusted: true, size: 1200e6, infoHash: fitHash }
  const rawBig = { title: '[Ohys-Raws] Example Saga - 01 (1920x1080 x264 AAC)', seeders: 40, trusted: true, size: 9000e6, infoHash: rawHash, fallbackLanguage: true, languageLabel: 'RAW' }
  const rawFit = { title: '[Ohys-Raws] Example Saga - 01 (TX 1920x1080 x264 AAC)', seeders: 20, trusted: true, size: 1100e6, infoHash: rawFitHash, fallbackLanguage: true, languageLabel: 'RAW' }
  const big = { title: '[Big] Example Saga - 01 (1080p)', seeders: 40, trusted: true, size: 9000e6, infoHash: bigHash }
  const deadOn = deadHashes => async item => deadHashes.includes(item.infoHash)
    ? inspected('verified', { seederScrape: await fetchSeederScrape([item.infoHash], { fetchImpl: mockTracker(item.infoHash, 0) }) })
    : inspected('verified')
  const walk = async (rows, deadHashes, { withInitial = true, ledger = {}, contradicted = [] } = {}) => {
    const items = rows.map(row => ({ ...row }))
    const initialResult = withInitial ? await pickAcceptableRelease(items.map(row => ({ ...row })), sizeTarget, sizeSettings, ledger) : undefined
    const order = []
    const inspect = deadOn(deadHashes)
    const result = await selectVerifiedRelease({ items, target: sizeTarget, settings: sizeSettings, initialResult, ledger,
      inspectCandidate: async item => { order.push(item.infoHash); return contradicted.includes(item.infoHash) ? inspected('contradicted') : inspect(item) } })
    return { order, result, initialResult }
  }
  // The picker itself: the opt-out shuts the tier only on the fallback-language pass.
  const rawOnly = await pickAcceptableRelease([{ ...rawBig }], sizeTarget, sizeSettings, { fallbackLanguageOversize: false })
  assert.equal(rawOnly.ok, false)
  assert.equal(rawOnly.reason, 'over_size_band')
  assert.ok((await pickAcceptableRelease([{ ...rawBig }], sizeTarget, sizeSettings, {})).pick.sizeFallback)
  assert.ok((await pickAcceptableRelease([{ ...big }], sizeTarget, sizeSettings, { fallbackLanguageOversize: false })).pick.sizeFallback,
    'the English pass is untouched by the fallback-language opt-out')
  // The review repro, with and without the caller's full-pool pick.
  for (const withInitial of [true, false]) {
    const { order, result, initialResult } = await walk([fit, rawBig], [fitHash], { withInitial })
    if (initialResult) assert.ok(initialResult.item.infoHash === fitHash && !initialResult.pick.sizeFallback)
    assert.deepEqual(order, [fitHash], `withInitial=${withInitial}: the oversized RAW release is never inspected`)
    assert.deepEqual(result.attempts.map(a => a.reason), ['dead_swarm'])
    assert.equal(result.ok, false)
    assert.equal(result.reason, 'over_size_band')
  }
  const fullPool = await pickAcceptableRelease([{ ...fit, seeders: 0 }, { ...rawBig }], sizeTarget, sizeSettings, {})
  assert.equal(fullPool.reason, 'no_seeders', 'the full-pool picker never reaches the RAW pass')
  // Unchanged: an in-band RAW row after the English one dies, and an oversized English row.
  const rawInBand = await walk([fit, rawFit, rawBig], [fitHash])
  assert.deepEqual(rawInBand.order, [fitHash, rawFitHash])
  assert.ok(rawInBand.result.ok && !rawInBand.result.result.pick.sizeFallback)
  const english = await walk([fit, rawBig, big], [fitHash])
  assert.deepEqual(english.order, [fitHash, bigHash], 'an oversized English row still opens the tier on the English pass')
  assert.ok(english.result.ok && english.result.result.pick.sizeFallback)
  // An all-RAW pool: the full-pool pick came from the RAW pass, so the tier opens there.
  for (const withInitial of [true, false]) {
    const allRaw = await walk([rawFit, rawBig], [rawFitHash], { withInitial })
    assert.deepEqual(allRaw.order, [rawFitHash, rawHash], `withInitial=${withInitial}: all-RAW pool opens the tier`)
    assert.ok(allRaw.result.ok && allRaw.result.result.pick.sizeFallback)
  }
  const rawOversizeOnly = await walk([rawBig], [], { withInitial: false })
  assert.ok(rawOversizeOnly.result.ok && rawOversizeOnly.result.result.pick.sizeFallback, 'a walk that sees the whole pool takes it as the picker does')
  // v15 (`oversizeWalkProof`): de-prioritised, never excluded. After the English rows fail, the RAW pass's in-band rows are
  // tried first and its oversized row last, on its files; the picker's own full-pool answer is unchanged.
  const walkLedger = { oversizeWalkProof: true }
  assert.ok((await pickAcceptableRelease([{ ...rawBig }], sizeTarget, sizeSettings, { ...walkLedger, fallbackLanguageOversize: false })).pick.sizeFallback)
  assert.equal((await pickAcceptableRelease([{ ...fit, seeders: 0 }, { ...rawBig }], sizeTarget, sizeSettings, walkLedger)).reason, 'no_seeders')
  for (const withInitial of [true, false]) {
    const last = await walk([fit, rawFit, rawBig], [fitHash], { withInitial, ledger: walkLedger, contradicted: [rawFitHash] })
    assert.deepEqual(last.order, [fitHash, rawFitHash, rawHash], `withInitial=${withInitial}: the oversized RAW row comes after the RAW in-band row`)
    assert.ok(last.result.ok && last.result.result.pick.sizeFallback)
    const ambiguous = await walk([fit, rawBig], [fitHash, rawHash], { withInitial, ledger: walkLedger })
    assert.deepEqual(ambiguous.order, [fitHash, rawHash])
    assert.equal(ambiguous.result.ok, false, 'a dead oversized RAW release is still refused')
  }
  // An in-band RAW row that verifies is never displaced.
  const rawFirst = await walk([fit, rawFit, rawBig], [fitHash], { ledger: walkLedger })
  assert.deepEqual(rawFirst.order, [fitHash, rawFitHash])
} finally { globalThis.fetch = productionFetch }
console.log('A narrowed re-pick on the RAW pass keeps the oversized tier shut when the full pool held an English release (v15 walk proof: tried last).')

globalThis.fetch = async () => { throw new Error('No network in production oversize health regression') }
try {
  // Nothing fits the ceiling. The oversized tier's health override takes a release at most
  // 1.25x the smallest with a far healthier swarm over a thin smallest one; every re-pick
  // re-runs it over the rows still alive, and a release measured dead (in the pool, or by the
  // walk's own inspection) is never picked again. A release measured below the seeder floor
  // is picked only once no floor-passing release is left (something rather than nothing).
  const sizeTarget = { anilistId: 1, nextEpisode: 1, enabled: true, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'], searchQueries: [], progress: 0, latestAired: 1, behind: 0, seasonHint: 1, format: 'TV', duration: 24 }
  const sizeSettings = { enabled: true, groups: [], trustedFirst: true, allowRemake: false, resolution: '1080', autoGrab: true, perShow: {}, allowUntrustedDownloads: true, autoGrabSize: 'standard' }
  const row = (group, hashByte, seeders, size) => ({ title: `[${group}] Example Saga - 01 (1080p)`, seeders, trusted: true, size, infoHash: hashByte.repeat(20) })
  const small = row('Small', 'a1', 7, 1600e6 * OVER_UNIT)
  const near = row('Near', 'b1', 300, 1900e6 * OVER_UNIT)
  const far = row('Far', 'c1', 900, 2600e6 * OVER_UNIT)
  const dead = row('Dead', 'd1', 0, 1550e6 * OVER_UNIT)
  const thin = row('Thin', 'e1', 2, 1560e6 * OVER_UNIT)
  const pool = () => [far, dead, small, thin, near].map(item => ({ ...item }))
  const zeroFor = async hash => fetchSeederScrape([hash], { fetchImpl: mockTracker(hash, 0) })
  const walk = async verdicts => {
    const order = []
    const result = await selectVerifiedRelease({ items: pool(), target: sizeTarget, settings: sizeSettings,
      inspectCandidate: async item => {
        order.push(item.infoHash)
        const verdict = verdicts[item.infoHash] || 'verified'
        return verdict === 'dead' ? inspected('verified', { seederScrape: await zeroFor(item.infoHash) }) : inspected(verdict)
      } })
    return { order, result }
  }
  // The healthier release within 1.25x is the first inspection. The dead row was dropped
  // before the size split, so four rows measured over the ceiling.
  const first = await walk({})
  assert.deepEqual(first.order, [near.infoHash])
  assert.equal(first.result.reason, 'verified_delivery')
  const evidenceRow = (item, group) => ({ title: item.title, hash: item.infoHash, group, bytesPerEpisode: item.size,
    seeders: item.seeders, trusted: true, seadexBest: false })
  assert.deepEqual(first.result.result.pick.sizeFallback, { ceiling: 'standard', overCeiling: 4, band: 'huge', bytesPerEpisode: 1900e6 * OVER_UNIT,
    episodesCovered: 1, ceilingBytesPerEpisode: 1500e6 * OVER_UNIT, healthOverride: 'seeders', smallest: evidenceRow(small, 'Small'), chosen: evidenceRow(near, 'Near') })
  // Its swarm measures dead at inspection: the re-pick takes the smallest live release; the
  // 900-seed release at 1.625x is out of the override's reach.
  const deadNear = await walk({ [near.infoHash]: 'dead' })
  assert.deepEqual(deadNear.order, [near.infoHash, small.infoHash])
  assert.deepEqual(deadNear.result.attempts.map(a => a.reason), ['dead_swarm', 'verified_delivery'])
  assert.equal(deadNear.result.result.pick.sizeFallback.healthOverride, null)
  assert.equal(deadNear.result.result.pick.sizeFallback.chosen.hash, small.infoHash)
  // Both near rows fail: the next larger release, still never the dead one.
  const both = await walk({ [near.infoHash]: 'dead', [small.infoHash]: 'contradicted' })
  assert.deepEqual(both.order, [near.infoHash, small.infoHash, far.infoHash])
  assert.equal(both.result.result.item.infoHash, far.infoHash)
  // Every floor-passing row fails: only then is the thin (2-seeder) swarm tried, as master
  // does — the floor is a preference, not a refusal. The measured-dead row never is.
  const exhausted = await walk({ [near.infoHash]: 'dead', [small.infoHash]: 'contradicted', [far.infoHash]: 'contradicted' })
  assert.deepEqual(exhausted.order, [near.infoHash, small.infoHash, far.infoHash, thin.infoHash])
  assert.equal(exhausted.result.reason, 'verified_delivery')
  assert.equal(exhausted.result.result.item.infoHash, thin.infoHash)
  assert.equal(exhausted.result.result.pick.sizeFallback.healthOverride, null)
  for (const outcome of [first, deadNear, both, exhausted]) {
    assert.ok(!outcome.order.includes(dead.infoHash), 'a release measured dead in the pool is never inspected')
    assert.ok(outcome.result.attempts.every(a => a.result.pick.sizeFallback), 'every attempt came from the oversized tier')
    assert.ok(outcome.result.attempts.every(a => !a.result.pick.ranked.some(r => r.hash === dead.infoHash)), 'the dead row is never even ranked')
  }
  for (const outcome of [first, deadNear, both]) {
    assert.ok(!outcome.order.includes(thin.infoHash), 'a below-floor release is never inspected while a floor-passing one is left')
    assert.ok(outcome.result.attempts.every(a => !a.result.pick.ranked.some(r => r.hash === thin.infoHash)), 'nor ranked')
  }
} finally { globalThis.fetch = productionFetch }
console.log('The oversized-tier health override prefers a far healthier release within 1.25x, and re-picks never return to a dead one.')

globalThis.fetch = async () => { throw new Error('tracker unreachable at pick time') }
try {
  // The picker could not measure the oversized rows (its own scrape failed). The inspection's
  // tracker receipt is the first count, and a live 1-5 seeder count there is a live swarm in
  // both tiers: the oversized pick is delivered exactly as master delivers it. (That receipt
  // is often an alternate tracker that undercounts; its zero is not even evidence.)
  const sizeTarget = { anilistId: 1, nextEpisode: 1, enabled: true, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'], searchQueries: [], progress: 0, latestAired: 1, behind: 0, seasonHint: 1, format: 'TV', duration: 24 }
  const sizeSettings = { enabled: true, groups: [], trustedFirst: true, allowRemake: false, resolution: '1080', autoGrab: true, perShow: {}, allowUntrustedDownloads: true, autoGrabSize: 'standard' }
  const row = (group, hashByte, size) => ({ title: `[${group}] Example Saga - 01 (1080p)`, seeders: null, trusted: true, size, infoHash: hashByte.repeat(20) })
  const small = row('Small', 'a1', 1600e6 * OVER_UNIT)
  const big = row('Big', 'c1', 2600e6 * OVER_UNIT)
  const walk = async (items, counts) => {
    const order = []
    const result = await selectVerifiedRelease({ items: items.map(item => ({ ...item })), target: sizeTarget, settings: sizeSettings,
      inspectCandidate: async item => {
        order.push(item.infoHash)
        return inspected('verified', { seederScrape: await fetchSeederScrape([item.infoHash], { fetchImpl: mockTracker(item.infoHash, counts[item.infoHash]) }) })
      } })
    return { order, result }
  }
  for (const count of [1, 3, 5, 6]) {
    const thinSmall = await walk([small, big], { [small.infoHash]: count, [big.infoHash]: 40 })
    assert.deepEqual(thinSmall.order, [small.infoHash], `a ${count}-seeder oversized release is delivered`)
    assert.deepEqual(thinSmall.result.attempts.map(a => [a.decision, a.reason, a.availability.seeders]),
      [['accepted', 'verified_delivery', count]])
    assert.ok(thinSmall.result.result.pick.sizeFallback)
  }
  // In band, unchanged: a 3-seeder count at inspection is a live swarm, and it is delivered.
  const inBand = row('Band', 'd1', 1200e6)
  const inBandThin = await walk([inBand, big], { [inBand.infoHash]: 3, [big.infoHash]: 40 })
  assert.deepEqual(inBandThin.order, [inBand.infoHash])
  assert.equal(inBandThin.result.reason, 'verified_delivery')
  assert.equal(inBandThin.result.result.pick.sizeFallback, undefined)
} finally { globalThis.fetch = productionFetch }
console.log('An oversized release whose delivery-time count is live but below the seeder floor is still delivered, as in band.')

// A walk that ends at over_size_band downloaded nothing, so delivery_unverified's copy ("The
// torrent completed...") would be false. Which account is true depends on whether the walk
// held the size band, and why: every ending is driven through the real picker here.
{
  const { deliveryWalkFailureReason, eventReasonInfo, reasonInfo } = await import('../common/modules/seasonal/grab/reasons.js')
  const copyOf = (walk) => {
    const code = deliveryWalkFailureReason(walk.reason, walk.sizeBandHold)
    const info = eventReasonInfo({ status: 'failed', reason: code, detail: { cause: walk.reason } })
    assert.equal(info.code, code)
    assert.doesNotMatch(`${info.label} ${info.summary} ${info.steps.join(' ')}`, /completed|were kept/i, 'nothing was downloaded')
    assert.match(info.summary, /nothing was downloaded/)
    return { code, info, text: `${info.summary} ${info.steps.join(' ')}` }
  }
  globalThis.fetch = async () => { throw new Error('No network in the size-band failure copy regression') }
  try {
    const sizeTarget = { anilistId: 1, nextEpisode: 1, enabled: true, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'], searchQueries: [], progress: 0, latestAired: 1, behind: 0, seasonHint: 1, format: 'TV', duration: 24 }
    const sizeSettings = { enabled: true, groups: [], trustedFirst: true, allowRemake: false, resolution: '1080', autoGrab: true, perShow: {}, autoGrabSize: 'standard', usenet: { enabled: false } }
    const fitHash = 'f1'.repeat(20)
    const fit = { title: '[Fit] Example Saga - 01 (1080p)', seeders: 30, trusted: true, size: 1200e6, infoHash: fitHash }
    const rawBig = { title: '[Ohys-Raws] Example Saga - 01 (1920x1080 x264 AAC)', seeders: 40, trusted: true, size: 9000e6, infoHash: 'a7'.repeat(20), fallbackLanguage: true, languageLabel: 'RAW' }
    const big = { title: '[Big] Example Saga - 01 (1080p)', seeders: 40, trusted: true, size: 9000e6, infoHash: 'b9'.repeat(20) }
    const fitNzb = { title: '[Nzb] Example Saga - 01 (1080p)', seeders: 30, trusted: true, size: 1100e6, kind: 'nzb', link: 'https://indexer.invalid/get/1.nzb' }
    const usenetSettings = { ...sizeSettings, usenet: { enabled: true, clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'fixture', preferDelivery: 'auto' } }
    const walkWith = async (rows, inspectFit, settings = sizeSettings) => {
      const items = rows.map(row => ({ ...row }))
      const initialResult = await pickAcceptableRelease(items.map(row => ({ ...row })), sizeTarget, settings, {})
      assert.equal(initialResult.item.infoHash, fitHash, 'the full-pool pick is the in-band English torrent')
      const order = []
      const walk = await selectVerifiedRelease({ items, target: sizeTarget, settings, initialResult, ledger: {},
        inspectCandidate: async item => { order.push(item.infoHash); return item.infoHash === fitHash ? inspectFit(item) : inspected('verified') } })
      return { order, walk }
    }
    const measuredDead = async item => inspected('verified', { seederScrape: await fetchSeederScrape([item.infoHash], { fetchImpl: mockTracker(item.infoHash, 0) }) })
    const timedOut = async () => ({ fetchReason: 'metadata_timeout', verification: { verdict: 'unavailable' } })

    // The review repro: the only in-band release is measured dead (the band is NOT held), and
    // the narrowed re-pick falls to the RAW pass, which keeps the oversized tier shut.
    const exhausted = await walkWith([fit, rawBig], measuredDead)
    assert.deepEqual(exhausted.order, [fitHash])
    assert.deepEqual(exhausted.walk.attempts.map(a => a.reason), ['dead_swarm'])
    assert.equal(exhausted.walk.reason, 'over_size_band')
    assert.equal(exhausted.walk.sizeBandHold, null)
    const exhaustedCopy = copyOf(exhausted.walk)
    assert.equal(exhaustedCopy.code, 'size_band_exhausted')
    assert.doesNotMatch(exhaustedCopy.text, /could not be confirmed yet|may still work|timed out/i, 'the in-band release was proven dead, not pending')
    assert.match(exhaustedCopy.text, /raw or non-English/)

    // Through verified-selection-v12 the in-band release's metadata timeout held the band. From v13 the hold
    // expires after that one failed attempt: the oversized English release is tried and delivered.
    const expired = await walkWith([fit, big], timedOut)
    assert.deepEqual(expired.order, [fitHash, big.infoHash], 'the oversized release is tried after the one failed in-band attempt')
    assert.deepEqual(expired.walk.attempts.map(a => a.reason), ['delivery_unavailable', 'verified_delivery'])
    assert.equal(expired.walk.ok, true)
    assert.ok(expired.walk.result.pick.sizeFallback)
    assert.equal(expired.walk.sizeBandHold, null)
    // The copy for a walk recorded under the attempt hold (v12 and older) is kept for its events.
    const heldCopy = copyOf({ ok: false, reason: 'over_size_band', sizeBandHold: 'attempt' })
    assert.equal(heldCopy.code, 'size_band_held')
    assert.match(heldCopy.info.summary, /was tried but could not be confirmed yet/)

    // Held only by an in-band row the walk can never attempt (an NZB, or a hashless
    // torrent): the torrent that fits is measured dead, so no attempt holds, and the copy
    // must not claim the release that fits was tried.
    const hashless = { title: '[Fit2] Example Saga - 01 (1080p)', seeders: 20, trusted: true, size: 1150e6, link: 'https://example.invalid/t.torrent' }
    for (const [name, row] of [['in-band NZB', fitNzb], ['in-band hashless torrent', hashless]]) {
      const unchecked = await walkWith([fit, row, big], measuredDead, usenetSettings)
      assert.deepEqual(unchecked.order, [fitHash], name)
      assert.deepEqual(unchecked.walk.attempts.map(a => a.reason), ['dead_swarm'], name)
      assert.equal(unchecked.walk.reason, 'over_size_band', name)
      assert.equal(unchecked.walk.sizeBandHold, 'undeliverable', name)
      const uncheckedCopy = copyOf(unchecked.walk)
      assert.equal(uncheckedCopy.code, 'size_band_held_unchecked', name)
      assert.doesNotMatch(uncheckedCopy.info.summary, /was tried/, name)
      assert.match(uncheckedCopy.text, /a torrent without a usable hash, or a Usenet post whose file list could not be read/, name)
    }
    // v13: the timed-out torrent's hold expires, but the in-band NZB still holds the band (the probe), so the
    // oversized torrent is never inspected and the copy is the unchecked one ("every torrent it could check failed").
    const both = await walkWith([fit, fitNzb, big], timedOut, usenetSettings)
    assert.deepEqual(both.order, [fitHash])
    assert.equal(both.walk.reason, 'over_size_band')
    assert.equal(both.walk.sizeBandHold, 'undeliverable')
    assert.equal(copyOf(both.walk).code, 'size_band_held_unchecked')

    // Not held, English oversized row left: the tier opens and the walk delivers it, so no
    // failure copy is involved at all.
    const delivered = await walkWith([fit, big], measuredDead)
    assert.equal(delivered.walk.ok, true)
    assert.ok(delivered.walk.result.pick.sizeFallback)
    assert.equal(delivered.walk.sizeBandHold, null)
  } finally { globalThis.fetch = productionFetch }
  // The over_size_band copy names only the case that reaches it (oversized Usenet rows).
  assert.doesNotMatch(reasonInfo('over_size_band').steps.join(' '), /still searching for a smaller copy/)
  // Every other failed walk downloaded nothing either: a delivery_unproven event, held or not, whose
  // copy never claims a completed torrent (delivery_unverified is left to one that completed).
  for (const reason of ['delivery_attempt_limit', 'candidate_pool_exhausted', undefined]) {
    for (const hold of [null, 'attempt', 'undeliverable']) assert.equal(deliveryWalkFailureReason(reason, hold), 'delivery_unproven')
  }
  assert.doesNotMatch(reasonInfo('delivery_unproven').summary, /completed/)
  assert.match(reasonInfo('delivery_unproven').summary, /nothing was downloaded/)
  console.log('A walk that ends at over_size_band is filed by whether, and why, it held the size band.')
}

{
  // repickLedger is the one re-pick ledger the walk and the strict report's replay both build: a held band shuts the
  // oversized tier and leaves the RAW pass's tiers to it; a narrowed, unheld re-pick shuts the RAW pass's tiers.
  const base = { oversizeFallback: true }
  const state = { attemptedFamilies: { a: 1 }, overBand: ['h1'], overBandVerified: ['h1'], overBandBytes: new Map([['h1', 5]]), autoGrabSize: 'large' }
  const held = repickLedger(base, { ...state, holdSizeBand: true, narrowed: true, fullPoolFallbackLanguage: false })
  assert.equal(held.oversizeFallback, false)
  assert.equal(held.fallbackLanguageOversize, undefined, 'a held band leaves the RAW pass tiers to the held ceiling')
  assert.deepEqual(held.deliveryAttemptedFamilies, { a: 1 })
  assert.deepEqual([held.selectedFilesOverBand, held.selectedFilesVerified, held.selectedFilesBytesPerEpisode], [['h1'], ['h1'], { h1: 5 }])
  const open = repickLedger(base, { ...state, narrowed: true, fullPoolFallbackLanguage: false })
  assert.equal(open.fallbackLanguageOversize, false)
  assert.equal(open.oversizeFallback, true)
  assert.equal(repickLedger(base, { ...state, narrowed: true, fullPoolFallbackLanguage: true }).fallbackLanguageOversize, undefined)
  assert.equal(repickLedger(base, { narrowed: false }), base, 'the full-pool ledger is the caller\'s own')
  console.log('repickLedger builds the walk\'s re-pick ledger for the walk and the report alike.')
}
