/**
 * "Possibly inaccurate": the words of the modal's section for releases that look like the target but that the index server cannot
 * prove (its walk's refusals for lack of proof, name-only answers, near-misses, stale rows). The server sorts rows into the section
 * (`POST /rank` `sections.possible`, a row's `possibleReason`); this is only the section's title, badges, chip colours and hover
 * words. Nothing here decides anything (port audit 6 G5: the walk and its records are the server's).
 */

export const POSSIBLY_INACCURATE_TITLE = 'Possibly inaccurate'

/** Section badges, by the reason a row is in the section, in plain words (owner 2026-11-02: no internals). */
export const POSSIBLY_INACCURATE_BADGE = Object.freeze({
  // The files were read and did not show the episode; a big pack reads the same (its size is no part of the reason).
  files_unproven: 'Episode not confirmed',
  oversized_unproven: 'Episode not confirmed',
  index_name_only: 'Name match only',
  // The name matches, but it is also a related work's name and nothing else on the line tells them apart (`resolve.js`).
  shared_relation_alias: 'Maybe a related show',
  // `listingRefusal` (pick.js): an adult tracker's row for a non-adult show that nothing proves, and an NZB nothing can read.
  adult_tracker_unproven: 'Show not confirmed',
  unread_delivery_unverified: 'Episode not confirmed',
  wrong_episode: 'Other episode?',
  wrong_season: 'Other season?',
  derivative_work: 'Fan re-dub',
  // Earlier index runs listed it, the latest doesn't (owner 2026-11-03: "a different colored label named stale").
  stale: 'Stale'
})

/** The reason of the index's stale rows: first in the section, never taken by AutoGrab. */
export const STALE_REASON = 'stale'

/** The badge for a row of the section; any other title near-miss reads "Name differs". */
export function possiblyInaccurateBadge (reason) {
  return Object.hasOwn(POSSIBLY_INACCURATE_BADGE, String(reason)) ? POSSIBLY_INACCURATE_BADGE[reason] : 'Name differs'
}

/** The badge's chip class in the card palette (TorrentCard.svelte): Stale in its own colour, every other reason the caution one. */
export function possiblyInaccurateTone (reason) {
  return reason === STALE_REASON ? 'chip-bad' : 'chip-warn'
}

/** "12 Oct", with the year when it isn't this one; '' for no date. @param {unknown} value @param {Date} [today] */
export function lastSeenDay (value, today = new Date()) {
  const d = new Date(/** @type {any} */ (value))
  if (!value || !Number.isFinite(d.getTime())) return ''
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) }).format(d)
}

/**
 * Per-release words for a walk's refusal code, as a stale row's `staleReason` carries it (`refused: <code>`). A code not listed
 * here is never shown (owner 2026-11-05: "remove other too technical terms from the app"): the row reads "no longer picked".
 */
const STALE_REFUSAL_WORDS = Object.freeze({
  no_seeders: 'it has no seeders',
  wrong_episode: 'it reads as another episode',
  wrong_season: 'it reads as another season',
  wrong_sibling: 'it reads as a related movie or side story',
  not_trusted: 'it is not trusted on Nyaa',
  blacklisted_group: 'its group is blocked',
  remake: 'it is a re-encode',
  derivative_work: 'it is a fan re-dub',
  raw_disc: 'it is a raw disc copy',
  junk_extra: 'it is an opening, ending or promo',
  private_tracker_only: 'it is only on a private tracker'
})

/**
 * The Stale chip's hover from the server's `staleReason` (index src/live/episode-answers.mjs `staleReasonOf`). "Not seen since" only
 * when the newest answer no longer finds it: the 2026-11-06 stale audit found all 35 served stale rows still in the newest pool,
 * where "Not seen since" was false. Never a code or the raw reason.
 * @param {{ lastSeenAt?: string | null, staleReason?: string | null } | null} [row]
 */
export function staleWhy (row = null) {
  const day = lastSeenDay(row?.lastSeenAt)
  const since = day ? ` since ${day}` : ''
  const why = typeof row?.staleReason === 'string' ? row.staleReason.trim() : ''
  if (why === 'still found, another copy was picked') return 'Still listed; another copy was picked'
  if (why === 'still found, nothing was selected' || why === 'the newest Shiru answer selected nothing') return 'Still listed, but no longer picked'
  // The older runs' reason: the audit found these still listed, so it says only that the release stopped being picked.
  if (why === 'not in the newest Shiru answer') return `No longer picked${since}`
  const refused = /^refused: ([a-z0-9_]+)$/.exec(why)?.[1]
  if (refused === 'nyaa_deleted') return 'Deleted on Nyaa'
  if (refused) return Object.hasOwn(STALE_REFUSAL_WORDS, refused) ? `Still listed, but ${STALE_REFUSAL_WORDS[refused]}` : 'Still listed, but no longer picked'
  if (/^tried, not delivered: /.test(why)) return "Tried, but it couldn't be downloaded"
  // 'no longer found', 'not in the new build', and a row from before the reason existed.
  return day ? `Not seen since ${day}` : ''
}

/**
 * Why a row sits in the section: one plain sentence for the badge's tooltip, or '' when the badge already says it. What the file check left open stays in the record
 * (`uncertainties`) and out of the words (owner 2026-11-02: no internals).
 * @param {string | undefined} reason the row's `rejectReason`
 * @param {string[] | undefined} [_uncertainties] the record's `uncertainties`, not worded
 * @param {{ lastSeenAt?: string | null, staleReason?: string | null } | null} [row] a stale row's last sighting and why it went stale
 */
export function possiblyInaccurateWhy (reason, _uncertainties = [], row = null) {
  if (reason === STALE_REASON) return staleWhy(row)
  if (reason === 'files_unproven' || reason === 'oversized_unproven' || reason === 'unread_delivery_unverified') return 'Its files don\'t show which episode it is.'
  // Every other badge says it all (owner 2026-11-02: no tooltip repeats its label), so it carries no sentence.
  if (reason === 'adult_tracker_unproven') return 'From an adult site, and nothing confirms the show.'
  return ''
}
