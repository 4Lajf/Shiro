/**
 * The binary benchmark verdict: every entry is exactly one of
 *
 *   CHECKING     the runner is working on it now
 *   RETRYING     a retryable source/metadata hole; the checkpoint is still pending
 *   PASS         AutoGrab picked a release whose files independently prove this episode,
 *                with live seeders measured
 *   NOT PASS     reachable, but no proven pick (always carries one reason code)
 *   UNREACHABLE  outside the denominator, for a named reason only
 *
 * The headline is PASS / reachable, where reachable is every classified entry that is not
 * UNREACHABLE: PASS + NOT PASS + RETRYING. A RETRYING row is reachable and not (yet) a
 * PASS, so a pending retry can only lower the live percentage, never inflate it; once its
 * retries are spent it becomes NOT PASS and the denominator does not move. CHECKING is not
 * classified yet (it may still turn out unaired or music) and is reported beside the
 * headline only. UNREACHABLE is deliberately
 * narrow: unmapped, unaired (NOT_YET_RELEASED), cancelled, MUSIC, private tracker only, and
 * no seeders — the last only when a fresh, receipt-backed measurement shows every
 * matcher-accepted candidate dead. An unmeasured or historical seeder answer is NOT PASS
 * (insufficient evidence), never unreachable: excluding a row must cost evidence, not save it.
 *
 * A walk whose only acceptable releases are private-tracker torrents (`private_tracker_only`,
 * decided by the production `privateTrackerOnlyOutcome`) is UNREACHABLE (owner decision,
 * 2026-10-19): the media exists, but not where AutoGrab may download it. Nothing was picked,
 * so the refused releases' conflicts do not turn it into wrong series.
 *
 * NOT PASS reasons fall into five groups. When reasons conflict, wrong series wins, so a
 * wrong pick is never hidden behind a later size or availability stop.
 *
 * From profile v17 a row whose torrent walk delivered nothing may PASS over Usenet (owner decision,
 * 2026-10-28: "Usenet deliveries count if there are no other options"): the app's NZB fallback
 * delivered an NZB whose files Anime Tosho's file list proves (scripts/strict-usenet-fallback.mjs).
 * It is a PASS with reason `usenet_delivery`, counted inside PASS and named apart (`passViaUsenet`,
 * "PASS via Usenet"), so torrent and Usenet passes stay distinguishable.
 *
 * "Possibly inaccurate" (owner decision, 2026-10-29) is counted beside the groups, never as PASS:
 * a NOT PASS row that delivered nothing, where at least one release reached the walk and was
 * refused only for lack of proof (`possiblyInaccurateCandidates`). It moves no row between groups.
 *
 * Shared by the live runner, the dashboards, the independent report and the ledger
 * headline. Labels for app-level codes come from the shipped `reasons.js`.
 */
import { reasonLabel as appReasonLabel } from '../common/modules/seasonal/grab/reasons.js'
import { walkUnprovenReason, attemptOversized, uncertaintyCodes, POSSIBLY_INACCURATE_BADGE } from '../common/modules/seasonal/grab/possiblyInaccurate.js'

export const VERDICT_VERSION = 'binary-pass-reachable-v1'

/** The PASS reason of a certified Usenet delivery (profile v17's NZB fallback). */
export const USENET_PASS_REASON = 'usenet_delivery'

export const STATE = Object.freeze({
  CHECKING: 'CHECKING',
  RETRYING: 'RETRYING',
  PASS: 'PASS',
  NOT_PASS: 'NOT_PASS',
  UNREACHABLE: 'UNREACHABLE'
})

/** Console spelling. `NOT_PASS` is the machine key; people read "NOT PASS". */
export const STATE_LABEL = Object.freeze({
  CHECKING: 'CHECKING',
  RETRYING: 'RETRYING',
  PASS: 'PASS',
  NOT_PASS: 'NOT PASS',
  UNREACHABLE: 'UNREACHABLE'
})

/**
 * Display order of the unreachable block. The two legacy keys exist only so an old probe
 * corpus is accounted for instead of silently disappearing; a strict run never emits them.
 */
export const UNREACHABLE_REASONS = Object.freeze([
  'unmapped', 'unaired', 'cancelled', 'music', 'no_seeders', 'private_tracker_only', 'legacy_official', 'legacy_skipped'
])

// Size is never a refusal (owner, 2026-10-31): there is no size group. `over_size_band` (recorded before the size work, or by an
// older profile) means no release AutoGrab could still take was proven, as the app words it (reasons.js), so it is insufficient
// evidence.
export const NOT_PASS_GROUPS = Object.freeze([
  'wrong_series', 'source_timeout', 'no_acceptable_release', 'insufficient_evidence'
])

export const GROUP_LABEL = Object.freeze({
  wrong_series: 'wrong series',
  source_timeout: 'source timeout',
  no_acceptable_release: 'no acceptable release',
  insufficient_evidence: 'insufficient evidence'
})

/** Groups stored by an earlier verdict build, read as the group they are now filed under. */
const LEGACY_GROUPS = Object.freeze({ blocked_by_size: 'insufficient_evidence' })

/** The current group of a stored one: itself, its legacy replacement, or null when it names no group. */
function currentGroup (group) {
  if (NOT_PASS_GROUPS.includes(group)) return group
  return Object.hasOwn(LEGACY_GROUPS, group) ? LEGACY_GROUPS[group] : null
}

/** A receipt this old no longer describes the swarm the probe saw. */
export const FRESH_SEEDER_RECEIPT_MAX_AGE_MS = 24 * 60 * 60 * 1000

const SEEDER_RECEIPT_VERSIONS = new Set(['seeder-scrape-v1', 'seeder-scrape-v2', 'seeder-scrape-v3', 'seeder-scrape-v4', 'seeder-scrape-v5'])

/**
 * From profile v24 the picker asks listing zeros its own tracker kept at zero again on the client's public
 * trackers (seeder-scrape-v5), and nyaa's tracker alone no longer proves a dead swarm: every dead hash also
 * needs a multi-tracker zero (`multiTrackerZeroCoverage`). Named per profile: other branches number theirs
 * in between.
 */
