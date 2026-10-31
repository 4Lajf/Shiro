/**
 * Gate a probed entry the way the live dashboards count it.
 *
 * Discovery `ok` only means the matcher accepted a row. That is not enough for the
 * percentage on the certification window: an entry counts only when AutoGrab picked
 * something, the independent listing-title oracle does not
 * contradict show/season/episode, and the selected torrent files independently prove
 * the delivery. A title-only result is useful discovery evidence, never delivery proof.
 *
 * Each gate also carries the binary verdict from scripts/benchmark-verdict.mjs (PASS /
 * NOT PASS <reason> / UNREACHABLE <reason> / RETRYING); the headline is PASS / reachable.
 */
import {
  addVerdict,
  emptyVerdictTally,
  gateVerdict,
  normalizeReasonCode,
  verdictHeadline
} from '../../scripts/benchmark-verdict.mjs'

// Every gate also carries the binary verdict (PASS / NOT PASS / UNREACHABLE / RETRYING),
// and a retryable metadata hole is unproven + RETRYING instead of FAILED. Bumping the
// metric makes stats-watch rebuild any index written under the old classification.
export const GATE_METRIC = 'binary_pass_reachable_v1'

const RETRYABLE_METADATA_FAILURE_STATUS = 'unproven_metadata_failure'

const SKIP = new Set(['skipped', 'not_yet_released', 'cancelled', 'unsupported_format_music'])
/** Profiles whose picker re-measures an all-zero pool (`confirmListingZeros`) and whose walk takes seeder-scrape-v4 receipts. */
const LISTING_ZERO_PROFILES = new Set(['all_content_verified_selection_v12', 'all_content_verified_selection_v13', 'all_content_verified_selection_v14', 'all_content_verified_selection_v15', 'all_content_verified_selection_v16', 'all_content_verified_selection_v17', 'all_content_verified_selection_v18', 'all_content_verified_selection_v23', 'all_content_verified_selection_v24', 'all_content_verified_selection_v28', 'all_content_verified_selection_v30', 'all_content_verified_selection_v34', 'all_content_verified_selection_v43', 'all_content_verified_selection_v44', 'all_content_verified_selection_v46', 'all_content_verified_selection_v35', 'all_content_verified_selection_v47', 'all_content_verified_selection_v41', 'all_content_verified_selection_v52', 'all_content_verified_selection_v37', 'all_content_verified_selection_v59', 'all_content_verified_selection_v40', 'all_content_verified_selection_v49', 'all_content_verified_selection_v60', 'all_content_verified_selection_v36', 'all_content_verified_selection_v50', 'all_content_verified_selection_v62', 'all_content_verified_selection_v42', 'all_content_verified_selection_v54', 'all_content_verified_selection_v48', 'all_content_verified_selection_v61', 'all_content_verified_selection_v63', 'all_content_verified_selection_v38', 'all_content_verified_selection_v53', 'all_content_verified_selection_v64'])

function fileVerdict (probe) {
  const block = probe?.productionSelection?.selectedFileVerification
  if (!block) return null
  if (block.verification?.verdict) return block.verification.verdict
  if (block.fetchStatus === 'unavailable') return 'unavailable'
  return null
}

function selectedFileName (probe) {
  const files = probe?.productionSelection?.selectedFileVerification?.verification?.selectedFiles
  const hit = Array.isArray(files) ? files.find((f) => f?.video) : null
  const pathName = String(hit?.path || '')
  return pathName.split('/').pop() || pathName || null
}

export function compactGate (gate) {
  return {
    outcome: gate.outcome,
    accept: gate.accept,
    pick: gate.pick,
    title: gate.title,
    files: gate.files,
    titleResolution: gate.titleResolution,
    why: gate.why,
    reason: gate.reason ?? null,
    verdict: gate.verdict?.state ?? null,
    verdictReason: gate.verdict?.reason ?? null,
    verdictGroup: gate.verdict?.group ?? null
  }
}

