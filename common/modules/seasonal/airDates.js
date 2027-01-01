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
 * @typedef {{ kind: 'episode', episode: number, at: number, next: boolean, dateOnly?: boolean, reason?: string, url?: string, urlLabel?: string }
 *   | { kind: 'none', at: number, reason?: string, url?: string, urlLabel?: string }
 *   | { kind: 'pause', from: number, to: number, reason?: string, url?: string, urlLabel?: string }} AirDateRow
 *   `none`: a week of a weekly show with no episode; `pause`: a longer stop (a planned split), from its first week without an
 *   episode to its last. Times in ms.
 */

/**
 * Convert an `ani.zip` `/v1/episodes` payload into air-time nodes for older shows where AniList has no `airingSchedules`.
 * Date-only values (`YYYY-MM-DD`) are placed at 12:00 UTC and tagged `dateOnly: true` so the UI doesn't invent a local clock time.
 * @param {{ episodes?: Record<string, any> } | null | undefined} mappings
 * @returns {Array<{ episode: number, airingAt: number, dateOnly?: boolean }>}
 */
export function aniZipAirTimes (mappings) {
  const eps = mappings?.episodes
  if (!eps || typeof eps !== 'object') return []
  /** @type {Array<{ episode: number, airingAt: number, dateOnly?: boolean }>} */
  const out = []
  for (const [key, row] of Object.entries(eps)) {
    if (!/^\d+$/.test(key)) continue
    const episode = Number(key)
    const utc = typeof row?.airDateUtc === 'string' && row.airDateUtc.includes('T') ? Date.parse(row.airDateUtc) : NaN
    if (Number.isFinite(utc) && utc > 0) {
      out.push({ episode, airingAt: Math.floor(utc / 1000) })
      continue
    }
    const raw = typeof row?.airDate === 'string' ? row.airDate : (typeof row?.airdate === 'string' ? row.airdate : '')
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim())
    if (m) {
      const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0)
      if (Number.isFinite(ms)) out.push({ episode, airingAt: Math.floor(ms / 1000), dateOnly: true })
    }
  }
  return out.sort((a, b) => a.episode - b.episode)
}

/** Find an AnimeSchedule delay record relevant to a break week or the episode right after it. */
function matchScheduleDelay (delays, breakAt, nextEpisode) {
  if (!Array.isArray(delays) || !delays.length) return null
  const match = delays.find((d) => {
    if (Number.isFinite(nextEpisode) && Number(d?.episode) === nextEpisode) return true
    const from = d?.delayedFrom ? Date.parse(d.delayedFrom) : NaN
    const until = d?.delayedUntil ? Date.parse(d.delayedUntil) : NaN
    if (Number.isFinite(from) && Number.isFinite(until) && breakAt >= from - 2 * DAY && breakAt <= until + 2 * DAY) return true
    return false
  })
  if (!match) return null
  const text = typeof match.text === 'string' ? match.text.trim() : ''
  const reason = text && !/^delayed$/i.test(text) ? text : undefined
  const url = typeof match.route === 'string' && match.route.trim() ? `https://animeschedule.net/anime/${encodeURIComponent(match.route.trim())}` : undefined
  return { reason, url, urlLabel: url ? 'AnimeSchedule' : undefined }
}

/**
 * @param {Array<{ episode: number, airingAt: number, dateOnly?: boolean }>} nodes air times (seconds), in any order, repeats allowed
 * @param {{ now?: number, delays?: any[] | null }} [o]
 * @returns {AirDateRow[]} oldest first
 */
export function airDateRows (nodes, { now = Date.now(), delays = null } = {}) {
  const dateOnlyByEp = new Map()
  for (const n of Array.isArray(nodes) ? nodes : []) {
    const ep = Number(n?.episode)
    if (Number.isFinite(ep) && !dateOnlyByEp.has(ep) && n?.dateOnly) dateOnlyByEp.set(ep, true)
  }
  const times = airTimes(nodes)
  const everyWeek = weekly(times)
  const next = times.find((t) => t.at > now)
  const noteFor = (at, nextEpisode) => {
    const sched = matchScheduleDelay(delays, at, nextEpisode)
    const extra = {}
    if (sched?.reason) extra.reason = sched.reason
    if (sched?.url) { extra.url = sched.url; extra.urlLabel = sched.urlLabel }
    return extra
  }
  /** @type {AirDateRow[]} */
  const rows = []
  for (let i = 0; i < times.length; i++) {
    const t = times[i]
    const prev = times[i - 1]
    if (prev && everyWeek && t.episode === prev.episode + 1 && isBreakGap(prev.at, t.at)) {
      const weeks = skippedWeeks(prev.at, t.at)
      if ((t.at - prev.at) / DAY > SPLIT_GAP_DAYS) {
        if (weeks.length) rows.push({ kind: 'pause', from: weeks[0], to: weeks[weeks.length - 1], ...noteFor(weeks[0], t.episode) })
      } else for (const at of weeks) rows.push({ kind: 'none', at, ...noteFor(at, t.episode) })
    }
    const row = { kind: 'episode', episode: t.episode, at: t.at, next: t === next }
    if (dateOnlyByEp.get(t.episode)) row.dateOnly = true
    rows.push(row)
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

/**
 * What is said when a load of air dates failed: the newest come first, and each later load ("Earlier episodes") brings earlier ones.
 * @param {{ page: number, shown: number }} o `page`: how many loads worked; `shown`: how many rows there are
 */
export function airDatesFailedLine ({ page, shown }) {
  const what = page > 0 ? 'Earlier episodes' : shown > 0 ? 'Newer air dates' : 'Air dates'
  return `${what} could not be loaded. Try again in a minute.`
}

/** The row the list opens on: the next episode, else the last one. @param {AirDateRow[]} rows @returns {number} its index, -1 for none */
export function rowToOpenOn (rows) {
  const next = rows.findIndex((r) => r.kind === 'episode' && r.next)
  if (next >= 0) return next
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].kind === 'episode') return i
  return -1
}