const PUBLIC_ZERO_PROOF_POLICIES = new Set(['all_content_verified_selection_v24', 'all_content_verified_selection_v28', 'all_content_verified_selection_v30', 'all_content_verified_selection_v34', 'all_content_verified_selection_v43', 'all_content_verified_selection_v44', 'all_content_verified_selection_v46', 'all_content_verified_selection_v35', 'all_content_verified_selection_v47', 'all_content_verified_selection_v41', 'all_content_verified_selection_v52', 'all_content_verified_selection_v37', 'all_content_verified_selection_v59', 'all_content_verified_selection_v40', 'all_content_verified_selection_v49', 'all_content_verified_selection_v60', 'all_content_verified_selection_v36', 'all_content_verified_selection_v50', 'all_content_verified_selection_v62', 'all_content_verified_selection_v42', 'all_content_verified_selection_v54', 'all_content_verified_selection_v48', 'all_content_verified_selection_v61', 'all_content_verified_selection_v63', 'all_content_verified_selection_v38', 'all_content_verified_selection_v53', 'all_content_verified_selection_v64', 'all_content_verified_selection_v65', 'all_content_verified_selection_v66', 'all_content_verified_selection_v67', 'all_content_verified_selection_v69', 'all_content_verified_selection_v68', 'all_content_verified_selection_v73', 'all_content_verified_selection_v74', 'all_content_verified_selection_v75', 'all_content_verified_selection_v76', 'all_content_verified_selection_v77', 'all_content_verified_selection_v80', 'all_content_verified_selection_v78', 'all_content_verified_selection_v79', 'all_content_verified_selection_v81', 'all_content_verified_selection_v85', 'all_content_verified_selection_v86', 'all_content_verified_selection_v83', 'all_content_verified_selection_v92', 'all_content_verified_selection_v84', 'all_content_verified_selection_v91', 'all_content_verified_selection_v90', 'all_content_verified_selection_v82', 'all_content_verified_selection_v89', 'all_content_verified_selection_v87', 'all_content_verified_selection_v93', 'all_content_verified_selection_v94', 'all_content_verified_selection_v95', 'all_content_verified_selection_v96', 'all_content_verified_selection_v97', 'all_content_verified_selection_v98'])
/** A v5 dead claim needs at least this many trackers counting the hash (seederScrape.js PUBLIC_SCRAPE_MIN_ANSWERS). */
const PUBLIC_ZERO_MIN_ANSWERS = 2

const WRONG_SERIES_EXACT = new Set([
  'wrong_sibling', 'wrong_named_arc', 'movie_for_tv_target', 'release_year_mismatch',
  'wrong_title_qualifier',
  // Gate-level contradictions without a narrower conflict code.
  'title_contradicted', 'files_contradicted'
])
const WRONG_SERIES_PREFIX = ['wrong_episode', 'wrong_season', 'candidate_wrong_', 'manifest_wrong_']
/**
 * Refusals that keep a show in the denominator without naming it wrong series. AnimeTosho filing a torrent under another AniDB work
 * (`catalog_reference_wrong_work`) only ever refuses a file its own name leaves unproven, and that filing is often of a franchise pack
 * holding the target, an extra filed under its series, or a sequel under its first season (hand review of full-9a17c728: 55 of 88
 * judged refusals were another work). It still refuses the file, and the walk's own stop names the group.
 */
const DENOMINATOR_HOLDS = new Set(['catalog_reference_wrong_work'])

const SOURCE_TIMEOUT = new Set([
  'source_timeout', 'unproven_source_failure', 'source_failure_retryable', 'unprovenSourceFailureIds',
  // Nyaa itself could not be reached to confirm the chosen torrent was not deleted: a retryable
  // source hole, with its own (app) label rather than the search-timeout one.
  'nyaa_existence_unconfirmed', 'nyaaExistenceUnconfirmedIds'
])
const NO_ACCEPTABLE_RELEASE = new Set([
  'no_result', 'no_match', 'candidate_pool_exhausted', 'not_trusted', 'raw_disc', 'junk_extra',
  'invalid_candidate_hash', 'torrent_safety_dangerous_files'
])

/**
 * Benchmark-only codes. App-level codes (no_seeders, over_size_band, wrong_season, ...) are
 * deliberately absent so their wording stays the one users already see in the app.
 */
const LOCAL_LABELS = Object.freeze({
  unmapped: 'No AniList mapping for this MAL entry',
  unaired: 'Not yet released',
  cancelled: 'Cancelled before release',
  music: 'Music entry (unsupported format)',
  legacy_official: 'Legacy official-upload outcome',
  legacy_skipped: 'Legacy skipped outcome',
  no_seeders_unconfirmed: 'Dead torrents, not freshly measured',
  // A pick above the ceiling whose files did not prove the episode (`noSeedersVerdict`): worded as the app words it, never as size.
  oversized_unproven: POSSIBLY_INACCURATE_BADGE.oversized_unproven,
  source_timeout: 'Source timed out after retries',
  unproven_source_failure: 'Source timed out after retries',
  source_failure_retryable: 'Source timed out after retries',
  unprovenSourceFailureIds: 'Source timed out after retries',
  nyaaExistenceUnconfirmedIds: 'Waiting to confirm the release on Nyaa',
  metadata_unavailable: 'Torrent metadata unavailable',
  metadata_failure_retryable: 'Torrent metadata unavailable',
  delivery_attempt_limit: 'Delivery attempts exhausted without proof',
  candidate_pool_exhausted: 'Every candidate was refused',
  verified_delivery_availability_unknown: 'Files proven; live seeders not measured',
  seeders_unmeasured: 'Files proven; live seeders not measured',
  saved_gate_pass_pending_independent: 'Saved pass awaiting independent proof',
  diagnostic_delivery_uncertified: 'Diagnostic replay delivered; not independently certified',
  catalog_reference_wrong_work: 'Catalog reference names a different work',
  movie_for_tv_target: 'Movie picked for a TV episode',
  release_year_mismatch: 'Release year names a different work',
  wrong_title_qualifier: 'Title qualifier names a different work',
  wrong_named_arc: 'Release names a different arc',
  title_contradicted: 'Release title contradicts the target',
  files_contradicted: 'Selected files contradict the target',
  selected_file_metadata_unavailable: 'Selected-file metadata unavailable',
  selected_file_identity_unproven: 'Selected-file identity or episode unproven',
  invalid_candidate_hash: 'Candidate has no valid info hash',
  torrent_safety_dangerous_files: 'Torrent contains unsafe files',
  shared_relation_alias: 'Title is shared by several catalog entries',
  no_pick: 'AutoGrab picked nothing',
  integrity_issue: 'Evidence failed independent replay',
  excluded_without_policy: 'Excluded without a named policy',
  current_source_missing: 'No current-source result for this row',
  current_source_uncertified: 'Not certified on current source',
  runtime_mapping_unproven: 'Selected file proven; runtime file mapping unproven',
  usenet_delivery: 'Delivered over Usenet; Anime Tosho file list proves the episode',
  usenet_delivery_unproven: 'Delivered over Usenet without proof',
  usenet_files_unproven: 'Usenet release proven by its listing only, not its files',
  usenet_existence_unproven: 'Usenet release: its nyaa listing was not confirmed',
  usenet_not_trusted: 'Usenet release not trusted',
  usenet_delivery_unbound: 'Usenet delivery not bound to its screen'
})

/** `candidate_wrong_sibling:18851` carries the sibling id; the reason is the stem. */
export function normalizeReasonCode (code) {
  const text = String(code ?? '').trim()
  if (!text) return ''
  const colon = text.indexOf(':')
  return colon > 0 ? text.slice(0, colon) : text
}

export function isWrongSeriesCode (code) {
  const stem = normalizeReasonCode(code)
  if (!stem) return false
  if (WRONG_SERIES_EXACT.has(stem)) return true
  return WRONG_SERIES_PREFIX.some(prefix => stem.startsWith(prefix))
}

