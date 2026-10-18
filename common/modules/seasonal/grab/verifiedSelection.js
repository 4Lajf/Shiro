import { pickAcceptableRelease } from './pick.js'
import { seederAvailability, privateTrackerOnly } from './seederScrape.js'
import { deliveryAttemptFamily } from './variety.js'
import { NYAA_DELETED_REASON, NYAA_EXISTENCE_UNCONFIRMED_REASON, nyaaExistenceAttemptOutcome, nyaaExistenceIdentity } from './nyaaExistence.js'
import { allowsUntrustedDownloads } from './filters.js'
import { animetoshoListed, listingTrusted } from './listedTrust.js'

// v7: the picker it drives may now take a release above the size ceiling when nothing in
// band survives — the smallest live one, or one within 1.25x of it for a named health reason
// (see oversizeHealthOverride in pick.js) — so attempts can carry sizeFallback. Each re-pick
// re-runs that override over the rows still alive, so a release the walk measured dead is
// never re-picked and never the release it measures from. Once an in-band attempt ends
// in anything but a proven-unusable outcome (see IN_BAND_UNUSABLE_REASONS), re-picks run
// with the strict ceiling. So do they when the pool holds an in-band row this walk can never
// deliver (an NZB, or a torrent without a v1 infoHash) that the picker still accepts
// (see bandSurvivesOutsideWalk). And a narrowed re-pick that lands on the RAW /
// non-English pass keeps the oversized tier shut unless the full-pool pick itself came from
// that pass (see fullPoolFallbackLanguage). Every result carries sizeBandHold, which says
// whether (and why) the band was held, so an over_size_band ending gets accurate copy.
// The oversized tier admits only rows the listing verifier calls `verified` for the target
// (oversizeListingVerified in pick.js), proven from the catalog's literal titles
// (rawSearchTitles, or a production target's oversizeIdentity), with the alias-ownership
// ledger the target carries (aliasOwners: listAliasOwnershipIndex over the user's whole list
// and its relation nodes, the definition the benchmark applies to its frozen library; the
// ledgers are equal only when the list holds the library); every re-pick runs that same gate. No delivery was
// recorded under v7 before the gate landed, so the version is unchanged.
// v8: deletion safety. When the caller supplies `confirmExists`, every candidate whose identity
// is a nyaa / sukebei torrent is checked against nyaa itself before it is inspected (see
// nyaaExistence.js). A deleted torrent (404/410) is refused as `deleted_on_nyaa`, which proves
// it unusable, and the walk moves on; an unconfirmed one (network error, timeout, any other
// status) ends the walk with `existence_unconfirmed` and nothing delivered, so the next poll
// retries it and no oversized release is ever taken in its place. Every attempt then carries
// its `existence` receipt (null when the candidate has no nyaa identity). An unconfirmed
// candidate after an earlier files-verified, availability-unknown one ends the walk on that
// earlier one (`continuationReason: 'existence_unconfirmed'`), as running out of candidates would.
// A deleted listing leaves the pool in every form (its NZBs too), so it never holds the band.
// Where AutoGrab requires trust, a torrent its tracker does not mark trusted got past the gate
// on its Anime Tosho listing alone (listedTrust.js): it is delivered only with nyaa's `exists`
// receipt and a file list torrentSafety passes, else the attempt ends `not_trusted`. Every
// walk recorded under v8 ran with untrusted downloads allowed, so the version is unchanged.
// v10: liveness and walk budget.
// - A torrent whose `private` flag is set and that announces no public tracker (an Anime Tosho
//   mirror of a BakaBT upload, its announce URL a personal passkey) is refused as
//   `private_tracker_only`, which proves it unusable: nobody outside that tracker can download
//   it. Checked on the inspected raw torrent, before its availability.
// - The inspector's tracker evidence may be a `seeder-scrape-v4` receipt (every public tracker
//   the torrent or the client announces to). Its zero is a dead swarm (`measured_zero`) when two
//   or more of the torrent's OWN trackers answered 0 and no tracker counted a seeder (client-only
//   trackers answer 0 for hashes they never saw, so their zeros are not evidence), so an Anime Tosho-only torrent nobody
//   seeds is refused (`dead_swarm`) instead of delivered with availability unknown.
// - A refusal decided before anything about the torrent is fetched (`deleted_on_nyaa`,
//   `not_trusted`) no longer spends one of the MAX_DELIVERY_ATTEMPTS inspections; those
//   refusals have their own budget, MAX_PREFLIGHT_REFUSALS.
export const VERIFIED_SELECTION_VERSION = 'verified-selection-v10'
/** Inspected attempts (metadata fetched, files checked) one walk may spend. */
export const MAX_DELIVERY_ATTEMPTS = 7
/**
 * Refusals made before any fetch (nyaa deleted the listing, untrusted listing) one walk may spend.
 * Each is one nyaa view request; the live arm's worst walks refused 4-6 deleted listings.
 */
