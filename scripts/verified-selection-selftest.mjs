import assert from 'node:assert/strict'
import { classifyDeliveryInspection, selectVerifiedRelease, MAX_DELIVERY_ATTEMPTS, VERIFIED_SELECTION_VERSION } from '../common/modules/seasonal/grab/verifiedSelection.js'

const items = Array.from({ length: MAX_DELIVERY_ATTEMPTS + 2 }, (_, i) => ({ title: `Example ${i}`, infoHash: (i + 1).toString(16).padStart(40, '0') }))
assert.equal(MAX_DELIVERY_ATTEMPTS, 6)
assert.equal(VERIFIED_SELECTION_VERSION, 'verified-selection-v4')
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
assert.ok(limit.attempts.every(a => a.result.item.infoHash !== items[MAX_DELIVERY_ATTEMPTS].infoHash), 'The seventh candidate must never be inspected')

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