/** @returns {'wrong_series'|'source_timeout'|'no_acceptable_release'|'insufficient_evidence'} */
export function notPassGroup (code) {
  const stem = normalizeReasonCode(code)
  if (isWrongSeriesCode(stem)) return 'wrong_series'
  if (SOURCE_TIMEOUT.has(stem)) return 'source_timeout'
  if (NO_ACCEPTABLE_RELEASE.has(stem)) return 'no_acceptable_release'
  return 'insufficient_evidence'
}

export function verdictLabel (code) {
  const stem = normalizeReasonCode(code)
  if (!stem) return appReasonLabel('unknown')
  if (Object.hasOwn(LOCAL_LABELS, stem)) return LOCAL_LABELS[stem]
  const prefixed = /^(candidate|manifest)_(wrong_.+)$/.exec(stem)
  if (prefixed) {
    const inner = Object.hasOwn(LOCAL_LABELS, prefixed[2]) ? LOCAL_LABELS[prefixed[2]] : appReasonLabel(prefixed[2])
    return `${prefixed[1] === 'candidate' ? 'Release title' : 'Torrent files'}: ${inner}`
  }
  return appReasonLabel(stem)
}

function build (state, reason = null, group = null) {
  const code = reason ? normalizeReasonCode(reason) : null
  return {
    state,
    reason: code,
    group: state === STATE.NOT_PASS ? (group || notPassGroup(code)) : null,
    label: code ? verdictLabel(code) : null
  }
}

export const passVerdict = (reason = null) => build(STATE.PASS, reason)
export const unreachableVerdict = (reason) => build(STATE.UNREACHABLE, reason)
export const retryingVerdict = (reason) => build(STATE.RETRYING, reason)
export const checkingVerdict = () => build(STATE.CHECKING)

/**
 * One NOT PASS verdict from a terminal reason plus any other reasons on record. A
 * wrong-series code anywhere wins (the terminal one first); otherwise the terminal reason
 * names the group, so per-candidate noise cannot reshuffle an honest stop reason.
 */
export function notPassVerdict (terminal, otherCodes = []) {
  const codes = [terminal, ...(Array.isArray(otherCodes) ? otherCodes : [])]
    .map(normalizeReasonCode).filter(Boolean)
  const wrong = codes.find(isWrongSeriesCode)
  if (wrong) return build(STATE.NOT_PASS, wrong, 'wrong_series')
  const primary = codes[0] || 'no_pick'
  return build(STATE.NOT_PASS, primary, notPassGroup(primary))
}

/**
 * Probe rows are untrusted data: a malformed field must make the verdict conservative, never
 * throw. Every list read from a probe goes through this.
 */
const asList = value => Array.isArray(value) ? value : []

function receiptCoverage (receipts, probedAtMs, maxAgeMs) {
  const covered = new Set()
  for (const receipt of receipts) {
    if (!receipt || !SEEDER_RECEIPT_VERSIONS.has(receipt.version)) continue
    const finished = Date.parse(receipt.finishedAt)
    if (!Number.isFinite(finished) || !Number.isFinite(probedAtMs)) continue
    // Fresh means measured by this probe run: not after it, and not long before it.
    if (finished > probedAtMs + 60_000 || probedAtMs - finished > maxAgeMs) continue
    const requests = Array.isArray(receipt.requests) ? receipt.requests : null
    if (requests) {
      for (const request of requests) {
        if (request?.status !== 'fetched') continue
        for (const hash of asList(request.hashes)) covered.add(String(hash).toLowerCase())
      }
    } else if (receipt.version === 'seeder-scrape-v3' && receipt.status === 'fetched') {
      for (const hash of asList(receipt.hashes)) covered.add(String(hash).toLowerCase())
    } else if (receipt.version === 'seeder-scrape-v4') {
      // A v4 zero needs two of the torrent's OWN trackers answering: a client-default tracker
      // answers 0 for any hash it never saw. `torrentTrackers` is the torrent's own allowlisted
      // announce list (the report checks it against the raw torrent and re-derives the counts);
      // a receipt without it cannot show which answers were the torrent's, so it covers nothing.
      const own = new Set(asList(receipt.torrentTrackers))
      const ownAnswers = asList(receipt.trackers).filter(tracker => tracker?.status === 'fetched' && own.has(tracker?.announce))
      if (ownAnswers.length >= 2) for (const hash of asList(receipt.hashes)) covered.add(String(hash).toLowerCase())
    }
  }
  return covered
}

/** Whether a fetched v4/v5 tracker row answered for this hash: a UDP scrape always does; an HTTP body must name it. */
function trackerRowAnswered (row, hash) {
  if (row?.status !== 'fetched') return false
  if (String(row.announce || '').startsWith('udp:')) return true
  try {
    return Buffer.from(String(row.bodyBase64 || ''), 'base64').includes(Buffer.from(hash, 'hex'))
  } catch { return false }
}

/**
 * The hashes a fresh multi-tracker receipt measured as a dead swarm: a seeder-scrape-v5 entry with at least
 * PUBLIC_ZERO_MIN_ANSWERS trackers answering for the hash (a picker row it counted a seeder for was revived, so a
 * dead claim never rests on one), or a v4 receipt with two of the torrent's own trackers answering. Structural, like
 * `receiptCoverage`; the report re-derives every count from the raw bytes when it replays the picker and walk.
 */
function multiTrackerZeroCoverage (receipts, probedAtMs, maxAgeMs) {
  const covered = new Set()
  for (const receipt of receipts) {
    if (receipt?.version !== 'seeder-scrape-v5' && receipt?.version !== 'seeder-scrape-v4') continue
    const finished = Date.parse(receipt.finishedAt)
    if (!Number.isFinite(finished) || !Number.isFinite(probedAtMs)) continue
    if (finished > probedAtMs + 60_000 || probedAtMs - finished > maxAgeMs) continue
    if (receipt.version === 'seeder-scrape-v4') {
      for (const hash of receiptCoverage([receipt], probedAtMs, maxAgeMs)) covered.add(hash)
      continue
    }
    for (const entry of asList(receipt.entries)) {
      const hash = String(entry?.hash || '').toLowerCase()
      if (!/^[a-f0-9]{40}$/.test(hash) || !asList(receipt.hashes).includes(hash)) continue
      if (asList(entry.trackers).filter(row => trackerRowAnswered(row, hash)).length >= PUBLIC_ZERO_MIN_ANSWERS) covered.add(hash)
    }
  }
  return covered
}

/**
 * Skip reasons `pickAcceptableRelease` emits AFTER `resolveReleaseToTarget` and
 * `acceptCandidate` admitted the row (pick.js: raw_disc, wrong_group, then the size
 * ceiling, which runs before the seeder scrape). Such a candidate is matcher-accepted but
 * was never measured, so it may be alive: its presence means "every matcher-accepted
 * candidate is dead" is unproven. `wrong_group` in particular is the app's "usable, only
 * held" reason.
 */