export const MAX_PREFLIGHT_REFUSALS = 8

/**
 * In-band attempt outcomes that prove the release cannot work: a freshly measured dead
 * swarm, or a manifest that contradicts the target or fails torrent safety. Only these let
 * the picker's oversized tier stand in for the band. Every other outcome (metadata
 * unavailable or timed out, inspection threw, manifest unproven or ambiguous, availability
 * unmeasured or invalid) is not evidence the release is unusable, so the band still has a
 * survivor: re-picks keep the strict ceiling and end at over_size_band, which the poll
 * loop retries, instead of committing the episode to a far larger download.
 */
export const IN_BAND_UNUSABLE_REASONS = Object.freeze(['dead_swarm', 'contradicted_delivery', 'unsafe_torrent', NYAA_DELETED_REASON, 'private_tracker_only'])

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
export async function selectVerifiedRelease ({ items, target, settings, initialResult, fullPoolResult, ledger = {}, inspectCandidate, confirmExists = null, picker = pickAcceptableRelease }) {
  if (typeof inspectCandidate !== 'function') throw new TypeError('inspectCandidate is required')
  if (confirmExists != null && typeof confirmExists !== 'function') throw new TypeError('confirmExists must be a function')
  // `items` is the whole discovery pool the initial pick ranked, NZB rows included: rows the
  // walk cannot deliver still decide whether the size band has a survivor.
  // A release nyaa deleted leaves the pool whole (see the deleted branch below), so both are
  // recomputed there.
  let pool = Array.isArray(items) ? items : []
  let undeliverable = pool.filter(item => !deliverableHash(item))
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
  // Why the band is held, for the failure copy: 'attempt' when an in-band release was tried
  // and not proven unusable, 'undeliverable' when only an in-band row this walk can never
  // attempt (an NZB, or a hashless torrent) keeps it alive. A walk that ends at
  // over_size_band with this still null was not held: its in-band releases were proven
  // unusable (or it never had one) and the picker refused the larger rows on its own terms.
  /** @type {'attempt' | 'undeliverable' | null} */
  let sizeBandHold = null
  // Which language pass the full pool's pick came from. Every re-pick here is drawn from a
  // narrower pool (deliverable rows minus attempted hashes), so once the English rows are
  // gone it falls through to the RAW / non-English pass, which the full pool never reaches
  // while it holds an accepted English row. Opening the oversized tier there would download
  // a release the full-pool picker refuses outright (it reports no_seeders). Only when the
  // full-pool pick itself came from that pass may a narrowed re-pick open it there. The
  // caller's initialResult is the full-pool pick, unless the caller says otherwise with
  // `fullPoolResult` (the NZB screen hands over a re-pick from an already narrowed pool);
  // without either, the walk's own first pick is the reference only when it saw the whole
  // pool (no undeliverable rows), else it holds.
  const reference = fullPoolResult !== undefined ? fullPoolResult : initialResult
  let fullPoolFallbackLanguage = reference ? !!(reference.ok && reference.item?.fallbackLanguage) : null
  const trustRequired = !!target && !!settings && !allowsUntrustedDownloads(target, settings)
  let inspected = 0
  let refusedBeforeFetch = 0
  while (inspected < MAX_DELIVERY_ATTEMPTS && refusedBeforeFetch < MAX_PREFLIGHT_REFUSALS) {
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
        if (holdSizeBand) sizeBandHold = 'undeliverable'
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
    // Deletion safety runs before anything touches the torrent: a release nyaa deleted is
    // never inspected, and one nyaa cannot vouch for right now is not delivered this poll.
    /** @type {any} */
    let existence = null
    if (confirmExists) {
      try {
        existence = await confirmExists(result.item)
      } catch (error) {
        existence = { verdict: 'unknown', error: String(error?.message || error) }
      }
      const gate = nyaaExistenceAttemptOutcome(existence)
      if (gate) {
        attempts.push({ result, inspection: null, decision: gate.decision, reason: gate.reason, availability: null, existence })
        if (gate.reason === NYAA_EXISTENCE_UNCONFIRMED_REASON) {
          // Transient, not a verdict on the release: stop here. No re-pick runs, so the
          // oversized tier cannot open in its place; the band counts as held. Only the
          // UNCONFIRMED torrent is refused: an earlier candidate that nyaa confirmed and whose
          // files verified (swarm unmeasured) is delivered exactly as the end of the walk would.
          sizeBandHold = sizeBandHold || 'attempt'
          if (unknownFallback) {
            return { version: VERIFIED_SELECTION_VERSION, ok: true, reason: 'verified_delivery_availability_unknown', ...unknownFallback, attempts,
              initialResult: firstResult ?? null, terminalResult: null, continuationReason: NYAA_EXISTENCE_UNCONFIRMED_REASON, sizeBandHold }
          }
          return { version: VERIFIED_SELECTION_VERSION, ok: false, reason: NYAA_EXISTENCE_UNCONFIRMED_REASON, result: null, inspection: null, attempts, initialResult: firstResult ?? null, terminalResult: null, finalAttemptIndex: null, continuationReason: null, sizeBandHold }
        }
        // Deleted: the listing is gone in every form. Drop each pool row naming it, or sharing
        // the refused hash, NZBs included (as screenNzbDelivery does). Otherwise the listing's
        // NZB twin stays in `undeliverable` and holds the size band for a release that can
        // never be delivered, so the walk ended held every poll. A hold that came only from the
        // undeliverable probe is re-derived from the pruned rows at the next re-pick; a hold an
        // attempt set stands.
        refusedBeforeFetch++
        const deletedView = nyaaExistenceIdentity(result.item)?.viewUrl
        const refused = result.item
        pool = pool.filter(item => item !== refused && candidateHash(item) !== hash &&
          (!deletedView || nyaaExistenceIdentity(item)?.viewUrl !== deletedView))
        const pruned = pool.filter(item => !deliverableHash(item))
        if (pruned.length !== undeliverable.length) {
          undeliverable = pruned
          undeliverableProbed = false
          if (sizeBandHold === 'undeliverable') {
            holdSizeBand = false
            sizeBandHold = null
          }
        }
        result = null
        inspection = null
        continue
      }
    }
    // Admitted on its Anime Tosho listing alone: without nyaa's word that the listing exists
    // (no checker, or no receipt) it is not trusted, and nothing about it is fetched.
    const listedOnly = trustRequired && !result.item.trusted && animetoshoListed(result.item)
    if (listedOnly && existence?.verdict !== 'exists') {
      attempts.push({ result, inspection: null, decision: 'rejected', reason: 'not_trusted', availability: null, existence })
      refusedBeforeFetch++
      result = null
      continue
    }
    inspected++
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
    // The raw torrent the inspector fetched: a private one with no public tracker cannot be
    // downloaded by anyone outside its own tracker, whatever its files or swarm.
    const privateOnly = inspection?.preparedPayload instanceof Uint8Array && privateTrackerOnly(inspection.preparedPayload)
    const deadSwarm = !privateOnly && availability.status === 'measured_zero'
    const fileVerdict = classifyDeliveryInspection(inspection)
    const untrustedFiles = listedOnly && fileVerdict === 'accepted' &&
      !listingTrusted(result.item, existence, inspection.manifest.files.map((/** @type {any} */ file) => file?.path || file?.name || ''))
    const fileDecision = untrustedFiles ? 'unproven' : fileVerdict
    const availabilityUnknown = ['unmeasured', 'measurement_missing', 'scrape_failed'].includes(availability.status)
    const pendingAvailability = !privateOnly && fileDecision === 'accepted' && availabilityUnknown
    const decision = privateOnly || deadSwarm ? 'rejected'
      : pendingAvailability || availability.status === 'invalid_evidence' ? 'unproven' : fileDecision
    const attemptReason = privateOnly ? 'private_tracker_only' : deadSwarm ? 'dead_swarm' : pendingAvailability ? 'availability_unproven'
      : availability.status === 'invalid_evidence' ? 'availability_invalid'
        : untrustedFiles ? 'not_trusted'
          : decision === 'accepted' ? 'verified_delivery'
            : decision === 'rejected' ? (inspection?.verification?.torrentSafety?.verdict === 'rejected' ? 'unsafe_torrent' : 'contradicted_delivery')
              : inspection?.verification?.verdict === 'unavailable' ? 'delivery_unavailable' : 'delivery_unproven'
    attempts.push({ result, inspection, decision, reason: attemptReason, availability, ...(confirmExists ? { existence } : {}) })
    if (attemptHoldsSizeBand(result.pick?.sizeFallback, attemptReason)) {
      holdSizeBand = true
      sizeBandHold = 'attempt'
    }
    if (pendingAvailability && !unknownFallback) {
      unknownFallback = { result, inspection, finalAttemptIndex: attempts.length - 1 }
    }
    if (decision === 'accepted') return { version: VERIFIED_SELECTION_VERSION, ok: true, reason: 'verified_delivery', result, inspection, attempts, initialResult: firstResult, terminalResult: null, finalAttemptIndex: attempts.length - 1, continuationReason: null, sizeBandHold }
    // Only an inspected manifest teaches us about naming similarity. Missing
    // metadata and a measured dead swarm do not implicate a different torrent's
    // file identity, so those failures retain the ordinary ranking order.
    if (!deadSwarm && !privateOnly && inspection?.manifest && ['ambiguous', 'contradicted'].includes(inspection?.verification?.verdict)) {
      const itemFamily = deliveryAttemptFamily({ ...result.item, parsed: result.parsed })
      if (itemFamily) attemptedFamilies[itemFamily] = (attemptedFamilies[itemFamily] || 0) + 1
    }
    result = null
    inspection = null
  }
  if (inspected === MAX_DELIVERY_ATTEMPTS || refusedBeforeFetch === MAX_PREFLIGHT_REFUSALS) reason = 'delivery_attempt_limit'
  if (unknownFallback) return { version: VERIFIED_SELECTION_VERSION, ok: true,
    reason: 'verified_delivery_availability_unknown', ...unknownFallback, attempts,
    initialResult: firstResult ?? null, terminalResult, continuationReason: reason, sizeBandHold }
  return { version: VERIFIED_SELECTION_VERSION, ok: false, reason, result: null, inspection: null, attempts, initialResult: firstResult ?? null, terminalResult, finalAttemptIndex: null, continuationReason: null, sizeBandHold }
}

