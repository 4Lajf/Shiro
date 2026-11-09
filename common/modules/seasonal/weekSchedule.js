import { formatAiringClock, formatAiringWeekday, roundAiringDate } from '@/modules/anime/anime.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { animeSchedule } from '@/modules/anime/animeschedule.js'
import Helper from '@/modules/providers/helper.js'
import { getSeasonalListEntries } from './listTargets.js'
import { finishedCouldAirIn } from './grab/airing.js'

const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

/**
 * Start of local calendar day.
 * @param {Date | number} d
 */
export function startOfLocalDay (d) {
  const date = new Date(d)
  date.setHours(0, 0, 0, 0)
  return date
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
  const start = startOfLocalDay(weekStart).getTime()
  /** @type {import('./types.js').WeekColumn[]} */
  const cols = []
  for (let i = 0; i < 7; i++) {
    const dayStart = start + i * DAY_MS
    const dayEnd = dayStart + DAY_MS
    const dayDate = new Date(dayStart)
    const dayEntries = entries
      .filter((e) => e.airsAtMs >= dayStart && e.airsAtMs < dayEnd)
      .sort((a, b) => a.airsAtMs - b.airsAtMs)
    cols.push({
      date: dayDate,
      dayKey: dayDate.toISOString().slice(0, 10),
      label: dayDate.toLocaleDateString(undefined, { weekday: 'short' }),
      dateLabel: dayDate.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      isToday: startOfLocalDay(Date.now()).getTime() === dayStart,
      entries: dayEntries
    })
  }
  return cols
}

/**
 * Resolve media list for schedule filtering.
 * @param {{ listOnly?: boolean, excludeList?: boolean, fromMs?: number, toMs?: number }} [opts]
 * @returns {Promise<Array<{ media: any, progress: number, onList: boolean }>>}
 */
async function resolveMediaPool ({ listOnly = true, excludeList = false, fromMs, toMs } = {}) {
  if (listOnly && Helper.isAuthorized()) {
    const entries = await getSeasonalListEntries()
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
  const airingLists = await animeSchedule.subAiringLists.value
  const ids = (airingLists || [])
    .map((entry) => {
      const media = entry?.id ? entry : entry?.media?.media || entry?.media || entry
      return media?.id || null
    })
    .filter(Boolean)

  if (!ids.length) return []

  const unique = [...new Set(ids)]
  const res = await anilistClient.searchAllIDS({ id: unique, page: 1, perPage: 50 })
  let mediaList = res?.data?.Page?.media || []

  if (excludeList && Helper.isAuthorized()) {
    const listEntries = await getSeasonalListEntries()
    const listIds = new Set(listEntries.map(({ media }) => media.id).filter(Boolean))
    mediaList = mediaList.filter((media) => !listIds.has(media.id))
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
 * @param {{ listOnly?: boolean, excludeList?: boolean }} [opts]
 */
export async function collectScheduleEntries (fromMs, toMs, opts = {}) {
  const listOnly = opts.listOnly ?? true
  const excludeList = !!opts.excludeList
  // The window is passed down so hydration can be limited to shows that could actually have
  // aired in it — see `finishedCouldAirIn`.
  const pool = await resolveMediaPool({ listOnly: listOnly && !excludeList, excludeList, fromMs, toMs })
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
  const toMs = fromMs + 7 * DAY_MS
  const entries = await collectScheduleEntries(fromMs, toMs, opts)
  return {
    weekStart,
    weekEnd: new Date(toMs - 1),
    columns: bucketIntoWeekColumns(entries, weekStart),
    entries
  }
}

/** Default week schedule to the user's list when logged in. */
export function scheduleListOnlyDefault () {
  return Helper.isAuthorized()
}
