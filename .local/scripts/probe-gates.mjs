/**
 * Gate a probed entry the way the live dashboards count it.
 *
 * Discovery `ok` only means the matcher accepted a row. That is not enough for the
 * percentage on the certification window: an entry counts only when AutoGrab picked
 * something, the independent listing-title oracle does not
 * contradict show/season/episode, and the selected torrent files independently prove
 * the delivery. A title-only result is useful discovery evidence, never delivery proof.
 */
export const GATE_METRIC = 'delivery_certified_grab_v3'

const SKIP = new Set(['skipped', 'not_yet_released', 'cancelled', 'unsupported_format_music'])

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
    why: gate.why
  }
}
/**
 * @param {any} probe
 * @returns {{
 *   outcome: 'certified'|'failed'|'unproven'|'official'|'skipped',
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
  const status = String(probe?.status || 'other')
  const empty = {
    titleVerdict: null,
    fileVerdict: null,
    titleResolution: null,
    pickTitle: null,
    fileName: null,
    conflicts: []
  }
  if (SKIP.has(status)) {
    return { outcome: 'skipped', accept: 'skip', pick: 'skip', title: 'skip', files: 'skip', why: status, ...empty }
  }
  if (status === 'official_upload') {
    return {
      outcome: 'official',
      accept: 'fail',
      pick: 'skip',
      title: 'skip',
      files: 'skip',
      why: 'studio upload, no torrent grab',
      ...empty
    }
  }

  if (status === 'unproven_source_failure') {
    return { outcome: 'unproven', accept: 'skip', pick: 'skip', title: 'skip', files: 'skip',
      why: probe?.missClass || status, ...empty }
  }

  const pickBlock = probe?.productionSelection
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
  const accept = (status === 'ok' || status === 'fixed') ? 'pass' : 'fail'
  if (accept === 'fail') {
    return {
      outcome: unresolvedDelivery ? 'unproven' : 'failed',
      accept: 'fail',
      pick: 'fail',
      title: 'skip',
      files: 'skip',
      why: selectionFailureReason(probe?.missClass || status),
      ...empty
    }
  }

  const pickOk = !!pickBlock?.ok && !!pickBlock?.selected
  if (!pickOk) {
    return {
      outcome: unresolvedDelivery ? 'unproven' : 'failed',
      accept: 'pass',
      pick: 'fail',
      title: 'skip',
      files: 'skip',
      why: selectionFailureReason(pickBlock?.reason || 'no AutoGrab pick'),
      ...empty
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
  if (title === 'fail') {
    outcome = 'failed'
    why = `title ${conflicts.join(',') || 'contradicted'}`
  } else if (files === 'fail') {
    outcome = 'failed'
    why = `files ${conflicts.join(',') || 'contradicted'}`
  } else if (files === 'pass') {
    const finality = pickBlock?.operationalFinality
    const seeders = pickBlock?.selected?.seeders == null ? null : Number(pickBlock.selected.seeders)
    const sourceFinality = finality?.verdict === 'verified_measured_seeders' &&
      finality?.reason === 'source_measured_live_seeders' && Number.isFinite(seeders) && seeders > 0 &&
      Number(finality.seeders) === seeders
    // Live counts are provisional. The independent report re-decodes and binds the raw
    // receipt; this gate requires the harness's validated measurement and its evidence.
    const receipt = pickBlock?.selectedFileVerification?.seederScrape
    const trackerFinality = ['all_content_verified_selection_v4', 'all_content_verified_selection_v5', 'all_content_verified_selection_v6', 'all_content_verified_selection_v7', 'all_content_verified_selection_v8'].includes(pickBlock?.policy) && seeders == null &&
      finality?.verdict === 'verified_tracker_seeders' && finality?.reason === 'tracker_measured_live_seeders' &&
      Number.isSafeInteger(finality.seeders) && finality.seeders > 0 &&
      (receipt?.version === 'seeder-scrape-v1' ||
        (pickBlock?.selected?.host === 'sukebei' && receipt?.version === 'seeder-scrape-v2')) &&
      Array.isArray(receipt.hashes) && receipt.hashes.includes(String(pickBlock.selected.infoHash || '').toLowerCase())
    const measuredFinality = sourceFinality || trackerFinality
    outcome = measuredFinality ? 'certified' : 'unproven'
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
    why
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
    files: { pass: 0, fail: 0, unproven: 0, unavailable: 0, skip: 0 }
  }
}

export function addGateCounts (counts, gate) {
  counts.probed++
  counts[gate.outcome]++
  counts.accept[gate.accept]++
  counts.pick[gate.pick]++
  counts.title[gate.title]++
  counts.files[gate.files]++
  return counts
}

/** Entries that were actually attempted as a torrent grab. Skipped titles do not belong here. */
export function attemptedCount (counts) {
  return counts.certified + counts.failed + counts.unproven + counts.official
}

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
    pickTitle: gate.pickTitle,
    fileName: gate.fileName,
    conflicts: gate.conflicts
  }
}
