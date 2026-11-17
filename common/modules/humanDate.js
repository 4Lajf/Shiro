/**
 * Dates as a person writes them, for every line the app words for the viewer (owner 2026-11-11, on "Episode 5 airs Sat Nov 14
 * 2026.": "make the date more human friednly than like a string of Date()").
 *
 *   humanDay(date)      "today", "tomorrow", "yesterday", else "Saturday, 14 November" (with the year only when it is another year)
 *   humanTime(date)     "17:30" or "5:30 PM"
 *   humanDayTime(date)  "today at 17:30", "Saturday, 14 November at 17:30"
 *   airsLine(what, at)  { line: "Episode 5 airs in 2d 5h 30m.", date: "Saturday, 14 November" }
 *
 * The words are English, as the rest of the app is. The ORDER and the clock are the viewer's own:
 * - on Windows, the patterns the viewer set by hand (owner 2026-11-13: "yes" to "Should it follow your hand-set patterns
 *   exactly?" and to the clock): the time pattern for every clock time ("17:30" or "5:30 PM"), the long-date pattern for a date
 *   in words ("Saturday, November 14"; its weekday left out where a line leaves it out; the year as the pattern says, owner
 *   2026-11-14, R448), and the short-date pattern, exactly as set, where a date stands by itself in a column or a chip
 *   ("2026-11-14"). The app's start hands them in once (`setDatePatterns`; humanDateSetup.js, windowsPatterns.js);
 * - without them (not Windows, or a pattern that is no date), the viewer's language and region decide what they decided
 *   before: whether the day or the month comes first, and whether the clock is a 24-hour one.
 * This is the one place that decides it: every date and time the app words goes through here.
 *
 * No store and no DOM: pass `now` and `locale` in tests (scripts/human-date-selftest.mjs); `patterns` there too.
 */
import { readPatterns, without, writeDate, writeTime } from './windowsPatterns.js'

/** The viewer's hand-set patterns (windowsPatterns.js `readPatterns`), or null. */
let PATTERNS = null
/**
 * Hand in the viewer's patterns as Windows holds them (`{ shortDate, longDate, shortTime, am, pm }`), once at the app's start;
 * null or nothing usable: the language and region decide. Returns what is used.
 * @param {any} raw
 */
export function setDatePatterns (raw) {
  PATTERNS = readPatterns(raw)
  return PATTERNS
}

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
 * @param {{ now?: Date | number, locale?: string, weekday?: boolean, relative?: boolean, capital?: boolean, shortMonth?: boolean, patterns?: any }} [o] `weekday: false`
 *   leaves the weekday out ("14 November"), `relative: false` never says today / tomorrow / yesterday, `capital` starts with a capital,
 *   `shortMonth`: the date stands by itself in a chip or a table column: the viewer's short-date pattern exactly ("2026-11-14"),
 *   else the month written short ("14 Nov"); `patterns`: for tests, in place of the ones handed in at the start
 * @returns {string} '' for no date
 */
export function humanDay (date, { now = Date.now(), locale = undefined, weekday = true, relative = true, capital = false, shortMonth = false, patterns = PATTERNS } = {}) {
  const d = asDate(date)
  const n = asDate(now)
  if (!valid(d) || !valid(n)) return ''
  const days = daysFromToday(d, n)
  let text = relative ? { 0: 'today', 1: 'tomorrow', [-1]: 'yesterday' }[days] : undefined
  // The viewer's own patterns: the short date as it is set, or the long date without what this line leaves out.
  if (!text && shortMonth && patterns?.shortDate) text = writeDate(d, patterns.shortDate)
  // The year as the pattern says (owner 2026-11-14, R448: "the year as the pattern says").
  if (!text && patterns?.longDate) text = writeDate(d, without(patterns.longDate, { weekday }), { shortNames: shortMonth })
  if (!text) {
    const month = new Intl.DateTimeFormat(WORDS, { month: shortMonth ? 'short' : 'long' }).format(d)
    const first = dayFirst(locale)
    text = first ? `${d.getDate()} ${month}` : `${month} ${d.getDate()}`
    if (d.getFullYear() !== n.getFullYear()) text += first ? ` ${d.getFullYear()}` : `, ${d.getFullYear()}`
    if (weekday) text = `${new Intl.DateTimeFormat(WORDS, { weekday: 'long' }).format(d)}, ${text}`
  }
  return capital ? text.charAt(0).toUpperCase() + text.slice(1) : text
}

