import { lastAired, nextAiring, airingAt } from '@/modules/anime/anime.js'
import { episodeToGoOnWith, fileEpisode, hasEpisodeZero, learnEpisodeZero } from '@/modules/anime/nextEpisode.js'
import { shouldHideChineseAnime } from '@/modules/anime/chineseFilter.js'
import { settings } from '@/modules/settings.js'
import { getAnimeProgress } from '@/modules/anime/animeprogress.js'
import { cache, caches } from '@/modules/cache.js'
import { getSeasonalListEntries } from './listTargets.js'
import { collectScheduleEntries, startOfLocalDay, addLocalDays } from './weekSchedule.js'
import { anilistClient, currentSeason, currentYear } from '@/modules/providers/anilist/anilist.js'
import { resolveCardActivityMs, indexLocalProgressMs } from '@/modules/library/filterSort.js'
import Helper from '@/modules/providers/helper.js'

const DAY_MS = 24 * 60 * 60 * 1000
const FIVE_MIN_MS = 5 * 60 * 1000

/**
 * Best-effort last watch / list-update timestamp (ms).
 * Prefers local playback history, then AniList/MAL list updatedAt.
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @returns {number}
 */
function resolveLastActivityMs (media, localProgressMap = null) {
  const id = media?.id
  let base = resolveCardActivityMs(media, localProgressMap)
  if (id != null) {
    try {
      // Also check current episode progress record if present
      const cur = getAnimeProgress({ mediaId: id, episode: fileEpisode(media?.mediaListEntry?.progress, id) })
      if (cur?.updatedAt && Number(cur.updatedAt) > base) base = Number(cur.updatedAt)
    } catch (_) {}
  }
  return base
}

/**
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @returns {boolean}
 */
export function isCurrentlyAiring (media) {
  if (media?.status === 'RELEASING') return true
  if (media?.nextAiringEpisode?.episode != null) return true
  return !!nextAiring(media?.airingSchedule?.nodes)
}

/**
 * Resolve how many episodes have already aired.
 * Prefer nextAiringEpisode (schedule nodes can over-report for unknown totals).
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 */
function resolveLatestAired (media) {
  if (!media) return 0
  if (media.nextAiringEpisode?.episode != null) {
    // The list is re-read every 15 minutes, so its "next" episode can already have aired: then it is the latest one out.
    const next = Number(media.nextAiringEpisode.episode)
    const at = Number(media.nextAiringEpisode.airingAt)
    return Math.max(0, at && at * 1000 <= Date.now() ? next : next - 1)
  }
  const last = lastAired(media?.airingSchedule?.nodes)
  let aired = last?.episode ?? 0
  if (media.status === 'FINISHED' && media.episodes) {
    aired = Math.max(aired, Number(media.episodes) || 0)
  }
  return aired || 0
}

/**
 * Next air timestamp using the same helper as SmallCard / Schedule.
 * Sub schedule: AniList `airingSchedule.nodes[].airingAt` (unix seconds).
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @returns {{ time: Date, episode: string } | null}
 */
function resolveAiringAt (media) {
  return airingAt(media, {}) || null
}

/**
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @param {number} progress
 * @param {number} aired
 * @returns {import('./types.js').MissedCard}
 */
function toCard (media, progress, aired, { onList = true } = {}) {
  const airing = resolveAiringAt(media)
  // Only target a missing *aired* episode — never the upcoming unaired release.
  const nextMissing = progress < aired ? episodeToGoOnWith(progress, hasEpisodeZero(media?.id)) : null
  const upcomingEp = media?.nextAiringEpisode?.episode
    ?? nextAiring(media?.airingSchedule?.nodes)?.episode
    ?? null

  return {
    media,
    onList,
    progress,
    latestAired: aired,
    nextEpisode: nextMissing,
    isFromZero: hasEpisodeZero(media?.id),
    upcomingEpisode: upcomingEp != null ? Number(upcomingEp) : null,
    /** Absolute ms of next air — from stock airingAt(); null if none */
    airsAtMs: airing?.time ? airing.time.getTime() : null,
    /** Raw stock airingAt() result for getAiringInfo() */
    airingAtInfo: airing,
    behind: Math.max(0, aired - progress),
    currentlyAiring: isCurrentlyAiring(media),
    /** Last local play or list update (ms) — Continue Watching sort */
    lastActivityMs: resolveLastActivityMs(media)
  }
}


