import { lastAired, nextAiring, getAniMappings } from '@/modules/anime/anime.js'
import { anidbEidFromMappings } from '@/modules/anime/aniIds.js'
import { getSeasonalListEntries } from '../listTargets.js'
import { getSeasonalSettings } from '../settings.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { collectScheduleEntries, startOfLocalDay } from '../weekSchedule.js'
import { collectTitleSources, expandTitleVariants, stripSeasonWords, titlesFromAniMappings } from './titleNormalize.js'
import { absoluteFromMappings, seasonHintFromMappings, pickEpisodeRules } from './episodeMapping.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:workQueue')
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 */
function resolveLatestAired (media) {
  if (!media) return 0
  // Prefer nextAiringEpisode — schedule nodes can over-report for unknown totals.
  if (media.nextAiringEpisode?.episode != null) {
    return Math.max(0, Number(media.nextAiringEpisode.episode) - 1)
  }
  const last = lastAired(media?.airingSchedule?.nodes)
  let aired = last?.episode ?? 0
  if (!aired && media.status === 'FINISHED' && media.episodes) {
    aired = media.episodes
  }
  return aired || 0
}

/**
 * Latin titles only (overrides → ani.zip/AniDB → AL romaji/english/synonyms). Never native/CJK for Nyaa.
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @param {{ titleOverrides?: string[] }} [perShow]
 * @param {{ mappingTitles?: string[] }} [opts]
 */
export function collectMediaTitles (media, perShow = {}, opts = {}) {
  return collectTitleSources(media, perShow, opts)
}

/**
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @param {any} mappings
 * @returns {number | null}
 */
function resolveSeasonHint (media, mappings) {
  const fromMap = seasonHintFromMappings(mappings)
  if (fromMap) return fromMap
  const romaji = media?.title?.romaji || media?.title?.english || ''
  const { season } = stripSeasonWords(romaji)
  return season
}

/**
 * Media IDs on the user's list that have an episode scheduled for the local calendar day.
 * @param {Date | number} [dayAnchor]
 * @returns {Promise<Set<number>>}
 */
export async function todayAiringMediaIds (dayAnchor = Date.now()) {
  const dayStart = startOfLocalDay(dayAnchor).getTime()
  const dayEnd = dayStart + DAY_MS
  const entries = await collectScheduleEntries(dayStart, dayEnd, { listOnly: true })
  return new Set(entries.map((e) => e.media?.id).filter(Boolean))
}

/**
 * Build AutoGrab work queue.
 * Default: one target per show at progress+1.
 * With backfillMax>1: also queue subsequent missing aired eps (Phase E).
 * @param {{ forceEpisode?: Record<number, number>, includeUpcoming?: boolean, backfillMax?: number, todayOnly?: boolean }} [opts]
 * @returns {Promise<import('./types.js').GrabTarget[]>}
 */
export async function buildGrabWorkQueue (opts = {}) {
  const settings = getSeasonalSettings()
  const entries = await getSeasonalListEntries()
  const backfillMax = Math.max(1, Number(opts.backfillMax) || 1)
  const todayOnly = !!opts.todayOnly
  const todayIds = todayOnly ? await todayAiringMediaIds() : null
  if (todayOnly) debug(`todayOnly: ${todayIds?.size || 0} shows airing today`)

  /** @type {import('./types.js').GrabTarget[]} */
  const targets = []

  for (const { media, progress } of entries) {
    if (!media?.id || media.format === 'MUSIC') continue
    if (todayIds && !todayIds.has(media.id)) continue
    const perShow = settings.perShow?.[media.id] || {}
    if (perShow.enabled === false) continue

    const latestAired = resolveLatestAired(media)
    const forced = opts.forceEpisode?.[media.id]
    const upcoming = nextAiring(media?.airingSchedule?.nodes)
    const upcomingEp = upcoming?.episode

    let mappings = null
    try {
      mappings = await getAniMappings(media.id)
    } catch (e) {
      debug('ani.zip mappings failed', media.id, e)
    }

    const seasonHint = resolveSeasonHint(media, mappings)
    const epRules = pickEpisodeRules(perShow)
    const mappingTitles = titlesFromAniMappings(mappings)

    const { searchPriority, matchTitles } = collectMediaTitles(media, perShow, { mappingTitles })
    const { titles, searchQueries } = expandTitleVariants(matchTitles, {
      forSearch: searchPriority,
      seasonHint: seasonHint || undefined
    })
    const cover = media.coverImage?.extraLarge || media.coverImage?.large || ''
    const displayTitle = anilistClient.title(media)
      || media.title?.romaji
      || media.title?.english
      || media.title?.userPreferred
      || searchPriority[0]
      || String(media.id)
    const behind = Math.max(0, latestAired - progress)

    /** @type {number[]} */
    const episodes = []
    if (forced != null) {
      episodes.push(forced)
    } else {
      for (let i = 0; i < backfillMax; i++) {
        const ep = progress + 1 + i
        if (ep < 1) continue
        const neededAired = ep <= latestAired
        const neededUpcoming = opts.includeUpcoming && upcomingEp != null && ep === upcomingEp
        if (!neededAired && !neededUpcoming) break
        episodes.push(ep)
      }
    }

    for (const nextEpisode of episodes) {
      const absoluteEpisode = absoluteFromMappings(mappings, nextEpisode)
      const absoluteEpisodePrior = nextEpisode > 1
        ? absoluteFromMappings(mappings, nextEpisode - 1)
        : null
      const anidbAid = mappings?.mappings?.anidb_id != null ? Number(mappings.mappings.anidb_id) : undefined
      const anidbEid = anidbEidFromMappings(mappings, nextEpisode) ?? undefined

      targets.push({
        anilistId: media.id,
        idMal: media.idMal,
        titles,
        searchQueries,
        progress,
        nextEpisode,
        latestAired,
        behind,
        preferredGroup: perShow.preferredGroup,
        enabled: perShow.enabled !== false,
        resolution: settings.resolution,
        cover,
        displayTitle,
        absoluteEpisode: absoluteEpisode ?? undefined,
        absoluteEpisodePrior: absoluteEpisodePrior ?? undefined,
        seasonHint: seasonHint ?? undefined,
        anidbAid: Number.isFinite(anidbAid) ? anidbAid : undefined,
        anidbEid: anidbEid != null ? anidbEid : undefined,
        mediaIsAdult: !!media.isAdult,
        mediaGenres: Array.isArray(media.genres) ? media.genres.slice() : undefined,
        ...epRules
      })
    }
  }

  return targets.sort((a, b) => {
    if (b.behind !== a.behind) return b.behind - a.behind
    if (a.anilistId !== b.anilistId) return a.anilistId - b.anilistId
    return a.nextEpisode - b.nextEpisode
  })
}
