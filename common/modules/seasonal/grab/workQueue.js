import { nextAiring } from '@/modules/anime/anime.js'
import { getSeasonalListEntries } from '../listTargets.js'
import { getSeasonalSettings } from '../settings.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { collectScheduleEntries, startOfLocalDay } from '../weekSchedule.js'
import { airingWindowState, latestAiredEpisode as latestAiredFromSchedule, isAiringOrJustFinished, episodeAiredAt } from './airing.js'
import { FALLBACK_SOURCE_KEY } from '@/modules/providers/fallback/normalize.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:workQueue')
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The newest aired episode, as AutoGrab reads it (airing.js).
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 */
export const latestAiredEpisode = (media) => latestAiredFromSchedule(media)

/**
 * One AutoGrab work item: an episode of a show on the list, and what the app shows and records about it. Nothing here judges a
 * release: the index server builds its own target from the AniList id and episode (`POST /rank`, the served answer), so the app sends
 * those two alone and keeps the rest for its ledger rows, posters, the adult setting and the group it holds the show to
 * (port audit 6 G5: the identity target, its titles, mappings and alias ledger, lives in the server).
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @param {{ episode: number, progress: number, latestAired: number, displayTitle: string, listStatus?: string, perShow?: Record<string, any>,
 *   settings: import('../types.js').SeasonalSettings, preferredGroup?: string }} ctx
 * @returns {import('./types.js').GrabTarget}
 */
export function workTarget (media, ctx) {
  const { episode, progress, latestAired, perShow = {}, settings } = ctx
  return /** @type {any} */ ({
    anilistId: media.id,
    idMal: media.idMal,
    nextEpisode: episode,
    progress,
    latestAired,
    behind: Math.max(0, latestAired - progress),
    displayTitle: ctx.displayTitle || media.title?.romaji || media.title?.english || media.title?.userPreferred || String(media.id),
    cover: media.coverImage?.extraLarge || media.coverImage?.large || '',
    format: media.format || undefined,
    episodes: Number(media.episodes) > 0 ? Number(media.episodes) : undefined,
    enabled: perShow.enabled !== false,
    resolution: settings.resolution,
    airing: isAiringOrJustFinished(media),
    // When this episode aired: the pending-decisions banner's clock (`airedAtField`).
    airedAt: episodeAiredAt(media, episode) ?? undefined,
    mediaIsAdult: !!media.isAdult,
    mediaGenres: Array.isArray(media.genres) ? media.genres.slice() : undefined,
    listStatus: ctx.listStatus || undefined,
    // A run-level group lock, else the unattended pin; `groupScope` says which stored preference applies (grabPrefs.js).
    preferredGroup: ctx.preferredGroup,
    groupScope: 'autograb',
    // Built from the outage fallback's metadata ('kitsu', 'jikan') during an AniList outage; unset on AniList's own data.
    metadataSource: media[FALLBACK_SOURCE_KEY] || undefined
  })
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

  for (const { media, progress, status: entryStatus } of entries) {
    if (!media?.id || media.format === 'MUSIC') continue
    // AutoGrab keeps running during an AniList outage, on the fallback's metadata (owner 2026-11-01, E7). The server judges by the
    // AniList id and the episode alone; the fallback record keeps that id (normalize.js fromKitsu/fromJikan) and rebuilds the aired
    // episodes from ani.zip (`applyAniZip`), so the show is queued like any other and its target says whose data it is.
    if (media[FALLBACK_SOURCE_KEY]) debug('fallback-only metadata', media.id, media[FALLBACK_SOURCE_KEY])
    const windowState = airingWindowState(media)
    /**
     * Unattended sweeps follow the day's broadcast schedule, plus the finale's own day.
     *
     * A show flips to FINISHED the moment its last episode airs, and from then on it has no
     * schedule entry `todayIds` can surface — yet that is exactly when the finale is still
     * being subbed and uploaded. Without this branch the last episode of every season is
     * silently unreachable to AutoGrab, which is the one episode a user is most likely to be
     * waiting on. The window is that local day and no longer, so the back catalogue never
     * re-enters scope.
     *
     * Grace shows are admitted only while they are still behind; once caught up they fall
     * out on the `episodes` check below like anything else.
     */
    if (todayIds && !todayIds.has(media.id) && windowState !== 'grace') continue
    // Finished shows belong to the search modal, where the user is present to choose. A
    // forced episode is a user asking for one thing by hand, so it is never swept away.
    if (windowState === 'closed' && opts.forceEpisode?.[media.id] == null) continue
    const perShow = settings.perShow?.[media.id] || {}
    if (perShow.enabled === false) continue

    const listStatus =
      entryStatus ||
      media.mediaListEntry?.status ||
      undefined

    const latestAired = latestAiredFromSchedule(media)
    const forced = opts.forceEpisode?.[media.id]
    const upcoming = nextAiring(media?.airingSchedule?.nodes)
    const upcomingEp = upcoming?.episode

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
      targets.push(workTarget(media, {
        episode: nextEpisode,
        perShow,
        settings,
        progress,
        latestAired,
        displayTitle: anilistClient.title(media),
        listStatus,
        // An explicit run-level group wins: a multi-episode download locks to whatever the first episode settled on. Otherwise the
        // unattended lock applies, never `perShow.preferredGroup` (the group the user browses the modal with).
        preferredGroup: opts.preferredGroup || perShow.autoGrabGroup
      }))
    }
  }

  return targets.sort((a, b) => {
    if (b.behind !== a.behind) return b.behind - a.behind
    if (a.anilistId !== b.anilistId) return a.anilistId - b.anilistId
    return a.nextEpisode - b.nextEpisode
  })
}
