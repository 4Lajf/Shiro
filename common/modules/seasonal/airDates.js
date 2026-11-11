/**
 * A show's episode air dates as a list a viewer can read the weeks from (owner 2026-11-11: "make a ibutton in the context menu while
 * clicking an anime to see the airing dates of episodes so you can observe the week the episiode was delayed where there was no
 * episodes etc"): one row per episode, and between two episodes of a weekly show a row for each week that had none.
 *
 * Which weeks had none is the delay banner's own reading (delayNoticeCore.js `isBreakGap`, `skippedWeeks`, `SPLIT_GAP_DAYS`), so
 * the banner and this list name the same weeks as long as both call it. Dates and a countdown only (owner 2026-11-08: no "on
 * hiatus", no "7d late" wording).
 *
 * No store and no DOM (selftest: scripts/air-dates-selftest.mjs). AirDatesModal.svelte shows the rows; airDatesPanel.js reads the
 * air times.
 */
import { airTimes, weekly, isBreakGap, skippedWeeks, SPLIT_GAP_DAYS } from './delayNoticeCore.js'
import { humanDay, countdownWords } from '../humanDate.js'

const DAY = 86_400_000

/**
 * @typedef {{ kind: 'episode', episode: number, at: number, next: boolean }
 *   | { kind: 'none', at: number }
 *   | { kind: 'pause', from: number, to: number }} AirDateRow
 *   `none`: a week of a weekly show with no episode; `pause`: a longer stop (a planned split), from its first week without an
 *   episode to its last. Times in ms.
 */

/**
 * @param {Array<{ episode: number, airingAt: number }>} nodes AniList air times (seconds), in any order, repeats allowed
 * @param {{ now?: number }} [o]
 * @returns {AirDateRow[]} oldest first
 */
export function airDateRows (nodes, { now = Date.now() } = {}) {
  const times = airTimes(nodes)
  const everyWeek = weekly(times)
  const next = times.find((t) => t.at > now)
  /** @type {AirDateRow[]} */
  const rows = []
  for (let i = 0; i < times.length; i++) {
    const t = times[i]
    const prev = times[i - 1]
    if (prev && everyWeek && t.episode === prev.episode + 1 && isBreakGap(prev.at, t.at)) {
      const weeks = skippedWeeks(prev.at, t.at)
      if ((t.at - prev.at) / DAY > SPLIT_GAP_DAYS) {
        if (weeks.length) rows.push({ kind: 'pause', from: weeks[0], to: weeks[weeks.length - 1] })
      } else for (const at of weeks) rows.push({ kind: 'none', at })
    }
    rows.push({ kind: 'episode', episode: t.episode, at: t.at, next: t === next })
  }
  return rows
}

/**
 * A row's words: what, when, and for the next episode how long until it.
 * @param {AirDateRow} row
 * @param {{ now?: number, locale?: string }} [o]
 * @returns {{ what: string, when: string, countdown: string }}
 */
export function airDateWords (row, { now = Date.now(), locale = undefined } = {}) {
  const day = (at, weekday = true) => humanDay(at, { now, locale, relative: false, weekday, capital: true })
  if (row.kind === 'none') return { what: 'No episode', when: day(row.at), countdown: '' }
  if (row.kind === 'pause') return { what: 'No episodes', when: `${day(row.from, false)} to ${day(row.to, false)}`, countdown: '' }
  return { what: `Episode ${row.episode}`, when: day(row.at), countdown: row.next && row.at > now ? `in ${countdownWords((row.at - now) / 1000)}` : '' }
}

/** The row the list opens on: the next episode, else the last one. @param {AirDateRow[]} rows @returns {number} its index, -1 for none */
export function rowToOpenOn (rows) {
  const next = rows.findIndex((r) => r.kind === 'episode' && r.next)
  if (next >= 0) return next
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].kind === 'episode') return i
  return -1
}