const POST_ACCEPTANCE_REFUSALS = new Set(['over_size_band', 'raw_disc', 'wrong_group'])

/**
 * Profiles whose picker and walk use size only to order releases (`sizeOrdersOnly`, v34 onward; owner 2026-10-31: size is never a
 * refusal). There a candidate above the ceiling that was not delivered was skipped for want of proof (pick.js: an oversized row
 * no proof admits is skipped `delivery_unproven`), so its stop reads as the pack's files not proving the episode
 * (`oversized_unproven`, as possiblyInaccurate.js words it), never as a size refusal.
 */
const SIZE_ORDERS_ONLY_POLICIES = new Set(['all_content_verified_selection_v34', 'all_content_verified_selection_v43', 'all_content_verified_selection_v44', 'all_content_verified_selection_v46', 'all_content_verified_selection_v47', 'all_content_verified_selection_v41', 'all_content_verified_selection_v52', 'all_content_verified_selection_v37', 'all_content_verified_selection_v59', 'all_content_verified_selection_v40', 'all_content_verified_selection_v49', 'all_content_verified_selection_v60', 'all_content_verified_selection_v50', 'all_content_verified_selection_v62', 'all_content_verified_selection_v42', 'all_content_verified_selection_v54', 'all_content_verified_selection_v48', 'all_content_verified_selection_v61', 'all_content_verified_selection_v63', 'all_content_verified_selection_v38', 'all_content_verified_selection_v53', 'all_content_verified_selection_v64', 'all_content_verified_selection_v65', 'all_content_verified_selection_v66', 'all_content_verified_selection_v69', 'all_content_verified_selection_v67', 'all_content_verified_selection_v68', 'all_content_verified_selection_v73', 'all_content_verified_selection_v74', 'all_content_verified_selection_v75', 'all_content_verified_selection_v76', 'all_content_verified_selection_v77', 'all_content_verified_selection_v80', 'all_content_verified_selection_v78', 'all_content_verified_selection_v79', 'all_content_verified_selection_v81', 'all_content_verified_selection_v85', 'all_content_verified_selection_v86', 'all_content_verified_selection_v83', 'all_content_verified_selection_v92', 'all_content_verified_selection_v84', 'all_content_verified_selection_v91', 'all_content_verified_selection_v90', 'all_content_verified_selection_v82', 'all_content_verified_selection_v89', 'all_content_verified_selection_v87', 'all_content_verified_selection_v93', 'all_content_verified_selection_v94', 'all_content_verified_selection_v95', 'all_content_verified_selection_v96', 'all_content_verified_selection_v97', 'all_content_verified_selection_v98'])

function selectionSkips (selection) {
  const delivery = selection?.deliverySelection || null
  const attempts = Array.isArray(delivery?.attempts) ? delivery.attempts : []
  return [
    ...asList(selection?.skips),
    ...asList(delivery?.terminalSkips),
    ...asList(delivery?.terminalPick?.skips),
    ...attempts.flatMap(attempt => [...asList(attempt?.skips), ...asList(attempt?.result?.skips)])
  ]
}

/** A matcher-accepted candidate was refused at the size ceiling (skip list or pick count). */
function sizeRefusedAcceptedCandidate (selection) {
  if (selectionSkips(selection).some(skip => normalizeReasonCode(skip?.reason) === 'over_size_band')) return true
  const delivery = selection?.deliverySelection || null
  const attempts = Array.isArray(delivery?.attempts) ? delivery.attempts : []
  const picks = [selection?.pick, delivery?.terminalPick, delivery?.terminalResult?.pick, ...attempts.map(attempt => attempt?.pick)]
  return picks.some(pick => Number(pick?.overCeiling) > 0)
}

/**
 * True when every row of the strict candidate pool left a trace in the picker: its hash is
 * in `dead` (a measured dead swarm) or a skip record names it (by hash, else by title, one
 * record per row). A row with no trace was never evaluated — `pickAcceptableRelease` runs
 * the fallback-language (RAW) pass only when the English pass accepted nothing, BEFORE the
 * seeder filter, so a dead English copy hides a live RAW release that the picker would
 * take on its own; Usenet rows are dropped silently when Usenet is not pickable. Such a
 * row may be alive, so "every candidate is dead" is unproven. No pool, no proof.
 */
function everyPoolRowAccounted (candidatePool, dead, skips) {
  if (!Array.isArray(candidatePool) || !candidatePool.length) return false
  const skipHashes = new Set()
  const skipTitles = new Map()
  for (const skip of skips) {
    const hash = String(skip?.hash || '').trim().toLowerCase()
    if (hash) skipHashes.add(hash)
    // A dead-swarm claim is only ever proven by its hash's receipt; a title never credits it.
    else if (skip?.title && normalizeReasonCode(skip?.reason) !== 'no_seeders') {
      skipTitles.set(String(skip.title), (skipTitles.get(String(skip.title)) || 0) + 1)
    }
  }
  for (const row of candidatePool) {
    if (!row || typeof row !== 'object') return false
    const hashes = [row.infoHashV1, row.infoHash].map(h => String(h || '').trim().toLowerCase()).filter(Boolean)
    if (hashes.some(hash => dead.has(hash) || skipHashes.has(hash))) continue
    const title = String(row.title || '')
    const left = skipTitles.get(title) || 0
    if (!title || left < 1) return false
    skipTitles.set(title, left - 1)
  }
  return true
}

/**
 * A delivery attempt that proves its release unusable: a measured dead swarm, a torrent
 * nyaa answered 404/410 for (`deleted_on_nyaa`, with its recorded `deleted` receipt), or a
 * private torrent announcing no public tracker (`private_tracker_only`, re-read by the report
 * from the saved torrent).
 */
function provenUnusableAttempt (attempt) {
  if (attempt?.decision !== 'rejected') return false
  if (attempt.reason === 'dead_swarm' || attempt.reason === 'private_tracker_only') return true
  return attempt.reason === 'deleted_on_nyaa' && attempt.nyaaExistence?.verdict === 'deleted'
}

/**
 * True only when the picker stopped at `no_seeders` AND every candidate the matcher
 * accepted is a measured dead swarm with a fresh tracker receipt for its exact hash, AND
 * every row of the candidate pool (`candidatePool`, the probe's
 * `strictReplay.cascade.candidatePool`) was evaluated by the picker.
 *
 * - A listing's own zero is not a receipt; a tracker that did not answer is unknown.
 * - A delivery attempt that was not refused as a dead swarm (or as a torrent nyaa deleted,
 *   `provenUnusableAttempt`) proves some accepted candidate was alive (or unproven), so the
 *   entry stays reachable.
 * - A matcher-accepted candidate refused afterwards without being measured (over the size
 *   ceiling, raw disc, held group) is not known dead, so the entry stays reachable. A
 *   worse in-band copy measured dead must never lift an over-size entry out of the
 *   denominator.
 * - A pool row the picker never evaluated (a RAW fallback-language row behind a dead
 *   English copy, a skipped Usenet row) is not known dead either; without the pool the
 *   claim is unproven.
 * - A pool row whose listing counts a live swarm, whatever the matcher made of it, keeps
 *   the entry reachable: the matcher may have missed this media under another name.
 *
 * This is the structural check the live gate already uses for tracker finality; the
 * independent report re-decodes the raw receipt bytes.
 */
