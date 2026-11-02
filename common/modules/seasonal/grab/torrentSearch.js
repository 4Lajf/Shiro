/**
 * The torrent modal's built-in Shiru source (`shiruSource.js`): the release index's rows for the episode, or its small fallback's,
 * judged as AutoGrab judges them. The modal and AutoGrab share the target builder (`buildGrabTarget`) and the identity rules; the
 * modal softens group preference into ranks (lists all groups) and leaves resolution open, filtering client-side by rssQuality.
 */
import { SEASONAL } from '@/modules/bridge.js'
import { getAniMappings } from '@/modules/anime/anime.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { shiruSourceItems } from '@/modules/extensions/shiruSource.js'
import { getSeasonalSettings } from '../settings.js'
import { latestAiredEpisode, listLedger } from './workQueue.js'
import { buildGrabTarget } from './grabTarget.js'
import { addCatalogAliases } from './catalogAliases.js'
import { judgeModalResults } from './modalJudge.js'
import { releaseIndexNameOnlyAnswers } from './possiblyInaccurate.js'
import { nyaaLog } from './searchLog.js'
import { lastGroupFor, lastLineFor } from './groupAffinity.js'
import { extrasParentMedia, resolveSeasonHint, aniListKeyedMappings } from './episodeMapping.js'
import { tagForeignReleases } from './candidatePool.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:torrentSearch')

/**
 * The extension handler's per-episode ani.zip facts (`season`, `absoluteEpisode`) as a
 * one-row mapping, for when the modal's own mappings lookup failed. Null without either.
 *
 * @param {{ season?: number, absoluteEpisode?: number } | undefined} options
 * @param {number} episode
 */
function handlerEpisodeMappings (options, episode) {
  const season = Number(options?.season)
  const absolute = Number(options?.absoluteEpisode)
  const row = {
    ...(Number.isFinite(season) && season > 0 ? { seasonNumber: season } : {}),
    ...(Number.isFinite(absolute) && absolute > 0 ? { absoluteEpisodeNumber: absolute } : {})
  }
  return Object.keys(row).length ? { episodes: { [episode]: row } } : null
}

/**
 * The torrent modal's target for one episode of one AniList entry: AutoGrab's own builder (`buildGrabTarget`), so the
 * modal judges a release against the target AutoGrab would. Only the group preference, its scope and the resolution are
 * the modal's.
 *
 * @param {any} media an AniList media
 * @param {number} episode
 * @param {{ season?: number, absoluteEpisode?: number, resolution?: string }} [options] the extension handler's facts
 */
export async function buildModalTarget (media, episode, options = {}) {
  const settings = getSeasonalSettings()
  const perShow = settings.perShow?.[media.id] || {}

  let mappings = null
  try {
    // Keyed as AniList numbers the entry, as the queue's (`aniListKeyedMappings`).
    mappings = aniListKeyedMappings(media, await getAniMappings(media.id))
  } catch (e) {
    debug('ani.zip mappings failed', media.id, e)
  }
  // The handler's `season` / `absoluteEpisode` are the same ani.zip row read raw; they stand in for the mappings only when
  // those failed to load, and then go through the episode-fact derivation (`targetEpisodeFacts`) instead of past it.
  const factMappings = mappings || handlerEpisodeMappings(options, episode)
  const seasonHint = resolveSeasonHint(media, factMappings, episode)
  const extrasParent = !seasonHint ? extrasParentMedia(media) : null
  let extrasParentMappings = null
  if (extrasParent?.id) {
    try {
      extrasParentMappings = await getAniMappings(extrasParent.id)
    } catch (e) {
      debug('ani.zip parent mappings failed', extrasParent.id, e)
    }
  }
  // The user's list, which AutoGrab's queue reads the relations and the alias owners against too. A search
  // opened off the list still reads the media's own relation edges.
  const ledger = await listLedger([media])
  const ledgerById = new Map(ledger.media.filter((m) => m?.id).map((m) => [Number(m.id), m]))

  const target = buildGrabTarget(media, {
    episode,
    mappings,
    factMappings,
    extrasParentMappings,
    perShow,
    settings,
    progress: Math.max(0, episode - 1),
    // The episode the user opened has aired whatever AniList's schedule says: a list or a schedule
    // that lags does not make a series read as a single-installment work.
    latestAired: Math.max(latestAiredEpisode(media), episode),
    displayTitle: anilistClient.title(media),
    listStatus: media.mediaListEntry?.status,
    resolveMedia: (id) => ledgerById.get(Number(id)) || null,
    seasonHint,
    aliasOwnership: ledger.aliasOwnership,
    preferredGroup: perShow.preferredGroup,
    // Manual search reads the browsing preference; unattended runs read their own. Stated so
    // `acceptCandidate` and `groupLadder`, which serve both, know which one applies.
    groupScope: 'modal',
    resolution: options.resolution || settings.resolution
  })
  return { target, settings, perShow, mappings }
}

/**
 * @param {import('../../../../extensions').TorrentQuery} options
 * @returns {Promise<import('../../../../extensions').TorrentResult[]>}
 */
export async function searchShiruTorrentResults (options) {
  const media = options?.media
  const episode = Number(options?.episode)
  if (!media?.id || !Number.isFinite(episode) || episode < 1) {
    nyaaLog('abort', { reason: 'bad_input', mediaId: media?.id, episode: options?.episode })
    return []
  }

  const { target, settings, perShow } = await buildModalTarget(media, episode, options)
  // Other catalogs' names that name this work and no other (`addCatalogAliases`): matched, never searched.
  addCatalogAliases(target)
  // What AutoGrab's last walk for this episode refused only for lack of proof: shown in the
  // "Possibly inaccurate" section, never ranked. A bridge without the call has no record.
  const unproven = await Promise.resolve(SEASONAL.possiblyInaccurate?.({ anilistId: media.id, episode })).catch(() => []) || []
  const buildResults = (/** @type {import('./types.js').NyaaItem[]} */ sourceItems) => judgeModalResults(sourceItems, target, settings, {
    usenetOn: !!settings.usenet?.enabled,
    // The two group signals kept apart: what the user last actually took ranks above
    // SeaDex, what they pinned ranks below it.
    lastPlayedGroup: lastGroupFor(media.id)?.group || '',
    // And the line it was taken in, so the list's order inside that group is AutoGrab's (`releaseLine.js`).
    lastPlayedLine: lastLineFor(media.id),
    preferredGroup: perShow.preferredGroup || '',
    logContext: { mediaId: media.id, episode },
    unproven
  })

  const own = await shiruSourceItems(target)
  nyaaLog('shiru', {
    mediaId: media.id,
    episode,
    via: own.via,
    indexStatus: own.indexStatus,
    rows: own.items.length,
    failures: own.failures
  })
  if (!own.items.length) {
    // Nothing listed, but AutoGrab's walk (or the index, by name) may have found something: the
    // "Possibly inaccurate" section stands on those records alone, which is the case it exists for.
    return unproven.length || releaseIndexNameOnlyAnswers(target).length ? buildResults([]) : []
  }
  return buildResults(tagForeignReleases(own.items))
}