/** A full gate or its compact index form, as the `{ state, reason, group }` the tally reads. */
export function gateVerdictOf (gate) {
  if (gate?.verdict && typeof gate.verdict === 'object') return gate.verdict
  if (typeof gate?.verdict === 'string') {
    return { state: gate.verdict, reason: gate.verdictReason ?? null, group: gate.verdictGroup ?? null }
  }
  return null
}
/**
 * @param {any} probe
 * @returns {{
 *   outcome: 'certified'|'failed'|'unproven'|'official'|'skipped',
 *   reason: string|null,
 *   reasons: string[],
 *   verdict: { state: string, reason: string|null, group: string|null, label: string|null },
 *   accept: 'pass'|'fail'|'skip',
 *   pick: 'pass'|'fail'|'skip',
 *   title: 'pass'|'fail'|'unproven'|'skip',
 *   files: 'pass'|'fail'|'unproven'|'unavailable'|'skip',
 *   titleVerdict: string|null,
 *   fileVerdict: string|null,
 *   titleResolution: string|null,
 *   pickTitle: string|null,
 *   fileName: string|null,
 *   conflicts: string[],
 *   why: string
 * }}
 */
export function classifyProbeGates (probe) {
  const gate = classifyProbeGatesRaw(probe)
  if (String(probe?.status || '') === RETRYABLE_METADATA_FAILURE_STATUS) {
    // The runner treats a metadata hole as retryable and non-terminal, so it is never a
    // FAILED pick. The gates stay visible; the outcome is unproven (verdict RETRYING)
    // until a resume obtains the immutable metadata.
    gate.outcome = 'unproven'
    gate.why = gate.why ? `metadata_failure_retryable; ${gate.why}` : 'metadata_failure_retryable'
    gate.reason = 'metadata_unavailable'
  }
  gate.verdict = gateVerdict(gate, probe)
  return gate
}

/** Identity conflicts recorded on refused delivery attempts (the matcher accepted those). */
function attemptConflictCodes (pickBlock) {
  const attempts = pickBlock?.deliverySelection?.attempts
  if (!Array.isArray(attempts)) return []
  return attempts.flatMap(attempt => attempt?.selectedFileVerification?.verification?.conflicts || [])
}