/** @param {Date | number | string} date @param {{ locale?: string, patterns?: any }} [o] @returns {string} */
export function humanTime (date, { locale = undefined, patterns = PATTERNS } = {}) {
  const d = asDate(date)
  if (!valid(d)) return ''
  if (patterns?.time) return writeTime(d, patterns.time, patterns)
  return twelveHour(locale)
    ? new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }).format(d)
    : new Intl.DateTimeFormat(WORDS, { hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
}

/** @param {Date | number | string} date @param {Parameters<typeof humanDay>[1]} [o] @returns {string} */
export function humanDayTime (date, o = {}) {
  const day = humanDay(date, o)
  return day ? `${day} at ${humanTime(date, o)}` : ''
}

/** The weekday short, in English ("Fri"): a column's head, the day beside an air time. @param {Date | number | string} date @returns {string} */
export function humanWeekday (date) {
  const d = asDate(date)
  return valid(d) ? new Intl.DateTimeFormat(WORDS, { weekday: 'short' }).format(d) : ''
}

/**
 * A day beside its weekday or in a range, short: "Nov 9" / "9 Nov", with the year only when asked ("Nov 15, 2026").
 * @param {Date | number | string} date @param {{ year?: boolean, locale?: string, patterns?: any }} [o] @returns {string}
 */
export function humanMonthDay (date, { year = false, locale = undefined, patterns = PATTERNS } = {}) {
  const d = asDate(date)
  if (!valid(d)) return ''
  if (patterns?.longDate) return writeDate(d, without(patterns.longDate, { weekday: false, year }), { shortNames: true })
  const month = new Intl.DateTimeFormat(WORDS, { month: 'short' }).format(d)
  const first = dayFirst(locale)
  const text = first ? `${d.getDate()} ${month}` : `${month} ${d.getDate()}`
  return year ? (first ? `${text} ${d.getFullYear()}` : `${text}, ${d.getFullYear()}`) : text
}

/**
 * A date by the viewer's own Windows pattern only, for the original author's date lines (owner 2026-11-14, R422: "Change all
 * five: each uses my Windows pattern (the short date in rows, the long date in sentences)."): '' without a usable pattern, so
 * his line keeps its own words then (`windowsDate(d) || hisOwn(d)`).
 * @param {Date | number | string} date
 * @param {{ long?: boolean, day?: boolean, weekday?: boolean, patterns?: any }} [o] `long`: the long-date pattern (a date in a
 *   sentence), else the short-date one (a date in a row); `day: false`: the month and year only; `weekday: false`: no weekday
 * @returns {string}
 */
export function windowsDate (date, { long = true, day = true, weekday = false, patterns = PATTERNS } = {}) {
  const d = asDate(date)
  const list = long ? patterns?.longDate : patterns?.shortDate
  if (!valid(d) || !list) return ''
  return writeDate(d, without(list, { weekday, day }))
}

/** A week (or any span of days) by its two ends: "Nov 9 – Nov 15, 2026". @param {Date | number | string} start @param {Date | number | string} end @param {Parameters<typeof humanMonthDay>[1]} [o] */
export function humanDayRange (start, end, o = {}) {
  const a = humanMonthDay(start, { ...o, year: false })
  const b = humanMonthDay(end, { ...o, year: true })
  return a && b ? `${a} – ${b}` : ''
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
