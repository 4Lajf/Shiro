import { formatAiringClock, formatAiringWeekday, roundAiringDate } from '@/modules/anime/anime.js'
import { humanWeekday, humanMonthDay } from '@/modules/humanDate.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { animeSchedule } from '@/modules/anime/animeschedule.js'
import Helper from '@/modules/providers/helper.js'
import { getSeasonalListEntries, listedShows } from './listTargets.js'
import { finishedCouldAirIn, startOfLocalDayMs } from './grab/airing.js'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Start of local calendar day.
 * @param {Date | number} d
 */
export function startOfLocalDay (d) {
  return new Date(startOfLocalDayMs(d))
}

/**
 * Step a local calendar day by `deltaDays` (DST-safe: always lands at local 00:00).
 * @param {Date | number} d
 * @param {number} deltaDays
 */
export function addLocalDays (d, deltaDays) {
  const base = startOfLocalDay(d)
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + deltaDays)
}

/**
 * Local calendar `YYYY-MM-DD` key (never shifted by UTC offset).
 * @param {Date | number} d
 */
export function localDayKey (d) {
  const dt = startOfLocalDay(d)
  const y = dt.getFullYear()
  const m = String(dt.getMonth() + 1).padStart(2, '0')
  const day = String(dt.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/**
 * Monday (local) of the week containing `d`. ISO-style week start.
 * @param {Date | number} d
 */
export function startOfWeekMonday (d) {
  const day = startOfLocalDay(d)
  const dow = day.getDay() // 0 Sun … 6 Sat
  const offset = dow === 0 ? -6 : 1 - dow
  day.setDate(day.getDate() + offset)
  return day
}

/**
 * @param {number} airingAtUnix AniList unix seconds (or ISO string for dub feed)
 * @param {boolean} [isDub]
 */
export function airingAtToMs (airingAtUnix, isDub = false) {
  if (airingAtUnix == null) return null
  let ms
  if (typeof airingAtUnix === 'string') ms = new Date(airingAtUnix).getTime()
  else if (isDub) ms = new Date(airingAtUnix).getTime()
  else ms = airingAtUnix > 1e12 ? airingAtUnix : airingAtUnix * 1000
  if (!Number.isFinite(ms)) return null
  // AniList node times: snap to nearest 5 minutes for display / bucketing
  if (!isDub && typeof airingAtUnix !== 'string') {
    const rounded = roundAiringDate(new Date(ms))
    return rounded ? rounded.getTime() : ms
  }
  return ms
}

/**
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @param {number} episode
 * @param {number} airsAtMs
 * @param {{ onList?: boolean, progress?: number }} [extra]
 * @returns {import('./types.js').ScheduleEntry}
 */
export function toScheduleEntry (media, episode, airsAtMs, extra = {}) {
  const date = new Date(airsAtMs)
  return {
    id: `${media.id}:${episode}:${airsAtMs}`,
    media,
    episode,
    airsAtMs,
    weekday: formatAiringWeekday(date) || '',
    clock: formatAiringClock(date) || '',
    title: anilistClient.title(media) || media?.title?.userPreferred || 'Unknown',
    cover: media?.coverImage?.extraLarge || media?.coverImage?.large || media?.coverImage?.medium || '',
    onList: !!extra.onList,
    progress: extra.progress ?? media?.mediaListEntry?.progress ?? 0
  }
}

/**
 * Collect airing nodes for a media within [fromMs, toMs).
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @param {number} fromMs
 * @param {number} toMs
 * @param {{ onList?: boolean, progress?: number }} [extra]
 */
function entriesFromMedia (media, fromMs, toMs, extra = {}) {
  const listed = media?.airingSchedule?.nodes || []
  // A long runner's listed air times stop long before now (AniList gives the first 50): its next episode is added from the show's own field.
  const next = media?.nextAiringEpisode
  const nodes = next?.airingAt != null && !listed.some((n) => n.episode === next.episode) ? [...listed, next] : listed
  if (!nodes.length) return []
  /** @type {import('./types.js').ScheduleEntry[]} */
  const out = []
  for (const node of nodes) {
    const ms = airingAtToMs(node.airingAt)
    if (ms == null || ms < fromMs || ms >= toMs) continue
    out.push(toScheduleEntry(media, node.episode, ms, extra))
  }
  return out
}

/**
 * Build Mon–Sun columns for a week starting at `weekStart` (Monday 00:00 local).
 * @param {import('./types.js').ScheduleEntry[]} entries
 * @param {Date} weekStart
 * @returns {import('./types.js').WeekColumn[]}
 */
export function bucketIntoWeekColumns (entries, weekStart) {
  const base = startOfLocalDay(weekStart)
  const todayKey = localDayKey(Date.now())
  /** @type {import('./types.js').WeekColumn[]} */
  const cols = []
  for (let i = 0; i < 7; i++) {
    const dayDate = addLocalDays(base, i)
    const dayStart = dayDate.getTime()
    const dayEnd = addLocalDays(base, i + 1).getTime()
    const key = localDayKey(dayDate)
    const dayEntries = entries
      .filter((e) => e.airsAtMs >= dayStart && e.airsAtMs < dayEnd)
      .sort((a, b) => a.airsAtMs - b.airsAtMs)
    cols.push({
      date: dayDate,
      dayKey: key,
      label: humanWeekday(dayDate),
      dateLabel: humanMonthDay(dayDate),
      isToday: key === todayKey,
      entries: dayEntries
    })
  }
  return cols
}

/** The columns with today marked as it is now: a week stays on the page past midnight. @param {import('./types.js').WeekColumn[]} columns @param {string} todayKey */
export function withToday (columns, todayKey) {
  if (!columns.some((column) => column.isToday !== (column.dayKey === todayKey))) return columns
  return columns.map((column) => ({ ...column, isToday: column.dayKey === todayKey }))
}

/** Whether AniList did not answer a lookup (in part or at all): what came is the app's own stored shows. @param {any} res */
const unanswered = (res) => !!res?.fromFallback || !!res?.errors?.length || !Array.isArray(res?.data?.Page?.media)

/** Whether a MyAnimeList row was left out because AniList could not be asked about it. @param {Map<number, string>} misses */
const leftOut = (misses) => [...misses.values()].includes('unanswered')

/** The shows airing now, or null when the feed cannot be read. One that failed before is asked for again. */
async function airingFeed () {
  const read = async () => { try { const list = await animeSchedule.subAiringLists.value; return list?.length ? list : null } catch { return null } }
  const held = await read()
  if (held) return held
  animeSchedule.subAiringLists.value = animeSchedule.feedFromManifest('sub', true)
  return read()
}

/**
 * Resolve media list for schedule filtering.
 * @param {{ listOnly?: boolean, excludeList?: boolean, fromMs?: number, toMs?: number, report?: { unanswered?: boolean } }} [opts]
 *   `report.unanswered` is set when a source did not answer, so the shows given may not be all there are
 * @returns {Promise<Array<{ media: any, progress: number, onList: boolean }>>}
 */
async function resolveMediaPool ({ listOnly = true, excludeList = false, fromMs, toMs, report = {}, stored = false } = {}) {
  if (listOnly && Helper.hasList()) {
    const misses = new Map()
    const entries = await getSeasonalListEntries({ misses, stored })
    if (leftOut(misses)) report.unanswered = true
    // Only hydrate titles that lack schedule nodes — avoid refetching the whole list.
    const needHydrate = entries.filter(({ media }) => {
      if (media?.airingSchedule?.nodes?.length) return false
      if (media?.status === 'RELEASING' || media?.nextAiringEpisode != null) return true
      /**
       * Finished shows that overlap the window being rendered.
       *
       * The lean bulk list query carries no `airingSchedule` at all, so without this a
       * finished show has zero nodes, `entriesFromMedia` returns nothing for it, and it is
       * **absent from the grid on every day — including the historical day its finale
       * actually aired**. Scoped to the requested window so this hydrates a handful of
       * overlapping shows rather than the entire completed backlog on every render.
       */
      return finishedCouldAirIn(media, fromMs, toMs)
    })
    /** @type {Map<number, any>} */
    const hydrated = new Map()
    // AniList ids for either sign-in: a MyAnimeList row reaches here as its AniList entry (listTargets.js).
    if (needHydrate.length) {
      const ids = needHydrate.map(({ media }) => media.id).filter(Boolean)
      if (ids.length) {
        const res = await anilistClient.searchAllIDS({ id: [...new Set(ids)], page: 1, perPage: 50 })
        if (unanswered(res)) report.unanswered = true
        for (const media of res?.data?.Page?.media || []) hydrated.set(media.id, media)
      }
    }
    return entries.map(({ media, progress }) => {
      const full = hydrated.get(media.id) || media
      return {
        media: full,
        progress: progress ?? full.mediaListEntry?.progress ?? 0,
        onList: true
      }
    })
  }

  // All currently airing: IDs from AnimeSchedule feed, full media via AniList (includes airingSchedule)
  const airingLists = await airingFeed()
  if (!airingLists) report.unanswered = true
  const ids = (airingLists || [])
    .map((entry) => {
      const media = entry?.id ? entry : entry?.media?.media || entry?.media || entry
      return media?.id || null
    })
    .filter(Boolean)

  if (!ids.length) return []

  const unique = [...new Set(ids)]
  const res = await anilistClient.searchAllIDS({ id: unique, page: 1, perPage: 50 })
  if (unanswered(res)) report.unanswered = true
  let mediaList = res?.data?.Page?.media || []

  if (excludeList && Helper.hasList()) {
    const isListed = await listedShows()
    mediaList = mediaList.filter((media) => !isListed(media))
  }

  return mediaList.map((media) => ({
    media,
    progress: media.mediaListEntry?.progress ?? 0,
    onList: !!media.mediaListEntry
  }))
}

/**
 * Collect unique schedule entries in a time range.
 * @param {number} fromMs
 * @param {number} toMs
 * @param {{ listOnly?: boolean, excludeList?: boolean, report?: { unanswered?: boolean }, stored?: boolean }} [opts] `stored`: see listTargets.js
 */
export async function collectScheduleEntries (fromMs, toMs, opts = {}) {
  const listOnly = opts.listOnly ?? true
  const excludeList = !!opts.excludeList
  // The window is passed down so hydration can be limited to shows that could actually have
  // aired in it — see `finishedCouldAirIn`.
  const pool = await resolveMediaPool({ listOnly: listOnly && !excludeList, excludeList, fromMs, toMs, report: opts.report, stored: opts.stored })
  /** @type {Map<string, import('./types.js').ScheduleEntry>} */
  const map = new Map()
  for (const { media, progress, onList } of pool) {
    for (const entry of entriesFromMedia(media, fromMs, toMs, { onList, progress })) {
      map.set(entry.id, entry)
    }
  }
  return [...map.values()].sort((a, b) => a.airsAtMs - b.airsAtMs)
}

/**
 * @param {Date | number} [weekAnchor] Any date in the target week
 * @param {{ listOnly?: boolean, excludeList?: boolean }} [opts]
 */
export async function buildWeekSchedule (weekAnchor = Date.now(), opts = {}) {
  const weekStart = startOfWeekMonday(weekAnchor)
  const fromMs = weekStart.getTime()
  const toMs = addLocalDays(weekStart, 7).getTime()
  /** @type {{ unanswered?: boolean }} */
  const report = {}
  const entries = await collectScheduleEntries(fromMs, toMs, { ...opts, report, stored: true }) // shown, never downloaded by
  return {
    weekStart,
    weekEnd: new Date(toMs - 1),
    columns: bucketIntoWeekColumns(entries, weekStart),
    entries,
    unanswered: !!report.unanswered
  }
}