export function noSeedersFreshlyMeasuredDead (selection, probedAt, { maxAgeMs = FRESH_SEEDER_RECEIPT_MAX_AGE_MS, candidatePool = null } = {}) {
  if (!selection || selection.ok || normalizeReasonCode(selection.reason) !== 'no_seeders') return false
  const delivery = selection.deliverySelection || null
  const attempts = Array.isArray(delivery?.attempts) ? delivery.attempts : []
  if (attempts.some(attempt => !provenUnusableAttempt(attempt))) return false
  const skips = selectionSkips(selection)
  if (skips.some(skip => POST_ACCEPTANCE_REFUSALS.has(normalizeReasonCode(skip?.reason)))) return false
  if (sizeRefusedAcceptedCandidate(selection)) return false
  // Every dead claim needs a hash a receipt can cover. A hashless listing zero (an RSS row
  // with an empty nyaa:infoHash, an HTML row with no magnet) or a hashless dead-swarm
  // attempt can never be measured, so the pool is unconfirmed, not unreachable.
  const dead = new Set()
  for (const skip of skips) {
    if (normalizeReasonCode(skip?.reason) !== 'no_seeders') continue
    const hash = String(skip?.hash || '').trim().toLowerCase()
    if (!hash) return false
    dead.add(hash)
  }
  // A release nyaa deleted (deletion safety, v9) is proven unusable by its recorded existence
  // receipt, not by a tracker: it accounts for its pool row but needs no seeder receipt.
  const deleted = new Set()
  for (const attempt of attempts) {
    const hash = String(attempt?.selected?.infoHash || attempt?.result?.item?.infoHash || '').trim().toLowerCase()
    if (!hash) return false
    // Deleted and private torrents are proven unusable by their own receipts, not by a tracker.
    if (attempt.reason === 'deleted_on_nyaa' || attempt.reason === 'private_tracker_only') deleted.add(hash)
    else dead.add(hash)
  }
  if (!dead.size) return false
  if (!everyPoolRowAccounted(candidatePool, new Set([...dead, ...deleted]), skips)) return false
  // A pool row whose own listing counts seeders is a live release the matcher refused. It may
  // be another work, or this one under a name the matcher misses (`Gigantic Formula 01-26 -
  // Central Anime`, 11 seeders): either way "nothing of this media is available" is unproven.
  if (candidatePool.some(row => Number(row?.seeders) > 0)) return false
  const receipts = [
    ...asList(selection.pick?.seederScrapes),
    ...asList(delivery?.terminalPick?.seederScrapes),
    ...asList(delivery?.terminalResult?.pick?.seederScrapes),
    ...attempts.flatMap(attempt => [
      ...asList(attempt?.pick?.seederScrapes),
      ...(attempt?.selectedFileVerification?.seederScrape ? [attempt.selectedFileVerification.seederScrape] : [])
    ])
  ]
  const covered = receiptCoverage(receipts, Date.parse(String(probedAt || '')), maxAgeMs)
  if (![...dead].every(hash => covered.has(hash))) return false
  // v24: nyaa's tracker is one swarm view; the client's public trackers must have counted the hash too, and none a seeder.
  if (!PUBLIC_ZERO_PROOF_POLICIES.has(String(selection.policy || ''))) return true
  const multi = multiTrackerZeroCoverage(receipts, Date.parse(String(probedAt || '')), maxAgeMs)
  return [...dead].every(hash => multi.has(hash))
}

/**
 * The verdict for a picker stop at `no_seeders`. UNREACHABLE only when every
 * matcher-accepted candidate is freshly measured dead. Otherwise NOT PASS: when an
 * accepted candidate was refused at the size ceiling (the picker drops listing zeros
 * before that gate, so that row was alive or unmeasured), the honest stop is the size
 * ceiling — exactly what the same entry says without the dead in-band copy. Anything else
 * is an unconfirmed dead pool. A wrong-series code in `otherCodes` still wins.
 */
export function noSeedersVerdict (selection, probedAt, otherCodes = [], { candidatePool = null } = {}) {
  if (!asList(otherCodes).some(code => isWrongSeriesCode(code) || DENOMINATOR_HOLDS.has(normalizeReasonCode(code))) &&
      noSeedersFreshlyMeasuredDead(selection, probedAt, { candidatePool })) {
    return unreachableVerdict('no_seeders')
  }
  const oversized = SIZE_ORDERS_ONLY_POLICIES.has(String(selection?.policy || '')) ? 'oversized_unproven' : 'over_size_band'
  return notPassVerdict(sizeRefusedAcceptedCandidate(selection) ? oversized : 'no_seeders_unconfirmed', otherCodes)
}

/** The strict replay's recorded candidate pool, or null when the probe carries none. */
export function probeCandidatePool (probe) {
  const pool = probe?.strictReplay?.cascade?.candidatePool
  return Array.isArray(pool) ? pool : null
}

const SKIPPED_STATUS_REASON = Object.freeze({
  not_yet_released: 'unaired',
  cancelled: 'cancelled',
  unsupported_format_music: 'music',
  skipped: 'legacy_skipped'
})

/**
 * Verdict for one probe file, given its `classifyProbeGates` result.
 *
 * `final: false` (live runner and dashboards): a retryable status is RETRYING because the
 * checkpoint stays pending. `final: true` (after the retry budget is spent, e.g. the
 * report): the same row is NOT PASS — source timeout or missing metadata.
 */
export function gateVerdict (gate, probe, { final = false } = {}) {
  const status = String(probe?.status || '')
  if (gate.outcome === 'skipped') return unreachableVerdict(SKIPPED_STATUS_REASON[status] || 'legacy_skipped')
  if (gate.outcome === 'official') return unreachableVerdict('legacy_official')
  if (status === 'unproven_source_failure') {
    // A walk that stopped because nyaa could not confirm the chosen torrent (deletion safety)
    // is filed as a retryable source hole too, but it is not a search timeout.
    // So is one whose NZB fallback (v17) nyaa could not vouch for.
    const reason = probe?.productionSelection?.deliverySelection?.reason === 'existence_unconfirmed' ||
      probe?.productionSelection?.usenetFallback?.screen?.reason === 'existence_unconfirmed'
      ? 'nyaa_existence_unconfirmed' : 'source_timeout'
    return final ? notPassVerdict(reason) : retryingVerdict(reason)
  }
  if (status === 'unproven_metadata_failure') {
    return final ? notPassVerdict('metadata_unavailable', gate.reasons) : retryingVerdict('metadata_unavailable')
  }
  if (gate.outcome === 'certified') return passVerdict(gate.passVia === 'usenet' ? USENET_PASS_REASON : null)
  const terminal = gate.reason || 'no_pick'
  if (normalizeReasonCode(terminal) === 'no_seeders') {
    return noSeedersVerdict(probe?.productionSelection, probe?.probedAt, gate.reasons, { candidatePool: probeCandidatePool(probe) })
  }
  return notPassVerdict(terminal, gate.reasons)
}

