/**
 * The delay banner's decision, with no imports (delayNotice.js reads the AniSchedule feeds and calls it; its selftest calls it directly).
 *
 * The AniSchedule feed (RockinChaos/AniSchedule) carries delays only in its English-dub schedule (`delayedFrom`, `delayedUntil`,
 * `delayedIndefinitely`, from AnimeSchedule.net); its sub schedule comes from AniList, which has no delay flag. A dub's delay says
 * nothing about the Japanese broadcast, so it is shown only to a viewer who prefers dubs (`settings.preferDubs`), as stock Shiru reads
 * the dub schedule only for its dub view (anime.js `airingAt`, `hideSubs`).
 *
 * Broadcast breaks (owner 2026-11-07: "show delays for anime like coming at all") show to every viewer when AniList moves the next
 * episode's air time across a skipped week or AnimeSchedule reports a broadcast delay.
 */

/**
 * @typedef {{ indefinite: boolean, episode: number, until: Date | null, source: 'dub' | 'sub' | 'broadcast', via?: string, label: string }} DelayNotice
 */

/**
 * @param {any[]} lists
 * @param {number} mediaId
 * @param {number} [episode]
 * @param {'dub' | 'sub'} source
 * @param {number} now
 * @returns {DelayNotice | null}
 */
export function matchDelayInList (lists, mediaId, episode, source, now = Date.now()) {
  if (!mediaId || !Array.isArray(lists)) return null
  for (const entry of lists) {
    const id = entry?.media?.media?.id ?? entry?.media?.id
    if (Number(id) !== Number(mediaId)) continue

    const epEnd = Number(entry.episodeNumber)
    const epStart = Number(entry.subtractedEpisodeNumber || entry.episodeNumber)
    if (episode != null && Number.isFinite(epStart) && Number.isFinite(epEnd)) {
      if (Number(episode) < epStart || Number(episode) > epEnd) continue
    }

    // No new date: the date it was due, never a status such as "on hold" (owner 2026-11-08).
    if (entry.delayedIndefinitely) {
      const due = [entry.delayedFrom, entry.episodeDate].map((x) => (x && !String(x).startsWith('0001-01-01') ? Date.parse(x) : NaN)).find(Number.isFinite)
      if (!Number.isFinite(due)) return null
      const ep = Number.isFinite(epStart) ? epStart : Number(episode) || 0
      return { indefinite: true, episode: ep, until: null, source, label: dueLabel(`${ep ? `Episode ${ep} ` : ''}${source}`, due) }
    }

    const from = entry.delayedFrom ? new Date(entry.delayedFrom).getTime() : NaN
    const until = entry.delayedUntil ? new Date(entry.delayedUntil).getTime() : NaN
    if (!Number.isFinite(from) || !Number.isFinite(until)) continue
    if (from <= now && until > now) {
      const untilDate = new Date(until)
      const ep = Number.isFinite(epStart) ? epStart : Number(episode) || 0
      return {
        indefinite: false,
        episode: ep,
        until: untilDate,
        source,
        label: dateLabel(`${ep ? `Episode ${ep} ` : ''}${source}`, until, now)
      }
    }
  }
  return null
}

const HOUR = 3600 * 1000
const DAY = 24 * HOUR

/** "in 2d 3h", "in 5h 12m", "in 12m": how long until a time, like the poster's countdown ("in 1d 21h"). */
export function countdownLabel (ms) {
  const min = Math.max(1, Math.floor(ms / 60000))
  const d = Math.floor(min / 1440)
  const h = Math.floor((min % 1440) / 60)
  const m = min % 60
  return d ? `in ${d}d ${h}h` : h ? `in ${h}h ${m}m` : `in ${m}m`
}

/**
 * Every banner starts with "Delayed" and gives no weekday or date (owner 2026-11-09, on "Episode 6 · Sat, Nov 14 · in 4d 19h": "Remove
 * "Sat, Nov 14" leave only days and instead preface with delayed"). With no new date: "Delayed · Episode 7"; the banner still shows, so
 * nobody takes the episode for on schedule (owner 2026-11-08: "actually still show banner to not make user miunderstand that episode
 * iwll come"). Never a lateness duration ("7d late").
 * @param {string} what "Episode 7", "Episode 5 subs"
 * @param {number} _dueMs when it was due (kept for callers; not shown)
 */
export function dueLabel (what, _dueMs) {
  return `Delayed · ${what}`
}

/**
 * The banner's text on a poster, given the line above that poster. A broadcast delay with a new air time puts the same episode
 * and the same countdown in both places ("Episode 6 airs in 4d 19h 2m" above, "Delayed · Episode 6 · in 4d 19h" on the poster); a
 * card says a thing once (owner 2026-11-01), so the banner is then the one word the line does not say: "Delayed". Everywhere
 * else the banner keeps its whole text: a delay with no new time (the line above has no countdown), late subs or a dub's delay
 * (the line counts to another moment), and the schedule page (no line above).
 * @param {DelayNotice | null} notice
 * @param {{ lineEpisode?: number | null, lineCountsDown?: boolean }} [line] the episode the line above names, and whether it
 *   counts down to its air time
 * @returns {string}
 */
