/**
 * Dates and times written the way the viewer set them BY HAND in Windows (owner 2026-11-13: "yes" to "Should the clock follow
 * the Windows setting as well?" and to "Should it follow your hand-set patterns exactly?"). Windows keeps three patterns a
 * viewer can change by hand (Settings, Time & language, Region, "Change data formats"; in the registry under
 * HKCU\Control Panel\International): the short date ("yyyy-MM-dd"), the long date ("dddd, MMMM d, yyyy") and the time
 * ("HH:mm"). The app's window only knows the language and region, not these, so "11/14/2026" and "5:30 PM" came out where
 * Windows itself shows "2026-11-14" and "17:30".
 *
 * This file reads such a pattern and writes a date or a time by it. Pure: no clock, no store, no Windows. The names of days
 * and months are English, as the rest of the app is. humanDate.js is the one place that decides which pattern a line uses.
 *
 * The pattern letters (Windows' own): d dd (day), ddd dddd (weekday), M MM (month as a number), MMM MMMM (month by name),
 * y yy yyyy (year), g gg (era, left out); h hh (12-hour), H HH (24-hour), m mm, s ss, t tt (AM/PM marker); text between
 * single quotes is written as it is, and so is every other character.
 */

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const two = (n) => String(n).padStart(2, '0')

/** @typedef {{ kind: 'weekday' | 'day' | 'month' | 'year' | 'era' | 'hour' | 'minute' | 'second' | 'marker' | 'text', letter?: string, count?: number, text?: string }} Piece */

/**
 * A pattern as its pieces. `letters`: which letters are fields ('date' or 'time'); every other character is text.
 * @param {string} pattern @param {'date' | 'time'} what @returns {Piece[]}
 */
export function pieces (pattern, what) {
  const kinds = what === 'date' ? { d: 'day', M: 'month', y: 'year', g: 'era' } : { h: 'hour', H: 'hour', m: 'minute', s: 'second', t: 'marker' }
  /** @type {Piece[]} */
  const out = []
  const text = (s) => { if (!s) return; const last = out[out.length - 1]; if (last?.kind === 'text') last.text += s; else out.push({ kind: 'text', text: s }) }
  const src = String(pattern ?? '')
  for (let i = 0; i < src.length;) {
    const c = src[i]
    if (c === "'") {
      // Text between single quotes; two quotes in a row are one quote.
      let j = i + 1
      let quoted = ''
      for (; j < src.length; j++) {
        if (src[j] === "'") { if (src[j + 1] === "'") { quoted += "'"; j++; continue } break }
        quoted += src[j]
      }
      text(j === i + 1 && src[j] === "'" ? '' : quoted)
      i = j + 1
      continue
    }
    if (kinds[c]) {
      let n = 1
      while (src[i + n] === c) n++
      const kind = c === 'd' && n >= 3 ? 'weekday' : kinds[c]
      out.push({ kind, letter: c, count: n })
      i += n
      continue
    }
    text(c)
    i++
  }
  return out
}

/** Whether a piece of text between two fields only separates them (spaces and punctuation), or belongs to the field before it (a word, a unit sign). */
const separates = (text) => !/[\p{L}\p{N}]/u.test(text || '')

/**
 * A date pattern's pieces without some of its fields: the weekday and / or the year. A field goes with the text that belongs
 * to it (a unit word after it) and with ONE separator: the one after it when it was the first field, else the one before it.
 * @param {Piece[]} list @param {{ weekday?: boolean, year?: boolean, day?: boolean }} [keep] false leaves that field out
 *   (`day: false`: a month and its year only, "November 2026" or "2026-11")
 * @returns {Piece[]}
 */
export function without (list, { weekday = true, year = true, day = true } = {}) {
  let out = list.map((p) => ({ ...p }))
  const drop = (kind) => {
    for (;;) {
      const i = out.findIndex((p) => p.kind === kind)
      if (i < 0) return
      const firstField = !out.slice(0, i).some((p) => p.kind !== 'text')
      let from = i
      let to = i + 1
      // The text that belongs to the field (a unit word right after it).
      if (out[to]?.kind === 'text' && !separates(out[to].text)) to++
      const before = out[from - 1]?.kind === 'text' && separates(out[from - 1].text) ? out[from - 1].text : null
      const after = out[to]?.kind === 'text' && separates(out[to].text) && out[to + 1] ? out[to].text : null
      // A field between two others goes with the longer separator: "MMMM d, yyyy" without its day is "MMMM yyyy", not "MMMM, yyyy".
      if (firstField || (before != null && after != null && after.length > before.length)) { if (after != null || (firstField && out[to]?.kind === 'text' && separates(out[to].text))) to++ } else if (before != null) from--
      out = [...out.slice(0, from), ...out.slice(to)]
    }
  }
  if (!weekday) drop('weekday')
  if (!year) { drop('year'); drop('era') }
  if (!day) { drop('day'); drop('weekday') }
  // No separator is left at either end.
  while (out[0]?.kind === 'text' && separates(out[0].text)) out.shift()
  while (out[out.length - 1]?.kind === 'text' && separates(out[out.length - 1].text)) out.pop()
  return out
}