function classifyProbeGatesRaw (probe) {
  const status = String(probe?.status || 'other')
  const empty = {
    titleVerdict: null,
    fileVerdict: null,
    titleResolution: null,
    pickTitle: null,
    fileName: null,
    conflicts: [],
    reasons: []
  }
  if (SKIP.has(status)) {
    return { outcome: 'skipped', accept: 'skip', pick: 'skip', title: 'skip', files: 'skip', why: status, reason: status, ...empty }
  }
  if (status === 'official_upload') {
    return {
      outcome: 'official',
      accept: 'fail',
      pick: 'skip',
      title: 'skip',
      files: 'skip',
      why: 'studio upload, no torrent grab',
      reason: status,
      ...empty
    }
  }

  if (status === 'unproven_source_failure') {
    return { outcome: 'unproven', accept: 'skip', pick: 'skip', title: 'skip', files: 'skip',
      why: probe?.missClass || status, reason: 'source_timeout', ...empty }
  }

  const pickBlock = probe?.productionSelection
  const attemptConflicts = attemptConflictCodes(pickBlock)
  const deliveryAttempts = pickBlock?.deliverySelection?.attempts
  const unresolvedDelivery = !pickBlock?.ok && Array.isArray(deliveryAttempts) &&
    deliveryAttempts.some(attempt => attempt.decision === 'unproven')
  const selectionFailureReason = fallback => {
    if (!Array.isArray(deliveryAttempts) || !deliveryAttempts.length) {
      const reasons = new Map()
      for (const attempt of pickBlock?.pick?.attempts || []) {
        for (const [reason, count] of Object.entries(attempt.reasons || {})) {
          if (Number.isSafeInteger(count) && count > 0) reasons.set(reason, (reasons.get(reason) || 0) + count)
        }
      }
      const summary = [...reasons].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 4).map(([reason, count]) => `${reason} ${count}`).join(', ')
      return summary ? `no delivery candidate; picker rejections: ${summary}; stopped: ${fallback}` : fallback
    }
    const rejected = deliveryAttempts.filter(attempt => attempt.decision === 'rejected').length
    const unproven = deliveryAttempts.filter(attempt => attempt.decision === 'unproven').length
    return `delivery not verified after ${deliveryAttempts.length} candidates (${rejected} rejected, ${unproven} unproven); stopped: ${fallback}`
  }
  // A metadata hole still ran the cascade and picked: measure its gates normally and let the
  // wrapper hold the outcome at unproven.
  const accept = (status === 'ok' || status === 'fixed' || status === RETRYABLE_METADATA_FAILURE_STATUS) ? 'pass' : 'fail'
  if (accept === 'fail') {
    return {
      outcome: unresolvedDelivery ? 'unproven' : 'failed',
      accept: 'fail',
      pick: 'fail',
      title: 'skip',
      files: 'skip',
      why: selectionFailureReason(probe?.missClass || status),
      ...empty,
      reason: normalizeReasonCode(pickBlock?.reason || probe?.missClass || status) || 'no_result',
      reasons: attemptConflicts
    }
  }

  const pickOk = !!pickBlock?.ok && !!pickBlock?.selected
  // v17: no torrent delivered, and the NZB fallback's delivery is certified (Anime Tosho's file list proves the episode, nyaa
  // confirmed its listing, trusted as its torrent would be; scripts/strict-usenet-fallback.mjs). The report replays it.
  if (!pickOk && pickBlock?.usenetFallback?.certification?.verdict === 'certified') {
    const delivered = pickBlock.usenetFallback.screen?.attempts?.at(-1)
    return {
      outcome: 'certified',
      accept: 'pass',
      pick: 'pass',
      title: 'skip',
      files: 'pass',
      ...empty,
      passVia: 'usenet',
      fileVerdict: 'verified',
      why: `usenet: Anime Tosho file list proves the episode${delivered?.nyaaExistence ? '; nyaa listing exists' : ''}`,
      reason: null,
      reasons: attemptConflicts
    }
  }
  if (!pickOk) {
    return {
      outcome: unresolvedDelivery ? 'unproven' : 'failed',
      accept: 'pass',
      pick: 'fail',
      title: 'skip',
      files: 'skip',
      why: selectionFailureReason(pickBlock?.reason || 'no AutoGrab pick'),
      ...empty,
      reason: normalizeReasonCode(pickBlock?.reason) || 'no_pick',
      reasons: attemptConflicts
    }
  }

  const pickTitle = String(pickBlock.selected.title || '')
  const titleVerdict = pickBlock?.verification?.verdict || null
  const titleConflicts = Array.isArray(pickBlock?.verification?.conflicts) ? pickBlock.verification.conflicts : []
  const initialTitle = titleVerdict === 'contradicted' || titleConflicts.length
    ? 'fail'
    : titleVerdict === 'verified' ? 'pass' : 'unproven'
  const fv = fileVerdict(probe)
  const fileConflicts = Array.isArray(pickBlock?.selectedFileVerification?.verification?.conflicts)
    ? pickBlock.selectedFileVerification.verification.conflicts
    : []
  const files = fv === 'contradicted' || fileConflicts.length
    ? 'fail'
    : fv === 'verified' ? 'pass'
      : fv === 'unavailable' || !fv ? 'unavailable'
        : 'unproven'
  const fileName = selectedFileName(probe)
  const conflicts = [...new Set([...titleConflicts, ...fileConflicts])]
  const resolvedPackageSiblingConflicts = pickBlock?.selectedFileVerification?.verification?.resolvedPackageSiblingConflicts
  const titleResolution = initialTitle === 'fail' && files === 'pass' &&
    Array.isArray(resolvedPackageSiblingConflicts) && resolvedPackageSiblingConflicts.length
    ? 'selected_file_resolved_package_sibling_conflict'
    : null
  // A literal selected path can supersede a package-level sibling mention only when the
  // strict file oracle recorded that exact narrow resolution. All ordinary title conflicts
  // continue to fail the title gate.
  const title = titleResolution ? 'pass' : initialTitle

  let outcome = 'unproven'
  let why = ''
  let reason = null
  if (title === 'fail') {
    outcome = 'failed'
    why = `title ${conflicts.join(',') || 'contradicted'}`
    reason = conflicts[0] || 'title_contradicted'
  } else if (files === 'fail') {
    outcome = 'failed'
    why = `files ${conflicts.join(',') || 'contradicted'}`
    reason = conflicts[0] || 'files_contradicted'
  } else if (files === 'pass') {
    const finality = pickBlock?.operationalFinality
    const seeders = pickBlock?.selected?.seeders == null ? null : Number(pickBlock.selected.seeders)
    const sourceFinality = finality?.verdict === 'verified_measured_seeders' &&
      finality?.reason === 'source_measured_live_seeders' && Number.isFinite(seeders) && seeders > 0 &&
      Number(finality.seeders) === seeders
    // Live counts are provisional. The independent report re-decodes and binds the raw
    // receipt; this gate requires the harness's validated measurement and its evidence.
    const receipt = pickBlock?.selectedFileVerification?.seederScrape
    const trackerFinality = ['all_content_verified_selection_v4', 'all_content_verified_selection_v5', 'all_content_verified_selection_v6', 'all_content_verified_selection_v7', 'all_content_verified_selection_v8', 'all_content_verified_selection_v9', 'all_content_verified_selection_v10', 'all_content_verified_selection_v11', 'all_content_verified_selection_v12', 'all_content_verified_selection_v13', 'all_content_verified_selection_v14', 'all_content_verified_selection_v15', 'all_content_verified_selection_v16', 'all_content_verified_selection_v17', 'all_content_verified_selection_v18', 'all_content_verified_selection_v23', 'all_content_verified_selection_v24', 'all_content_verified_selection_v28', 'all_content_verified_selection_v30', 'all_content_verified_selection_v34', 'all_content_verified_selection_v43', 'all_content_verified_selection_v44', 'all_content_verified_selection_v46', 'all_content_verified_selection_v35', 'all_content_verified_selection_v47', 'all_content_verified_selection_v41', 'all_content_verified_selection_v52', 'all_content_verified_selection_v37', 'all_content_verified_selection_v59', 'all_content_verified_selection_v40', 'all_content_verified_selection_v49', 'all_content_verified_selection_v60', 'all_content_verified_selection_v36', 'all_content_verified_selection_v50', 'all_content_verified_selection_v62', 'all_content_verified_selection_v42', 'all_content_verified_selection_v54', 'all_content_verified_selection_v48', 'all_content_verified_selection_v61', 'all_content_verified_selection_v63', 'all_content_verified_selection_v38', 'all_content_verified_selection_v53', 'all_content_verified_selection_v64'].includes(pickBlock?.policy) &&
      // v12 and later: a listing zero the picker re-measured live, or a seeder-scrape-v4 receipt over the torrent's trackers.
      (seeders == null || (seeders === 0 && LISTING_ZERO_PROFILES.has(pickBlock?.policy))) &&
      finality?.verdict === 'verified_tracker_seeders' && finality?.reason === 'tracker_measured_live_seeders' &&
      Number.isSafeInteger(finality.seeders) && finality.seeders > 0 &&
      (receipt?.version === 'seeder-scrape-v1' ||
        (pickBlock?.selected?.host === 'sukebei' && receipt?.version === 'seeder-scrape-v2') ||
        (seeders == null && LISTING_ZERO_PROFILES.has(pickBlock?.policy) && receipt?.version === 'seeder-scrape-v4') ||
        // v24: a row the picker revived on the client's public trackers is delivered on that seeder-scrape-v5 receipt.
        (['all_content_verified_selection_v24', 'all_content_verified_selection_v28', 'all_content_verified_selection_v30', 'all_content_verified_selection_v34', 'all_content_verified_selection_v43', 'all_content_verified_selection_v44', 'all_content_verified_selection_v46', 'all_content_verified_selection_v35', 'all_content_verified_selection_v47', 'all_content_verified_selection_v41', 'all_content_verified_selection_v52', 'all_content_verified_selection_v37', 'all_content_verified_selection_v59', 'all_content_verified_selection_v40', 'all_content_verified_selection_v49', 'all_content_verified_selection_v60', 'all_content_verified_selection_v36', 'all_content_verified_selection_v50', 'all_content_verified_selection_v62', 'all_content_verified_selection_v42', 'all_content_verified_selection_v54', 'all_content_verified_selection_v48', 'all_content_verified_selection_v61', 'all_content_verified_selection_v63', 'all_content_verified_selection_v38', 'all_content_verified_selection_v53', 'all_content_verified_selection_v64'].includes(pickBlock?.policy) && receipt?.version === 'seeder-scrape-v5')) &&
      Array.isArray(receipt.hashes) && receipt.hashes.includes(String(pickBlock.selected.infoHash || '').toLowerCase())
    const measuredFinality = sourceFinality || trackerFinality
    outcome = measuredFinality ? 'certified' : 'unproven'
    reason = measuredFinality ? null : 'seeders_unmeasured'
    why = !measuredFinality ? 'files verified; final selection unproven without measured live seeders'
      : pickBlock?.selectedFileVerification?.verification?.catalogReference?.status === 'matched'
        ? `selected file + hash-bound ${pickBlock.selectedFileVerification.verification.catalogReference.anidbAid ? 'AniDB' : 'MAL'} identity`
        : titleResolution ? 'selected file resolves package sibling conflict' : (title === 'pass' ? 'title + files' : 'files prove delivery')
  } else {
    outcome = 'unproven'
    const uncertainties = pickBlock?.selectedFileVerification?.verification?.uncertainties || []
    why = files === 'unavailable'
      ? 'selected-file metadata unavailable'
      : (uncertainties.length ? uncertainties.join(', ') : 'selected-file identity or episode inconclusive')
    reason = files === 'unavailable' ? 'selected_file_metadata_unavailable' : 'selected_file_identity_unproven'
  }

  return {
    outcome,
    accept: 'pass',
    pick: 'pass',
    title,
    files,
    titleVerdict,
    fileVerdict: fv,
    titleResolution,
    pickTitle,
    fileName,
    conflicts,
    why,
    reason: reason ? normalizeReasonCode(reason) : null,
    reasons: [...conflicts, ...attemptConflicts]
  }
}

