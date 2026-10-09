import { pickAcceptableRelease, AUTOGRAB_MIN_SEEDERS } from './pick.js'
import { seederAvailability } from './seederScrape.js'
import { deliveryAttemptFamily } from './variety.js'

// v7: the picker it drives may now take a release above the size ceiling when nothing in
// band survives — the smallest live one, or one within 1.25x of it with clearly better health
// or quality (the near-smallest band, see markOversizeNearSmallest in pick.js) — so attempts
// can carry sizeFallback. Each re-pick re-measures that band over the rows still alive, so a
// release the walk measured dead is never re-picked and never anchors the band. An oversized
// attempt whose delivery-time count is below the seeder floor is rejected
// (thin_oversize_swarm, see thinOversizeSwarm). Once an in-band attempt ends
// in anything but a proven-unusable outcome (see IN_BAND_UNUSABLE_REASONS), re-picks run
// with the strict ceiling. So do they when the pool holds an in-band row this walk can never
// deliver (an NZB, or a torrent without a v1 infoHash) that the picker still accepts
// (see bandSurvivesOutsideWalk). And a narrowed re-pick that lands on the RAW /
// non-English pass keeps the oversized tier shut unless the full-pool pick itself came from
// that pass (see fullPoolFallbackLanguage).
export const VERIFIED_SELECTION_VERSION = 'verified-selection-v7'
export const MAX_DELIVERY_ATTEMPTS = 7

/**
 * In-band attempt outcomes that prove the release cannot work: a freshly measured dead
 * swarm, or a manifest that contradicts the target or fails torrent safety. Only these let
 * the picker's oversized tier stand in for the band. Every other outcome (metadata
 * unavailable or timed out, inspection threw, manifest unproven or ambiguous, availability
 * unmeasured or invalid) is not evidence the release is unusable, so the band still has a
 * survivor: re-picks keep the strict ceiling and end at over_size_band, which the poll
 * loop retries, instead of committing the episode to a far larger download.
 */
export const IN_BAND_UNUSABLE_REASONS = Object.freeze(['dead_swarm', 'contradicted_delivery', 'unsafe_torrent'])

/**
 * An oversized pick whose swarm the delivery-time measurement put below AutoGrab's seeder
 * floor. The picker drops a row measured below the floor from its oversized tier, but a row
 * it could not measure (its own scrape failed) stays eligible, and the inspection's tracker
 * receipt is the first count it gets. A 1-5 seeder release above the user's size is the one
 * the oversized tier exists to refuse, so the walk rejects it here on that count and moves
 * on: the same rule, applied at the first moment it can be. In-band attempts are untouched;
 * there the floor is a preference and only a measured zero rejects.
 * @param {any} sizeFallback the attempt's pick.sizeFallback
 * @param {{ status?: string, seeders?: number | null }} availability
 */
export function thinOversizeSwarm (sizeFallback, availability) {
  return !!sizeFallback && availability?.status === 'measured_live' &&
    Number.isFinite(availability.seeders) && /** @type {number} */ (availability.seeders) < AUTOGRAB_MIN_SEEDERS
}

/** True when this attempt keeps the band alive, i.e. later re-picks must stay strict. */
export function attemptHoldsSizeBand (sizeFallback, reason) {
  return !sizeFallback && !IN_BAND_UNUSABLE_REASONS.includes(reason)
}

const candidateHash = item => {
  const hash = String(item?.infoHash || '').trim().toLowerCase()
  return /^[a-f0-9]{40}$/.test(hash) ? hash : null
}

/** The hash this walk can deliver by, or null: NZBs and hashless torrents are never attempted. */
export const deliverableHash = item => item?.kind === 'nzb' ? null : candidateHash(item)

/**
 * True when the strict picker accepts an in-band release among the pool rows this walk can
 * never attempt. The picker's oversized tier runs only when the in-band tier yields nothing
 * alive, but every re-pick here is drawn from deliverable rows alone. Without this check a
 * dead in-band torrent would leave an in-band NZB (or hashless torrent) out of the re-pick
 * and the narrowed pool would open the oversized tier although the band still has a
 * survivor. Those rows carry no v1 hash, so the probe never scrapes a tracker.
 */