function sortByAirThenBehind (a, b) {
  const aT = a.airsAtMs ?? Number.MAX_SAFE_INTEGER
  const bT = b.airsAtMs ?? Number.MAX_SAFE_INTEGER
  if (aT !== bT) return aT - bT
  return b.behind - a.behind
}

function sortByBehind (a, b) {
  if (b.behind !== a.behind) return b.behind - a.behind
  return (a.media?.title?.userPreferred || '').localeCompare(b.media?.title?.userPreferred || '')
}

/**
 * Episodes from the user's list (or public airing pool when signed out) that air on the local
 * calendar day of `dayAnchor`, as MissedCards sorted by release time.
 * @param {Date | number} [dayAnchor]
 * @returns {Promise<import('./types.js').MissedCard[]>}
 */
export async function buildDayCards (dayAnchor = Date.now()) {
  const now = Date.now()
  const dayStartDate = startOfLocalDay(dayAnchor)
  const dayStart = dayStartDate.getTime()
  const dayEnd = addLocalDays(dayStartDate, 1).getTime()
  const signedIn = Helper.hasList()
  let entries = await collectScheduleEntries(dayStart, dayEnd, { listOnly: true, stored: true })

  // Signed out: merge the season's public AniList RELEASING pool (the same pool publicAiringCards uses)
  // so today's shows never leak past the "Airing next" divider when AnimeSchedule omits them.
  if (!signedIn) {
    const publicMedias = await publicAiringMedia().catch(() => [])
    const byKey = new Map(entries.map((entry) => [`${entry.media?.id}:${entry.episode}`, entry]))
    for (const extra of publicEntriesInWindow(publicMedias, dayStart, dayEnd)) {
      const key = `${extra.media.id}:${extra.episode}`
      if (!byKey.has(key)) byKey.set(key, extra)
    }
    entries = [...byKey.values()]
    entries = entries.filter((entry) => !shouldHideChineseAnime(entry.media, settings.value.chineseAnime))
  }

  const out = entries.filter((entry) => entry.onList && entry.airsAtMs <= now).map(({ media }) => media)
  await learnEpisodeZero(out)

  return entries
    .map((entry) => {
      const aired = resolveLatestAired(entry.media)
      // A show not on the viewer's list (signed out: the public schedule) has no progress; nothing on it reads as "behind".
      const progress = entry.onList ? entry.progress : (aired || 0)
      const airTime = new Date(entry.airsAtMs)
      const notYet = entry.airsAtMs > now
      return {
        media: entry.media,
        onList: !!entry.onList,
        progress,
        latestAired: aired || progress,
        dayEpisode: entry.episode,
        // Day schedule: only treat as grab/play target once it has aired.
        nextEpisode: notYet ? null : fileEpisode(entry.episode, entry.media?.id),
        isFromZero: hasEpisodeZero(entry.media?.id),
        upcomingEpisode: notYet ? entry.episode : (entry.media?.nextAiringEpisode?.episode ?? null),
        airsAtMs: entry.airsAtMs,
        airingAtInfo: {
          time: airTime,
          episode: `Episode ${entry.episode} {suffix}`
        },
        behind: Math.max(0, (aired || 0) - progress),
        currentlyAiring: isCurrentlyAiring(entry.media)
      }
    })
    .sort((a, b) => (a.airsAtMs ?? 0) - (b.airsAtMs ?? 0))
}

/**
 * Extract airing entries from AniList media objects whose air time falls in [dayStart, dayEnd).
 * Matches weekSchedule.js's 5-minute rounding so both pools bucket identically.
 * @param {any[]} medias
 * @param {number} dayStart
 * @param {number} dayEnd
 */
function publicEntriesInWindow (medias, dayStart, dayEnd) {
  /** @type {Array<{ media: any, episode: number, airsAtMs: number, onList: boolean, progress: number }>} */
  const out = []
  for (const media of medias || []) {
    if (!media?.id || media.format === 'MUSIC') continue
    const listed = media.airingSchedule?.nodes || []
    const next = media.nextAiringEpisode
    const nodes = next?.airingAt != null && !listed.some((n) => n.episode === next.episode) ? [...listed, next] : listed
    for (const node of nodes) {
      if (node?.airingAt == null) continue
      const rawMs = node.airingAt > 1e12 ? node.airingAt : node.airingAt * 1000
      if (!Number.isFinite(rawMs)) continue
      const ms = Math.round(rawMs / FIVE_MIN_MS) * FIVE_MIN_MS
      if (ms < dayStart || ms >= dayEnd) continue
      out.push({ media, episode: node.episode, airsAtMs: ms, onList: false, progress: 0 })
    }
  }
  return out
}

