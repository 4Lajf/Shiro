import { getSeasonalListEntries } from '../listTargets.js'
import { getSeasonalSettings } from '../settings.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { collectScheduleEntries, startOfLocalDay, addLocalDays } from '../weekSchedule.js'
import { airingWindowState, latestAiredEpisode as latestAiredFromSchedule, isAiringOrJustFinished, episodeAiredAt } from './airing.js'
import { nextInOrder, lastEpisodeOfJustFinished } from './byItself.js'
import { fileEpisode, listEpisode } from '@/modules/anime/nextEpisode.js'
import { knowNumbers } from './ownNumbers.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:workQueue')
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * One AutoGrab work item: an episode of a show on the list, and what the app shows and records about it. Nothing here judges a
 * release: the index server builds its own target from the AniList id and episode (`POST /rank`, the served answer), so the app sends
 * those two alone and keeps the rest for its ledger rows, posters, the adult setting and the group it holds the show to
 * (the identity target, its titles, mappings and alias ledger, lives in the server).
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @param {{ episode: number, progress: number, latestAired: number, displayTitle: string, listStatus?: string, perShow?: Record<string, any>,
 *   settings: import('../types.js').SeasonalSettings, preferredGroup?: string }} ctx
 * @returns {import('./types.js').GrabTarget}
 */
export function workTarget (media, ctx) {
  const { episode, progress, latestAired, perShow = {}, settings } = ctx
  const target = /** @type {any} */ ({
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
    duration: Number(media.duration) > 0 ? Number(media.duration) : undefined,
    enabled: perShow.enabled !== false,
    resolution: settings.resolution,
    airing: isAiringOrJustFinished(media),
    // When this episode aired: the pending-decisions banner's clock (`airedAtField`).
    airedAt: episodeAiredAt(media, listEpisode(episode, media.id)) ?? undefined,
    mediaIsAdult: !!media.isAdult,
    mediaGenres: Array.isArray(media.genres) ? media.genres.slice() : undefined,
    listStatus: ctx.listStatus || undefined,
    // A run-level group lock, else the unattended pin; `groupScope` says which stored preference applies (grabPrefs.js).
    preferredGroup: ctx.preferredGroup,
    groupScope: 'autograb'
  })
  // Attach the media object non-enumerably so extension search can read full titles/synonyms without polluting JSON/deep-equality snapshots.
  Object.defineProperty(target, 'media', { value: media, enumerable: false, configurable: true, writable: true })
  return target
}

/**
 * Media IDs on the user's list that have an episode scheduled for the local calendar day.
 * @param {Date | number} [dayAnchor]
 * @returns {Promise<Set<number>>}
 */
export async function todayAiringMediaIds (dayAnchor = Date.now()) {
  const dayStartDate = startOfLocalDay(dayAnchor)
  const dayStart = dayStartDate.getTime()
  const dayEnd = addLocalDays(dayStartDate, 1).getTime()
  const entries = await collectScheduleEntries(dayStart, dayEnd, { listOnly: true })
  return new Set(entries.map((e) => e.media?.id).filter(Boolean))
}

/**
 * Build AutoGrab work queue: one target per show, the forced episode or its next one in order (byItself.js `nextInOrder`: the
 * first aired episode after the last watched one that the app does not have yet, `taken`).
 * `alsoShows`: with `todayOnly`, shows looked at besides the day's own: the reported ones (byItself.js).
 * `statuses`: list statuses other than AutoGrab's own, for a forced episode only (a waited-for episode of a Planning or Paused show,
 * waitingForRelease.js).
 * `askedMedia`: for a forced episode of a show the viewer asked for by hand ("Download when available", whenAvailableCore.js), the
 * app's stored data of the show: it is a target with or without a list entry, signed in or not.
 * `byHand`: the viewer pressed for it: a show whose automatic downloads are switched off is a target too.
 * @param {{ forceEpisode?: Record<number, number>, todayOnly?: boolean, preferredGroup?: string, statuses?: string[], askedMedia?: Record<number, any>, byHand?: boolean,
 *   alsoShows?: number[], taken?: (anilistId: number, episode: number) => boolean, minEpisode?: (anilistId: number) => number }} [opts]
 * @returns {Promise<import('./types.js').GrabTarget[]>}
 */
