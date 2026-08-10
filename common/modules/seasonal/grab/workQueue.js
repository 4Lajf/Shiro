import { lastAired, nextAiring, getAniMappings } from '@/modules/anime/anime.js'
import { anidbEidFromMappings } from '@/modules/anime/aniIds.js'
import { getSeasonalListEntries } from '../listTargets.js'
import { getSeasonalSettings } from '../settings.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { collectScheduleEntries, startOfLocalDay } from '../weekSchedule.js'
import { isAiringOrJustFinished, airingWindowState, episodeAiredAt } from './airing.js'
import { collectTitleSources, expandTitleVariants, stripSeasonWords, titlesFromAniMappings, localeTitleKeys, seasonHintFromTrailingDigit, declaredSeasonFromMediaTitle, nativeTitlesFor, titleNumeralIsShowName } from './titleNormalize.js'
import {
  absoluteFromMappings,
  mappedEpisodeFromMappings,
  seasonHintFromMappings,
  pickEpisodeRules,
  resolveAbsoluteEpisodeForTarget,
  resolveTvSlotEpisodeForTarget
} from './episodeMapping.js'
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
 * @param {number} [episode]
 * @returns {number | null}
 */
function resolveSeasonHint (media, mappings, episode) {
  // Movies / single-entry works are not seasons — ani.zip may stamp a franchise
  // seasonNumber (Anime Mirai 2014 → 4) that poisons S4 search stems.
  const format = String(media?.format || '').toUpperCase()
  const eps = Number(media?.episodes)
  if (format === 'MOVIE' || eps === 1) return null
  const fromMap = seasonHintFromMappings(mappings, episode)
  const romaji = media?.title?.romaji || media?.title?.english || ''
  const english = media?.title?.english || ''
  // A season the title states *in words* wins outright, in either direction. Letting it win
  // only when its number was higher meant "SAC_2045 Season 2" lost to ani.zip's 4 — it
  // counts the intervening OVAs and films — and every stem went out as S4.
  const declared =
    declaredSeasonFromMediaTitle(romaji) ||
    declaredSeasonFromMediaTitle(english) ||
    null
  if (declared) return declared
  const fromTitle =
    stripSeasonWords(romaji).season ||
    stripSeasonWords(english).season ||
    null
  // Title "2nd Season" / "Season 2" wins when mappings under-report (NieR Part 2).
  // …except where that numeral is the show's own name (Combattler V). Keyed on the AniList
  // id — see `titleNumeralIsShowName`, which explains why this one is not inferable.
  if (fromTitle && fromTitle > 1 && (!fromMap || fromMap < fromTitle) && !titleNumeralIsShowName(media?.id)) {
    return fromTitle
  }
  // OVA/ONA/SPECIAL: ani.zip "season" is often the parent franchise slot
  // (Macross Dynamite 7 → 7), not an AniList cour split. Trust title wording only.
  if (format === 'OVA' || format === 'ONA' || format === 'SPECIAL' || format === 'MUSIC') {
    if (fromTitle) return fromTitle
    return seasonHintFromTrailingDigit(media)
  }
  if (fromMap) return fromMap
  if (fromTitle) return fromTitle
  // Trailing franchise digit when ani.zip omitted seasonNumber (Thunderbolt Fantasy 4).
  return seasonHintFromTrailingDigit(media)
}

/**
 * How many episodes the entry immediately before this one holds.
 *
 * A cour-2 entry restarts at 1 on AniList while fansubs keep counting across the split,
 * so the offset between the two numberings is exactly the prequel's length. Guessing it
 * from this cour's own length is wrong whenever the parts are uneven, and the wrong
 * number reaches the wrong-episode gate as an acceptable one — so an unknown prequel
 * yields null and the offset is simply not applied.
 *
 * Only a prequel of this entry's own format can be the part before it — a cour split
 * does not change format halfway. One Piece's prequel is a one-episode ONA, and taking
 * any prequel at all would offer "1" as the length of everything before it.
 *
 * Ambiguity counts as unknown too: several same-format prequels of differing lengths
 * give no single answer.
 *
 * @param {any} media
 * @returns {number | null}
 */
function prequelEpisodeCount (media) {
  const format = String(media?.format || '')
  if (!format) return null
  const counts = new Set(
    (media?.relations?.edges || [])
      .filter((e) => e?.relationType === 'PREQUEL' && String(e?.node?.format || '') === format)
      .map((e) => Number(e?.node?.episodes))
      .filter((n) => Number.isFinite(n) && n > 0)
  )
  return counts.size === 1 ? [...counts][0] : null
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
      mappings = await getAniMappings(media.id)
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

    for (const nextEpisode of episodes) {
      const mappedEpisode = mappedEpisodeFromMappings(mappings, nextEpisode)
      const mediaTitles = [
        media.title?.romaji,
        media.title?.english,
        media.title?.userPreferred,
        ...(media.synonyms || [])
      ].filter(Boolean)
      const epSeasonHint = resolveSeasonHint(media, mappings, nextEpisode)
      const absoluteEpisode = resolveAbsoluteEpisodeForTarget({
        mappings,
        episode: nextEpisode,
        titles: mediaTitles,
        format: media.format,
        episodes: media.episodes,
        priorPartEpisodes: prequelEpisodeCount(media),
        // The same hint the target will carry, so the offset and the season gate that
        // consumes it cannot disagree about which season this is.
        seasonHint: epSeasonHint ?? seasonHint
      })
      const tvSlotEpisode = resolveTvSlotEpisodeForTarget({
        titles: mediaTitles,
        format: media.format,
        episodes: media.episodes
      })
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
        // An explicit run-level group wins: a multi-episode download locks to whatever the
        // first episode settled on, so the season does not arrive as a patchwork of groups.
        // Otherwise the unattended lock applies — never `perShow.preferredGroup`, which is
        // the group the user browses the modal with and has nothing to say about what runs
        // unattended.
        preferredGroup: opts.preferredGroup || perShow.autoGrabGroup,
        // Says which of the two stored preferences applies downstream. `acceptCandidate` and
        // `groupLadder` are reached from both missions and cannot tell them apart otherwise.
        groupScope: 'autograb',
        // Decides whether the older `.org` archive is worth asking — it stopped ingesting
        // around 2020, so for anything newer the request is guaranteed to return nothing.
        year: Number(media.seasonYear || media.startDate?.year) || undefined,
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
        mappedEpisode: mappedEpisode ?? undefined,
        absoluteEpisode: absoluteEpisode ?? undefined,
        absoluteEpisodePrior: absoluteEpisodePrior ?? undefined,
        tvSlotEpisode: tvSlotEpisode ?? undefined,
        seasonHint: epSeasonHint ?? seasonHint ?? undefined,
        anidbAid: Number.isFinite(anidbAid) ? anidbAid : undefined,
        anidbEid: anidbEid != null ? anidbEid : undefined,
        // Drives the trusted-uploader requirement: it is a rule about unattended grabbing
        // of currently-airing shows, not about every release the app can reach.
        airing: isAiringOrJustFinished(media),
        // When this episode aired in Japan — the clock the group ladder escalates against.
        // Absent for anything AniList has no schedule node for, which the ladder reads as
        // "no timing", not as "aired long ago".
        airedAt: episodeAiredAt(media, nextEpisode) ?? undefined,
        nativeTitles: nativeTitlesFor(media, mappings),
        mediaIsAdult: !!media.isAdult,
        mediaGenres: Array.isArray(media.genres) ? media.genres.slice() : undefined,
        listStatus: listStatus || undefined,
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
