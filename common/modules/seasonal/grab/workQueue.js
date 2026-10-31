import { lastAired, nextAiring, getAniMappings } from '@/modules/anime/anime.js'
import { anidbEidFromMappings } from '@/modules/anime/aniIds.js'
import { getListLedgerMedia, getSeasonalListEntries } from '../listTargets.js'
import { getSeasonalSettings } from '../settings.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { collectScheduleEntries, startOfLocalDay } from '../weekSchedule.js'
import { isAiringOrJustFinished, airingWindowState, episodeAiredAt } from './airing.js'
import { collectTitleSources, expandTitleVariants, titlesFromAniMappings, localeTitleKeys, nativeTitlesFor } from './titleNormalize.js'
import { addCatalogAliases } from './catalogAliases.js'
import {
  extrasParentMedia,
  pickEpisodeRules,
  priorPartOffset,
  resolveExtrasParentSeasonHint,
  resolveSeasonHint,
  resolveTvSlotEpisodeForTarget,
  targetEpisodeFacts,
  aniListKeyedMappings,
  parentSpecialEpisodeTitles,
  extrasParentAnidbAid
} from './episodeMapping.js'
import { oversizeIdentityFromMedia } from './pick.js'
import { aliasOwnersFor, listAliasOwnershipIndex } from './aliasOwnership.js'
import { benchmarkRelatedTitleSnapshot } from './benchmarkVerifier.js'
import { FALLBACK_SOURCE_KEY } from '@/modules/providers/fallback/normalize.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:workQueue')
const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Preserve only literal anime-relation identities on a grab target: the direct relations, and apart from them
 * (`sequelChain`) the serial sequels of a direct serial sequel the list resolves. The benchmark's own builder
 * (`benchmarkRelatedTitleSnapshot`), less its `nodeType` record: a relation id or format alone cannot tell a franchise
 * head from a separately catalogued work, so a node without titles contributes nothing.
 *
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @param {(id: number) => any} resolveMedia
 */
