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
 * A stale row's hover words, from the index's `staleReason` (src/live/episode-answers.mjs staleReasonOf; stale audit 2026-11-06: every
 * stale row then read "not in the newest Shiru answer" while all were still listed). A reason the words do not know (an older row, a
 * build switch) keeps the older "Not seen since <day>". Same words and answers as the index's copy (anime-release-index
 * stale-label-on-8d7b1be cd8530f), written as one test per line for this repo's lint.
 * @param {string | null | undefined} staleReason @param {string | null | undefined} lastSeenAt @param {Date} [today]
 */
export function staleWhy (staleReason, lastSeenAt, today = new Date()) {
  const day = lastSeenDay(lastSeenAt, today)
  const said = staleSaid(String(staleReason || ''))
  if (!said) return day ? `Not seen since ${day}` : ''
  return day ? `Last picked ${day}. ${said}` : said
}

/** The sentence for a known `staleReason`, '' for any other. @param {string} why */
function staleSaid (why) {
  if (why.startsWith('still found, another copy')) return 'Still listed, but a newer check picked another copy.'
  if (why.startsWith('still found, nothing')) return 'Still listed, but the newest check picked nothing for this episode.'
  if (why === 'refused: no_seeders') return 'The newest check found no seeders.'
  if (why.startsWith('refused:')) return 'The newest check turned it down.'
  if (why.startsWith('tried, not delivered')) return 'The newest check opened it and could not confirm the episode.'
  if (why === 'no longer found') return 'The newest check no longer finds it.'
  return ''
}

/**
 * Why a row sits in the section: one plain sentence for the badge's tooltip, or '' when the badge already says it. What the file check left open stays in the record
 * (`uncertainties`) and out of the words (owner 2026-11-02: no internals).
 * @param {string | undefined} reason the row's `rejectReason`
 * @param {string[] | undefined} [_uncertainties] the record's `uncertainties`, not worded
 * @param {{ lastSeenAt?: string | null, staleReason?: string | null } | null} [row] a stale row's last sighting and the index's reason
 */
export function possiblyInaccurateWhy (reason, _uncertainties = [], row = null) {
  if (reason === STALE_REASON) return staleWhy(row?.staleReason, row?.lastSeenAt)
  if (reason === 'files_unproven' || reason === 'oversized_unproven' || reason === 'unread_delivery_unverified') return 'Its files don\'t show which episode it is.'
  // Every other badge says it all (owner 2026-11-02: no tooltip repeats its label), so it carries no sentence.
  if (reason === 'adult_tracker_unproven') return 'From an adult site, and nothing confirms the show.'
  return ''
}
