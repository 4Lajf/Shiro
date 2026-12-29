/**
 * "Possibly inaccurate": the words of the modal's section for releases that look like the target but that the index server cannot
 * prove (its walk's refusals for lack of proof, name-only answers, near-misses, stale rows). The server sorts rows into the section
 * (`POST /rank` `sections.possible`, a row's `possibleReason`); this is only the section's title, badges, chip colours and hover
 * words. Nothing here decides anything: the walk and its records are the server's.
 */
import { humanDay } from '../../humanDate.js'

export const POSSIBLY_INACCURATE_TITLE = 'Possibly inaccurate'

/** Section badges, by the reason a row is in the section, in plain words (owner 2026-11-02: no internals). */
export const POSSIBLY_INACCURATE_BADGE = Object.freeze({
  // The files were read and did not show the episode; a big pack reads the same (its size is no part of the reason).
  files_unproven: 'Episode not confirmed',
  oversized_unproven: 'Episode not confirmed',
  index_name_only: 'Name match only',
  // The name matches, but it is also a related work's name and nothing else on the line tells them apart (`resolve.js`).
  shared_relation_alias: 'Related show',
  // `listingRefusal` (pick.js): an adult tracker's row for a non-adult show that nothing proves, and an NZB nothing can read.
  adult_tracker_unproven: 'Show not confirmed',
  name_unconfirmed: 'Show not confirmed',
  unread_delivery_unverified: 'Episode not confirmed',
  wrong_episode: 'Different episode',
  wrong_season: 'Different season',
  derivative_work: 'Fan re-dub',
  // Earlier index runs listed it, the latest doesn't (owner 2026-11-03: "a different colored label named stale").
  stale: 'Stale'
})

/**
 * Turn wishy-washy or question-mark badge strings from upstream indexes into straightforward statements.
 * @param {string} text
 * @returns {string}
 */
export function cleanReleaseBadgeText (text) {
  const s = String(text || '').trim()
  if (!s) return ''
  const lower = s.toLowerCase()
  if (lower === 'other episode?' || lower === 'wrong episode?' || lower === 'other episode') return 'Different episode'
  if (lower === 'other season?' || lower === 'wrong season?' || lower === 'other season') return 'Different season'
  if (lower === 'maybe a related show' || lower === 'related show?') return 'Related show'
  if (s.endsWith('?')) return s.replace(/\?+$/, '').trim()
  return s
}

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

/**
 * "12 Oct" or "Oct 12", in the viewer's own day-and-month order (humanDate.js; owner 2026-11-13: "Follow the viewer's Windows
 * setting."), with the year when it isn't this one; '' for no date.
 * @param {unknown} value @param {Date} [today] @param {string} [locale] for tests
 */
export function lastSeenDay (value, today = new Date(), locale = undefined) {
  const d = new Date(/** @type {any} */ (value))
  if (!value || !Number.isFinite(d.getTime())) return ''
  return humanDay(d, { now: today, locale, weekday: false, relative: false, shortMonth: true })
}

/**
 * A stale row's hover words, from the index's `staleReason` (src/live/episode-answers.mjs staleReasonOf). A reason the words do not
 * know (an older row, a build switch) keeps the older "Not found since <day>". Same words and answers as the index's copy
 * (anime-release-index stale-label-on-8d7b1be cd8530f), written as one test per line for this repo's lint.
 * @param {string | null | undefined} staleReason @param {string | null | undefined} lastSeenAt @param {Date} [today]
 */
export function staleWhy (staleReason, lastSeenAt, today = new Date()) {
  const day = lastSeenDay(lastSeenAt, today)
  const said = staleSaid(String(staleReason || ''))
  if (!said) return day ? `Not found since ${day}` : ''
  return day ? `Shiru chose this on ${day}. ${said}` : said
}

/** The sentence for a known `staleReason`, '' for any other. @param {string} why */
function staleSaid (why) {
  if (why.startsWith('still found, another copy')) return "It is still listed, but Shiru's latest search chose another download."
  if (why.startsWith('still found, nothing')) return "It is still listed, but Shiru's latest search chose nothing for this episode."
  if (why === 'refused: no_seeders') return 'At the latest search nobody was sharing it.'
  if (why.startsWith('refused:')) return "Shiru's latest search did not accept it."
  if (why.startsWith('tried, not delivered')) return "Shiru's latest search opened it and could not make sure it is this episode."
  if (why === 'no longer found') return 'It was not found at the latest search.'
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
