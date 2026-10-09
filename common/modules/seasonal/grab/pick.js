/**
 * Pick best Nyaa/NZB candidate for a target.
 * Soft preferred groups: collect all acceptable items, rank once (preferred set → quality → seeders).
 * All Preferred Groups share equal preference; list order does not matter.
 * Never early-stops because ladder[0] already matched.
 */
import { acceptCandidate, groupLadder, configuredGroup, groupPreferencesFor, rankingSettings, rankingTarget, groupAdmissibleNow, heldForGroupDetail } from './filters.js'
import { parseReleaseTitle, applyIndexerMetadata } from '@/modules/anime/anitomyParse.js'
import { getSeasonalSettings } from '../settings.js'
import { resolveReleaseToTarget } from './resolve.js'
import { parseEpisodeField } from './episodeField.js'
import { preferenceRank, compareReleaseCandidates, aliveRank, toRankCandidate, markSupersededVersions } from './rankCandidates.js'
import { matchesPreferredResolution, resolutionLadder } from './releaseQuality.js'
import { sizeBand, sizeBandCeilingBytes, bytesPerEpisode, episodeMinutesForSize, SIZE_BAND_NAMES, isIdentifiable, deliveryAttemptFamily } from './variety.js'
import { sortEngineFromSettings, enrichResultScores, detectReleaseVersion, compareIdentityPrelude } from './sortEngine.js'
import { usenetDownloadReady } from './usenetReady.js'
import { hydrateCuratedUnknownSizes } from './curatedSize.js'
import { mergeByHash } from './mergeByHash.js'
import { scrapeSeederCounts } from './hydrateSeeders.js'

/**
 * @typedef {Object} PickAttempt
 * @property {string | null} group
 * @property {string} resolution
 * @property {number} rejected
 * @property {Record<string, number>} reasons
 */

/**
 * @typedef {Object} PickWinner
 * @property {string} releaseGroup
 * @property {string | null} preferredSlot
 * @property {string} resolution
 * @property {number} parsedEpisode
 * @property {number} matchedEpisode
 * @property {string} title
 * @property {string} [hash]
 * @property {'torrent' | 'nzb'} [kind]
 */

/**
 * @typedef {Object} PickExplain
 * @property {(string | null)[]} preferredGroups
 * @property {PickWinner} [winner]
 * @property {PickAttempt[]} attempts
 * @property {Array<{ title: string, group: string, seeders: number, trusted: boolean, seadex: boolean, kind: string, qualityScore: number, totalScore: number, ladderSection: string | null }>} [ranked]
 * @property {number} [deadOnly] how many matching releases were refused for having no seeders
 * @property {number} [overCeiling] how many matching releases measured above the size ceiling
 * @property {{ ceiling: string, overCeiling: number, band: string, bytesPerEpisode: number, episodesCovered: number, ceilingBytesPerEpisode: number | null, smallestBytesPerEpisode: number | null, nearSmallestRatio: number, chosenRatioToSmallest: number | null }} [sizeFallback]
 *   set only when nothing at or under the ceiling survived and an oversized release was taken:
 *   the smallest healthy one, or one at most `nearSmallestRatio` times its size with clearly
 *   better health or quality. `smallestBytesPerEpisode` is that smallest live release's size
 *   among rows identity could not separate from the winner; `chosenRatioToSmallest` is the
 *   winner's size over it (1 when the smallest itself was taken).
 */

/** How many runners-up to carry in the explain payload — enough to see the near-misses. */
const RANKED_EXPLAIN_ROWS = 8

/**
 * How far above the smallest live oversized release AutoGrab's oversized tier still lets
 * health and quality decide. See `markOversizeNearSmallest`.
 */
export const OVERSIZE_NEAR_SMALLEST_RATIO = 1.25

/**
 * AutoGrab's seeder floor. In the in-band tier it is a preference (a thin swarm is taken
 * only when nothing counted at or above it survives). In the oversized tier it is a hard
 * gate: see `belowOversizeFloor`.
 */
export const AUTOGRAB_MIN_SEEDERS = 6

/**
 * An oversized row whose swarm was *measured* below the floor — by the listing or by the
 * picker's own scrape. The oversized tier exists to download something rather than nothing,
 * and a 1-5 seeder release above the user's size is the worst of both: more bytes than they
 * asked for, from a swarm that may never finish them. Unmeasured rows are not below the floor
 * (nothing was measured); they stay behind every counted one, exactly as in band. Usenet has
 * no swarm and never reaches this tier.
 * @param {any} c
 */
function belowOversizeFloor (c) {
  if (c?.kind === 'nzb' || c?.seeders == null) return false
  const n = Number(c.seeders) || 0
  return n > 0 && n < AUTOGRAB_MIN_SEEDERS
}

/**
 * Foreign / RAW rows that still resolve to this target.
 *
 * Prefer English when it exists. When the English-translated category is empty,
 * these rows are approved for AutoGrab too (RAW / any language beats nothing).
 *
 * @param {import('./types.js').NyaaItem[]} items
 * @param {import('./types.js').GrabTarget} target
 * @returns {Promise<Array<{ item: import('./types.js').NyaaItem, languageLabel: string }>>}
 */
export async function listForeignMatches (items, target) {
  /** @type {Array<{ item: import('./types.js').NyaaItem, languageLabel: string }>} */
  const out = []
  for (const item of items || []) {
    if (!item?.fallbackLanguage) continue
    let parsed
    try {
      parsed = applyIndexerMetadata(await parseReleaseTitle(item.title), item)
    } catch {
      continue
    }
    const seadex = !!(item.seadex || item.seadexBest || item.host === 'seadex')
    const resolved = await resolveReleaseToTarget(parsed, target, {
      seadex,
      host: item.host,
      episodeAddressed: item.episodeAddressed,
      releaseTitle: item.title
    })
    if (!resolved.ok) continue
    out.push({
      item,
      languageLabel: String(item.languageLabel || 'Non-English')
    })
  }
  return out
}

/**
 * Cheap Wave C gate: stop at the first *alive* acceptable candidate (no rank/sort).
 * Dead-only pools (e.g. SeaDex with 0 seeders) must still allow Nyaa/Sukebei fallback.
 * @param {import('./types.js').NyaaItem[]} items
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} [settings]
 * @param {{ isSeenHash?: (h: string) => boolean, isClaimed?: (id: number, ep: number) => boolean }} [ledger]
 */
