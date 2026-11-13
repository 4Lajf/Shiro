/**
 * Dates as a person writes them, for every line the app words for the viewer (owner 2026-11-11, on "Episode 5 airs Sat Nov 14
 * 2026.": "make the date more human friednly than like a string of Date()").
 *
 *   humanDay(date)      "today", "tomorrow", "yesterday", else "Saturday, 14 November" (with the year only when it is another year)
 *   humanTime(date)     "17:30" or "5:30 PM"
 *   humanDayTime(date)  "today at 17:30", "Saturday, 14 November at 17:30"
 *   airsLine(what, at)  { line: "Episode 5 airs in 2d 5h 30m.", date: "Saturday, 14 November" }
 *
 * The words are English, as the rest of the app is. The viewer's locale decides what a locale decides here: whether the day or the
 * month comes first ("14 November" / "November 14") and whether the clock is a 24-hour one.
 *
 * No store and no DOM: pass `now` and `locale` in tests (scripts/human-date-selftest.mjs).
 */

const WORDS = 'en-GB'
const valid = (d) => d instanceof Date && !Number.isNaN(d.getTime())
const asDate = (v) => (v instanceof Date ? v : new Date(v == null || v === '' ? NaN : v))

/** Whether this locale writes the day before the month. @param {string | undefined} locale */
function dayFirst (locale) {
  try {
    const parts = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long' }).formatToParts(new Date(2026, 10, 14)).map((p) => p.type)
    return parts.indexOf('day') < parts.indexOf('month')
  } catch {
    return true
  }
}

/** Whether this locale's clock is a 12-hour one. @param {string | undefined} locale */
function twelveHour (locale) {
  try {
    return new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hour12 === true
  } catch {
    return false
  }
}

/** Whole calendar days from `now` to `date`, in local time. */
function daysFromToday (date, now) {
  const a = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((a.getTime() - b.getTime()) / 86_400_000)
}

/**
 * @param {Date | number | string} date
 * @param {{ now?: Date | number, locale?: string, weekday?: boolean, relative?: boolean, capital?: boolean, shortMonth?: boolean }} [o] `weekday: false`
 *   leaves the weekday out ("14 November"), `relative: false` never says today / tomorrow / yesterday, `capital` starts with a capital,
 *   `shortMonth` writes the month short ("14 Nov"), for a chip or a table column
 * @returns {string} '' for no date
 */
export function humanDay (date, { now = Date.now(), locale = undefined, weekday = true, relative = true, capital = false, shortMonth = false } = {}) {
  const d = asDate(date)
  const n = asDate(now)
  if (!valid(d) || !valid(n)) return ''
  const days = daysFromToday(d, n)
  let text = relative ? { 0: 'today', 1: 'tomorrow', [-1]: 'yesterday' }[days] : undefined
  if (!text) {
    const month = new Intl.DateTimeFormat(WORDS, { month: shortMonth ? 'short' : 'long' }).format(d)
    const first = dayFirst(locale)
    text = first ? `${d.getDate()} ${month}` : `${month} ${d.getDate()}`
    if (d.getFullYear() !== n.getFullYear()) text += first ? ` ${d.getFullYear()}` : `, ${d.getFullYear()}`
    if (weekday) text = `${new Intl.DateTimeFormat(WORDS, { weekday: 'long' }).format(d)}, ${text}`
  }
  return capital ? text.charAt(0).toUpperCase() + text.slice(1) : text
}

/** @param {Date | number | string} date @param {{ locale?: string }} [o] @returns {string} */
export function humanTime (date, { locale = undefined } = {}) {
  const d = asDate(date)
  if (!valid(d)) return ''
  return twelveHour(locale)
    ? new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }).format(d)
    : new Intl.DateTimeFormat(WORDS, { hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
}

/** @param {Date | number | string} date @param {Parameters<typeof humanDay>[1]} [o] @returns {string} */
export function humanDayTime (date, o = {}) {
  const day = humanDay(date, o)
  return day ? `${day} at ${humanTime(date, o)}` : ''
}

/** "2d 5h 30m", "5h 30m", "30m": the app's countdown words (util.js `countdown`), never less than "1m". @param {number} seconds */
export function countdownWords (seconds) {
  let s = Math.floor(Math.abs(seconds))
  const d = Math.floor(s / 86400)
  s -= d * 86400
  const h = Math.floor(s / 3600)
  s -= h * 3600
  const m = Math.floor(s / 60)
  if (d) return `${d}d ${h}h ${m}m`
  if (h) return `${h}h ${m}m`
  return `${m || 1}m`
}

/**
 * The line for something that has not aired yet (owner 2026-11-11: "make it "Episode 5 airs in DD:HH:MM and in hover the date
 * Saturday, 14 Nomvember"): a countdown in the line, the day for its hover text. No time known, or one already past: "hasn't
 * aired yet." and no hover text.
 * @param {string | null} what "Episode 5"; null for a film ("This movie comes out in ...")
 * @param {Date | number | string | null | undefined} at when it airs
 * @param {{ now?: Date | number, locale?: string }} [o]
 * @returns {{ line: string, date: string }}
 */
export function airsLine (what, at, { now = Date.now(), locale = undefined } = {}) {
  const t = asDate(at).getTime()
  const n = asDate(now).getTime()
  if (!(t > n)) return { line: what == null ? "This movie hasn't come out yet." : `${what} hasn't aired yet.`, date: '' }
  const left = countdownWords((t - n) / 1000)
  return { line: what == null ? `This movie comes out in ${left}.` : `${what} airs in ${left}.`, date: humanDay(t, { now: n, locale, relative: false, capital: true }) }
}