/**
 * Write a date by date pieces.
 * @param {Date} d @param {Piece[]} list @param {{ shortNames?: boolean }} [o] `shortNames`: a month or weekday written by name is
 *   written short ("Nov", "Sat")
 */
export function writeDate (d, list, { shortNames = false } = {}) {
  let s = ''
  for (const p of list) {
    if (p.kind === 'text') s += p.text
    else if (p.kind === 'weekday') s += p.count === 3 || shortNames ? WEEKDAYS[d.getDay()].slice(0, 3) : WEEKDAYS[d.getDay()]
    else if (p.kind === 'day') s += p.count === 1 ? String(d.getDate()) : two(d.getDate())
    else if (p.kind === 'month') s += p.count === 1 ? String(d.getMonth() + 1) : p.count === 2 ? two(d.getMonth() + 1) : p.count === 3 || shortNames ? MONTHS[d.getMonth()].slice(0, 3) : MONTHS[d.getMonth()]
    else if (p.kind === 'year') s += p.count === 1 ? String(d.getFullYear() % 100) : p.count === 2 ? two(d.getFullYear() % 100) : String(d.getFullYear())
    // 'era' is left out: the app writes no era.
  }
  return s.replace(/\s+/g, ' ').trim()
}

/**
 * Write a time by time pieces.
 * @param {Date} d @param {Piece[]} list @param {{ am?: string, pm?: string, seconds?: boolean }} [o] `am` / `pm`: the viewer's own
 *   markers; `seconds: false` leaves the seconds out with the separator before them
 */
export function writeTime (d, list, { am = 'AM', pm = 'PM', seconds = true } = {}) {
  let use = list
  if (!seconds) {
    const i = use.findIndex((p) => p.kind === 'second')
    if (i >= 0) use = [...use.slice(0, use[i - 1]?.kind === 'text' && separates(use[i - 1].text) && !/\s/.test(use[i - 1].text) ? i - 1 : i), ...use.slice(i + 1)]
  }
  const h24 = d.getHours()
  const h12 = h24 % 12 || 12
  const marker = h24 < 12 ? am : pm
  let s = ''
  for (const p of use) {
    if (p.kind === 'text') s += p.text
    else if (p.kind === 'hour') { const h = p.letter === 'H' ? h24 : h12; s += p.count === 1 ? String(h) : two(h) }
    else if (p.kind === 'minute') s += p.count === 1 ? String(d.getMinutes()) : two(d.getMinutes())
    else if (p.kind === 'second') s += p.count === 1 ? String(d.getSeconds()) : two(d.getSeconds())
    else if (p.kind === 'marker') s += p.count === 1 ? String(marker).slice(0, 1) : marker
  }
  return s.replace(/\s+/g, ' ').trim()
}

/** Whether a pattern has what a date or a time needs to be read by: a day and a month, or an hour and a minute. */
const usable = (list, needs) => needs.every((kind) => list.some((p) => p.kind === kind))

/**
 * The viewer's hand-set patterns, checked: a pattern that cannot write a whole date or time (empty, or without a day and a
 * month, or without an hour and a minute) is left out, and the app then goes by the language and region as before.
 * @param {any} raw `{ shortDate, longDate, shortTime, am, pm }` as Windows holds them
 * @returns {{ shortDate: Piece[] | null, longDate: Piece[] | null, time: Piece[] | null, am: string, pm: string } | null} null when none is usable
 */
export function readPatterns (raw) {
  if (!raw || typeof raw !== 'object') return null
  const date = (s) => { const list = typeof s === 'string' && s.trim() ? pieces(s.trim(), 'date') : null; return list && usable(list, ['day', 'month']) ? list : null }
  const time = (s) => { const list = typeof s === 'string' && s.trim() ? pieces(s.trim(), 'time') : null; return list && usable(list, ['hour', 'minute']) ? list : null }
  const out = { shortDate: date(raw.shortDate), longDate: date(raw.longDate), time: time(raw.shortTime), am: typeof raw.am === 'string' && raw.am ? raw.am : 'AM', pm: typeof raw.pm === 'string' && raw.pm ? raw.pm : 'PM' }
  return out.shortDate || out.longDate || out.time ? out : null
}

/**
 * The values of HKCU\Control Panel\International as `reg query` prints them, as the patterns object `readPatterns` takes.
 * @param {string} text the command's output
 * @returns {{ shortDate?: string, longDate?: string, shortTime?: string, am?: string, pm?: string }}
 */
export function fromRegQuery (text) {
  const names = { sShortDate: 'shortDate', sLongDate: 'longDate', sShortTime: 'shortTime', s1159: 'am', s2359: 'pm' }
  /** @type {Record<string, string>} */
  const out = {}
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = /^\s*(\S+)\s+REG_SZ\s*(.*)$/.exec(line)
    if (m && names[m[1]] && m[2] != null) out[names[m[1]]] = m[2].replace(/\s+$/, '')
  }
  return out
}
