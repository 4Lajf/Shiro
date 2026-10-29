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
 *   - the modal's own title near-misses (wrong season / episode, naming drift, fan re-dubs).
 *
 * The walk-refusal rule is shared with the strict benchmark (`scripts/benchmark-verdict.mjs`),
 * which counts the same shows apart from PASS. Nothing here feeds a decision: the walk has
 * already refused these releases, and the section only shows them.
 */

export const POSSIBLY_INACCURATE_TITLE = 'Possibly inaccurate'

/** Section badges, by the reason a row is in the section. */
export const POSSIBLY_INACCURATE_BADGE = Object.freeze({
  files_unproven: 'Files don\'t prove this episode',
  oversized_unproven: 'Pack too big and unproven',
  index_name_only: 'Matched by name only',
  wrong_episode: 'Wrong episode?',
  wrong_season: 'Wrong season?'
})

/** The badge for a row of the section; any other title near-miss reads "Title unsure". */
export function possiblyInaccurateBadge (reason) {
  return Object.hasOwn(POSSIBLY_INACCURATE_BADGE, String(reason)) ? POSSIBLY_INACCURATE_BADGE[reason] : 'Title unsure'
}

/** The walk's refusals the section shows (`walkUnprovenReason`). */
export const WALK_UNPROVEN_REASONS = Object.freeze(['files_unproven', 'oversized_unproven'])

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
  for (const attempt of Array.isArray(walk?.attempts) ? walk.attempts : []) {
    const item = attempt?.result?.item
    const reason = walkUnprovenReason({
      decision: attempt?.decision,
      reason: attempt?.reason,
      verdict: attempt?.inspection?.verification?.verdict,
      oversized: pickAboveCeiling(attempt?.result?.pick)
    })
    const infoHash = hashOf(item?.infoHash)
    if (!reason || !infoHash || infoHash === delivered || records.some((prior) => prior.infoHash === infoHash)) continue
    records.push({ infoHash, title: item?.title, reason, size: item?.size, seeders: item?.seeders, seenAt })
  }
  return sanitizePossiblyInaccurate(records)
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
    if (!infoHash || !WALK_UNPROVEN_REASONS.includes(reason) || out.some((prior) => prior.infoHash === infoHash)) continue
    const seeders = Number(row?.seeders)
    out.push({
      infoHash,
      title: String(row?.title || '').slice(0, 500),
      reason,
      size: typeof row?.size === 'number' || typeof row?.size === 'string' ? row.size : null,
      seeders: Number.isFinite(seeders) && seeders >= 0 ? seeders : null,
      seenAt: typeof row?.seenAt === 'string' ? row.seenAt.slice(0, 40) : null
    })
    if (out.length >= RECORD_CAP) break
  }
  return out
}

/** @type {((target: any) => Array<{ btih: string, name?: string }>) | null} */
let nameOnlySource = null

/**
 * Connect (or, with null, disconnect) the release index's name-only answers (tier 5):
 * `(target) => [{ btih, name }]`. The app connects the hosted index API here once it exists;
 * until then nothing is connected. These answers are about 90% precise, so they are shown in
 * the section and never accepted.
 */
export function setReleaseIndexNameOnlySource (fn) {
  nameOnlySource = typeof fn === 'function' ? fn : null
}

/** The info hashes the index names (by name only) for the target's episode; none when nothing is connected. */
export function releaseIndexNameOnlyHashes (target) {
  if (!nameOnlySource || !target) return []
  try {
    const rows = nameOnlySource(target)
    return Array.isArray(rows) ? rows.map((row) => hashOf(row?.btih)).filter(Boolean) : []
  } catch {
    return []
  }
}