/**
 * Verdict for a row of a reconciled full ledger (`full-mal-*` versions).
 *
 * `libraryEntry` is the frozen library row for `row.anilistId`; its mediaStatus splits the
 * ledger's single `excluded` status into unaired / cancelled. Retained verified evidence is
 * PASS even when a later diagnostic replay stopped elsewhere. Ledger replays are historical
 * observations, so a ledger `no_seeders` is never a fresh measurement.
 */
export function ledgerRowVerdict (row, libraryEntry = null) {
  const status = String(row?.status || '')
  if (status === 'verified_retained_evidence') return passVerdict('verified_retained_evidence')
  if (status === 'unmapped') return unreachableVerdict('unmapped')
  if (status === 'excluded') {
    const format = String(libraryEntry?.format || row?.format || '').toUpperCase()
    const mediaStatus = String(libraryEntry?.mediaStatus || '').toUpperCase()
    if (format === 'MUSIC') return unreachableVerdict('music')
    if (mediaStatus === 'CANCELLED') return unreachableVerdict('cancelled')
    if (mediaStatus === 'NOT_YET_RELEASED') return unreachableVerdict('unaired')
    // An exclusion the library cannot explain stays in the denominator.
    return notPassVerdict('excluded_without_policy', row?.reasons)
  }
  const reasons = Array.isArray(row?.reasons) ? row.reasons : []
  const replayReason = row?.latestFaultyReplay?.reason || null
  let terminal = replayReason
  if (!terminal) {
    if (status === 'saved_gate_pass_pending_independent') terminal = status
    else if (reasons.includes('nyaaExistenceUnconfirmedIds')) terminal = 'nyaa_existence_unconfirmed'
    else if (reasons.includes('unprovenSourceFailureIds')) terminal = 'source_timeout'
    else if (row?.dispute?.reason) terminal = row.dispute.reason
    else terminal = reasons.find(code => !['no_selection', 'selectedOperationalFinalityUnprovenIds'].includes(code)) ||
      (status === 'no_selection' ? 'no_pick' : 'verified_delivery_availability_unknown')
  }
  if (normalizeReasonCode(terminal) === 'no_seeders') terminal = 'no_seeders_unconfirmed'
  // A diagnostic replay that delivered is still not an independent certificate.
  if (normalizeReasonCode(terminal) === 'verified_delivery') terminal = 'diagnostic_delivery_uncertified'
  return notPassVerdict(terminal, reasons)
}

/** Ledger version written by the full_run reconcile (every mapped row from one fresh run). */
export const FULL_RUN_LEDGER_VERSION = 'full-mal-full-run-v1'

/** Unreachable reasons a fresh strict report may hand a full_run ledger row. */
export const FRESH_UNREACHABLE_REASONS = Object.freeze(['unaired', 'cancelled', 'music', 'no_seeders', 'private_tracker_only'])

/**
 * Verdict for a row of a full_run ledger (`full-mal-full-run-v1`). PASS only for a row the
 * fresh run certified on current source (`currentSourceCertified`); a historical retained
 * proof that the run did not re-certify is NOT PASS whatever its status says, and a mapped
 * row with no current-source result is NOT PASS too. Unmapped stays unreachable.
 */
export function fullRunLedgerRowVerdict (row) {
  if (row?.anilistId == null || row?.status === 'unmapped') return unreachableVerdict('unmapped')
  const current = row?.currentSource
  if (!current || typeof current !== 'object') return notPassVerdict('current_source_missing')
  if (row.currentSourceCertified === true && current.certified === true && current.verdict === STATE.PASS) {
    return passVerdict('current_source_certified')
  }
  const reason = normalizeReasonCode(current.verdictReason)
  if (current.verdict === STATE.UNREACHABLE && FRESH_UNREACHABLE_REASONS.includes(reason)) return unreachableVerdict(reason)
  return notPassVerdict(reason || 'current_source_uncertified')
}

/**
 * Verdict for one row of the independent report, from the counters that row moved and
 * the integrity lists it landed on. The report is final: retries are spent.
 */
export function reportRowVerdict ({ delta = {}, issues = [], probe = null, libraryExclusion = null } = {}) {
  if (delta.certifiedSelections) return passVerdict(delta.certifiedUsenetSelections ? USENET_PASS_REASON : null)
  if (delta.excluded || libraryExclusion) {
    const exclusion = libraryExclusion || (delta.excludedNotYetReleased ? 'not_yet_released'
      : delta.excludedCancelled ? 'cancelled' : delta.excludedUnsupportedMusic ? 'unsupported_format_music' : 'skipped')
    return unreachableVerdict(SKIPPED_STATUS_REASON[exclusion] || 'legacy_skipped')
  }
  const selection = probe?.productionSelection || null
  const attempts = Array.isArray(selection?.deliverySelection?.attempts) ? selection.deliverySelection.attempts : []
  const conflicts = [
    ...asList(selection?.verification?.conflicts),
    ...asList(selection?.selectedFileVerification?.verification?.conflicts),
    ...attempts.flatMap(attempt => asList(attempt?.selectedFileVerification?.verification?.conflicts))
  ]
  if (delta.nyaaExistenceUnconfirmed) return notPassVerdict('nyaa_existence_unconfirmed', conflicts)
  if (delta.unprovenSourceFailures) return notPassVerdict('source_timeout', conflicts)
  if (delta.unprovenMetadataFailures) return notPassVerdict('metadata_unavailable', conflicts)
  // The report's replay found the walk's only acceptable releases private-tracker-only
  // (privateTrackerOnlyOutcome). Nothing was picked: the refused releases' conflicts are not a
  // wrong pick, so they do not move it into wrong series.
  if (delta.privateTrackerOnly) return unreachableVerdict('private_tracker_only')
  // v17: the NZB fallback delivered, and the replay could not certify it: named for what is missing.
  if (delta.usenetDeliveryUnproven) return notPassVerdict(probe?.productionSelection?.usenetFallback?.certification?.reason || 'usenet_delivery_unproven', conflicts)
  if (delta.noSelection) {
    const terminal = selection?.reason || probe?.missClass || 'no_pick'
    if (normalizeReasonCode(terminal) === 'no_seeders') {
      return noSeedersVerdict(selection, probe?.probedAt, conflicts, { candidatePool: probeCandidatePool(probe) })
    }
    return notPassVerdict(terminal, conflicts)
  }
  // The walk delivered a pick: its refused attempts (another torrent, often refused on AnimeTosho filing it under another AniDB
  // work) say nothing of it, so only the delivered pick's own conflicts can file the row as wrong series.
  const picked = selection?.ok === true ? [
    ...asList(selection?.verification?.conflicts),
    ...asList(selection?.selectedFileVerification?.verification?.conflicts)
  ] : conflicts
  if (delta.selectedFileContradicted || delta.selectedTitleContradicted) {
    return notPassVerdict(picked.find(isWrongSeriesCode) || 'files_contradicted', picked)
  }
  if (delta.selectedTorrentSafetyRejected) return notPassVerdict('torrent_safety_dangerous_files', picked)
  if (delta.selectedFileUnavailable) return notPassVerdict('selected_file_metadata_unavailable', picked)
  if (delta.selectedFileAmbiguous) return notPassVerdict('selected_file_identity_unproven', picked)
  if (delta.selectedOperationalFinalityUnproven) return notPassVerdict('seeders_unmeasured', picked)
  if (asList(issues).length) return notPassVerdict('integrity_issue', picked)
  return notPassVerdict(selection?.reason || 'no_pick', picked)
}

