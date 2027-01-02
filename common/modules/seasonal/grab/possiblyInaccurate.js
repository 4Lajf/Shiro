/**
 * "Unconfirmed": the words and filtering for the modal's section of releases whose names do not clearly state which episode they are
 * (the server's `sections.possible` and a row's `possibleReason`). Releases that clearly belong to another episode or another season
 * are dropped from both Unconfirmed and Raw list; only genuinely ambiguous or stale rows stay listed.
 */
import { humanDay } from '../../humanDate.js'
import { disambiguateLongRunningRelease, lookupLongRunningShow } from './longRunningDisambiguation.js'

export const POSSIBLY_INACCURATE_TITLE = 'Unconfirmed'

/** Reasons that explicitly state a release is another episode or another season, never shown in Unconfirmed or Raw list. */
export const NOT_THIS_EPISODE = Object.freeze(new Set(['wrong_episode', 'wrong_season']))

const SEASON_WORD = '(?:seasons?|saison|temporada|staffel|stagione|сезон)'
const SEASON_RES = [
  /(?:^|[^\p{L}\p{N}_])(\d{1,2})(?:st|nd|rd|th)\s+season(?=$|[^\p{L}\p{N}_])/giu,
  new RegExp(
    `(?:^|[^\\p{L}\\p{N}_])(?:${SEASON_WORD}\\s*|[ST])0*\\d{1,2}(?!\\d)(?:(?:-|(?<!\\S)\\s*(?:[~–+&,/]|\\bto\\b|\\band\\b)\\s*|\\s*(?:[~–+&,/]|\\bto\\b|\\band\\b)\\s*|\\s*-\\s*(?=S))(?:${SEASON_WORD}\\s*|S)?0*\\d{1,2}(?![\\dpx]))*`,
    'giu'
  ),
  /(?:^|[^\p{L}\p{N}_])(?:TV|ТВ)-(\d)(?=$|[^\p{L}\p{N}_])/gu
]
const CJK_DIGITS = '一二三四五六七八九'
const CJK_SEASON_RE = /第\s*([一二三四五六七八九]|\d{1,2})\s*[期季]/gu
const ROMAN_SEASON = Object.freeze({ II: 2, III: 3, IV: 4, V: 5, VI: 6 })
const ROMAN_SEASON_RE = /\s(II|III|IV|V|VI)(?=\s*(?:[:-]|$))/
const FINAL_SEASON_RE = /\bfinal\s+season\b|ファイナル\s*シーズン|最[终終]\s*[季期]/i
const TITLE_FINAL_RE = /\bfinal\b|ファイナル|最[终終]/i
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * The season numbers a release or show title states, filling every season between the lowest and highest named
 * (so "S1-S3" covers {1, 2, 3}). When `titles` are given, also matches "<Show Title> 2..9".
 * @param {string | null | undefined} text
 * @param {string[]} [titles]
 * @returns {Set<number>}
 */
export function seasonsNamed (text, titles = []) {
  const t = String(text || '')
    .replace(/\b(?:flac|l?pcm|alac|wav)[\s._-]*S(?:16|24|32)\b/gi, ' ')
    .replace(/[_.]+/g, ' ')
  /** @type {Set<number>} */
  const found = new Set()
  for (const rx of SEASON_RES) {
    rx.lastIndex = 0
    let m
    while ((m = rx.exec(t)) !== null) {
      for (const n of m[0].match(/\d+/g) || []) found.add(Number(n))
    }
  }
  CJK_SEASON_RE.lastIndex = 0
  let cm
  while ((cm = CJK_SEASON_RE.exec(t)) !== null) {
    const raw = cm[1]
    const n = /^\d+$/.test(raw) ? Number(raw) : CJK_DIGITS.indexOf(raw) + 1
    if (n > 0) found.add(n)
  }
  for (const rawName of titles || []) {
    const name = String(rawName || '').replace(/[_.]+/g, ' ').trim()
    if (name.length <= 3) continue
    const rx = new RegExp(`${escapeRegex(name)}\\s+([2-9])(?![\\d.])(?!\\s*(?:of\\b|/\\s*\\d))`, 'gi')
    let tm
    while ((tm = rx.exec(t)) !== null) found.add(Number(tm[1]))
  }
  found.delete(0)
  if (!found.size) return found
  const lo = Math.min(...found)
  const hi = Math.max(...found)
  /** @type {Set<number>} */
  const span = new Set()
  for (let i = lo; i <= hi; i++) span.add(i)
  return span
}