/**
 * Deletion safety for an NZB pick (the walk above never attempts NZBs: the Usenet downloader
 * owns their delivery). An Anime Tosho / TsukiHime NZB posts the files of a nyaa torrent, so
 * one whose source listing nyaa deleted is the same, possibly harmful, payload. Before the NZB
 * is handed to SABnzbd / NZBGet its source listing gets the same per-sweep `confirmExists`:
 *
 *   exists / no nyaa source → `ok`, deliver this NZB
 *   deleted (404 / 410)     → refuse it and every pool row naming that listing (its torrent,
 *                             its other NZBs), re-pick from the rest; a torrent re-pick comes
 *                             back `ok` for the caller's verified walk, an NZB is screened again
 *   unconfirmed             → `existence_unconfirmed`: nothing delivered, no re-pick, so the
 *                             oversized tier never opens in its place; the next poll retries
 *
 * A pick that is not an NZB passes through untouched (the verified walk gates it).
 *
 * Every re-pick here ranks a narrowed pool, so it follows the walk's language rule: unless the
 * full-pool pick (`initialResult`) itself came from the RAW / non-English pass, the oversized
 * tier stays shut in that pass (`fallbackLanguageOversize: false`). A deleted English release
 * leaving the pool must not turn an oversized RAW row into a pick. The caller hands the walk
 * `initialResult` as `fullPoolResult`, so a screen re-pick is never mistaken for the full pool.
 *
 * @param {{ items: any[], target: any, settings: any, initialResult: any, ledger?: any,
 *   confirmExists: (item: any) => Promise<any>, picker?: Function }} opts
 * @returns {Promise<{ ok: boolean, reason: string | null, result: any, items: any[], attempts: any[], terminalResult: any }>}
 */