export async function hasAcceptableRelease (items, target, settings = getSeasonalSettings(), ledger = {}, opts = {}) {
  const usenetPickable = usenetDownloadReady(settings.usenet)
  // `requireSingle` asks the stricter question "do we have the actual episode yet?".
  // A pack satisfies the target but is the worse answer, so callers deciding whether to
  // keep searching use it: finding a batch must not stop the ladder while a single
  // episode is still one query away. Only meaningful for multi-episode targets — for a
  // movie there is no single to hold out for.
  const requireSingle = !!opts.requireSingle && Number(target.latestAired) > 1
  const acceptSettings = rankingSettings(settings)
  const acceptTarget = rankingTarget(target)

  for (const item of items || []) {
    if (item.kind === 'nzb' && !usenetPickable) continue
    // During the English ladder, foreign/RAW rows must not stop the search early.
    // After the all-anime category merges them, pickAcceptableRelease may still
    // approve them when nothing English survived.
    if (item.fallbackLanguage) continue
    let parsed
    try {
      parsed = applyIndexerMetadata(await parseReleaseTitle(item.title), item)
    } catch {
      continue
    }
    const seadex = !!(item.seadex || item.seadexBest || item.host === 'seadex')
    const resolved = await resolveReleaseToTarget(parsed, target, { seadex, host: item.host, episodeAddressed: item.episodeAddressed, releaseTitle: item.title })
    if (!resolved.ok) continue
    if (requireSingle && parseEpisodeField(parsed.episodeNumber).single == null) continue
    const kind = item.kind === 'nzb' ? 'nzb' : 'torrent'
    // Wave C should still run when only dead torrents passed soft filters
    if (!aliveRank({ ...item, kind })) continue
    const parsedForFilter = {
      ...parsed,
      episodeNumber: resolved.episode,
      releaseGroup: parsed.releaseGroup || item.releaseGroup || ''
    }
    const verdict = acceptCandidate(item, parsedForFilter, acceptTarget, acceptSettings, {
      episodeResolved: true,
      seenHash: !!(item.infoHash && ledger.isSeenHash?.(item.infoHash)),
      claimedEpisode: !!ledger.isClaimed?.(target.anilistId, target.nextEpisode)
    })
    if (!verdict.ok) continue
    // Deliberately strict: a measured-oversize row never ends discovery, even though the
    // final picker may later fall back to the oversized tier. Stopping here would
    // skip the later waves that might still carry an in-band copy.
    if (settings.autoGrabSize && SIZE_BAND_NAMES.includes(settings.autoGrabSize)) {
      const candidate = toRankCandidate(item, parsedForFilter, { target, originalParsed: parsed })
      const band = sizeBand(bytesPerEpisode(candidate), episodeMinutesForSize(target))
      if (band !== 'unknown' && SIZE_BAND_NAMES.indexOf(band) > SIZE_BAND_NAMES.indexOf(settings.autoGrabSize)) continue
    }
    // A row the picker is going to hold must not stop the search. This gate exists to end
    // the cascade early once the episode is in hand, and a closed ladder rung means it is
    // not: stopping here would abandon exactly the later waves that might carry the group
    // being waited for, and the sweep would report a find it then refused to commit to.
    if (!groupAdmissibleNow(parsedForFilter.releaseGroup, target, settings)) continue
    return true
  }
  return false
}

/**
 * @param {import('./types.js').NyaaItem[]} items
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} [settings]
 * @param {{ isSeenHash?: (h: string) => boolean, isClaimed?: (id: number, ep: number) => boolean, preferDelivery?: 'auto' | 'torrent' | 'usenet' }} [ledger]
 */
export async function pickAcceptableRelease (items, target, settings = getSeasonalSettings(), ledger = {}) {
  const seederScrapes = []
  const result = await pickRelease(items, target, settings, ledger, seederScrapes)
  if (seederScrapes.length) result.pick = { ...result.pick, seederScrapes }
  return result
}