export function emptyGateCounts () {
  return {
    probed: 0,
    certified: 0,
    failed: 0,
    unproven: 0,
    official: 0,
    skipped: 0,
    accept: { pass: 0, fail: 0, skip: 0 },
    pick: { pass: 0, fail: 0, skip: 0 },
    title: { pass: 0, fail: 0, unproven: 0, skip: 0 },
    files: { pass: 0, fail: 0, unproven: 0, unavailable: 0, skip: 0 },
    verdicts: emptyVerdictTally()
  }
}

export function addGateCounts (counts, gate) {
  counts.probed++
  counts[gate.outcome]++
  counts.accept[gate.accept]++
  counts.pick[gate.pick]++
  counts.title[gate.title]++
  counts.files[gate.files]++
  const verdict = gateVerdictOf(gate)
  if (verdict) addVerdict(counts.verdicts, verdict)
  return counts
}

/** The binary headline: PASS / reachable, plus the unreachable and NOT PASS tallies. */
export function passHeadline (counts) {
  return verdictHeadline(counts.verdicts || emptyVerdictTally())
}

/**
 * @deprecated The headline is `passHeadline` (PASS / reachable). "Attempted" still counts
 * the legacy official outcome and pending source timeouts; kept for old readers only.
 */
export function attemptedCount (counts) {
  return counts.certified + counts.failed + counts.unproven + counts.official
}

/** @deprecated See `passHeadline`. */
export function certifiedPct (counts) {
  const attempted = attemptedCount(counts)
  if (!attempted) return null
  return Number((100 * counts.certified / attempted).toFixed(2))
}

export function liveNowRecord (probe, gate, malRank = null) {
  return {
    id: probe?.id ?? null,
    title: probe?.title || null,
    episode: probe?.episode ?? null,
    malRank,
    probedAt: probe?.probedAt || null,
    outcome: gate.outcome,
    accept: gate.accept,
    pick: gate.pick,
    titleGate: gate.title,
    files: gate.files,
    titleVerdict: gate.titleVerdict,
    fileVerdict: gate.fileVerdict,
    titleResolution: gate.titleResolution,
    why: gate.why,
    reason: gate.reason ?? null,
    verdict: gate.verdict?.state ?? null,
    verdictReason: gate.verdict?.reason ?? null,
    verdictGroup: gate.verdict?.group ?? null,
    verdictLabel: gate.verdict?.label ?? null,
    pickTitle: gate.pickTitle,
    fileName: gate.fileName,
    conflicts: gate.conflicts
  }
}
