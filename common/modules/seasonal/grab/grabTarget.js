/**
 * The grab target: what a release is judged against. One builder for both pickers, AutoGrab's queue (`workQueue.js`)
 * and the search modal (`torrentSearch.js`). Its own module, clear of the renderer, so a probe and a selftest can
 * build the target the app builds.
 */
import { anidbEidFromMappings } from '@/modules/anime/anidbEid.js'
import { isAiringOrJustFinished, episodeAiredAt } from './airing.js'
import { collectTitleSources, expandTitleVariants, titlesFromAniMappings, localeTitleKeys, nativeTitlesFor } from './titleNormalize.js'
import {
  pickEpisodeRules,
  priorPartOffset,
  resolveExtrasParentSeasonHint,
  resolveSeasonHint,
  resolveTvSlotEpisodeForTarget,
  targetEpisodeFacts,
  parentSpecialEpisodeTitles,
  parentSpecialSlot,
  extrasParentAnidbAid
} from './episodeMapping.js'
import { oversizeIdentityFromMedia } from './pick.js'
import { aliasOwnersFor } from './aliasOwnership.js'
import { benchmarkRelatedTitleSnapshot } from './benchmarkVerifier.js'
import { FALLBACK_SOURCE_KEY } from '@/modules/providers/fallback/normalize.js'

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
 * One show's grab target for one episode. AutoGrab's queue builds through here, and so does the search modal
 * (`torrentSearch.js`): both judge a release with the same resolver and accept filter, and a second builder drifted.
 * The modal's copy said `latestAired: episode`, which the resolver reads as "a single-installment work" on every
 * episode-1 search, and it left out the catalog's literal titles, the relations and the alias owners the resolver
 * tells sibling works apart with. Measured on 9164647d's recorded pools, that is the modal listing releases AutoGrab refuses.
 *
 * What is the caller's own: the group preference and its scope, the resolution, and the context it reads the list with.
 *
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @param {{
 *   episode: number,
 *   mappings?: any,
 *   factMappings?: any,
 *   extrasParentMappings?: any,
 *   perShow?: Record<string, any>,
 *   settings: import('../types.js').SeasonalSettings,
 *   progress: number,
 *   latestAired: number,
 *   displayTitle?: string,
 *   listStatus?: string,
 *   resolveMedia?: (id: number) => any,
 *   seasonHint?: number | null,
 *   aliasOwnership?: any,
 *   groupScope: 'autograb' | 'modal',
 *   preferredGroup?: string,
 *   resolution?: string
 * }} ctx `latestAired` is the newest aired episode (`latestAiredEpisode`) and `displayTitle` the user's title language
 *   (`anilistClient.title`), both read in the renderer this module stays clear of; `factMappings` stands in for `mappings` in the episode facts alone (the modal's handler row when ani.zip failed);
 *   `seasonHint` is the show's season where the caller read it at another episode (AutoGrab's first queued one);
 *   `aliasOwnership` the list ledger (`listAliasOwnershipIndex`), else the caller sets `aliasOwners` itself.
 * @returns {import('./types.js').GrabTarget}
 */
export function buildGrabTarget (media, ctx) {
  const { episode: nextEpisode, mappings = null, extrasParentMappings = null, perShow = {}, settings, progress, resolveMedia } = ctx
  const { latestAired } = ctx
  const epRules = pickEpisodeRules(perShow)
  const mappingTitles = titlesFromAniMappings(mappings)
  const seasonHint = ctx.seasonHint !== undefined ? ctx.seasonHint : resolveSeasonHint(media, mappings, nextEpisode)
  const extrasParentSeasonHint = resolveExtrasParentSeasonHint(media, extrasParentMappings)
  const { searchPriority, matchTitles } = collectTitleSources(media, perShow, {
    mappingTitles,
    localeTitleKeys: localeTitleKeys(mappings)
  })
  const { titles, searchQueries } = expandTitleVariants(matchTitles, {
    forSearch: searchPriority,
    seasonHint: seasonHint || undefined
  })
  const cover = media.coverImage?.extraLarge || media.coverImage?.large || ''
  const displayTitle = ctx.displayTitle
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
  const { seasonHint: epSeasonHint, absoluteEpisode, mappedEpisode, absoluteEpisodePrior, chainEpisodes, episodeAirDate, followingAirDate, startAirDate, mappedSeason, sceneNumbering, episodeTitles, weeklyRelease } = targetEpisodeFacts(media, ctx.factMappings ?? mappings, nextEpisode, {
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

  /** @type {import('./types.js').GrabTarget} */
  const target = {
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
    preferredGroup: ctx.preferredGroup,
    // Says which of the two stored preferences applies downstream. `acceptCandidate` and
    // `groupLadder` are reached from both missions and cannot tell them apart otherwise.
    groupScope: ctx.groupScope,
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
    resolution: ctx.resolution ?? settings.resolution,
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
    // Where TVDB files the extra among its parent's specials, and the parent's season 0 there (`parentSpecialSlot`).
    parentSpecialSlot: parentSpecialSlot(media, mappings, extrasParentMappings, nextEpisode) ?? undefined,
    // The numbers a weekly release of it may state and until when it goes out (the airing fingerprint).
    weeklyRelease: weeklyRelease ?? undefined,
    nativeTitles: nativeTitlesFor(media, mappings),
    ...relationEvidence(media, resolveMedia),
    // The catalog's literal titles, exactly as the benchmark probe builds them: every verifier rule that reads
    // `rawSearchTitles` (own titles, catalog seasons, generated aliases told apart) then judges what was measured.
    rawSearchTitles: oversizeIdentity ? oversizeIdentity.rawSearchTitles.slice() : [],
    oversizeIdentity,
    mediaIsAdult: !!media.isAdult,
    // Where the media came from when AniList could not answer and nothing cached stood in (`FALLBACK_SOURCE_KEY`: 'kitsu' or
    // 'jikan'): no relations and few synonyms, so `judgeRelease` admits only rows proven by the target's own ids.
    ...(media[FALLBACK_SOURCE_KEY] ? { metadataSource: media[FALLBACK_SOURCE_KEY] } : {}),
    mediaGenres: Array.isArray(media.genres) ? media.genres.slice() : undefined,
    listStatus: ctx.listStatus || undefined,
    ...epRules
  }
  if (ctx.aliasOwnership) target.aliasOwners = aliasOwnersFor(target.anilistId, target.rawSearchTitles.length ? target.rawSearchTitles : target.titles, ctx.aliasOwnership)
  return target
}