async function pickRelease (items, target, settings, ledger, seederScrapes) {
  /** @type {import('./types.js').GrabEvent[]} */
  const skips = []
  const groups = groupLadder(target, settings)
  const preferredRes = target.resolution || settings.resolution
  /** @type {PickAttempt[]} */
  const attempts = []
  /** @type {Record<string, number>} */
  const reasons = {}
  let rejected = 0

  // Curated rows with no size yet: read it from the .torrent before the size-band gate
  // runs. SeaDex usually already published file lengths (filled in cascade); this is the
  // fallback for the few that did not. Non-curated rows are left alone.
  //
  // Same torrent from two hosts (or two query roles) is one candidate. Concatenating
  // AnimeTosho `seeders: null` beside the Nyaa twin with 202 left AutoGrab treating them
  // as rivals — Death Note's Nyaa 1193069 showed twice, `or_bare` and `or_pack`.
  const pool = mergeByHash(items || [], [])

  // Only worth the network when a size preference exists to spend it on — with
  // `autoGrabSize: ''` the band gate below is inert and every fetched byte count would be
  // read by nothing. Results are cached in `curatedSize.js`, so repeated polls of the same
  // show do not re-download the same `.torrent`.
  if (settings.autoGrabSize) await hydrateCuratedUnknownSizes(pool)

  /** @type {Array<{
   *   item: import('./types.js').NyaaItem,
   *   parsed: any,
   *   resolved: { episode: number },
   *   qualityScore: number,
   *   totalScore: number,
   *   preferenceRank: number,
   *   seeders: number,
   *   trusted: boolean,
   *   seadex?: boolean,
   *   seadexBest?: boolean,
   *   kind: 'torrent' | 'nzb',
   *   host?: string,
   *   resMatch: boolean
   * }>} */
  const accepted = []
  const trustedFirst = settings.trustedFirst !== false
  const preferDelivery = ledger.preferDelivery || settings.usenet?.preferDelivery || 'auto'
  // Indexer-on is not enough — NZB must have SABnzbd/NZBGet or an NNTP provider.
  const usenetPickable = usenetDownloadReady(settings.usenet)
  const sortEngine = sortEngineFromSettings(settings)

  // Relaxed accept: no exclusive group×res hard slots. Blacklist / remake / trust still hard.
  const acceptSettings = rankingSettings(settings)
  const acceptTarget = rankingTarget(target)
  // Resolved once — it reads localStorage, and the comparator runs it per comparison.
  const groupPrefs = groupPreferencesFor(target, settings)

  /**
   * @param {import('./types.js').NyaaItem[]} pool
   * @param {{ allowFallbackLanguage?: boolean }} [passOpts]
   */
  async function collectAccepted (pool, passOpts = {}) {
    const allowFallbackLanguage = !!passOpts.allowFallbackLanguage
    for (const item of pool) {
      // Skip NZB when Usenet is off or no download client/provider is configured.
      if (item.kind === 'nzb' && !usenetPickable) continue
      // Prefer English. Only when that pool is empty do we approve RAW / any language.
      if (item.fallbackLanguage && !allowFallbackLanguage) continue
      if (!item.fallbackLanguage && allowFallbackLanguage) continue

      let parsed
      try {
        parsed = applyIndexerMetadata(await parseReleaseTitle(item.title), item)
      } catch {
        rejected++
        reasons.parse_failed = (reasons.parse_failed || 0) + 1
        skips.push({ status: 'skipped', reason: 'parse_failed', title: item.title, updatedAt: Date.now() })
        continue
      }

      const seadex = !!(item.seadex || item.seadexBest || item.host === 'seadex')
      const resolved = await resolveReleaseToTarget(parsed, target, {
        seadex,
        host: item.host,
        episodeAddressed: item.episodeAddressed,
        releaseTitle: item.title
      })
      if (!resolved.ok) {
        rejected++
        reasons[resolved.reason] = (reasons[resolved.reason] || 0) + 1
        skips.push({
          anilistId: target.anilistId,
          episode: target.nextEpisode,
          status: 'skipped',
          reason: resolved.reason,
          title: item.title,
          group: parsed.releaseGroup,
          updatedAt: Date.now()
        })
        continue
      }

      const parsedForFilter = {
        ...parsed,
        episodeNumber: resolved.episode,
        releaseGroup: parsed.releaseGroup || item.releaseGroup || ''
      }
      const verdict = acceptCandidate(item, parsedForFilter, acceptTarget, acceptSettings, {
        episodeResolved: true,
        seenHash: !!(item.infoHash && ledger.isSeenHash?.(item.infoHash)),
        claimedEpisode: !!ledger.isClaimed?.(target.anilistId, target.nextEpisode)
      })

      if (!verdict.ok) {
        rejected++
        reasons[verdict.reason] = (reasons[verdict.reason] || 0) + 1
        skips.push({
          anilistId: target.anilistId,
          episode: target.nextEpisode,
          status: 'skipped',
          reason: verdict.reason,
          title: item.title,
          group: parsedForFilter.releaseGroup,
          hash: item.infoHash,
          displayTitle: target.displayTitle,
          cover: target.cover,
          updatedAt: Date.now()
        })
        continue
      }

      /**
       * A raw disc dump is not a playable episode. The modal still lists them (pushed down
       * the head by `arrangeLadder`); AutoGrab must not start one unattended — measured on
       * Death Note / Cowboy Bebop, a BDMV row can outscore every encode and would otherwise
       * be taken the moment sections 1–5 claim nothing.
       */
      if (!isIdentifiable({ title: item.title, parsed: parsedForFilter })) {
        rejected++
        reasons.raw_disc = (reasons.raw_disc || 0) + 1
        skips.push({
          anilistId: target.anilistId,
          episode: target.nextEpisode,
          status: 'skipped',
          reason: 'raw_disc',
          title: item.title,
          group: parsedForFilter.releaseGroup,
          hash: item.infoHash,
          displayTitle: target.displayTitle,
          cover: target.cover,
          updatedAt: Date.now()
        })
        continue
      }

      /**
       * The group ladder, gated on the *unrelaxed* target and settings.
       *
       * `acceptCandidate` above was handed `rankingSettings(settings)`, which blanks
       * `groups` precisely so a group preference becomes a ranking input instead of a hard
       * slot. That relaxation is right for a preference and wrong for a lock: reading the
       * ladder off `acceptSettings` would blank it here, on the one path — unattended — the
       * lock exists for. So it reads `settings` and `target` directly.
       *
       * Held rows are reported as `wrong_group`, the reason code the UI already knows how to
       * explain, rather than dropped silently. Nothing is committed while a rung is still
       * closed, and the next sweep re-asks with a later clock.
       */
      if (!groupAdmissibleNow(parsedForFilter.releaseGroup, target, settings)) {
        rejected++
        reasons.wrong_group = (reasons.wrong_group || 0) + 1
        skips.push({
          anilistId: target.anilistId,
          episode: target.nextEpisode,
          status: 'skipped',
          reason: 'wrong_group',
          title: item.title,
          group: parsedForFilter.releaseGroup,
          hash: item.infoHash,
          displayTitle: target.displayTitle,
          cover: target.cover,
          detail: heldForGroupDetail(target, settings),
          updatedAt: Date.now()
        })
        continue
      }

      // Built through the shared factory, so AutoGrab and the modal hand the comparator
      // identical objects. Hand-rolling this shape is what silently disabled every quality
      // axis here: the scorer reads `title`/`parseObject`, which the old literal never set.
      accepted.push(toRankCandidate(item, parsedForFilter, {
        preferredResolution: preferredRes,
        preferredCodecs: sortEngine.preferredCodecs,
        preferenceRank: preferenceRank(parsedForFilter, target, settings, item),
        // Lets a batch's size be divided by the episodes it actually covers. Both are
        // needed: `target` supplies the aired count for an untagged pack, and
        // `originalParsed` still carries the release's own span — `parsedForFilter` has
        // had `episodeNumber` overwritten with the resolved episode, which reads as a
        // single and would band every pack by its whole size.
        target,
        originalParsed: parsed,
        extra: {
          resolved,
          // The release's own episode, before the resolved one overwrote it — the key
          // `markOwnRevisions` uses to tell a real v1/v2 pair from two unrelated releases.
          releaseEpisode: parseEpisodeField(parsed?.episodeNumber).single,
          fallbackLanguage: !!item.fallbackLanguage,
          languageLabel: item.languageLabel
        }
      }))
    }
  }

  await collectAccepted(pool, { allowFallbackLanguage: false })
  // Murder Mystery of the Dead, Watanuki-san Chi no, kids RAW dumps, KR TV-DL: the
  // English-translated category is empty while 1_0 still has downloadable rows.
  // Approving those beats a hard miss — English still wins whenever it exists.
  let fallbackLanguagePass = false
  if (!accepted.length) {
    fallbackLanguagePass = true
    await collectAccepted(pool, { allowFallbackLanguage: true })
  }

  attempts.push({
    group: null,
    resolution: preferredRes || 'any',
    rejected,
    reasons
  })

  if (!accepted.length) {
    const last = skips[skips.length - 1]
    return {
      ok: false,
      reason: last?.reason || /** @type {const} */ ('no_result'),
      skips,
      pick: /** @type {PickExplain} */ ({
        preferredGroups: groups,
        attempts
      })
    }
  }

  // A release its own group has already replaced is the copy with the bug in it. Decided
  // over the whole pool, so the comparator itself stays a total order.
  markSupersededVersions(accepted)
  markOwnRevisions(accepted)

  // A torrent with zero seeders cannot be downloaded, so it is never a pick. It would sit
  // in the queue at 0% indefinitely and, worse, count as "handled" — the episode would
  // look claimed while nothing was happening.
  //
  // Only an explicit zero counts. `null` means *unmeasured* (Tokyo Toshokan ships no
  // seeder counts at all) and must stay eligible, and Usenet has no swarm; `aliveRank`
  // already draws both of those distinctions, so it is the single source of truth here.
  const dead = accepted.filter((c) => aliveRank(c) === 0)
  for (const c of dead) {
    skips.push({
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: 'skipped',
      reason: 'no_seeders',
      title: c.item.title,
      group: c.parsed?.releaseGroup,
      hash: c.item.infoHash,
      displayTitle: target.displayTitle,
      cover: target.cover,
      updatedAt: Date.now()
    })
  }
  const live = accepted.filter((c) => aliveRank(c) > 0)
  if (!live.length) {
    return {
      ok: false,
      reason: /** @type {const} */ ('no_seeders'),
      skips,
      pick: /** @type {PickExplain} */ ({
        preferredGroups: groups,
        attempts,
        deadOnly: dead.length
      })
    }
  }
  accepted.length = 0
  accepted.push(...live)

  /**
   * The one gate AutoGrab applies and the modal does not: the size ceiling, as two tiers.
   *
   * Below, `preferredSizeBand` orders the pool by how close each row sits to the ceiling.
   * That is the right rule for a list a person is reading — they can see the sizes and
   * decide — but as the *only* rule for an unattended grab it degrades to "take the biggest
   * thing that survived the other gates" whenever nothing fits: every oversized row bands
   * `huge`, they tie, and the raw score hands over the largest remux in the pool.
   *
   * So the pool is split. Rows at or under the ceiling (and `unknown`) form the first tier.
   * Only when that tier yields nothing alive — none exists, or every in-band row scrapes
   * dead — does the second tier run: the oversized rows, taken **smallest healthy release
   * first, or a slightly larger one with clearly better health or quality**. A stated size
   * is a preference, not a reason to download nothing; when it cannot be met, a release that
   * overshoots it least is the one that honours it best — provided it will actually finish.
   *
   * Health inside the second tier is stricter than in the first: rows measured dead are gone
   * before the tiers are built, unmeasured ones are scraped per tier and dropped on a zero,
   * and a row measured below the 6-seeder floor leaves the tier outright
   * (`belowOversizeFloor`) — in band the floor is only a preference. The floor runs after
   * the resolution rung is chosen, so a thin preferred-resolution rung refuses the tier
   * rather than handing it to another resolution of any size. A row still unmeasured at
   * pick time is measured again at delivery, and verified delivery rejects it there when
   * that count is below the floor (`thin_oversize_swarm`). Only then is the
   * near-smallest band measured (`markOversizeNearSmallest`): rows within
   * OVERSIZE_NEAR_SMALLEST_RATIO of the smallest survivor rank by the shared comparator
   * (seed health, trust, SeaDex, encode quality) instead of raw size; rows above it follow,
   * smallest first. A dead or below-floor smallest release therefore neither wins nor sets
   * the band.
   *
   * Deliberate limits:
   *
   * - **Only measured overflow is oversized.** `unknown` is not "probably too big", it is a
   *   byte count we failed to obtain, and treating it as overflow would invent a fact. It
   *   stays in the first tier, ranked behind everything measured and in-band.
   * - **The band is a ceiling, not an exact match.** Someone who asks for Standard plainly
   *   accepts a mini encode; only rows *above* the ceiling are outside the preference.
   * - **No identity check is relaxed.** Both tiers are drawn from rows that already passed
   *   the resolve, accept, raw-disc and group gates above; the second tier only changes which
   *   *size* is acceptable. Resolution rungs, the seeder scrape and the 6-seeder floor apply
   *   within each tier exactly as before.
   * - **Usenet is not eligible for the second tier.** An NZB downloads every file it names,
   *   with no file selection and no manifest verification, so an oversized one would land
   *   its whole size. Torrents deselect the files they do not need.
   * - **Opt-out per call.** `ledger.oversizeFallback === false` restores the strict refusal.
   *   Discovery probes (the cascade's Wave E preflight) pass it so finding only oversized
   *   rows still keeps searching for an in-band one, and historical benchmark profiles
   *   replay with it so their recorded refusals stay reproducible. Verified delivery passes
   *   it on every re-pick once an in-band attempt failed without proving the release
   *   unusable (see IN_BAND_UNUSABLE_REASONS in verifiedSelection.js), and when the pool
   *   holds an in-band NZB or hashless torrent its re-picks cannot attempt but this picker
   *   still accepts (bandSurvivesOutsideWalk).
   * - **Opt-out for the fallback-language pass.** `ledger.fallbackLanguageOversize === false`
   *   keeps the second tier shut when the accepted set came from the RAW / non-English pass.
   *   Verified delivery passes it on a narrowed re-pick whenever the full pool had English
   *   rows: there the full-pool pick never reaches the RAW pass at all, so a dead English
   *   release excluded from the re-pick must not turn an oversized RAW row into a pick.
   *
   * Every oversized row is still reported as an `over_size_band` skip with its measurement,
   * whether or not the fallback then takes one of them. A pick from the second tier carries
   * `sizeFallback` evidence on the pick, the winner and the event.
   *
   * Runs before the seeder scrape: the in-band AnimeTosho row still needs a count before a
   * 202-seed remux above the ceiling is even considered.
   */
  const sizeCeiling = settings.autoGrabSize || ''
  const oversizeFallback = ledger.oversizeFallback !== false &&
    !(fallbackLanguagePass && ledger.fallbackLanguageOversize === false)
  let overCeiling = 0
  let sizeMinutes = null
  /** @type {any[][]} */
  const tiers = [accepted.slice()]
  /** @type {any[] | null} */
  let oversizeTier = null
  if (accepted.length && sizeCeiling && SIZE_BAND_NAMES.includes(/** @type {any} */ (sizeCeiling))) {
    const minutes = episodeMinutesForSize(target)
    sizeMinutes = minutes
    const want = SIZE_BAND_NAMES.indexOf(/** @type {any} */ (sizeCeiling))
    const inBand = []
    const oversized = []
    for (const c of accepted) {
      const band = sizeBand(bytesPerEpisode(c), minutes)
      const i = SIZE_BAND_NAMES.indexOf(/** @type {any} */ (band))
      if (band === 'unknown' || (i >= 0 && i <= want)) {
        inBand.push(c)
        continue
      }
      oversized.push(c)
      skips.push({
        anilistId: target.anilistId, episode: target.nextEpisode, status: 'skipped',
        reason: 'over_size_band', title: c.item.title, group: c.parsed?.releaseGroup,
        hash: c.item.infoHash, updatedAt: Date.now(),
        sizePolicy: { ceiling: sizeCeiling, band, bytes: c.size,
          bytesPerEpisode: bytesPerEpisode(c), episodesCovered: c.episodesCovered,
          sizeIsPerFile: !!c.sizeIsPerFile, episodeMinutes: minutes }
      })
    }
    overCeiling = oversized.length
    const fallbackRows = oversizeFallback ? oversized.filter((c) => c.kind !== 'nzb') : []
    if (!inBand.length && !fallbackRows.length) {
      return {
        ok: false,
        reason: /** @type {const} */ ('over_size_band'),
        skips,
        pick: /** @type {PickExplain} */ ({
          preferredGroups: groups,
          attempts,
          overCeiling
        })
      }
    }
    tiers.length = 0
    if (inBand.length) tiers.push(inBand)
    if (fallbackRows.length) {
      oversizeTier = fallbackRows
      tiers.push(fallbackRows)
    }
  }

  // Keep hard-policy survivors until availability is known. A preferred rung
  // that scrapes entirely dead must not hide an eligible fallback release, and an
  // in-band tier that scrapes entirely dead must not hide the oversized tier.
  let resolutionFallback = false
  let resolutionUsed = preferredRes
  let scrapedDead = 0
  let belowSeederFloor = 0
  let sizeFallbackUsed = false
  // Oversized tier only: measured below-floor rows leave the tier once its resolution rung is
  // settled, never earlier. They are never picked and never anchor the near-smallest band.
  // Dropping them inside the rung walk instead turned a thin preferred-resolution rung into
  // an empty one, so the walk went on to 720p, 480p, 2160p or an unlabelled remux with no
  // size limit at all — a 5x or 19x download where the user asked for "a bit larger". A
  // rung chosen by liveness that holds nothing above the floor ends the tier: the pick is
  // refused, exactly as the in-band tier never trades the user's resolution for seeders.
  // The in-band tier keeps its floor as a preference, unchanged.
  const dropBelowFloor = (tier) => {
    if (tier !== oversizeTier) return
    const thin = accepted.filter(belowOversizeFloor)
    if (!thin.length) return
    belowSeederFloor += thin.length
    const kept = accepted.filter(c => !belowOversizeFloor(c))
    accepted.length = 0
    accepted.push(...kept)
  }
  for (const tier of tiers) {
    const eligible = tier.slice()
    const rungs = preferredRes
      ? resolutionLadder(preferredRes).map(step => ({ step, rows: eligible.filter(c => matchesPreferredResolution(c.title || c.item?.title, c.parseObject || c.parsed, step)) })).filter(rung => rung.rows.length)
      : []
    // Unlabelled releases were eligible when alone; keep them reachable after
    // every labelled rung has been measured dead too.
    if (rungs.length) {
      const labelled = new Set(rungs.flatMap(rung => rung.rows))
      const unlabelled = eligible.filter(row => !labelled.has(row))
      if (unlabelled.length) rungs.push({ step: '', rows: unlabelled })
    }
    if (!rungs.length) rungs.push({ step: preferredRes ? '' : preferredRes, rows: eligible })
    for (const rung of rungs) {
      accepted.length = 0
      accepted.push(...rung.rows)
      resolutionUsed = rung.step
      resolutionFallback = rung.step !== preferredRes
      // A counted live preferred rung wins without scraping other resolutions. In the
      // oversized tier a counted row below the floor does not count as that: it is about to
      // leave the tier, so it must not stand in for unmeasured rows that still need a count.
      const scrapeBasis = tier === oversizeTier ? accepted.filter(c => !belowOversizeFloor(c)) : accepted
      if (scrapeBasis.length && poolNeedsSeederScrape(scrapeBasis)) {
        seederScrapes.push(...await applyScrapedSeeders(accepted, preferredRes, sortEngine, ledger.scrapeSeeders))
        const deadAfter = accepted.filter(c => aliveRank(c) === 0)
        scrapedDead += deadAfter.length
        for (const c of deadAfter) {
          skips.push({
            anilistId: target.anilistId,
            episode: target.nextEpisode,
            status: 'skipped',
            reason: 'no_seeders',
            title: c.item.title,
            group: c.parsed?.releaseGroup,
            hash: c.item.infoHash,
            displayTitle: target.displayTitle,
            cover: target.cover,
            updatedAt: Date.now()
          })
        }
        const liveAfter = accepted.filter(c => aliveRank(c) > 0)
        accepted.length = 0
        accepted.push(...liveAfter)
      }
      if (accepted.length) break
    }
    dropBelowFloor(tier)
    if (accepted.length) {
      sizeFallbackUsed = tier === oversizeTier
      break
    }
  }
  if (!accepted.length) {
    return {
      ok: false,
      reason: /** @type {const} */ ('no_seeders'),
      skips,
      pick: /** @type {PickExplain} */ ({
        preferredGroups: groups,
        attempts,
        deadOnly: dead.length + scrapedDead,
        // Only when the oversized tier was actually tried, so the strict shape is unchanged.
        ...(oversizeTier ? { overCeiling } : {}),
        ...(belowSeederFloor ? { belowSeederFloor } : {})
      })
    }
  }

  /**
   * Prefer a counted swarm. Unmeasured is the fallback, not a peer of a live torrent.
   *
   * AnimeTosho / Tokyo Toshokan / SeaDex often ship `seeders: null`. Treating that as
   * "strong" let AutoGrab take a fansub with no swarm over a Nyaa row with hundreds of
   * seeders — Death Note: KamiFS from AnimeTosho (`null`) as the fansub slot, while the
   * modal's #1 had 202. `Number(null)` is 0, so folding unmeasured into the floor also
   * used to drop every AT-only show; the fallback below still keeps those eligible when
   * nothing counted exists. The modal is unchanged: it lists unmeasured rows and lets a
   * person scrape them.
   *
   * Floor is above `swarmIsWeak` (≤2). Applied after resolution and size so a lone thin
   * 1080p row is not discarded in favour of a fat 2160p peer, and a huge counted remux
   * cannot occupy the 6+ slot then vanish at the ceiling.
   */
  const unmeasured = (c) => c?.seeders == null
  const measuredStrong = accepted.filter(
    (c) => !unmeasured(c) && Number(c.seeders) >= AUTOGRAB_MIN_SEEDERS
  )
  const measuredAny = accepted.filter(
    (c) => !unmeasured(c) && Number(c.seeders) > 0
  )
  const unmeasuredRows = accepted.filter(unmeasured)
  const preferredLive = measuredStrong.length
    ? measuredStrong
    : (measuredAny.length ? measuredAny : (unmeasuredRows.length ? unmeasuredRows : accepted))
  if (preferredLive.length !== accepted.length) {
    accepted.length = 0
    accepted.push(...preferredLive)
  }

  // Oversized tier only, and only over the rows that survived every liveness gate above,
  // so the band is anchored on a release that can actually be downloaded.
  if (sizeFallbackUsed) {
    markOversizeNearSmallest(accepted, { settings, target, lastPlayedGroup: groupPrefs.lastPlayedGroup })
  }

  // The shared comparator decides, then delivery breaks a genuine tie.
  //
  // There used to be a resolution pre-sort here, ahead of the comparator. It was both
  // redundant and divergent: preferred resolution is already the single heaviest term in
  // the shared score (weight 320, above SeaDex-best), so this only added a way for
  // AutoGrab to order candidates the modal never would.
  accepted.sort((a, b) => {
    // After file identity fails, spend the next bounded inspection on a different
    // release before another codec/checksum variant. All policy, group, resolution
    // and liveness gates above still apply; deferred variants remain reachable.
    const familyAttempts = ledger.deliveryAttemptedFamilies
    const diversity = (familyAttempts?.[deliveryAttemptFamily(a)] || 0) -
      (familyAttempts?.[deliveryAttemptFamily(b)] || 0)
    if (diversity) return diversity
    const cmp = compareReleaseCandidates(a, b, {
      trustedFirst,
      sortEngine,
      settings,
      target,
      /**
       * The two group signals, ranked at different heights either side of SeaDex.
       *
       * Unattended downloads switching group between episodes is the failure users actually
       * notice: episode 1 from Erai-raws and episode 2 from SubsPlease means different
       * subtitle styling, fonts and naming mid-season. So the group this season is actually
       * being taken in outranks a curated recommendation, while a group merely *pinned* in
       * settings does not — see `groupPreferencesFor`.
       *
       * Both read the preference belonging to the *mission this target came from*, never
       * the modal's learned affinity, which would quietly steer unattended grabbing from
       * browsing activity.
       */
      lastPlayedGroup: groupPrefs.lastPlayedGroup,
      preferredGroup: groupPrefs.preferredGroup,
      /**
       * The user's download-size preference, applied here and nowhere else.
       *
       * Shared by automatic AutoGrab (airing polls) and the context-menu / library download
       * actions that commit without opening the modal. Ranks *above* SeaDex in the prelude
       * so a curated remux is not taken when the preference is Standard (or mini/tiny).
       * Within the in-band tier it orders closest-to-ceiling first.
       *
       * In the modal this is left unset — SeaDex stays first and the person can see sizes.
       */
      preferredSizeBand: settings.autoGrabSize || '',
      /**
       * Oversized tier only: the near-smallest band first (`markOversizeNearSmallest`), ranked
       * by the rest of this comparator, then everything larger, smallest first. Every row
       * here bands `huge` and ties on band, so without this the raw score would pick — and
       * its answer is usually the biggest remux. The key sits at the size preference's own
       * height in the prelude: identity, resolution and the last-played group (the season's
       * run lock) still decide first, and a superseded revision never leads its replacement
       * for being a few MB smaller.
       */
      oversizeSmallestFirst: sizeFallbackUsed
    })
    if (cmp) return cmp
    const delivery = compareDelivery(a.kind, b.kind, preferDelivery, a, b)
    if (delivery || !sizeFallbackUsed) return delivery
    // Oversized tier: a near-band tie the comparator cannot split goes to the smaller
    // release, then to the hash, so the pick never depends on the order rows arrived in.
    return (bytesPerEpisode(a) - bytesPerEpisode(b)) ||
      compareText(String(a.item?.infoHash || '').toLowerCase(), String(b.item?.infoHash || '').toLowerCase())
  })

  /**
   * Take the comparator's first row. The modal still rearranges its *displayed* head with
   * `arrangeLadder` so a person can reach a fansub, a remux, and a ripper from the first
   * screen; that is a list layout, not a judgement of which release is best. Reading it as
   * a pick is how MTBB's 98 GiB pack beat MiniMTBB on Attack on Titan and how KamiFS (the
   * fansub slot, AnimeTosho `null` seeders) beat Death Note's 202-seed BDRip.
   *
   * AutoGrab's job is one unattended download. After the gates above — merge, drop dead
   * swarms, size tier, resolution, scrape only if nothing counted survived, 6-seeder
   * floor — the shared sort engine is the same order the modal already computed (with the
   * near-smallest band and smallest-first key switched on at the size preference's height
   * when the oversized tier is in use). The pick is that order's head, not section 3.
   */
  const best = accepted[0]
  const { item, parsed, resolved } = best
  // Only on a pick from the oversized tier, so an in-band pick is byte-identical to the
  // strict picker's and historical receipts replay unchanged.
  const smallestBytesPerEpisode = sizeFallbackUsed ? best.oversizeSmallestBytesPerEpisode ?? null : null
  const sizeFallback = sizeFallbackUsed
    ? {
        ceiling: sizeCeiling,
        overCeiling,
        band: sizeBand(bytesPerEpisode(best), sizeMinutes),
        bytesPerEpisode: bytesPerEpisode(best),
        episodesCovered: best.episodesCovered,
        ceilingBytesPerEpisode: sizeBandCeilingBytes(sizeCeiling, sizeMinutes),
        // Why this one and not the smallest: the band it was judged in, and how far into it.
        smallestBytesPerEpisode,
        nearSmallestRatio: OVERSIZE_NEAR_SMALLEST_RATIO,
        chosenRatioToSmallest: smallestBytesPerEpisode
          ? Math.round(bytesPerEpisode(best) / smallestBytesPerEpisode * 1000) / 1000
          : null
      }
    : null
  // The runners-up, not just the winner. "Why did it take that one?" is unanswerable from
  // the winner alone — the useful information is what it beat and by how much, and that
  // is also the only way to check the pick agrees with the list the modal shows.
  const ranked = accepted.slice(0, RANKED_EXPLAIN_ROWS).map((row) => ({
    title: row.item.title,
    hash: row.item.infoHash,
    ...(ledger.deliveryAttemptedFamilies ? { priorFamilyAttempts: ledger.deliveryAttemptedFamilies[deliveryAttemptFamily(row)] || 0 } : {}),
    group: row.parsed?.releaseGroup || '',
    seeders: row.seeders,
    trusted: row.trusted,
    seadex: row.seadex,
    kind: row.kind,
    qualityScore: row.qualityScore,
    totalScore: row.totalScore,
    // Always null on this path. The modal still stamps ladder sections on its displayed
    // head; AutoGrab no longer rearranges, so the explain list is comparator order.
    ladderSection: row.ladderSection ?? null
  }))
  const group = String(parsed.releaseGroup || '')
  /**
   * This function does **not** record the group.
   *
   * It used to, and that was wrong: the modal path runs this picker purely to discard the
   * result, so computing a winner here fired a write on every *search* — the show's last-used
   * group changed before the user clicked anything, and the list then reordered itself around
   * a choice they never made. Sharing that store between missions made it worse, because an
   * idle search started steering unattended grabbing too.
   *
   * The group is recorded where a release is actually taken: `play`/`queue`/`queueNzb` in the
   * torrent modal, and the successful-enqueue branch in `client.js`.
   */
  const slotIdx = groups.findIndex((g) => g && g.toLowerCase() === group.toLowerCase())
  /** @type {PickExplain} */
  const pick = {
    preferredGroups: groups,
    ranked,
    winner: {
      releaseGroup: group,
      preferredSlot: slotIdx >= 0 ? groups[slotIdx] : null,
      resolution: preferredRes || 'any',
      parsedEpisode: Number(parsed.episodeNumber),
      matchedEpisode: Number(resolved.episode),
      title: item.title,
      hash: item.infoHash,
      kind: best.kind,
      resolutionUsed: resolutionUsed || 'unknown',
      ...(sizeFallback ? { sizeFallback: { ...sizeFallback } } : {})
    },
    attempts,
    ...(sizeFallback ? { sizeFallback: { ...sizeFallback } } : {})
  }

  return {
    ok: true,
    item,
    parsed,
    kind: best.kind,
    event: /** @type {import('./types.js').GrabEvent} */ ({
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: 'matched',
      group: parsed.releaseGroup,
      hash: item.infoHash,
      title: item.title,
      link: item.link,
      displayTitle: target.displayTitle,
      cover: target.cover,
      // Set only when no release existed at the chosen resolution and the gate was relaxed
      // to avoid downloading nothing. Recorded so a surprising resolution in the library is
      // traceable to a decision rather than looking like a bug.
      ...(resolutionFallback ? { resolutionFallback: true } : {}),
      // Same idea for size: nothing at or under the stated ceiling could be downloaded, so
      // the smallest healthy release above it — or a slightly larger, clearly healthier or
      // better one — was taken. Carries the measurement that justified it.
      ...(sizeFallback ? { sizeFallback: { ...sizeFallback } } : {}),
      updatedAt: Date.now()
    }),
    skips,
    pick
  }
}

