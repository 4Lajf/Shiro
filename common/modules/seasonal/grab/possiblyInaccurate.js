/**
 * "Possibly inaccurate": releases that look like the target but that Shiru cannot prove.
 *
 * Three kinds of row land here, and none of them is ever crowned "Best Release" or taken by
 * AutoGrab:
 *
 *   - releases AutoGrab's verified walk inspected and refused for lack of proof only: the
 *     files read ambiguous for this episode (`delivery_unproven`), or the release was above
 *     the size ceiling and its files read ambiguous too (`over_size_band`, an oversized-tier
 *     pick or a pack-tier pick). A release the walk proved wrong (contradicted, unsafe),
 *     measured dead, found deleted on nyaa or could not read (metadata unavailable) is not
 *     "possibly" right and stays out;
 *   - the release index's name-only answers (its tier 5, about 90% precise), once the index
 *     API is hosted (`setReleaseIndexNameOnlySource`; nothing is connected until then);
 *   - the modal's own title near-misses (wrong season / episode, naming drift, fan re-dubs);
 *   - the modal's rows whose identity the shared judgement leaves undecided (`MODAL_IDENTITY_UNPROVEN`, modalJudge.js): the
 *     modal hides a release only when it is judged the wrong show or episode (owner, 2026-10-31).
 *
 * The walk-refusal rule is shared with the strict benchmark (`scripts/benchmark-verdict.mjs`),
 * which counts the same shows apart from PASS. Nothing here feeds a decision: the walk has
 * already refused these releases, and the section only shows them.
 */

export const POSSIBLY_INACCURATE_TITLE = 'Possibly inaccurate'

/** Section badges, by the reason a row is in the section. */
export const POSSIBLY_INACCURATE_BADGE = Object.freeze({
  files_unproven: 'Files don\'t prove this episode',
  // A large pack whose files were read and did not prove the episode: its size is no part of the reason.
  oversized_unproven: 'Pack\'s files don\'t prove this episode',
  index_name_only: 'Matched by name only',
  // The name matches, but it is also a related work's name and nothing else on the line tells them apart (`resolve.js`).
  shared_relation_alias: 'Name shared with a related work',
  // `listingRefusal` (pick.js): an adult tracker's row for a non-adult show that nothing proves, and an NZB nothing can read.
  adult_tracker_unproven: 'Adult tracker, not proven this show',
  unread_delivery_unverified: 'NZB files can\'t be checked',
  wrong_episode: 'Wrong episode?',
  wrong_season: 'Wrong season?'
})

/** The badge for a row of the section; any other title near-miss reads "Title unsure". */
export function possiblyInaccurateBadge (reason) {
  return Object.hasOwn(POSSIBLY_INACCURATE_BADGE, String(reason)) ? POSSIBLY_INACCURATE_BADGE[reason] : 'Title unsure'
}

/** The walk's refusals the section shows (`walkUnprovenReason`). */
export const WALK_UNPROVEN_REASONS = Object.freeze(['files_unproven', 'oversized_unproven'])

/**
 * The walk's own delivery of a release whose files it verified but whose seeders no tracker or peer could count
 * (`verified_delivery_availability_unknown`, verifiedSelection.js). Not "possibly inaccurate": the modal shows it in its own
 * section, "Seeders not confirmed — check manually" (owner, 2026-11-01: "output them but in a different section for user to
 * check manually maybe they have seeds"). Kept in the same per-episode record so it reaches the modal the same way.
 */
export const SEEDERS_UNMEASURED = 'seeders_unmeasured'
/** Every reason a stored record may carry. */
const RECORD_REASONS = Object.freeze([...WALK_UNPROVEN_REASONS, SEEDERS_UNMEASURED])

/** Records kept per episode; the walk inspects at most 15 releases. */
const RECORD_CAP = 15