export function posterBannerLabel (notice, { lineEpisode = null, lineCountsDown = false } = {}) {
  if (!notice) return ''
  const same = lineCountsDown && !notice.indefinite && notice.until instanceof Date && notice.source === 'broadcast' &&
    Number.isFinite(Number(lineEpisode)) && Number(lineEpisode) === Number(notice.episode)
  return same ? 'Delayed' : notice.label
}

/** The new air time as a countdown while it is ahead ("Delayed · Episode 6 · in 4d 19h"); once past, as `dueLabel`. */
export function dateLabel (what, atMs, now) {
  return `Delayed · ${what}${atMs > now ? ` · ${countdownLabel(atMs - now)}` : ''}`
}

/**
 * The banner of a broadcast break: the episode and countdown to its new air time ("Delayed · Episode 5 · in 2d 3h"), never "7d late".
 */
const breakNotice = (episode, untilMs, via, now) => {
  const what = episode ? `Episode ${episode}` : 'Next episode'
  return { indefinite: false, episode: episode || 0, until: new Date(untilMs), source: 'broadcast', via, label: dateLabel(what, untilMs, now) }
}

/**
 * Which weeks had no episode, read the same way wherever it is read (this banner; the "Air dates" list, airDates.js):
 * - `isBreakGap`: two consecutive episodes of a weekly show more than a week and a day and a half apart skipped a slot;
 * - `skippedWeeks`: the weekly slots between them that had no episode (none when the episode only moved by a few days);
 * - `SPLIT_GAP_DAYS`: further apart than this is a planned split, not skipped weeks.
 * Times in ms.
 */
export const isBreakGap = (prevAt, nextAt) => nextAt - prevAt > 8.5 * DAY
/** @param {number} prevAt @param {number} nextAt @returns {number[]} */
export function skippedWeeks (prevAt, nextAt) {
  const weeks = []
  for (let at = prevAt + 7 * DAY; at < nextAt - 3 * DAY; at += 7 * DAY) weeks.push(at)
  return weeks
}
export const SPLIT_GAP_DAYS = 59

/** AniList's air times, sorted by episode, in ms; one node per episode. */
export function airTimes (nodes) {
  const byEp = new Map()
  for (const n of Array.isArray(nodes) ? nodes : []) {
    const ep = Number(n?.episode)
    const at = Number(n?.airingAt) * 1000
    if (Number.isFinite(ep) && Number.isFinite(at) && at > 0 && !byEp.has(ep)) byEp.set(ep, at)
  }
  return [...byEp.entries()].sort((a, b) => a[0] - b[0]).map(([episode, at]) => ({ episode, at }))
}

/** Whether consecutive episodes air about a week apart (median gap 6.5-7.5 days). */
export function weekly (times) {
  const gaps = []
  for (let i = 1; i < times.length; i++) if (times[i].episode === times[i - 1].episode + 1) gaps.push((times[i].at - times[i - 1].at) / DAY)
  if (gaps.length < 2) return false
  gaps.sort((a, b) => a - b)
  const median = gaps[Math.floor(gaps.length / 2)]
  return median >= 6.5 && median <= 7.5
}

/**
 * A broadcast break for a weekly show: AniList moved the next episode about two weeks after the previous one.
 * Shown from 6 hours after the previous episode aired until the episode airs.
 * @param {{ nodes?: Array<{ episode: number, airingAt: number }>, nextAiringEpisode?: { episode: number, airingAt: number } | null, now?: number }} o
 * @returns {DelayNotice | null}
 */
export function breakNoticeFrom ({ nodes = [], nextAiringEpisode = null, now = Date.now() }) {
  const times = airTimes([...(Array.isArray(nodes) ? nodes : []), ...(nextAiringEpisode ? [nextAiringEpisode] : [])])
  if (times.length < 3 || !weekly(times)) return null
  const next = times.find((t) => t.at > now)
  const prev = next && times.find((t) => t.episode === next.episode - 1)
  if (next && prev && isBreakGap(prev.at, next.at) && now >= prev.at + 6 * HOUR) return breakNotice(next.episode, next.at, 'anilist', now)
  return null
}

/**
 * A weekly show that stopped with no next date:
 * - AniList calls the show on hiatus: that is the proof, however long ago the last episode aired.
 * - Otherwise AniList: a weekly schedule (not cut at its 25-time limit) whose last episode aired 8 to 60 days ago, with episodes left.
 * Only while AniList gives no next date (a date known is a break, breakNoticeFrom).
 * @param {{ media?: any, now?: number }} o
 * @returns {DelayNotice | null}
 */