/**
 * Tie-break by delivery preference when ranks are equal.
 * @param {'torrent' | 'nzb'} a
 * @param {'torrent' | 'nzb'} b
 * @param {'auto' | 'torrent' | 'usenet'} prefer
 * @param {{ seeders?: number }} candA
 * @param {{ seeders?: number }} candB
 */
function compareDelivery (a, b, prefer, candA, candB) {
  if (a === b) return 0
  if (prefer === 'usenet') return a === 'nzb' ? -1 : 1
  if (prefer === 'torrent') return a === 'torrent' ? -1 : 1
  // auto: healthy torrent beats nzb; otherwise nzb beats dead torrent
  if (a === 'torrent' && (Number(candA.seeders) || 0) > 0) return -1
  if (b === 'torrent' && (Number(candB.seeders) || 0) > 0) return 1
  return a === 'nzb' ? -1 : 1
}

/**
 * Whether AutoGrab should ask the tracker for blank seeder counts.
 *
 * A remaining torrent with a live count is enough — scrape is skipped. Explicit 0 is
 * already dropped before this runs, so "known" here means a swarm that can still be
 * picked. Unmeasured-only pools, and pools whose counted rows all failed earlier gates,
 * still scrape.
 *
 * @param {Array<{ kind?: string, seeders?: number | null }>} rows
 */