/**
 * The season numbers stated by a show's own titles (including Roman numerals like "Show II").
 * @param {string[]} [titles]
 * @returns {Set<number>}
 */
export function seasonOfTitles (titles = []) {
  /** @type {Set<number>} */
  const found = new Set()
  for (const raw of titles || []) {
    const s = String(raw || '')
    for (const n of seasonsNamed(s)) found.add(n)
    const m = ROMAN_SEASON_RE.exec(s)
    if (m) found.add(ROMAN_SEASON[m[1]])
  }
  return found
}

/**
 * The season of the current show: either stated by its titles, or agreed on by a strict majority (>= 2) of confirmed releases.
 * Empty when unknown, so nothing is judged by season.
 * @param {Record<string, any[]> | null | undefined} sections
 * @param {string[]} [titles]
 * @returns {Set<number>}
 */
export function inferOwnSeason (sections, titles = []) {
  const cleanTitles = (titles || []).filter(Boolean)
  const own = seasonOfTitles(cleanTitles)
  if (own.size) return own
  if (!sections || typeof sections !== 'object') return own
  /** @type {Map<number, number>} */
  const votes = new Map()
  let total = 0
  for (const name of ['recommended', 'usenet', 'foreign', 'unseeded']) {
    const rows = Array.isArray(sections[name]) ? sections[name] : []
    for (const r of rows) {
      if (!r || typeof r !== 'object') continue
      const named = seasonsNamed(r.title)
      if (named.size === 1) {
        const [s] = named
        votes.set(s, (votes.get(s) || 0) + 1)
        total++
      }
    }
  }
  let topSeason = null
  let topCount = 0
  for (const [s, count] of votes) {
    if (count > topCount) { topSeason = s; topCount = count }
  }
  if (topSeason != null && topCount >= 2 && topCount * 2 > total) own.add(topSeason)
  return own
}

/**
 * Whether a doubtful release clearly belongs to another episode or another season and should be hidden everywhere.
 * @param {any} row
 * @param {{ ownSeason?: Set<number> | null, titles?: string[], anilistId?: number | null, episode?: number | null, totalEpisodes?: number | null, format?: string }} [o]
 */
export function isClearlyElsewhere (row, { ownSeason = null, titles = [], anilistId = null, episode = null, totalEpisodes = null, format = 'TV' } = {}) {
  if (!row || typeof row !== 'object') return false
  const reason = String(row.possibleReason ?? row.rejectReason ?? '')
  if (NOT_THIS_EPISODE.has(reason)) return true
  if (!reason || reason === STALE_REASON) return false
  const isLongRunning = Boolean(lookupLongRunningShow(anilistId, titles)) || Number(totalEpisodes) >= 50
  if (!isLongRunning && ownSeason && ownSeason.size) {
    const titleText = String(row.title || '')
    const ownFinal = (titles || []).some((t) => TITLE_FINAL_RE.test(String(t || '')))
    if (!ownFinal && FINAL_SEASON_RE.test(titleText)) return true
    const named = seasonsNamed(titleText, titles)
    if (named.size) {
      let overlaps = false
      for (const s of named) if (ownSeason.has(s)) { overlaps = true; break }
      if (!overlaps) return true
    }
  }
  const ep = Number(episode)
  if (Number.isSafeInteger(ep) && ep > 0) {
    const lr = disambiguateLongRunningRelease(row, {
      anilistId: Number(anilistId) || undefined,
      episode: ep,
      totalEpisodes: Number(totalEpisodes) || 0,
      titles,
      format
    })
    if (lr.verdict === 'ruled_out') return true
  }
  return false
}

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
  return day ? `Shiro chose this on ${day}. ${said}` : said
}

/** The sentence for a known `staleReason`, '' for any other. @param {string} why */
function staleSaid (why) {
  if (why.startsWith('still found, another copy')) return "It is still listed, but Shiro's latest search chose another download."
  if (why.startsWith('still found, nothing')) return "It is still listed, but Shiro's latest search chose nothing for this episode."
  if (why === 'refused: no_seeders') return 'At the latest search nobody was sharing it.'
  if (why.startsWith('refused:')) return "Shiro's latest search did not accept it."
  if (why.startsWith('tried, not delivered')) return "Shiro's latest search opened it and could not make sure it is this episode."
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