export function emptyVerdictTally () {
  return {
    version: VERDICT_VERSION,
    states: { CHECKING: 0, RETRYING: 0, PASS: 0, NOT_PASS: 0, UNREACHABLE: 0 },
    unreachable: {},
    notPass: Object.fromEntries(NOT_PASS_GROUPS.map(group => [group, { total: 0, reasons: {} }])),
    retrying: {},
    // PASS rows delivered over Usenet (reason `usenet_delivery`); every other PASS is a torrent's.
    passViaUsenet: 0,
    // NOT PASS rows flagged possibly inaccurate (`possiblyInaccurateCandidates`); inside NOT PASS.
    possiblyInaccurate: 0,
    // ...and the NOT PASS group each of them stays in.
    possiblyInaccurateByGroup: {}
  }
}

/** Accepts a full verdict or the compact `{ state, reason, group }` stored in indexes. */
export function addVerdict (tally, verdict) {
  const state = verdict?.state
  if (!Object.hasOwn(tally.states, state)) return tally
  tally.states[state]++
  const reason = verdict.reason || 'unspecified'
  if (state === STATE.PASS && reason === USENET_PASS_REASON) tally.passViaUsenet = (tally.passViaUsenet || 0) + 1
  if (state === STATE.NOT_PASS && verdict.possiblyInaccurate) {
    const group = currentGroup(verdict.group) || notPassGroup(reason)
    tally.possiblyInaccurate = (tally.possiblyInaccurate || 0) + 1
    tally.possiblyInaccurateByGroup ||= {}
    tally.possiblyInaccurateByGroup[group] = (tally.possiblyInaccurateByGroup[group] || 0) + 1
  }
  if (state === STATE.UNREACHABLE) tally.unreachable[reason] = (tally.unreachable[reason] || 0) + 1
  else if (state === STATE.RETRYING) tally.retrying[reason] = (tally.retrying[reason] || 0) + 1
  else if (state === STATE.NOT_PASS) {
    const group = currentGroup(verdict.group) || notPassGroup(reason)
    tally.notPass[group].total++
    tally.notPass[group].reasons[reason] = (tally.notPass[group].reasons[reason] || 0) + 1
  }
  return tally
}

export function mergeVerdictTallies (tallies) {
  const out = emptyVerdictTally()
  for (const tally of tallies) {
    if (!tally) continue
    for (const [state, n] of Object.entries(tally.states || {})) if (Object.hasOwn(out.states, state)) out.states[state] += n
    out.passViaUsenet += Number(tally.passViaUsenet) || 0
    out.possiblyInaccurate += Number(tally.possiblyInaccurate) || 0
    for (const [stored, n] of Object.entries(tally.possiblyInaccurateByGroup || {})) {
      const group = currentGroup(stored) || stored
      out.possiblyInaccurateByGroup[group] = (out.possiblyInaccurateByGroup[group] || 0) + (Number(n) || 0)
    }
    for (const [reason, n] of Object.entries(tally.unreachable || {})) out.unreachable[reason] = (out.unreachable[reason] || 0) + n
    for (const [reason, n] of Object.entries(tally.retrying || {})) out.retrying[reason] = (out.retrying[reason] || 0) + n
    for (const [stored, bucket] of Object.entries(tally.notPass || {})) {
      // A tally stored before a group was retired still counts, under the group it is filed in now.
      const group = currentGroup(stored)
      if (!group) continue
      out.notPass[group].total += bucket.total || 0
      for (const [reason, n] of Object.entries(bucket.reasons || {})) out.notPass[group].reasons[reason] = (out.notPass[group].reasons[reason] || 0) + n
    }
  }
  return out
}

const pct2 = (numerator, denominator) => denominator > 0 ? Number((100 * numerator / denominator).toFixed(2)) : null

/**
 * PASS / reachable. Reachable = PASS + NOT PASS + RETRYING: a pending retry sits in the
 * denominator as a not-yet-PASS, so the live headline matches what the final report (where
 * the same row is NOT PASS) will say. CHECKING is reported beside it.
 * `extraUnreachable` adds rows the tally never saw (e.g. MAL rows with no library entry).
 */
export function verdictHeadline (tally, { extraUnreachable = {} } = {}) {
  const pass = tally.states.PASS
  const notPass = tally.states.NOT_PASS
  const retrying = tally.states.RETRYING
  const reachable = pass + notPass + retrying
  const unreachable = { ...tally.unreachable }
  for (const [reason, n] of Object.entries(extraUnreachable)) {
    if (n > 0) unreachable[reason] = (unreachable[reason] || 0) + n
  }
  const unreachableTotal = Object.values(unreachable).reduce((a, b) => a + b, 0)
  const notPassByGroup = Object.fromEntries(NOT_PASS_GROUPS.map(group => [group, {
    total: tally.notPass[group].total,
    reasons: Object.fromEntries(Object.entries(tally.notPass[group].reasons).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])))
  }]))
  return {
    version: VERDICT_VERSION,
    pass,
    // Inside `pass`: the torrent passes are `pass - passViaUsenet`.
    passViaUsenet: Number(tally.passViaUsenet) || 0,
    notPass,
    // Inside `notPass`, beside its groups.
    possiblyInaccurate: Number(tally.possiblyInaccurate) || 0,
    possiblyInaccurateByGroup: Object.fromEntries(NOT_PASS_GROUPS
      .filter(group => tally.possiblyInaccurateByGroup?.[group]).map(group => [group, tally.possiblyInaccurateByGroup[group]])),
    reachable,
    pct: pct2(pass, reachable),
    unreachableTotal,
    unreachable: Object.fromEntries(Object.entries(unreachable).sort((a, b) =>
      orderOf(a[0]) - orderOf(b[0]) || b[1] - a[1])),
    notPassByGroup,
    retrying,
    retryingReasons: { ...tally.retrying },
    checking: tally.states.CHECKING,
    total: reachable + unreachableTotal + tally.states.CHECKING
  }
}