export function poolNeedsSeederScrape (rows) {
  return !(rows || []).some((c) => c?.kind !== 'nzb' && c?.seeders != null && Number(c.seeders) > 0)
}

/**
 * @param {any[]} accepted
 * @param {string} preferredRes
 * @param {import('../types.js').SortEngineSettings} sortEngine
 */
async function applyScrapedSeeders (accepted, preferredRes, sortEngine, scrape) {
  const receipts = []
  for (const source of ['nyaa', 'sukebei']) {
    const rows = accepted.filter(c => c.kind !== 'nzb' && c.seeders == null &&
      (c.item?.host === 'sukebei' ? 'sukebei' : 'nyaa') === source)
    const hashes = rows.map(c => c.item?.infoHash).filter(Boolean)
    if (!hashes.length) continue
    const counts = await scrapeSeederCounts(hashes, { scrape, source })
    if (counts.receipt) receipts.push(counts.receipt)
    for (const c of rows) {
      const hash = String(c.item?.infoHash || '').toLowerCase().trim()
      if (!counts.has(hash)) continue
      c.seeders = counts.get(hash)
      // Ranking uses the measurement, while the discovery item retains its source count.
      if (c.item && counts.receipt) c.item = { ...c.item, seederScrape: counts.receipt }
      enrichResultScores(c, {
        preferredResolution: preferredRes,
        preferredCodecs: sortEngine.preferredCodecs,
        seadex: !!c.seadex
      })
    }
  }
  return receipts
}