export async function buildGrabWorkQueue (opts = {}) {
  const settings = getSeasonalSettings()
  let entries = []
  try {
    entries = await getSeasonalListEntries({ statuses: opts.forceEpisode && opts.statuses ? opts.statuses : null })
  } catch (error) {
    // A list that cannot be read stops a list sweep; an episode asked for by hand needs no list.
    if (!opts.askedMedia) throw error
    debug('list unavailable, asked-for episode only', error)
  }
  await knowNumbers([...entries.map(({ media }) => media), ...Object.values(opts.askedMedia || {})], { waitMs: 10_000 })
  const todayOnly = !!opts.todayOnly
  const todayIds = todayOnly ? await todayAiringMediaIds() : null
  const also = new Set((opts.alsoShows || []).map(Number))
  if (todayOnly) debug(`todayOnly: ${todayIds?.size || 0} shows airing today`)

  /** @type {import('./types.js').GrabTarget[]} */
  const targets = []

  for (const { media, progress, status: entryStatus } of entries) {
    if (!media?.id || media.format === 'MUSIC') continue
    // During an AniList outage the list and its media are the ones the app already holds (the cached user list, mediaCache): the
    // server judges by the AniList id and the episode alone, so a cached show is queued and answered as when AniList is up.
    const windowState = airingWindowState(media)
    const finaleCount = Number(media.episodes)
    const finaleEp = fileEpisode(finaleCount, media.id)
    const finaleGrace = windowState === 'closed' &&
      opts.forceEpisode?.[media.id] == null &&
      Number.isInteger(finaleCount) && finaleCount >= 1 &&
      Number(progress || 0) < finaleCount &&
      lastEpisodeOfJustFinished(media, finaleEp) &&
      !(opts.taken?.(media.id, finaleEp))
    /**
     * Unattended sweeps follow the day's broadcast schedule, plus the finale's own day (and the R439 14-day
     * grace window for the final episode of a show that recently turned FINISHED).
     *
     * A show flips to FINISHED the moment its last episode airs, and from then on it has no schedule entry `todayIds` can surface,
     * yet that is exactly when the finale is still being subbed and uploaded. Without this branch the last episode of every season
     * would be unreachable to AutoGrab.
     */
    if (todayIds && !todayIds.has(media.id) && windowState !== 'grace' && !finaleGrace && !also.has(Number(media.id))) continue
    // Finished shows belong to the search modal, where the user is present to choose. A
    // forced episode or a recent finale (R439) is still admitted.
    if (windowState === 'closed' && !finaleGrace && opts.forceEpisode?.[media.id] == null) continue
    const perShow = settings.perShow?.[media.id] || {}
    // The show's own switch stops automatic downloads, never one the viewer asks for by hand.
    if (perShow.enabled === false && !opts.byHand) continue

    const listStatus =
      entryStatus ||
      media.mediaListEntry?.status ||
      undefined

    const latestAired = latestAiredFromSchedule(media)
    const forced = opts.forceEpisode?.[media.id]

    /** @type {number[]} */
    const episodes = []
    if (forced != null) {
      episodes.push(forced)
    } else if (finaleGrace) {
      episodes.push(finaleEp)
    } else {
      // In episode order: never a later episode while an earlier one is missing, never one the app already has.
      // When heavily behind (backlogGuard.js), `minEpisode` skips older backlog episodes so only the latest download automatically.
      const ep = nextInOrder({ anilistId: media.id, progress, latestAired, taken: opts.taken, minEpisode: opts.minEpisode?.(media.id) })
      if (ep != null) episodes.push(ep)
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

  for (const [id, media] of Object.entries(opts.askedMedia || {})) {
    const forced = opts.forceEpisode?.[Number(id)]
    if (forced == null || !media?.id || media.format === 'MUSIC' || targets.some((t) => t.anilistId === Number(id))) continue
    targets.push(workTarget(media, {
      episode: forced,
      perShow: settings.perShow?.[media.id] || {},
      settings,
      progress: Math.max(0, forced - 1),
      latestAired: Math.max(latestAiredFromSchedule(media) || 0, listEpisode(forced, media.id)),
      displayTitle: anilistClient.title(media),
      preferredGroup: opts.preferredGroup || settings.perShow?.[media.id]?.autoGrabGroup
    }))
  }

  return targets.sort((a, b) => {
    if (b.behind !== a.behind) return b.behind - a.behind
    if (a.anilistId !== b.anilistId) return a.anilistId - b.anilistId
    return a.nextEpisode - b.nextEpisode
  })
}