/**
 * Why a delivery attempt is "possibly inaccurate", or null: refused only because its files do
 * not prove the target's episode. `oversized` says the pick sat above the size ceiling (the
 * oversized tier or the pack tier); an attempt refused `over_size_band` is oversized by its
 * reason. The one definition the walk's record and the benchmark's bucket both read.
 *
 * @param {{ decision?: string, reason?: string, verdict?: string | null, oversized?: boolean }} attempt
 * @returns {'files_unproven' | 'oversized_unproven' | null}
 */
export function walkUnprovenReason ({ decision, reason, verdict, oversized = false } = {}) {
  if (decision === 'accepted' || verdict !== 'ambiguous') return null
  if (reason === 'over_size_band') return 'oversized_unproven'
  if (reason === 'delivery_unproven') return oversized ? 'oversized_unproven' : 'files_unproven'
  return null
}

/** True when the pick that produced an attempt sat above the size ceiling (`pick.js`). */
export function pickAboveCeiling (pick) {
  return !!pick && (!!pick.sizeFallback || pick.selectedFilesSize?.pending === true)
}

/**
 * True when a walk attempt was oversized: its pick sat above the ceiling, or the walk set it aside for its measured size (the
 * `sizeSetAside` mark, profile v85: the attempt then keeps its own reason, `delivery_unproven`, instead of `over_size_band`).
 * @param {{ sizeSetAside?: boolean } | null | undefined} attempt
 * @param {any} pick
 */
export function attemptOversized (attempt, pick) {
  return attempt?.sizeSetAside === true || pickAboveCeiling(pick)
}

const hashOf = (/** @type {unknown} */ value) => {
  const hash = String(value || '').trim().toLowerCase()
  return /^[a-f0-9]{40}$/.test(hash) ? hash : null
}

/**
 * The records the app keeps about one walk (`selectVerifiedRelease`): one per release it refused
 * for lack of proof, newest walk only. The delivered release is never one of them.
 *
 * @param {{ attempts?: any[], result?: any } | null | undefined} walk
 * @param {string} [seenAt]
 */
export function possiblyInaccurateFromWalk (walk, seenAt = new Date().toISOString()) {
  const delivered = hashOf(walk?.result?.item?.infoHash)
  /** @type {any[]} */
  const records = []
  // A delivery whose swarm nobody could count: kept first, so the cap never drops it (`SEEDERS_UNMEASURED`).
  if (delivered && walk?.reason === 'verified_delivery_availability_unknown') {
    const item = walk.result.item
    records.push({ infoHash: delivered, title: item?.title, reason: SEEDERS_UNMEASURED, size: item?.size, seeders: item?.seeders, seenAt })
  }
  for (const attempt of Array.isArray(walk?.attempts) ? walk.attempts : []) {
    const item = attempt?.result?.item
    const reason = walkUnprovenReason({
      decision: attempt?.decision,
      reason: attempt?.reason,
      verdict: attempt?.inspection?.verification?.verdict,
      oversized: attemptOversized(attempt, attempt?.result?.pick)
    })
    const infoHash = hashOf(item?.infoHash)
    if (!reason || !infoHash || infoHash === delivered || records.some((prior) => prior.infoHash === infoHash)) continue
    records.push({ infoHash, title: item?.title, reason, size: item?.size, seeders: item?.seeders, seenAt,
      uncertainties: attempt?.inspection?.verification?.uncertainties })
  }
  return sanitizePossiblyInaccurate(records)
}

/** The inspection's open questions a record keeps: bounded codes (`manifest_unproven_season_numbering`). */
export function uncertaintyCodes (list) {
  return [...new Set((Array.isArray(list) ? list : []).map((code) => String(code ?? '').trim())
    .filter((code) => /^[a-z0-9_:]{1,80}$/.test(code)))].slice(0, 8)
}

/**
 * An inspection code as words: where it was read (`candidate_`, `manifest_`, `selected_file_`) and
 * the word "unproven" are dropped, so `manifest_unproven_season_numbering` reads `season numbering`.
 */