/**
 * The oversized tier's near-smallest band, stamped per row.
 *
 * "The smallest release above your size" is the right rule only between releases that will
 * all download well. Taking a 1.60 GB release with seven seeders over a 1.75 GB one with
 * three hundred, or over the SeaDex-best encode at 1.9 GB, honours the size preference by a
 * few percent and pays for it with a download that crawls or a worse encode. So the smallest
 * live survivor S anchors a band: every row with bytes per episode at most S * `ratio` is
 * `oversizeNearSmallest`, and the comparator ranks those by health, trust, curation and
 * quality instead of size. Rows above the band keep the smallest-first order, so a healthy
 * release twice the size never beats a live smallest one.
 *
 * S is measured per identity class — rows `compareIdentityPrelude` cannot separate (season,
 * extras identity, resolution, run lock) — because the comparator only ever compares sizes
 * inside one class: a smaller wrong-season row must not narrow the band of the right one,
 * and it cannot lead it whatever its band. A row its own group revised away does not anchor
 * S either (it always sorts behind its class), unless the whole class is revised away.
 *
 * Callers run this only over rows that already survived the dead-row drop, the per-tier
 * seeder scrape and the seeder floor, so S is always a release that can be downloaded.
 * Every flag is a per-row key, so the comparator stays transitive.
 *
 * @param {any[]} rows
 * @param {{ settings?: any, target?: any, lastPlayedGroup?: string }} identityOpts
 * @param {number} [ratio]
 */