const relationEvidence = (media, resolveMedia) => Object.fromEntries(Object.entries(benchmarkRelatedTitleSnapshot(media, resolveMedia))
  .map(([field, relations]) => [field, relations.map(({ nodeType, ...relation }) => relation)]))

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

  // List media keyed by id so Part 3+ can walk PREQUEL chains past the immediate edge.
  const mediaById = new Map()
  for (const { media } of entries) {
    if (media?.id) mediaById.set(Number(media.id), media)
  }
  const resolveMedia = (id) => mediaById.get(Number(id)) || null

  for (const { media, progress, status: entryStatus } of entries) {
    if (!media?.id || media.format === 'MUSIC') continue
    // Metadata from the outage fallback (Kitsu / Jikan) carries no relations and few synonyms, which the identity checks need
    // to tell this entry from its sequels and siblings. The show waits for AniList's data rather than grab on less.
    if (media[FALLBACK_SOURCE_KEY]) {
      debug('skipping fallback-only metadata', media.id, media[FALLBACK_SOURCE_KEY])
      continue
    }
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

    const latestAired = resolveLatestAired(media)
    const forced = opts.forceEpisode?.[media.id]
    const upcoming = nextAiring(media?.airingSchedule?.nodes)
    const upcomingEp = upcoming?.episode

    let mappings = null
    try {
      // Keyed as AniList numbers the entry: a counted prologue special is its episode 1 (`aniListKeyedMappings`).
      mappings = aniListKeyedMappings(media, await getAniMappings(media.id))
    } catch (e) {
      debug('ani.zip mappings failed', media.id, e)
    }

    const epRules = pickEpisodeRules(perShow)
    const mappingTitles = titlesFromAniMappings(mappings)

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

    const seasonHint = resolveSeasonHint(media, mappings, episodes[0])
    // A one-entry OVA usually has no season in its own title. Its immediate parent mapping
    // does: `One Punch Man OVA` belongs to the Season 1 parent, while Kaguya's OVA belongs
    // to the Season 2 parent. Preserve that fact separately from `seasonHint` so queries
    // remain broad, but the resolver cannot take an explicitly different-season OVA bundle.
    const extrasParent = !seasonHint ? extrasParentMedia(media) : null
    let extrasParentMappings = null
    if (extrasParent?.id) {
      try {
        extrasParentMappings = await getAniMappings(extrasParent.id)
      } catch (e) {
        debug('ani.zip parent mappings failed', extrasParent.id, e)
      }
    }
    const extrasParentSeasonHint = resolveExtrasParentSeasonHint(media, extrasParentMappings)
    const { searchPriority, matchTitles } = collectMediaTitles(media, perShow, {
      mappingTitles,
      localeTitleKeys: localeTitleKeys(mappings)
    })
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
    // The catalog's literal titles (the target's `rawSearchTitles`, and the oversized tier's identity gate
    // `listingVerified`): the expanded `titles` hold parent-series search stems that cannot prove a
    // release is this entry, and an alias another list entry also owns proves only the shared spelling.
    const oversizeIdentity = oversizeIdentityFromMedia(media, mappings)

    for (const nextEpisode of episodes) {
      const mediaTitles = [
        media.title?.romaji,
        media.title?.english,
        media.title?.userPreferred,
        ...(media.synonyms || [])
      ].filter(Boolean)
      const { priorPartEpisodes, priorChainComplete } = priorPartOffset(media, {
        resolveMedia,
        titles: mediaTitles
      })
      // The modal search derives the same facts with the same helper (torrentSearch.js).
      const { seasonHint: epSeasonHint, absoluteEpisode, mappedEpisode, absoluteEpisodePrior, chainEpisodes, episodeAirDate, followingAirDate, startAirDate, mappedSeason, sceneNumbering, episodeTitles, weeklyRelease } = targetEpisodeFacts(media, mappings, nextEpisode, {
        titles: mediaTitles,
        priorPartEpisodes,
        priorChainComplete,
        seasonHint
      })
      const tvSlotEpisode = resolveTvSlotEpisodeForTarget({
        titles: mediaTitles,
        format: media.format,
        episodes: media.episodes
      })
      const anidbAid = mappings?.mappings?.anidb_id != null ? Number(mappings.mappings.anidb_id) : undefined
      const anidbEid = anidbEidFromMappings(mappings, nextEpisode) ?? undefined

      targets.push({
        anilistId: media.id,
        idMal: media.idMal,
        titles,
        searchQueries,
        // The catalog titles the searches start from, as the benchmark probe sets them (the baseline search's own
        // catalog titles read them).
        searchPriority,
        mappingTitles,
        progress,
        nextEpisode,
        latestAired,
        behind,
        // An explicit run-level group wins: a multi-episode download locks to whatever the
        // first episode settled on, so the season does not arrive as a patchwork of groups.
        // Otherwise the unattended lock applies — never `perShow.preferredGroup`, which is
        // the group the user browses the modal with and has nothing to say about what runs
        // unattended.
        preferredGroup: opts.preferredGroup || perShow.autoGrabGroup,
        // Says which of the two stored preferences applies downstream. `acceptCandidate` and
        // `groupLadder` are reached from both missions and cannot tell them apart otherwise.
        groupScope: 'autograb',
        // Release identity follows the premiere, not the catalog's seasonal bucket.
        year: Number(media.startDate?.year) || Number(media.seasonYear) || undefined,
        // Scales AutoGrab size bands (24-min TV ceilings) to this entry's runtime.
        duration: Number(media.duration) > 0 ? Number(media.duration) : undefined,
        format: media.format || undefined,
        // How many episodes this entry itself holds. `latestAired` stands in for it while a
        // work is still airing, but a multi-episode film "Part" needs the declared count to
        // work out where its episodes sit inside a complete-run pack.
        episodes: Number(media.episodes) > 0 ? Number(media.episodes) : undefined,
        enabled: perShow.enabled !== false,
        resolution: settings.resolution,
        cover,
        displayTitle,
        // The primary romaji and English titles, as the benchmark probe sets them: the verifier reads them as the target's
        // own primary names (`displayTitle` follows the user's title language).
        title: media.title?.romaji || undefined,
        english: media.title?.english || undefined,
        mappedEpisode: mappedEpisode ?? undefined,
        absoluteEpisode: absoluteEpisode ?? undefined,
        absoluteEpisodePrior: absoluteEpisodePrior ?? undefined,
        // AniList's serial chain count before the entry, where known whole: what a number counted on names.
        chainEpisodes: chainEpisodes ?? undefined,
        tvSlotEpisode: tvSlotEpisode ?? undefined,
        seasonHint: epSeasonHint ?? undefined,
        extrasParentSeasonHint: extrasParentSeasonHint ?? undefined,
        anidbAid: Number.isFinite(anidbAid) ? anidbAid : undefined,
        anidbEid: anidbEid != null ? anidbEid : undefined,
        // An extra AniDB files under its parent: the parent's id, which AnimeTosho's parent route asks (`extrasParentAnidbAid`).
        extrasParentAnidbAid: extrasParentAnidbAid(media, mappings, extrasParentMappings) ?? undefined,
        // Drives the trusted-uploader requirement: it is a rule about unattended grabbing
        // of currently-airing shows, not about every release the app can reach.
        airing: isAiringOrJustFinished(media),
        // When this episode aired in Japan — the clock the group ladder escalates against.
        // Absent for anything AniList has no schedule node for, which the ladder reads as
        // "no timing", not as "aired long ago".
        airedAt: episodeAiredAt(media, nextEpisode) ?? undefined,
        // When this episode aired (ani.zip) and when the entry premiered (AniList): a release
        // published clearly before either cannot be it (`benchmarkVerifier`).
        episodeAirDate: episodeAirDate ?? undefined,
        // When the episode after it aired: a number stated in the days right after a long gap
        // may be the group's name for that newer episode (`benchmarkVerifier`).
        followingAirDate: followingAirDate ?? undefined,
        startAirDate: startAirDate ?? undefined,
        // TVDB's numbering of this episode when it runs behind AniList's (an `Episode 0`
        // AniList counts): `- 12` may then be TVDB's name for the next episode.
        // The TVDB season of `mappedEpisode`: a pack in that season numbering below it holds earlier entries.
        mappedSeason: mappedSeason ?? undefined,
        sceneNumbering: sceneNumbering ?? undefined,
        // Its ani.zip title and those around it: a line spelling another names that episode. An extra ani.zip files under no AniDB work
        // of its own reads them off the parent's AniDB special it is (`parentSpecialEpisodeTitles`).
        episodeTitles: episodeTitles ?? parentSpecialEpisodeTitles(media, mappings, extrasParentMappings, nextEpisode) ?? undefined,
        // The numbers a weekly release of it may state and until when it goes out (the airing fingerprint).
        weeklyRelease: weeklyRelease ?? undefined,
        nativeTitles: nativeTitlesFor(media, mappings),
        ...relationEvidence(media, resolveMedia),
        // The catalog's literal titles, exactly as the benchmark probe builds them: every verifier rule that reads
        // `rawSearchTitles` (own titles, catalog seasons, generated aliases told apart) then judges what was measured.
        rawSearchTitles: oversizeIdentity ? oversizeIdentity.rawSearchTitles.slice() : [],
        oversizeIdentity,
        mediaIsAdult: !!media.isAdult,
        mediaGenres: Array.isArray(media.genres) ? media.genres.slice() : undefined,
        listStatus: listStatus || undefined,
        ...epRules
      })
    }
  }

  // The alias-ownership ledger (`listAliasOwnershipIndex`, the same definition the benchmark
  // probe and report use): every entry of the user's list whatever its status, and every
  // direct anime relation those entries carry. It does not depend on which entries this pass
  // queued, and it holds no ani.zip titles, which only the queued entries have fetched.
  let ledgerMedia = entries.map((entry) => entry?.media)
  try {
    ledgerMedia = await getListLedgerMedia()
  } catch (e) {
    debug('list ledger media failed; ledger falls back to the seasonal entries', e)
  }
  const aliasOwnership = listAliasOwnershipIndex(ledgerMedia)
  for (const target of targets) {
    target.aliasOwners = aliasOwnersFor(target.anilistId, target.rawSearchTitles.length ? target.rawSearchTitles : target.titles, aliasOwnership)
    // Other catalogs' names that name this work and no other (`addCatalogAliases`), after the ledger as the benchmark probe adds
    // them: matched and proven, never searched (`cascadeSearch` runs on `searchTargetOf`).
    addCatalogAliases(target)
  }

  return targets.sort((a, b) => {
    if (b.behind !== a.behind) return b.behind - a.behind
    if (a.anilistId !== b.anilistId) return a.anilistId - b.anilistId
    return a.nextEpisode - b.nextEpisode
  })
}
