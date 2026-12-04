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
import { airTimes, weekly, isBreakGap, skippedWeeks, syoboiBreaks, SPLIT_GAP_DAYS } from './delayNoticeCore.js'
import { humanDay, countdownWords } from '../humanDate.js'

const DAY = 86_400_000
const HOUR = 3_600_000
const JST = 9 * HOUR
const jstDay = (ms) => { const d = new Date(ms + JST); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}` }

/**
 * @typedef {{ kind: 'episode', episode: number, at: number, next: boolean, dateOnly?: boolean, reason?: string, url?: string, urlLabel?: string }
 *   | { kind: 'none', at: number, reason?: string, url?: string, urlLabel?: string }
 *   | { kind: 'pause', from: number, to: number, reason?: string, url?: string, urlLabel?: string }} AirDateRow
 *   `none`: a week of a weekly show with no episode; `pause`: a longer stop (a planned split), from its first week without an
 *   episode to its last. Times in ms.
 */

const SYOBOI_REASONS = [
  [/総集編|振り返り|ダイジェスト|特別編集版|まとめ動画/, 'Recap special'],
  [/特別再放送|再放送/, 'Special rebroadcast'],
  [/特番|特別番組/, 'Special broadcast'],
  [/スポーツ|野球|サッカー|オリンピック|駅伝|ゴルフ|テニス|ラグビー|バスケ|バレー|中継/, 'Sports broadcast'],
  [/選挙|報道|ニュース/, 'News coverage'],
  [/年末年始/, 'New Year break'],
  [/編成の都合|特別編成/, 'Schedule change'],
  [/延期/, 'Broadcast postponed'],
  [/放送休止|休止/, 'Broadcast break']
]

const NEWS_HOSTS = new Set([
  'animatetimes.com',
  'natalie.mu',
  'oricon.co.jp',
  'mantan-web.jp',
  'animeanime.jp',
  'famitsu.com',
  'dengekionline.com'
])

/** Extract the best announcement link from a Syoboi program comment (skipping generic ABEMA stream/timetable slots). */
function extractAnnouncementUrl (comment) {
  if (typeof comment !== 'string' || !comment) return null
  const matches = comment.match(/https?:\/\/[^\s)\]<>"']+/g) || []
  const cleaned = matches.map((u) => u.replace(/[.,;:!?。、]+$/, ''))
  const filtered = cleaned.filter((u) => !/^https?:\/\/(?:www\.)?abema\.tv\/(?:channels|timetable)\//i.test(u))
  if (!filtered.length) return null
  const nonVideo = filtered.filter((u) => !/^https?:\/\/(?:(?:www|m)\.)?(?:youtube\.com|youtu\.be)\//i.test(u))
  const pool = nonVideo.length ? nonVideo : filtered
  const preferred = pool.find((u) => /^https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)\//i.test(u)) || pool[0]
  try {
    const host = new URL(preferred).hostname.replace(/^www\./, '')
    if (host === 'x.com' || host === 'twitter.com') return { url: preferred, urlLabel: 'Announcement on X' }
    if (host === 'prtimes.jp') return { url: preferred, urlLabel: 'Press release' }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') return { url: preferred, urlLabel: 'YouTube' }
    if (NEWS_HOSTS.has(host)) return { url: preferred, urlLabel: 'News article' }
    return { url: preferred, urlLabel: 'Official notice' }
  } catch {
    return null
  }
}

/** Map a Syoboi Japanese comment to a concise English reason, or null if none matches. */
function extractSyoboiReason (comment, { unnumbered = false } = {}) {
  if (typeof comment !== 'string' || !comment) return null
  for (const [rx, label] of SYOBOI_REASONS) if (rx.test(comment)) return label
  // Unnumbered TV special slots often list cast/MC credits in the comment while the word 特番 sits in Syoboi's subtitle.
  if (unnumbered && /(?:出演|MC|パーソナリティ)\s*[：:]/.test(comment)) return 'Special broadcast'
  return null
}

/** Map a numbered episode's Syoboi shift comment (pushback, earlier slot, date/time change) to plain English, or null. */
function extractEpisodeShift (comment) {
  if (typeof comment !== 'string' || !comment) return null
  const trimmed = comment.trim()
  if (/^!?#\d+/.test(trimmed)) return null
  if (!/繰り下げ|繰下げ|繰り上げ|繰上げ|放送日変更|放送時間変更|時間変更/.test(trimmed)) return null
  const mins = /(\d+)\s*分/.exec(trimmed)?.[1]
  const overtime = /延長/.test(trimmed)
  let cause = ''
  if (/野球/.test(trimmed)) cause = overtime ? 'baseball overtime' : 'baseball broadcast'
  else if (/サッカー/.test(trimmed)) cause = overtime ? 'soccer overtime' : 'soccer broadcast'
  else if (/スポーツ|オリンピック|駅伝|ゴルフ|テニス|ラグビー|バスケ|バレー|中継/.test(trimmed)) cause = overtime ? 'sports overtime' : 'sports broadcast'
  else if (/地震/.test(trimmed)) cause = 'earthquake coverage'
  else if (/選挙|報道|ニュース/.test(trimmed)) cause = 'news coverage'
  else if (/特番|特別番組/.test(trimmed)) cause = 'special broadcast'
  let action = ''
  if (/繰り下げ|繰下げ/.test(trimmed)) action = mins ? `Pushed back ${mins}m` : 'Pushed back'
  else if (/繰り上げ|繰上げ/.test(trimmed)) action = mins ? `Moved ${mins}m earlier` : 'Moved earlier'
  else if (/放送日変更/.test(trimmed)) action = 'Air date changed'
  else action = 'Air time changed'
  return cause ? `${action} · ${cause}` : action
}

/**
 * Per-break-day and per-episode shift notes extracted from Syoboi programmes.
 * @param {Array<{ chId?: number, st: number, count: number | null, comment?: string }> | null | undefined} programs
 * @returns {{ days: Set<string>, numbered: Array<{ st: number, count: number }>, notesByDay: Map<string, { reason?: string, url?: string, urlLabel?: string }>, notesByEpisode: Map<number, { reason?: string, url?: string, urlLabel?: string }> }}
 */
export function syoboiBreakDetails (programs) {
  const base = syoboiBreaks(programs)
  /** @type {Map<string, { reason?: string, url?: string, urlLabel?: string }>} */
  const notesByDay = new Map()
  /** @type {Map<number, { reason?: string, url?: string, urlLabel?: string }>} */
  const notesByEpisode = new Map()
  const mainStByEp = new Map(base.numbered.map((p) => [p.count, p.st]))
  const list = (Array.isArray(programs) ? programs : []).filter((p) => Number.isFinite(p?.st) && typeof p?.comment === 'string' && p.comment.trim())
  const put = (day, reason, link) => {
    if (!reason && !link) return
    const cur = notesByDay.get(day) || {}
    notesByDay.set(day, {
      reason: cur.reason && cur.reason !== 'Broadcast break' ? cur.reason : (reason || cur.reason),
      url: cur.url || link?.url,
      urlLabel: cur.urlLabel || link?.urlLabel
    })
  }
  const reasonByUrl = new Map()
  for (const p of list) {
    const reason = extractSyoboiReason(p.comment, { unnumbered: p.count == null })
    const link = extractAnnouncementUrl(p.comment)
    if (link?.url && reason && (!reasonByUrl.has(link.url) || reasonByUrl.get(link.url) === 'Broadcast break')) {
      reasonByUrl.set(link.url, reason)
    }
    const m = /((?:\d{1,2}\/\d{1,2}[、・,\s]*)+)は(?:[^。!\n]{0,24})?(?:放送)?(?:休止|延期)/.exec(p.comment)
    if (m) {
      for (const d of m[1].match(/\d{1,2}\/\d{1,2}/g) || []) {
        put(d.split('/').map(Number).join('/'), reason || 'Broadcast break', link)
      }
    }
    if (p.count == null && (reason || link)) put(jstDay(p.st), reason, link)
    if (Number.isFinite(p.count)) {
      const mainSt = mainStByEp.get(p.count)
      // Only attach minor shifts from the first-run broadcast slot, not a regional rebroadcast days later.
      if (mainSt == null || Math.abs(p.st - mainSt) < 2 * HOUR) {
        const shift = extractEpisodeShift(p.comment)
        if (shift) {
          const cur = notesByEpisode.get(p.count) || {}
          notesByEpisode.set(p.count, {
            reason: cur.reason && cur.reason.length >= shift.length ? cur.reason : shift,
            url: cur.url || link?.url,
            urlLabel: cur.urlLabel || link?.urlLabel
          })
        }
      }
    }
  }
  for (const [day, note] of notesByDay) {
    if (!note.reason && note.url && reasonByUrl.has(note.url)) {
      notesByDay.set(day, { ...note, reason: reasonByUrl.get(note.url) })
    }
  }
  return { ...base, notesByDay, notesByEpisode }
}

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
 * @param {{ now?: number, syoboi?: Array<{ chId?: number, st: number, count: number | null, comment?: string }> | null, delays?: any[] | null }} [o]
 * @returns {AirDateRow[]} oldest first
 */
export function airDateRows (nodes, { now = Date.now(), syoboi = null, delays = null } = {}) {
  const dateOnlyByEp = new Map()
  for (const n of Array.isArray(nodes) ? nodes : []) {
    const ep = Number(n?.episode)
    if (Number.isFinite(ep) && !dateOnlyByEp.has(ep) && n?.dateOnly) dateOnlyByEp.set(ep, true)
  }
  let times = airTimes(nodes)
  const syo = Array.isArray(syoboi) && syoboi.length ? syoboiBreakDetails(syoboi) : null
  // Syoboi overlay: if AniList still puts an episode on a JST day Syoboi marks as a break, move it to the channel's next numbered slot.
  if (syo && syo.days.size && syo.numbered.length && times.length >= 2 && weekly(times)) {
    times = times.map((t) => {
      if (!syo.days.has(jstDay(t.at))) return t
      const moved = syo.numbered.find((p) => p.st > t.at + 12 * HOUR)
      return moved ? { ...t, at: moved.st } : t
    })
  }
  const everyWeek = weekly(times)
  const next = times.find((t) => t.at > now)
  const noteFor = (at, nextEpisode) => {
    const syoNote = syo ? (syo.notesByDay.get(jstDay(at)) || syo.notesByDay.get(jstDay(at + DAY)) || syo.notesByDay.get(jstDay(at - DAY))) : null
    const sched = matchScheduleDelay(delays, at, nextEpisode)
    const reason = syoNote?.reason || sched?.reason
    const url = syoNote?.url || sched?.url
    const urlLabel = syoNote?.url ? syoNote.urlLabel : sched?.urlLabel
    const extra = {}
    if (reason) extra.reason = reason
    if (url) { extra.url = url; extra.urlLabel = urlLabel }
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
    const epNote = syo?.notesByEpisode?.get(t.episode)
    const row = { kind: 'episode', episode: t.episode, at: t.at, next: t === next }
    if (dateOnlyByEp.get(t.episode)) row.dateOnly = true
    if (epNote?.reason) row.reason = epNote.reason
    if (epNote?.url) { row.url = epNote.url; row.urlLabel = epNote.urlLabel }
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

/** The row the list opens on: the next episode, else the last one. @param {AirDateRow[]} rows @returns {number} its index, -1 for none */
export function rowToOpenOn (rows) {
  const next = rows.findIndex((r) => r.kind === 'episode' && r.next)
  if (next >= 0) return next
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].kind === 'episode') return i
  return -1
}