export function markOversizeNearSmallest (rows, identityOpts, ratio = OVERSIZE_NEAR_SMALLEST_RATIO) {
  const ordered = rows.slice().sort((a, b) => compareIdentityPrelude(a, b, identityOpts))
  /** @type {any[][]} */
  const classes = []
  for (const row of ordered) {
    const current = classes[classes.length - 1]
    if (current && compareIdentityPrelude(current[0], row, identityOpts) === 0) current.push(row)
    else classes.push([row])
  }
  for (const members of classes) {
    const unrevised = members.filter((c) => c.revisedAway !== true)
    const sizes = (unrevised.length ? unrevised : members)
      .map((c) => bytesPerEpisode(c))
      .filter((n) => Number.isFinite(n) && n > 0)
    const smallest = sizes.length ? Math.min(...sizes) : null
    for (const c of members) {
      const bytes = bytesPerEpisode(c)
      c.oversizeSmallestBytesPerEpisode = smallest
      c.oversizeNearSmallest = smallest != null && Number.isFinite(bytes) && bytes > 0 && bytes <= smallest * ratio
    }
  }
}

/** Plain code-unit order, for a tie-break that must not depend on locale. */
function compareText (a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * The oversized tier's stricter revision mark: `revisedAway` is set only when the same
 * group published a higher version of the *same release* in this pool — the same stated
 * episode (the release's own parse, not the resolved one), or the same title once its
 * version marker and checksum are taken out.
 *
 * `superseded` cannot carry that weight. It keys on the resolved episode, so every row a
 * group has in the pool shares one key and a `v2` of anything — another episode, a TV
 * batch — marks the group's OVA bundle or its season pack superseded too. That is tolerable
 * as a score term; as a hard key above size it reordered unrelated works on retained
 * evidence, and the oversized near-smallest band nets it out of the score altogether.
 *
 * So this mark has to catch every real v1/v2 pair on its own. The stated-episode key alone
 * did not: a pack has no single stated episode, and some `S01E04v2` spellings parse without
 * one, so a group's `(01-12)` stayed level with its own `(01-12) v2` and seed health handed
 * the band to the copy the group had replaced. The title key closes that: `(01-12)` and
 * `(01-12) v2`, `[Batch]` and `[Batch] [v2]`, `S01E04` and `S01E04v2` are each one release
 * in two versions, while a group's OVA bundle and its season pack never share a title. A
 * row is revised away when either key finds a higher version. Per-row over the whole pool,
 * so the comparator stays transitive.
 *
 * @param {any[]} candidates
 */
function markOwnRevisions (candidates) {
  const groupOf = (c) => String(c?.parsed?.releaseGroup || c?.parseObject?.release_group || '').trim().toLowerCase()
  const keysOf = (c) => {
    const group = groupOf(c)
    if (!group) return []
    const keys = []
    const ep = c?.releaseEpisode
    if (Number.isFinite(ep)) keys.push(`${group}|e:${ep}`)
    const title = unversionedTitleKey(c?.title || c?.item?.title)
    if (title) keys.push(`${group}|t:${title}`)
    return keys
  }
  /** @type {Map<string, number>} */
  const newest = new Map()
  const rows = candidates.map((c) => ({ c, keys: keysOf(c), version: ownRevisionVersion(c) }))
  for (const { keys, version } of rows) {
    for (const key of keys) if (!(newest.get(key) >= version)) newest.set(key, version)
  }
  for (const { c, keys, version } of rows) {
    c.revisedAway = keys.some((key) => version < /** @type {number} */ (newest.get(key)))
  }
}

/**
 * The revision number `markOwnRevisions` compares. `detectReleaseVersion` first; when it
 * finds none, a version glued to any number — `S01E04v2`, where its word-boundary pattern
 * cannot see the `04v2` inside `E04v2`. Read only here, and only ever compared between two
 * rows of one group that share an unversioned title or a stated episode, so a stray match
 * cannot reorder unrelated releases.
 * @param {any} c
 * @returns {number}
 */
function ownRevisionVersion (c) {
  const version = detectReleaseVersion(c?.title, c?.parseObject)
  if (version > 1) return version
  const glued = /\dv(\d{1,2})(?![A-Za-z0-9])/i.exec(String(c?.title || c?.item?.title || ''))
  const n = glued ? parseInt(glued[1], 10) : NaN
  return Number.isFinite(n) && n >= 1 && n <= 99 ? n : version
}

/**
 * A release title with its revision marker and checksum removed, folded to lowercase
 * alphanumerics: the identity two versions of one release share. Strips exactly the shapes
 * `detectReleaseVersion` reads — a version glued to a number (`04v2`, `E04v2`) and a
 * standalone `v2` / `[v2]` / `(v2)` — plus an 8-hex CRC, which differs between versions.
 * @param {string | undefined} title
 * @returns {string}
 */
export function unversionedTitleKey (title) {
  return String(title || '')
    .replace(/(\d)v\d{1,2}(?![A-Za-z0-9])/gi, '$1')
    .replace(/(^|[\s[(_./-])v\d{1,2}(?=[\s\])_./-]|$)/gi, '$1')
    .replace(/[[(][0-9a-f]{8}[\])]/gi, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}