/**
 * Build seasonal home sections:
 * - airing: currently releasing shows on the user's list
 * - catchUp: behind on shows that are no longer airing
 * @returns {Promise<{ airing: import('./types.js').MissedCard[], catchUp: import('./types.js').MissedCard[] }>}
 */
export async function buildSeasonalHomeCards () {
  // Signed out (owner 2026-11-10: the first screen works with no account): what is popular among the shows airing now, from
  // AniList's public search; nothing to catch up on.
  if (!Helper.hasList()) return { airing: await publicAiringCards(), catchUp: [] }
  // Airing follows the user's seasonal listTargets setting; Continue Watching always reads CURRENT + REPEATING
  // so Home and Library's Watching tab always agree on membership even if the user unticks Rewatching in AutoGrab.
  const [airingEntries, watchingEntries] = await Promise.all([
    getSeasonalListEntries({ stored: true }),
    getSeasonalListEntries({ statuses: ['CURRENT', 'REPEATING'], stored: true })
  ])
  let localProgressMap = null
  try {
    localProgressMap = indexLocalProgressMs(cache.getEntry(caches.HISTORY, 'animeEpisodeProgress') || [])
  } catch (_) {}
  /** @type {import('./types.js').MissedCard[]} */
  const airing = []
  /** @type {import('./types.js').MissedCard[]} */
  const catchUp = []
  const seenCatchUp = new Set()
  // Where a show is gone on with: one with an episode 0 is a number behind its list count.
  const behind = [...airingEntries, ...watchingEntries].filter(({ media, progress }) => media?.format !== 'MUSIC' && progress < resolveLatestAired(media))
  await learnEpisodeZero(behind.map(({ media }) => media))

  for (const { media, progress } of airingEntries) {
    if (media.format === 'MUSIC') continue
    const aired = resolveLatestAired(media)
    if (isCurrentlyAiring(media)) {
      const card = toCard(media, progress, aired || progress)
      card.lastActivityMs = resolveLastActivityMs(media, localProgressMap)
      airing.push(card)
    }
  }

  for (const { media, progress } of watchingEntries) {
    if (media.format === 'MUSIC' || seenCatchUp.has(media.id)) continue
    seenCatchUp.add(media.id)
    if (isCurrentlyAiring(media)) continue
    const aired = resolveLatestAired(media)
    if (aired && progress < aired) {
      const card = toCard(media, progress, aired)
      card.lastActivityMs = resolveLastActivityMs(media, localProgressMap)
      catchUp.push(card)
    }
  }

  return {
    airing: airing.sort(sortByAirThenBehind),
    catchUp: catchUp.sort(sortByBehind)
  }
}

/**
 * This season's most popular shows that are airing (AniList's public search), cached by anilistClient.search.
 * @returns {Promise<any[]>}
 */
async function publicAiringMedia () {
  const res = await anilistClient.search({ method: 'Search', filterChinese: true, sort: 'POPULARITY_DESC', status: ['RELEASING'], season: currentSeason, year: currentYear, perPage: 30 })
  const medias = (res?.data?.Page?.media || []).filter((media) => media?.id && media.format !== 'MUSIC')
  // AniList did not answer and nothing was stored: a failure, so the cards already shown stay.
  if (!medias.length && (res?.fromFallback || res?.errors?.length)) throw new Error('the airing shows did not load')
  return medias
}

/**
 * This season's most popular shows that are airing (AniList's public search), as cards without progress: the signed-out Airing
 * section, sorted chronologically by next air time so the "Today + Airing next" timeline stays in order.
 * @returns {Promise<import('./types.js').MissedCard[]>}
 */
async function publicAiringCards () {
  const medias = await publicAiringMedia()
  return medias
    // No progress to count signed out: nothing reads as "behind".
    .map((media) => { const aired = resolveLatestAired(media); return toCard(media, aired, aired, { onList: false }) })
    .sort(sortByAirThenBehind)
}