export async function bandSurvivesOutsideWalk (undeliverable, target, settings, pickLedger, picker = pickAcceptableRelease) {
  if (!undeliverable.length) return false
  const probe = await picker(undeliverable, target, settings, { ...pickLedger, oversizeFallback: false })
  return !!(probe?.ok && probe.item)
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
  // `items` is the whole discovery pool the initial pick ranked, NZB rows included: rows the
  // walk cannot deliver still decide whether the size band has a survivor.
  const pool = Array.isArray(items) ? items : []
  const undeliverable = pool.filter(item => !deliverableHash(item))
  let undeliverableProbed = false
  const attempted = new Set()
  const attempts = []
  const attemptedFamilies = Object.create(null)
  let firstResult = initialResult
  let result = initialResult
  let inspection = null
  let reason = 'no_verified_release'
  let terminalResult = null
  let unknownFallback = null
  let holdSizeBand = false
  // Which language pass the full pool's pick came from. Every re-pick here is drawn from a
  // narrower pool (deliverable rows minus attempted hashes), so once the English rows are
  // gone it falls through to the RAW / non-English pass, which the full pool never reaches
  // while it holds an accepted English row. Opening the oversized tier there would download
  // a release the full-pool picker refuses outright (it reports no_seeders). Only when the
  // full-pool pick itself came from that pass may a narrowed re-pick open it there. The
  // caller's initialResult is the full-pool pick; without one, the walk's own first pick is
  // the reference only when it saw the whole pool (no undeliverable rows), else it holds.
  let fullPoolFallbackLanguage = initialResult ? !!(initialResult.ok && initialResult.item?.fallbackLanguage) : null
  while (attempts.length < MAX_DELIVERY_ATTEMPTS) {
    if (!result) {
      const remaining = pool.filter(item => {
        const hash = deliverableHash(item)
        return hash && !attempted.has(hash)
      })
      if (!remaining.length) { reason = attempts.length ? 'candidate_pool_exhausted' : 'no_valid_candidates'; break }
      let pickLedger = ledger
      if (Object.keys(attemptedFamilies).length) {
        pickLedger = { ...ledger, deliveryAttemptedFamilies: { ...attemptedFamilies } }
      }
      // An in-band attempt failed without proving the release unusable (transient
      // metadata failure, unproven manifest, unmeasured swarm). Unmeasured is not dead,
      // so the band still has a survivor and the picker's oversized tier must not run:
      // keep looking for a better-evidenced in-band copy, never an oversized one.
      // The re-pick pool excludes rows the walk cannot deliver. If one of them is an in-band
      // release the picker accepts, the band has a survivor all the same. Probed once, at the
      // first re-pick that could otherwise open the oversized tier; a probe that throws holds.
      if (!holdSizeBand && !undeliverableProbed && undeliverable.length && settings?.autoGrabSize && ledger.oversizeFallback !== false) {
        undeliverableProbed = true
        try {
          holdSizeBand = await bandSurvivesOutsideWalk(undeliverable, target, settings, pickLedger, picker)
        } catch {
          holdSizeBand = true
        }
      }
      if (holdSizeBand) pickLedger = { ...pickLedger, oversizeFallback: false }
      const narrowed = attempts.length > 0 || undeliverable.length > 0
      if (narrowed && fullPoolFallbackLanguage !== true && !holdSizeBand && settings?.autoGrabSize && ledger.oversizeFallback !== false) {
        pickLedger = { ...pickLedger, fallbackLanguageOversize: false }
      }
      try {
        result = await picker(remaining, target, settings, pickLedger)
      } catch (error) {
        if (!unknownFallback) throw error
        reason = 'picker_unavailable'
        break
      }
      if (fullPoolFallbackLanguage == null) fullPoolFallbackLanguage = !narrowed && !!(result?.ok && result.item?.fallbackLanguage)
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
    const availability = await seederAvailability(result.item, inspection?.seederScrape || result.item?.seederScrape,
      inspection?.preparedPayload)
    // seederAvailability validates and decodes the exact receipt. Repeating that
    // digest here doubled the work for every inspected candidate.
    if (inspection?.seederScrape && availability.status === 'invalid_evidence') {
      inspection = { ...inspection, verification: { verdict: 'unavailable' }, fetchReason: 'invalid_seeder_scrape' }
    }
    const deadSwarm = availability.status === 'measured_zero'
    const thinSwarm = thinOversizeSwarm(result.pick?.sizeFallback, availability)
    const fileDecision = classifyDeliveryInspection(inspection)
    const availabilityUnknown = ['unmeasured', 'measurement_missing', 'scrape_failed'].includes(availability.status)
    const pendingAvailability = fileDecision === 'accepted' && availabilityUnknown
    const decision = deadSwarm || thinSwarm ? 'rejected'
      : pendingAvailability || availability.status === 'invalid_evidence' ? 'unproven' : fileDecision
    const attemptReason = deadSwarm ? 'dead_swarm' : thinSwarm ? 'thin_oversize_swarm' : pendingAvailability ? 'availability_unproven'
      : availability.status === 'invalid_evidence' ? 'availability_invalid'
        : decision === 'accepted' ? 'verified_delivery'
          : decision === 'rejected' ? (inspection?.verification?.torrentSafety?.verdict === 'rejected' ? 'unsafe_torrent' : 'contradicted_delivery')
            : inspection?.verification?.verdict === 'unavailable' ? 'delivery_unavailable' : 'delivery_unproven'
    attempts.push({ result, inspection, decision, reason: attemptReason, availability })
    if (attemptHoldsSizeBand(result.pick?.sizeFallback, attemptReason)) holdSizeBand = true
    if (pendingAvailability && !unknownFallback) {
      unknownFallback = { result, inspection, finalAttemptIndex: attempts.length - 1 }
    }
    if (decision === 'accepted') return { version: VERIFIED_SELECTION_VERSION, ok: true, reason: 'verified_delivery', result, inspection, attempts, initialResult: firstResult, terminalResult: null, finalAttemptIndex: attempts.length - 1, continuationReason: null }
    // Only an inspected manifest teaches us about naming similarity. Missing
    // metadata and a measured dead swarm do not implicate a different torrent's
    // file identity, so those failures retain the ordinary ranking order.
    if (!deadSwarm && !thinSwarm && inspection?.manifest && ['ambiguous', 'contradicted'].includes(inspection?.verification?.verdict)) {
      const itemFamily = deliveryAttemptFamily({ ...result.item, parsed: result.parsed })
      if (itemFamily) attemptedFamilies[itemFamily] = (attemptedFamilies[itemFamily] || 0) + 1
    }
    result = null
    inspection = null
  }
  if (attempts.length === MAX_DELIVERY_ATTEMPTS) reason = 'delivery_attempt_limit'
  if (unknownFallback) return { version: VERIFIED_SELECTION_VERSION, ok: true,
    reason: 'verified_delivery_availability_unknown', ...unknownFallback, attempts,
    initialResult: firstResult ?? null, terminalResult, continuationReason: reason }
  return { version: VERIFIED_SELECTION_VERSION, ok: false, reason, result: null, inspection: null, attempts, initialResult: firstResult ?? null, terminalResult, finalAttemptIndex: null, continuationReason: null }
}
