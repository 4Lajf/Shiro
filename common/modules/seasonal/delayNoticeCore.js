/**
 * The delay banner's decision, with no imports (delayNotice.js reads the AniSchedule feeds and calls it; its selftest calls it directly).
 *
 * The AniSchedule feed (RockinChaos/AniSchedule) carries delays only in its English-dub schedule (`delayedFrom`, `delayedUntil`,
 * `delayedIndefinitely`, from AnimeSchedule.net); its sub schedule comes from AniList, which has no delay flag. A dub's delay says
 * nothing about the Japanese broadcast, so it is shown only to a viewer who prefers dubs (`settings.preferDubs`), as stock Shiru reads
 * the dub schedule only for its dub view (anime.js `airingAt`, `hideSubs`).
 *
 * Broadcast breaks (owner 2026-11-07: "show delays for anime like coming at all") show to every viewer: AniList moves the next episode's
 * air time when a week is skipped, and Syoboi Calendar (the Japanese TV listings) names the skipped day when AniList did not move it.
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
const JST = 9 * HOUR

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
 * The banner of a broadcast break (docs/episode-delays-research-2026-11-07.md): the episode, the day it airs instead
 * and a countdown to it ("Episode 5 · Sun, Nov 8 · in 2d 3h"), no "7d late".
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

/** The JST calendar date of a time, "M/D" without zero padding (Syoboi's way of naming a day). */
const jstDay = (ms) => { const d = new Date(ms + JST); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}` }

/**
 * Syoboi Calendar's break days on a show's first-run channel. A program's comment names the days with no broadcast ("!11/1は放送休止",
 * "!11/1、11/8は放送休止"); a programme in the weekly slot with no episode number (a recap or special) is one too.
 * @param {Array<{ chId: number, st: number, count: number | null, comment?: string }>} programs st: start in ms
 * @returns {{ days: Set<string>, numbered: Array<{ st: number, count: number }> }}
 */
export function syoboiBreaks (programs) {
  const list = (Array.isArray(programs) ? programs : []).filter((p) => Number.isFinite(p?.st))
  const byCh = new Map()
  for (const p of list) { if (!byCh.has(p.chId)) byCh.set(p.chId, []); byCh.get(p.chId).push(p) }
  // The first-run channel: the one that airs each numbered episode first (ties count for every channel at that time), then the most
  // numbered episodes. Not "the most numbered": a catch-up channel (ABEMA's Conan channel, 2026-11-07) lists more and skips other days.
  // Only episodes more than one channel airs are compared (ABEMA's Conan channel also numbers other programmes: #219, #303).
  const earliest = new Map()
  const channelsOf = new Map()
  for (const p of list) {
    if (!Number.isFinite(p.count)) continue
    if (!(earliest.get(p.count) <= p.st)) earliest.set(p.count, p.st)
    channelsOf.set(p.count, (channelsOf.get(p.count) || new Set()).add(p.chId))
  }
  const shared = [...channelsOf].some(([, chs]) => chs.size > 1)
  let main = null
  for (const [ch, ps] of byCh) {
    const nums = ps.filter((p) => Number.isFinite(p.count))
    const firsts = nums.filter((p) => p.st === earliest.get(p.count) && (!shared || channelsOf.get(p.count).size > 1)).length
    if (nums.length && (!main || firsts > main.firsts || (firsts === main.firsts && nums.length > main.n))) main = { ch, n: nums.length, firsts }
  }
  const days = new Set()
  if (!main || !main.n) return { days, numbered: [] }
  const ps = byCh.get(main.ch).sort((a, b) => a.st - b.st)
  const numbered = ps.filter((p) => Number.isFinite(p.count)).map((p) => ({ st: p.st, count: p.count }))
  // A day on which the channel still airs a numbered episode is no break, whatever a comment says.
  const aired = new Set(numbered.map((p) => jstDay(p.st)))
  for (const p of ps) {
    const m = /((?:\d{1,2}\/\d{1,2}[、・,\s]*)+)は(?:放送)?休止/.exec(p.comment || '')
    if (m) for (const d of m[1].match(/\d{1,2}\/\d{1,2}/g) || []) { const day = d.split('/').map(Number).join('/'); if (!aired.has(day)) days.add(day) }
  }
  // Two consecutive episodes two or more weeks apart: every weekly slot between is a break (a special or recap in the slot, or nothing),
  // up to eight weeks (longer is a planned split, not a delay). Not "a programme without a number in the slot": specials air beside
  // normal weeks too (Yasei no Last Boss S2, Odekake Kozame S2, 2026-11-07).
  for (let i = 1; i < numbered.length; i++) {
    const a = numbered[i - 1]; const b = numbered[i]
    const gap = (b.st - a.st) / DAY
    if (b.count !== a.count + 1 || gap <= 12 || gap > SPLIT_GAP_DAYS) continue
    for (const at of skippedWeeks(a.st, b.st)) days.add(jstDay(at))
  }
  return { days, numbered }
}

/**
 * A broadcast break for a weekly show: AniList moved the next episode about two weeks after the previous one, or Syoboi Calendar names
 * a day with no broadcast on which AniList still lists an episode (AniList missed the break; measured 2026-11-07: Pop Pap Polters and
 * Koupen-chan, 2 of 9 breaks). Shown from 6 hours after the previous episode aired until the episode airs.
 * @param {{ nodes?: Array<{ episode: number, airingAt: number }>, nextAiringEpisode?: { episode: number, airingAt: number } | null,
 *   syoboi?: Array<{ chId: number, st: number, count: number | null, comment?: string }> | null, now?: number }} o
 * @returns {DelayNotice | null}
 */
export function breakNoticeFrom ({ nodes = [], nextAiringEpisode = null, syoboi = null, now = Date.now() }) {
  const times = airTimes([...(Array.isArray(nodes) ? nodes : []), ...(nextAiringEpisode ? [nextAiringEpisode] : [])])
  if (times.length < 3 || !weekly(times)) return null
  // Syoboi first: an episode AniList puts on a day with no broadcast airs on the channel's next numbered slot instead.
  if (Array.isArray(syoboi) && syoboi.length) {
    const { days, numbered } = syoboiBreaks(syoboi)
    for (const t of times) {
      if (t.at < now - 60 * DAY || t.at > now + 8 * DAY || !days.has(jstDay(t.at))) continue
      const moved = numbered.find((p) => p.st > t.at + 12 * HOUR)
      if (moved && moved.st > now) return breakNotice(t.episode, moved.st, 'syoboi', now)
    }
    // A break day within a week either side with no episode between it and now, AniList's own times unknown for it (AniList returns
    // 25 air times a show, the oldest first: a long runner's recent weeks are missing, Koupen-chan 2026-11-07). No episode number then.
    const breakDays = []
    for (const day of days) {
      const [mo, d] = day.split('/').map(Number)
      const year = new Date(now + JST).getUTCFullYear()
      const dayMs = [year - 1, year, year + 1].map((y) => Date.UTC(y, mo - 1, d) - JST).find((ms) => ms > now - 60 * DAY && ms < now + 8 * DAY)
      if (dayMs == null) continue
      const lo = Math.min(now, dayMs); const hi = Math.max(now, dayMs + DAY)
      if (!numbered.some((p) => p.st > lo && p.st < hi)) breakDays.push(dayMs)
    }
    for (const dayMs of breakDays.sort((a, b) => a - b)) {
      const moved = numbered.find((p) => p.st >= dayMs + DAY)
      if (moved && moved.st > now) {
        const known = times.find((t) => Math.abs(t.at - moved.st) < 2 * HOUR)
        // AniList's own gap says the same thing with an episode number; let it.
        if (known && times.some((t) => t.episode === known.episode - 1 && known.at - t.at > 8.5 * DAY)) break
        return breakNotice(0, moved.st, 'syoboi', now)
      }
    }
  }
  const next = times.find((t) => t.at > now)
  const prev = next && times.find((t) => t.episode === next.episode - 1)
  if (next && prev && isBreakGap(prev.at, next.at) && now >= prev.at + 6 * HOUR) return breakNotice(next.episode, next.at, 'anilist', now)
  return null
}

/**
 * A weekly show that stopped with no next date (owner 2026-11-07: build "Next episode date not announced"; 2026-11-08: no status
 * words, and "still show banner to not make user miunderstand that episode iwll come"): "Episode 7 · due Sun, Nov 1", the
 * slot the next episode missed. Shown only when a source proves the stop, not because AniList simply has no date entered (180 of 305
 * airing AniList entries had none on 2026-11-07, most of them never scheduled at all):
 * - AniList calls the show on hiatus: that is the proof, however long ago the last episode aired.
 * - Syoboi Calendar, for Japanese TV: its first-run channel's last episode aired 8+ days ago and it lists none ahead.
 * - Otherwise AniList: a weekly schedule (not cut at its 25-time limit) whose last episode aired 8 to 60 days ago, with episodes left.
 * Only while AniList gives no next date (a date known is a break, breakNoticeFrom).
 * @param {{ media?: any, syoboi?: Array<{ chId: number, st: number, count: number | null }> | null, now?: number }} o
 * @returns {DelayNotice | null}
 */
export function unannouncedNoticeFrom ({ media = null, syoboi = null, now = Date.now() }) {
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
  if (Array.isArray(syoboi) && syoboi.length) {
    const { numbered } = syoboiBreaks(syoboi)
    const last = numbered.filter((p) => p.st <= now).pop()
    if (!last || numbered.some((p) => p.st > now) || last.st > now - 8 * DAY || !left(last.count)) return null
    return notice(last.count + 1, last.st, 'syoboi')
  }
  if (nodes.length >= 25) return null
  const last = times[times.length - 1]
  if (last.at > now - 8 * DAY || last.at < now - 60 * DAY || !media.episodes || last.episode >= media.episodes) return null
  return notice(last.episode + 1, last.at, 'anilist')
}

/**
 * Groups that post each show's episode at the same time after it streams, week after week (automated rips of the stream). Measured
 * 2026-11-07 on the last six aired episodes of 90 weekly airing shows (Anime Tosho upload times, docs/episode-delays-research-2026-11-07.md
 * section 5): for 70% or more of their shows the time after broadcast varied by under an hour from week to week (typically 1-10 minutes),
 * and their median was under 6 hours. Not listed: groups whose time wanders by hours (Judas, DKB, VARYG) or days (fansubs such as Yameii).
 */
export const STEADY_GROUPS = ['SubsPlease', 'Erai-raws', 'ToonsHub', 'AnoZu', 'ASW', 'Gecko']
const STEADY = new Set(STEADY_GROUPS.map((g) => g.toLowerCase()))

/**
 * A show's recent episode files, read for `answer.arrivals`. A file that isn't there (404: not judged) or can't be read is unknown, never
 * "nothing yet". The reading goes back from the episode before the newest and ends at the first 404, since the older ones have no file
 * either and the browser prints every 404. Measured 2026-11-09 on the 50 most popular airing shows: 46 had every file, and in the other
 * 4 every missing file came before all the present ones. The newest is always read, last: its file says whether the server has
 * looked since it aired, and an older episode with no file says nothing about it (until 2026-11-11 one older 404 ended the reading
 * before the newest, so such a show never got its banner).
 * @template {{ episode: number }} E
 * @param {E[]} eps oldest first
 * @param {(episode: number) => Promise<{ ok: boolean, status: number, json: () => Promise<any> }>} fetchEpisode
 * @param {(episode: number, error: unknown) => void} [onError]
 * @returns {Promise<Array<E & { arrivals: any }>>} `eps`, in their order
 */
export async function readArrivals (eps, fetchEpisode, onError) {
  const arrivals = new Map()
  /** @returns {Promise<boolean>} false: no file (404) */
  const read = async (e) => {
    try {
      const res = await fetchEpisode(e.episode)
      if (res.status === 404) return false
      arrivals.set(e.episode, res.ok ? (await res.json())?.answer?.arrivals ?? null : null)
    } catch (error) {
      onError?.(e.episode, error)
    }
    return true
  }
  for (const e of eps.slice(0, -1).reverse()) if (!(await read(e))) break
  for (const e of eps.slice(-1)) await read(e)
  return eps.map((e) => ({ ...e, arrivals: arrivals.get(e.episode) ?? null }))
}

/**
 * Subs late, from the release index's history (`answer.arrivals` of each episode file: when the episode's releases first appeared,
 * overall and per group, and when the index judged it). Two ways to know when subs are due:
 * - A steady group (STEADY_GROUPS) posted the previous episode within two days: its time after broadcast then is this show's stream time,
 *   so the subs are due at that time (never before broadcast: a stream that ran ahead once is not the usual). Late when nothing at all has
 *   appeared 6 hours after that. This needs only one earlier episode (owner 2026-11-07: groups that rip streams with scripts give the
 *   delay between the stream and the subs). Replayed on 201 recorded episodes: no false alarm.
 * - Otherwise the show's own usual wait: the median of its last six episodes (at least three with a release), the viewer's group's when
 *   that group has three. Late when nothing has appeared after max(usual + 12 h, twice the usual). A show whose subs normally take days is
 *   measured against its own days (owner 2026-11-07: "subs that naturally would come later").
 * Either way only when the index looked after that time, so "nothing yet" is the index's finding and not a stale file.
 * @param {{ episodes?: Array<{ episode: number, airedAt: number, arrivals?: { at?: string, first?: string | null, byGroup?: Record<string, string> } | null }>,
 *   group?: string | null, now?: number }} o airedAt in ms
 * @returns {DelayNotice | null}
 */
export function lateSubNoticeFrom ({ episodes = [], group = null, now = Date.now() }) {
  const eps = (Array.isArray(episodes) ? episodes : []).filter((e) => Number.isFinite(e?.episode) && Number.isFinite(e?.airedAt)).sort((a, b) => a.episode - b.episode)
  const aired = eps.filter((e) => e.airedAt <= now)
  const target = aired[aired.length - 1]
  if (!target?.arrivals?.at) return null
  const judgedAt = Date.parse(target.arrivals.at)
  const lagOf = (e, g) => { const t = g ? e.arrivals?.byGroup?.[g] : e.arrivals?.first; return t ? (Date.parse(t) - e.airedAt) / HOUR : null }
  /** @type {(dueMs: number, via: string) => DelayNotice} */
  const late = (dueMs, via) => ({
    indefinite: false,
    episode: target.episode,
    until: null,
    source: 'sub',
    via,
    label: dueLabel(`Episode ${target.episode} subs`, dueMs, true)
  })

  const prev = aired.find((e) => e.episode === target.episode - 1)
  const steady = Object.entries(prev?.arrivals?.byGroup || {})
    .map(([g, t]) => [g, (Date.parse(t) - prev.airedAt) / HOUR])
    .filter(([g, h]) => STEADY.has(g.toLowerCase()) && Number.isFinite(h) && h < 48)
  // The viewer follows one of them: its own time, and only its release counts (AutoGrab keeps the viewer's group, owner 2026-11-01).
  const mine = group ? steady.find(([g]) => g.toLowerCase() === group.toLowerCase()) : null
  if (steady.length) {
    const due = target.airedAt + Math.max(0, Math.min(...(mine ? [mine] : steady).map(([, h]) => h))) * HOUR
    if (lagOf(target, mine ? mine[0] : null) != null) return null
    if (now < due + 6 * HOUR || !(judgedAt >= due + 6 * HOUR)) return null
    return late(due, 'steady')
  }

  const history = aired.filter((e) => e.episode < target.episode).slice(-6)
  const g = group && history.filter((e) => lagOf(e, group) != null).length >= 3 ? group : null
  const lags = history.map((e) => lagOf(e, g)).filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b)
  if (lags.length < 3) return null
  const usual = lags[Math.floor(lags.length / 2)]
  const limit = Math.max(usual + 12, 2 * Math.max(usual, 1)) * HOUR
  if (lagOf(target, g) != null) return null
  if (now - target.airedAt < limit) return null
  if (!(judgedAt >= target.airedAt + limit)) return null
  return late(target.airedAt + Math.max(0, usual) * HOUR, g ? 'group' : 'show')
}

/**
 * Subs that normally come a while after airing (owner 2026-11-07: build "Usually out 2 days after airing"): the show's usual wait, the
 * viewer's group's when that group has three of the last six episodes, else the first release's (lateSubNoticeFrom's second way). Given
 * for the newest aired episode while it has no release yet and only when the usual wait is 12 hours or more, so the countdown line can
 * say "Episode 5 subs in 1d 13h" instead of "out for 3h". `dueMs` is when its subs usually come (the episode's air time plus the
 * usual wait); null once that has passed. Steady stream-rip groups are never that slow.
 * @param {{ episodes?: Array<{ episode: number, airedAt: number, arrivals?: { at?: string, first?: string | null, byGroup?: Record<string, string> } | null }>,
 *   group?: string | null, now?: number }} o
 * @returns {{ episode: number, dueMs: number } | null}
 */
export function usualSubWaitFrom ({ episodes = [], group = null, now = Date.now() }) {
  const eps = (Array.isArray(episodes) ? episodes : []).filter((e) => Number.isFinite(e?.episode) && Number.isFinite(e?.airedAt)).sort((a, b) => a.episode - b.episode)
  const aired = eps.filter((e) => e.airedAt <= now)
  const target = aired[aired.length - 1]
  if (!target) return null
  const lagOf = (e, g) => { const t = g ? e.arrivals?.byGroup?.[g] : e.arrivals?.first; return t ? (Date.parse(t) - e.airedAt) / HOUR : null }
  const history = aired.filter((e) => e.episode < target.episode).slice(-6)
  const g = group && history.filter((e) => lagOf(e, group) != null).length >= 3 ? group : null
  const lags = history.map((e) => lagOf(e, g)).filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b)
  if (lags.length < 3) return null
  const usual = lags[Math.floor(lags.length / 2)]
  if (usual < 12 || lagOf(target, g) != null) return null
  const dueMs = target.airedAt + usual * HOUR
  if (dueMs <= now) return null
  return { episode: target.episode, dueMs }
}

/**
 * AnimeSchedule.net's delays, from the release index's list (scheduleDelays.js; owner 2026-11-08: "Server serves a list"): `air` 'raw'
 * (Japanese TV, for everyone), 'sub' (the official stream, for a sub viewer) or 'dub' (for a dub viewer). Of the show's rows of that
 * kind, the earliest episode whose delay is still ahead, or has no end date; shown from a week before the missed slot. Same wording
 * as the other banners: "Episode 3 · Thu, Dec 31 · in 53d 1h", "Episode 5 subs · Sun, Nov 8 · in 8h 30m"; a row with no end date gives the date
 * it was due, "Episode 383 · due Sun, Oct 5" (owner 2026-11-08). Measured 2026-11-07: it alone knew Chiikawa's TV break (no end date) and
 * Wanmei Shijie 7's.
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
 * next date (everyone), late subs and the official stream's delay (sub viewer only), the dub's delay (dub viewer only), then
 * whatever the sub schedule states.
 * @param {{ dubLists?: any[], subLists?: any[], mediaId: number, episode?: number, airingAtInfo?: { delayedIndefinitely?: boolean } | null,
 *   dub?: boolean, now?: number, media?: any, syoboi?: any[] | null, arrivals?: any[] | null, group?: string | null, scheduled?: any[] | null }} o `dub`: the viewer
 *   prefers dubs (`settings.preferDubs`); `media`: the AniList entry (its `airingSchedule.nodes`, `nextAiringEpisode`); `syoboi`: the
 *   show's Syoboi Calendar programmes, when known; `arrivals`: its recent episodes' release history (lateSubNoticeFrom); `group`: the
 *   release group the viewer follows for the show; `scheduled`: AnimeSchedule.net's delays for the show (scheduledNoticeFrom)
 * @returns {DelayNotice | null}
 */
export function delayNoticeFrom ({ dubLists = [], subLists = [], mediaId, episode, airingAtInfo = null, dub = false, now = Date.now(), media = null, syoboi = null, arrivals = null, group = null, scheduled = null }) {
  if (media) {
    const broken = breakNoticeFrom({ nodes: media.airingSchedule?.nodes, nextAiringEpisode: media.nextAiringEpisode, syoboi, now })
    if (broken) return broken
  }
  // AnimeSchedule.net's TV delay with a new date, when AniList and Syoboi showed none (Wanmei Shijie 7 on 2026-11-07).
  const tv = scheduledNoticeFrom({ entries: scheduled, air: 'raw', now })
  if (tv) return tv
  if (media) {
    const stopped = unannouncedNoticeFrom({ media, syoboi, now })
    if (stopped) return stopped
  }
  // Subs late: for a viewer who watches subs (a dub viewer has the dub schedule's own delays below).
  if (!dub && Array.isArray(arrivals) && arrivals.length) {
    const late = lateSubNoticeFrom({ episodes: arrivals, group, now })
    if (late) return late
  }
  // The official stream's own delay, for a sub viewer.
  if (!dub) {
    const stream = scheduledNoticeFrom({ entries: scheduled, air: 'sub', now })
    if (stream) return stream
  }
  // `airingAt` sets this only from the dub schedule (anime.js, `hideSubs`).
  if (mediaId == null) return null
  if (dub) {
    const fromDub = matchDelayInList(dubLists, mediaId, episode, 'dub', now)
    if (fromDub) return fromDub
    const dubbed = scheduledNoticeFrom({ entries: scheduled, air: 'dub', now })
    if (dubbed) return dubbed
  }
  return matchDelayInList(subLists, mediaId, episode, 'sub', now)
}