export async function screenNzbDelivery ({ items, target, settings, initialResult, ledger = {}, confirmExists, picker = pickAcceptableRelease }) {
  if (typeof confirmExists !== 'function') throw new TypeError('confirmExists is required')
  let pool = Array.isArray(items) ? items : []
  let result = initialResult
  const attempts = []
  const fullPoolFallbackLanguage = !!(initialResult?.ok && initialResult.item?.fallbackLanguage)
  const repickLedger = !fullPoolFallbackLanguage && settings?.autoGrabSize && ledger.oversizeFallback !== false
    ? { ...ledger, fallbackLanguageOversize: false }
    : ledger
  while (result?.ok && result.item?.kind === 'nzb') {
    if (attempts.length >= MAX_DELIVERY_ATTEMPTS) {
      return { ok: false, reason: 'delivery_attempt_limit', result: null, items: pool, attempts, terminalResult: null }
    }
    /** @type {any} */
    let existence = null
    try {
      existence = await confirmExists(result.item)
    } catch (error) {
      existence = { verdict: 'unknown', error: String(error?.message || error) }
    }
    const gate = nyaaExistenceAttemptOutcome(existence)
    attempts.push({ result, decision: gate?.decision || 'accepted', reason: gate?.reason || 'nzb_delivery', existence })
    if (!gate) return { ok: true, reason: null, result, items: pool, attempts, terminalResult: null }
    if (gate.reason === NYAA_EXISTENCE_UNCONFIRMED_REASON) {
      return { ok: false, reason: NYAA_EXISTENCE_UNCONFIRMED_REASON, result: null, items: pool, attempts, terminalResult: null }
    }
    const deleted = nyaaExistenceIdentity(result.item)?.viewUrl
    const before = pool.length
    pool = pool.filter(item => item !== result.item && (!deleted || nyaaExistenceIdentity(item)?.viewUrl !== deleted))
    if (pool.length === before) return { ok: false, reason: 'repeated_candidate', result: null, items: pool, attempts, terminalResult: null }
    if (!pool.length) return { ok: false, reason: 'candidate_pool_exhausted', result: null, items: pool, attempts, terminalResult: null }
    result = await picker(pool, target, settings, repickLedger)
  }
  if (!result?.ok || !result.item) {
    return { ok: false, reason: attempts.length ? 'candidate_pool_exhausted' : (result?.reason || 'no_acceptable_release'),
      result: null, items: pool, attempts, terminalResult: result ?? null }
  }
  return { ok: true, reason: null, result, items: pool, attempts, terminalResult: null }
}