const uncertaintyText = (/** @type {string} */ code) => code.replace(/:.*$/, '')
  .replace(/^(candidate|manifest|selected_file)_/, '').split('_').filter((word) => word && word !== 'unproven').join(' ')

/**
 * Why a row sits in the section, one line under its badge: for a walk refusal, what the file
 * check left open (each question once).
 * @param {string | undefined} reason the row's `rejectReason`
 * @param {string[] | undefined} [uncertainties] the record's `uncertainties`
 */
export function possiblyInaccurateWhy (reason, uncertainties = []) {
  const open = [...new Set(uncertaintyCodes(uncertainties).map(uncertaintyText).filter(Boolean))]
  const unclear = open.length ? ` (unclear: ${open.join(', ')})` : ''
  if (reason === 'files_unproven') return `AutoGrab opened its file list and could not prove it holds this episode${unclear}.`
  // A large pack, opened like any other: its size is no part of the reason (size only orders releases).
  if (reason === 'oversized_unproven') return `AutoGrab opened this pack's file list and could not prove it holds this episode${unclear}.`
  if (reason === 'index_name_only') return 'The release index matched it by name only.'
  if (reason === 'wrong_episode') return 'Title names another episode.'
  if (reason === 'wrong_season') return 'Title names another season.'
  if (reason === 'derivative_work') return 'Fan re-dub, or a bundle that includes one.'
  return 'Title only partly matches.'
}

/**
 * The fixed fields of a stored record, or nothing: the ledger re-reads every record it is
 * handed through this, so a malformed event cannot store more.
 * @param {unknown} list
 */
export function sanitizePossiblyInaccurate (list) {
  if (!Array.isArray(list)) return []
  /** @type {any[]} */
  const out = []
  for (const row of list) {
    const infoHash = hashOf(row?.infoHash)
    const reason = String(row?.reason || '')
    if (!infoHash || !RECORD_REASONS.includes(reason) || out.some((prior) => prior.infoHash === infoHash)) continue
    const seeders = Number(row?.seeders)
    out.push({
      infoHash,
      title: String(row?.title || '').slice(0, 500),
      reason,
      size: typeof row?.size === 'number' || typeof row?.size === 'string' ? row.size : null,
      seeders: Number.isFinite(seeders) && seeders >= 0 ? seeders : null,
      seenAt: typeof row?.seenAt === 'string' ? row.seenAt.slice(0, 40) : null,
      uncertainties: uncertaintyCodes(row?.uncertainties)
    })
    if (out.length >= RECORD_CAP) break
  }
  return out
}

/** @type {((target: any) => Array<{ btih: string, name?: string, size?: number | string | null }>) | null} */
let nameOnlySource = null

/**
 * Connect (or, with null, disconnect) the release index's name-only answers (tier 5):
 * `(target) => [{ btih, name, size }]`. The app connects the hosted index API here once it exists;
 * until then nothing is connected ("API only, wait for hosting"). These answers are about 90%
 * precise, so they are shown in the section and never accepted.
 */
export function setReleaseIndexNameOnlySource (fn) {
  nameOnlySource = typeof fn === 'function' ? fn : null
}

/**
 * The index's name-only answers for the target's episode, as `{ infoHash, title, size }`: the name
 * and size let the section list a release the search did not return. None when nothing is
 * connected, and none when the source fails.
 */
export function releaseIndexNameOnlyAnswers (target) {
  if (!nameOnlySource || !target) return []
  try {
    const rows = nameOnlySource(target)
    /** @type {Array<{ infoHash: string, title: string | null, size: number | string | null }>} */
    const out = []
    for (const row of Array.isArray(rows) ? rows : []) {
      const infoHash = hashOf(row?.btih)
      if (!infoHash || out.some((prior) => prior.infoHash === infoHash)) continue
      out.push({ infoHash, title: typeof row?.name === 'string' && row.name.trim() ? row.name.trim().slice(0, 500) : null,
        size: typeof row?.size === 'number' || typeof row?.size === 'string' ? row.size : null })
    }
    return out
  } catch {
    return []
  }
}
