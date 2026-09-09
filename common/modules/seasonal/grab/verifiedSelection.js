import { pickAcceptableRelease } from './pick.js'
import { validateSeederScrapeReceipt, seederAvailability } from './seederScrape.js'
import { deliveryAttemptFamily } from './variety.js'

export const VERIFIED_SELECTION_VERSION = 'verified-selection-v4'
export const MAX_DELIVERY_ATTEMPTS = 6

const candidateHash = item => {
  const hash = String(item?.infoHash || '').trim().toLowerCase()
  return /^[a-f0-9]{40}$/.test(hash) ? hash : null
}

/** Inspectors provide the actual manifest oracle result, never a title-only verdict. */
export function classifyDeliveryInspection (inspection) {
  const proof = inspection?.verification
  if (proof?.verdict === 'contradicted' || proof?.torrentSafety?.verdict === 'rejected') return 'rejected'
  const files = inspection?.manifest?.files
  const indexes = inspection?.deliverySelectedFileIndexes
  const hasSubset = Array.isArray(files) && Array.isArray(indexes) && indexes.length > 0 &&
    new Set(indexes).size === indexes.length && indexes.every(index => Number.isSafeInteger(index) && index >= 0 && index < files.length)
  return proof?.verdict === 'verified' && hasSubset && inspection.deliveryWholePackFallback !== true
    ? 'accepted' : 'unproven'
}

/**
 * Rank the original discovery pool again after a bounded delivery-proof failure.
 * Exclusions live only in this invocation: a source outage never marks a swarm seen.
 * The inspector owns metadata retrieval and full manifest verification; every result
 * is retained so callers can independently replay the decision, including failures.
 */
export async function selectVerifiedRelease ({ items, target, settings, initialResult, ledger = {}, inspectCandidate, picker = pickAcceptableRelease }) {
  if (typeof inspectCandidate !== 'function') throw new TypeError('inspectCandidate is required')
  const pool = Array.isArray(items) ? items : []
  const attempted = new Set()
  const attempts = []
  const attemptedFamilies = Object.create(null)
  let firstResult = initialResult
  let result = initialResult
  let inspection = null
  let reason = 'no_verified_release'
  let terminalResult = null
  while (attempts.length < MAX_DELIVERY_ATTEMPTS) {
    if (!result) {
      const remaining = pool.filter(item => {
        const hash = candidateHash(item)
        return hash && !attempted.has(hash)
      })
      if (!remaining.length) { reason = attempts.length ? 'candidate_pool_exhausted' : 'no_valid_candidates'; break }
      result = await picker(remaining, target, settings, Object.keys(attemptedFamilies).length
        ? { ...ledger, deliveryAttemptedFamilies: { ...attemptedFamilies } } : ledger)
      if (firstResult == null) firstResult = result
    }
    if (!result?.ok || !result.item) { terminalResult = result; reason = result?.reason || 'no_acceptable_release'; break }
    const hash = candidateHash(result.item)
    if (!hash) { reason = 'invalid_candidate_hash'; break }
    if (attempted.has(hash)) { reason = 'repeated_candidate_hash'; break }
    attempted.add(hash)
    try {
      inspection = await inspectCandidate(result.item, result)
    } catch (error) {
      inspection = { verification: { verdict: 'unavailable' }, reason: 'inspection_failed', error: String(error?.message || error) }
    }
    let deadSwarm = false
    if (inspection?.seederScrape) {
      const measurement = await validateSeederScrapeReceipt(inspection.seederScrape, inspection.seederScrape.hashes)
      if (!measurement.ok || !inspection.seederScrape.hashes.includes(hash)) {
        inspection = { ...inspection, verification: { verdict: 'unavailable' }, fetchReason: 'invalid_seeder_scrape' }
      } else deadSwarm = measurement.counts.get(hash) === 0
    }
    const decision = deadSwarm ? 'rejected' : classifyDeliveryInspection(inspection)
    const attemptReason = deadSwarm ? 'dead_swarm' : decision === 'accepted' ? 'verified_delivery'
      : decision === 'rejected' ? (inspection?.verification?.torrentSafety?.verdict === 'rejected' ? 'unsafe_torrent' : 'contradicted_delivery')
        : inspection?.verification?.verdict === 'unavailable' ? 'delivery_unavailable' : 'delivery_unproven'
    const availability = await seederAvailability(result.item, inspection?.seederScrape || result.item?.seederScrape)
    attempts.push({ result, inspection, decision, reason: attemptReason, availability })
    if (decision === 'accepted') return { version: VERIFIED_SELECTION_VERSION, ok: true, reason: 'verified_delivery', result, inspection, attempts, initialResult: firstResult, terminalResult: null }
    // Only an inspected manifest teaches us about naming similarity. Missing
    // metadata and a measured dead swarm do not implicate a different torrent's
    // file identity, so those failures retain the ordinary ranking order.
    if (!deadSwarm && inspection?.manifest && ['ambiguous', 'contradicted'].includes(inspection?.verification?.verdict)) {
      const itemFamily = deliveryAttemptFamily({ ...result.item, parsed: result.parsed })
      if (itemFamily) attemptedFamilies[itemFamily] = (attemptedFamilies[itemFamily] || 0) + 1
    }
    result = null
    inspection = null
  }
  if (attempts.length === MAX_DELIVERY_ATTEMPTS) reason = 'delivery_attempt_limit'
  return { version: VERIFIED_SELECTION_VERSION, ok: false, reason, result: null, inspection: null, attempts, initialResult: firstResult ?? null, terminalResult }
}