export function unannouncedNoticeFrom ({ media = null, now = Date.now() }) {
  if (!media || media.nextAiringEpisode) return null
  const nodes = Array.isArray(media.airingSchedule?.nodes) ? media.airingSchedule.nodes : []
  const times = airTimes(nodes).filter((t) => t.at <= now)
  /** @type {(episode: number, lastAt: number, via: string) => DelayNotice} */
  const notice = (episode, lastAt, via) => ({ indefinite: true, episode, until: null, source: 'broadcast', via, label: dueLabel(episode ? `Episode ${episode}` : 'Next episode', lastAt + 7 * DAY) })
  const left = (ep) => !media.episodes || ep < media.episodes
  if (media.status === 'HIATUS') {
    const last = times[times.length - 1]
    return last ? notice(left(last.episode) ? last.episode + 1 : 0, last.at, 'anilist') : null
  }
  if (media.status !== 'RELEASING' || times.length < 3 || !weekly(times)) return null
  if (nodes.length >= 25) return null
  const last = times[times.length - 1]
  if (last.at > now - 8 * DAY || last.at < now - 60 * DAY || !media.episodes || last.episode >= media.episodes) return null
  return notice(last.episode + 1, last.at, 'anilist')
}

/**
 * AnimeSchedule.net's delays: `air` 'raw' (Japanese TV, for everyone), 'sub' (official stream, for a sub viewer),
 * or 'dub' (for a dub viewer). Of the show's rows of that kind, the earliest episode whose delay is still ahead,
 * or has no end date; shown from a week before the missed slot.
 * @param {{ entries?: any[], air: 'raw' | 'sub' | 'dub', now?: number }} o
 * @returns {DelayNotice | null}
 */
export function scheduledNoticeFrom ({ entries = [], air, now = Date.now() }) {
  const rows = (Array.isArray(entries) ? entries : []).filter((d) => d?.air === air)
    .map((d) => ({ d, from: d.delayedFrom ? Date.parse(d.delayedFrom) : NaN, until: d.delayedUntil ? Date.parse(d.delayedUntil) : NaN }))
    .filter(({ d, from, until }) => (Number.isFinite(until) ? until > now : (d.indefinite || Number.isFinite(from))) && !(from > now + 8 * DAY))
    .sort((a, b) => (Number(a.d.episode) || 0) - (Number(b.d.episode) || 0))
  const first = rows[0]
  if (!first) return null
  const ep = Number(first.d.episode) || 0
  const what = `${ep ? `Episode ${ep}` : 'Next episode'}${air === 'raw' ? '' : air === 'sub' ? ' subs' : ' dub'}`
  /** @type {'broadcast' | 'sub' | 'dub'} */
  const source = air === 'raw' ? 'broadcast' : air
  // No end date (Chiikawa on 2026-11-07): the date it was due, the delay's start ("Episode 383 · due Sun, Oct 5"; owner 2026-11-08).
  if (!Number.isFinite(first.until)) {
    if (!Number.isFinite(first.from)) return null
    return { indefinite: true, episode: ep, until: null, source, via: 'animeschedule', label: dueLabel(what, first.from) }
  }
  return { indefinite: false, episode: ep, until: new Date(first.until), source, via: 'animeschedule', label: dateLabel(what, first.until, now) }
}

/**
 * The banner for a poster, first match wins: a broadcast break or AnimeSchedule.net's TV delay (everyone), a stopped show with no
 * next date (everyone), the official stream's delay (sub viewer only), the dub's delay (dub viewer only), then
 * whatever the sub schedule states.
 * @param {{ dubLists?: any[], subLists?: any[], mediaId: number, episode?: number, airingAtInfo?: { delayedIndefinitely?: boolean } | null,
 *   dub?: boolean, now?: number, media?: any, scheduled?: any[] | null }} o
 * @returns {DelayNotice | null}
 */
export function delayNoticeFrom ({ dubLists = [], subLists = [], mediaId, episode, airingAtInfo = null, dub = false, now = Date.now(), media = null, scheduled = null }) {
  if (media) {
    const broken = breakNoticeFrom({ nodes: media.airingSchedule?.nodes, nextAiringEpisode: media.nextAiringEpisode, now })
    if (broken) return broken
  }
  const tv = scheduledNoticeFrom({ entries: scheduled, air: 'raw', now })
  if (tv) return tv
  if (media) {
    const stopped = unannouncedNoticeFrom({ media, now })
    if (stopped) return stopped
  }
  if (!dub) {
    const stream = scheduledNoticeFrom({ entries: scheduled, air: 'sub', now })
    if (stream) return stream
  }
  if (mediaId == null) return null
  if (dub) {
    const fromDub = matchDelayInList(dubLists, mediaId, episode, 'dub', now)
    if (fromDub) return fromDub
    const dubbed = scheduledNoticeFrom({ entries: scheduled, air: 'dub', now })
    if (dubbed) return dubbed
  }
  return matchDelayInList(subLists, mediaId, episode, 'sub', now)
}