/**
 * Headline over report rows carrying `verdict` / `verdictReason` / `verdictGroup`. Rows
 * without a verdict (older reports) are ignored rather than guessed. `unmapped` adds MAL
 * rows that have no library entry and therefore no report row.
 */
export function rowsVerdictHeadline (rows, { unmapped = 0 } = {}) {
  const tally = emptyVerdictTally()
  for (const row of rows || []) {
    if (row?.verdict) {
      addVerdict(tally, { state: row.verdict, reason: row.verdictReason, group: row.verdictGroup,
        possiblyInaccurate: Array.isArray(row.possiblyInaccurate) && row.possiblyInaccurate.length > 0 })
    }
  }
  return verdictHeadline(tally, { extraUnreachable: { unmapped } })
}

function orderOf (reason) {
  const i = UNREACHABLE_REASONS.indexOf(reason)
  return i < 0 ? UNREACHABLE_REASONS.length : i
}

const reasonText = reason => reason.replace(/_/g, ' ')

/**
 * Console lines for a headline. `compact` gives exactly two lines (headline, then the
 * unreachable and NOT PASS tallies); the full form lists every reason with its label.
 */
export function formatHeadline (headline, { compact = false, passNote = '' } = {}) {
  const pct = headline.pct == null ? 'N/A' : `${headline.pct.toFixed(2)}%`
  const inFlight = headline.retrying || headline.checking
    ? `   in flight: ${headline.retrying} retrying (in reachable, not PASS), ${headline.checking} checking` : ''
  // Parsers key on the leading `PASS <n> / reachable`; the Usenet share follows the percentage.
  const viaUsenet = headline.passViaUsenet ? ` · PASS via Usenet ${headline.passViaUsenet} (torrent ${headline.pass - headline.passViaUsenet})` : ''
  const unproven = headline.possiblyInaccurate ? ` · possibly inaccurate ${headline.possiblyInaccurate} (NOT PASS)` : ''
  const first = `PASS ${headline.pass} / reachable ${headline.reachable} = ${pct}${viaUsenet}${unproven}${passNote ? ` (${passNote})` : ''}${inFlight}`
  const unreachableParts = Object.entries(headline.unreachable).map(([reason, n]) => `${reasonText(reason)} ${n}`)
  const groupParts = NOT_PASS_GROUPS.filter(group => headline.notPassByGroup[group].total)
    .map(group => `${GROUP_LABEL[group]} ${headline.notPassByGroup[group].total}`)
  if (compact) {
    return [
      first,
      `UNREACHABLE ${headline.unreachableTotal} (not in %): ${unreachableParts.join(', ') || 'none'} | ` +
        `NOT PASS ${headline.notPass}: ${groupParts.join(', ') || 'none'}` +
        (headline.retrying ? ` | RETRYING ${headline.retrying} (in reachable)` : '')
    ]
  }
  const lines = [first, '', `UNREACHABLE ${headline.unreachableTotal} (outside the denominator)`]
  for (const [reason, n] of Object.entries(headline.unreachable)) {
    lines.push(`  ${String(n).padStart(6)}  ${reasonText(reason).padEnd(22)} ${verdictLabel(reason)}`)
  }
  lines.push('', `NOT PASS ${headline.notPass}`)
  for (const group of NOT_PASS_GROUPS) {
    const bucket = headline.notPassByGroup[group]
    if (!bucket.total) continue
    lines.push(`  ${String(bucket.total).padStart(6)}  ${GROUP_LABEL[group]}`)
    for (const [reason, n] of Object.entries(bucket.reasons)) {
      lines.push(`  ${String(n).padStart(12)}  ${reason.padEnd(42)} ${verdictLabel(reason)}`)
    }
  }
  if (headline.possiblyInaccurate) {
    lines.push('', `POSSIBLY INACCURATE ${headline.possiblyInaccurate} (inside NOT PASS: a release looked right, nothing proved it)`)
    for (const [group, n] of Object.entries(headline.possiblyInaccurateByGroup || {})) {
      lines.push(`  ${String(n).padStart(6)}  ${GROUP_LABEL[group] || group}`)
    }
  }
  if (headline.retrying) {
    lines.push('', `RETRYING ${headline.retrying} (in reachable, not PASS; NOT PASS once retries are spent)`)
    for (const [reason, n] of Object.entries(headline.retryingReasons || {})) {
      lines.push(`  ${String(n).padStart(6)}  ${reason.padEnd(22)} ${verdictLabel(reason)}`)
    }
  }
  return lines
}

/**
 * The releases that make a NOT PASS row "possibly inaccurate": nothing was delivered (the
 * production walk did not end `ok`), and the walk inspected each of these and refused it only
 * because its files do not prove the episode (`walkUnprovenReason`, the app's own rule: never a
 * release proven wrong, unsafe, dead, deleted or unreadable). Empty for any other row.
 *
 * @returns {Array<{ infoHash: string | null, title: string | null, reason: string, uncertainties: string[] }>}
 */
export function possiblyInaccurateCandidates (probe) {
  const selection = probe?.productionSelection
  if (!selection || typeof selection !== 'object' || selection.ok) return []
  const out = []
  for (const attempt of asList(selection.deliverySelection?.attempts)) {
    const reason = walkUnprovenReason({
      decision: attempt?.decision,
      reason: attempt?.reason,
      verdict: attempt?.selectedFileVerification?.verification?.verdict,
      oversized: attemptOversized(attempt, attempt?.pick)
    })
    if (!reason) continue
    const infoHash = String(attempt?.selected?.infoHash || '').trim().toLowerCase() || null
    if (infoHash && out.some(prior => prior.infoHash === infoHash)) continue
    out.push({ infoHash, title: attempt?.selected?.title ?? null, reason,
      uncertainties: uncertaintyCodes(attempt?.selectedFileVerification?.verification?.uncertainties) })
  }
  return out
}

/**
 * The runner's per-entry console line. Parsers key on the leading words:
 *   RESULT <id> PASS
 *   RESULT <id> NOT PASS reason=<code> | <label>
 *   RESULT <id> UNREACHABLE reason=<code> | <label>
 *   RESULT <id> RETRYING reason=<code> | <label>
 */
export function formatResultLine (id, verdict) {
  const head = `RESULT ${id} ${STATE_LABEL[verdict.state] || verdict.state}`
  if (verdict.state === STATE.PASS || !verdict.reason) return head
  return `${head} reason=${verdict.reason} | ${verdict.label || verdictLabel(verdict.reason)}`
}

const RESULT_LINE = /^RESULT\s+(\d+)\s+(PASS|NOT PASS|UNREACHABLE|RETRYING|CHECKING)\b(?:\s+reason=(\S+))?(?:\s+\|\s+(.*))?$/

/** Inverse of formatResultLine, for log readers. */
export function parseResultLine (line) {
  const match = RESULT_LINE.exec(String(line || '').trim())
  if (!match) return null
  return {
    id: Number(match[1]),
    state: match[2] === 'NOT PASS' ? STATE.NOT_PASS : match[2],
    reason: match[3] || null,
    label: match[4] || null
  }
}
