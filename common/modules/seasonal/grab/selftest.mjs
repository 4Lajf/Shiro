/**
 * Lightweight unit checks for AutoGrab pure helpers.
 * Run from the repo root:
 *   pnpm test:seasonal
 *
 * Or directly:
 *   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/selftest.mjs
 *
 * The hooks are required now that this suite reaches into `cascadeSearch`, which imports
 * through the `@/` alias. They also polyfill `window`/`localStorage` for renderer modules.
 */
import assert from 'node:assert/strict'
import { acceptCandidate, inQuietHours, groupLadder, configuredGroup, groupLadderRungs, groupLadderAt, groupAdmissibleNow, heldForGroupDetail } from './filters.js'
import { isAiringOrJustFinished, airingWindowState, finishedCouldAirIn } from './airing.js'
import { missingEpisodeList, runMissingSequence, withManualPicker } from './runMissing.js'
import { arrangeLadder, varietyProfile, sizeBand, sizeBandCeilingBytes, DEFAULT_SIZE_BAND_UNITS, isIdentifiable, crownBestRelease, dedupeByIdentity, episodeMinutesForSize, bytesPerEpisode, sizeMeasuresOneFile, filmsCoveredFromTitle, VARIETY_TOP_N } from './variety.js'
import { isFansubGroup, fansubGroupsForShow, ensureFansubGroups, isValidFansubPayload, resetFansubGroupsForTest, setFansubSourceUrl } from './fansubTier.js'
import { detectSourceClass, detectCodec, detectAudio, detectStreamingService } from './releaseQuality.js'
import { buildSearchQueries } from './searchQueries.js'
import { titleQueries as literalTitleQueries } from './cascadeSearch.js'
import {
  createSimpleTitles,
  buildCheapSearchQueries,
  buildExpandSearchQueries
} from './simpleSearchQueries.js'
import {
  expandTitleVariants,
  decorativeMarkVariant,
  hyphenatedStemVariant,
  midTitleSeasonVariants,
  extraInstallmentNumber,
  seasonTokenFromReleaseTitle,
  releaseHeadlineNamesTarget,
  volumeNumberVariants,
  releaseMatchesTargetTitles,
  unaccountedSequelMarker,
  unaccountedDerivativeMarker,
  unaccountedBrandContext,
  unaccountedTitleIdentityNumber,
  missingTitleIdentityNumber,
  foldParticles,
  foldAlnum,
  titlesLooselyMatch,
  hasPossibleTitleOverlap,
  isLatinSearchable,
  collectTitleSources,
  foldDiacritics,
  stripTvMarker,
  stripEpisodeLabelInfix,
  titlesFromAniMappings,
  stripSeasonWords,
  normalizeSeasonScript,
  titleStems,
  distinctiveTitleTails,
  searchSpellingVariants,
  isMetaSearchStem,
  hasYearSearchTag,
  releaseSeasonFromTitle,
  isNonSearchableLocaleTitle,
  localeTitleKeys,
  declaresSeasonAlready,
  isDanglingStructuralStem,
  numberBelongsToTitle,
  isCompoundSuffixStem,
  punctuationSeasonMismatch,
  trailingMarkRun,
  explicitSeasonFromTitle,
  releaseCarriesNativeInstallmentTitle,
  releaseSeasonSpan,
  releaseEpisodeSpan,
  elidedSegmentTitles,
  stripTrailingMatchNoise,
  stripReleaseNoise,
  installmentNumberFromTitles,
  tvSlotEpisodeFromTitles,
  partSplitFromTitles,
  seasonHintFromTrailingDigit,
  movieInstallmentFromRelease,
  isFranchiseCompleteMoviePack,
  romanSeasonIsTitleIdentity,
  titleNumeralIsShowName,
  declaredSeasonFromMediaTitle,
  releaseCarriesNativeTitle,
  nativeTitlesFor,
  parentSearchStems,
  foldRomanization,
  foldLongVowels,
  softHepburnFold,
  stripCjk,
  arabicSeasonIsTitleIdentity,
  compoundBrandDigitIsTitleIdentity,
  anthologyListsTargetTitle,
  releaseNamesInstallmentFilm,
  releaseNamesCourNativePart,
  releaseIsTitleConcatenation,
  releaseAliasNamesTarget,
  releaseStatedPartAnyForm
} from './titleNormalize.js'
import { allowedSearchEpisodes, extrasParentMedia, mappedEpisodeFromMappings, preferredSearchEpisode, resolveAbsoluteEpisodeForTarget, resolveExtrasParentSeasonHint, resolveSeasonHint, resolveTvSlotEpisodeForTarget, installmentAbsoluteRange, sumPrequelEpisodes, priorPartOffset, weeklyReleaseFacts, namesOnlyAKind } from './episodeMapping.js'
import { aliasOwnershipIndex, aliasOwnersFor, parentSlotFileIndex, verifyBenchmarkAccepts, verifyBenchmarkCandidate, verifyBenchmarkTorrentManifest, verifySeasonalRuntimeFileMapping } from './benchmarkVerifier.js'
import { setInspectionEra } from './inspectionEra.js'
import { manifestFileIndexHintSelection, normalizeSeasonalRuntimeProof, normalizeSeasonalTargetReference, seasonalDeliveryPlan, seasonalManifestDeliverySelection, seasonalManifestIntentFileSelection, seasonalManifestTargetFileMappings, seasonalRuntimeProofForCandidate, seasonalWantedFileSelection, seasonalWholePackFallbackIsSafe } from './deliveryPlan.js'
import { isHttpTorrentMetadataUrl } from './torrentId.js'
import { DEFAULT_SEASONAL } from '../defaults.js'
import { anitomyscript, explicitEpisodeFromTitle, isReleaseExtraTitle, parseReleaseTitle, applyIndexerMetadata } from '../../anime/anitomyParse.js'
import { episodeFromFileName, episodesFromFileName, explicitEpisodesFromTitle, wantedEpisodeFileIndexes, isDedicatedJunkExtraTitle } from '../../anime/episodeFromName.js'
import { describeEpisodeFiles } from '../../anime/episodeFiles.js'
import { pendingDecisions, pruneDismissed, decisionKey, decisionClock, DECISION_DELAY_MS } from './pendingDecisions.js'
import {
  animetoshoRows,
  mapAnimetoshoRow,
  withNzbVariants,
  animetoshoTrustLevel,
  dominantAid
} from '../../../../electron/src/main/seasonal/animetoshoParse.js'
import { countOnDiskEpisodes, countBehindDisk, localDiskKey } from './localDisk.js'
import { scoreReleaseQuality, scoreSeedHealth, matchesPreferredResolution, buildQualityBreakdown, detectReleaseVersion, resolutionLadder } from './releaseQuality.js'
import { totalReleaseScore, compareReleaseCandidates, seederTier, preferenceRank, aliveRank, sizeToBytes } from './rankCandidates.js'
import { classifyNsfwMode, hostsFor, hostsInWave, HOST_LABELS, hostLabel } from './nsfwHosts.js'
import { parseNyaaHtml, parseNyaaRssXml, nyaaHtmlUrl, nyaaCategory } from '../../../../electron/src/main/seasonal/nyaaHtmlParse.js'
import { detectReleaseLanguage, detectGroupLanguage, releaseLanguageLabel, hasEnglishReleaseMarker, sourceBucketLanguageLabel, statedReleaseLanguage, subtitleLanguageClaim } from '../../anime/releaseLanguage.js'
import { FANSUB_GROUPS } from './fansubGroups.js'
// Pulls the `@/` alias graph — run this suite via scripts/shiru-node-hooks.mjs.
import {
  timedFetchHost as timedFetchHostForTest,
  DEFAULT_HOST_TIMEOUT_MS,
  ANIMETOSHO_HOST_TIMEOUT_MS,
  LONG_HOST_TIMEOUT_MS,
  LADDER_HOST_TIMEOUT_MS,
  hostBudgetForTest,
  resetHostBreakers,
  hostIsTrippedForTest,
  markEpisodeAddressed,
  mergeByHash,
  seadexRowSize,
  tagSourceBucket
} from './cascadeSearch.js'
import { collectDeadTorrentHashes, deadSwarmVerdict, deadRetriesExhausted, DEAD_SWARM_MS, MAX_DEAD_RETRIES } from './hashRematch.js'
import { toRankCandidate, markSupersededVersions } from './rankCandidates.js'
import { pickAcceptableRelease, hasAcceptableRelease, listForeignMatches, poolNeedsSeederScrape, numberingContradictedRows, oversizeIdentityFromMedia, listingContradiction, listingRefusal, listingVerified, UNREAD_DELIVERY_UNVERIFIED } from './pick.js'
import { usenetDownloadReady } from './usenetReady.js'
import {
  torrentSizeFromSeadexFiles,
  isCuratedUnknownSize,
  hydrateCuratedUnknownSizes,
  resetCuratedSizeCacheForTest
} from './curatedSize.js'
import { eventReasonInfo, reasonInfo } from './reasons.js'
import { rememberGroup, clearGroup, effectivePreferredGroup } from './groupAffinity.js'
import { describeAutoGrabGroup } from './groupTip.js'
import { SEARCH_STEM_CORPUS } from './fixtures/searchStems.corpus.mjs'
import { LIVE_QUERY_CORPUS } from './fixtures/liveQuery.corpus.mjs'
import { SEASON_ADJUDICATION_CASES } from './fixtures/seasonAdjudication.corpus.mjs'
import baseFiled from './fixtures/baseFiled.corpus.mjs'
import {
  META_VS_YEAR_CASES,
  SEASON_SYNONYM_CASES,
  ABSOLUTE_EP_BUDGET_CASES,
  ORDINAL_SEASON_QUERY_CASES,
  SEADEX_SINGLE_FILE_CASES,
  SORT_SCORE_ORDER_CASES
} from './fixtures/regression.corpus.mjs'
import {
  compareSortPrelude,
  compareWithSortEngine,
  defaultSortEngine,
  normalizeSortEngine,
  DEFAULT_ADVANCED_WEIGHTS,
  EDITABLE_ADVANCED_WEIGHTS,
  enrichResultScores,
  episodeSpanRank,
  episodesCovered,
  formatScoreBreakdown,
  freshnessPoints,
  seedHealthPoints,
  sizeEfficiencyPoints,
  swarmIsWeak
} from './sortEngine.js'
import { parseEpisodeField, episodeFieldCoversTarget, seadexAllowsMissingEpisode, allowSingleFileEpisodeFallback } from './episodeField.js'
import {
  createBaselineTitles,
  pickTitlesForOr,
  anchoredEpisodePhrases,
  chunkPhraseQueries,
  parentSeasonTitles,
  buildBaselineOrQuery,
  buildBaselineOrSearchSpecs,
  extrasParentTitles,
  extrasKindFromTitles,
  releaseMatchesExtrasKind,
  releaseMatchesExtrasParent,
  targetCanUseExtrasParent,
  needsYearDisambiguation,
  withYearAnchoredTitles,
  buildBareAltSpellingQuery,
  ownNameSequelHeads,
  underscoreJoinedTitle
} from './baselineOrSearch.js'
import {
  packsAreAcceptable,
  resolveReleaseToTarget
} from './resolve.js'
import { officialUploadFor, confirmOfficialUpload, isLikelyTrailerClip } from './officialUpload.js'
import { fetchAnimetoshoTitleRoute, titleVoteReachesPrequel } from './cascadeSearch.js'
import { SEASONAL } from '../../bridge.js'
import { seadexTorrentsFromResponse } from '../../anime/seadex.js'

/**
 * @param {Partial<import('./types.js').GrabTarget>} [o]
 * @returns {import('./types.js').GrabTarget}
 */
function tgt (o = {}) {
  return {
    anilistId: 1,
    nextEpisode: 4,
    enabled: true,
    titles: [],
    searchQueries: [],
    progress: 0,
    latestAired: 4,
    behind: 0,
    ...o
  }
}

/**
 * @param {Partial<import('./types.js').NyaaItem>} [o]
 * @returns {import('./types.js').NyaaItem}
 */
/**
 * The picker's refusal of a row: the resolver's reason, else the listing verifier's contradiction it consults
 * (`listingContradiction`), else null (admitted).
 * @param {string} title
 * @param {any} target
 * @param {any} [opts]
 */
async function pickRefusal (title, target, opts = {}) {
  const resolved = await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title, ...opts })
  return resolved.ok ? listingContradiction({ title, pubDate: opts.pubDate }, target) : resolved.reason
}

/**
 * Refused before any delivery that reads no files (an NZB, `listingRefusal`): by the resolver or the listing verifier's
 * contradiction, or because the listing does not verify the target.
 * @param {string} title
 * @param {any} target
 * @param {any} [opts]
 */
async function unreadRefused (title, target, opts = {}) {
  return (await pickRefusal(title, target, opts)) != null || verifyBenchmarkCandidate({ title, pubDate: opts.pubDate }, target).verdict !== 'verified'
}

/** The resolver takes the line (a pack stating no episode is left to its files). */
async function packResolves (target, title) {
  return (await resolveReleaseToTarget(await parseReleaseTitle(title), target, { releaseTitle: title })).ok
}

function nyaa (o = {}) {
  return {
    title: 'x',
    trusted: true,
    remake: false,
    infoHash: 'abc',
    link: '',
    guid: '',
    pubDate: '',
    seeders: 1,
    ...o
  }
}

/**
 * @param {Partial<import('../types.js').SeasonalSettings>} [o]
 * @returns {import('../types.js').SeasonalSettings}
 */
function settings (o = {}) {
  return /** @type {import('../types.js').SeasonalSettings} */ ({
    enabled: true,
    homeMode: 'seasonal',
    scheduleView: 'week',
    listStatuses: ['CURRENT'],
    groups: ['SubsPlease'],
    trustedFirst: true,
    allowRemake: false,
    resolution: '1080',
    pollIntervalSec: 300,
    quietHours: null,
    autoGrab: true,
    perShow: {},
    ...o
  })
}

let passed = 0
/**
 * @param {string} name
 * @param {() => void} fn
 */
function ok (name, fn) {
  try {
    const r = fn()
    // A promise here would swallow its rejection and report a pass. Async cases must go
    // through `okAsync`, which is awaited at the call site.
    if (r && typeof r.then === 'function') {
      throw new Error('async test passed to ok() — use okAsync and await it')
    }
    passed++
    console.log(`  ✓ ${name}`)
  } catch (e) {
    console.error(`  ✗ ${name}`)
    console.error(e)
    process.exitCode = 1
  }
}

/**
 * @param {string} name
 * @param {() => Promise<void>} fn
 */
async function okAsync (name, fn) {
  try {
    await fn()
    passed++
    console.log(`  ✓ ${name}`)
  } catch (e) {
    console.error(`  ✗ ${name}`)
    console.error(e)
    process.exitCode = 1
  }
}

console.log('filters')
ok('rejects OVA/Bonus Stage as TV episode 1', () => {
  const parsed = { episodeNumber: 1, releaseGroup: 'SubsPlease', videoResolution: '1080' }
  assert.deepEqual(
    acceptCandidate(
      nyaa({
        title:
          '[SubsPlease] Kono Subarashii Sekai ni Shukufuku wo! S3 - OVA1 (1080p) [DFAD463B].mkv'
      }),
      parsed,
      tgt({ nextEpisode: 1, seasonHint: 3 }),
      settings()
    ),
    { ok: false, reason: 'wrong_episode' }
  )
  assert.deepEqual(
    acceptCandidate(
      nyaa({
        title:
          '[Judas] Kono Subarashii Sekai ni Shukufuku o! 3 Bonus Stage - OVA 01 [1080p]'
      }),
      parsed,
      tgt({ nextEpisode: 1, seasonHint: 3 }),
      settings()
    ),
    { ok: false, reason: 'wrong_episode' }
  )
  // Format tag + resolution height is not "ONA episode 1280".
  assert.equal(
    acceptCandidate(
      nyaa({
        title: 'Kotoura-san Yori - Haruka no Heya 第1-6回 (ONA 1280x720 x264 AAC)'
      }),
      { episodeNumber: 1, releaseGroup: '', videoResolution: '720' },
      tgt({ nextEpisode: 1, format: 'ONA' }),
      settings({ resolution: '' })
    ).ok,
    true
  )
})

ok('accepts matching trusted release', () => {
  const item = nyaa()
  const parsed = { episodeNumber: 4, releaseGroup: 'SubsPlease', videoResolution: '1080' }
  assert.equal(acceptCandidate(item, parsed, tgt(), settings()).ok, true)
})

ok('rejects wrong episode (progress+1 policy)', () => {
  const item = nyaa()
  const parsed = { episodeNumber: 7, releaseGroup: 'SubsPlease', videoResolution: '1080' }
  assert.deepEqual(acceptCandidate(item, parsed, tgt(), settings()), { ok: false, reason: 'wrong_episode' })
})

ok('episodeResolved skips the membership recheck that absolute/offset numbering fails', () => {
  const item = nyaa()
  const parsed = { episodeNumber: 4, releaseGroup: 'SubsPlease', videoResolution: '1080' }

  // Under either per-show numbering override the allowed set holds the *converted* number
  // only, so the seasonal number `resolveReleaseToTarget` normalises to is not in it.
  const absolute = tgt({ episodeNumbering: 'absolute', absoluteEpisode: 28 })
  const offset = tgt({ episodeNumbering: 'offset', episodeOffset: 12 })
  assert.deepEqual(allowedSearchEpisodes(absolute), [28])
  assert.deepEqual(allowedSearchEpisodes(offset), [16])

  // Without the flag the recheck contradicts the resolver and nothing can be downloaded.
  assert.equal(acceptCandidate(item, parsed, absolute, settings()).reason, 'wrong_episode')
  assert.equal(acceptCandidate(item, parsed, offset, settings()).reason, 'wrong_episode')

  // With it, both accept — and the release the resolver picked survives.
  assert.equal(acceptCandidate(item, parsed, absolute, settings(), { episodeResolved: true }).ok, true)
  assert.equal(acceptCandidate(item, parsed, offset, settings(), { episodeResolved: true }).ok, true)

  // The flag waives membership, not the shape check: a resolver branch can still hand back
  // 0 for a target with no usable episode number, and that must not become a download.
  for (const bad of [0, -1, NaN, undefined]) {
    assert.equal(
      acceptCandidate(item, { ...parsed, episodeNumber: bad }, tgt(), settings(), { episodeResolved: true }).reason,
      'wrong_episode'
    )
  }

  // Every other gate still applies under the flag.
  assert.equal(
    acceptCandidate(nyaa({ trusted: false }), parsed, tgt(), settings({ allowUntrustedDownloads: false, untrustedDownloads: 'never' }), { episodeResolved: true }).reason,
    'not_trusted'
  )
})

ok('accepts untrusted when allowUntrustedDownloads is on', () => {
  const item = nyaa({ trusted: false })
  const parsed = { episodeNumber: 4, releaseGroup: 'SubsPlease', videoResolution: '1080' }
  assert.equal(acceptCandidate(item, parsed, tgt(), settings({ allowUntrustedDownloads: true })).ok, true)
})

ok('with allowUntrustedDownloads off, untrusted is taken last, or refused under untrustedDownloads never', () => {
  const item = nyaa({ trusted: false })
  const parsed = { episodeNumber: 4, releaseGroup: 'SubsPlease', videoResolution: '1080' }
  // Refusal audit N3: the picker ranks it after every trusted release (`untrustedPolicy`: 'last').
  assert.deepEqual(
    acceptCandidate(item, parsed, tgt(), settings({ allowUntrustedDownloads: false })),
    { ok: true, untrustedLast: true }
  )
  assert.deepEqual(
    acceptCandidate(item, parsed, tgt(), settings({ allowUntrustedDownloads: false, untrustedDownloads: 'never' })),
    { ok: false, reason: 'not_trusted' }
  )
  assert.deepEqual(acceptCandidate(nyaa({ trusted: true }), parsed, tgt(), settings({ allowUntrustedDownloads: false })), { ok: true })
})

ok('per-show allowUntrusted overrides global off', () => {
  const item = nyaa({ trusted: false })
  const parsed = { episodeNumber: 4, releaseGroup: 'SubsPlease', videoResolution: '1080' }
  assert.equal(
    acceptCandidate(item, parsed, tgt(), settings({
      allowUntrustedDownloads: false,
      perShow: { 1: { allowUntrusted: true } }
    })).ok,
    true
  )
})

ok('nzb skips not_trusted gate', () => {
  const item = nyaa({ trusted: false, seeders: 0, kind: 'nzb' })
  const parsed = { episodeNumber: 4, releaseGroup: 'SubsPlease', videoResolution: '1080' }
  assert.equal(
    acceptCandidate(item, parsed, tgt(), settings({ allowUntrustedDownloads: false })).ok,
    true
  )
})

ok('rejects remake when disallowed', () => {
  const item = nyaa({ remake: true })
  const parsed = { episodeNumber: 4, releaseGroup: 'SubsPlease', videoResolution: '1080' }
  assert.deepEqual(acceptCandidate(item, parsed, tgt(), settings()), { ok: false, reason: 'remake' })
})

ok('soft-accepts non-preferred group (ranked later, not rejected)', () => {
  const item = nyaa()
  const parsed = { episodeNumber: 4, releaseGroup: 'HorribleSubs', videoResolution: '1080' }
  const target = tgt()
  assert.equal(acceptCandidate(item, parsed, target, settings()).ok, true)

  // group set: membership only (order ignored for ranking); per-show preferred included for search hints
  assert.deepEqual(groupLadder(target, settings({ groups: ['SubsPlease', 'Erai-raws'] })), ['SubsPlease', 'Erai-raws'])
  assert.deepEqual(
    groupLadder(tgt({ preferredGroup: 'Erai-raws' }), settings()),
    ['Erai-raws', 'SubsPlease']
  )
  assert.deepEqual(groupLadder(target, settings({ groups: [] })), [null])
  assert.deepEqual(
    groupLadder(target, settings({ groups: ['SubsPlease', 'HorribleSubs'], blacklistGroups: ['HorribleSubs'] })),
    ['SubsPlease']
  )
})

ok('rejects blacklisted group', () => {
  const item = nyaa()
  const parsed = { episodeNumber: 4, releaseGroup: 'HorribleSubs', videoResolution: '1080' }
  const cfg = settings({
    groups: ['SubsPlease', 'HorribleSubs'],
    blacklistGroups: ['HorribleSubs']
  })
  assert.deepEqual(acceptCandidate(item, parsed, tgt(), cfg), { ok: false, reason: 'blacklisted_group' })
  // per-show preferred still wins
  assert.equal(
    acceptCandidate(item, parsed, tgt({ preferredGroup: 'HorribleSubs' }), cfg).ok,
    true
  )
})

ok('quiet hours overnight wrap', () => {
  const d = new Date()
  d.setHours(23, 0, 0, 0)
  assert.equal(inQuietHours(d, { start: '22:00', end: '06:00' }), true)
  d.setHours(7, 0, 0, 0)
  assert.equal(inQuietHours(d, { start: '22:00', end: '06:00' }), false)
  d.setHours(3, 0, 0, 0)
  assert.equal(inQuietHours(d, { start: '22:00', end: '06:00' }), true)
})

ok('quiet hours null = off', () => {
  assert.equal(inQuietHours(Date.now(), null), false)
})

ok('resolution ladder descends', () => {
  assert.deepEqual(resolutionLadder('1080'), ['1080', '720', '540', '480', '2160'])
  assert.deepEqual(resolutionLadder('720p'), ['720', '540', '480', '1080', '2160'])
  assert.deepEqual(resolutionLadder(''), [])
})

console.log('titleNormalize')
ok('wo/o + compound + S3 vs 3rd Season', () => {
  const al = 'Jidou Hanbaiki ni Umarekawatta Ore wa Meikyuu wo Samayou 3rd Season'
  const nyaa = 'Jidouhanbaiki ni Umarekawatta Ore wa Meikyuu o Samayou S3'
  const { titles } = expandTitleVariants([al])
  assert.equal(releaseMatchesTargetTitles(nyaa, titles), true)
})

ok('quote vs tilde Megami', () => {
  const al = 'Megami "Isekai Tensei Nani ni Naritai Desu ka" Ore "Yuusha no Rokkotsu de"'
  const nyaa = 'Megami ~Isekai Tensei Nani ni Naritai Desu ka~ Ore ~Yuusha no Rokkotsu de~'
  assert.equal(titlesLooselyMatch(al, nyaa), true)
})

ok('Toukyuujo ↔ Toukyuujyo + Dodge Danko suffix (Dodge Danko ep3)', () => {
  const matchTitles = [
    'Dodge Danko',
    'Flaming Dodgeball Girl Danko',
    'Honoo no Toukyuujyo Dodge Danko',
    'Hono no Tokyujo: Dodge Danko',
    'Dodgeball Girl Danko'
  ]
  const { titles } = expandTitleVariants(matchTitles)
  assert.equal(
    releaseMatchesTargetTitles('Honoo no Toukyuujo Dodge Danko', titles),
    true,
    'romaji y-drift + full title'
  )
  assert.equal(
    releaseMatchesTargetTitles('鬥球女彈子 / Honoo no Toukyuujo: Dodge Danko', titles),
    true,
    'CJK + romaji bilingual Nyaa title'
  )
  assert.equal(
    releaseMatchesTargetTitles('[shincaps] Honoo no Toukyuujo Dodge Danko - 03 (ANIPLUS 1920x1080 H264 AAC).ts', titles),
    true,
    'full file name'
  )
})

ok('foldParticles wo→o', () => {
  assert.equal(foldParticles('Meikyuu wo Samayou'), 'meikyuu o samayou')
})

ok('foldAlnum strips punctuation', () => {
  assert.equal(foldAlnum('a~b'), foldAlnum('a"b"'))
})

ok('rejects CJK as searchable', () => {
  assert.equal(isLatinSearchable('乙女怪獣キャラメリゼ'), false)
  assert.equal(isLatinSearchable('Otome Kaijuu Caramelise'), true)
})

ok('production OR query includes title phrase and episode tokens', () => {
  const qs = buildSearchQueries(
    tgt({
      nextEpisode: 4,
      seasonHint: 1,
      titles: ['Yani Neko'],
      searchQueries: ['yani neko'],
      preferredGroup: undefined
    }),
    settings(),
    { maxQueries: 5 }
  )
  assert.equal(qs[0].wave, 'or')
  assert.equal(qs[0].role, 'or_episode')
  // Titles are phrases so short tokens cannot prefix-match unrelated shows.
  assert.ok(/"yani neko"/i.test(qs[0].q), String(qs.map((q) => q.q)))
  assert.deepEqual(orQueryEpisodeTokens(qs[0].q), ['04', 'S01E04'])
})

ok('title-decimal shows: OR covers english + romaji stems', () => {
  const qs = buildSearchQueries(
    tgt({
      nextEpisode: 2,
      seasonHint: 1,
      titles: ['2.5 Dimensional Seduction', 'nigoriri', '2.5 Jigen no Ririsa'],
      searchQueries: ['2.5 dimensional seduction', 'nigoriri', '2.5 jigen no ririsa'],
      preferredGroup: undefined
    }),
    settings(),
    { maxQueries: 13 }
  )
  const blob = qs.map((q) => q.q).join(' || ')
  assert.ok(/dimensional seduction/i.test(blob), blob)
  assert.ok(/jigen no ririsa/i.test(blob), blob)
  // OR must not be nick-only
  assert.ok(!/^\(nigoriri\)/i.test(qs[0].q), blob)
})

ok('explicit episode markers ignore title version numbers', () => {
  assert.deepEqual(
    explicitEpisodeFromTitle('NieR Automata Ver1.1a - S01E24 (BD Remux).mkv'),
    { season: 1, episode: 24 }
  )
  assert.deepEqual(
    explicitEpisodeFromTitle('[GLORY] NieR Automata Ver1.1a - 13 [1080p].mkv'),
    { episode: 13 }
  )
  assert.equal(isReleaseExtraTitle('CM - 01.mkv'), true)
  assert.equal(isReleaseExtraTitle('Series - 01.mkv'), false)
})

ok('explicit episode markers accept Death Note-style 01xNN', () => {
  assert.deepEqual(
    explicitEpisodeFromTitle('Death Note - 01x12 - Love.mkv'),
    { season: 1, episode: 12 }
  )
  assert.deepEqual(explicitEpisodesFromTitle('Death Note - 01x12 - Love.mkv'), [12])
  assert.deepEqual(
    wantedEpisodeFileIndexes([
      'Death Note - 01x01 - Rebirth.mkv',
      'Death Note - 01x12 - Love.mkv',
      'Death Note - 01x37 - New World.mkv'
    ], [12]),
    [1]
  )
  // Codecs must not look like season×episode.
  assert.equal(explicitEpisodeFromTitle('Show.x264.mkv'), null)
  assert.equal(explicitEpisodeFromTitle('Show H.264.mkv'), null)
})

ok('ani.zip mapped cour episode is a search and acceptance alternative', () => {
  const mappings = { episodes: { 1: { episodeNumber: 13, absoluteEpisodeNumber: 43 } } }
  assert.equal(mappedEpisodeFromMappings(mappings, 1), 13)
  assert.deepEqual(
    allowedSearchEpisodes({ nextEpisode: 1, mappedEpisode: 13, absoluteEpisode: 43 }),
    [1, 13, 43]
  )
})

function cheapLeadIsNick (qs) {
  const lead = qs.find((q) => q.wave === 'cheap') || qs[0]
  return lead && /^nigoriri(\s|$)/i.test(lead.q)
}

/** Match legacy dashed-stem expects against baseline OR queries. */
/** Episode tokens of a production OR query — the trailing `(01|S02E01)` group. */
function orQueryEpisodeTokens (q) {
  const hit = String(q || '').match(/\)\s+\(([^()]*)\)\s*$/)
  return hit ? hit[1].split('|').map((t) => t.trim()).filter(Boolean) : []
}

/**
 * A live spec set covers a target when one query carries the expected title phrase
 * and an episode token for the expected episode, in either naming style.
 * @param {RegExp} stem
 * @param {Array<{ q: string }>} qs
 * @param {number} [episode]
 */
function liveOrCovers (stem, qs, episode) {
  const pad = String(episode).padStart(2, '0')
  return qs.some((spec) => {
    if (!stem.test(spec.q)) return false
    if (!episode) return true
    return orQueryEpisodeTokens(spec.q).some(
      (t) => t === pad || new RegExp(`^S\\d+E${pad}$`, 'i').test(t)
    )
  })
}

ok('compound romaji wins over syllable-spaced x-jat (Kijin Gentoushou)', () => {
  const media = {
    title: { romaji: 'Kijin Gentoushou', english: 'Sword of the Demon Hunter' },
    synonyms: []
  }
  const mappingTitles = titlesFromAniMappings({
    titles: { 'x-jat': 'Kijin Gentou Shou', en: 'Sword of the Demon Hunter' }
  })
  const { searchPriority } = collectTitleSources(media, {}, { mappingTitles })
  assert.ok(
    searchPriority.some((t) => /gentoushou/i.test(t) && !/gentou\s+shou/i.test(t)),
    String(searchPriority)
  )
  const { searchQueries } = expandTitleVariants(searchPriority, {
    seasonHint: 1,
    forSearch: searchPriority
  })
  assert.ok(searchQueries.some((q) => q === 'kijin gentoushou'), String(searchQueries))
  assert.ok(!searchQueries.includes('kijin gentou shou'), String(searchQueries))
  const qs = buildSearchQueries(
    tgt({
      nextEpisode: 2,
      seasonHint: 1,
      titles: searchPriority,
      searchQueries,
      preferredGroup: undefined
    }),
    settings(),
    { maxQueries: 4 }
  )
  assert.ok(qs.some((q) => /kijin gentoushou/i.test(q.q)), String(qs.map((q) => q.q)))
})

ok('a truncated mapping stem cannot evict the romaji it came from', () => {
  // ani-mappings ships "hatenkou" for Hatenkou Yuugi. That stem used to read as the
  // "compact franchise alt" and drop both AL titles from the match set, so every row
  // the search returned came back no_match.
  const media = {
    title: {
      romaji: 'Hatenkou Yuugi',
      english: 'Hatenkou Yugi',
      userPreferred: 'Hatenkou Yuugi'
    },
    synonyms: ['Hatenko Yugi', 'Dazzle']
  }
  const { searchPriority, matchTitles } = collectTitleSources(media, {}, {
    mappingTitles: ['Hatenkou Yugi', 'hatenkou']
  })
  const { titles } = expandTitleVariants(matchTitles, { forSearch: searchPriority, seasonHint: 1 })
  assert.equal(releaseMatchesTargetTitles('Hatenkou Yuugi', titles, { seasonHint: 1 }), true)
  assert.equal(releaseMatchesTargetTitles('Hatenkou Yugi', titles, { seasonHint: 1 }), true)
})

ok('locale glosses of an ultra-short brand are still dropped', () => {
  // The rule this guard narrows: a German gloss must not survive next to bare "K".
  const media = {
    title: { romaji: 'K', english: 'K', userPreferred: 'K' },
    synonyms: ['K Project', 'K eine weitere Geschichte']
  }
  const { matchTitles } = collectTitleSources(media)
  assert.ok(!matchTitles.includes('K eine weitere Geschichte'), String(matchTitles))
  assert.ok(matchTitles.includes('K Project'), String(matchTitles))
})

ok('Nyaa Carameliser spelling matches AL Caramelise', () => {
  const media = {
    title: {
      romaji: 'Otome Kaijuu Caramelise',
      english: 'Kaiju Girl Caramelise',
      userPreferred: 'Otome Kaijuu Caramelise'
    },
    synonyms: []
  }
  const { searchPriority, matchTitles } = collectTitleSources(media)
  const { titles } = expandTitleVariants(matchTitles, { forSearch: searchPriority })
  assert.equal(releaseMatchesTargetTitles('Otome Kaijuu Carameliser', titles), true)
  assert.equal(releaseMatchesTargetTitles('KAIJU GIRL CARAMELISE', titles), true)
  assert.ok(buildSearchQueries(
    tgt({ nextEpisode: 3, titles, searchQueries: [], preferredGroup: undefined }),
    settings()
  ).some((q) => /caramelise/i.test(q.q) && /\b3\b|03/.test(q.q)))
})

ok('never searches native — romaji then english', () => {
  const media = {
    title: {
      userPreferred: '乙女怪獣キャラメリゼ',
      romaji: 'Otome Kaijuu Caramelise',
      english: 'Caramelize - My Otome Kaiju',
      native: '乙女怪獣キャラメリゼ'
    },
    synonyms: ['乙女怪獣キャラメリゼ', 'Otome Kaiju Caramelise']
  }
  const { searchPriority, matchTitles } = collectTitleSources(media)
  assert.equal(searchPriority[0], 'Otome Kaijuu Caramelise')
  assert.ok(searchPriority.includes('Caramelize - My Otome Kaiju'))
  assert.ok(!searchPriority.some((t) => /[\u3040-\u9fff]/.test(t)))
  assert.ok(!matchTitles.some((t) => /[\u3040-\u9fff]/.test(t)))

  const { searchQueries } = expandTitleVariants(matchTitles, { forSearch: searchPriority })
  assert.ok(searchQueries.length >= 1)
  assert.ok(searchQueries.every((q) => !/[\u3040-\u9fff]/.test(q)))
  assert.ok(searchQueries[0].includes('otome') || searchQueries[0].includes('caramelise'))
})

ok('overrides beat romaji for search', () => {
  const media = { title: { romaji: 'Long Official Romaji Title Here', english: 'English Title Here' } }
  const { searchPriority } = collectTitleSources(media, { titleOverrides: ['Custom Nyaa Stem'] })
  assert.equal(searchPriority[0], 'Custom Nyaa Stem')
})

ok('ani.zip mapping titles beat long AL romaji for search', () => {
  const media = {
    title: {
      romaji: 'Gaikotsu Kishi-sama, Tadaima Isekai e Odekakechuu II',
      english: 'Skeleton Knight in Another World Season 2'
    }
  }
  const mappingTitles = titlesFromAniMappings({
    titles: {
      'x-jat': 'Gaikotsu Kishi-sama II',
      en: 'Skeleton Knight in Another World II',
      ja: '骸骨騎士様'
    }
  })
  assert.ok(mappingTitles[0].includes('Gaikotsu Kishi-sama'))
  const { searchPriority } = collectTitleSources(media, {}, { mappingTitles })
  assert.equal(searchPriority[0], 'Gaikotsu Kishi-sama II')
})

ok('stripSeasonWords understands Roman season markers', () => {
  const { body, season } = stripSeasonWords('Gaikotsu Kishi-sama II')
  assert.equal(season, 2)
  assert.equal(body, 'Gaikotsu Kishi-sama')
})

ok('seasonal and absolute episode share one Nyaa query', () => {
  const target = tgt({
    nextEpisode: 2,
    absoluteEpisode: 14,
    seasonHint: 2,
    titles: ['Gaikotsu Kishi-sama'],
    searchQueries: ['gaikotsu kishi sama S2']
  })
  assert.equal(preferredSearchEpisode(target), 2)
  const qs = buildSearchQueries(target, settings(), { maxQueries: 13 })
  const blob = qs.map((q) => q.q).join(' || ')
  assert.ok(/gaikotsu\s+kishi\s+sama\s+S2/i.test(blob), blob)
  const episodeSpec = qs.find((q) => q.role === 'or_episode')
  assert.ok(episodeSpec, String(qs.map((q) => q.role)))
  // Both numberings ride the same request instead of costing an escalate each.
  assert.deepEqual(orQueryEpisodeTokens(episodeSpec.q), ['02', 'S02E02', '14', 'S02E14'])
})

ok('season > 1 searchQueries are season-tagged only', () => {
  const media = {
    title: {
      romaji: 'Gaikotsu Kishi-sama, Tadaima Isekai e Odekakechuu II',
      english: 'Skeleton Knight in Another World Season 2'
    }
  }
  const mappingTitles = titlesFromAniMappings({
    titles: {
      'x-jat': 'Gaikotsu Kishi-sama II',
      en: 'Skeleton Knight in Another World II'
    }
  })
  const { searchPriority, matchTitles } = collectTitleSources(media, {}, { mappingTitles })
  const { searchQueries } = expandTitleVariants(matchTitles, {
    forSearch: searchPriority,
    seasonHint: 2
  })
  assert.ok(searchQueries.length >= 2 && searchQueries.length <= 8, String(searchQueries))
  assert.ok(
    searchQueries.every((q) =>
      /\bs2\b/i.test(q) || /\bii\b/i.test(q) || /\b2nd\s+season\b/i.test(q) || /\bseason\s+2\b/i.test(q)
    ),
    String(searchQueries)
  )
  assert.ok(searchQueries.some((q) => /gaikotsu kishi sama s2/i.test(q) || /2nd\s+season/i.test(q)))
  assert.ok(
    searchQueries.some((q) => /gaikotsu kishi sama ii/i.test(q) || /2nd\s+season/i.test(q) || /season\s+2/i.test(q)),
    'Roman II or ordinal season for Erai-style titles'
  )
  assert.ok(!searchQueries.some((q) => /tadaima/i.test(q)), 'drop long supersets of shorter stems')
})

ok('live queries include Roman season form for season > 1', () => {
  const target = tgt({
    nextEpisode: 3,
    seasonHint: 2,
    titles: ['Gaikotsu Kishi-sama'],
    searchQueries: ['gaikotsu kishi sama S2', 'gaikotsu kishi sama II']
  })
  const qs = buildSearchQueries(target, settings(), { maxQueries: 13 })
  const blob = qs.map((q) => q.q).join(' || ')
  assert.ok(liveOrCovers(/S2/i, qs, 3), blob)
  assert.ok(/\bII\b/i.test(blob), blob)
})

ok('colon subtitle without leading space yields short Nyaa stem', () => {
  const stems = titleStems('Rakudai Kenja no Gakuin Musou: Nidome no Tensei, S-Rank Cheat Majutsushi Boukenroku')
  assert.ok(stems.some((s) => s === 'Rakudai Kenja no Gakuin Musou'), String(stems))
  const { searchQueries } = expandTitleVariants([
    'Rakudai Kenja no Gakuin Musou: Nidome no Tensei, S-Rank Cheat Majutsushi Boukenroku'
  ])
  assert.ok(searchQueries.some((q) => q === 'rakudai kenja no gakuin musou'), String(searchQueries))
  assert.equal(searchQueries[0], 'rakudai kenja no gakuin musou')
  assert.ok(!searchQueries.some((q) => /s.?rank|cheat|boukenroku/i.test(q)), 'drop long subtitle supersets')
})

ok('distinctive tail Dodge Danko preferred for Nyaa', () => {
  const tails = distinctiveTitleTails('Honoo no Toukyuujo Dodge Danko')
  assert.ok(tails.some((t) => /dodge danko/i.test(t)), String(tails))
  const { searchQueries } = expandTitleVariants(['Honoo no Toukyuujo Dodge Danko'])
  assert.ok(searchQueries[0]?.includes('dodge') && searchQueries[0]?.includes('danko'), String(searchQueries))
})

ok('100-nin no Kanojo extracted from long AL romaji', () => {
  const tails = distinctiveTitleTails(
    'Kimi no Koto ga Dai Dai Dai Dai Daisuki na 100-nin no Kanojo'
  )
  assert.ok(tails.some((t) => /100-nin no kanojo/i.test(t)), String(tails))
  const { searchQueries } = expandTitleVariants(
    ['Kimi no Koto ga Dai Dai Dai Dai Daisuki na 100-nin no Kanojo'],
    { seasonHint: 3 }
  )
  assert.ok(
    searchQueries.some((q) =>
      /100.?nin.?no.?kanojo/i.test(q) &&
      (/s3/i.test(q) || /\biii\b/i.test(q) || /3rd\s+season/i.test(q) || /season\s+3/i.test(q))
    ),
    String(searchQueries)
  )
})

ok('Caramelise search also emits Carameliser spelling', () => {
  const variants = searchSpellingVariants('otome kaijuu caramelise')
  assert.ok(variants.some((v) => /carameliser/i.test(v)), String(variants))
  const { searchQueries } = expandTitleVariants(['Otome Kaijuu Caramelise'])
  assert.ok(searchQueries.some((q) => /carameliser/i.test(q)), String(searchQueries))
})
ok('known Transformers alias is retained without general plural invention', () => {
  const variants = searchSpellingVariants('transformers legend of micron')
  assert.ok(
    variants.some((v) => /legends/i.test(v) && /microns/i.test(v)),
    JSON.stringify(variants)
  )
  assert.ok(
    variants.some((v) => /of the microns/i.test(v)),
    'inserts of-the for scene English'
  )
  // Single-noun flips stay out (Panzer→Panzers would pollute Girls und Panzer).
  assert.ok(!searchSpellingVariants('Girls und Panzer').some((v) => /Panzers/i.test(v)))
  // of/the-less compounds must not invent Mazingers/Mazinkaizers search forms.
  assert.ok(!searchSpellingVariants('Mazinger Mazinkaizer SKL').some((v) => /Mazingers/i.test(v)))
  assert.ok(!searchSpellingVariants('Classroom of the Elite Season').some(v => /classrooms|seasons/i.test(v)))
  assert.ok(!searchSpellingVariants('Code Realize Guardian of Rebirth Set a thief to catch a thief').some(v => /thiefs|guardians/i.test(v)))
})

ok('literal titles survive the query pipeline without ordinal corruption', () => {
  for (const title of ['5 Centimeters per Second', 'Full Metal Panic! The Second Raid', 'Kaiko sareta Ankoku Heishi no Slow na Second Life']) {
    const expanded = expandTitleVariants([title])
    assert.ok(!expanded.searchQueries.some(q => /\bII\b/.test(q)), JSON.stringify(expanded))
    assert.ok(expanded.searchQueries.some(q => /second/i.test(q)))
    const queries = literalTitleQueries({ title, ...expanded, searchQueries: ['corrupted II name', ...expanded.searchQueries] })
    assert.equal(queries[0], title)
    const specs = buildBaselineOrSearchSpecs({ title, displayTitle: title, ...expanded, nextEpisode: 1 })
    assert.ok(specs.some(spec => /second/i.test(spec.q)), JSON.stringify(specs))
    assert.ok(!specs.some(spec => /\bII\b/.test(spec.q)), JSON.stringify(specs))
  }
  const shana = expandTitleVariants(['Shakugan no Shana II (Second)'])
  assert.ok(shana.searchQueries.length > 0)
  assert.ok(!shana.searchQueries.some(q => /II\s+(?:II|S2|2nd)/i.test(q)))
  assert.ok(searchSpellingVariants('Beast Wars Second Chou Seimeitai Transformers').includes('Beast Wars II Chou Seimeitai Transformers'))
})

ok('modal OR includes season-tagged stem and bare titles', () => {
  const qs = buildSearchQueries(
    tgt({
      nextEpisode: 3,
      seasonHint: 2,
      searchQueries: ['gaikotsu kishi sama S2', 'gaikotsu kishi sama II']
    }),
    settings(),
    { maxQueries: 8, bareStem: true }
  )
  const blob = qs.map((q) => q.q).join(' || ')
  assert.ok(qs.some((q) => q.role === 'or_bare' && /S2\b/i.test(q.q) && !orQueryEpisodeTokens(q.q).length))
  assert.ok(/\bII\b/i.test(blob), blob)
  assert.ok(qs.some((q) => q.role === 'or_episode'))
})

ok('S2 / Nth Season / parenthetical aliases match systematically', () => {
  for (const row of SEASON_SYNONYM_CASES) {
    const { titles } = expandTitleVariants(row.alTitles, {
      forSearch: row.alTitles,
      seasonHint: row.seasonHint
    })
    for (const release of row.mustMatch) {
      assert.equal(
        releaseMatchesTargetTitles(release, titles, { seasonHint: row.seasonHint }),
        true,
        `${row.id}: should match ${release}`
      )
    }
    for (const release of row.mustNotMatch) {
      assert.equal(
        releaseMatchesTargetTitles(release, titles, { seasonHint: row.seasonHint }),
        false,
        `${row.id}: must not match ${release}`
      )
    }
  }
  assert.equal(titlesLooselyMatch('Horizon Show S2', 'Horizon Show 2nd Season'), true)
  assert.equal(titlesLooselyMatch('Horizon Show S1', 'Horizon Show 2nd Season'), false)
  assert.equal(titlesLooselyMatch('Horizon Show II', 'Horizon Show Season 2'), true)
})

ok('& and and fold', () => {
  assert.equal(titlesLooselyMatch('Spy x Family', 'Spy x Family'), true)
  assert.equal(foldAlnum('Foo & Bar'), foldAlnum('Foo and Bar'))
})

ok('diacritics fold', () => {
  assert.equal(foldDiacritics('Café'), 'Cafe')
  assert.equal(foldAlnum('Café Latte Show'), foldAlnum('Cafe Latte Show'))
})

ok('strip (TV) marker', () => {
  assert.equal(stripTvMarker('Some Show (TV)'), 'Some Show')
})

ok('no false positive short substring', () => {
  assert.equal(titlesLooselyMatch('One', 'One Piece'), false)
  assert.equal(titlesLooselyMatch('Kai', 'Kaijuu No. 8'), false)
  // Franchise crumb must not accept sibling *monogatari titles
  assert.equal(titlesLooselyMatch('Monogatari', 'Ore Monogatari!!'), false)
  assert.equal(titlesLooselyMatch('Monogatari', 'Monogatari Series - Off and Monster Season'), false)
  assert.equal(titlesLooselyMatch('Bakemonogatari', 'Ore Monogatari!!'), false)
  assert.equal(titlesLooselyMatch('Bakemonogatari', 'Bakemonogatari'), true)
  // 2003 FMA must not match Brotherhood remake
  assert.equal(titlesLooselyMatch('Fullmetal Alchemist', 'Fullmetal Alchemist Brotherhood'), false)
  assert.equal(titlesLooselyMatch('Fullmetal Alchemist Brotherhood', 'Fullmetal Alchemist Brotherhood'), true)
})

ok('Eureka Seven AO Final matches Final Episode subtitle releases', () => {
  const release = "[Bereke Scrubs] Eureka Seven AO - Final Episode - Lord Don't Slow Me Down [720p]"
  assert.equal(
    releaseMatchesTargetTitles(release, ['Eureka Seven AO Final']),
    true
  )
  // Parent series without Final must still reject the Final Episode release.
  assert.equal(
    releaseMatchesTargetTitles(release, ['Eureka Seven AO']),
    false
  )
  assert.equal(
    titlesLooselyMatch('Eureka Seven AO Final', release),
    true
  )
})

ok('Dr. STONE Special Episode RYUSUI exposes extras parent for Nyaa search', () => {
  const titles = ['Dr. STONE Special Episode – RYUSUI', 'Dr. Stone: Ryuusui']
  assert.equal(extrasKindFromTitles(titles), 'special')
  assert.deepEqual(extrasParentTitles(titles), ['Dr. STONE'])
})

ok('ani.zip skips Baltic locale translations', () => {
  const titles = titlesFromAniMappings({
    titles: {
      'x-jat': 'Bakemonogatari',
      en: 'Bakemonogatari',
      lt: 'Monstrų Istorijos',
      lv: 'Monstru Stasti'
    }
  })
  assert.ok(titles.some((t) => /bakemonogatari/i.test(t)), String(titles))
  assert.ok(!titles.some((t) => /monstr/i.test(t)), String(titles))
})

ok('hyphenated brand preferred over glued ani.zip', () => {
  const mappingTitles = titlesFromAniMappings({
    titles: { 'x-jat': 'exarm', en: 'EX-ARM' }
  })
  assert.ok(mappingTitles.some((t) => /-/i.test(t)), String(mappingTitles))
  const media = { title: { romaji: 'EX-ARM', english: 'EX-ARM' }, synonyms: [] }
  const { searchPriority } = collectTitleSources(media, {}, { mappingTitles: ['exarm'] })
  assert.ok(/-/i.test(searchPriority[0] || ''), String(searchPriority))
  const { searchQueries } = expandTitleVariants(searchPriority, { forSearch: searchPriority })
  assert.ok(searchQueries.some((q) => /ex\s+arm/i.test(q)), String(searchQueries))
  assert.ok(!searchQueries.some((q) => /^exarm$/i.test(q)), String(searchQueries))
})

ok('Re:Zero style colon kept as searchable', () => {
  assert.equal(isLatinSearchable('Re:Zero kara Hajimeru Isekai Seikatsu'), true)
  const { searchQueries } = expandTitleVariants(['Re:Zero kara Hajimeru Isekai Seikatsu'])
  assert.ok(searchQueries.some((q) => q.includes('re') && q.includes('zero')), String(searchQueries))
  assert.ok(!searchQueries.some((q) => q === 'isekai seikatsu'), 'must not prefer weak Isekai Seikatsu tail')
  assert.ok(searchQueries[0]?.includes('re') && searchQueries[0]?.includes('zero'), String(searchQueries))
})

ok('Grow Up Show keeps Himawari in primary stem', () => {
  const { searchQueries } = expandTitleVariants(['Grow Up Show: Himawari no Circus-dan'])
  assert.ok(searchQueries.some((q) => /himawari/i.test(q)), String(searchQueries))
  assert.ok(searchQueries[0]?.includes('himawari') || searchQueries[0]?.includes('grow'), String(searchQueries))
  // Must not be only the generic head
  assert.notEqual(searchQueries[0], 'grow up show')
})

ok('Yumemita extracts short distinctive last token', () => {
  const tails = distinctiveTitleTails('BanG Dream! Yumemita')
  assert.ok(tails.some((t) => /yumemita/i.test(t)), String(tails))
  const { searchQueries } = expandTitleVariants(['BanG Dream! Yumemita'])
  assert.ok(searchQueries[0] === 'yumemita' || searchQueries.some((q) => q === 'yumemita'), String(searchQueries))
})

ok('modal queries include Carameliser spelling alt', () => {
  const { searchQueries } = expandTitleVariants(['Otome Kaijuu Caramelise'])
  const qs = buildSearchQueries(
    tgt({ nextEpisode: 3, seasonHint: 1, searchQueries }),
    settings(),
    { maxQueries: 5, bareStem: true }
  )
  assert.ok(qs.some((q) => /carameliser/i.test(q.q)), String(qs.map((q) => q.q)))
})

console.log('localDisk')
ok('countOnDiskEpisodes counts any mapped eps for media', () => {
  const map = {
    [localDiskKey(10, 1)]: true,
    [localDiskKey(10, 3)]: true,
    [localDiskKey(11, 1)]: true
  }
  assert.equal(countOnDiskEpisodes(10, map), 2)
  assert.equal(countOnDiskEpisodes(11, map), 1)
  assert.equal(countOnDiskEpisodes(99, map), 0)
})
ok('countBehindDisk stays ready-only when caught up', () => {
  const map = { [localDiskKey(10, 3)]: true }
  const r = countBehindDisk({ media: { id: 10 }, progress: 3, latestAired: 3, behind: 0 }, map)
  assert.equal(r.ready, 0)
  assert.equal(r.missing, 0)
  assert.equal(countOnDiskEpisodes(10, map), 1)
})

console.log('releaseQuality')
ok('HEVC scores above AVC', () => {
  const hevc = scoreReleaseQuality('Show 01 1080p WEB-DL HEVC AAC')
  const avc = scoreReleaseQuality('Show 01 1080p WEB-DL AVC AAC')
  assert.ok(hevc > avc, `expected HEVC ${hevc} > AVC ${avc}`)
})

ok('AV1 scores above HEVC', () => {
  const av1 = scoreReleaseQuality('Show 01 1080p WEB-DL AV1')
  const hevc = scoreReleaseQuality('Show 01 1080p WEB-DL HEVC')
  assert.ok(av1 > hevc)
})

ok('10-bit and BluRay beat plain WEB AVC', () => {
  const good = scoreReleaseQuality('Show 01 1080p BluRay 10-bit HEVC FLAC')
  const plain = scoreReleaseQuality('Show 01 1080p WEB-DL AVC AAC')
  assert.ok(good > plain)
})

ok('exact preferred resolution beats lower', () => {
  const match = scoreReleaseQuality('Show 01 1080p WEB-DL HEVC', { videoResolution: '1080' }, { preferredResolution: '1080' })
  const low = scoreReleaseQuality('Show 01 720p WEB-DL HEVC', { videoResolution: '720' }, { preferredResolution: '1080' })
  assert.ok(match > low)
})

ok('matchesPreferredResolution exact gate', () => {
  assert.equal(matchesPreferredResolution('Show - 01 [1080p]', null, '1080'), true)
  assert.equal(matchesPreferredResolution('Show - 01 [720p]', null, '1080'), false)
  assert.equal(matchesPreferredResolution('Show - 01 [720p]', { video_resolution: '720' }, '720'), true)
  assert.equal(matchesPreferredResolution('Show - 01', null, '1080'), false)
  assert.equal(matchesPreferredResolution('Show - 01 [720p]', null, ''), true)
})

ok('trusted/remake flags do not change score', () => {
  const base = scoreReleaseQuality('Show 01 1080p WEB-DL HEVC')
  const withFlags = scoreReleaseQuality('Show 01 1080p WEB-DL HEVC Dual Audio', null, { remake: true, trusted: true })
  assert.equal(base, withFlags)
})

ok('low seeders heavily penalize total score', () => {
  const healthy = totalReleaseScore('Show 01 1080p WEB-DL AVC', null, { seeders: 80 })
  const sparse = totalReleaseScore('Show 01 1080p WEB-DL HEVC', null, { seeders: 2 })
  assert.ok(healthy > sparse, `expected healthy AVC ${healthy} > sparse HEVC ${sparse}`)
  assert.ok(scoreSeedHealth(2) < scoreSeedHealth(50))
  assert.equal(seederTier(0).tier, 'dead')
  assert.equal(seederTier(3).tier, 'low')
  assert.equal(seederTier(3).warn, true)
  assert.equal(seederTier(4).tier, 'ok')
  assert.equal(seederTier(4).warn, false)
})

ok('a release naming the wrong season loses to one that does not, whatever the swarm says', () => {
  // Defence in depth behind the resolver. Every row here has already passed
  // `resolveReleaseToTarget`, and nothing downstream could tell a sibling season apart —
  // this comparator ranks on seed health, encode quality and group affinity, none of which
  // correlate with naming the right season. Measured on the mal-top corpus, the depth of the
  // first wrong-season row in an entry's ranked head was flat across positions 0–7: a bad
  // row was as likely to lead as to trail, because nothing sorted on it. An airing S3
  // out-seeds an old S1 as a matter of routine, which is exactly this shape.
  const cand = (title, season, seeders) => ({
    preferenceRank: 0,
    qualityScore: scoreReleaseQuality(title),
    totalScore: totalReleaseScore(title, null, { seeders }),
    seeders,
    trusted: false,
    title,
    parseObject: { videoResolution: '1080', anime_season: season },
    _codec: 'avc',
    _breakdown: null,
    _axis: { resolution: 15, disc: 0, web: 12, source: 12, audio: 5, codec: 20 }
  })
  const target = { seasonHint: 1 }
  const wrongSeasonHealthy = cand('[G] Show S03E01 1080p', '03', 900)
  const rightSeasonQuiet = cand('[G] Show S01E01 1080p', '01', 4)
  assert.ok(
    compareReleaseCandidates(rightSeasonQuiet, wrongSeasonHealthy, { target }) < 0,
    'a 4-seeder naming the wanted season must beat a 900-seeder naming another'
  )
  // Without a target the gate is inert, so every existing ordering is untouched.
  assert.ok(compareReleaseCandidates(wrongSeasonHealthy, rightSeasonQuiet) < 0)
  // A pack spanning the wanted season is not a contradiction — it contains it.
  const span = cand('[G] Show S01-S03 Complete 1080p', '03', 4)
  assert.ok(compareReleaseCandidates(span, wrongSeasonHealthy, { target }) < 0)
})
ok('an exact extras release outranks a broad parent bundle', () => {
  // The parent bundle can contain several S00 / OVA siblings. It remains an available
  // fallback, but must not beat the direct entry release purely by codec or seed score.
  const target = {
    format: 'OVA',
    titles: ['One Punch Man OVA'],
    rawSearchTitles: ['One Punch Man OVA']
  }
  const candidate = (title, seeders, qualityScore) => ({
    title,
    seeders,
    kind: 'torrent',
    trusted: false,
    seadex: false,
    preferenceRank: 10,
    qualityScore,
    totalScore: qualityScore,
    parseObject: { videoResolution: '1080' },
    _codec: 'avc',
    _breakdown: null,
    _axis: { resolution: 15, disc: 0, web: 12, source: 12, audio: 5, codec: 20 }
  })
  const direct = candidate('[sam] One Punch Man OVA (BD 1080p HEVC x265)', 21, 90)
  const bundle = candidate('[Breeze] One Punch Man S01+S02+OVA [1080p BD AV1]', 33, 106)
  assert.ok(compareReleaseCandidates(direct, bundle, { target }) < 0)
  // The rank only applies to an extras target; ordinary ranking remains quality-led.
  assert.ok(compareReleaseCandidates(bundle, direct) < 0)
})
ok('compareReleaseCandidates prefers the better encode until the swarm is too small to use', () => {
  const hevcLow = {
    preferenceRank: 0,
    qualityScore: scoreReleaseQuality('Show 01 1080p WEB-DL HEVC'),
    totalScore: totalReleaseScore('Show 01 1080p WEB-DL HEVC', null, { seeders: 2 }),
    seeders: 2,
    trusted: true,
    title: 'Show 01 1080p WEB-DL HEVC',
    parseObject: { videoResolution: '1080', release_group: 'Erai-raws' },
    _codec: 'hevc',
    _breakdown: null,
    _axis: { resolution: 15, disc: 0, web: 12, source: 12, audio: 5, codec: 30 }
  }
  const avcHigh = {
    preferenceRank: 0,
    qualityScore: scoreReleaseQuality('Show 01 1080p WEB-DL AVC'),
    totalScore: totalReleaseScore('Show 01 1080p WEB-DL AVC', null, { seeders: 120 }),
    seeders: 120,
    trusted: true,
    title: 'Show 01 1080p WEB-DL AVC',
    parseObject: { videoResolution: '1080', release_group: 'Erai-raws' },
    _codec: 'avc',
    _breakdown: null,
    _axis: { resolution: 15, disc: 0, web: 12, source: 12, audio: 5, codec: 12 }
  }
  // A 2-seeder torrent loses to a healthy one even with the better codec. This assertion
  // used to demand the opposite, and that is what put 1–2 seed encodes at the top of the
  // list in production (sLaX 1 seed over MegaMTBB 98). `scoreSeedHealth` has always said
  // so in its own doc comment — the score simply never applied it.
  assert.ok(compareReleaseCandidates(avcHigh, hevcLow) < 0, 'a 2-seeder must lose to a well-seeded alternative')

  // …but only in that band. Across swarms that can all actually be downloaded from, the
  // encode decides — seeders must not become the de-facto sort key.
  const hevcOk = { ...hevcLow, seeders: 8 }
  const avcMore = { ...avcHigh, seeders: 120 }
  assert.ok(compareReleaseCandidates(hevcOk, avcMore) < 0, 'HEVC at 8 seeders still beats AVC at 120')

  const a = { ...hevcLow, seeders: 10 }
  const b = { ...hevcLow, seeders: 80, title: 'Show 01 1080p WEB-DL HEVC b' }
  assert.ok(compareReleaseCandidates(b, a) < 0, 'equal quality → more seeders wins')
})

ok('detectReleaseVersion reads 01v2 / release_version', () => {
  assert.equal(detectReleaseVersion('[Erai-raws] Ishura 2nd Season - 01v2 [1080p][HEVC]'), 2)
  assert.equal(detectReleaseVersion('[Erai-raws] Ishura 2nd Season - 01v3 [1080p]'), 3)
  assert.equal(detectReleaseVersion('[Erai-raws] Ishura 2nd Season - 01 [1080p]'), 1)
  assert.equal(detectReleaseVersion('Show', { release_version: '2' }), 2)
  assert.equal(detectReleaseVersion('Show AV1 1080p'), 1)
})

ok('same group always ranks higher revision first', () => {
  const v1 = {
    seeders: 50,
    trusted: true,
    title: '[Erai-raws] Show - 01 [1080p][HEVC][AAC]',
    parseObject: { release_group: 'Erai-raws', video_resolution: '1080' },
    preferenceRank: 0,
    date: new Date(Date.now() - 2 * 86_400_000)
  }
  const v2 = {
    seeders: 8,
    trusted: true,
    title: '[Erai-raws] Show - 01v2 [1080p][AVC][AAC]',
    parseObject: { release_group: 'Erai-raws', video_resolution: '1080' },
    preferenceRank: 0,
    date: new Date(Date.now() - 30 * 86_400_000)
  }
  // The rule moved out of the comparator into a pool-level pass: it is a fact about the
  // *set* ("this group already replaced that release"), not about the pair. As a pairwise
  // gate it made the comparator non-transitive, so `Array.sort` gave different answers for
  // the same rows in a different order — AutoGrab and the modal picked different MTBB
  // releases from an identical pool because of it.
  markSupersededVersions([v1, v2])
  assert.equal(v1.superseded, true, 'the older revision must be marked superseded')
  assert.equal(v2.superseded, false)
  assert.ok(compareReleaseCandidates(v2, v1) < 0, 'same group: v2 before v1 even if encode/date weaker')
})

ok('the comparator is a total order', () => {
  // The cycle this replaced: v2 beat v1 by version, v1 beat another group by score, and
  // that group beat the v2. Every permutation must now sort identically.
  const mk = (title, seeders, trusted) => {
    const r = { title, parseObject: { release_group: title.slice(1, title.indexOf(']')) }, seeders, trusted, preferenceRank: 50, size: 5e9 }
    enrichResultScores(r, { preferredResolution: '', preferredCodecs: defaultSortEngine().preferredCodecs })
    return r
  }
  const rows = [
    mk('[MTBB] Show - Volume 1 (v2) (BD 1080p)', 3, false),
    mk('[MTBB] Show S1 (BD 1080p)', 102, true),
    mk('[Sokudo] Show S1 [1080p BD][AV1]', 51, false)
  ]
  markSupersededVersions(rows)
  const cmp = (a, b) => compareReleaseCandidates(a, b, { sortEngine: defaultSortEngine() })
  const orders = new Set()
  for (const p of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
    orders.add(p.map((i) => rows[i]).sort(cmp).map((r) => r.title).join(' | '))
  }
  assert.equal(orders.size, 1, `sort depends on input order: ${[...orders].join('  ///  ')}`)
})

ok('a revision only supersedes the same group and the same episode', () => {
  // A group's v2 of episode 5 says nothing about its episode 6, or about another group.
  const mk = (title, ep, group) => ({ title, parseObject: { release_group: group }, parsed: { episodeNumber: ep, releaseGroup: group } })
  const rows = [
    mk('[G] Show - 05 [1080p]', 5, 'G'),
    mk('[G] Show - 05v2 [1080p]', 5, 'G'),
    mk('[G] Show - 06 [1080p]', 6, 'G'),
    mk('[H] Show - 05 [1080p]', 5, 'H')
  ]
  markSupersededVersions(rows)
  assert.deepEqual(rows.map((r) => r.superseded), [true, false, false, false])
})

ok('a group\'s single v2 does not supersede its batch that only resolves to the same episode', () => {
  // The pickers overwrite `parsed.episodeNumber` with the target's resolved episode before
  // building the candidate, so a batch "01-12" and a single "03v2" of the same group both
  // read as episode 3; the revision must be keyed on the episode each title states.
  const mk = (title, stated) => toRankCandidate({ title, seeders: 10 }, { releaseGroup: 'G', episodeNumber: 3 },
    { originalParsed: { releaseGroup: 'G', episodeNumber: stated } })
  const rows = [mk('[G] Show (01-12) [1080p]', ['01', '12']), mk('[G] Show - 03 [1080p]', '03'), mk('[G] Show - 03v2 [1080p]', '03')]
  markSupersededVersions(rows)
  assert.deepEqual(rows.map((r) => r.superseded), [false, true, false])
})

ok('a web release names its streaming service; a bare short code beside no WEB tag is no service', () => {
  for (const [title, service] of [
    ['[Erai-raws] Show - 01 [1080p CR WEB-DL AVC AAC][MultiSub]', 'Crunchyroll'],
    ['Show.S01E01.1080p.NF.WEB-DL.DDP2.0.H.264-VARYG', 'Netflix'],
    ['Show S01E05 1080p AMZN WEB-DL DDP2.0 H 264-VARYG', 'Amazon'],
    ['Show.S02E03.1080p.DSNP.WEB-DL.AAC2.0.H.264-NTb', 'Disney+'],
    ['Show - 01 [1080p HIDIVE WEB-DL AVC AAC]', 'HIDIVE'],
    ['[ToonsHub] Show E01 1080p B-Global WEB-DL AAC2.0 H.264', 'Bilibili'],
    ['[Tsundere-Raws] Show - 01 VOSTFR [ADN WEBRip 1080p]', 'ADN'],
    ['[SubsPlease] Show - 01 (1080p) [ABCD1234].mkv', ''],
    ['[Judas] Scream of the CR Club - 01 [1080p][HEVC]', ''],
    ['[Anime Time] NF Show (01-12) [Dual Audio][1080p]', '']
  ]) assert.equal(detectStreamingService(title), service, title)
})

ok('supersession pass preserves the original two-pass verdicts', () => {
  const rows = [
    { title: '[G] Show - 05 [1080p]', parsed: { episodeNumber: 5, releaseGroup: 'G' } },
    { title: '[G] Show - 05v2 [1080p]', parsed: { episodeNumber: 5, releaseGroup: 'G' } },
    { title: '[G] Show - 06 [1080p]', parsed: { episodeNumber: 6, releaseGroup: 'G' } },
    { title: '[H] Show - 05v3 [1080p]', parsed: { episodeNumber: 5, releaseGroup: 'H' } },
    { title: '[G] Show - 01-12 [1080p]', parsed: { episodeNumber: [1, 12], releaseGroup: 'G' } },
    { title: '[G] Show - 01-12v2 [1080p]', parsed: { episodeNumber: [1, 12], releaseGroup: 'G' } },
    { title: 'Show - 05v5 [1080p]', parsed: { episodeNumber: 5 } }
  ]
  const key = c => c.parsed.releaseGroup ? `${c.parsed.releaseGroup.toLowerCase()}|${JSON.stringify(c.parsed.episodeNumber)}` : null
  const baseline = input => {
    const best = new Map()
    for (const c of input) {
      const k = key(c)
      if (!k) continue
      const version = detectReleaseVersion(c.title)
      if (!best.has(k) || version > best.get(k)) best.set(k, version)
    }
    return input.map(c => {
      const k = key(c)
      return k ? detectReleaseVersion(c.title) < best.get(k) : false
    })
  }
  for (const order of [rows, [...rows].reverse(), [rows[6], ...rows.slice(0, 6)]]) {
    const expected = baseline(order)
    const actual = structuredClone(order)
    assert.equal(markSupersededVersions(actual), actual)
    assert.deepEqual(actual.map(c => c.superseded), expected)
  }
})

ok('a revision number scores nothing across groups; the group it belongs to still sinks its own older copy', () => {
  const oldV2 = {
    seeders: 10,
    trusted: true,
    title: '[Erai-raws] Show - 01v2 [1080p][AVC][AAC]',
    parseObject: { release_group: 'Erai-raws', video_resolution: '1080' },
    preferenceRank: 50,
    date: new Date(Date.now() - 200 * 86_400_000)
  }
  const freshV1 = {
    seeders: 10,
    trusted: true,
    title: '[Erai-raws] Show - 01 [1080p][AVC][AAC]',
    parseObject: { release_group: 'Other', video_resolution: '1080' },
    preferenceRank: 50,
    date: new Date()
  }
  /**
   * Cross-group, the revision number buys nothing.
   *
   * It used to buy +8 a step, which ranked releases from *different* groups on one group's
   * private history: four attempts outscored getting it right once, for no property a viewer
   * can see. With `version` at 0 these two are the same encode and freshness — the only term
   * left between them — decides, so the newer upload wins.
   */
  assert.ok(
    compareReleaseCandidates(freshV1, oldV2) < 0,
    'with no version award, the fresher of two equal encodes wins regardless of revision'
  )

  // Within one group it is a real comparison, and that is where it is still spent: the copy
  // its own group replaced carries `superseded` and sinks below the revision that replaced it.
  const ownReplacement = { ...oldV2, title: '[Erai-raws] Show - 01v3 [1080p][AVC][AAC]', date: oldV2.date }
  assert.ok(
    compareReleaseCandidates(ownReplacement, { ...oldV2, superseded: true }) < 0,
    'a superseded copy loses to the revision from its own group that replaced it'
  )

  const otherHevc = {
    seeders: 10,
    trusted: true,
    title: '[SubsPlease] Show - 01 [1080p][HEVC][AAC]',
    parseObject: { release_group: 'SubsPlease', video_resolution: '1080' },
    preferenceRank: 50,
    date: new Date()
  }
  assert.ok(
    compareReleaseCandidates(otherHevc, oldV2) < 0,
    'other group HEVC v1 should still beat Erai AVC v2'
  )
})

ok('a strict target freezes the ranking freshness clock', () => {
  const uploadedAt = Date.UTC(2026, 0, 1, 0, 0, 0)
  const beforeFourteenDays = uploadedAt + 14 * 86_400_000 - 1
  const atFourteenDays = uploadedAt + 14 * 86_400_000
  assert.equal(freshnessPoints(uploadedAt, 10, beforeFourteenDays), 10)
  assert.equal(freshnessPoints(uploadedAt, 10, atFourteenDays), 6)

  const score = formatScoreBreakdown({
    title: '[Group] Show - 01 [1080p]',
    seeders: 10,
    kind: 'torrent',
    date: uploadedAt
  }, {
    target: { rankingNow: atFourteenDays }
  })
  assert.equal(score.rows.find((row) => row.label === 'Newer upload')?.points, 3,
    'the ranked score must consume target.rankingNow, not the wall clock')
})

ok('a ledger row still folds the same group\'s earlier revision', () => {
  // The browse page ranks `acceptedLedger` objects, which store the group at the top
  // level and the original span on `episodeNumber`. If the superseded pass only reads
  // `parseObject` / `parsed`, every ledger row looks unattributed and v1 stays ranked.
  const v1 = { title: '[Anipakku] Show (COMPLETE) [1080p]', group: 'Anipakku', episodeNumber: '' }
  const v4 = { title: '[Anipakku] Show (COMPLETE) V4 [1080p]', group: 'Anipakku', episodeNumber: '' }
  const other = { title: '[Trix] Show (COMPLETE) [1080p]', group: 'Trix', episodeNumber: '' }
  markSupersededVersions([v1, v4, other])
  assert.equal(v1.superseded, true)
  assert.equal(v4.superseded, false)
  assert.equal(other.superseded, false)
})

ok('a revision number does not appear as a scored axis', () => {
  assert.equal(DEFAULT_ADVANCED_WEIGHTS.version, 0)
  const rows = formatScoreBreakdown({
    title: '[Anipakku] Show V4 [BD 1080p][HEVC x265 10bit]',
    seeders: 10,
    kind: 'torrent'
  }).rows
  assert.equal(rows.find((r) => /^v\d/.test(r.label)), undefined, JSON.stringify(rows.map((r) => r.label)))
})

ok('EAC3 scores above AAC and is not labeled AC3', () => {
  const eac3 = buildQualityBreakdown('Show 01 1080p WEBRip HEVC EAC3')
  const aac = buildQualityBreakdown('Show 01 1080p WEB-DL AVC AAC')
  assert.equal(eac3.audioId, 'eac3')
  assert.equal(aac.audioId, 'aac')
  assert.ok(eac3.audio > aac.audio, `EAC3 ${eac3.audio} should beat AAC ${aac.audio}`)
})

ok('WEB-DL scores above WEBRip on web axis; Blu-ray uses disc axis', () => {
  const dl = buildQualityBreakdown('Show 01 1080p WEB-DL AVC AAC')
  const rip = buildQualityBreakdown('Show 01 1080p WEBRip AVC AAC')
  const bd = buildQualityBreakdown('Show 01 1080p BluRay HEVC FLAC')
  assert.ok(dl.web > rip.web, `WEB-DL web ${dl.web} > WEBRip web ${rip.web}`)
  assert.equal(dl.disc, 0)
  assert.equal(rip.disc, 0)
  assert.ok(bd.disc > 0, 'Blu-ray should score on disc')
  assert.equal(bd.web, 0, 'Blu-ray should not also score web')
})

ok('preferred resolution beats SeaDex at wrong resolution after trusted', () => {
  const want720 = {
    preferenceRank: 0,
    trusted: true,
    seadex: false,
    seeders: 20,
    title: 'Show - 01 [720p][AAC]',
    parseObject: { videoResolution: '720', file_name: 'Show - 01 [720p][AAC]' },
    _codec: 'avc'
  }
  const seadex1080 = {
    preferenceRank: 0,
    trusted: true,
    seadex: true,
    seadexBest: true,
    seeders: 5,
    title: 'Show - 01 [1080p][HEVC]',
    parseObject: { videoResolution: '1080', file_name: 'Show - 01 [1080p][HEVC]' },
    _codec: 'hevc'
  }
  const opts = { settings: { resolution: '720', trustedFirst: true, groups: [] }, target: { resolution: '720' } }
  assert.ok(compareReleaseCandidates(want720, seadex1080, opts) < 0, '720p preferred should beat SeaDex 1080p')
})

console.log('nsfwHosts')
ok('classifyNsfwMode gates adult / hentai', () => {
  assert.equal(classifyNsfwMode({ isAdult: false, genres: [] }, { adult: 'none' }), 'sfw')
  assert.equal(classifyNsfwMode({ isAdult: true, genres: [] }, { adult: 'none' }), null)
  assert.equal(classifyNsfwMode({ isAdult: true, genres: [] }, { adult: 'adult' }), 'adult')
  assert.equal(classifyNsfwMode({ isAdult: true, genres: ['Hentai'] }, { adult: 'adult' }), null)
  assert.equal(classifyNsfwMode({ isAdult: true, genres: ['Hentai'] }, { adult: 'hentai' }), 'hentai')
})

ok('hostsFor matrix SFW vs NSFW', () => {
  const sfw = hostsFor({ nsfwMode: 'sfw', anilistId: 1, anidbEid: 99, usenetOn: false })
  assert.ok(sfw.hosts.includes('seadex'))
  assert.ok(sfw.hosts.includes('animetosho'))
  assert.ok(sfw.hosts.includes('nyaa'))
  assert.ok(!sfw.hosts.includes('sukebei'))
  // Tokyo Toshokan is no longer a source: never asked, never even listed as skipped.
  for (const mode of ['sfw', 'adult', 'hentai']) {
    const all = hostsFor({ nsfwMode: mode, anilistId: 1, anidbAid: 2, anidbEid: 3, usenetOn: true, amenzbKey: 'k' })
    assert.ok(![...all.hosts, ...all.skipped.map((s) => s.host)].includes('tokyotosho'), mode)
    // Neither are the dropped extended sources (TsukiHime, Torrentio).
    for (const gone of ['tsukihime', 'torrentio']) assert.ok(![...all.hosts, ...all.skipped.map((s) => s.host)].includes(gone), `${mode} ${gone}`)
  }
  assert.deepEqual(hostsInWave(['seadex', 'animetosho', 'tokyotosho', 'nyaa', 'amenzb'], 'A'), ['seadex', 'animetosho', 'amenzb'])
  assert.deepEqual(hostsInWave(['seadex', 'animetosho', 'tokyotosho', 'nyaa', 'sukebei'], 'C'), ['nyaa', 'sukebei'])

  // Genre-Hentai (euphoria) → sukebei only, not Nyaa.
  const hentai = hostsFor({ nsfwMode: 'hentai', anilistId: 1, anidbAid: 2, usenetOn: true, amenzbKey: 'k', aninzbOn: true })
  assert.ok(!hentai.hosts.includes('seadex'))
  assert.ok(!hentai.hosts.includes('animetosho'))
  assert.ok(!hentai.hosts.includes('nyaa'))
  assert.ok(hentai.hosts.includes('sukebei'))
  assert.ok(hentai.hosts.includes('amenzb'))

  // Adult non-hentai (Redo of Healer) → Nyaa + SFW ID hosts, not sukebei-primary.
  const adult = hostsFor({ nsfwMode: 'adult', anilistId: 113425, anidbEid: 1, usenetOn: false })
  assert.ok(adult.hosts.includes('nyaa'))
  assert.ok(adult.hosts.includes('seadex'))
  assert.ok(adult.hosts.includes('animetosho'))
  assert.ok(!adult.hosts.includes('sukebei'))
})


ok('preferenceRank treats preferred groups equally and demotes others', () => {
  const target = tgt({ nextEpisode: 1 })
  const cfg = settings({ groups: ['Erai-raws', 'SubsPlease'] })
  const erai = preferenceRank({ releaseGroup: 'Erai-raws', videoResolution: '1080' }, target, cfg)
  const sp = preferenceRank({ releaseGroup: 'SubsPlease', videoResolution: '1080' }, target, cfg)
  const other = preferenceRank({ releaseGroup: 'Random', videoResolution: '1080' }, target, cfg)
  assert.equal(erai, sp)
  assert.ok(sp < other)
})

ok('preferenceRank treats HorribleSubs as SubsPlease', () => {
  const target = tgt({ nextEpisode: 1 })
  const cfg = settings({ groups: ['SubsPlease', 'Erai-raws'] })
  const sp = preferenceRank({ releaseGroup: 'SubsPlease', videoResolution: '1080' }, target, cfg)
  const hs = preferenceRank({ releaseGroup: 'HorribleSubs', videoResolution: '1080' }, target, cfg)
  const other = preferenceRank({ releaseGroup: 'Random', videoResolution: '1080' }, target, cfg)
  assert.equal(sp, hs)
  assert.ok(hs < other)
})

ok('last-played HorribleSubs ranks a SubsPlease row as affinity', () => {
  const mk = (group) => ({
    title: `[${group}] Show - 04 (1080p)`,
    parseObject: { release_group: group, video_resolution: '1080' },
    seeders: 40,
    trusted: true,
    preferenceRank: 50,
    size: 1.4e9
  })
  const sp = mk('SubsPlease')
  const other = mk('RandomFansub')
  assert.ok(
    compareReleaseCandidates(sp, other, { lastPlayedGroup: 'HorribleSubs' }) < 0,
    'SP should win when last played was HS'
  )
})

ok('aliveRank: measured 0 is dead; SeaDex null / NZB stay alive', () => {
  assert.equal(aliveRank({ seeders: 0, seadex: true }), 0)
  assert.equal(aliveRank({ seeders: null, seadex: true }), 1)
  assert.equal(aliveRank({ seeders: null, host: 'seadex' }), 1)
  assert.equal(aliveRank({ seeders: 5, seadex: true }), 1)
  assert.equal(aliveRank({ seeders: 0, kind: 'nzb' }), 1)
  assert.equal(aliveRank({ seeders: 0 }), 0)
  assert.equal(aliveRank({ seeders: 5 }), 1)
})

ok('omit seeders does not penalize totalReleaseScore (NZB / unknown)', () => {
  const withSeeds = totalReleaseScore('Show 01 1080p WEB-DL HEVC', null, { seeders: 50 })
  const noSeeds = totalReleaseScore('Show 01 1080p WEB-DL HEVC', null, { seeders: null })
  const omitted = totalReleaseScore('Show 01 1080p WEB-DL HEVC', null, {})
  assert.equal(noSeeds, omitted)
  assert.ok(withSeeds > noSeeds)
  assert.equal(scoreSeedHealth(null), 0)
  assert.equal(scoreSeedHealth(undefined), 0)
})

ok('cross-kind compare uses quality then defers (seeders do not decide)', () => {
  /** @type {import('./rankCandidates.js').CandidateLike} */
  const nzb = {
    kind: 'nzb',
    preferenceRank: 0,
    qualityScore: 40,
    totalScore: 40,
    seeders: 0,
    trusted: true
  }
  /** @type {import('./rankCandidates.js').CandidateLike} */
  const torrent = {
    kind: 'torrent',
    preferenceRank: 0,
    qualityScore: 40,
    totalScore: 40 + 15,
    seeders: 120,
    trusted: true
  }
  // Equal preference + quality: seeders must not decide, because only one side has them.
  // The tie is now broken by delivery preference inside the comparator rather than left
  // for the caller — an unresolved tie meant array order picked, which made the same
  // search offer either row at random.
  assert.ok(compareReleaseCandidates(nzb, torrent, { settings: { usenet: { preferDelivery: 'usenet' } } }) < 0)
  assert.ok(compareReleaseCandidates(nzb, torrent, { settings: { usenet: { preferDelivery: 'auto' } } }) > 0)
})

ok('alive NZB beats dead SeaDex torrent', () => {
  /** @type {import('./rankCandidates.js').CandidateLike} */
  const deadSeadex = {
    kind: 'torrent',
    seadex: true,
    seadexBest: true,
    preferenceRank: 0,
    qualityScore: 50,
    totalScore: 50,
    seeders: 0,
    trusted: true
  }
  /** @type {import('./rankCandidates.js').CandidateLike} */
  const nzb = {
    kind: 'nzb',
    preferenceRank: 0,
    qualityScore: 40,
    totalScore: 40,
    seeders: 0,
    trusted: true
  }
  assert.ok(compareReleaseCandidates(nzb, deadSeadex) < 0)
})

console.log('cascade rematch')
ok('collectDeadTorrentHashes prefers SeaDex Best and skips covered/live', () => {
  const hBest = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  const hSea = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  const hDead = 'cccccccccccccccccccccccccccccccccccccccc'
  const hLive = 'dddddddddddddddddddddddddddddddddddddddd'
  const hCovered = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
  const hashes = collectDeadTorrentHashes([
    { kind: 'torrent', infoHash: hLive, seeders: 12 },
    { kind: 'torrent', infoHash: hDead, seeders: 0, trusted: true },
    { kind: 'torrent', infoHash: hSea, seeders: 0, seadex: true },
    { kind: 'torrent', infoHash: hBest, seeders: 0, seadexBest: true },
    { kind: 'torrent', infoHash: hCovered, seeders: 0, seadex: true },
    { kind: 'nzb', infoHash: hCovered, seeders: 0 }
  ])
  assert.deepEqual(hashes, [hBest, hSea, hDead])
})

ok('deadSwarmVerdict abandons only a stalled queued grab', () => {
  const now = 1_000_000_000
  const old = now - DEAD_SWARM_MS - 1
  const queued = { status: 'queued', updatedAt: old }
  const stalled = { progress: 0, numSeeders: 0, numPeers: 2 }

  // The probe's failure shape: peers connected, nobody seeding, no bytes, time is up.
  assert.deepEqual(deadSwarmVerdict(stalled, queued, { now }), { dead: true, exhausted: false })

  // Any one of the three conditions missing means keep waiting.
  assert.equal(deadSwarmVerdict({ ...stalled, progress: 0.01 }, queued, { now }).dead, false, 'bytes moved')
  assert.equal(deadSwarmVerdict({ ...stalled, numSeeders: 1 }, queued, { now }).dead, false, 'someone has data')
  assert.equal(deadSwarmVerdict(stalled, { ...queued, updatedAt: now - 1000 }, { now }).dead, false, 'too early')

  // A slow swarm that only produces bytes late must survive the window that killed the
  // 75s probe run — One Piece and Horimiya both looked exactly like this at 75s.
  assert.equal(deadSwarmVerdict(stalled, { ...queued, updatedAt: now - 240_000 }, { now }).dead, false)

  // Only our own queued grabs are abandonable.
  for (const status of ['downloading', 'ready', 'matched', 'skipped', 'failed']) {
    assert.equal(deadSwarmVerdict(stalled, { status, updatedAt: old }, { now }).dead, false, status)
  }
  assert.equal(deadSwarmVerdict(null, queued, { now }).dead, false)
  assert.equal(deadSwarmVerdict(stalled, null, { now }).dead, false)
  // No timestamp → no clock to judge by.
  assert.equal(deadSwarmVerdict(stalled, { status: 'queued' }, { now }).dead, false)

  // The cap stops an episode cycling through candidates forever.
  assert.equal(deadSwarmVerdict(stalled, { ...queued, deadRetries: MAX_DEAD_RETRIES - 2 }, { now }).exhausted, false)
  assert.equal(deadSwarmVerdict(stalled, { ...queued, deadRetries: MAX_DEAD_RETRIES - 1 }, { now }).exhausted, true)
  assert.equal(deadSwarmVerdict(stalled, { ...queued, deadRetries: 99 }, { now }).exhausted, true)
})

console.log('resolve / SeaDex')
ok('parseEpisodeField handles single and ranges', () => {
  assert.deepEqual(parseEpisodeField('5'), { single: 5, lo: null, hi: null })
  assert.deepEqual(parseEpisodeField('01-12'), { single: null, lo: 1, hi: 12 })
  assert.deepEqual(parseEpisodeField(['3', '8']), { single: null, lo: 3, hi: 8 })
  assert.deepEqual(parseEpisodeField(''), { single: null, lo: null, hi: null })
})

ok('parseEpisodeField accepts Anitomy-style E-prefixed pack ranges', () => {
  assert.deepEqual(parseEpisodeField('039-E058'), { single: null, lo: 39, hi: 58 })
  assert.deepEqual(parseEpisodeField('E039-E058'), { single: null, lo: 39, hi: 58 })
  assert.deepEqual(parseEpisodeField('E39-E58'), { single: null, lo: 39, hi: 58 })
  assert.equal(episodeFieldCoversTarget(1, [1], parseEpisodeField('039-E058')), false)
  assert.equal(episodeFieldCoversTarget(45, [45], parseEpisodeField('039-E058')), true)
})

ok('episodeFieldCoversTarget accepts batch ranges', () => {
  const range = parseEpisodeField('01-12')
  assert.equal(episodeFieldCoversTarget(5, [5], range), true)
  assert.equal(episodeFieldCoversTarget(20, [20], range), false)
})

ok('seadexAllowsMissingEpisode only for curated rows', () => {
  const empty = parseEpisodeField('')
  assert.equal(seadexAllowsMissingEpisode(empty, { seadex: true, seasonEp: 7 }), true)
  assert.equal(seadexAllowsMissingEpisode(empty, { seadex: false, seasonEp: 7 }), false)
  // The waiver follows the row, not the host. AnimeTosho serves episode-filtered rows,
  // whole-series rows and free-text search hits from the same host id, and only the first
  // kind has had its episode decided by the index.
  assert.equal(seadexAllowsMissingEpisode(empty, { host: 'animetosho', episodeAddressed: true, seasonEp: 7 }), true)
  assert.equal(seadexAllowsMissingEpisode(empty, { host: 'animetosho', seasonEp: 7 }), false)
  assert.equal(seadexAllowsMissingEpisode(empty, { host: 'nyaa', seasonEp: 7 }), false)
  assert.equal(seadexAllowsMissingEpisode(parseEpisodeField('3'), { seadex: true, seasonEp: 7 }), false)
})

await okAsync('AnimeTosho episode ids relax numbering but never the series title', async () => {
  const target = {
    anilistId: 856,
    titles: ['Utawarerumono', 'Utawarerumono: Itsuwari no Kamen'],
    searchQueries: [],
    nextEpisode: 1,
    seasonHint: 1,
    progress: 0,
    latestAired: 26,
    behind: 0,
    enabled: true
  }
  const check = async (title) => {
    const parsed = await parseReleaseTitle(title)
    return resolveReleaseToTarget(parsed, target, { host: 'animetosho', releaseTitle: title })
  }
  // Upstream eid mappings can point at a sequel; the title gate must still catch it.
  const drifted = await check('[Erai-raws] Utawarerumono - Futari no Hakuoro - 01 [1080p].mkv')
  assert.equal(drifted.ok, false)
  assert.equal(drifted.reason, 'no_match')
  const good = await check('[Ts] Utawarerumono - 01 [BD 1080p]')
  assert.equal(good.ok, true)
})

await okAsync('a series-wide AnimeTosho response cannot cross-serve episodes', async () => {
  // `?aid=` returns every episode of the show at once, unlike `?eid=` which the endpoint
  // has already filtered to one. While the episode waiver keyed off the host name, every
  // row of that response inherited "the id pinned this episode" — so a row for episode 3
  // could satisfy a request for episode 7. The waiver is now carried per row.
  // The waiver's real reach is the *season* gates, not the episode number. A franchise
  // whose sequel is spelled with extra punctuation has no other season signal at all, so
  // the season-1 release is refused for a season-2 target: the listing verifier's
  // `wrong_punctuation_season`, which the picker consults (`pickRefusal`), id-addressed or not.
  const target = tgt({ nextEpisode: 1, latestAired: 12, titles: ['Hataraku Maou-sama!!'] })
  const title = '[Group] Hataraku Maou-sama! - 01 [1080p]'
  const parsed = await parseReleaseTitle(title)

  assert.equal(await pickRefusal(title, target, { host: 'animetosho' }), 'wrong_punctuation_season', 'a series-wide row gets no season waiver')

  const pinned = await resolveReleaseToTarget(parsed, target, {
    host: 'animetosho',
    episodeAddressed: true,
    releaseTitle: title
  })
  assert.equal(pinned.ok, true, 'an eid-pinned row keeps the season tolerance')

  // A stated wrong episode is refused either way. The waiver tolerates season drift and a
  // missing number, never a number that plainly disagrees.
  const wrong = '[Group] Hataraku Maou-sama!! - 03 [1080p]'
  const wrongParsed = await parseReleaseTitle(wrong)
  for (const addressed of [false, true]) {
    const r = await resolveReleaseToTarget(wrongParsed, tgt({ nextEpisode: 7, latestAired: 12, titles: ['Hataraku Maou-sama!!'] }), {
      host: 'animetosho',
      episodeAddressed: addressed,
      releaseTitle: wrong
    })
    assert.equal(r.ok, false, `episode 3 must not satisfy episode 7 (addressed=${addressed})`)
  }
})

ok('AnimeTosho rows survive every documented response shape', () => {
  // episodes/{eid} nests releases; treating `data` as an array silently returned nothing.
  const episodeShape = {
    ok: true,
    meta: { count: 1 },
    data: { anidb_eid: 271550, episode_number: 1, releases: [{ title: 'A - 01', info_hash: 'AB' }] }
  }
  assert.equal(animetoshoRows(episodeShape).length, 1)
  assert.equal(animetoshoRows({ data: [{ title: 'B' }] }).length, 1)
  assert.equal(animetoshoRows({ torrents: [{ title: 'C' }] }).length, 1)
  assert.equal(animetoshoRows([{ title: 'D' }]).length, 1)
  assert.equal(animetoshoRows({ ok: true, data: {} }).length, 0)
  assert.throws(() => animetoshoRows(null), /invalid_animetosho_response/)
  assert.throws(() => animetoshoRows({ error: 'rate limited' }), /invalid_animetosho_response/)
  assert.throws(() => animetoshoRows([{ notice: 'maintenance' }]), /invalid_animetosho_response/)

  const mapped = mapAnimetoshoRow({
    title: 'Show - 01',
    info_hash: 'AABB',
    date_added: '2024-01-24T23:02:09Z',
    nzb_url: 'https://feed.animetosho.net/nzb/1',
    seeders: 7
  })
  assert.equal(mapped.host, 'animetosho')
  assert.equal(mapped.infoHash, 'aabb')
  assert.equal(mapped.pubDate, '2024-01-24T23:02:09Z')
  assert.deepEqual(withNzbVariants([mapped]).map((i) => i.kind), ['torrent', 'nzb'])
})

await okAsync('a multi-episode download holds every later episode to one group', async () => {
  assert.deepEqual(missingEpisodeList(3, 8), [4, 5, 6, 7, 8])
  assert.deepEqual(missingEpisodeList(0, 3), [1, 2, 3])
  assert.deepEqual(missingEpisodeList(10, 4), [11], 'ahead of the broadcast still asks for the next one')
  assert.deepEqual(missingEpisodeList(0, 100, 3), [1, 2, 3], 'the cap stops a back catalogue queueing hundreds')

  /** @type {Array<{ ep: number, preferredGroup: string }>} */
  const calls = []
  const run = await runMissingSequence([1, 2, 3], async (ep, { preferredGroup }) => {
    calls.push({ ep, preferredGroup })
    return { group: ep === 1 ? 'SubsPlease' : 'Erai-raws' }
  })
  // The first episode is chosen on merit; the group it settles on is preferred thereafter.
  assert.deepEqual(calls, [
    { ep: 1, preferredGroup: '' },
    { ep: 2, preferredGroup: 'SubsPlease' },
    { ep: 3, preferredGroup: 'SubsPlease' }
  ])
  // A later episode must not re-set the lock: one episode the preferred group happened to
  // skip would otherwise redirect the whole rest of the run.
  assert.equal(run.group, 'SubsPlease')

  // Nothing found for the first episode leaves the lock open rather than pinning ''.
  const late = []
  const r2 = await runMissingSequence([1, 2, 3], async (ep, { preferredGroup }) => {
    late.push(preferredGroup)
    return ep === 1 ? { group: '' } : { group: 'Judas' }
  })
  assert.deepEqual(late, ['', '', 'Judas'])
  assert.equal(r2.group, 'Judas')

  assert.deepEqual((await runMissingSequence([], async () => ({}))).results, [])
})

ok('source class is a label built from the same patterns that score it', () => {
  // Reuses `scoreDisc`/`scoreWeb`'s patterns so a release can never be scored as one kind
  // of source and displayed as another.
  assert.equal(detectSourceClass('[G] Show S01 (BD Remux 1080p AVC FLAC)'), 'remux')
  // A remux title almost always says "BD" too, so remux has to be tested first.
  assert.equal(detectSourceClass('[G] Show (BDRemux 1080p)'), 'remux')
  assert.equal(detectSourceClass('[G] Show (BD 1080p AV1 Opus)'), 'bd')
  assert.equal(detectSourceClass('[G] Show (BluRay 1080p x265)'), 'bd')
  assert.equal(detectSourceClass('[G] Show - 01 1080p NF WEB-DL AAC2.0 H.264'), 'webdl')
  assert.equal(detectSourceClass('[G] Show - 01 [WEBRip 1080p]'), 'webrip')
  assert.equal(detectSourceClass('[G] Show - 01 [HDTV 720p]'), 'tv')
  assert.equal(detectSourceClass('[G] Show (DVDRip 480p)'), 'dvd')
  assert.equal(detectSourceClass('[SubsPlease] Show - 01 (1080p)'), 'unknown')
})

ok('size bands measure per episode, not per file', () => {
  // Boundaries are binary units (since 2026-10-19), and the settings screen says the same:
  // tiny 300 MiB, mini 500 MiB, standard 1.5 GiB. Figures below are for the 24-minute
  // reference runtime (default when duration is unset).
  const GB = 1024 ** 3
  const MiB = 1024 * 1024
  const MB = 1000 * 1000
  assert.equal(DEFAULT_SIZE_BAND_UNITS, 'binary')
  assert.equal(sizeBand(120 * MB), 'tiny')
  assert.equal(sizeBand(299 * MiB), 'tiny')
  assert.equal(sizeBand(301 * MiB), 'mini')
  assert.equal(sizeBand(499 * MiB), 'mini')
  assert.equal(sizeBand(700 * MB), 'standard')
  // The standard ceiling is 1.5 GiB — the ~1.4 GiB simulcast WEB-DL the band is named after
  // fits, and the low end of the Blu-ray encodes it exists to exclude does not.
  assert.equal(sizeBand(1400 * MB), 'standard')
  assert.equal(sizeBand(1535 * MiB), 'standard')
  assert.equal(sizeBand(1537 * MiB), 'huge')
  assert.equal(sizeBand(20 * GB), 'huge')
  assert.equal(sizeBand(0), 'unknown')
  assert.equal(sizeBand(NaN), 'unknown')
  // The exact ceilings, each the old decimal number in binary units.
  assert.equal(sizeBandCeilingBytes('tiny', 24), 300 * MiB)
  assert.equal(sizeBandCeilingBytes('mini', 24), 500 * MiB)
  assert.equal(sizeBandCeilingBytes('standard', 24), 1.5 * GB)
  assert.equal(sizeBandCeilingBytes('huge', 24), null)
  // A SubsPlease / Erai-raws 1080p episode is 1.4 GiB = 1503 MB: 0.2% over the old 1500 MB
  // ceiling, inside the new one. Sailor Stars BD at 1513 MB too.
  assert.equal(sizeBand(1503 * MB, 24), 'standard')
  assert.equal(sizeBand(1513 * MB, 24), 'standard')
  assert.equal(sizeBand(1503 * MB, 24, 'decimal'), 'huge')
  // Historical replays band in the decimal units their runs were recorded under.
  assert.equal(sizeBand(1499 * MB, 24, 'decimal'), 'standard')
  assert.equal(sizeBand(301 * MB, 24, 'decimal'), 'mini')
  assert.equal(sizeBand(299 * MB, 24, 'decimal'), 'tiny')
  assert.equal(sizeBandCeilingBytes('standard', 24, 'decimal'), 1500 * MB)
  assert.equal(sizeBandCeilingBytes('mini', 24, 'decimal'), 500 * MB)
  // An unknown unit system is the default, never a looser one.
  assert.equal(sizeBand(1600 * MiB, 24, 'bogus'), 'huge')
  // A film scales the same way: the Broly film (4508 MB, 72 minutes against 4500 MB) now fits.
  assert.equal(sizeBand(4508 * MB, 72, 'decimal'), 'huge')
  assert.equal(sizeBand(4508 * MB, 72), 'standard')

  // A season pack and a single episode of the same total size are different things; banding
  // on total size would call them the same. Sizes chosen to straddle a boundary — with
  // `huge` open-ended above 2 GB, two very large releases land in the same band whether or
  // not the division happens, which would make this pass without proving anything.
  const pack = { title: '[G] Show S01 (BD 1080p)', size: 12 * GB, episodesCovered: 12 }
  const single = { title: '[G] Show - 01 (BD 1080p)', size: 12 * GB }
  assert.notEqual(varietyProfile(pack), varietyProfile(single))
  assert.ok(varietyProfile(pack).endsWith('|standard'), varietyProfile(pack))
  assert.ok(varietyProfile(single).endsWith('|huge'), varietyProfile(single))
})

ok('an untagged release is the same kind as one that spells out AVC', () => {
  const GB = 1024 ** 3
  // The score has always read an untagged release as AVC. The profile used to read it as a
  // fourth codec called `unknown`, so the fill would show a viewer "another kind" that was
  // in fact the same kind, and make a genuinely different one wait behind it.
  const untagged = { title: '[G] Show - 01 [1080p]', size: 1.4 * GB }
  const spelled = { title: '[G] Show - 01 [1080p x264]', size: 1.4 * GB }
  assert.equal(varietyProfile(untagged), varietyProfile(spelled))
  assert.ok(varietyProfile(untagged).includes('|avc|'), varietyProfile(untagged))
  // The assumption is a default, never an override.
  assert.ok(varietyProfile({ title: '[G] Show - 01 [1080p HEVC]', size: 1.4 * GB }).includes('|hevc|'))
  assert.ok(varietyProfile({ title: '[G] Show - 01 [1080p AV1]', size: 1.4 * GB }).includes('|av1|'))
  // …and the detector still answers `''` for callers that have not asked for it, because
  // "not stated" and "stated as AVC" are different facts to anything reporting on a release.
  assert.equal(detectCodec('[G] Show - 01 [1080p]'), '')
  assert.equal(detectCodec('[G] Show - 01 [1080p]', null, { assumeDefaults: true }), 'avc')
  assert.equal(detectAudio('[G] Show - 01 [1080p]', null, { assumeDefaults: true }), 'aac')
  assert.equal(detectAudio('[G] Show - 01 [1080p FLAC]', null, { assumeDefaults: true }), 'flac')
})

ok('size bands scale with episode runtime', () => {
  const MB = 1000 * 1000
  const GiB = 1024 ** 3
  // 110-minute movie: a 4 GiB encode is standard, not huge (would be huge at 24-min ceilings).
  assert.equal(sizeBand(4 * GiB, 24), 'huge')
  assert.equal(sizeBand(4 * GiB, 110), 'standard')
  // 12 GiB remux of the same film is still huge.
  assert.equal(sizeBand(12 * GiB, 110), 'huge')
  // 7-minute mini: ceilings shrink; 200 MB is already past mini into standard.
  assert.equal(sizeBand(200 * MB, 7), 'standard')
  assert.equal(sizeBand(100 * MB, 7), 'mini')
  assert.equal(sizeBand(50 * MB, 7), 'tiny')
  // MOVIE without duration falls back to ~90 minutes.
  assert.equal(episodeMinutesForSize({ format: 'MOVIE' }), 90)
  assert.equal(episodeMinutesForSize({ format: 'TV', duration: 24 }), 24)
  assert.equal(sizeBand(4 * GiB, episodeMinutesForSize({ format: 'MOVIE' })), 'standard')
})

ok('preferred size soft-prefer uses scaled bands for movies', () => {
  const GiB = 1024 ** 3
  // Without duration, 5 GiB is huge → standard preference picks the smaller encode.
  // With movie duration, 5 GiB is standard → preference keeps the better (SeaDex) row.
  const remux = toRankCandidate(
    { title: '[Kaya] Film [BD Remux 1080p FLAC]', seeders: 400, seadex: true, seadexBest: true, size: 5 * GiB },
    { releaseGroup: 'Kaya' },
    { preferenceRank: 0 }
  )
  // 1.2 GiB, comfortably inside the 1.5 GiB standard ceiling at 24 minutes.
  const web = toRankCandidate(
    { title: '[Other] Film [1080p][HEVC]', seeders: 80, size: 1.2 * GiB },
    { releaseGroup: 'Other' },
    { preferenceRank: 0 }
  )
  const tvish = [remux, web].sort((a, b) =>
    compareReleaseCandidates(a, b, {
      sortEngine: defaultSortEngine(),
      preferredSizeBand: 'standard',
      target: { duration: 24, resolution: '' }
    })
  )
  assert.equal(tvish[0].parsed.releaseGroup, 'Other', '24-min: 5 GiB is huge, prefer web')
  const movie = [remux, web].sort((a, b) =>
    compareReleaseCandidates(a, b, {
      sortEngine: defaultSortEngine(),
      preferredSizeBand: 'standard',
      target: { duration: 110, format: 'MOVIE', resolution: '' }
    })
  )
  assert.equal(movie[0].parsed.releaseGroup, 'Kaya', '110-min: 5 GiB is standard, SeaDex wins')
})

ok('when nothing fits the band, the closest size above wins — not the best score', () => {
  const GB = 1000 * 1000 * 1000
  const MB = 1000 * 1000
  const cand = (group, title, size, extra = {}) =>
    toRankCandidate(
      { title: `[${group}] ${title}`, seeders: 50, size, ...extra },
      { releaseGroup: group },
      { preferenceRank: 0 }
    )
  // A Hellsing-shaped pool: nothing is tiny, and the biggest row also scores highest.
  const pool = [
    cand('Big', 'Show [BDRip 1080p][AV1 OPUS][Dual Audio]', 14.8 * GB, { seeders: 400, trusted: true }),
    cand('Mid', 'Show [BD 720p HEVC]', 560 * MB),
    cand('Small', 'Show [WEBRip 480p x264]', 330 * MB)
  ]
  const by = (band, target = { duration: 24, resolution: '' }) =>
    [...pool]
      .sort((a, b) => compareReleaseCandidates(a, b, {
        sortEngine: defaultSortEngine(),
        preferredSizeBand: band,
        target
      }))[0].parsed.releaseGroup

  // Asking for the smallest band and being handed the largest file is the setting doing
  // the opposite of what it says — the whole overflow used to tie, so raw score decided.
  assert.equal(by('tiny'), 'Small', 'tiny: no row fits, so the nearest band above wins')
  assert.equal(by('mini'), 'Small', 'mini: 330 MB fits outright')
  assert.equal(by('standard'), 'Mid', 'standard: 560 MB fits and is closest to the ceiling')
  assert.equal(by('huge'), 'Big', 'huge: the remux is what was asked for')

  // Still a preference, not a filter: an out-of-band row is taken when it is all there is.
  const onlyBig = [cand('Big', 'Show [BD Remux]', 40 * GB)]
  assert.equal(
    onlyBig.sort((a, b) => compareReleaseCandidates(a, b, {
      sortEngine: defaultSortEngine(),
      preferredSizeBand: 'tiny',
      target: { duration: 24, resolution: '' }
    }))[0].parsed.releaseGroup,
    'Big'
  )
  // An unpublished size is unmeasured, not out of band — it must not be pushed behind a
  // row that is measurably too big, or feeds that omit size lose to any remux.
  const unsized = cand('NoSize', 'Show [1080p]', 0)
  const measuredHuge = cand('Big', 'Show [BD Remux]', 40 * GB)
  assert.equal(
    [measuredHuge, unsized].sort((a, b) => compareReleaseCandidates(a, b, {
      sortEngine: defaultSortEngine(),
      preferredSizeBand: 'tiny',
      target: { duration: 24, resolution: '' }
    }))[0].parsed.releaseGroup,
    'NoSize'
  )
})

ok('the modal head shows as many kinds of release as the results contain', () => {
  const GB = 1024 ** 3
  const c = (group, title, size, extra = {}) => ({
    title: `[${group}] ${title}`,
    parseObject: { release_group: group, file_name: `[${group}] ${title}` },
    size,
    ...extra
  })
  // Ranked order deliberately front-loads near-identical Blu-ray encodes, which is exactly
  // the shape that makes a purely score-ordered list unhelpful.
  const ranked = [
    c('Alpha', 'Show S01 (BD 1080p x264)', 4 * GB),
    c('Alpha', 'Show S01 (BD 1080p x265)', 4 * GB),
    c('Beta', 'Show S01 (BD 1080p x264)', 4 * GB),
    c('Gamma', 'Show S01 (BD Remux 1080p AVC)', 20 * GB),
    c('Delta', 'Show - 01 1080p WEB-DL H.264', 1.4 * GB),
    c('Epsilon', 'Show - 01 [WEBRip 1080p AV1]', 300 * 1024 * 1024),
    c('Zeta', 'Show - 01 [HDTV 720p]', 700 * 1024 * 1024)
  ]
  const out = arrangeLadder(ranked, { topN: 5, bdLead: 2 })
  assert.equal(out.length, ranked.length, 'nothing is dropped, only reordered')

  // The disc pair is two disc *kinds* (remux + encode) rather than two encodes of one.
  const disc = out.filter((r) => r.ladderSection === 'disc').map((r) => detectSourceClass(r.title))
  assert.deepEqual(disc, ['remux', 'bd'])

  // Section 6 is the comparator's order (owner 2026-10-30, "the rest by points"): the rows
  // no section claimed keep their ranked sequence — no variety fill reorders them.
  const unclaimed = out.filter((r) => r.ladderSection === null)
  assert.deepEqual(unclaimed, ranked.filter((r) => unclaimed.includes(r)))

  assert.equal(out.length, new Set(out.map((r) => r.title)).size, 'no duplicates')
})

ok('unattributed releases are never promoted for being a new kind', () => {
  // Upstream folds every group it cannot identify to the single label "No Group". The old
  // section-6 fill promoted such a row for its size band alone — how a 280 MiB no-name row
  // reached the head. Section 6 is plain comparator order now: unattributed rows stay where
  // they ranked, and none is lost.
  const GB = 1024 ** 3
  const c = (group, title, size) => ({ title, parseObject: { release_group: group }, size })
  const ranked = [
    c('No Group', 'Show - 01 1080p WEB-DL H.264', 1.4 * GB),
    c('Erai-raws', 'Show - 01 [HDTV 720p HEVC]', 700 * 1024 * 1024),
    c('No Group', 'Show - 01 [WEBRip 1080p AV1]', 300 * 1024 * 1024),
    c('No Group', 'Show - 01 [WEB 480p]', 120 * 1024 * 1024)
  ]
  const out = arrangeLadder(ranked, { topN: 4, bdLead: 1 })
  assert.equal(out[0].parseObject.release_group, 'Erai-raws', 'the ripper section')
  assert.deepEqual(out.slice(1), [ranked[0], ranked[2], ranked[3]], 'the rest in ranked order')
})

ok('a raw disc dump cannot claim a variety slot', () => {
  // Measured on Death Note and Cowboy Bebop: raw disc images — `[BDMV] Death Note`,
  // `Steins;Gate 2xBD50 2xBD25` — were taking places in the top five despite containing no
  // playable episode file. A disc-capacity token is routinely written `2xBD50`, so the
  // pattern cannot require a word boundary in front of it.
  assert.equal(isIdentifiable({ title: '[BDMV] Death Note' }), false)
  assert.equal(isIdentifiable({ title: 'Steins;Gate (2011) 2xBD50 2xBD25' }), false)
  assert.equal(isIdentifiable({ title: 'Some Show [BD-BOX][BDISO]' }), false)
  assert.equal(isIdentifiable({ title: 'Some Show 1080p.iso' }), false)
  // The untagged majority is readable, and this is the case the old predicate got wrong:
  // `[Group] Show - 04 [1080p]` is the most common shape of release on Nyaa, and naming
  // neither source nor codec is not evidence of anything — it is AVC, like the score says.
  assert.equal(isIdentifiable({ title: '[G] Show - 01 (1080p)' }), true)
  assert.equal(isIdentifiable({ title: '[G] Show - 01 (BD 1080p)' }), true)
  assert.equal(isIdentifiable({ title: '[G] Show - 01 [1080p AV1]' }), true)
  // An encode *of* a disc is not a disc dump — it is the single most common Blu-ray row.
  assert.equal(isIdentifiable({ title: '[G] Show S01 (BD 1080p x265)' }), true)

  const GB = 1024 ** 3
  const c = (group, title, size) => ({ title: `[${group}] ${title}`, parseObject: { release_group: group }, size })
  const ranked = [
    c('Alpha', 'Show S01 (BD 1080p x264)', 4 * GB),
    c('BDMV', 'Show', 40 * GB),
    c('Beta', 'Show - 01 1080p WEB-DL H.264', 1.4 * GB)
  ]
  const out = arrangeLadder(ranked, { topN: 3, bdLead: 2 })
  // The unreadable row still appears — it is never filtered — but it never claims a disc
  // slot: it holds no playable episode.
  assert.equal(out.length, 3)
  const dump = out.find((r) => r.parseObject.release_group === 'BDMV')
  assert.notEqual(dump.ladderSection, 'disc')
  assert.deepEqual(out.filter((r) => r.ladderSection === 'disc').map((r) => r.parseObject.release_group), ['Alpha'])
})

ok('the ladder never reorders rows the user or a curator already decided about', () => {
  const GB = 1024 ** 3
  const mk = (group, title, size, extra = {}) => ({
    title: `[${group}] ${title}`,
    parseObject: { release_group: group },
    size,
    ...extra
  })
  const ranked = [
    mk('Chosen', 'Show - 01 1080p WEB-DL', 1.4 * GB),
    mk('Alpha', 'Show S01 (BD Remux 1080p)', 20 * GB),
    mk('Beta', 'Show - 01 [WEBRip AV1]', 300 * 1024 * 1024),
    mk('Gamma', 'Show - 01 [HDTV]', 700 * 1024 * 1024)
  ]
  const out = arrangeLadder(ranked, { topN: 4, bdLead: 1, lastGroup: 'Chosen' })
  // Section 1 leads: the group this show was last taken from is a decision already made, and
  // promoting a remux over it would override that with a presentational choice.
  assert.equal(out[0].parseObject.release_group, 'Chosen')
  assert.equal(out[0].ladderSection, 'recent')
  assert.equal(detectSourceClass(out[1].title), 'remux')
  assert.equal(out[1].ladderSection, 'disc')

  // Degenerate inputs must pass straight through rather than throw.
  assert.deepEqual(arrangeLadder([]), [])
  assert.deepEqual(arrangeLadder(null), [])
  assert.equal(arrangeLadder(ranked, { topN: 0 }).length, 4)
})

ok('no release appears twice, by hash or by folded title', () => {
  // The three shapes a duplicate actually arrives in. Ranked order matters: the survivor is
  // the better-ranked copy, so the richer Nyaa row must be the one that stays.
  const rows = [
    { title: '[SubsPlease] Show - 01 (1080p) [ABC12345].mkv', hash: 'AABB', seeders: 40 },
    // Same torrent from a second host, under that host's own rendering of the title. Only
    // the hash relates them — this is the case `mergeByHash` exists for.
    { title: 'Show 01 [1080p][SubsPlease]', hash: 'aabb', seeders: null },
    // No hash on either side, so only the fold relates them. Punctuation and spacing differ,
    // which is exactly what the fold is for.
    { title: '[MTBB] Another Show - 03 (BD 1080p)', link: 'a' },
    { title: '[MTBB]  Another_Show  03  [BD 1080p]', link: 'b' },
    // A re-upload: one release, two hashes. Caught by the fold, not the hash.
    { title: '[MTBB] Another Show - 03 (BD 1080p)', hash: 'ccdd' }
  ]
  const out = dedupeByIdentity(rows)
  assert.equal(out.length, 2, out.map((r) => r.title).join(' | '))
  assert.equal(out[0].seeders, 40, 'the better-ranked copy survives, not the last one seen')

  // What must *not* fold. The fold keeps every alphanumeric, so resolution, group and episode
  // all still separate rows that a punctuation-only fold would have collapsed.
  const distinct = dedupeByIdentity([
    { title: '[MTBB] Show (BD 1080p)' },
    { title: '[MTBB] Show (BD 720p)' },
    { title: '[Commie] Show (BD 1080p)' },
    { title: '[MTBB] Show - 01 (BD 1080p)' },
    // Same release, obtainable two ways. Different sections, and only one may be reachable.
    { title: '[MTBB] Show (BD 1080p)', kind: 'nzb' }
  ])
  assert.equal(distinct.length, 5, distinct.map((r) => r.title).join(' | '))

  // A row with neither hash nor readable title cannot be identified, and unidentified rows
  // must not all collapse into one — the same trap `groupKey` documents for "No Group".
  assert.equal(dedupeByIdentity([{ title: '' }, { title: '' }, {}]).length, 3)
  assert.deepEqual(dedupeByIdentity(null), [])
})

ok('the arranged head is up to twenty rows', () => {
  // Owner: "head may be up to 20". The sections are identity-based — who released it.
  assert.equal(VARIETY_TOP_N, 20)
  const GB = 1024 ** 3
  const pool = []
  for (let i = 0; i < 30; i++) {
    pool.push({
      title: `[G${i}] Show - 01 [1080p ${i % 2 ? 'x264' : 'AV1'}]`,
      parseObject: { release_group: `G${i}` },
      size: (i % 5 + 1) * 0.4 * GB
    })
  }
  // Nothing is dropped — arranging is not filtering — and the arranged region is the head.
  const out = arrangeLadder(pool)
  assert.equal(out.length, pool.length)
  assert.equal(new Set(out.slice(0, 20).map((r) => r.title)).size, 20)
})

ok('the ladder claims in section order, and never twice', () => {
  const GB = 1024 ** 3
  const mk = (group, title, extra = {}) => ({
    title: `[${group}] ${title}`,
    parseObject: { release_group: group },
    size: 1.4 * GB,
    ...extra
  })
  // Ranked order deliberately does *not* match ladder order, so passing is not an accident
  // of the pool already being in the right sequence.
  const pool = [
    mk('SubsPlease', 'Show - 04 (1080p)'),
    mk('Vodes', 'Show - 04 (BD 1080p x265)', { size: 3 * GB }),
    mk('Erai-raws', 'Show - 04 [1080p][HEVC]'),
    // SeaDex curates a fansub Blu-ray — a row that is also a section 3 and a section 4 row.
    mk('MTBB', 'Show S01 (BD 1080p)', { seadex: true, size: 8 * GB }),
    mk('Lulu', 'Show S01 (BD Remux 1080p AVC)', { size: 20 * GB }),
    mk('EMBER', 'Show - 04 [1080p][AV1]', { size: 400 * 1000 * 1000 }),
    mk('Commie', 'Show - 04 [720p]', { size: 700 * 1000 * 1000 }),
    mk('ASW', 'Show - 04 [1080p]'),
    mk('smol', 'Show S01 (BD 720p AV1)', { size: 500 * 1000 * 1000 }),
    mk('SubsPlease', 'Show - 04 (720p)', { size: 700 * 1000 * 1000 })
  ]
  const out = arrangeLadder(pool, { topN: 10, lastGroup: 'Erai-raws', curated: (r) => !!r.seadex })
  const seq = out.map((r) => `${r.parseObject.release_group}:${r.ladderSection}`)

  // Section order, and the overlaps resolving in favour of the earlier section.
  assert.equal(seq[0], 'Erai-raws:recent', seq.join(' '))
  assert.equal(seq[1], 'MTBB:seadex', seq.join(' '))
  // MTBB was also the best fansub and a Blu-ray encode. Having been claimed by SeaDex it is
  // gone from both later sections — the fansub slots hold the *next* fansubs down.
  const fansubs = out.filter((r) => r.ladderSection === 'fansub').map((r) => r.parseObject.release_group)
  assert.deepEqual(fansubs, ['Vodes', 'Commie', 'smol'], fansubs.join(','))
  // Section 4 still finds a remux; the Blu-ray encode slot is what SeaDex spent.
  const disc = out.filter((r) => r.ladderSection === 'disc').map((r) => r.parseObject.release_group)
  assert.deepEqual(disc, ['Lulu'], disc.join(','))
  // Erai-raws already claimed by section 1, so section 5 fills by role: the simulcast is the known group with the most
  // rows at the standard size (SubsPlease, two), the small re-encode the known group in the lowest band (EMBER, 400 MB).
  const rippers = out.filter((r) => r.ladderSection === 'ripper').map((r) => `${r.parseObject.release_group}:${r.ladderRole}`)
  assert.deepEqual(rippers, ['SubsPlease:simulcast', 'EMBER:small'], rippers.join(','))

  // Nothing is claimed twice, and nothing is dropped.
  assert.equal(out.length, pool.length)
  assert.equal(new Set(out).size, pool.length)
  // Section 6 carries no badge — the absence is the signal.
  assert.equal(out[out.length - 1].ladderSection, null)
})

ok('the ripper roles: simulcast, languages, small, only here (owner 2026-11-02), each a different group', () => {
  const MB = 1000 * 1000
  const mk = (group, title, size) => ({ title, parseObject: { release_group: group, episode_number: '04' }, size })
  const ranked = [
    mk('Anyone', '[Anyone] Show - 04 [1080p]', 1400 * MB),
    mk('VARYG', 'Show S01E04 1080p AMZN WEB-DL DDP2.0 H.264-VARYG', 1100 * MB),
    mk('ASW', '[ASW] Show - 04 [1080p HEVC x265 10Bit][AAC]', 350 * MB),
    mk('Erai-raws', '[Erai-raws] Show - 04 [1080p CR WEB-DL AVC AAC][MultiSub][ABCD1234]', 1400 * MB),
    mk('SubsPlease', '[SubsPlease] Show - 04 (1080p) [ABCD1234].mkv', 1400 * MB),
    mk('SubsPlease', '[SubsPlease] Show - 04 (720p) [ABCD1234].mkv', 700 * MB)
  ]
  const out = arrangeLadder(ranked, { topN: 10, fansubSlots: 0, bdLead: 0 })
  const roles = out.filter((r) => r.ladderSection === 'ripper').map((r) => `${r.parseObject.release_group}:${r.ladderRole}`)
  assert.deepEqual(roles, ['SubsPlease:simulcast', 'Erai-raws:languages', 'ASW:small', 'VARYG:only here'], roles.join(','))
  assert.equal(out.length, ranked.length, 'nothing dropped')
})

ok('no group name decides a ripper role: an unlisted group with the most languages takes that role', () => {
  const mk = (group, title) => ({ title, parseObject: { release_group: group }, size: 1400 * 1000 * 1000 })
  const out = arrangeLadder([
    mk('Quillrip', '[Quillrip] Show - 04 [1080p][ENG][POR-BR][SPA-LA][GER]'),
    mk('Erai-raws', '[Erai-raws] Show - 04 [1080p]'),
    mk('Someone', '[Someone] Show - 04 [1080p]')
  ], { topN: 5, fansubSlots: 0, bdLead: 0 })
  const roles = Object.fromEntries(out.filter((r) => r.ladderSection === 'ripper').map((r) => [r.ladderRole, r.parseObject.release_group]))
  assert.deepEqual(roles, { simulcast: 'Erai-raws', languages: 'Quillrip' })
})

ok('a dub-only or hardsubbed row takes no ripper role, unless the viewer wants dubbed audio', () => {
  const mk = (group, title) => ({ title, parseObject: { release_group: group }, size: 1.4e9 })
  const rows = () => [
    mk('Yameii', '[Yameii] Show - 04 [English Dub] [CR WEB-DL 1080p]'),
    mk('Erai-raws', '[Erai-raws] Show - 04 [1080p][HardSub]'),
    mk('Someone', '[Someone] Show - 04 [1080p]')
  ]
  assert.deepEqual(arrangeLadder(rows(), { topN: 5, fansubSlots: 0 }).filter((r) => r.ladderSection === 'ripper'), [])
  const dub = arrangeLadder(rows(), { topN: 5, fansubSlots: 0, audioLanguage: 'eng' }).filter((r) => r.ladderSection === 'ripper')
  assert.deepEqual(dub.map((r) => r.parseObject.release_group), ['Yameii'])
  // A fansub's dub (Golumpa is on the fansub list) is not a known group's release: it takes no ripper role (owner 2026-11-03).
  const fansubDub = [mk('Golumpa', '[Golumpa] Show - 04 [English Dub] [FuniDub 1080p x264 AAC]'), mk('Someone', '[Someone] Show - 04 [1080p]')]
  assert.deepEqual(arrangeLadder(fansubDub, { topN: 5, fansubSlots: 0, audioLanguage: 'eng' }).filter((r) => r.ladderSection === 'ripper'), [])
})

ok('a ripper role nothing fits leaves its slot to the rest of the list', () => {
  const mk = (group, title, size) => ({ title, parseObject: { release_group: group }, size })
  const out = arrangeLadder([
    mk('Someone', '[Someone] Show - 04 [1080p]', 1.4e9),
    mk('SubsPlease', '[SubsPlease] Show - 04 (1080p)', 1.4e9),
    mk('Anyone', '[Anyone] Show - 04 [1080p]', 300e6)
  ], { topN: 5 })
  assert.deepEqual(out.filter((r) => r.ladderSection === 'ripper').map((r) => r.parseObject.release_group), ['SubsPlease'])
  assert.deepEqual(out.slice(1).map((r) => r.parseObject.release_group), ['Someone', 'Anyone'], 'a small no-standing release is not "small"')
})

ok('a learned HorribleSubs preference claims a SubsPlease row as recent', () => {
  // arrangeLadder is a no-op below 3 rows — the head is not worth rearranging then.
  const mk = (group) => ({ title: `[${group}] Show - 04 [1080p]`, parseObject: { release_group: group }, size: 1400 * 1000 * 1000 })
  const out = arrangeLadder([mk('Other'), mk('SubsPlease'), mk('Filler')], { topN: 3, lastGroup: 'HorribleSubs' })
  assert.equal(out[0].parseObject.release_group, 'SubsPlease')
  assert.equal(out[0].ladderSection, 'recent')
})

ok('a stale section tag never survives a re-arrangement', () => {
  // These rows outlive one call — the modal re-sorts on every settings change — so a badge
  // naming a section that no longer claimed the row would be a confident lie.
  const mk = (group) => ({ title: `[${group}] Show - 04 [1080p]`, parseObject: { release_group: group }, size: 1400 * 1000 * 1000 })
  const rows = [mk('Erai-raws'), mk('Alpha'), mk('Beta')]
  arrangeLadder(rows, { topN: 3, lastGroup: 'Erai-raws' })
  assert.equal(rows[0].ladderSection, 'recent')
  arrangeLadder(rows, { topN: 3 })
  assert.notEqual(rows[0].ladderSection, 'recent')
})

await okAsync('the frozen .org archive is no longer a route anywhere', async () => {
  // Anime Tosho NEW imported the whole original archive; the extra `.org`-only rows were
  // AniDB mis-tags. No year gate, no archive host, no archive route remain.
  const parse = await import('../../../../electron/src/main/seasonal/animetoshoParse.js')
  const hosts = await import('./animetoshoHosts.js')
  assert.equal(parse.archiveWorthAsking, undefined)
  assert.equal(parse.ORG_ARCHIVE_MAX_YEAR, undefined)
  assert.equal(hosts.ANIMETOSHO_ARCHIVE_FEED, undefined)
})

ok('a title search is read for the anime id, not for its rows', () => {
  // The flat `?q=` endpoint has no `ddl_mirrors` field, so its rows cap at trust level 1
  // and AutoGrab refuses every one of them as `not_trusted` — measured live, 0 of 19, 0 of
  // 75 and 0 of 18 rows were eligible. They do all name the anime, so the search is used to
  // learn the id and the v1 path answers properly: the same three searches then returned
  // 13/19, 88/90 and 0/28 eligible, the last being an old film with nothing archived.
  const rows = [
    { anidbAid: 17617 }, { anidbAid: 17617 }, { anidbAid: 17617 },
    { anidbAid: 18886 }, { anidbAid: 18886 }
  ]
  assert.equal(dominantAid(rows), 17617, 'the majority id is the show the query meant')
  // A sequel sharing the name is the common two-id case and must not win on tie-break order.
  assert.equal(dominantAid([{ anidbAid: 18886 }, { anidbAid: 17617 }, { anidbAid: 17617 }]), 17617)
  assert.equal(dominantAid([]), null)
  assert.equal(dominantAid([{ title: 'no ids here' }]), null)
  assert.equal(dominantAid(null), null)
  // Garbage must not be mistaken for an id, or the pivot would fetch nonsense.
  assert.equal(dominantAid([{ anidbAid: 0 }, { anidbAid: -3 }, { anidbAid: NaN }]), null)

  // A single row is one uploader's opinion. Searching "BanG Dream! Episode of Roselia I"
  // returns exactly one row, and it names a different entry in the franchise — pivoting on
  // that pulls a whole series of releases for the wrong work, which is worse than not
  // pivoting at all, since declining just falls back to the flat rows.
  assert.equal(dominantAid([{ anidbAid: 12262 }]), null, 'one row is not a consensus')
  assert.equal(dominantAid([{ anidbAid: 12262 }, { anidbAid: 12262 }]), 12262)
  // A franchise title matching several seasons evenly has no single answer, so it declines
  // rather than picking one on a plurality.
  assert.equal(dominantAid([{ anidbAid: 1 }, { anidbAid: 1 }, { anidbAid: 2 }, { anidbAid: 2 }]), null)
})

ok('a published AnimeTosho mirror ranks a row but never clears the trust gate by itself', () => {
  // Under `untrustedDownloads: 'never'` AutoGrab refuses untrusted releases outright (by default it takes them last, below).
  // A mirror is no screening: Anime Tosho keeps mirroring torrents nyaa deleted, so a mirrored row is trusted only through its
  // listing (nyaa still has it, its files are safe: listedTrust.js), never on its trust level.
  const target = { anilistId: 1, enabled: true, nextEpisode: 5, latestAired: 12, titles: ['Show'] }
  const settings = { allowUntrustedDownloads: false, untrustedDownloads: 'never', allowRemake: true, resolution: '' }
  const parsed = { episodeNumber: 5, releaseGroup: 'Judas', videoResolution: '1080p' }
  const row = (extra) => mapAnimetoshoRow({ title: '[Judas] Show - 05 [1080p]', info_hash: 'AA', ...extra })

  const mirrored = row({ ddl_mirrors: [{ provider: 'gofile', url: 'https://gofile.io/x' }] })
  assert.equal(mirrored.trustLevel, 3)
  assert.equal(mirrored.trusted, false)
  assert.equal(acceptCandidate(mirrored, parsed, target, settings, {}).reason, 'not_trusted', 'mirrors + no nyaa listing + strict settings')
  // With the nyaa listing it came from, the gate admits it for the delivery walk to prove.
  assert.equal(acceptCandidate(row({ ddl_mirrors: [{ provider: 'gofile', url: 'https://gofile.io/x' }], source: 'nyaa', nyaa_id: 5 }),
    parsed, target, settings, {}).ok, true)
  assert.equal(acceptCandidate({ title: 'x', infoHash: 'DD', trusted: true }, parsed, target, settings, {}).ok, true)

  // `status: complete` is not the same claim: matched by hash over 403 releases, mirrors
  // are a strict subset of complete — 163 complete releases published nothing at all.
  assert.equal(acceptCandidate(row({ status: 'complete' }), parsed, target, settings, {}).reason, 'not_trusted')
  assert.equal(acceptCandidate(row({}), parsed, target, settings, {}).reason, 'not_trusted')

  // Both existing escape hatches still open the gate.
  assert.equal(acceptCandidate(row({}), parsed, target, { ...settings, allowUntrustedDownloads: true }, {}).ok, true)
  assert.equal(acceptCandidate(row({}), parsed, target, { ...settings, perShow: { 1: { allowUntrusted: true } } }, {}).ok, true)

  // The requirement is about automatic AutoGrab of a live show. A finished one has no
  // trusted release to prefer — Nyaa's badge goes with the uploader and AnimeTosho prunes
  // its mirrors — so enforcing it there refuses everything instead of refusing the risky
  // things. Bubble, a 2022 film, is 0/28 mirrored.
  assert.equal(acceptCandidate(row({}), parsed, { ...target, airing: false }, settings, {}).ok, true)
  assert.equal(acceptCandidate(row({}), parsed, { ...target, airing: true }, settings, {}).reason, 'not_trusted')
  // Context-menu / library download: user asked by hand, so untrusted is allowed even on
  // an airing show. Size preference still steers those picks; trust does not hard-gate them.
  assert.equal(acceptCandidate(row({}), parsed, { ...target, airing: true, userInitiated: true }, settings, {}).ok, true)
  // Unclassified stays strict: every automatic AutoGrab target states airing, so a missing
  // value means some other caller, and the safe reading for a gate is the refusing one.
  assert.equal(acceptCandidate(row({}), parsed, target, settings, {}).reason, 'not_trusted')
  // By default (refusal audit N3) the mirrored row is still untrusted: taken only after every trusted release.
  assert.deepEqual(acceptCandidate(row({}), parsed, { ...target, airing: true }, { ...settings, untrustedDownloads: undefined }, {}),
    { ok: true, untrustedLast: true })
})

await okAsync('a finished show stays grabbable for the local day its finale aired', async () => {
  // Local noon, so "same day" tests cannot pass or fail by accident on a UTC boundary.
  const now = new Date(2026, 7, 1, 12, 0, 0).getTime()
  const at = (d) => Math.floor(d.getTime() / 1000)
  const sched = (date) => ({ airingSchedule: { nodes: [{ episode: 12, airingAt: at(date) }] } })
  const today = (h, m = 0) => new Date(2026, 7, 1, h, m, 0)

  assert.equal(isAiringOrJustFinished({ status: 'RELEASING' }, now), true)
  assert.equal(isAiringOrJustFinished({ status: 'FINISHED', nextAiringEpisode: { episode: 5 } }, now), true)
  assert.equal(isAiringOrJustFinished({ status: 'NOT_YET_RELEASED' }, now), false)
  assert.equal(isAiringOrJustFinished({ status: 'CANCELLED' }, now), false)
  assert.equal(isAiringOrJustFinished(null, now), false)

  // The whole local day counts, not "from the airing instant" — a sweep at 12:00 must still
  // grab an episode that aired at 02:00 the same morning.
  assert.equal(airingWindowState({ status: 'FINISHED', ...sched(today(2)) }, now), 'grace', 'aired earlier today')
  // Later the same day is not "just finished" at all — the episode has yet to air, so the
  // show is still running whatever `status` claims.
  assert.equal(airingWindowState({ status: 'FINISHED', ...sched(today(23)) }, now), 'airing', 'airs later today')
  // Yesterday is over. The old rule kept a flat week; the day AniList records is the rule now.
  assert.equal(airingWindowState({ status: 'FINISHED', ...sched(new Date(2026, 6, 31, 23, 59)) }, now), 'closed')
  assert.equal(airingWindowState({ status: 'FINISHED', ...sched(new Date(2026, 7, 2, 0, 1)) }, now), 'airing', 'a future node keeps it airing')

  /**
   * `endDate` carries a finished show, because the lean bulk list query has no
   * `airingSchedule` and `resolveMediaPool` only hydrates nodes for releasing shows. Keying
   * on nodes alone would leave every finished show permanently closed.
   */
  assert.equal(airingWindowState({ status: 'FINISHED', endDate: { year: 2026, month: 8, day: 1 } }, now), 'grace')
  assert.equal(airingWindowState({ status: 'FINISHED', endDate: { year: 2026, month: 7, day: 31 } }, now), 'closed')
  // Bubble: a film from 2022 — nothing airing, nothing pending.
  assert.equal(airingWindowState({ status: 'FINISHED', endDate: { year: 2022, month: 5, day: 13 } }, now), 'closed')
  // A show with neither signal cannot be placed, so it stays out of unattended scope.
  assert.equal(airingWindowState({ status: 'FINISHED' }, now), 'closed')
})

await okAsync('ranking a pool never records a group — only taking a release does', async () => {
  const { lastGroupFor, clearGroup } = await import('./groupAffinity.js')
  const { pickAcceptableRelease } = await import('./pick.js')
  const id = 90210
  clearGroup(id)

  const target = tgt({ anilistId: id, nextEpisode: 1, latestAired: 12, titles: ['Some Show'], groupScope: 'modal' })
  const items = [{
    title: '[Erai-raws] Some Show - 01 [1080p][Multiple Subtitle]',
    infoHash: 'a'.repeat(40),
    link: 'magnet:?xt=urn:btih:' + 'a'.repeat(40),
    seeders: 50,
    trusted: true,
    kind: 'torrent',
    size: '1.4 GiB'
  }]
  const result = await pickAcceptableRelease(items, target, {
    allowUntrustedDownloads: true,
    allowRemake: true,
    resolution: '',
    groups: [],
    blacklistGroups: []
  }, {})

  /**
   * The modal runs this picker only to discard the result. While it also wrote the last-used
   * group, merely opening a search changed the group for that show — and once that store was
   * shared, an idle search steered unattended grabbing too. The write belongs where a release
   * is actually taken: play/queue in the modal, a successful enqueue in the client.
   */
  // Non-vacuous: the picker must actually have crowned this release, since "no winner" would
  // trivially write nothing and the test would pass while proving nothing.
  assert.equal(result.ok, true, 'precondition: the picker crowned a winner')
  assert.equal(result.event?.group, 'Erai-raws', 'precondition: it knows the group')
  assert.equal(lastGroupFor(id), null, 'ranking a pool must not record a group')
  clearGroup(id)
})

await okAsync('configured groups are per mission, the last-used group is shared', async () => {
  const { rememberGroup, clearGroup } = await import('./groupAffinity.js')
  const settings = {
    perShow: {
      1: { preferredGroup: 'SubsPlease', autoGrabGroup: 'Erai-raws' },
      2: { preferredGroup: 'SubsPlease' },
      3: { autoGrabGroup: 'Judas' }
    }
  }
  const t = (id, scope) => ({ anilistId: id, groupScope: scope })
  for (const id of [1, 2, 3, 42, 99]) clearGroup(id)

  // Pinned preferences stay separate: a group chosen for browsing is not a statement about
  // what should run unattended, and vice versa.
  assert.equal(configuredGroup(t(1, 'autograb'), settings), 'Erai-raws')
  assert.equal(configuredGroup(t(1, 'modal'), settings), 'SubsPlease')
  // Unset scope reads as the modal — every unattended target states its scope explicitly.
  assert.equal(configuredGroup(t(1, undefined), settings), 'SubsPlease')

  // A group already on the target is a run-level lock and outranks any stored setting.
  assert.equal(configuredGroup({ anilistId: 1, groupScope: 'autograb', preferredGroup: 'ASW' }, settings), 'ASW')

  /**
   * The *last-used* group is shared. However a release was actually taken — clicked in the
   * modal or grabbed overnight — that is the group the show is being watched in, and both
   * sides follow it. Two separate memories let the halves drift onto different groups for
   * one season, which is the mismatch the preference exists to prevent.
   */
  rememberGroup(42, 'Judas', 5)
  assert.equal(configuredGroup(t(42, 'autograb'), settings), 'Judas')
  assert.equal(configuredGroup(t(42, 'modal'), settings), 'Judas')

  // A pinned group still outranks it — that was a deliberate choice, this is a record.
  rememberGroup(2, 'Erai-raws', 5)
  assert.equal(configuredGroup(t(2, 'modal'), settings), 'SubsPlease')
  // …and where this mission has nothing pinned, the shared record carries.
  assert.equal(configuredGroup(t(2, 'autograb'), settings), 'Erai-raws')

  assert.equal(configuredGroup(t(99, 'autograb'), settings), '')
  assert.equal(configuredGroup({}, {}), '')
  for (const id of [2, 42]) clearGroup(id)
})

ok('the grid hydrates finished shows only for windows their run overlaps', () => {
  // Without on-demand hydration a finished show has no schedule nodes at all and vanishes
  // from every day of the grid, including the historical day its finale aired. Hydrating
  // the whole completed backlog on every render is the other failure — this is the filter.
  const day = (y, m, d) => new Date(y, m - 1, d).getTime()
  const show = { status: 'FINISHED', startDate: { year: 2023, month: 10, day: 1 }, endDate: { year: 2023, month: 12, day: 20 } }

  assert.equal(finishedCouldAirIn(show, day(2023, 11, 5), day(2023, 11, 6)), true, 'mid-run day')
  assert.equal(finishedCouldAirIn(show, day(2023, 12, 20), day(2023, 12, 21)), true, 'the finale day itself')
  assert.equal(finishedCouldAirIn(show, day(2024, 3, 1), day(2024, 3, 2)), false, 'after it ended')
  assert.equal(finishedCouldAirIn(show, day(2023, 1, 1), day(2023, 1, 2)), false, 'before it began')

  // Only finished shows take this path; releasing ones are hydrated by the existing rule.
  assert.equal(finishedCouldAirIn({ ...show, status: 'RELEASING' }, day(2023, 11, 5), day(2023, 11, 6)), false)

  // Partial dates must round outward, or a real entry is excluded. A year-only start read as
  // December would place the show after a November window and drop it.
  const yearOnly = { status: 'FINISHED', startDate: { year: 2023 }, endDate: { year: 2023 } }
  assert.equal(finishedCouldAirIn(yearOnly, day(2023, 11, 5), day(2023, 11, 6)), true)
  // A year-only end read as 1 December would close before a late-December window.
  assert.equal(finishedCouldAirIn(yearOnly, day(2023, 12, 30), day(2023, 12, 31)), true)

  assert.equal(finishedCouldAirIn({ status: 'FINISHED' }, day(2023, 11, 5), day(2023, 11, 6)), false, 'no dates to place it')
  assert.equal(finishedCouldAirIn(null, day(2023, 11, 5), day(2023, 11, 6)), false)
  assert.equal(finishedCouldAirIn(show, NaN, NaN), false, 'no window means no decision')
})

ok('merging keeps the highest trust, whichever route found the release', () => {
  // Measured across 403 releases matched by hash: every mirrored release also reports
  // `status: complete`, but 163 complete releases published nothing. Mirrors are a strict
  // subset, so only the endpoint that reports them can establish trust — and only
  // `/json/v1/*` does. Merging a flat row over a v1 row must not erase that.
  const rich = { infoHash: 'aa', kind: 'torrent', trustLevel: 3, trusted: true, seeders: 4 }
  const flat = { infoHash: 'aa', kind: 'torrent', trustLevel: 1, trusted: false, seeders: 9 }
  for (const [a, b] of [[rich, flat], [flat, rich]]) {
    const [merged] = mergeByHash([a], [b])
    assert.equal(merged.trustLevel, 3, 'highest level survives in either merge order')
    assert.equal(merged.trusted, true)
    assert.equal(merged.seeders, 9)
  }
  // A release nobody vouched for stays untrusted no matter how many routes returned it.
  const [plain] = mergeByHash([{ infoHash: 'bb', kind: 'torrent' }], [{ infoHash: 'bb', kind: 'torrent' }])
  assert.equal(plain.trustLevel, 0)
  assert.equal(plain.trusted, false)

  const [roles] = mergeByHash(
    [{ infoHash: 'ee', kind: 'torrent', queryRoles: ['or_bare'], seeders: 202 }],
    [{ infoHash: 'ee', kind: 'torrent', queryRoles: ['or_pack'], seeders: 202 }]
  )
  assert.deepEqual([...roles.queryRoles].sort(), ['or_bare', 'or_pack'])
})

ok('merging prefers an HTTP .torrent link over a magnet', () => {
  const http = {
    infoHash: 'cc',
    kind: 'torrent',
    link: 'https://nyaa.si/download/123.torrent',
    host: 'nyaa',
    seeders: 2
  }
  const magnet = {
    infoHash: 'cc',
    kind: 'torrent',
    link: 'magnet:?xt=urn:btih:' + 'c'.repeat(40),
    host: 'animetosho',
    seeders: 40
  }
  for (const [a, b] of [[http, magnet], [magnet, http]]) {
    const [merged] = mergeByHash([a], [b])
    assert.ok(/^https?:\/\//i.test(merged.link), merged.link)
    assert.ok(/\.torrent/i.test(merged.link), merged.link)
    // Nyaa's live count wins over AT's cached (or any non-Nyaa) figure.
    assert.equal(merged.seeders, 2)
  }
})

ok('merging prefers live Nyaa seeders over AnimeTosho cache', () => {
  const nyaa = {
    infoHash: 'dd',
    kind: 'torrent',
    host: 'nyaa',
    link: 'https://nyaa.si/download/1552362.torrent',
    seeders: 0
  }
  const at = {
    infoHash: 'dd',
    kind: 'torrent',
    host: 'animetosho',
    link: 'magnet:?xt=urn:btih:' + 'd'.repeat(40),
    seeders: 198
  }
  for (const [a, b] of [[nyaa, at], [at, nyaa]]) {
    const [merged] = mergeByHash([a], [b])
    assert.equal(merged.seeders, 0, 'explicit Nyaa 0 must beat AT 198')
  }
  // AT-only unmeasured + Nyaa measured
  const [m2] = mergeByHash(
    [{ ...at, seeders: null }],
    [{ ...nyaa, seeders: 3 }]
  )
  assert.equal(m2.seeders, 3)
})

ok('AnimeTosho mapper leaves seeders unmeasured', () => {
  const mapped = mapAnimetoshoRow({
    title: 'Show - 01',
    info_hash: 'AABB',
    seeders: 198,
    seeders_count: 50,
    magnet: 'magnet:?xt=urn:btih:' + 'a'.repeat(40)
  })
  assert.equal(mapped.seeders, null)
  assert.equal(mapped.host, 'animetosho')
})

ok('merging keeps Torrentio scraped seeders unless Nyaa is present', () => {
  const torrentio = {
    infoHash: 'ee',
    kind: 'torrent',
    host: 'torrentio',
    link: 'magnet:?xt=urn:btih:' + 'e'.repeat(40),
    seeders: 42
  }
  const seadex = {
    infoHash: 'ee',
    kind: 'torrent',
    host: 'seadex',
    seadex: true,
    link: 'magnet:?xt=urn:btih:' + 'e'.repeat(40),
    seeders: null
  }
  const [tioOnly] = mergeByHash([torrentio], [seadex])
  assert.equal(tioOnly.seeders, 42, 'Torrentio scrape survives SeaDex null')
  assert.equal(tioOnly.seadex, true)

  const nyaa = {
    infoHash: 'ee',
    kind: 'torrent',
    host: 'nyaa',
    link: 'https://nyaa.si/download/1.torrent',
    seeders: 3
  }
  const [withNyaa] = mergeByHash([torrentio], [nyaa])
  assert.equal(withNyaa.seeders, 3, 'Nyaa live count replaces Torrentio scrape')
})

ok('AnimeTosho mapper prefers a .torrent URL when the index exposes one', () => {
  const withMirror = mapAnimetoshoRow({
    title: 'Show - 03',
    info_hash: 'dd',
    magnet: 'magnet:?xt=urn:btih:' + 'd'.repeat(40),
    ddl_mirrors: [{ provider: 'storage', url: 'https://animetosho.xyz/storage/dd.torrent', label: 'Torrent' }]
  })
  assert.equal(withMirror.link, 'https://animetosho.xyz/storage/dd.torrent')
  const magnetOnly = mapAnimetoshoRow({
    title: 'Show - 03',
    info_hash: 'ee',
    magnet: 'magnet:?xt=urn:btih:' + 'e'.repeat(40)
  })
  assert.ok(/^magnet:/i.test(magnetOnly.link), magnetOnly.link)
})

ok('Usenet is download-ready only with a client or NNTP provider', () => {
  assert.equal(usenetDownloadReady({ enabled: false }), false)
  assert.equal(usenetDownloadReady({ enabled: true, aninzb: true }), false)
  assert.equal(usenetDownloadReady({ enabled: true, clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'k' }), true)
  assert.equal(usenetDownloadReady({ enabled: true, provider: { host: 'news.example', user: 'u' } }), true)
  assert.equal(usenetDownloadReady({ enabled: true, provider: { host: 'news.example' } }), false)
})

ok('trust level 3 means a published copy, not a processed torrent', () => {
  const mirrored = { ddl_mirrors: [{ provider: 'gofile', url: 'https://gofile.io/x', label: 'GoFile' }] }
  assert.equal(animetoshoTrustLevel(mirrored), 3)
  // A Usenet entry is not a re-hosted copy — `nzbUrl` already carries it, and counting it
  // here would have made every Usenet-indexed row look archived.
  assert.equal(animetoshoTrustLevel({ ddl_mirrors: [{ provider: 'usenet', url: 'https://x/nzb' }] }), 0)

  // `status: complete` says AnimeTosho processed the torrent, not that it published one.
  // The endpoints disagree outright — Death Note reports 33/75 rows complete on the flat
  // API while zero of its 100 v1 rows carry a mirror — so it cannot mean the same thing.
  assert.equal(animetoshoTrustLevel({ status: 'complete' }), 1)
  assert.equal(animetoshoTrustLevel({ metadata_fetched: true }), 1)
  assert.equal(animetoshoTrustLevel({ nekobt_id: 42 }), 1)
  assert.equal(animetoshoTrustLevel({ trusted: true }), 2)
  assert.equal(animetoshoTrustLevel({}), 0)

  // The boolean is the tracker's badge only: a mirror ranks a row, the listing check (listedTrust.js) trusts it.
  assert.equal(mapAnimetoshoRow({ title: 'A', info_hash: 'AA', status: 'complete' }).trusted, false)
  assert.equal(mapAnimetoshoRow({ title: 'A', info_hash: 'AA', ...mirrored }).trusted, false)
  assert.equal(mapAnimetoshoRow({ title: 'A', info_hash: 'AA', trusted: true }).trusted, true)
})

ok('a series-wide response marks only the rows the index tied to the episode', () => {
  const rows = [
    { title: 'ep 7 by eid', anidbEid: 700, anidbEpisodeNumber: 7 },
    { title: 'ep 3 by eid', anidbEid: 300, anidbEpisodeNumber: 3 },
    { title: 'batch', anidbEid: undefined, anidbEpisodeNumber: undefined, isBatch: true }
  ]
  const byEid = markEpisodeAddressed(rows, { anidbEid: 700 }, 7)
  assert.deepEqual(byEid.map((r) => !!r.episodeAddressed), [true, false, false])

  // With no eid to go on, AniDB's own absolute episode number still identifies the row.
  // This is the free half of eid recovery: no extra request, the response is already here.
  const byNumber = markEpisodeAddressed(rows, {}, 7)
  assert.deepEqual(byNumber.map((r) => !!r.episodeAddressed), [true, false, false])

  // A batch reports a null episode number precisely because it spans several, so it can
  // never be marked — it has to earn acceptance through the ordinary pack rules.
  assert.equal(markEpisodeAddressed(rows, {}, 7)[2].episodeAddressed, undefined)
  // Nothing to match on leaves the rows untouched rather than marking them all.
  assert.deepEqual(markEpisodeAddressed(rows, {}, NaN).map((r) => !!r.episodeAddressed), [false, false, false])
})

ok('the flat API date becomes something Date.parse accepts', () => {
  // `/json/v1/*` sends ISO, the flat `?q=`/`?eid=` API sends Unix seconds. Stringifying
  // the latter produced "1754063323", which `new Date()` rejects — so every flat-API row
  // reached the comparator with an unusable date and lost the recency gate silently.
  const flat = mapAnimetoshoRow({ title: 'Show - 01', info_hash: 'AA', timestamp: 1754063323 })
  assert.ok(Number.isFinite(Date.parse(flat.pubDate)), `unparseable: ${flat.pubDate}`)
  assert.equal(flat.pubDate, new Date(1754063323 * 1000).toISOString())
  const iso = mapAnimetoshoRow({ title: 'Show - 01', info_hash: 'AA', date_added: '2026-08-01T15:48:43Z' })
  assert.equal(iso.pubDate, '2026-08-01T15:48:43Z')
})

ok('v1 rows carry stated metadata, and state nothing when they do not know it', () => {
  const v1 = mapAnimetoshoRow({
    id: 625793,
    title: '[Judas] Neko to Ryuu - S01E06 [1080p]',
    info_hash: 'CCDD',
    release_group: 'Judas',
    resolution: '1080p',
    is_batch: false,
    size_bytes: 1234,
    urls: { view: 'https://animetosho.xyz/view/625793' },
    series: { anidb_aid: 19172, anidb_eid: 313936, episode_number: 6 }
  })
  assert.equal(v1.releaseGroup, 'Judas')
  assert.equal(v1.videoResolution, '1080p')
  assert.equal(v1.isBatch, false)
  assert.equal(v1.anidbEid, 313936)
  assert.equal(v1.anidbAid, 19172)
  assert.equal(v1.anidbEpisodeNumber, 6)
  assert.equal(v1.toshoUrl, 'https://animetosho.xyz/view/625793')

  // A row with no stated group must omit the key rather than set it empty: `mergeByHash`
  // spreads the later row over the earlier one, so an empty string would erase a good
  // value carried by the same release fetched from the other endpoint.
  const bare = mapAnimetoshoRow({ title: 'Death Note TV Fansub Collection', info_hash: 'EEFF' })
  assert.equal('releaseGroup' in bare, false)
  assert.equal('videoResolution' in bare, false)
  const merged = { ...v1, ...bare }
  assert.equal(merged.releaseGroup, 'Judas')
})

ok('an indexer group beats the parse, but an absent one never clears it', () => {
  const parsed = { releaseGroup: 'Parsed', videoResolution: '720p', raw: { release_group: 'Parsed' } }
  const stated = applyIndexerMetadata(parsed, { releaseGroup: 'Judas', videoResolution: '1080p' })
  assert.equal(stated.releaseGroup, 'Judas')
  assert.equal(stated.videoResolution, '1080p')
  // The modal reads parseObject.release_group directly; a stale raw would show one group
  // on the card while the list ranked by another.
  assert.equal(stated.raw.release_group, 'Judas')

  const unknown = applyIndexerMetadata(parsed, { releaseGroup: '', videoResolution: '' })
  assert.equal(unknown.releaseGroup, 'Parsed', 'an unstated group must not blank the parsed one')
  assert.equal(applyIndexerMetadata(parsed, null).releaseGroup, 'Parsed')
  // Partial knowledge fills only what it knows.
  const half = applyIndexerMetadata(parsed, { releaseGroup: 'Judas' })
  assert.equal(half.videoResolution, '720p')
})

ok('official Remake titles are not meta nicknames', () => {
  assert.equal(isMetaSearchStem('Bokutachi no Remake'), false)
  assert.equal(isMetaSearchStem('Remake Our Life!'), false)
  assert.equal(isMetaSearchStem('Show Remake'), true)
  assert.equal(isMetaSearchStem('Urusei Yatsura Remake'), true)
})

ok('OR stem hygiene prefers Remake / Shomin / Bake / Utawarerumono', () => {
  const remake = pickTitlesForOr(
    createBaselineTitles(['Bokutachi no Remake', 'Remake Our Life!', 'bokurema']),
    10
  )
  assert.ok(remake.some((t) => /bokutachi|remake our life/i.test(t)), String(remake))
  assert.ok(!/^bokurema$/i.test(remake[0] || ''), `bokurema must not lead: ${String(remake)}`)

  // Spaced form leads; the glued twin rides along because Nyaa indexes it separately.
  const shomin = pickTitlesForOr(createBaselineTitles(['Shomin Sample', 'shominsample']), 10)
  assert.ok(/\s/.test(shomin[0] || '') && /shomin/i.test(shomin[0] || ''), String(shomin))
  assert.ok(shomin.some((t) => /^shominsample$/i.test(t)), String(shomin))

  const bake = pickTitlesForOr(
    createBaselineTitles(['Bakemonogatari', 'Monster Tale', 'Monogatari']),
    10
  )
  // The franchise crumb floods and is dropped; the English gloss is merely low value,
  // so it is ranked last rather than removed — it only loses if the budget binds.
  assert.ok(/bakemonogatari/i.test(bake[0] || ''), String(bake))
  assert.ok(!bake.some((t) => /^monogatari$/i.test(t)), String(bake))
  assert.ok(bake.findIndex((t) => /monster\s+tale/i.test(t)) > 0, String(bake))

  const uta = pickTitlesForOr(
    createBaselineTitles(['Utawarerumono', 'le chant des reves']),
    10
  )
  assert.equal(uta[0], 'Utawarerumono', String(uta))
  assert.ok(uta.findIndex((t) => /chant/i.test(t)) > 0, String(uta))
})

ok('single-file SeaDex fallback rejects other episodes for ep 1', () => {
  assert.equal(allowSingleFileEpisodeFallback(parseEpisodeField('2'), 1), false)
  assert.equal(allowSingleFileEpisodeFallback(parseEpisodeField('5'), 1), false)
  assert.equal(allowSingleFileEpisodeFallback(parseEpisodeField('1'), 1), true)
  assert.equal(allowSingleFileEpisodeFallback(parseEpisodeField(''), 1), true)
  assert.equal(allowSingleFileEpisodeFallback(parseEpisodeField(''), 2), false)
  assert.equal(allowSingleFileEpisodeFallback(parseEpisodeField('01-12'), 1), true)
  assert.equal(allowSingleFileEpisodeFallback(parseEpisodeField(''), 1, { movie: true }), true)
})

/**
 * @param {string} fileName
 */
function epFieldFromReleaseFile (fileName) {
  const sxe = String(fileName).match(/(?:^|[^A-Za-z0-9])S\d{1,2}E(\d{1,3})(?![0-9])/i)
  if (sxe) return parseEpisodeField(sxe[1])
  const dashed = String(fileName).match(/\s[-–]\s+(\d{1,3})(?!\.\d)(?:\s*[([.]|\s*$)/)
  if (dashed) return parseEpisodeField(dashed[1])
  return parseEpisodeField('')
}

console.log('regression corpus')
ok('meta nicknames (remake/reboot) lose to year scene titles', () => {
  assert.equal(isMetaSearchStem('Show Remake Season 2'), true)
  assert.equal(isMetaSearchStem('Show Reboot'), true)
  assert.equal(isMetaSearchStem('Show (2022) 2nd Season'), false)
  assert.equal(hasYearSearchTag('Show (2022)'), true)

  for (const row of META_VS_YEAR_CASES) {
    const { searchQueries, titles } = expandTitleVariants(row.inputTitles, {
      forSearch: row.inputTitles,
      seasonHint: row.seasonHint || undefined
    })
    for (const re of row.mustIncludeStem) {
      assert.ok(searchQueries.some((q) => re.test(q)), `${row.id}: stem ${re} in ${JSON.stringify(searchQueries)}`)
    }
    for (const re of row.mustNotIncludeStem) {
      assert.ok(!searchQueries.some((q) => re.test(q)), `${row.id}: forbidden ${re} in ${JSON.stringify(searchQueries)}`)
    }
    if (row.primaryMustInclude) {
      for (const re of row.primaryMustInclude) {
        assert.ok(re.test(searchQueries[0] || ''), `${row.id}: primary ${searchQueries[0]}`)
      }
    }
    for (const release of row.mustMatchRelease || []) {
      assert.equal(releaseMatchesTargetTitles(release, titles), true, `${row.id}: ${release}`)
    }
    if (row.episode && row.absoluteEpisode) {
      const qs = buildSearchQueries(
        tgt({
          nextEpisode: row.episode,
          seasonHint: row.seasonHint,
          absoluteEpisode: row.absoluteEpisode,
          searchQueries,
          titles,
          preferredGroup: undefined
        }),
        settings(),
        { maxQueries: 13 }
      )
      assert.ok(
        liveOrCovers(/./, qs, row.absoluteEpisode),
        `${row.id}: absolute ${row.absoluteEpisode} missing from ${JSON.stringify(qs.map((q) => q.q))}`
      )
      // Meta remake tokens must not appear as OR titles (year form is fine).
      assert.ok(
        !/\bRemake\b/.test(qs.map((q) => q.q).join(' ')),
        `${row.id}: meta Remake slipped in ${JSON.stringify(qs.map((q) => q.q))}`
      )
    }
  }
})

ok('absolute episode stays inside live cheap+expand queries', () => {
  for (const row of ABSOLUTE_EP_BUDGET_CASES) {
    const qs = buildSearchQueries(
      tgt({
        nextEpisode: row.episode,
        seasonHint: row.seasonHint,
        absoluteEpisode: row.absoluteEpisode,
        searchQueries: row.searchQueries,
        preferredGroup: undefined
      }),
      settings(),
      { maxQueries: 13 }
    )
    assert.ok(
      liveOrCovers(/./, qs, row.absoluteEpisode),
      `${row.id}: absolute ${row.absoluteEpisode} missing from ${JSON.stringify(qs.map((q) => q.q))}`
    )
  }
})

ok('ordinal Nth Season queries reach Erai-style titles', () => {
  for (const row of ORDINAL_SEASON_QUERY_CASES) {
    const { searchQueries, titles } = expandTitleVariants(row.alTitles, {
      forSearch: row.alTitles,
      seasonHint: row.seasonHint
    })
    assert.ok(
      searchQueries.some((q) => /\d+(?:st|nd|rd|th)\s+season/i.test(q) || /\bseason\s+\d+\b/i.test(q)),
      `${row.id}: ordinal stem missing from ${JSON.stringify(searchQueries)}`
    )
    const qs = buildSearchQueries(
      tgt({
        nextEpisode: row.episode,
        seasonHint: row.seasonHint,
        absoluteEpisode: row.absoluteEpisode,
        searchQueries,
        titles,
        preferredGroup: undefined
      }),
      settings(),
      { maxQueries: row.maxQueries || 4, bareStem: true }
    )
    for (const re of row.mustQuery) {
      assert.ok(
        liveOrCovers(re, qs, row.episode),
        `${row.id}: expected ${re} @ ep ${row.episode} in ${JSON.stringify(qs.map((q) => q.q))}`
      )
    }
  }
})

ok('SeaDex single-file fallback regression filenames', () => {
  for (const row of SEADEX_SINGLE_FILE_CASES) {
    const field = epFieldFromReleaseFile(row.file)
    const got = allowSingleFileEpisodeFallback(field, row.episode, { movie: !!row.movie })
    assert.equal(
      got,
      row.allow,
      `${row.file} ep${row.episode}: got ${got} want ${row.allow} field=${JSON.stringify(field)}`
    )
  }
})

ok('OR title hygiene ranks romance locale below the Konosuba nick', () => {
  const titles = createBaselineTitles([
    'Kono Subarashii Sekai ni Shukufuku wo!',
    'Konosuba',
    'Konosuba Sois béni monde',
    'Konosuba As Bençãos de Deus'
  ])
  const picked = pickTitlesForOr(titles, 6)
  assert.ok(picked.some((t) => /konosuba/i.test(t) && !/sois|benç|bencaos/i.test(t)), String(picked))
  // Locale glosses are precise phrases, not floods — demoted, not dropped. They must
  // never outrank a real title, and are the first to go when the budget truncates.
  const firstGloss = picked.findIndex((t) => /sois béni|bençãos|bencaos/i.test(t))
  const lastReal = picked.reduce((n, t, i) => (/sois béni|bençãos|bencaos/i.test(t) ? n : i), -1)
  if (firstGloss >= 0) assert.ok(firstGloss > lastReal, String(picked))
  assert.deepEqual(pickTitlesForOr(titles, 2).filter((t) => /sois|benç|bencaos/i.test(t)), [])
})

ok('Part 2 carries both cour and absolute numbering in one query', () => {
  const specs = buildBaselineOrSearchSpecs(
    tgt({
      displayTitle: 'SPY×FAMILY Part 2',
      titles: ['SPY×FAMILY Part 2', 'Spy x Family'],
      searchPriority: ['Spy x Family', 'SPY×FAMILY Part 2'],
      nextEpisode: 1,
      absoluteEpisode: 13,
      seasonHint: 1
    }),
    { maxTitles: 8, includeAbsolute: true }
  )
  // Everything after or_episode is escalation — requested only when the step before it
  // came back with nothing usable.
  assert.deepEqual(specs.map((s) => s.role), ['or_episode', 'or_episode_anchored', 'or_bare', 'or_pack'])
  // Part 2 releases number as either 01 or 13 — neither may cost an extra request.
  assert.deepEqual(orQueryEpisodeTokens(specs[0].q), ['01', 'S01E01', '13', 'S01E13'])
})

ok('sequel markers reject supersets that containment alone cannot', () => {
  // A sequel contains every token of its parent, so containment cannot separate them
  // and neither can the episode number when the sequel restarts at 1. The leftover
  // marker is the only signal: "Steins;Gate 0" carries a 0 the target never explains.
  const sg = ['Steins;Gate', 'steins;gate', 'steinsgate']
  assert.equal(
    releaseMatchesTargetTitles('[Chotto] Steins;Gate 0 - 05 [1080p]', sg, { wantedEpisodes: [5] }),
    false,
    'Steins;Gate 0 must not satisfy a Steins;Gate target'
  )
  assert.equal(
    releaseMatchesTargetTitles('[HorribleSubs] Steins;Gate - 05 [1080p]', sg, { wantedEpisodes: [5] }),
    true,
    'the show itself still matches'
  )
  // Without wanted episodes every "- 05" would look like a marker, so digits are
  // only judged when the caller supplies them.
  assert.equal(
    releaseMatchesTargetTitles('[Chotto] Steins;Gate 0 - 05 [1080p]', sg, {}),
    true,
    'digit markers are not judged blind'
  )
  // Word-shaped markers need no episode context.
  assert.equal(
    unaccountedSequelMarker('Ghost in the Shell Stand Alone Complex 2nd GIG - S01E04.mkv', ['Ghost in the Shell Stand Alone Complex']),
    'gig'
  )
  assert.equal(
    unaccountedSequelMarker('Ghost in the Shell Stand Alone Complex (2002) - S01E04.mkv', ['Ghost in the Shell Stand Alone Complex']),
    null
  )
  // `REVERSE` is Tegami Bachi's separately filed second season. It is not a decoration
  // on the season-one title, so a row carrying it cannot satisfy the 25-episode parent.
  assert.equal(
    unaccountedSequelMarker('Tegami Bachi (REVERSE) - Letter Bee - 26 (01)', ['Tegami Bachi', 'Tegami Bachi: Letter Bee', 'Letter Bee']),
    'reverse'
  )
  // Batch ranges are coverage, not markers.
  assert.equal(unaccountedSequelMarker('[Exiled-Destiny] Towanoquon Movie 1-6 [BD]', ['Towa no Quon'], [1]), null)
  assert.equal(unaccountedSequelMarker('[Erai-raws] Kokoro Connect - 01 ~ 13 [1080p]', ['Kokoro Connect'], [1]), null)
})

await okAsync('a parenthesized sequel name cannot resolve as the parent episode', async () => {
  const parent = tgt({
    nextEpisode: 1,
    latestAired: 25,
    seasonHint: 1,
    format: 'TV',
    titles: ['Tegami Bachi', 'Tegami Bachi: Letter Bee', 'Letter Bee']
  })
  const sequelRow = '[Deep] Tegami Bachi (REVERSE) - Letter Bee - 26 (01) [0CCC665A].mkv'
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(sequelRow), parent, { host: 'nyaa', releaseTitle: sequelRow })).ok,
    false
  )
})

await okAsync('a fan re-dub never satisfies the show it re-dubs', async () => {
  // "Hellsing Ultimate Abridged" is a fan comedy re-dub — a different work whose name is the
  // target's name plus one word, so containment matched it and nothing numeric could object.
  // Worse, it is ~0.1 GB/ep, so it won the mini/tiny download-size bands outright against a
  // real 14.8 GB encode: the further it is from the show, the more AutoGrab wanted it.
  const hellsing = ['Hellsing Ultimate', 'Hellsing OVA', 'HELLSING']
  const izu = '[izu] Hellsing Ultimate Abridged - Episodes 01-10 [YT-Rip 480p 720p 1080p x264 AAC Eng]'
  assert.equal(unaccountedDerivativeMarker(izu, hellsing), 'Abridged')
  // The title gate deliberately still says yes — it answers "does the release name this
  // show", and the re-dub does. Separating the two questions is what lets resolve give the
  // re-dub its own reason code instead of burying it in `no_match`, which is what the modal
  // reads to decide the row is worth showing.
  assert.equal(releaseMatchesTargetTitles(izu, hellsing, { wantedEpisodes: [3] }), true)
  const target = tgt({
    titles: hellsing,
    nextEpisode: 3,
    progress: 2,
    latestAired: 10,
    allowPackFallback: true,
    format: 'OVA'
  })
  const resolved = await resolveReleaseToTarget(await parseReleaseTitle(izu), target, { releaseTitle: izu })
  assert.equal(resolved.ok, false)
  // Its own code, not `no_match`: the modal shows these and a plain title miss stays hidden.
  assert.equal(resolved.reason, 'derivative_work')
  // The marker does not have to survive parsing. Anitomy hands the title gate a clean
  // "Minami-Ke" and keeps `[FANDUB]` as a tag, so the gate matched on the parsed spelling
  // and never saw it — resolve asks the whole row too.
  const bracketed = '[TaruCha Productions] Minami-Ke 01 [FANDUB]'
  const fandub = await resolveReleaseToTarget(
    await parseReleaseTitle(bracketed),
    tgt({ titles: ['Minami-ke'], nextEpisode: 1, latestAired: 13 }),
    { releaseTitle: bracketed }
  )
  assert.equal(fandub.ok, false, 'a bracket-tagged fandub is still not the show')
  assert.equal(fandub.reason, 'derivative_work')
  // …and the same row is accepted for a target that owns the word.
  const mashiro = '[Abridged Subs] Mashiro-Iro Symphony - 01 [720p h264 AAC]'
  const groupNamed = await resolveReleaseToTarget(
    await parseReleaseTitle(mashiro),
    tgt({ titles: ['Mashiro-iro Symphony'], nextEpisode: 1, latestAired: 12 }),
    { releaseTitle: mashiro }
  )
  assert.equal(groupNamed.ok, true, 'the Abridged Subs group release is an ordinary episode')
  // The real releases of the same show are untouched.
  for (const good of [
    '[ItachiUchiha] Hellsing Ultimate [BDRip 1080p][AV1 OPUS][Multi-Audio]',
    '[CBM] Hellsing Ultimate 1-10 Complete (Dual Audio) [BDRip-1080p-8bit-AC3]'
  ]) {
    assert.equal(releaseMatchesTargetTitles(good, hellsing, { wantedEpisodes: [3] }), true, good)
  }
  // Fan dubs of every spelling, and only behind fan/gag — "Dual Audio"/"Eng Dub" are the
  // real show, and so is an official redub.
  assert.equal(unaccountedDerivativeMarker('[TaruCha Productions] Minami-Ke 01 [FANDUB]', ['Minami-ke']), 'FANDUB')
  assert.equal(unaccountedDerivativeMarker('Sailor Moon S 90-93 Fandub', ['Sailor Moon S']), 'Fandub')
  assert.equal(unaccountedDerivativeMarker('Zetsuen no Tempest Episode 2 English Fan-Dub', ['Zetsuen no Tempest']), 'Fan-Dub')
  assert.equal(unaccountedDerivativeMarker('[Group] Some Show - 01 [Dual Audio][Eng Dub]', ['Some Show']), null)
  assert.equal(unaccountedDerivativeMarker('[Group] Some Show - 01 [English Redub]', ['Some Show']), null)
  // A *leading* bracket is the group. "Abridged Subs" is a real fansub group the coverage
  // audits count, and its Mashiro-Iro Symphony episode is an ordinary release.
  const abridgedSubs = '[Abridged Subs] Mashiro-Iro Symphony - 01 [720p h264 AAC]'
  assert.equal(unaccountedDerivativeMarker(abridgedSubs, ['Mashiro-Iro Symphony']), null)
  assert.equal(
    unaccountedDerivativeMarker('[Abridged] Panty and Stocking with Garterbelt - 01 [53F6FA13].mkv', ['Panty & Stocking with Garterbelt']),
    null
  )
  // A word cannot veto a show that owns it — the `ownWords` precedent. Someone tracking the
  // abridged series itself still gets its releases.
  assert.equal(unaccountedDerivativeMarker(izu, ['Hellsing Ultimate Abridged']), null)
  const ownTarget = tgt({ titles: ['Hellsing Ultimate Abridged'], nextEpisode: 3, latestAired: 10, allowPackFallback: true })
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(izu), ownTarget, { releaseTitle: izu })).ok,
    true,
    'someone tracking the abridged series still gets its releases'
  )
  // An *official* parody short is why `parody` is not in the vocabulary: this is a real
  // specials pack of the real show.
  assert.equal(
    unaccountedDerivativeMarker(
      'Kimi ga Nozomu Eien / Rumbling Gundam Parody + Ayu Mayu Gekijou / Theater Specials (1080p BD)',
      ['Kimi ga Nozomu Eien']
    ),
    null
  )
})

ok('one-word brand titles do not claim releases that merely contain the word', () => {
  // AniList's English title for the 1997 show is the bare word, so the one-word-brand
  // branch in titlesLooselyMatch accepts it as a token of any longer title.
  const berserk = ['Kenpuu Denki Berserk', 'Berserk', 'Kenfu Denki Berserk', 'Sword-Wind Chronicle Berserk']
  assert.equal(titlesLooselyMatch('Berserk', 'Boushoku no Berserk'), true, 'the branch itself is unchanged')
  assert.equal(
    unaccountedBrandContext('[SubsPlease] Boushoku no Berserk - 01 (1080p) [A1B2C3D4].mkv', berserk),
    'boushoku'
  )
  assert.equal(
    unaccountedBrandContext('[Judas] Berserk of Gluttony - S01E03 [1080p][HEVC x265 10bit].mkv', berserk),
    'gluttony',
    'the English rendering of the same construction'
  )
  assert.equal(
    releaseMatchesTargetTitles('[Erai-raws] Boushoku no Berserk - 05 [1080p][Multiple Subtitle].mkv', berserk, {}),
    false
  )
  // Real releases of the 1997 show keep matching, under both the brand and the full title.
  assert.equal(
    releaseMatchesTargetTitles('[ANThology] Berserk - 03 (BDRip 1440x1080 x264 FLAC) [DEADBEEF].mkv', berserk, {}),
    true
  )
  assert.equal(
    releaseMatchesTargetTitles('[Judas] Kenpuu Denki Berserk - 12 [BD 1080p].mkv', berserk, {}),
    true
  )

  // Same shape across the corpus: the brand is the possessed noun of another show's title.
  assert.equal(
    releaseMatchesTargetTitles('[SubsPlease] 29-sai Dokushin Chuuken Boukensha no Nichijou (01-12) (1080p) [Batch]', ['Nichijou', 'Nichijou - My Ordinary Life'], {}),
    false
  )
  assert.equal(
    releaseMatchesTargetTitles('[Anime Land] Misaki no Mayoiga (BDRip 1080p HEVC QAAC) [83C36778].mkv', ['Mayoiga'], {}),
    false
  )
  assert.equal(
    releaseMatchesTargetTitles('[ToonsHub] Harmony of Mille-Feuille S01E01 1080p AMZN WEB-DL DDP2.0 H.264', ['Harmony', 'Project Itoh'], {}),
    false
  )

  // Evidence has to be bound to the brand by title grammar. Source tags, uploader handles
  // and foreign-language leaders are unaccounted words too, and taking those costs -1335.
  assert.equal(
    unaccountedBrandContext('Gunbuster 2 ~Diebuster~ 01-06 FULL DVDRip X.264 AC3 Sub.ENG - ETB', ['Top wo Nerae 2! DIEBUSTER', 'Gunbuster 2', 'DieBuster']),
    null
  )
  assert.equal(
    unaccountedBrandContext('Миг за мигом / Kokkoku [01x01-06 из 12] (2018) BDRip 1080p | AniPlague', ['Kokkoku', 'KOKKOKU']),
    null
  )
  assert.equal(
    unaccountedBrandContext('Ultraman.S01E01-13.WebDL.1080p.x264-Ita.Jap.Eng.AC3-SoftSub.By.Pippomix72', ['ULTRAMAN', 'Ultraman']),
    null
  )
  // A title the entry actually goes by explains its own words.
  assert.equal(
    unaccountedBrandContext('[ARR] Wakakusa no Charlotte - 01.mkv', ['Charlotte', 'Wakakusa no Charlotte']),
    null
  )
  // Nothing to say when the match never rested on a bare brand.
  assert.equal(unaccountedBrandContext('[Judas] Kenpuu Denki Berserk - 12 [BD 1080p].mkv', berserk), null)
  assert.equal(unaccountedBrandContext('Boushoku no Berserk - 01', ['Totally Unrelated Show']), null)
})

ok('a colon binds a one-word brand into someone else\'s longer name', () => {
  // The sequel is its own AniList entry and writes its own season number, so the season
  // gate sees `(Season 1)` against a target that wants season 1 and agrees. The sequel
  // marker vocabulary is closed (`ii`, `zero`, `gaiden`, `final`) and has never met
  // `Thousand-Year Blood War`. A colon is the third way a brand becomes the head of a
  // longer name, alongside the genitive particle and `of` above.
  const bleach = ['BLEACH', 'Bleach', 'ブリーチ']
  assert.equal(
    unaccountedBrandContext('[Anime Time] Bleach: Thousand-Year Blood War (Season 1) (Part 01) (2022) [1080p][HEVC 10bit x265][AAC][Multi Sub][Batch]', bleach),
    'thousand'
  )
  assert.equal(
    unaccountedBrandContext('[Erai-raws] Bleach: Sennen Kessen Hen - Kashin Tan - 01 [1080p DSNP WEBRip HEVC AAC][MultiSub]', bleach),
    'sennen',
    'the romaji name of the same sequel'
  )
  // Packaging is what a group legitimately writes right of a colon, and the release of the
  // show itself has to keep matching.
  assert.equal(unaccountedBrandContext('Bleach: The Complete Series (001-366)', bleach), null)
  assert.equal(unaccountedBrandContext('[HorribleSubs] Bleach - 001 [1080p].mkv', bleach), null)
  assert.equal(unaccountedBrandContext('Bleach S01E01 1080p BluRay', bleach), null)

  // Same shape across the corpus, each one its own AniList entry.
  assert.equal(unaccountedBrandContext('[Dae] Horimiya: The Missing Pieces S01E01 (CR WEB-DL 1080p AVC AAC)', ['Horimiya', 'ホリミヤ']), 'missing')
  assert.equal(unaccountedBrandContext('[Erai-raws] Bananya: Around the World - 01 ~ 13 [1080p CR WEBRip HEVC AAC][MultiSub] [BATCH]', ['Bananya']), 'around')
  assert.equal(unaccountedBrandContext('[Anime Chap] Tekken: Bloodline - Season 1 (ONA) [WEB 1080p]', ['Tekken']), 'bloodline')
  assert.equal(unaccountedBrandContext('Anemone: Eureka Seven Hi-Evolution 2 - English Subtitles', ['Anemone']), 'eureka')

  // A show whose own English title carries a subtitle is written exactly like the
  // collision. AniList files that subtitle as a *synonym* here, so the release never
  // matches the longer form directly and lands in this branch — one word of the segment
  // being the target's own vocabulary is what separates the two. Scanning for the first
  // unaccounted word instead walks past `spiral` and reads `horror`.
  const uzumaki = ['Uzumaki', 'うずまき', 'The Spiral']
  assert.equal(
    unaccountedBrandContext('[EMBER] Uzumaki: Spiral into Horror (2024) (Season 1) [1080p] [Dual Audio HEVC WEBRip DDP] (Batch)', uzumaki),
    null
  )
  assert.equal(
    unaccountedBrandContext('Uzumaki: Spiral Into Horror [Season 1] [USBD 1080p HEVC OPUS] [Dual Audio-EngSubs] (Batch)', uzumaki),
    null
  )
  // Only the word immediately left of the colon is the brand — a colon elsewhere on the
  // row is not evidence.
  assert.equal(
    unaccountedBrandContext('[Judas] Kenpuu Denki Berserk: The Golden Age Arc I - 01 [BD 1080p]', ['Kenpuu Denki Berserk', 'Berserk']),
    null,
    'the longer title matched, so the branch never runs'
  )
})

await okAsync('semantic brackets cannot hide a remake or direct related qualifier', async () => {
  const episodeOne = tgt({
    nextEpisode: 1,
    latestAired: 12,
    episodes: 12,
    format: 'TV',
    seasonHint: 1,
    titles: ['Example Show']
  })
  const resolve = async (title, target = episodeOne) =>
    resolveReleaseToTarget(await parseReleaseTitle(title), target, { releaseTitle: title })

  const leadingRemake = await resolve('[Remake] Example Show S01E01 [1080p]')
  assert.deepEqual(leadingRemake, { ok: false, reason: 'derivative_work' })
  const trailingRemake = await resolve('[Group] Example Show S01E01 [Remake] [1080p]')
  assert.deepEqual(trailingRemake, { ok: false, reason: 'derivative_work' })

  // A word merely occurring inside a real group name is not a semantic marker.
  assert.deepEqual(
    await resolve('[RemakeSubs] Example Show S01E01 [1080p]'),
    { ok: true, episode: 1 }
  )

  const original = {
    ...episodeOne,
    titles: ['Dragon Ball Z'],
    relatedTitles: [{ id: 223, relationType: 'ALTERNATIVE', titles: ['Dragon Ball Z Kai'] }]
  }
  // A direct relation's qualifier in the bracket (`Dragon Ball Z Kai`) is the verifier's sibling evidence (round 38: the
  // resolver's bracket-sibling pre-filter was folded into it; `shortRelatedQualifier` below), not a resolver refusal.
  assert.deepEqual(
    await resolve('[Kai] Dragon Ball Z S01E01 [1080p]', original),
    { ok: true, episode: 1 }
  )
  // The same short bracket remains an ordinary group when no direct relation gives it
  // identity meaning.
  assert.deepEqual(
    await resolve('[Kai] Example Show S01E01 [1080p]'),
    { ok: true, episode: 1 }
  )
})

await okAsync('explicit Part and Cour mismatches are symmetric', async () => {
  const partOne = tgt({
    nextEpisode: 1,
    latestAired: 12,
    episodes: 12,
    format: 'TV',
    seasonHint: 1,
    titles: ['Example Show Part 1']
  })
  const resolve = async (title, target = partOne) =>
    resolveReleaseToTarget(await parseReleaseTitle(title), target, { releaseTitle: title })

  // The title gate's later part, else the listing verifier's `wrong_part`, which the picker consults (`listingContradiction`).
  for (const title of ['[Group] Example Show Part 2 - 01 [1080p]', '[Group] Example Show S01E01 [Part 2] [1080p]', '[Group] Example Show Cour 2 - 01 [1080p]']) {
    assert.ok(['no_match', 'wrong_part'].includes(await pickRefusal(title, partOne, { host: undefined })), title)
    assert.equal(listingContradiction({ title }, partOne), 'wrong_part', title)
  }
  assert.deepEqual(
    await resolve('[Group] Example Show Part 1 - 01 [1080p]'),
    { ok: true, episode: 1 }
  )
  assert.equal(listingContradiction({ title: '[Group] Example Show Part 1 - 01 [1080p]' }, partOne), null)
})

ok('sci-fi brand years keep remakes from claiming the parent franchise', () => {
  const y1974 = ['Uchuu Senkan Yamato', 'Space Battleship Yamato']
  const y2199 = [
    'Uchuu Senkan Yamato 2199',
    'Space Battleship Yamato 2199',
    'Star Blazers: Space Battleship Yamato 2199',
    'SBY 2199',
    'Star Blazers 2199'
  ]
  // The digit is noise to titlesLooselyMatch / releaseIdentityTokens — that is the bug.
  assert.equal(titlesLooselyMatch('Uchuu Senkan Yamato 2199', 'Uchuu Senkan Yamato'), true)
  // `2199 - 01` must not be eaten as a batch range by the tokeniser.
  assert.equal(
    unaccountedTitleIdentityNumber('[FFF] Uchuu Senkan Yamato 2199 - 01 [BD][1080p].mkv', y1974),
    '2199'
  )
  assert.equal(
    releaseMatchesTargetTitles('[FFF] Uchuu Senkan Yamato 2199 - 01 [BD][1080p-FLAC].mkv', y1974, {}),
    false
  )
  assert.equal(
    releaseMatchesTargetTitles('[Loli-Pop] Space Battleship Yamato 2199 - 01-26 (BD 1080p)', y1974, {}),
    false
  )
  // The remake still matches itself.
  assert.equal(
    releaseMatchesTargetTitles('[FFF] Uchuu Senkan Yamato 2199 - 01 [BD][1080p-FLAC].mkv', y2199, {}),
    true
  )
  assert.equal(
    releaseMatchesTargetTitles('[Loli-Pop] Space Battleship Yamato 2199 - 01-26 (BD 1080p)', y2199, {}),
    true
  )
  assert.equal(
    unaccountedTitleIdentityNumber('[FFF] Uchuu Senkan Yamato 2199 - 01 [BD][1080p].mkv', y2199),
    null
  )
  // Parent releases keep matching the parent; bare 1080 is a dimension, not a brand year.
  assert.equal(
    releaseMatchesTargetTitles('[Group] Uchuu Senkan Yamato - 01 [BD][1080p].mkv', y1974, {}),
    true
  )
  assert.equal(
    unaccountedTitleIdentityNumber('[Group] Uchuu Senkan Yamato - 01 [BD][1080p].mkv', y1974),
    null
  )
  // Reverse direction: a year-branded remake must not accept the bare parent line.
  assert.equal(
    missingTitleIdentityNumber('[Group] Uchuu Senkan Yamato - 01 [BD][1080p].mkv', y2199),
    '2199'
  )
  assert.equal(
    releaseMatchesTargetTitles('[Group] Uchuu Senkan Yamato - 01 [BD][1080p].mkv', y2199, {}),
    false
  )
  // expand must keep 2199 as a match key — TRAILING_TAG used to treat it like SAC and
  // empty the bag, leaving only a year-stripped stem that also accepted the 1974 show.
  const expanded = expandTitleVariants(y2199, { format: 'TV' }).titles
  assert.ok(
    expanded.some((t) => /\b2199\b/.test(t) && /yamato|sby|blazers/i.test(t)),
    `expected a 2199 match key, got ${JSON.stringify(expanded.slice(0, 12))}`
  )
  assert.equal(
    releaseMatchesTargetTitles('[FFF] Uchuu Senkan Yamato 2199 - 01 [BD][1080p-FLAC].mkv', expanded, {}),
    true
  )
  assert.equal(
    releaseMatchesTargetTitles('[Group] Uchuu Senkan Yamato - 01 [BD][1080p].mkv', expanded, {}),
    false
  )
  // Same shape: Gundam 0079 against the Universal Century parent.
  assert.equal(
    unaccountedTitleIdentityNumber('[ARC] Mobile Suit Gundam 0079 - 01', ['Kidou Senshi Gundam', 'Mobile Suit Gundam']),
    '0079'
  )
  // Pre-1980 premiere tags and leading catalog indexes are not brand years.
  assert.equal(
    unaccountedTitleIdentityNumber('[HAiKU] Cleopatra BD.1970.1080p.x264', ['Cleopatra', 'Kureopatora']),
    null
  )
  assert.equal(
    unaccountedTitleIdentityNumber('2093- Kurohime - Shikkoku no Yakata 1-2.rar', ['Kurohime: Shikkoku no Yakata']),
    null
  )
})

ok('short mapping nicknames do not make franchise entries interchangeable', () => {
  // ani.zip's title for Bakugan Battle Brawlers is bare "Bakugan". Left in the match
  // set it accepted Battle Planet and New Vestroia packs as if they were this show.
  const media = {
    id: 2156,
    title: { romaji: 'Bakugan Battle Brawlers', english: 'Bakugan Battle Brawlers', userPreferred: 'Bakugan Battle Brawlers', native: '' },
    synonyms: ['Bakugan: Młodzi wojownicy']
  }
  const { matchTitles, searchPriority } = collectTitleSources(media, {}, { mappingTitles: ['Bakugan'] })
  assert.ok(matchTitles.some((t) => /battle brawlers/i.test(t)), String(matchTitles))
  assert.equal(matchTitles.some((t) => /^bakugan$/i.test(String(t).trim())), false, String(matchTitles))
  // Still searchable under the real name — only the one-word flood gloss is dropped.
  assert.ok(searchPriority.some((t) => /battle brawlers/i.test(t)), String(searchPriority))

  const expanded = expandTitleVariants(matchTitles, { forSearch: searchPriority }).titles
  assert.equal(
    releaseMatchesTargetTitles('Bakugan Battle Planet S01 1080p NF WEB-DL DDP5.1 x264-LAZY', expanded, {}),
    false,
    'Battle Planet must not satisfy Battle Brawlers'
  )
  assert.equal(
    releaseMatchesTargetTitles('[BATCH] Bakugan Battle Brawlers New Vestroia 1-52 (English Subbed)', expanded, {}),
    false,
    'New Vestroia is a sequel, not the parent'
  )
  assert.equal(
    releaseMatchesTargetTitles('[sensual] Bakugan Battle Brawlers (1-26) [DVD 480p]', expanded, {}),
    true
  )
  // A show that *is* the one-word name keeps it — authoritative titles are never dropped.
  const bleach = collectTitleSources({
    id: 269,
    title: { romaji: 'Bleach', english: 'Bleach', userPreferred: 'Bleach', native: '' },
    synonyms: []
  }, {}, { mappingTitles: [] })
  assert.ok(bleach.matchTitles.some((t) => /^bleach$/i.test(String(t).trim())))
})


ok('short title mono matches release and stays searchable', () => {
  assert.equal(titlesLooselyMatch('mono', 'Mono'), true)
  assert.equal(releaseMatchesTargetTitles('mono', ['Mono', 'mono'], {}) , true)
  assert.equal(
    releaseMatchesTargetTitles('Kekkon Yubiwa Monogatari', ['Mono', 'mono'], {}),
    false
  )
  const { searchQueries } = expandTitleVariants(['Mono', 'mono', 'mono: Weekend Animation'], {
    forSearch: ['Mono', 'mono: Weekend Animation'],
    seasonHint: 1
  })
  assert.ok(searchQueries.some((q) => /^mono$/i.test(q)), String(searchQueries))
})

ok('ultra-short brands K/X/F match exact releases, never bare-query', () => {
  assert.equal(titlesLooselyMatch('K', 'K'), true)
  assert.equal(titlesLooselyMatch('X', 'X'), true)
  assert.equal(titlesLooselyMatch('F', 'F'), true)
  assert.equal(releaseMatchesTargetTitles('K - 01', ['K', 'K-Project'], {}), true)
  assert.equal(releaseMatchesTargetTitles('[HorribleSubs] K - 01 [1080p]', ['K', 'K Project'], {}), true)
  assert.equal(releaseMatchesTargetTitles('K Project S1+S2', ['K', 'K-Project'], {}), true)
  assert.equal(releaseMatchesTargetTitles('Jujutsu Kaisen', ['K', 'X', 'F'], {}), false)
  // A hyphen joining letters is part of the word, not a qualifier boundary — otherwise
  // every "K-…" release answers a search for the show "K".
  assert.equal(titlesLooselyMatch('K', 'K-On!'), false)
  assert.equal(releaseMatchesTargetTitles('[Anime Time] K-On! [Complete Series]', ['K', 'K Project'], {}), false)
  assert.equal(releaseMatchesTargetTitles('[Judas] C-Control - 01', ['C'], {}), false)
  // …but a numeric qualifier after the separator still ends the brand, for either
  // separator. ("F-1" never reaches this branch — it folds to a 2-char brand itself.)
  assert.equal(titlesLooselyMatch('X', 'X/1999'), true)
  assert.equal(titlesLooselyMatch('F', 'F-2000'), true)
  assert.equal(releaseMatchesTargetTitles('X/1999', ['X', 'X/1999'], {}), true)
  assert.equal(isLatinSearchable('X/1999'), true)
  assert.equal(isLatinSearchable('K-Project (K-プロジェクト)'), true)
  assert.equal(isLatinSearchable('K'), false)
  const kTitles = createSimpleTitles([
    'K',
    'K-Project (K-プロジェクト)',
    'K -eine weitere Geschichte-'
  ])
  assert.ok(kTitles.some((t) => /^k$/i.test(t)), String(kTitles))
  assert.ok(kTitles.some((t) => /k[\s-]*project/i.test(t)), String(kTitles))
  assert.ok(!kTitles.some((t) => /geschichte/i.test(t)), String(kTitles))
  const xTitles = createSimpleTitles(['X', 'X/1999', 'X - the Movie'])
  assert.ok(xTitles.some((t) => /x\/?1999/i.test(t) || /x1999/i.test(foldAlnum(t))), String(xTitles))
  const { searchQueries: kQs } = expandTitleVariants(['K', 'K-Project', 'K Project'], {
    forSearch: ['K-Project', 'K Project'],
    seasonHint: 1
  })
  assert.ok(kQs.every((q) => foldAlnum(q).length >= 3), String(kQs))
  assert.ok(kQs.some((q) => /project/i.test(q)), String(kQs))
})

ok('a one-letter Roman-numeral title is a name, not a season', () => {
  // "[Group] X - 01" read as season 10, so the show X never matched its own releases
  // once a season hint was in play. The group tag was supplying the "preceding text"
  // that makes a trailing numeral look like a season suffix.
  assert.equal(releaseSeasonFromTitle('[Group] X - 01 [1080p]'), null)
  assert.equal(releaseSeasonFromTitle('[Group] V - 01'), null)
  assert.equal(releaseSeasonFromTitle('[Group] C - 01 [720p]'), null)
  assert.equal(releaseMatchesTargetTitles('[Group] X - 01 [1080p]', ['X', 'x'], { seasonHint: 1 }), true)
  // Real season markers still read, tags or not.
  assert.equal(releaseSeasonFromTitle('[SubsPlease] Dr. Stone S4 - 01 (1080p)'), 4)
  assert.equal(releaseSeasonFromTitle('[Group] Mushoku Tensei II - 01'), 2)
  assert.equal(releaseSeasonFromTitle('[Erai-raws] Some Show 2nd Season - 02 [1080p]'), 2)
  assert.equal(releaseSeasonFromTitle('[Yameii] Show - S02E01 [English Dub]'), 2)
})

ok('titles made of symbols, digits and single letters still match', () => {
  // The class X belonged to: names that collide with the tokens a release parser uses —
  // Roman numerals, bracket tags, separators, bare digits. One representative per shape.
  const cases = [
    ['X', ['X/1999'], '[Group] X - 01 [1080p]'],
    ['V', [], '[Group] V - 01 [1080p]'],
    ['D', [], '[Group] D - 01 [1080p]'],
    ['86', ['Eighty Six'], '[Group] 86 - 01 [1080p]'],
    ['91 Days', [], '[Group] 91 Days - 01 [1080p]'],
    ['18if', [], '[Group] 18if - 01 [1080p]'],
    ['K-On!', ['K-ON!!'], '[Group] K-On! - 01 [1080p]'],
    ['xxxHOLiC', [], '[Group] xxxHOLiC - 01 [1080p]'],
    ['.hack//SIGN', [], '[Group] .hack SIGN - 01 [1080p]'],
    ['R.O.D', ['Read or Die'], '[Group] R.O.D - 01 [1080p]'],
    ['Fate/Zero', [], '[Group] Fate Zero - 01 [1080p]'],
    ['ID:INVADED', ['ID-INVADED'], '[Group] ID INVADED - 01 [1080p]'],
    ['Steins;Gate 0', [], '[Group] Steins;Gate 0 - 01 [1080p]'],
    ['Ranma ½', ['Ranma 1/2'], '[Group] Ranma 1-2 - 01 [1080p]']
  ]
  for (const [romaji, synonyms, release] of cases) {
    const { searchPriority, matchTitles } = collectTitleSources({
      title: { romaji, english: romaji, userPreferred: romaji },
      synonyms
    })
    const { titles } = expandTitleVariants(matchTitles, { forSearch: searchPriority, seasonHint: 1 })
    assert.equal(
      releaseMatchesTargetTitles(release, titles, { seasonHint: 1 }),
      true,
      `${romaji} should match ${release}`
    )
  }
})

ok('C³ reaches its scene spellings', () => {
  // Superscript ³ is not latin-searchable, so every query has to come from the
  // expansions — "C3", "C-Cube", "CubexCursedxCurious".
  const { searchPriority, matchTitles } = collectTitleSources({
    title: { romaji: 'C³', english: 'C³', userPreferred: 'C³' },
    synonyms: ['CubexCursedxCurious', 'C-Cube', 'C3']
  })
  const { titles } = expandTitleVariants(matchTitles, { forSearch: searchPriority, seasonHint: 1 })
  assert.equal(releaseMatchesTargetTitles('[Group] C3 - 01 [1080p]', titles, { seasonHint: 1 }), true)
  assert.equal(
    releaseMatchesTargetTitles('[Group] C3 - CubexCursedxCurious - 04', titles, { seasonHint: 1 }),
    true
  )
  const specs = buildBaselineOrSearchSpecs(
    tgt({ displayTitle: 'C³', titles, searchPriority, nextEpisode: 1, seasonHint: 1 }),
    {}
  )
  assert.ok(/cubexcursedxcurious/i.test(specs[0].q), specs[0].q)
})

ok('tiny codes prefer expanded alts over NO.6 / 86 bare noise', () => {
  const no6 = buildCheapSearchQueries(
    {
      titles: createSimpleTitles(['NO.6', 'No.6', 'Number Six', 'Number 6']),
      searchQueries: ['number six', 'NO.6'],
      nextEpisode: 1,
      seasonHint: 1
    },
    { resolution: '1080' },
    { maxQueries: 3 }
  )
  assert.ok(no6.some((q) => /number\s*six|number\s*6/i.test(q.q)), String(no6.map((q) => q.q)))
  assert.ok(
    no6.every((q) => foldAlnum(q.q).length >= 6 || /number/i.test(q.q)),
    String(no6.map((q) => q.q))
  )

  assert.equal(releaseMatchesTargetTitles('NO.6 - 01', ['NO.6', 'Number Six'], {}), true)
  assert.equal(releaseMatchesTargetTitles('Lv999 no Murabito - 01', ['NO.6', 'Number Six'], {}), false)
  assert.equal(releaseMatchesTargetTitles('JoJos Bizarre Adventure S06E01', ['NO.6'], {}), false)

  assert.equal(releaseMatchesTargetTitles("W'z - 01", ["W'z"], {}), true)
  assert.equal(releaseMatchesTargetTitles('C3 - 01', ['C3', 'Cube x Cursed x Curious'], {}), true)
  assert.equal(releaseMatchesTargetTitles('The Super Cube S01E01', ['C3', 'C³'], {}), false)
})

ok('OR drops bare K/X when longer alts exist; cheap still queries K - 01', () => {
  const picked = pickTitlesForOr(['K', 'K-Project', 'k project', 'X', 'X/1999', 'NO.6', 'Number Six'], 8)
  assert.ok(!picked.some((t) => /^[kxf]$/i.test(t)), String(picked))
  assert.ok(!picked.some((t) => /^no\.?6$/i.test(foldAlnum(t)) && foldAlnum(t).length <= 3), String(picked))
  assert.ok(picked.some((t) => /project/i.test(t)), String(picked))
  assert.ok(picked.some((t) => /1999/i.test(t)), String(picked))
  assert.ok(picked.some((t) => /number/i.test(t)), String(picked))

  const kCheap = buildCheapSearchQueries(
    {
      titles: ['K-Project', 'K', 'k project'],
      searchQueries: ['K-Project'],
      nextEpisode: 1,
      seasonHint: 1
    },
    { resolution: '1080' },
    { maxQueries: 3 }
  )
  assert.ok(kCheap.some((q) => /^K\s*-\s*01$/i.test(q.q)), String(kCheap.map((q) => q.q)))
})

ok('C3 keeps CubexCurious search stem; W\'z matches HTML-entity RSS titles', () => {
  assert.equal(foldAlnum('C³'), 'c3')
  assert.equal(titlesLooselyMatch('C³', 'C3'), true)
  const { matchTitles, searchPriority } = collectTitleSources({
    title: { romaji: 'C³', english: 'C³' },
    synonyms: ['C Cube', 'C^3', 'C³ - CubexCursedxCurious', 'C3 Anime']
  })
  assert.ok(
    matchTitles.some((t) => /cubexcursedxcurious/i.test(foldAlnum(t))),
    String(matchTitles)
  )
  const { searchQueries } = expandTitleVariants(matchTitles, {
    forSearch: searchPriority,
    seasonHint: 1
  })
  assert.ok(
    searchQueries.some((q) => /cubexcursedxcurious|cube\s*x\s*cursed/i.test(q)),
    String(searchQueries)
  )
  assert.equal(
    releaseMatchesTargetTitles(
      "[Erai-raws] W&#39;z - 01 [1080p][Multiple Subtitle].mkv",
      ["W'z"],
      {}
    ),
    true
  )
  assert.equal(releaseMatchesTargetTitles('F (Formula-1) - 01', ['F', 'F Motori in Pista'], {}), true)
  assert.equal(releaseMatchesTargetTitles('X (1996)', ['X', 'X/1999'], {}), true)
  assert.equal(releaseMatchesTargetTitles('Jujutsu Kaisen', ['F', 'X', 'K'], {}), false)
})

ok('first OR query already carries the SxxExx scene ep tag', () => {
  const specs = buildBaselineOrSearchSpecs(
    tgt({
      displayTitle: 'mono',
      titles: ['Mono', 'mono: Weekend Animation'],
      searchPriority: ['Mono', 'mono: Weekend Animation'],
      nextEpisode: 1,
      seasonHint: 1
    }),
    { maxTitles: 6 }
  )
  // Groups that only ever tag S01E01 used to need an escalate the cascade rarely ran.
  const first = specs[0]
  assert.equal(first.role, 'or_episode')
  assert.ok(orQueryEpisodeTokens(first.q).includes('S01E01'), first.q)
  assert.ok(/"Mono"/i.test(first.q), first.q)
})

ok('spellings that tokenise differently all reach the query', () => {
  // Nyaa matches every phrase term but the last exactly, so `Gugure!` != `Gugure` and
  // `Ex-Arm` != `Ex Arm`. Collapsing these to one spelling silently loses every
  // release that used the other — both showed up as zero-result library misses.
  const bang = createBaselineTitles(['Gugure! Kokkuri-san'])
  assert.ok(bang.includes('Gugure! Kokkuri-san'), String(bang))
  assert.ok(bang.includes('Gugure Kokkuri-san'), String(bang))

  const dashed = createBaselineTitles(['EX-ARM'])
  assert.ok(dashed.includes('EX-ARM'), String(dashed))
  assert.ok(dashed.includes('EX ARM'), String(dashed))

  // Releases swap `/` for `-` freely (`Ranma 1/2` ships as `Ranma 1-2`).
  const slash = createBaselineTitles(['Ranma 1/2 2024'])
  assert.ok(slash.includes('Ranma 1/2 2024'), String(slash))
  assert.ok(slash.includes('Ranma 1-2 2024'), String(slash))

  // A season rewrite must never stack onto a stem that already carries one.
  const stacked = createBaselineTitles(['Foo Jobless Reincarnation Season 2nd Season'])
  assert.ok(!stacked.some((t) => /S2nd/i.test(t)), String(stacked))
})

ok('a three-letter title still produces a query', () => {
  // The length gate dropped anything under four characters, so a show whose only title
  // is three letters produced *no* Nyaa query at all and audited as `no_index_hits`
  // while Erai-raws was carrying it. Bare they are hopeless — a one-word phrase is
  // prefix-matched, and `"BEM"` returns 75 rows of ABEMA WEB-DLs — but the episode
  // anchor makes them exact, and `"BEM - 01"` is the release.
  for (const title of ['BEM', 'Gyo', 'pet']) {
    assert.deepEqual(createBaselineTitles([title]), [title])
    assert.deepEqual(pickTitlesForOr(createBaselineTitles([title]), 10), [title])
  }
  const anchored = anchoredEpisodePhrases(['BEM'], [1], 1)
  assert.ok(anchored.includes('"BEM - 01"'), String(anchored))
  // Two characters keep the old behaviour: still match-only, never a bare query.
  assert.deepEqual(createBaselineTitles(['K']), ['K'])
  // …and a real alternative still wins the slot over the short form.
  assert.ok(!pickTitlesForOr(createBaselineTitles(['Gyo', 'GYO: Tokyo Fish Attack']), 10).includes('Gyo'))
})

ok("a franchise entry keeps its own name, not just the franchise's", () => {
  // ani.zip writes franchise members as `Franchise: Entry`, and both the compound-suffix
  // and word-fragment guards read the entry's name as a crumb carved out of the longer
  // form. Every release is named for the entry alone, so dropping it left "Mazinkaiser"
  // searchable only as "Mazinger: Mazinkaiser" — a spelling that exists nowhere.
  const mazin = pickTitlesForOr(createBaselineTitles(['Mazinger: Mazinkaiser', 'Mazinkaiser']), 10)
  assert.ok(mazin.includes('Mazinkaiser'), String(mazin))
  assert.equal(isCompoundSuffixStem('Mazinkaiser', ['Mazinger: Mazinkaiser', 'Mazinkaiser']), false)
  // The *match* set carries the separator-folded spelling alongside the punctuated one,
  // and judging each parent in isolation let the folded copy go on vetoing — so every
  // release stayed `no_match` even once the query went out under the right name.
  assert.equal(
    isCompoundSuffixStem('Mazinkaiser', ['Mazinger Mazinkaiser', 'Mazinger: Mazinkaiser', 'Mazinkaiser']),
    false
  )
  const match = expandTitleVariants(['Mazinger: Mazinkaiser', 'Mazinkaiser'], {
    forSearch: ['Mazinger: Mazinkaiser', 'Mazinkaiser']
  })
  assert.ok(match.titles.some((t) => /^Mazinkaiser$/i.test(t)), String(match.titles))
  // One word *of* a multi-word segment is still a fragment, and a glued compound parent
  // is untouched — those are the cases the guards were written for.
  assert.ok(!pickTitlesForOr(createBaselineTitles(['Fena: Pirate Princess', 'princess']), 10).includes('princess'))
  assert.ok(!pickTitlesForOr(createBaselineTitles(['Bakemonogatari', 'monogatari']), 10).includes('monogatari'))
})

ok('Ace Bartender Bartender synonym does not veto Bartender', () => {
  // AL 1589: synonym "Ace Bartender Bartender" ended with Bartender and isCompoundSuffixStem
  // dropped the authoritative stem — every Nyaa "Bartender" row became no_match.
  assert.equal(
    isCompoundSuffixStem('Bartender', ['Ace Bartender Bartender', 'Bartender', 'Barman']),
    false
  )
  const expanded = expandTitleVariants(
    ['Bartender', 'Ace Bartender Bartender', 'Barman'],
    { forSearch: ['Bartender', 'Ace Bartender Bartender', 'Barman'] }
  )
  assert.ok(
    expanded.titles.some((t) => foldAlnum(t) === 'bartender'),
    String(expanded.titles)
  )
  assert.ok(
    expanded.searchQueries.some((q) => foldAlnum(q) === 'bartender'),
    String(expanded.searchQueries)
  )
})

ok('Juubee / Juubei long-vowel romanization folds together', () => {
  assert.equal(foldRomanization('Juubee-chan'), foldRomanization('Juubei-chan'))
  assert.ok(titlesLooselyMatch('Juubee-chan Lovely Gantai no Himitsu', 'Juubei-chan: Lovely Gantai no Himitsu'))
})

ok('wapuro long vowels fold onto the macron and bare spellings', () => {
  // Macron already folds via foldAlnum; the doubled letter has to land in the same place.
  assert.equal(foldLongVowels('Ryuusui'), foldLongVowels('Ryusui'))
  assert.equal(foldLongVowels('Ryuusui'), foldLongVowels('Ryūsui'))
  assert.equal(foldLongVowels('Hoozuki no Reitetsu'), foldLongVowels('Hozuki no Reitetsu'))
  assert.equal(foldLongVowels('Toukyou'), foldLongVowels('Tokyo'))
  // The AniList entry for the Dr. STONE special is spelled RYUSUI; releases use Ryuusui.
  assert.ok(releaseMatchesTargetTitles('[ASW] Dr. Stone - Ryuusui - 01 [1080p HEVC x265 10Bit][AAC]', ['Dr. STONE: RYUSUI']))
  assert.ok(releaseMatchesTargetTitles('[sam] Dr. STONE - Ryusui v2 [BD 1080p FLAC].mkv', ['Dr. Stone: Ryuusui']))
  // Folding long vowels must not pull the main series into the special's entry.
  assert.equal(releaseMatchesTargetTitles('[HorribleSubs] Dr. Stone - 01 [1080p].mkv', ['Dr. STONE: RYUSUI']), false)
  assert.ok(releaseMatchesTargetTitles('[HorribleSubs] Hozuki no Reitetsu - 01 [1080p].mkv', ['Hoozuki no Reitetsu']))
  assert.ok(releaseMatchesTargetTitles('[Orphan-ARR] Yamataro Kaeru [369AA003].mkv', ['Yamatarou Kaeru']))
})

ok('the "Special Episode" catalogue label never reaches queries or match keys', () => {
  const al = 'Dr. STONE Special Episode – RYUSUI'
  assert.equal(stripEpisodeLabelInfix(al), 'Dr. STONE – RYUSUI')
  // Only an infix before a subtitle separator; a title ending in the word keeps it.
  assert.equal(stripEpisodeLabelInfix('Nurse Witch Komugi-chan Magikarte Special'), 'Nurse Witch Komugi-chan Magikarte Special')

  const v = expandTitleVariants([al, 'Dr. STONE: RYUSUI'], { format: 'SPECIAL' })
  // The label used to take a query-budget slot with a string no release carries, which
  // pushed out the one query that finds the special.
  assert.ok(v.searchQueries.some((q) => /ryusui/i.test(q)), String(v.searchQueries))
  assert.ok(!v.searchQueries.some((q) => /special episode/i.test(q)), String(v.searchQueries))

  assert.ok(releaseMatchesTargetTitles('[ASW] Dr. Stone - Ryuusui - 01 [1080p]', v.titles))
  assert.ok(releaseMatchesTargetTitles('[sam] Dr. STONE - Ryusui v2 [BD 1080p FLAC].mkv', v.titles))
  assert.ok(releaseMatchesTargetTitles(al + ' [1080p]', v.titles))
  // The whole point: stripping the label must not let the franchise head become a match
  // key, or the main series lands on the special's entry (both resolved to one torrent).
  assert.equal(releaseMatchesTargetTitles('[HorribleSubs] Dr. Stone - 01 [1080p].mkv', v.titles), false)

  // A plain dash is not a franchise marker — these heads stay matchable.
  const mono = expandTitleVariants(['Miss Monochrome - The Animation'], { format: 'TV' })
  assert.ok(releaseMatchesTargetTitles('[HorribleSubs] Miss Monochrome (01-13) [1080p] (Batch)', mono.titles))
})

ok('stripCjk removes all CJK runs, not only the first character', () => {
  assert.equal(stripCjk('Bartender バーテンダー (2006)'), 'Bartender (2006)')
})

ok('a colon with no space around it also ships as a hyphen', () => {
  // Nyaa keeps an intra-word hyphen inside the token: `"Tamashii-hen"` matches,
  // `"Tamashii hen"` and `"Tamashiihen"` both return nothing. So `Re-Stage!` — which is
  // what a namer writes, `:` being illegal in a filename — is unreachable from every
  // spelling the pipeline used to emit, and the show audited as having no index hits.
  const restage = createBaselineTitles(['Re:Stage! Dream Days'])
  assert.ok(restage.includes('Re-Stage! Dream Days'), String(restage))
  const ghoul = createBaselineTitles(['Tokyo Ghoul:re'])
  assert.ok(ghoul.includes('Tokyo Ghoul-re'), String(ghoul))
  // The spaced colon keeps producing the spaced dash — a different token, different rows.
  const magi = createBaselineTitles(['Magi: The Labyrinth of Magic'])
  assert.ok(magi.includes('Magi - The Labyrinth of Magic'), String(magi))
})

ok('a numbered installment is also searchable by its franchise head', () => {
  // `Towa no Quon 3: Mugen no Renza` is how metadata numbers an installment; releases
  // put the number somewhere else entirely ("Towa No Quon - Movie 3") or ship one
  // `Towanoquon Movie 1-6` batch, so the metadata spelling matched nothing while the
  // bare head matches 42 rows. The number is what proves the head is a franchise name.
  const quon = createBaselineTitles(['Towa no Quon 3: Mugen no Renza'])
  assert.ok(quon.includes('Towa no Quon'), String(quon))
  // A number that is part of the name, not an installment index, stays put.
  assert.ok(!createBaselineTitles(['Mob Psycho 100']).some((t) => /^mob psycho$/i.test(t)))
  assert.ok(!createBaselineTitles(['Ranma 1/2 2024']).some((t) => /^ranma$/i.test(t)))
  assert.ok(!createBaselineTitles(['Megazone 23 XI']).some((t) => /^megazone$/i.test(t)))
  // Title-identity trailing digits (Macross 7 / Wild 7) are not installment indices —
  // stripping them flooded every Macross release under the bare franchise head.
  assert.deepEqual(createBaselineTitles(['Macross 7']), ['Macross 7'])
  assert.deepEqual(createBaselineTitles(['Wild 7']), ['Wild 7'])
})

ok('Arabic title-identity digits are not Season N (Macross 7 / Wild 7)', () => {
  assert.equal(seasonHintFromTrailingDigit({ format: 'TV', episodes: 49, title: { romaji: 'Macross 7' } }), null)
  assert.equal(seasonHintFromTrailingDigit({ format: 'TV', episodes: 25, title: { romaji: 'Wild 7' } }), null)
  assert.equal(
    seasonHintFromTrailingDigit({
      format: 'TV',
      episodes: 13,
      title: { romaji: 'Thunderbolt Fantasy: Touriken Yuuki 4' }
    }),
    4
  )
  assert.equal(arabicSeasonIsTitleIdentity('Macross 7 - 01', ['Macross 7'], 7), true)
  assert.equal(arabicSeasonIsTitleIdentity('Overlord II - 01', ['Overlord'], 2), false)
  assert.equal(
    releaseMatchesTargetTitles('Macross 7', ['Macross 7'], { seasonHint: 1 }),
    true
  )
})

ok('the modal and AutoGrab share one season-hint policy', () => {
  // ani.zip's franchise-season counter includes intervening specials. A title-declared
  // season is the value scene names use, and both entry points must make the same choice.
  const mappings = { episodes: { 1: { seasonNumber: 4 } } }
  assert.equal(
    resolveSeasonHint({
      id: 1,
      format: 'TV',
      episodes: 12,
      title: { romaji: 'SAC_2045 Season 2' }
    }, mappings, 1),
    2
  )
  // A single-entry film never gets an S4 query merely because ani.zip places it fourth
  // in a franchise sequence.
  assert.equal(
    resolveSeasonHint({
      id: 2,
      format: 'MOVIE',
      episodes: 1,
      title: { romaji: 'Anime Mirai 2014' }
    }, mappings, 1),
    null
  )
})

ok('AniList\'s chain, not TVDB, gives a first installment its season (owner spec E4)', () => {
  // TVDB cuts the run into seasons (key 1 its S01E01, key 30 its S03E05); AniList knows no prequel or parent, so the entry is season 1
  // throughout. TVDB's number stays the target's `mappedSeason`, read elsewhere as an accepted alternate.
  const split = { episodes: { 1: { seasonNumber: 1, episodeNumber: 1 }, 30: { seasonNumber: 3, episodeNumber: 5 } } }
  const show = { id: 3, format: 'TV', episodes: 50, title: { romaji: 'Example Saga' } }
  const first = { ...show, relations: { edges: [] } }
  const sequelOnly = { edges: [{ relationType: 'SEQUEL', node: { id: 4, type: 'ANIME', format: 'TV', title: { romaji: 'Example Saga: Next' } } }] }
  assert.equal(resolveSeasonHint(first, split, 30), 1, 'a split run is AniList\'s season 1')
  assert.equal(resolveSeasonHint(first, split, 1), 1)
  assert.equal(resolveSeasonHint({ ...show, relations: sequelOnly }, split, 30), 1, 'a sequel only')
  // A manga prequel is no installment of the anime.
  assert.equal(resolveSeasonHint({ ...show, relations: { edges: [{ relationType: 'PREQUEL', node: { id: 5, type: 'MANGA', format: 'MANGA', title: { romaji: 'Prior' } } }] } }, split, 30), 1)
  // An entry TVDB files under a later season from its first key on keeps TVDB's season: groups number those by it (`[izu] Saint Beast
  // ... Season 02` for `Saint Beast: Kouin Jojishi Tenshi Tan`, which AniList links to no prequel).
  assert.equal(resolveSeasonHint(first, { episodes: { 1: { seasonNumber: 3, episodeNumber: 1 } } }, 1), 3, 'filed under a later season from the start')
  // Any anime prequel or parent: the chain may run through a film or an OVA (`Initial D FOURTH STAGE` after the `Third Stage` film,
  // `Genshiken 2` after its OVA), which direct edges cannot see past, so TVDB's split stands, as before.
  for (const relationType of ['PREQUEL', 'PARENT']) {
    for (const format of ['TV', 'TV_SHORT', 'ONA', 'MOVIE', 'OVA', 'SPECIAL']) {
      assert.equal(resolveSeasonHint({ ...show, relations: { edges: [{ relationType, node: { id: 6, type: 'ANIME', format, title: { romaji: 'Prior' } } }] } }, split, 30),
        3, `${relationType} ${format}`)
    }
  }
  // Unknown relations decide nothing: TVDB's stands.
  assert.equal(resolveSeasonHint(show, split, 30), 3)
  // A season the title declares still wins over both.
  assert.equal(resolveSeasonHint({ ...first, title: { romaji: 'Example Saga Season 2' } }, split, 30), 2)
})

ok('a long official title is also searchable by its first two segments', () => {
  // Phrases match by adjacency, so a three-segment official title matches nothing at
  // all once a namer shortens it — `NARUTO: Soyokazeden - Naruto to Mashin to Mitsu no
  // Onegai Dattebayo!!` ships as `Naruto Soyokazeden Movie: …`. Two segments is the
  // longest form that can still hit.
  const naruto = createBaselineTitles(['NARUTO: Soyokazeden - Naruto to Mashin to Mitsu no Onegai Dattebayo!!'])
  assert.ok(naruto.includes('NARUTO Soyokazeden'), String(naruto))
  const gintama = createBaselineTitles(['Gintama.: Shirogane no Tamashii-hen - Kouhan-sen'])
  assert.ok(gintama.includes('Gintama. Shirogane no Tamashii-hen'), String(gintama))
  // Two segments is already the whole title — nothing to shorten, nothing emitted.
  const fena = createBaselineTitles(['Fena: Pirate Princess'])
  assert.ok(!fena.includes('Fena'), String(fena))
})

ok('a lone word from inside a longer alias never reaches the OR', () => {
  // "princess" (from "Fena: Pirate Princess") filled the whole 75-row feed with
  // unrelated shows and buried the real title. Position decides: a trailing/middle
  // word is a fragment, a leading word is the show's own brand.
  const fena = pickTitlesForOr(['kaizoku oujo', 'Fena: Pirate Princess', 'princess'], 10)
  assert.ok(!fena.some((t) => /^princess$/i.test(t)), String(fena))
  assert.ok(fena.some((t) => /kaizoku oujo/i.test(t)), String(fena))
  // Leading-word brands stay searchable.
  assert.ok(pickTitlesForOr(['Mono', 'mono: Weekend Animation'], 10).some((t) => /^mono$/i.test(t)))
  assert.ok(pickTitlesForOr(['Yuusha', 'Yuusha Yamemasu'], 10).some((t) => /^yuusha$/i.test(t)))
})

ok('one-word titles get pinned to the episode number', () => {
  // Nyaa prefix-matches a phrase's last term, so a one-word phrase is a prefix search:
  // "magi" returns Magilumiere, "mono" returns Mononoke, "another" returns 75 rows of
  // "...in Another World". Pinning the word against the episode restores the anchor.
  const phrases = anchoredEpisodePhrases(['Dan Da Dan', 'Another'], [1], 1)
  assert.ok(phrases.includes('"Another - 01"'), String(phrases))
  assert.ok(phrases.includes('"Another S01E01"'), String(phrases))
  // One-word titles sort first: they are the ones that cannot work unanchored, so a
  // length cutoff must never be what drops them.
  assert.equal(phrases[0], '"Another - 01"', String(phrases))

  // Nyaa refuses a request URL past ~1 100 characters with a bare 400, so no single query
  // this builder emits may approach it. A target with many title variants used to produce
  // one query far past that point, which came back refused — the role contributed nothing
  // for exactly the entries it exists to rescue.
  {
    const many = Array.from({ length: 14 }, (_, i) => `Some Fairly Long Anime Title Number ${i}`)
    const wide = anchoredEpisodePhrases(many, [1], 1)
    const queries = chunkPhraseQueries(wide)
    assert.ok(queries.length > 1, 'a wide title list must split across queries, not truncate')
    for (const q of queries) {
      const url = `https://nyaa.si/?page=rss&c=1_2&f=0&q=${encodeURIComponent(q)}`
      assert.ok(url.length <= 1100, `query URL ${url.length} exceeds what Nyaa answers`)
    }
    // Splitting rather than truncating: every phrase generated is still asked for.
    assert.deepEqual(queries.join('|').split('|'), wide, 'chunking must not drop a phrase')
  }

  // A phrase longer than the whole budget is emitted alone rather than silently dropped.
  {
    const huge = `"${'x'.repeat(900)} - 01"`
    assert.deepEqual(chunkPhraseQueries([huge]), [huge])
  }

  const specs = buildBaselineOrSearchSpecs(
    tgt({ displayTitle: 'Another', titles: ['Another'], searchPriority: ['Another'], nextEpisode: 1, seasonHint: 1 }),
    {}
  )
  const anchoredSpec = specs.find((x) => x.role === 'or_episode_anchored')
  assert.ok(anchoredSpec, String(specs.map((x) => x.role)))
  assert.ok(/"Another - 01"/.test(anchoredSpec.q), anchoredSpec.q)
})

ok('a multi-word title is anchored too when newer seasons own the feed', () => {
  // ("Dr. STONE") (01|S01E01) returns 75 rows of S3/S4 batches — the feed is
  // newest-first and a bare 01 matches "(01-24)". Writing the number into the phrase
  // forces adjacency, which is the only thing that reaches season 1.
  const specs = buildBaselineOrSearchSpecs(
    tgt({
      displayTitle: 'Dr. STONE',
      titles: ['Dr. STONE', 'dr stone'],
      searchPriority: ['Dr. STONE'],
      nextEpisode: 1,
      seasonHint: 1
    }),
    {}
  )
  const anchoredSpec = specs.find((x) => x.role === 'or_episode_anchored')
  assert.ok(anchoredSpec, String(specs.map((x) => x.role)))
  assert.ok(/"Dr. STONE - 01"/.test(anchoredSpec.q), anchoredSpec.q)
  // Still one request, and only when the cheaper steps came back unusable.
  assert.equal(specs.filter((x) => x.role === 'or_episode_anchored').length, 1)
})

await okAsync('whole-series rips satisfy a catalog target without a batch marker', async () => {
  const named = (o) => tgt({ listStatus: 'PAUSED', nextEpisode: 1, titles: ['Some Show', 'Myself; Yourself', 'Kishin Houkou Demonbane'], ...o })
  const paused = named({})
  // The only upload for an older show is often an unlabelled series rip: the resolver takes it, its files prove the episode.
  assert.equal(await packResolves(paused, 'Myself; Yourself [10bit DVD 480p]'), true)
  // "+ OVA" is series *plus* extras, still the series.
  assert.equal(await packResolves(paused, 'Kishin Houkou Demonbane (2006) + OVA [Shinsen-Subs]'), true)
  assert.equal(await packResolves(paused, 'Some Show S01 + S02 [BD]'), true)
  assert.equal(await packResolves(paused, 'Some Show [BD 1080p + FLAC]'), true)
  // A currently-watching target takes one too; opting out explicitly is still honoured.
  assert.equal(await packResolves(named({ listStatus: 'CURRENT' }), 'Some Show [DVD]'), true)
  assert.equal(await packResolves(named({ listStatus: 'CURRENT', allowPackFallback: false }), 'Some Show [DVD]'), false)
  // Leading and hyphen-glued title digits (`6 Angels`, `OME-1`) are the name's.
  assert.equal(await packResolves(tgt({ listStatus: 'COMPLETED', nextEpisode: 1, latestAired: 6, titles: ['6 Angels', 'Six Angels'] }),
    '[eXe] 6 Angels (Six Angels) VOSTFR [480p]'), true)
  assert.equal(await packResolves(tgt({ listStatus: 'COMPLETED', nextEpisode: 1, latestAired: 2, titles: ['SF Lolita Fantasy OME-1'] }),
    'SF Lolita Fantasy Ome-1'), true)
  // Nothing that reads no files takes an extra, a film, a film pair, a season-zero pack, a theatrical `Episode One`, a documentary
  // or another episode for the series' key.
  const conan = tgt({ listStatus: 'COMPLETED', nextEpisode: 1000, latestAired: 1000, titles: ['Detective Conan', 'Meitantei Conan', 'Conan'] })
  for (const [target, title] of [[paused, 'Kishin Houkou Demonbane OVA [DVDRip]'], [paused, 'Some Show Movie [BD 1080p]'],
    [paused, '[Group] Ginga Eiyuu Densetsu Movies 1-2'],
    [paused, '[JimmyThicc] Legend of the Galactic Heroes [My Conquest Is the Sea of Stars + Overture to a New War] [1080p-BDrip-DTS-H264]'],
    [tgt({ listStatus: 'COMPLETED', nextEpisode: 4, latestAired: 26, titles: ['Ghost in the Shell: Stand Alone Complex', 'Koukaku Kidoutai Stand Alone Complex'] }),
      '[BlackRabbit] Ghost in the Shell - Stand Alone Complex (2002) - S00 [Bluray-1080p][Opus 7.1][Dual Audio][AV1]'],
    [conan, '[YakuboEncodes] Detective Conan - Episode One - The Great Detective Turned Small [BD 1080p]'],
    [conan, 'ANIME MANGA EXPLOSION - Detective Conan [NHK Documentary]'], [paused, '[Group] Some Show - 05 [1080p]']]) {
    assert.ok(await unreadRefused(title, target), title)
  }
})

await okAsync('Part N soft packs do not satisfy an earlier-cour episode', async () => {
  // "Season 4 Part 2" strips down to a whole-series shape, so the pack heuristic alone
  // cannot tell it from a full S4 box — and soft-accepted it for S4E3.
  const s4e3 = tgt({
    titles: ['My Hero Academia', 'Boku no Hero Academia 4th Season'],
    nextEpisode: 3,
    seasonHint: 4,
    latestAired: 25
  })
  assert.deepEqual(
    await resolveReleaseToTarget(
      parseReleaseTitle('[Group] My Hero Academia Season 4 Part 2 (BD 1080p)'),
      s4e3,
      { releaseTitle: '[Group] My Hero Academia Season 4 Part 2 (BD 1080p)' }
    ),
    { ok: false, reason: 'wrong_episode' }
  )
  // A ranged Part 2 pack still covers mid/late season episodes.
  const s4e15 = tgt({
    titles: ['My Hero Academia', 'Boku no Hero Academia 4th Season'],
    nextEpisode: 15,
    seasonHint: 4,
    latestAired: 25
  })
  assert.deepEqual(
    await resolveReleaseToTarget(
      parseReleaseTitle('[Group] My Hero Academia Season 4 Part 2 (13-25) (BD)'),
      s4e15,
      { releaseTitle: '[Group] My Hero Academia Season 4 Part 2 (13-25) (BD)' }
    ),
    { ok: true, episode: 15 }
  )
  // Matching partHint still soft-accepts an unnumbered Part 2 box.
  const part2 = tgt({
    titles: ['My Hero Academia Season 4 Part 2'],
    displayTitle: 'My Hero Academia Season 4 Part 2',
    nextEpisode: 1,
    seasonHint: 4,
    latestAired: 25
  })
  assert.deepEqual(
    await resolveReleaseToTarget(
      parseReleaseTitle('[Group] My Hero Academia Season 4 Part 2 (BD 1080p)'),
      part2,
      { releaseTitle: '[Group] My Hero Academia Season 4 Part 2 (BD 1080p)' }
    ),
    { ok: true, episode: 1 }
  )
})

await okAsync('movie installment packs do not soft-satisfy a TV episode', async () => {
  const ep40 = tgt({
    titles: ['Legend of the Galactic Heroes', 'Ginga Eiyuu Densetsu'],
    nextEpisode: 40,
    latestAired: 110
  })
  assert.ok(await unreadRefused('[Group] Ginga Eiyuu Densetsu Movies 1-2', ep40))
})

await okAsync('theatrical Episode One does not soft-satisfy a late TV episode', async () => {
  // Conan ep 1000 used to accept YakuboEncodes "Episode One" via soft-pack because the
  // title has no digit episode and looks like an unlabeled franchise rip.
  const ep1000 = tgt({
    listStatus: 'COMPLETED',
    nextEpisode: 1000,
    latestAired: 1000,
    titles: ['Detective Conan', 'Meitantei Conan', 'Conan']
  })
  assert.ok(await unreadRefused('[YakuboEncodes] Detective Conan - Episode One - The Great Detective Turned Small [BD 1080p]', ep1000))
})

await okAsync('NHK documentary does not soft-satisfy a TV episode', async () => {
  const ep1000 = tgt({
    listStatus: 'COMPLETED',
    nextEpisode: 1000,
    latestAired: 1000,
    titles: ['Detective Conan', 'Meitantei Conan', 'Conan']
  })
  assert.ok(await unreadRefused('ANIME MANGA EXPLOSION - Detective Conan [NHK Documentary]', ep1000))
})

ok('possible title overlap keeps franchise near-misses, drops junk', () => {
  const zorori = ['Motto! Majime ni Fumajime Kaiketsu Zorori 2nd Season']
  assert.equal(
    hasPossibleTitleOverlap('Motto! Majimeni Fumajime Kaiketsu Zorori Episode 50 H265 1080P', zorori),
    true
  )
  assert.equal(
    hasPossibleTitleOverlap('No-Intro Nintendo DS Decrypted ROMs 0001-6308', zorori),
    false
  )
  assert.equal(
    hasPossibleTitleOverlap('Everything', ['Oshiri Dandy the Young']),
    false
  )
  assert.equal(
    hasPossibleTitleOverlap('Dekai Manga Archive [Fall 2020]', ['Oshiri Dandy the Young']),
    false
  )
  // A newer season airing fills the 75-row feed; an unmarked head matches every season
  // and buries the one being searched. A marked spelling must already exist first.
  const pool = ['Mushoku Tensei', 'Mushoku Tensei II', 'Mushoku Tensei S2']
  assert.deepEqual(pickTitlesForOr(pool, 10, { seasonHint: 2 }).includes('Mushoku Tensei'), false)
  assert.ok(pickTitlesForOr(pool, 10, { seasonHint: 1 }).includes('Mushoku Tensei'))
  // A genuinely different alternate title is untouched even without a marker.
  const alt = pickTitlesForOr(['Mushoku Tensei II', 'Jobless Reincarnation'], 10, { seasonHint: 2 })
  assert.ok(alt.includes('Jobless Reincarnation'), String(alt))
})

ok('Part 2 year synonym matches continuous-numbered releases', () => {
  // Donghua Part 2 cours restart at 1 on AniList while fansubs keep counting. The year
  // synonym names the cour without "Part 2"; the bare-arc Part gate must not refuse it.
  const titles = expandTitleVariants(
    ['Bing Zhu Qi Hun Part 2', 'The Soul of Soldier Master Part 2', 'The Soul of Soldier Master (2023)'],
    { forSearch: ['Bing Zhu Qi Hun Part 2', 'The Soul of Soldier Master (2023)'] }
  ).titles
  assert.equal(partSplitFromTitles(titles), 2)
  const cour2 = {
    episode: 1,
    titles: ['Bing Zhu Qi Hun Part 2', 'The Soul of Soldier Master (2023)'],
    format: 'ONA',
    episodes: 12
  }
  // The offset is the prequel's length. AniList says Bing Zhu Qi Hun ran 12, so cour 2
  // episode 1 is 13 — read off the prequel, never off this cour's own count.
  assert.equal(resolveAbsoluteEpisodeForTarget({ ...cour2, priorPartEpisodes: 12 }), 13)
  // Uneven cours are the reason: a 13-episode part 1 puts episode 1 of part 2 at 14, and
  // the equal-length guess would have said 13 — a real episode of the prior cour, which
  // `allowedSearchEpisodes` would then hand to the wrong-episode gate as acceptable.
  assert.equal(resolveAbsoluteEpisodeForTarget({ ...cour2, priorPartEpisodes: 13 }), 14)
  // Shingeki no Kyojin: The Final Season Part 2 is the case in the wild — 12 episodes of
  // its own after a 16-episode part 1, and Erai ships its first episode as "- 17". Off
  // this cour's own length the answer would have been 13, which is an episode part 1
  // already used.
  assert.equal(
    resolveAbsoluteEpisodeForTarget({
      episode: 1,
      titles: ['Shingeki no Kyojin: The Final Season Part 2'],
      format: 'TV',
      episodes: 12,
      priorPartEpisodes: 16
    }),
    17
  )
  // No prequel length, no offset. Guessing one is what this replaced.
  assert.equal(resolveAbsoluteEpisodeForTarget(cour2), null)
  // The manual-search path only has the current entry's embedded relation. That is
  // sufficient and safe for Part 2: use the prior entry's declared length, while marking
  // the chain incomplete so a later Part 3 cannot be guessed from one hop.
  const modalPart2Relation = priorPartOffset({
    format: 'ONA',
    relations: {
      edges: [{ relationType: 'PREQUEL', node: { id: 1, format: 'ONA', episodes: 12 } }]
    }
  }, { titles: cour2.titles })
  assert.deepEqual(modalPart2Relation, { priorPartEpisodes: 12, priorChainComplete: false })
  assert.equal(resolveAbsoluteEpisodeForTarget({ ...cour2, ...modalPart2Relation }), 13)
  // Cour 3 needs every earlier part's length. One immediate prequel undercounts
  // (12 instead of 13+12) and would hand Part 1's E13 to the wrong-episode gate —
  // refuse unless the caller marks the prior as a complete chain walk.
  assert.equal(
    resolveAbsoluteEpisodeForTarget({
      ...cour2,
      titles: ['Bing Zhu Qi Hun Part 3'],
      priorPartEpisodes: 12
    }),
    null
  )
  assert.equal(
    resolveAbsoluteEpisodeForTarget({
      episode: 1,
      titles: ['Bing Zhu Qi Hun Part 3'],
      format: 'ONA',
      episodes: 12,
      priorPartEpisodes: 25,
      priorChainComplete: true
    }),
    26
  )
  // Incomplete chain must not unlock Part 3 even when a sum is passed.
  assert.equal(
    resolveAbsoluteEpisodeForTarget({
      episode: 1,
      titles: ['Bing Zhu Qi Hun Part 3'],
      format: 'ONA',
      episodes: 12,
      priorPartEpisodes: 25,
      priorChainComplete: false
    }),
    null
  )
  assert.equal(
    releaseMatchesTargetTitles(
      'The Soul of Soldier Master - 13 (B-Global Donghua 1920x1080 HEVC AAC MKV)',
      titles,
      { partHint: 2, wantedEpisodes: [1, 13], seasonalEpisode: 1 }
    ),
    true
  )
  // Still refuse a bare prior-cour line when the *only* match is a Part-tagged title.
  assert.equal(
    releaseMatchesTargetTitles(
      'Bing Zhu Qi Hun - 01',
      ['Bing Zhu Qi Hun Part 2'],
      { partHint: 2, wantedEpisodes: [1, 13], seasonalEpisode: 1 }
    ),
    false
  )
})

ok('a cour-native Part 2 title accepts releases that never say Part', () => {
  // AniList English is often "ORIENT Part 2" while Erai ships the romaji cour name.
  // partHint=2 from the English alternate must not refuse the matching Awajishima line.
  const titles = expandTitleVariants(
    ['ORIENT: Awajishima Gekitou-hen', 'ORIENT Part 2', 'Orient: The Battle of Awaji Island'],
    { forSearch: ['ORIENT: Awajishima Gekitou-hen', 'ORIENT Part 2'] }
  ).titles
  assert.equal(partSplitFromTitles(titles), 2)
  assert.equal(
    releaseMatchesTargetTitles(
      '[Erai-raws] Orient - Awajishima Gekitou-hen - 01 [1080p][HEVC]',
      titles,
      { partHint: 2, wantedEpisodes: [1, 13], seasonalEpisode: 1 }
    ),
    true
  )
  // Bare franchise head is still the prior cour.
  assert.equal(
    releaseMatchesTargetTitles(
      '[Erai-raws] Orient - 01 [1080p]',
      titles,
      { partHint: 2, wantedEpisodes: [1, 13], seasonalEpisode: 1 }
    ),
    false
  )
  // Part-stripped bare arc shared with the prior cour must stay refused (Dr. Stone New World).
  const stone = expandTitleVariants(
    ['Dr. STONE: NEW WORLD Part 2', 'Dr. Stone: New World (2023)'],
    { forSearch: ['Dr. STONE: NEW WORLD Part 2'] }
  ).titles
  assert.equal(
    releaseMatchesTargetTitles(
      '[Erai-raws] Dr. Stone - New World - 01 [1080p]',
      stone,
      { partHint: 2, seasonHint: 3, wantedEpisodes: [1, 48], seasonalEpisode: 1 }
    ),
    false
  )
})

await okAsync('Part 2 with no seasonHint accepts S02 as the cour label', async () => {
  // Liang Bu Yi Part 2 / No Doubt in Us Part 2: AniList has Part, groups ship S02.
  const titles = expandTitleVariants(
    ['Liang Bu Yi Part 2', 'No Doubt in Us Part 2'],
    { forSearch: ['Liang Bu Yi Part 2', 'No Doubt in Us Part 2'] }
  ).titles
  const target = {
    anilistId: 138351,
    title: 'Liang Bu Yi Part 2',
    english: 'No Doubt in Us Part 2',
    displayTitle: 'Liang Bu Yi Part 2',
    titles,
    nextEpisode: 1,
    absoluteEpisode: 13,
    year: 2021,
    format: 'ONA',
    latestAired: 12
  }
  const s2 = await parseReleaseTitle(
    'No Doubt in Us S02 VOSTFR 1080p WEB (Multi-Subs, Liang Bu Yi 2nd Season, No Doubt In Us 2nd Season)'
  )
  assert.deepEqual(
    await resolveReleaseToTarget(s2, target, {
      releaseTitle:
        'No Doubt in Us S02 VOSTFR 1080p WEB (Multi-Subs, Liang Bu Yi 2nd Season, No Doubt In Us 2nd Season)'
    }),
    { ok: true, episode: 1 }
  )
  const s1 = await parseReleaseTitle(
    'No Doubt in Us S01 VOSTFR 1080p WEB (Multi-Subs, Liang Bu Yi)'
  )
  assert.equal(
    (await resolveReleaseToTarget(s1, target, {
      releaseTitle: 'No Doubt in Us S01 VOSTFR 1080p WEB (Multi-Subs, Liang Bu Yi)'
    })).ok,
    false
  )
})

ok('a multi-season pack is not a claim to be its last season', () => {
  // `stripSeasonWords` reads one season out of a range, so "S01-S04" arrived at the season
  // veto looking like a bare "S04" and was refused for every earlier season. The box was
  // the only release of The Peak of True Martial Arts 3 on any index.
  // The season form `expandTitleVariants` emits for a season-3 entry, which is what the
  // release is actually compared against.
  assert.equal(titlesLooselyMatch('Zhen Wu Dianfeng S01-S04', 'Zhenwu Dianfeng 3rd Season'), true)
  // Both spellings of the same statement, which used to disagree: the worded range left
  // its second digit glued to the body ("Zhen Wu Dianfeng -4") and so never reached the
  // season test at all, while the scene form stripped clean and did.
  assert.equal(titlesLooselyMatch('Zhen Wu Dianfeng Seasons 1-4', 'Zhenwu Dianfeng 3rd Season'), true)
  assert.equal(stripSeasonWords('Zhen Wu Dianfeng Seasons 1-4').body, 'Zhen Wu Dianfeng')
  // The high end is the recorded season, matching what the `S01-S04` path already did.
  assert.equal(stripSeasonWords('Zhen Wu Dianfeng Seasons 1-4').season, 4)
  // The span has to actually hold the wanted season — a 1-2 box is not season 4.
  assert.equal(titlesLooselyMatch('Zhen Wu Dianfeng S01-S02', 'Zhenwu Dianfeng 4th Season'), false)
  assert.equal(titlesLooselyMatch('Zhen Wu Dianfeng Seasons 1-2', 'Zhenwu Dianfeng 4th Season'), false)
  // And a single declared season still disagrees with a different single season.
  assert.equal(titlesLooselyMatch('Zhen Wu Dianfeng S04', 'Zhenwu Dianfeng 3rd Season'), false)
  // A single worded season is untouched by the range pre-pass.
  assert.equal(stripSeasonWords('Dr. Stone Season 2').season, 2)
  assert.equal(stripSeasonWords('Attack on Titan Final Season').season, null)
})

ok('Season 2.5 labels ceil to the fansub S03 slot', () => {
  // AniList half-seasons (`Jiu Cang Miao Wo Season 2.5` / `第2.5季`) are the third cour;
  // Gecko ships them as DNAXCAT S03. Reading "2.5" as season 2 refused every S03 row.
  assert.equal(stripSeasonWords('Jiu Cang Miao Wo Season 2.5').season, 3)
  assert.equal(stripSeasonWords('九藏喵窝 第2.5季').season, 3)
  assert.equal(normalizeSeasonScript('Jiu Cang Miao Wo Season 2.5').includes('Season 3'), true)
  // The leading "2" inside "2.5" / expand's "2 5" is not a title-identity digit.
  const titles = expandTitleVariants(['Jiu Cang Miao Wo Season 2.5', 'DNAxCAT 2.5'], {
    forSearch: ['Jiu Cang Miao Wo Season 2.5'],
    seasonHint: 3
  }).titles
  assert.equal(
    numberBelongsToTitle(
      '[Gecko] DNAXCAT - S02E01 (Jiu Cang Miao Wo Season 2.5)',
      titles,
      2
    ),
    false
  )
})

ok('season 1 & 2 packs declare a span, not only season 1', () => {
  assert.deepEqual(releaseSeasonSpan('Kaiju Yi Zuo Shan season 1 & 2'), { lo: 1, hi: 2 })
  assert.deepEqual(releaseSeasonSpan('Some Show Season 1 and 2'), { lo: 1, hi: 2 })
  // Singular "Season N - EE" is episode adjacency, never a multi-season span.
  assert.equal(releaseSeasonSpan('[Group] Some Show Season 2 - 05 [1080p]'), null)
  assert.deepEqual(releaseSeasonSpan('Show (Seasons 1-3 + Specials)'), { lo: 1, hi: 3 })
})

await okAsync('Kaiju season 1 & 2 pack soft-accepts despite anitomy stealing ep 2', async () => {
  const line = 'Kaiju Yi Zuo Shan It Starts with a Mountain  开局一座山 season 1 & 2'
  const target = tgt({
    nextEpisode: 1,
    latestAired: 12,
    episodes: 12,
    format: 'ONA',
    titles: ['Kaiju Yi Zuo Shan'],
    nativeTitles: ['开局一座山']
  })
  const resolved = await resolveReleaseToTarget(await parseReleaseTitle(line), target, {
    releaseTitle: line
  })
  assert.deepEqual(resolved, { ok: true, episode: 1 })
  // A numbered single inside a span-named title still refuses the wrong episode.
  const single = 'Kaiju Yi Zuo Shan season 1 & 2 - 05'
  assert.equal(
    (
      await resolveReleaseToTarget(await parseReleaseTitle(single), target, {
        releaseTitle: single
      })
    ).reason,
    'wrong_episode'
  )
})

await okAsync('donghua Part 2 unlabeled pack accepts when season agrees', async () => {
  const line =
    '[AniArchive] Shushan Qi Xian Lu 2 [www][1920x1080][HEVC 10bit] (蜀山奇仙录 第2季) (Legend of Sho 2)'
  const target = tgt({
    nextEpisode: 1,
    latestAired: 10,
    episodes: 10,
    format: 'ONA',
    titles: ['Shushan Qi Xian Lu Part 2', 'Legend of Sho 2'],
    nativeTitles: ['蜀山奇仙录 第2季'],
    absoluteEpisode: 11
  })
  const r = await resolveReleaseToTarget(await parseReleaseTitle(line), target, {
    releaseTitle: line
  })
  assert.deepEqual(r, { ok: true, episode: 1 })
})

await okAsync('S01-S02 franchise-head pack matches a trailing-digit season title', async () => {
  const line = '[JRx7] 有药 | You Yao | Are you OK (S01-S02) (1080p No-Chi-Hardsub)'
  const titles = ['You Yao 2', 'Are you OK 2']
  assert.equal(
    releaseMatchesTargetTitles(line, titles, { seasonHint: 2 }),
    true
  )
  const target = tgt({
    nextEpisode: 1,
    latestAired: 24,
    episodes: 24,
    format: 'ONA',
    seasonHint: 2,
    absoluteEpisode: 13,
    titles,
    nativeTitles: ['有药2']
  })
  const r = await resolveReleaseToTarget(await parseReleaseTitle(line), target, {
    releaseTitle: line
  })
  assert.equal(r.ok, true)
  assert.equal(r.episode, 1)
})

await okAsync('Season 2.5 accepts S03 and refuses S02', async () => {
  const titles = expandTitleVariants(['Jiu Cang Miao Wo Season 2.5', 'DNAxCAT 2.5'], {
    forSearch: ['Jiu Cang Miao Wo Season 2.5'],
    seasonHint: 3
  }).titles
  const target = tgt({
    nextEpisode: 1,
    latestAired: 26,
    seasonHint: 3,
    format: 'ONA',
    titles
  })
  const s03 = '[Gecko] DNAXCAT - S03E01 (九藏喵窩; Jiu Cang Miao Wo Season 2.5) [TVER.WEB-DL]'
  const s02 = '[Gecko] DNAXCAT - S02E01 (九藏喵窩; Jiu Cang Miao Wo Season 2.5) [TVER.WEB-DL]'
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(s03), target, { releaseTitle: s03 })).ok,
    true
  )
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(s02), target, { releaseTitle: s02 })).ok,
    false
  )
})

await okAsync('a stacked donghua Part synonym still names the cour', async () => {
  // Tangmen lines stack `Chongfan Haotian` next to `Soul Land`; AniList also synonyms
  // the entry as Part 10. Exact body equality failed and the Part gate refused ep 001.
  const titles = [
    'Douluo Dalu: Chongfan Haotian',
    'Douluo Dalu Part 10',
    'Soul Land Part 10'
  ]
  assert.equal(
    releaseNamesCourNativePart(
      '[Tangmen][斗罗大陆 重返昊天][Douluo Dalu: Chongfan Haotian][Soul Land][2021][001]',
      titles,
      10
    ),
    true
  )
  const target = tgt({
    nextEpisode: 1,
    latestAired: 13,
    format: 'ONA',
    titles
  })
  const line =
    '[Tangmen][斗罗大陆 重返昊天][Douluo Dalu: Chongfan Haotian][Soul Land][2021][001][HEVC][1080P]'
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(line), target, { releaseTitle: line })).ok,
    true
  )
})

ok('a later season offsets by the prequel length, like a second cour', () => {
  // Groups that keep counting across a season break ship season 2 episode 1 as "- 28".
  // Nothing about that arithmetic cares whether the split was billed as a cour or a
  // season, but only "Part 2" used to reach it: Youkoso Japari Park 2 (27-episode season
  // 1, Erai's episode 1 is "- 28") missed with every episode of it on the index.
  const s2 = { episode: 1, titles: ['Youkoso Japari Park 2'], format: 'ONA', episodes: 12 }
  assert.equal(resolveAbsoluteEpisodeForTarget({ ...s2, seasonHint: 2, priorPartEpisodes: 27 }), 28)
  // The offset is the prequel's own length, never this season's — same as for cours.
  assert.equal(resolveAbsoluteEpisodeForTarget({ ...s2, seasonHint: 2, priorPartEpisodes: 39 }), 40)
  // No prequel length, no offset — guessing one is worse than leaving it unknown.
  assert.equal(resolveAbsoluteEpisodeForTarget({ ...s2, seasonHint: 2 }), null)
  // Season 3 needs the complete preceding chain; S2's length alone is not an absolute.
  assert.equal(resolveAbsoluteEpisodeForTarget({ ...s2, seasonHint: 3, priorPartEpisodes: 27 }), null)
  assert.equal(resolveAbsoluteEpisodeForTarget({ ...s2, seasonHint: 3, priorPartEpisodes: 54, priorChainComplete: true }), 55)
  // A first season is not offset from anything.
  assert.equal(resolveAbsoluteEpisodeForTarget({ ...s2, seasonHint: 1, priorPartEpisodes: 27 }), null)
})

ok('a named later ONA arc offsets by the prequel without Part/seasonHint', () => {
  // Fanren Yanjiabao: AniList has no Part digit and no seasonHint, but a 17-ep same-format
  // prequel. Continuous numbering is 18–21; without the offset abs stays null and only
  // mis-tagged late-franchise S01E173 samples show up as near-misses.
  assert.equal(
    resolveAbsoluteEpisodeForTarget({
      episode: 1,
      titles: ['Fanren Xiu Xian Zhuan: Yanjiabao Pu Zhan'],
      format: 'ONA',
      episodes: 4,
      priorPartEpisodes: 17,
      priorChainComplete: true
    }),
    18
  )
  assert.equal(resolveAbsoluteEpisodeForTarget({ episode: 1, titles: ['A Named Later Arc'],
    format: 'TV', episodes: 12, priorPartEpisodes: 17, priorChainComplete: false }), null)
  // A first cour must not invent an offset from a spurious prior.
  assert.equal(
    resolveAbsoluteEpisodeForTarget({
      episode: 1,
      titles: ['Fanren Xiu Xian Zhuan'],
      format: 'ONA',
      episodes: 17,
      seasonHint: 1,
      priorPartEpisodes: 17
    }),
    null
  )
})

ok('airing Part 2 with unknown episode count still uses the cour offset', () => {
  // Hokuto Part 2 ships episodes:null while airing. The old `epCount <= 1` movie-like
  // path treated Part 2 as installment index 2 and refused continuous S01E13.
  assert.equal(
    resolveAbsoluteEpisodeForTarget({
      episode: 1,
      titles: ['Hokuto no Ken: Kenou-gun Zako-tachi no Banka Part 2'],
      format: 'TV_SHORT',
      episodes: null,
      priorPartEpisodes: 12
    }),
    13
  )
})

ok('prequel chain sum covers Part 3 when earlier cours are resolvable', () => {
  const part1 = {
    id: 176577,
    format: 'TV_SHORT',
    episodes: 13,
    relations: { edges: [] }
  }
  const part2 = {
    id: 181835,
    format: 'TV_SHORT',
    episodes: 12,
    relations: {
      edges: [{ relationType: 'PREQUEL', node: { id: 176577, format: 'TV_SHORT', episodes: 13 } }]
    }
  }
  const part3 = {
    id: 185715,
    format: 'TV_SHORT',
    episodes: 13,
    relations: {
      edges: [{ relationType: 'PREQUEL', node: { id: 181835, format: 'TV_SHORT', episodes: 12 } }]
    }
  }
  const byId = new Map([
    [176577, part1],
    [181835, part2],
    [185715, part3]
  ])
  const walked = sumPrequelEpisodes(part3, { resolveMedia: (id) => byId.get(id) })
  assert.deepEqual(walked, { episodes: 25, complete: true, depth: 2 })
  assert.equal(sumPrequelEpisodes(part3, { resolveMedia: () => ({ ...part2, relations: undefined }) }).complete, false)
  assert.deepEqual(sumPrequelEpisodes({ ...part3, relations: { edges: [
    ...part3.relations.edges, { relationType: 'PREQUEL', node: { id: 999, format: 'TV_SHORT', episodes: 12 } }
  ] } }), { episodes: null, complete: false, depth: 0 })
  const offset = priorPartOffset(part3, {
    resolveMedia: (id) => byId.get(id),
    titles: ['SHIBUYA♡HACHI Part 3']
  })
  assert.deepEqual(offset, { priorPartEpisodes: 25, priorChainComplete: true })
  assert.equal(
    resolveAbsoluteEpisodeForTarget({
      episode: 1,
      titles: ['SHIBUYA♡HACHI Part 3'],
      format: 'TV_SHORT',
      episodes: 13,
      priorPartEpisodes: offset.priorPartEpisodes,
      priorChainComplete: offset.priorChainComplete
    }),
    26
  )
  // Without resolveMedia the walk stops after one hop — Part 3 must not use 12.
  assert.deepEqual(
    priorPartOffset(part3, { titles: ['SHIBUYA♡HACHI Part 3'] }),
    { priorPartEpisodes: null, priorChainComplete: false }
  )
})

await okAsync('a CJK film line numbers the installment inside the title', async () => {
  // Chinese release lines carry the film index in the name itself, so there is no
  // "Movie 2" token to find and no colon subtitle — the whole of the evidence is the
  // digit on the end of the native title. This refused the only rip of the film.
  const natives = ['星游记之风暴法米拉2']
  const rel = '[GM-Team][国漫电影][星游记之风暴法米拉2][Xing You Ji Zhi Feng Bao Fa Mi La Ⅱ][Movie][AVC&DDP][GB][1080P]'
  assert.equal(releaseCarriesNativeInstallmentTitle(rel, natives, 2), true)
  // The sibling film sitting beside it on the same index must still be refused.
  const rel1 = '[GM-Team][国漫电影][星游记之风暴法米拉1][Xing You Ji Zhi Feng Bao Fa Mi La Ⅰ][Movie][AVC&DDP][GB][1080P]'
  assert.equal(releaseCarriesNativeInstallmentTitle(rel1, natives, 2), false)
  // A franchise-head native title carries no digit, so it can never claim an installment.
  assert.equal(releaseCarriesNativeInstallmentTitle(rel, ['星游记之风暴法米拉'], 2), false)
  // Installment 1 is not an installment gate at all — see `resolveAbsoluteEpisodeForTarget`.
  assert.equal(releaseCarriesNativeInstallmentTitle(rel, natives, 1), false)
  const target = {
    anilistId: 116966,
    titles: ['Xing You Ji Fengbao Famila 2', 'Xing You Ji: Fengbao Famila 2'],
    nativeTitles: natives,
    nextEpisode: 1,
    latestAired: 1,
    absoluteEpisode: 2,
    format: 'ONA'
  }
  const parsed = await parseReleaseTitle(rel)
  assert.equal((await resolveReleaseToTarget(parsed, target, { releaseTitle: rel })).ok, true)
  const parsed1 = await parseReleaseTitle(rel1)
  assert.equal((await resolveReleaseToTarget(parsed1, target, { releaseTitle: rel1 })).ok, false)
})

ok('the continuous-numbering waiver names the absolute, not just any wanted episode', () => {
  // `wantedEpisodes` carries the seasonal `nextEpisode` alongside the absolute, and a
  // prior cour numbers its own episodes with exactly those seasonal numbers. Matching on
  // the list as a whole retired the bare-arc gate from episode 2 onward: every Part 1
  // file whose number happened to be the one we wanted walked straight through.
  const elided = elidedSegmentTitles('Soukyuu no Fafner: Dead Aggressor - THE BEYOND Part 4')[0]
  for (const ep of [1, 2, 3]) {
    assert.equal(
      releaseMatchesTargetTitles(`Soukyuu no Fafner: The Beyond - 0${ep}`, [elided], {
        partHint: 4,
        wantedEpisodes: [ep, 9 + ep],
        seasonalEpisode: ep,
        episodeSpan: null
      }),
      false,
      `bare part-1 file at episode ${ep} is a prior cour`
    )
  }
  // Without a stated seasonal episode there is nothing to tell the two apart, so the
  // gate stands rather than guessing.
  assert.equal(
    releaseMatchesTargetTitles('The Soul of Soldier Master - 13', ['The Soul of Soldier Master Part 2'], {
      partHint: 2,
      wantedEpisodes: [1, 13]
    }),
    false
  )
  // Same franchise-head problem the span waiver has: Exodus is a different 26-episode
  // series that shares the whole "Dead Aggressor" head, and its episode 12 is a wanted
  // number. The bodies have to match, with the episode taken off the line first.
  assert.equal(
    releaseMatchesTargetTitles(
      'Soukyuu no Fafner Dead Aggressor - Exodus - 12',
      ['Soukyuu no Fafner: Dead Aggressor - THE BEYOND Part 4'],
      { partHint: 4, wantedEpisodes: [1, 11, 12], seasonalEpisode: 1, episodeSpan: null }
    ),
    false
  )
})

ok('bracketed latin titles survive noise strip', () => {
  // Guodongsubs-style lines put the only latin name inside brackets. Blanking every
  // `[…]` left Xiaolü He Xiaolan / Beryl and Sapphire packs with an empty match stem.
  const rel =
    '[Guodongsubs][XiaoLv He XiaoLan][Beryl and Sapphire][1080P_HEVC_AAC][EP1-72][Hardsub][MKV]'
  const cleaned = stripReleaseNoise(rel)
  assert.ok(/Beryl and Sapphire/i.test(cleaned), cleaned)
  assert.ok(/XiaoLv He XiaoLan/i.test(cleaned), cleaned)
  assert.ok(!/Guodongsubs/i.test(cleaned), cleaned)
  assert.ok(!/EP1-72/i.test(cleaned), cleaned)
  assert.ok(!/1080P_HEVC_AAC/i.test(cleaned), cleaned)
  // Group/tech tags must stay discarded so ordinary Erai lines still match.
  assert.equal(stripReleaseNoise('[Erai-raws] Dr. Stone - 01 [1080p][Multiple Subtitle]'), 'Dr. Stone')
  assert.equal(
    releaseMatchesTargetTitles(rel, ['Beryl and Sapphire', 'XiaoLv He XiaoLan'], { wantedEpisodes: [1] }),
    true
  )
  // Bracket payloads are a *fallback*, read only when the line has no latin title
  // outside them. There is no test that separates `[Beryl and Sapphire]` from `[Anime
  // Time]` or `[Complete Batch]` — same shape, and any rule that keeps the first keeps
  // the rest. Merging them in prepended the group to the stem, and containment against
  // a short title then failed on the extra words.
  assert.equal(stripReleaseNoise('[Anime Time] Vinland Saga - 01 [1080p][HEVC]'), 'Vinland Saga')
  assert.equal(stripReleaseNoise('[Nekomoe kissaten] Yuru Camp - 03'), 'Yuru Camp')
  assert.equal(stripReleaseNoise('[Group] Show - 01 [Complete Batch]'), 'Show')
  assert.equal(stripReleaseNoise('[Group] Show - 01 [4DCC8634].mkv'), 'Show')
  for (const [line, title] of [
    ['[Anime Time] Vinland Saga - 01 [1080p]', 'Vinland Saga'],
    ['[Anime Time] Cowboy Bebop [S1 + Movie][Dual Audio][1080p BD]', 'Cowboy Bebop'],
    ['[Anime Time] Spy x Family (Season 01) [BD][1080p]', 'Spy x Family']
  ]) {
    assert.equal(
      releaseMatchesTargetTitles(line, [title], { wantedEpisodes: [1] }),
      true,
      `${title} must survive a multi-word group tag`
    )
  }
})

ok('first subtitle segment is a match stem for coined brands', () => {
  // AniList JP subtitle vs English scene rewrite: shared `Gotchanime` brand must match.
  const { titles } = expandTitleVariants(
    ['Gotchard Short Anime: Gotchanime - Furasu Koukou Nanafushigi wo Gotcha Seyo!'],
    { forSearch: ['Gotchard Short Anime: Gotchanime - Furasu Koukou Nanafushigi wo Gotcha Seyo!'] }
  )
  assert.ok(
    titles.some((t) => /^gotchard short anime gotchanime$/i.test(t.trim())),
    String(titles)
  )
  assert.equal(
    releaseMatchesTargetTitles(
      'Kamen Rider Gotchard Short Anime - Gotchanime ~ Gotcha Seven Wonders of Furasu High! ~ - 01',
      titles,
      {}
    ),
    true
  )
})

ok('Part 2 queries drop the bare Part-stripped body', () => {
  // Bare "oshiri tantei 7" / "5 oku nen button" only return prior-cour rows the Part gate
  // rejects — pure query_flood. Keep Part/Cour-tagged spellings.
  const oshiri = expandTitleVariants(['Oshiri Tantei 7 Part 2', 'Butt Detective 7 Part 2'], {
    forSearch: ['Oshiri Tantei 7 Part 2', 'Butt Detective 7 Part 2']
  })
  assert.ok(
    oshiri.searchQueries.some((q) => /part\s*2/i.test(q)),
    String(oshiri.searchQueries)
  )
  assert.ok(
    !oshiri.searchQueries.some((q) => /^oshiri tantei 7$/i.test(q.trim())),
    String(oshiri.searchQueries)
  )
  assert.ok(
    !oshiri.titles.some((t) => /^oshiri tantei 7$/i.test(t.trim())),
    String(oshiri.titles)
  )

  const button = expandTitleVariants(['5-Oku-nen Button Part 2'], {
    forSearch: ['5-Oku-nen Button Part 2']
  })
  assert.ok(button.searchQueries.some((q) => /part\s*2/i.test(q)), String(button.searchQueries))
  assert.ok(
    !button.searchQueries.some((q) => /^5 oku nen button$/i.test(q.trim())),
    String(button.searchQueries)
  )

  const orPool = [
    '5-Oku-nen Button Part 2',
    '5 oku nen button',
    '5-Oku-nen Button Cour 2'
  ]
  const picked = pickTitlesForOr(orPool, 10, { partHint: 2 })
  assert.ok(!picked.some((t) => /^5 oku nen button$/i.test(t.trim())), String(picked))
  assert.ok(picked.some((t) => /part\s*2|cour\s*2/i.test(t)), String(picked))
})

ok('colon-subtitle TV entries stay precise even though the franchise head is searched', () => {
  // "Balala the Fairies" alone fills the feed with Ocean Magic / Finding Melody / etc.
  // while Magic Star Fate Castle has zero index hits — audited as query_flood. A prior
  // fix excluded the head from search entirely, which broke ordinary colon-subtitle
  // shows that rely on it as their primary query (Rakudai Kenja, FMA Brotherhood —
  // see below). Reverted: the head is searched again for recall, and precision is
  // matchKeys' job, not the query list's — verified below.
  //
  // dropSupersetSearchQueries then treats the longer subtitle form as a "redundant"
  // superset of the bare head and drops it — correct for most colon-subtitle shows
  // (Rakudai Kenja doesn't want its 8-word subtitle searched) but exactly backwards
  // for a flood-prone franchise, where the longer form is the useful query and the
  // head is the noise. Its rescue step restores one entry-specific query per surviving
  // head; this show has two (EN title + pinyin native), so both must come back, not
  // just whichever the rescue happens to find first.
  const titles = ['Balala the Fairies: Magic Star Fate Castle', 'Balala Xiao Moxian: Mofa Xing Yuan Bao']
  const balala = expandTitleVariants(titles, { forSearch: titles })
  assert.ok(
    balala.searchQueries.some((q) => /magic star fate/i.test(q)),
    `EN entry-specific query missing: ${JSON.stringify(balala.searchQueries)}`
  )
  assert.ok(
    balala.searchQueries.some((q) => /mofa xing yuan/i.test(q)),
    `pinyin entry-specific query missing: ${JSON.stringify(balala.searchQueries)}`
  )
  assert.equal(
    releaseMatchesTargetTitles('[Group] Balala the Fairies: Ocean Magic - 05 [1080p].mkv', balala.titles, {}),
    false,
    'a different Balala season must not satisfy this target'
  )
  assert.equal(
    releaseMatchesTargetTitles('[Group] Balala the Fairies Magic Star Fate Castle - 05.mkv', balala.titles, {}),
    true,
    'the actual entry still matches'
  )
})

ok('colon-subtitle head is still the primary search query for ordinary shows', () => {
  // What the flood-prevention fix above must not cost: scene groups routinely release
  // long-subtitle shows under just the short head.
  const rakudai = expandTitleVariants(
    ['Rakudai Kenja no Gakuin Musou: Nidome no Tensei, S-Rank Cheat Majutsushi Boukenroku'],
    { forSearch: ['Rakudai Kenja no Gakuin Musou: Nidome no Tensei, S-Rank Cheat Majutsushi Boukenroku'] }
  )
  assert.equal(rakudai.searchQueries[0], 'rakudai kenja no gakuin musou', String(rakudai.searchQueries))
})

await okAsync('a release whose stated year contradicts the target is contradicted on its listing', async () => {
  // The resolver admits it; the listing verifier the picker consults (`listingContradiction`) refuses it, so it is never ranked.
  const target = tgt({ year: 1973, airing: false, titles: ['Doraemon'], rawSearchTitles: ['Doraemon'], searchQueries: ['doraemon'], nextEpisode: 926, latestAired: 1000 })
  assert.equal(await pickRefusal('[Ommex] Doraemon (2005) Episode 926 [ENG SUB][1080p x265 AAC]', target), 'release_year_mismatch')
  assert.equal(await pickRefusal('[Group] Doraemon (2005) Episode 926 [WEB-DL 1080p]', target), 'release_year_mismatch',
    'an explicit wrong year outranks source-tag uncertainty')
  const oneEntrySpecial = tgt({
    nextEpisode: 1,
    latestAired: 1,
    year: 2006,
    airing: false,
    format: 'SPECIAL',
    titles: ['Ghost in the Shell Stand Alone Complex', 'Koukaku Kidoutai STAND ALONE COMPLEX']
  })
  assert.notEqual(await pickRefusal('[Judas] Ghost in the Shell Stand Alone Complex (2026) - S01E06 [WEB] (Weekly)', oneEntrySpecial), null,
    'an episode above a one-entry target cannot waive an explicit twenty-year contradiction')
})

await okAsync('online source tags do not invent a production year', async () => {
  const target = tgt({
    nextEpisode: 1,
    latestAired: 26,
    year: 2002,
    evaluationYear: 2026,
    airing: false,
    seasonHint: 1,
    titles: ['Ghost in the Shell Stand Alone Complex'],
    searchQueries: ['ghost in the shell stand alone complex']
  })
  const tagOnly = '[Group] Ghost in the Shell Stand Alone Complex S01E01 [WEB-DL 1080p]'
  const resolved = await resolveReleaseToTarget(await parseReleaseTitle(tagOnly), target, {
    host: 'nyaa',
    releaseTitle: tagOnly
  })
  assert.equal(resolved.ok, true, JSON.stringify(resolved))

  const yearPinned = '[Group] Ghost in the Shell Stand Alone Complex (2002) S01E01 [WEB-DL 1080p]'
  const pinned = await resolveReleaseToTarget(await parseReleaseTitle(yearPinned), target, {
    host: 'nyaa',
    releaseTitle: yearPinned
  })
  assert.equal(pinned.ok, true, JSON.stringify(pinned))
})

ok('titles-only OR query is never a lone parenthesised group', () => {
  // Nyaa returns zero rows for `("A"|"B")` with no AND'd term after it — the bare
  // escalate silently found nothing until the parentheses were dropped.
  const bare = buildBaselineOrSearchSpecs(
    tgt({
      displayTitle: 'Yani Neko',
      titles: ['Yani Neko'],
      searchPriority: ['Yani Neko'],
      nextEpisode: 1,
      seasonHint: 1
    }),
    { maxTitles: 6 }
  ).find((s) => s.role === 'or_bare')
  assert.ok(bare, 'expected an or_bare spec')
  assert.equal(bare.q, '"Yani Neko"')
  assert.ok(!/^\(.*\)$/.test(bare.q), bare.q)
})

await okAsync('soft pack fallback for COMPLETED catalog batches', async () => {
  assert.equal(await packResolves(tgt({ listStatus: 'COMPLETED', nextEpisode: 1, latestAired: 12, titles: ['DearS'] }), '[Group] DearS 01-12 Batch'), true)
  assert.equal(await packResolves(tgt({ listStatus: 'CURRENT', nextEpisode: 1, latestAired: 12, titles: ['DearS'] }), '[Group] DearS 01-12 Batch'), true)
  // Eligible for every list status; only an explicit opt-out closes it.
  for (const listStatus of ['COMPLETED', 'PAUSED', 'CURRENT', 'PLANNING', 'DROPPED', 'REPEATING']) {
    assert.equal(packsAreAcceptable(tgt({ listStatus })), true, listStatus)
  }
  assert.equal(packsAreAcceptable(tgt({ listStatus: 'CURRENT', allowPackFallback: false })), false)
})

ok('a title with no distinctive spelling falls back to pack markers', () => {
  // "Black Cat" is its own romaji/english/userPreferred with no synonyms, and a 2025
  // show carries the phrase inside an English title — 75 rows of it, at every page.
  // AND'ing a second group is the only thing left that shrinks the result set.
  const specs = buildBaselineOrSearchSpecs(
    tgt({
      displayTitle: 'Black Cat',
      titles: ['Black Cat'],
      searchPriority: ['Black Cat'],
      nextEpisode: 1,
      seasonHint: 1
    }),
    {}
  )
  const pack = specs.find((s) => s.role === 'or_pack')
  assert.ok(pack, String(specs.map((s) => s.role)))
  assert.match(pack.q, /^\("black cat"\) \(batch\|complete\|BD\|DVD\)$/i)
  // Last in the ladder — it costs a request only when everything before it failed.
  assert.equal(specs[specs.length - 1].role, 'or_pack')
})

ok('an article-prefixed synonym does not disqualify the real title', () => {
  // "The Slayers" made "Slayers" look like a word carved out of a longer title, so the
  // query shipped as ("Slayers TV"|"the slayers") and matched nothing on the index.
  for (const [bare, article] of [['Slayers', 'The Slayers'], ['Bleach', 'The Bleach'], ['Promise', 'A Promise']]) {
    const picked = pickTitlesForOr(createBaselineTitles([bare, article]), 10, { seasonHint: 1 })
    assert.ok(picked.includes(bare), `${bare} dropped: ${picked}`)
  }
  // Words genuinely lifted out of a longer title are still dropped.
  assert.ok(!pickTitlesForOr(createBaselineTitles(['Fena: Pirate Princess', 'princess']), 10).includes('princess'))
  assert.ok(!pickTitlesForOr(createBaselineTitles(['Bakemonogatari', 'monogatari']), 10).includes('monogatari'))
})

ok('translated titles never reach a query', () => {
  // Nyaa's English-translated category is what this app searches, so a Spanish or
  // Polish spelling can only spend budget a real spelling needed.
  for (const t of [
    'Mushoku Tensei II: Reencarnación desde cero',
    'Me Apaixonei pela Vilã!',
    'Konosuba Sois béni monde',
    'Było sobie życie',
    'Siamo fatti così'
  ]) {
    assert.equal(isNonSearchableLocaleTitle(t), true, t)
  }
  // Symbols are not a language — these are the shows' real names.
  for (const t of ['C³', 'Ranma ½', 'SPY×FAMILY', 'Fate/kaleid liner Prisma☆Illya', 'Steins;Gate']) {
    assert.equal(isNonSearchableLocaleTitle(t), false, t)
  }
  // ASCII translations carry no accent to spot, so ani.zip's language map is the tell.
  const keys = localeTitleKeys({ titles: { 'x-jat': 'serial experiments lain', en: 'Serial Experiments Lain', pl: 'Wirtualna Lain' } })
  assert.equal(isNonSearchableLocaleTitle('Wirtualna Lain', keys), true)
  assert.equal(isNonSearchableLocaleTitle('serial experiments lain', keys), false)
  // And they are gone from the query funnel, not merely ranked down.
  const titles = createBaselineTitles(['Watashi no Oshi wa Akuyaku Reijou', 'Me Enamoré de la Villana'])
  assert.ok(!titles.some((t) => /enamor/i.test(t)), String(titles))
})

ok('the title budget covers distinct names before spellings of one name', () => {
  // orTitleNoiseScore folds the pool index into its score, so every title scored
  // uniquely and generation order decided everything: Mushoku Tensei II Part 2 spent
  // all 14 slots on "Jobless Reincarnation" permutations (Season 2 / S2 / (2024) /
  // Cour 2) and never reached the romaji Erai-raws actually uses.
  const titles = createBaselineTitles([
    'Mushoku Tensei: Jobless Reincarnation Season 2 Part 2',
    'Mushoku Tensei: Jobless Reincarnation S2 Part 2',
    'Mushoku Tensei: Jobless Reincarnation Season 2 (2024)',
    'Mushoku Tensei: Jobless Reincarnation Season 2 Cour 2',
    'Mushoku Tensei II: Isekai Ittara Honki Dasu Part 2'
  ])
  const picked = pickTitlesForOr(titles, 6, { seasonHint: 2 })
  assert.ok(
    picked.some((t) => /Isekai Ittara Honki Dasu/i.test(t)),
    `romaji crowded out: ${picked}`
  )
})

await okAsync('a split cour is searchable under its parent season', async () => {
  // Most groups never split the cour: AniList's "Part 2 episode 1" ships as
  // "Mushoku Tensei S2 - 13" and "Mahoutsukai no Yome S2 - 24", counting straight
  // through the season. No Part-2 spelling matches those, so whole groups
  // (SubsPlease, ASW) were invisible on exactly the shows AniList splits.
  const parents = parentSeasonTitles(
    ['Mushoku Tensei: Jobless Reincarnation Season 2 Part 2', 'Mahoutsukai no Yome SEASON 2 Part 2'],
    2
  )
  assert.ok(parents.includes('Mushoku Tensei S2'), String(parents))
  assert.ok(parents.includes('Mahoutsukai no Yome S2'), String(parents))
  // Season-marked, so the unmarked-sequel-head rule has nothing to drop.
  assert.ok(parents.every((t) => /\bS\d|Season \d/i.test(t)), String(parents))
  assert.deepEqual(parentSeasonTitles(['Some Show'], 1), [])

  const specs = buildBaselineOrSearchSpecs(
    tgt({
      displayTitle: 'Mushoku Tensei II: Isekai Ittara Honki Dasu Part 2',
      titles: ['Mushoku Tensei: Jobless Reincarnation Season 2 Part 2'],
      searchPriority: ['Mushoku Tensei: Jobless Reincarnation Season 2 Part 2'],
      nextEpisode: 1,
      mappedEpisode: 13,
      seasonHint: 2
    }),
    { includeAbsolute: true }
  )
  const parent = specs.find((s) => s.role === 'or_episode_parent')
  assert.ok(parent, String(specs.map((s) => s.role)))
  assert.match(parent.q, /"Mushoku Tensei S2"/)
  // The season-continuous number has to ride along, or the name alone finds cour 1.
  assert.ok(orQueryEpisodeTokens(parent.q).includes('13'), parent.q)
})

await okAsync('a Cour/Part ordinal is not an episode number', async () => {
  // "Season 2 Cour 2" parsed as episode 2, so a whole-cour box set resolved as episode
  // 2 of the season and was rejected as the wrong episode.
  const box = await parseReleaseTitle('[ZeroBuild] Mushoku Tensei: Jobless Reincarnation Season 2 Cour 2 (WEB CR 1080p x264 8-bit E-AC-3)')
  assert.equal(String(box.episodeNumber ?? ''), '')
  // The ordinal only loses when that number appears nowhere else in the name.
  const numbered = await parseReleaseTitle('[Group] Some Show Cour 2 - 03 [1080p]')
  assert.equal(String(numbered.episodeNumber ?? ''), '03')
  const sameNumber = await parseReleaseTitle('[Group] Some Show Season 2 - 02 [1080p]')
  assert.equal(String(sameNumber.episodeNumber ?? ''), '02')
})

await okAsync('a cour/season box set is a pack, not a numbered single', async () => {
  const done = tgt({ listStatus: 'COMPLETED', nextEpisode: 1, seasonHint: 2, titles: ['Some Show Season 2', 'Some Show S2'] })
  assert.equal(await packResolves(done, '[Group] Some Show S2 [BD 1080p]'), true)
  // The span digits must not be the only reason it passes — a real single still fails.
  assert.ok(await unreadRefused('[Group] Some Show Season 2 - 05 [1080p]', done))
  assert.ok(await unreadRefused('[Group] Some Show S02E05 [1080p]', done))
})

ok('a one-word head split off a comma is not a search stem', () => {
  // "Watashi" phrase-matches half of Nyaa; the enriched stem covers everything it would.
  const stems = titleStems('Watashi, Nouryoku wa Heikinchi de tte Itta yo ne!')
  assert.ok(!stems.includes('Watashi'), String(stems))
  assert.ok(stems.some((s) => /^Watashi Nouryoku/.test(s)), String(stems))
  // Multi-word heads are untouched — those are real short forms.
  assert.ok(titleStems('Kaguya-sama wa Kokurasetai: Tensai-tachi no Renai Zunousen')
    .includes('Kaguya-sama wa Kokurasetai'))
  assert.ok(titleStems('Fate/stay night: Unlimited Blade Works').includes('Fate/stay night'))
})

ok('a pack ranks like a single — size is handled by file selection, not by rank', () => {
  const engine = defaultSortEngine()
  const settingsLike = { resolution: '1080', sortEngine: engine }
  const make = (title, episodeNumber, seeders) => {
    const r = {
      title,
      seeders,
      trusted: false,
      parseObject: { videoResolution: '1080', episode_number: episodeNumber },
      preferenceRank: 50
    }
    enrichResultScores(r, { preferredResolution: '1080', preferredCodecs: engine.preferredCodecs })
    return r
  }
  const single = make('[Group] Some Show - 01 [1080p]', '01', 5)
  const batch = make('[Group] Some Show 01-12 [1080p]', '01-12', 900)
  // Same encode, far better seeded → the batch wins on the ordinary sort. Only the
  // wanted episode's file is downloaded, so it costs no more than the single would.
  assert.ok(compareReleaseCandidates(batch, single, { settings: settingsLike }) < 0)
  // The span is still knowable — the download path needs it to pick files.
  assert.equal(episodeSpanRank(single), 0)
  assert.equal(episodeSpanRank(batch), 1)
  assert.equal(episodeSpanRank(make('[Group] Some Show [1080p BD]', null, 900)), 1)
})

ok('only the wanted episode is taken out of a pack', () => {
  const pack = [
    '[Group] Some Show - 01 [1080p].mkv',
    '[Group] Some Show - 02 [1080p].mkv',
    '[Group] Some Show - 03 [1080p].mkv',
    '[Group] Some Show - NCOP [1080p].mkv'
  ]
  assert.deepEqual(wantedEpisodeFileIndexes(pack, [2]), [1])
  assert.deepEqual(wantedEpisodeFileIndexes(pack, [1, 3]), [0, 2])
  // Extras never count as an episode, whatever number follows them.
  assert.equal(episodeFromFileName('[Group] Some Show - NCOP [1080p].mkv'), null)
  // Underscored / bare-number batch naming still resolves.
  assert.equal(episodeFromFileName('Some_Show_07.mkv'), 7)
  assert.equal(episodeFromFileName('Some Show 07 (BD 1080p).mkv'), 7)
  assert.equal(episodeFromFileName('[Group] Some Show S02E05 [1080p].mkv'), 5)
  // Resolutions, codecs and bit depths are not episodes.
  assert.equal(episodeFromFileName('Some Show [1080p][x265][10bit].mkv'), null)

  // `Ep01` glued to its number: the bare-number scan needs a delimiter on both sides,
  // so these read as nothing at all and a whole pack became unselectable. Found on an
  // Elysium FLCL pack, where every file is `FLCL.EP<n>(BD...)`.
  assert.equal(episodeFromFileName('[Elysium]FLCL.EP3(BD.1080p.AAC)[2469E954].mkv'), 3)
  assert.equal(episodeFromFileName('[ANIX] Fullmetal Alchemist Brotherhood - Ep01 [BD 1080p].mkv'), 1)
  assert.equal(episodeFromFileName('[Group] Some Show - EP01 [1080p].mkv'), 1)
  assert.equal(episodeFromFileName('[Group] Some Show Ep 01 [1080p].mkv'), 1)
  // A bare `E` must stay unaccepted or codec tags become episodes.
  assert.equal(episodeFromFileName('[Group] Some Show [E-AC-3][1080p].mkv'), null)
  // …and with nothing after the episode, `.EP3` is shaped like a file extension. The
  // extension strip ate it, so a torrent *name* (no container suffix) parsed as nothing
  // while the same name plus `.mkv` worked.
  assert.equal(episodeFromFileName('FLCL.EP3'), 3)
  assert.equal(episodeFromFileName('Show.Name.EP03'), 3)
  assert.equal(episodeFromFileName('FLCL.EP12'), 12)
  assert.equal(episodeFromFileName('FLCL.EP3.mkv'), 3)
  // Real extensions and trailing tags must still be stripped.
  assert.equal(episodeFromFileName('Show.Name.mkv'), null)
  assert.equal(episodeFromFileName('Show.Name.720p'), null)

  // A `v2` revision binds onto the number, putting the delimiter the bare scan wants on
  // the far side of it. Whole BD packs ship that way, and every such file read as no
  // episode — the pack matched the show, selected nothing, and fell back to downloading
  // all 28 files to watch one. Found live on `[sam] Hunter x Hunter (2011)`.
  assert.equal(episodeFromFileName('[sam] Hunter x Hunter (2011) - 001v2 [BD 1080p FLAC] [5AE61C15].mkv'), 1)
  assert.equal(episodeFromFileName('[sam] Hunter x Hunter (2011) - 013v2 [BD 1080p FLAC].mkv'), 13)
  assert.equal(episodeFromFileName('[Group] Show - 01v3 [1080p].mkv'), 1)
  // Only `v` + digit passes; resolution and codec tags must stay unparsed.
  assert.equal(episodeFromFileName('Some Show [1080p][x265][10bit].mkv'), null)
  assert.deepEqual(
    wantedEpisodeFileIndexes(
      [
        'HxH S1\\Extras\\[sam] Hunter x Hunter (2011) - NCED 01v2 [BD 1080p FLAC].mkv',
        'HxH S1\\[sam] Hunter x Hunter (2011) - 001v2 [BD 1080p FLAC].mkv',
        'HxH S1\\[sam] Hunter x Hunter (2011) - 002v2 [BD 1080p FLAC].mkv'
      ],
      [1]
    ),
    [1]
  )
  assert.deepEqual(
    wantedEpisodeFileIndexes(
      [1, 2, 3].map((n) => `[Elysium]FLCL(BD)\\[Elysium]FLCL.EP${n}(BD.1080p.AAC).mkv`),
      [3]
    ),
    [2]
  )

  // No opinion → caller downloads everything. Never "select nothing".
  assert.deepEqual(wantedEpisodeFileIndexes(pack, []), [])
  assert.deepEqual(wantedEpisodeFileIndexes(pack, [99]), [])
  assert.deepEqual(wantedEpisodeFileIndexes(['Some Show [1080p].mkv'], [1]), [])
})

ok('ordinary file selection treats an explicit other season as a veto', () => {
  // An episode number alone is not a season identity. This shape occurs in broad S01/S02
  // packs, where both files are E01; only the S02 file may satisfy a Season 2 request.
  const mixedSeasons = [
    'Pack/Example Saga S01E01.mkv',
    'Pack/Example Saga S02E01.mkv'
  ]
  assert.deepEqual(wantedEpisodeFileIndexes(mixedSeasons, [1], { seasonHint: 2 }), [1])
  assert.deepEqual(wantedEpisodeFileIndexes(mixedSeasons, [1], { seasonHint: 1 }), [0])
  // A filename that does not state a season remains selectable: the selector may not infer
  // a contrary season from silence. The stricter target/file oracle decides certification.
  assert.deepEqual(
    wantedEpisodeFileIndexes(['Pack/Example Saga - 01.mkv'], [1], { seasonHint: 2 }),
    [0]
  )
  assert.deepEqual(
    wantedEpisodeFileIndexes(['Pack/Example Saga 02x01.mkv', 'Pack/Example Saga 03x01.mkv'], [1], { seasonHint: 2 }),
    [0]
  )
})

ok('file names state an episode in a bracket, glued to an extra kind, or under a season folder of an extras list', () => {
  // Real packs: Yaoguai Mingdan (98862), [Anime-Keep] Whistle (183), [GuodongSubs] Luo Xiao Hei Zhan Ji (102663), [SkyWalks] Fox
  // Spirit Matchmaker S2 (102599), [SubsPlease]/[Judas]/[EMBER] Tomozaki OVA (127363), Renkin San-kyuu Magical Pokaan (1489).
  const yaoguai = 'Yaoguai Mingdan S1 + S2 + Special EP'
  assert.deepEqual(episodesFromFileName(`${yaoguai}/Yaoguai Mingdan Season 1/Yaoguai Mingdan - 01 - 720p.mp4`), [1])
  assert.deepEqual(episodesFromFileName(`${yaoguai}/Yaoguai Mingdan Season 1/Yaoguai Mingdan - 02 - 720p.mp4`), [2])
  // The second season's folder lists its special too: its files stay extras, never the first season's episode 1.
  assert.deepEqual(episodesFromFileName(`${yaoguai}/Yaoguai Mingdan Season 2 + Special/Yaoguai Mingdan S2 - 01 - 1080p.mp4`), [])
  assert.deepEqual(episodesFromFileName('Pack S1 + Specials/Specials S1/Pack - 01.mkv'), [])
  assert.deepEqual(episodesFromFileName('[Anime-Keep] Whistle 01-39/[Anime-Keep]_Whistle_[01].avi'), [1])
  assert.deepEqual(episodesFromFileName('[GuodongSubs] Luo Xiao Hei/[SoftSubs]/[SoftSubs][EP01][314.38 MB][641332CE].mp4'), [1])
  assert.deepEqual(episodesFromFileName('[SkyWalks][Fox Spirit Matchmaker][S2][01_14-14_27]/[SkyWalks][狐妖小红娘][Fox Spirit Matchmaker][S2][01_14][简体][720P].mp4'), [1])
  assert.deepEqual(episodesFromFileName('[SkyWalks][Fox Spirit Matchmaker][S2][08_21][简体][720P].mp4'), [8])
  const extra = { allowContentExtras: true }
  assert.deepEqual(episodesFromFileName('[SubsPlease] Jaku-Chara Tomozaki-kun - OVA1 (1080p) [08C3243D].mkv', extra), [1])
  assert.deepEqual(episodesFromFileName('[Judas] Jaku-Chara Tomozaki-kun - OVA02.mkv', extra), [2])
  assert.deepEqual(episodesFromFileName('EMBER/OVA/S01OVA01-After the ending [798605A2].mkv', extra), [1])
  assert.deepEqual(episodesFromFileName('[Tsundere] Renkin San-Kyuu Magical Pokaan - SP1 [DVDRip h264 768x576 FLAC][4CB9E322].mkv', extra), [1])
  assert.deepEqual(episodesFromFileName('Show - SP01 [1080p].mkv', extra), [1])
  assert.deepEqual(episodesFromFileName('[Froth-Bite]Magical_Pokan_-_Special1[C463668F].mp4', extra), [1])
  // Without the extras allowance those stay extras, `Special1[CRC]` too.
  assert.deepEqual(episodesFromFileName('[SubsPlease] Jaku-Chara Tomozaki-kun - OVA1 (1080p) [08C3243D].mkv'), [])
  assert.deepEqual(episodesFromFileName('[Froth-Bite]Magical_Pokan_-_Special1[C463668F].mp4'), [])
  // Never an episode: a resolution after the kind word, a bracketed resolution, size, CRC, year, version or bit depth, two bracketed
  // counts, or a pair counting down.
  assert.deepEqual(episodesFromFileName('Show OVA 720p.mkv', extra), [])
  assert.deepEqual(episodesFromFileName('Show - OVA [1080p].mkv', extra), [])
  for (const name of ['[Grp] Show [720].mkv', '[Grp] Show [480].mkv', '[Grp] Show [1080].mkv', '[Grp] Show [12345678].mkv', '[Grp] Show [ABCD1234].mkv',
    '[Grp] Show [2019].mkv', '[Grp] Show [314.38 MB].mkv', '[Grp] Show [v2].mkv', '[Grp] Show [10bit].mkv', '[Grp] Show [10-bit][8bit].mkv',
    '[Grp] Show [01][02].mkv', '[Grp] Show [14_01].mkv', '[Grp] Show [00].mkv']) {
    assert.deepEqual(episodesFromFileName(name), [], name)
  }
})

console.log('pending decisions')
ok('a miss becomes a decision a day after the episode aired, and a held one never does', () => {
  const HOUR = 60 * 60 * 1000
  const now = Date.parse('2026-08-10T12:00:00Z')
  const ev = (over, extra = {}) => ({
    anilistId: 1,
    episode: 4,
    status: 'skipped',
    reason: 'no_match',
    updatedAt: now - over,
    ...extra
  })
  const aired = (over) => () => now - over

  // The clock is the episode's airing time, not the attempt.
  assert.equal(pendingDecisions([ev(0)], { now, airedAt: aired(23 * HOUR) }).length, 0)
  assert.equal(pendingDecisions([ev(0)], { now, airedAt: aired(25 * HOUR) }).length, 1)

  // A ladder hold is "this group is late", not "this group is not coming". Asking the user
  // to decide while the sweep is still widening the ladder every poll is the failure mode
  // the 24-hour clock exists to avoid, and it would fire on every airing show at once.
  const held = ev(0, { reason: 'wrong_group', detail: { heldUntil: now + HOUR } })
  assert.equal(pendingDecisions([held], { now, airedAt: aired(72 * HOUR) }).length, 0)
  // Once the hold's own deadline passes, the group not showing up is evidence.
  const expired = ev(0, { reason: 'wrong_group', detail: { heldUntil: now - HOUR } })
  assert.equal(pendingDecisions([expired], { now, airedAt: aired(72 * HOUR) }).length, 1)
  // A hold that never says when it ends is not held forever: the decision clock decides. Reading
  // it as held kept an episode whose group never came off the banner for good.
  const openEnded = ev(0, { reason: 'wrong_group' })
  assert.equal(pendingDecisions([openEnded], { now, airedAt: aired(72 * HOUR) }).length, 1)
  assert.equal(pendingDecisions([openEnded], { now, airedAt: aired(23 * HOUR) }).length, 0)

  // In-flight and finished rows are not decisions, and neither is a download the user paused.
  for (const status of ['queued', 'downloading', 'ready', 'matched', 'candidate']) {
    assert.equal(pendingDecisions([ev(0, { status })], { now, airedAt: aired(72 * HOUR) }).length, 0, status)
  }
  assert.equal(pendingDecisions([ev(0, { reason: 'paused' })], { now, airedAt: aired(72 * HOUR) }).length, 0)
  // `failed` is retriable, and is still a decision — nothing else is going to make it.
  assert.equal(pendingDecisions([ev(0, { status: 'failed' })], { now, airedAt: aired(72 * HOUR) }).length, 1)

  // Dismissal is per episode, never per show.
  const two = [ev(0), ev(0, { episode: 5 })]
  const kept = pendingDecisions(two, { now, airedAt: aired(72 * HOUR), dismissed: [decisionKey(1, 4)] })
  assert.deepEqual(kept.map((d) => d.episode), [5])

  // Oldest first: a list that reshuffles as new misses arrive is one nobody works through.
  const byAge = pendingDecisions(
    [ev(0, { episode: 9 }), ev(0, { episode: 2 })],
    { now, airedAt: (e) => now - (e.episode === 9 ? 30 * HOUR : 200 * HOUR) }
  )
  assert.deepEqual(byAge.map((d) => d.episode), [2, 9])
})

ok('a dismissal does not outlive the miss it silenced', () => {
  // Dismissing episode 4 and then grabbing it must not silence the *next* time episode 4
  // misses — that is the one case where the user would genuinely want asking again.
  const dismissed = [decisionKey(1, 4), decisionKey(1, 5)]
  const queue = [
    { anilistId: 1, episode: 4, status: 'ready', updatedAt: 1 },
    { anilistId: 1, episode: 5, status: 'skipped', reason: 'no_match', updatedAt: 1 }
  ]
  assert.deepEqual(pruneDismissed(dismissed, queue), [decisionKey(1, 5)])
  assert.deepEqual(pruneDismissed(dismissed, []), [])
  assert.deepEqual(pruneDismissed([], queue), [])
})

console.log('per-episode downloads')
ok('the download list names the episodes, not the pack', () => {
  const MB = 1000 * 1000
  const file = (name, length, downloaded, done = false) => ({ name, path: name, length, downloaded, done })
  const files = [
    file('[Group] Some Show - 01 [1080p].mkv', 500 * MB, 500 * MB, true),
    file('[Group] Some Show - 02 [1080p].mkv', 500 * MB, 250 * MB),
    file('[Group] Some Show - 03 [1080p].mkv', 500 * MB, 0),
    // Subtitle and font files are never dropped from a selection and are never episodes.
    { name: 'subs/[Group] Some Show - 01.ass', path: 'subs/[Group] Some Show - 01.ass', length: 40 * 1000, downloaded: 40 * 1000, done: true }
  ]
  const rows = describeEpisodeFiles(files, { keep: new Set([0, 1]) })
  // Only video rows, and the `.ass` is not one of them.
  assert.equal(rows.length, 3)
  assert.deepEqual(rows.map((r) => r.episode), [1, 2, 3])
  // The index is the position in the *torrent's* file list, because that is what a drop
  // has to name. Filtering out the subtitle track must not renumber the rows.
  assert.deepEqual(rows.map((r) => r.index), [0, 1, 2])
  assert.deepEqual(rows.map((r) => r.wanted), [true, true, false])
  assert.equal(rows[1].progress, 0.5)
  assert.equal(rows[2].progress, 0)

  // Completion is the client's flag, never the derived percentage. Pieces straddle file
  // boundaries, so a file can read 100% of its byte range with its last piece in flight —
  // reporting that as "done" tells someone to play a file that is not there yet.
  assert.equal(rows[0].done, true)
  const nearlyThere = describeEpisodeFiles([file('[G] Show - 04 [1080p].mkv', 100, 100, false)])
  assert.equal(nearlyThere[0].progress, 1)
  assert.equal(nearlyThere[0].done, false, 'a full byte range is not completion')

  // No wanted list at all — a manual add, or a session restored without one. The whole
  // torrent is the unit, so nothing is greyed out as skipped.
  const manual = describeEpisodeFiles(files)
  assert.deepEqual(manual.map((r) => r.wanted), [true, true, true])

  // A zero-length file is `done` on arrival in WebTorrent and would divide by zero here.
  const empty = describeEpisodeFiles([file('[G] Show - 05 [1080p].mkv', 0, 0, true)])
  assert.equal(empty[0].progress, 1)
  assert.ok(Number.isFinite(empty[0].progress))

  assert.deepEqual(describeEpisodeFiles(null), [])
  assert.deepEqual(describeEpisodeFiles([null, undefined]), [])

  // The per-file identity is injected, not computed here — it is a client-side derivation and
  // this module is shared. It has to reach the row, because re-pointing which episode a file
  // is (the "wrong episode?" correction) is a `setHash` call keyed by exactly this.
  const identified = describeEpisodeFiles(files, { fileHash: (f) => `h:${f.name}` })
  assert.equal(identified[0].fileHash, 'h:[Group] Some Show - 01 [1080p].mkv')
  // Absent resolver must not put `undefined` through the bridge and into a lookup.
  assert.equal(rows[0].fileHash, '')
})

ok('multi-episode files match on every episode they carry', () => {
  // Real Bakugan pack shape: Netflix two-parters shipped one file per pair. Reading
  // only the opening number made every even episode unfindable, which dropped the
  // selection to empty and had the client take all 50 files to watch one.
  const lazy = [
    'Bakugan.Battle.Planet.S01.1080p.NF.WEB-DL.DDP5.1.x264-LAZY\\Bakugan.Battle.Planet.S01E01.1080p.NF.WEB-DL.DDP5.1.x264-LAZY.mkv',
    'Bakugan.Battle.Planet.S01.1080p.NF.WEB-DL.DDP5.1.x264-LAZY\\Bakugan.Battle.Planet.S01E02E03.1080p.NF.WEB-DL.DDP5.1.x264-LAZY.mkv',
    'Bakugan.Battle.Planet.S01.1080p.NF.WEB-DL.DDP5.1.x264-LAZY\\Bakugan.Battle.Planet.S01E04E05.1080p.NF.WEB-DL.DDP5.1.x264-LAZY.mkv',
    'Bakugan.Battle.Planet.S01.1080p.NF.WEB-DL.DDP5.1.x264-LAZY\\Bakugan.Battle.Planet.S01E24.1080p.NF.WEB-DL.DDP5.1.x264-LAZY.mkv'
  ]
  assert.deepEqual(wantedEpisodeFileIndexes(lazy, [3]), [1], 'ep 3 lives in the E02E03 file')
  assert.deepEqual(wantedEpisodeFileIndexes(lazy, [2]), [1])
  assert.deepEqual(wantedEpisodeFileIndexes(lazy, [5]), [2])
  assert.deepEqual(wantedEpisodeFileIndexes(lazy, [1]), [0])
  assert.deepEqual(wantedEpisodeFileIndexes(lazy, [24]), [3])
  // A pair spanning two wanted episodes is still one file, not two hits.
  assert.deepEqual(wantedEpisodeFileIndexes(lazy, [2, 3]), [1])
  // Episodes the pack genuinely lacks still mean "no opinion".
  assert.deepEqual(wantedEpisodeFileIndexes(lazy, [99]), [])

  // Selection used to read a numbered subtitle as the episode and then deselect the real
  // video. The worker treats only video files as candidates, so the pure selector must too.
  const subtitleFirst = [
    'subs/Example Saga S02E01.ass',
    'video/Example Saga S02E01.mkv'
  ]
  assert.deepEqual(wantedEpisodeFileIndexes(subtitleFirst, [1]), [1])

  // The run itself, independent of selection.
  assert.deepEqual(explicitEpisodesFromTitle('Show.S01E02E03.1080p.mkv'), [2, 3])
  assert.deepEqual(explicitEpisodesFromTitle('Show.S01E02-E03.1080p.mkv'), [2, 3])
  assert.deepEqual(explicitEpisodesFromTitle('Show.S01E02-03.1080p.mkv'), [2, 3])
  assert.deepEqual(explicitEpisodesFromTitle('Show.S01E24.1080p.mkv'), [24])
  assert.deepEqual(explicitEpisodesFromTitle('Show - 02-03 [1080p].mkv'), [2, 3])
  assert.deepEqual(explicitEpisodesFromTitle('Show - 04 [1080p].mkv'), [4])
  assert.deepEqual(explicitEpisodesFromTitle('Show [1080p].mkv'), [])
  // Language / part suffixes sit after the run and must not extend it.
  assert.deepEqual(explicitEpisodesFromTitle('Show.S01E41E42.It.1080p.mkv'), [41, 42])
  assert.deepEqual(explicitEpisodesFromTitle('Show.S01E70E71.Part2.1080p.mkv'), [70, 71])
  assert.deepEqual(explicitEpisodesFromTitle('Show.S01E02E03E04.mkv'), [2, 3, 4])
  // A resolution hanging off a dash is not the next episode.
  assert.deepEqual(explicitEpisodesFromTitle('Show.S01E02-720p.mkv'), [2])
  assert.deepEqual(explicitEpisodesFromTitle('Show.S01E05-1080p.mkv'), [5])
  // Backwards or implausible runs collapse to the opener.
  assert.deepEqual(explicitEpisodesFromTitle('Show.S01E05-02.mkv'), [5])
  assert.deepEqual(explicitEpisodesFromTitle('Show.S01E02-99.mkv'), [2])

  // The single-value reader keeps its old contract: where the file starts.
  assert.equal(episodeFromFileName('Show.S01E02E03.1080p.mkv'), 2)
  assert.deepEqual(episodesFromFileName('Show.S01E02E03.1080p.mkv'), [2, 3])
})

ok('OVA / Special targets pick extras files out of a parent pack', () => {
  const yuru = [
    'Yuru Camp\\OVA\\Show - S00E01 - Room Camp.mkv',
    'Yuru Camp\\OVA\\Show - S00E02 - Tall-Tale Camp.mkv',
    'Yuru Camp\\Season 1\\Show - S01E01 - Mount Fuji.mkv',
    'Yuru Camp\\Season 1\\Show - S01E02 - Welcome to the Outdoor Activity Club.mkv'
  ]
  // OVA ep1 must not also pull S01E01.
  assert.deepEqual(wantedEpisodeFileIndexes(yuru, [1], { extrasTarget: true }), [0])
  assert.deepEqual(wantedEpisodeFileIndexes(yuru, [2], { extrasTarget: true }), [1])
  // Ordinary TV ep1 prefers the main-series file over S00E01.
  assert.deepEqual(wantedEpisodeFileIndexes(yuru, [1]), [2])

  const wolf = [
    "Wolf's Rain\\Wolfs.Rain.01.Multi.mkv",
    "Wolf's Rain\\Wolfs.Rain.Ova. E27.Multi.mkv",
    "Wolf's Rain\\Wolfs.Rain.Ova. E28.Multi.mkv",
    "Wolf's Rain\\Wolfs.Rain.Ova. E29.Multi.mkv",
    "Wolf's Rain\\Wolfs.Rain.Ova. E30.Final.Multi.mkv"
  ]
  // Absolute OVA numbering with no ani.zip map: take every OVA file, not the TV pack.
  assert.deepEqual(wantedEpisodeFileIndexes(wolf, [1], { extrasTarget: true }), [1, 2, 3, 4])
  assert.equal(episodeFromFileName(wolf[1], { allowContentExtras: true }), 27)

  const mob = [
    'Pack\\Mob Psycho 100 - 01.mkv',
    'Pack\\Season 02\\Mob Psycho 100 Season 02 - 01.mkv',
    'Pack\\Season 02\\OVA\\Mob Psycho 100 S2 OVA.mkv',
    'Pack\\Specials\\Mob Psycho 100 - S00E01.mkv',
    'Pack\\NC\\ED Episode 01.mkv'
  ]
  // Mini targets prefer S00/Specials over the S2 OVA featurette.
  assert.deepEqual(
    wantedEpisodeFileIndexes(mob, [1], { extrasTarget: true, extrasKind: 'mini' }),
    [3]
  )
  // Without kind: S2 OVA parses as ep 2 ("S2"), S00E01 as ep 1.
  assert.deepEqual(wantedEpisodeFileIndexes(mob, [1], { extrasTarget: true }), [3])
  assert.deepEqual(wantedEpisodeFileIndexes(mob, [2], { extrasTarget: true }), [2])
  // Junk NCED stays null even when content extras are allowed.
  assert.equal(episodeFromFileName('Show - NCED 01.mkv', { allowContentExtras: true }), null)

  // Dedicated OVA series pack (Hellsing Ultimate): files are normally numbered with no
  // OVA/Special token. extrasTarget still falls back to ordinary episode matching so
  // ep 3 selects file 03 — not the whole 1-10 pack and not a wrong-file extras miss.
  const hellsing = [
    '[CBM] Hellsing Ultimate 1-10 Complete\\[CBM]_Hellsing_Ultimate_-_01_-_[1080p-AC3].mkv',
    '[CBM] Hellsing Ultimate 1-10 Complete\\[CBM]_Hellsing_Ultimate_-_02_-_[1080p-AC3].mkv',
    '[CBM] Hellsing Ultimate 1-10 Complete\\[CBM]_Hellsing_Ultimate_-_03_-_[1080p-AC3].mkv',
    '[CBM] Hellsing Ultimate 1-10 Complete\\[CBM]_Hellsing_Ultimate_-_04_-_[1080p-AC3].mkv',
    '[CBM] Hellsing Ultimate 1-10 Complete\\[CBM]_Hellsing_Ultimate_-_10_-_[1080p-AC3].mkv'
  ]
  assert.deepEqual(
    wantedEpisodeFileIndexes(hellsing, [3], { extrasTarget: true, extrasKind: 'ova' }),
    [2]
  )
  assert.equal(episodeFromFileName(hellsing[2], { allowContentExtras: true }), 3)
  assert.equal(isReleaseExtraTitle(hellsing[2]), false)
})

await okAsync('dedicated NCED/NCOP releases do not satisfy a normal TV episode', async () => {
  // Live seadex_curated miss: SeaDex-best `[sam] … NCED 01v2` resolved as HxH 2011 ep 1
  // because anitomy reports episode 01 and resolve never asked whether the release *is*
  // a creditless ending. File selection already skipped NCED inside packs.
  const hxh = tgt({
    anilistId: 11061,
    nextEpisode: 1,
    absoluteEpisode: 1,
    latestAired: 148,
    episodes: 148,
    format: 'TV',
    year: 2011,
    airing: false,
    titles: ['Hunter x Hunter (2011)', 'HUNTER×HUNTER (2011)', 'HxH']
  })
  const nced = '[sam] Hunter x Hunter (2011) - NCED 01v2 [BD 1080p FLAC] [ED142E86].mkv'
  const ncop = '[sam] Hunter x Hunter (2011) - NCOP 01v2 [BD 1080p FLAC].mkv'
  const creditless = '[sam] Hunter x Hunter (2011) - Creditless ED 01 [BD 1080p].mkv'
  const good = '[sam] Hunter x Hunter (2011) - 001v2 [BD 1080p FLAC] [5AE61C15].mkv'
  const packWithExtras = '[sam] Hunter x Hunter (2011) Season 1 + NCED + NCOP [BD 1080p FLAC]'

  assert.equal(isDedicatedJunkExtraTitle(nced), true)
  assert.equal(isDedicatedJunkExtraTitle(ncop), true)
  assert.equal(isDedicatedJunkExtraTitle(creditless), true)
  assert.equal(isDedicatedJunkExtraTitle(good), false)
  // Season packs that merely list NCED among bonus tracks still hold the show.
  assert.equal(isDedicatedJunkExtraTitle(packWithExtras), false)

  // Refused on the listing (the picker's `listingContradiction`), SeaDex id-addressed rows too.
  for (const title of [nced, ncop, creditless]) {
    assert.ok(await unreadRefused(title, hxh), title)
    assert.ok(await unreadRefused(title, hxh, { seadex: true, host: 'seadex' }), title)
  }
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(good), hxh, { releaseTitle: good })).ok,
    true
  )
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(packWithExtras), hxh, {
      seadex: true,
      host: 'seadex',
      releaseTitle: packWithExtras
    })).ok,
    true
  )

  // When SeaDex marks the NCED as best, pick must still take the real episode.
  const pick = await pickAcceptableRelease(
    [
      {
        title: nced,
        seeders: 50,
        trusted: true,
        seadex: true,
        seadexBest: true,
        host: 'seadex',
        infoHash: '36bc3b0eb2af6bfa4e8b71bb3327b3e3ec66b8da',
        size: 50e6
      },
      {
        title: good,
        seeders: 5,
        trusted: true,
        seadex: true,
        host: 'seadex',
        infoHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        size: 400e6
      }
    ],
    hxh,
    settings({ allowUntrustedDownloads: true, trustedFirst: false }),
    {}
  )
  assert.equal(pick.ok, true)
  assert.equal(pick.item?.title, good)

  // AniList entries whose *name* is the junk word keep their own CM/PV releases.
  const cmTarget = tgt({
    nextEpisode: 1,
    latestAired: 2,
    format: 'ONA',
    titles: ['Puzzle & Dragons CM', 'Puzzle and Dragons CM']
  })
  const cmRelease = 'Puzzle and Dragons CM - 01 [720p]'
  assert.equal(isDedicatedJunkExtraTitle(cmRelease), true)
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(cmRelease), cmTarget, {
      releaseTitle: cmRelease
    })).ok,
    true
  )
  // So does an entry named with `Sample` (`Shomin Sample - 08` is no sample clip of episode 8).
  const sampleTarget = tgt({ nextEpisode: 8, latestAired: 12, titles: ['Lantern Sample'] })
  const sampleRelease = '[Grp] Lantern Sample - 08 [720p].mkv'
  assert.equal(isDedicatedJunkExtraTitle(sampleRelease), true)
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(sampleRelease), sampleTarget, { releaseTitle: sampleRelease })).ok, true)
})

await okAsync('the junk-extra veto reads the release identity, not the episode title', async () => {
  // `menu`, `preview` and `trailer` are ordinary English words. Testing the whole release
  // line refused real episodes whose fansub title happened to carry one, and a leading
  // `[CM]` group tag did the same. The veto reads the same stem the matcher does.
  const show = tgt({
    nextEpisode: 7,
    absoluteEpisode: 7,
    latestAired: 12,
    episodes: 12,
    format: 'TV',
    airing: true,
    titles: ['Some Show']
  })
  const episodeTitles = [
    '[Group] Some Show - 07 - Trailer Park Boys [1080p].mkv',
    '[Group] Some Show - 07 - The Menu of Truth [1080p].mkv',
    '[Group] Some Show - 07 - Preview of the Storm [1080p].mkv',
    '[HnY] Some Show 07 SUB - The Creditless Hour (854x480 RAW DVD-Rip).mkv'
  ]
  for (const title of episodeTitles) {
    assert.equal(isDedicatedJunkExtraTitle(title), false, title)
    const res = await resolveReleaseToTarget(await parseReleaseTitle(title), show, { releaseTitle: title })
    assert.notEqual(res.reason, 'junk_extra', title)
  }
  // `[CM]` in the group slot names a group.
  assert.equal(isDedicatedJunkExtraTitle('[CM] Some Show - 07 [1080p]'), false)

  // Other direction: a season tag or an NC range used to buy a dedicated creditless
  // release a pass, because both read as "pack markers". Ending on the extra wins.
  assert.equal(isDedicatedJunkExtraTitle('[Group] Some Show S01 - NCED 01 [BD]'), true)
  assert.equal(isDedicatedJunkExtraTitle('[Group] Some Show - NCOP 1-3'), true)
  assert.equal(isDedicatedJunkExtraTitle('[Group] Some Show - NCED'), true)
  // Season-tagged and NC-ranged lines are refused by the title gate before the veto is
  // reached, so the predicate is what this asserts; the HxH block above covers the
  // resolve path end to end.
  for (const title of ['[Group] Some Show S01 - NCED 07 [BD]', '[Group] Some Show - NCOP 1-3']) {
    assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(title), show, { releaseTitle: title })).ok, false, title)
  }
  // A pack whose *last word* is the bonus track is still the pack.
  assert.equal(isDedicatedJunkExtraTitle('[Group] Some Show 01-12 NCED'), false)
  assert.equal(isDedicatedJunkExtraTitle('[Group] Some Show Season 2 Batch + NCED + NCOP'), false)
})

ok('sort Sum order beats seeder hard-gate (HEVC vs AVC)', () => {
  const engine = defaultSortEngine()
  const settingsLike = { resolution: '1080', sortEngine: engine }
  for (const row of SORT_SCORE_ORDER_CASES) {
    const make = (spec) => {
      const r = {
        title: spec.title,
        seeders: spec.seeders,
        trusted: false,
        parseObject: { videoResolution: '1080' },
        preferenceRank: 50
      }
      enrichResultScores(r, { preferredResolution: '1080', preferredCodecs: engine.preferredCodecs })
      return r
    }
    const a = make(row.a)
    const b = make(row.b)
    const cmp = compareWithSortEngine(a, b, { sortEngine: engine, settings: settingsLike })
    const winner = cmp < 0 ? 'a' : cmp > 0 ? 'b' : null
    assert.equal(
      winner,
      row.prefer,
      `${row.id}: prefer ${row.prefer} got ${winner}; scores ${formatScoreBreakdown(a, { sortEngine: engine, settings: settingsLike }).total} vs ${formatScoreBreakdown(b, { sortEngine: engine, settings: settingsLike }).total}`
    )
  }
})

console.log('golden corpus')
for (const row of [...SEARCH_STEM_CORPUS, ...LIVE_QUERY_CORPUS]) {
  ok(`corpus:${row.id}`, () => {
    const { searchQueries, titles } = expandTitleVariants(row.inputTitles, {
      forSearch: row.inputTitles,
      seasonHint: row.seasonHint || undefined
    })
    for (const re of row.mustIncludeStem || []) {
      assert.ok(
        searchQueries.some((q) => re.test(q)),
        `${row.id}: expected stem ${re} in ${JSON.stringify(searchQueries)}`
      )
    }
    for (const re of row.mustNotIncludeStem || []) {
      assert.ok(
        !searchQueries.some((q) => re.test(q)),
        `${row.id}: forbidden stem ${re} in ${JSON.stringify(searchQueries)}`
      )
    }
    if (row.primaryMustInclude?.length) {
      const primary = searchQueries[0] || ''
      for (const re of row.primaryMustInclude) {
        assert.ok(re.test(primary), `${row.id}: primary stem ${primary} should match ${re}`)
      }
    }
    for (const release of row.mustMatchRelease || []) {
      assert.equal(
        releaseMatchesTargetTitles(release, titles, {
          seasonHint: row.seasonHint || undefined,
          partHint: row.partHint || undefined
        }),
        true,
        `${row.id}: should match ${release}`
      )
    }
    for (const release of row.mustNotMatchRelease || []) {
      assert.equal(
        releaseMatchesTargetTitles(release, titles, {
          seasonHint: row.seasonHint || undefined,
          partHint: row.partHint || undefined
        }),
        false,
        `${row.id}: must not match ${release}`
      )
    }
    // Live cheap+expand query assertions only when explicitly opted in.
    // Legacy budgetMust* rows targeted the retired 4-slot ranker — stems/releases remain.
    if (row.episode && row.assertLiveQueries) {
      const target = tgt({
        nextEpisode: row.episode,
        seasonHint: row.seasonHint || undefined,
        absoluteEpisode: row.absoluteEpisode || undefined,
        title: row.inputTitles?.[0],
        english: row.inputTitles?.[1],
        displayTitle: row.inputTitles?.[0],
        titles,
        searchQueries,
        preferredGroup: undefined
      })
      const cheap = buildCheapSearchQueries(target, settings(), { maxQueries: 3 })
      const qs = buildSearchQueries(target, settings(), { maxQueries: row.budgetMaxQueries || 13 })
      assert.ok(qs.length > 0, `${row.id}: expected production queries, got none`)
      for (const re of row.budgetMustInclude || []) {
        assert.ok(
          liveOrCovers(re, qs, row.episode),
          `${row.id}: live query missing ${re} @ ep ${row.episode} in ${JSON.stringify(qs.map((q) => q.q))}`
        )
      }
      for (const re of row.budgetMustNotInclude || []) {
        assert.ok(
          !cheap.some((q) => re.test(q.q)),
          `${row.id}: cheap wave forbidden ${re} in ${JSON.stringify(cheap.map((q) => q.q))}`
        )
      }
    }
  })
}

ok('simple title bag mirrors baseline createTitles season rewrite', () => {
  const titles = createSimpleTitles(['Foo Season 2', 'Bar 2nd Season', 'x'])
  assert.ok(titles.some((t) => /Foo S2/i.test(t)))
  assert.ok(titles.some((t) => /Bar S2/i.test(t)))
  // Ultra-short brands stay for match-only (K/X/F); not dropped as noise.
  assert.ok(titles.some((t) => /^x$/i.test(t)))
})

ok('cheap wave stays ≤3 and includes dashed + alt twin', () => {
  const qs = buildCheapSearchQueries(
    tgt({
      nextEpisode: 1,
      seasonHint: 1,
      searchQueries: ['Adachi and Shimamura', 'adashima', 'Adachi to Shimamura'],
      titles: ['Adachi and Shimamura', 'Adachi to Shimamura']
    }),
    settings(),
    { maxQueries: 3 }
  )
  assert.ok(qs.length <= 3)
  assert.ok(qs.some((q) => /adachi\s+to\s+shimamura\s+-\s+01/i.test(q.q)))
})

ok('expand wave adds Season N romaji without duplicating cheap qs', () => {
  const target = tgt({
    nextEpisode: 4,
    absoluteEpisode: 16,
    seasonHint: 2,
    searchQueries: [
      'girlfriend girlfriend S2',
      'kanojo mo kanojo S2',
      'girlfriend girlfriend 2nd Season'
    ],
    titles: ['Kanojo mo Kanojo Season 2', 'Girlfriend, Girlfriend Season 2']
  })
  const cheap = buildCheapSearchQueries(target, settings(), { maxQueries: 3 })
  const expand = buildExpandSearchQueries(target, settings(), {
    maxQueries: 10,
    excludeQs: cheap.map((q) => q.q)
  })
  const live = [...cheap, ...expand]
  assert.ok(expand.every((q) => !cheap.some((c) => c.q === q.q)))
  // Season N dashed often lands in cheap; expand then adds SxxExx / ordinal / Roman.
  assert.ok(live.some((q) => /kanojo\s+mo\s+kanojo\s+Season\s+2\s+-\s+04/i.test(q.q)))
  assert.ok(expand.some((q) => /kanojo\s+mo\s+kanojo\s+(?:S02E04|2nd\s+Season\s+-\s+04|II\s+-\s+04)/i.test(q.q)))
})

console.log('nyaa HTML transport')
// One real listing row, verbatim from nyaa.si, including the comments anchor that
// shares the /view/ prefix and the HTML entity in the title.
const NYAA_ROW_HTML = `
<tr class="danger">
  <td><a href="/?c=1_2" title="Anime - English-translated"><img src="/x.png" class="category-icon"></a></td>
  <td colspan="2">
    <a href="/view/1651324#comments" class="comments" title="6 comments"><i class="fa fa-comments-o"></i>6</a>
    <a href="/view/1651324" title="[Anime Time] Re:Zero (Season 01 + Director&#39;s Cut) [Batch]">[Anime Time] Re:Zero (Season 01 + Director&#39;s Cut) [Batch]</a>
  </td>
  <td class="text-center">
    <a href="/download/1651324.torrent"><i class="fa fa-fw fa-download"></i></a>
    <a href="magnet:?xt=urn:btih:FBC22EEE1D56D57A6F8D6F105151FB4C94915852&amp;dn=x&amp;tr=http%3A%2F%2Fnyaa.tracker.wf%3A7777%2Fannounce"><i class="fa fa-fw fa-magnet"></i></a>
  </td>
  <td class="text-center">26.7 GiB</td>
  <td class="text-center" data-timestamp="1679332450">2023-03-20 17:14</td>
  <td class="text-center">303</td>
  <td class="text-center">89</td>
  <td class="text-center">12174</td>
</tr>
<tr class="success">
  <td><a href="/?c=1_2" title="Anime"><img src="/x.png"></a></td>
  <td colspan="2"><a href="/view/2095511" title="[SubsPlease] Show - 01 (1080p) [ABCD1234].mkv">[SubsPlease] Show - 01 (1080p) [ABCD1234].mkv</a></td>
  <td class="text-center">
    <a href="/download/2095511.torrent"></a>
    <a href="magnet:?xt=urn:btih:ace4b3b8c0602426c22cc4b34be91b89a9804c5c&amp;dn=y"></a>
  </td>
  <td class="text-center">1.4 GiB</td>
  <td class="text-center" data-timestamp="1775656994">2026-04-08 14:03</td>
  <td class="text-center">1,204</td>
  <td class="text-center">0</td>
  <td class="text-center">9331</td>
</tr>`

ok('parses both listing rows', () => {
  assert.equal(parseNyaaHtml(NYAA_ROW_HTML).length, 2)
})
ok('the comments anchor never wins the title', () => {
  const [row] = parseNyaaHtml(NYAA_ROW_HTML)
  // "6 comments" shares the /view/ href prefix; only the bare view href is the title.
  assert.equal(row.title, "[Anime Time] Re:Zero (Season 01 + Director's Cut) [Batch]")
})
ok('row class carries trusted / remake', () => {
  const [remake, trusted] = parseNyaaHtml(NYAA_ROW_HTML)
  assert.equal(remake.remake, true)
  assert.equal(remake.trusted, false)
  assert.equal(trusted.trusted, true)
  assert.equal(trusted.remake, false)
})
ok('reads size and seeders from the trailing columns', () => {
  const [remake, trusted] = parseNyaaHtml(NYAA_ROW_HTML)
  assert.equal(remake.size, '26.7 GiB')
  assert.equal(remake.seeders, 303)
  // Thousands separators appear once a torrent is popular enough to matter.
  assert.equal(trusted.seeders, 1204)
})
ok('carries the row\'s own Nyaa category, independent of the search scope', () => {
  const [remake, trusted] = parseNyaaHtml(NYAA_ROW_HTML)
  assert.equal(remake.category, '1_2')
  assert.equal(trusted.category, '1_2')
  const xml = `<rss><channel><item>
    <title>[Exiled-Destiny] Comic Party: Revolution Complete (Dual Audio)</title>
    <link>https://nyaa.si/download/124406.torrent</link>
    <nyaa:infoHash>44edfc7247d8aadd112734fcd79682473a6c109e</nyaa:infoHash>
    <nyaa:seeders>7</nyaa:seeders>
    <nyaa:categoryId>1_2</nyaa:categoryId>
    <nyaa:category>Anime - English-translated</nyaa:category>
  </item><item>
    <title>[Grp] Show - 01 VOSTFR</title>
    <link>https://nyaa.si/download/2.torrent</link>
    <nyaa:infoHash>bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb</nyaa:infoHash>
    <nyaa:categoryId>1_3</nyaa:categoryId>
  </item><item>
    <title>[Grp] Show - 02</title>
    <link>https://nyaa.si/download/3.torrent</link>
    <nyaa:infoHash>cccccccccccccccccccccccccccccccccccccccc</nyaa:infoHash>
  </item></channel></rss>`
  const [english, french, unstated] = parseNyaaRssXml(xml, { host: 'nyaa' })
  assert.equal(english.category, '1_2')
  assert.equal(french.category, '1_3')
  // No category stated: nothing invented, and the field is absent rather than empty.
  assert.equal('category' in unstated, false)
  assert.equal(nyaaCategory('Anime - English'), '')
  // sukebei reuses the ids for other things (`1_2` is doujinshi there): no category at all.
  assert.equal('category' in parseNyaaRssXml(xml, { host: 'sukebei' })[0], false)
  assert.equal('category' in parseNyaaHtml(NYAA_ROW_HTML, { host: 'sukebei' })[0], false)
  assert.equal(nyaaCategory(' 1_4 '), '1_4')
})
ok('lowercases the infoHash out of the magnet', () => {
  const [row] = parseNyaaHtml(NYAA_ROW_HTML)
  assert.equal(row.infoHash, 'fbc22eee1d56d57a6f8d6f105151fb4c94915852')
})
ok('link keeps the .torrent shape RSS provides', () => {
  const [row] = parseNyaaHtml(NYAA_ROW_HTML)
  assert.equal(row.link, 'https://nyaa.si/download/1651324.torrent')
})
ok('no sort key unless asked — default listing is newest-first like RSS', () => {
  assert.equal(nyaaHtmlUrl({ q: 'test' }), 'https://nyaa.si/?f=0&c=1_2&q=test')
})
ok('sort and paging are emitted only when they change the result', () => {
  assert.equal(
    nyaaHtmlUrl({ q: 'test', sort: 'seeders', order: 'desc', page: 2 }),
    'https://nyaa.si/?f=0&c=1_2&q=test&s=seeders&o=desc&p=2'
  )
  assert.ok(!nyaaHtmlUrl({ q: 'test', sort: 'seeders', page: 1 }).includes('p='))
})
ok('empty query yields no url', () => {
  assert.equal(nyaaHtmlUrl({ q: '   ' }), '')
})

ok('RSS titles decode HTML entities before matching', () => {
  const xml = `<rss><channel><item>
    <title><![CDATA[[Bereke Scrubs] Eureka Seven AO - Final Episode - Lord Don&#39;t Slow Me Down [720p]]]></title>
    <link>https://nyaa.si/download/1.torrent</link>
    <nyaa:infoHash>aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa</nyaa:infoHash>
    <nyaa:seeders>8</nyaa:seeders>
    <nyaa:trusted>no</nyaa:trusted>
    <nyaa:remake>no</nyaa:remake>
    <nyaa:size>500 MiB</nyaa:size>
  </item></channel></rss>`
  const [row] = parseNyaaRssXml(xml, { host: 'nyaa' })
  assert.match(row.title, /Don't Slow Me Down/)
  assert.ok(!row.title.includes('&#39;'))
})

console.log('title expansion hygiene')
ok('a stem that already states its season gets no second one', () => {
  // "mushokutensei s2p2 Season 2" and "mushoku tensei ii S2" are strings no release
  // carries. They cost match time and are extra chances to match the wrong show.
  assert.equal(declaresSeasonAlready('mushokutensei s2p2'), true)
  assert.equal(declaresSeasonAlready('mushoku tensei s2'), true)
  assert.equal(declaresSeasonAlready('mushoku tensei ii'), true)
  assert.equal(declaresSeasonAlready('Show Season 2'), true)
  assert.equal(declaresSeasonAlready('Show Part 2'), true)
  // …but a plain title still gets its season forms generated.
  assert.equal(declaresSeasonAlready('mushoku tensei'), false)
  assert.equal(declaresSeasonAlready('kakegurui'), false)
})
ok('a marker left without its number is not a title', () => {
  assert.equal(isDanglingStructuralStem('Mushoku Tensei Jobless Reincarnation Season'), true)
  assert.equal(isDanglingStructuralStem('Show Part'), true)
  // Numbered or named ones are real and must survive — this is what Erai indexes.
  assert.equal(isDanglingStructuralStem('Ishura 2nd Season'), false)
  assert.equal(isDanglingStructuralStem('Attack on Titan Final Season'), false)
  assert.equal(isDanglingStructuralStem('Show Season 2'), false)
  assert.equal(isDanglingStructuralStem('Mushoku Tensei'), false)
})

console.log('bare sequel digit before an extras marker')
ok('a sequel digit is a season even when an extra follows it', () => {
  // "KonoSuba 3 - OVA 01" is season 3's bonus episode. Read as null it satisfied the
  // season 1 target, because the episode "01" lined up. Extras are the releases most
  // likely to carry a bare sequel digit — they are named for the season that shipped them.
  assert.equal(releaseSeasonFromTitle('Kono Subarashii Sekai ni Shukufuku wo! 3 - OVA 01'), 3)
  assert.equal(releaseSeasonFromTitle('Kono Subarashii Sekai ni Shukufuku wo! 3 OVA'), 3)
  assert.equal(releaseSeasonFromTitle('Kono Subarashii Sekai ni Shukufuku o! 3 Bonus Stage'), 3)
  assert.equal(releaseSeasonFromTitle('Kono Subarashii Sekai ni Shukufuku wo! 2 - Special'), 2)
  assert.equal(releaseSeasonFromTitle('Show 3 NCED'), 3)
})
ok('the plain sequel-digit and title-digit rules are unchanged', () => {
  assert.equal(releaseSeasonFromTitle('Kono Subarashii Sekai ni Shukufuku wo! 3 - 01'), 3)
  assert.equal(releaseSeasonFromTitle('Psycho-Pass 2 - 01'), 2)
  // A leading numeral with no word before it is a name, not a season.
  assert.equal(releaseSeasonFromTitle('86 - 01'), null)
  assert.equal(releaseSeasonFromTitle('Ranma 1/2 - 01'), null)
})

console.log('season gate vs id-addressed hosts')
await okAsync('an explicit wrong season is rejected even from an id-addressed host', async () => {
  // KonoSuba: AnimeTosho served a season-1 BluRay pack for the season-2 target because
  // `host === 'animetosho'` waived the season check wholesale.
  const target = tgt({ nextEpisode: 1, seasonHint: 2, titles: ['Kono Subarashii Sekai ni Shukufuku wo! 2', 'KonoSuba'] })
  const title = "KonoSuba.God's.Blessing.On.This.Wonderful.World.S01.v2.1080p.BluRay.Dual-Audio.Opus.2.0.x265"
  const parsed = await parseReleaseTitle(title)
  assert.equal(Number(parsed.animeSeason), 1, 'precondition: parser lifts the season out')
  const r = await resolveReleaseToTarget(parsed, target, { host: 'animetosho', releaseTitle: title })
  assert.equal(r.ok, false)
})
await okAsync('the right season from an id-addressed host still passes', async () => {
  const target = tgt({ nextEpisode: 1, seasonHint: 2, titles: ['Kono Subarashii Sekai ni Shukufuku wo! 2', 'KonoSuba'] })
  const title = 'KonoSuba S2 - 01 [1080p]'
  const parsed = await parseReleaseTitle(title)
  const r = await resolveReleaseToTarget(parsed, target, { host: 'animetosho', releaseTitle: title })
  assert.equal(r.ok, true)
})
await okAsync('a multi-season pack covering the target is still accepted', async () => {
  // The span rule has to keep winning over the tightened season gate: "S1 + S2" declares
  // season 1 first, and a naive read would reject it for a season-2 target even though
  // the pack demonstrably contains season 2.
  const target = tgt({ nextEpisode: 1, seasonHint: 2, latestAired: 10, titles: ['Konosuba', 'Kono Subarashii Sekai ni Shukufuku wo! 2'] })
  const title = '[Salieri] Konosuba S1 + S2 BD (1080P) (HDR) [Dual Audio]'
  const parsed = await parseReleaseTitle(title)
  const r = await resolveReleaseToTarget(parsed, target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, true)
})
await okAsync('a pack of only the wrong season is rejected', async () => {
  const target = tgt({ nextEpisode: 1, seasonHint: 2, latestAired: 10, titles: ['Konosuba', 'Kono Subarashii Sekai ni Shukufuku wo! 2'] })
  const title = '[Salieri] Konosuba S1 BD (1080P) (HDR) [Dual Audio]'
  const parsed = await parseReleaseTitle(title)
  const r = await resolveReleaseToTarget(parsed, target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, false)
})

console.log('group affinity ranking')
ok('the established group outranks everything, SeaDex included', () => {
  // Half a season in Erai-raws and half in SubsPlease is the failure users actually
  // notice — mismatched subtitle styling, fonts and naming mid-season. Consistency wins
  // over a marginally better score, and over SeaDex's curation.
  //
  // Passed as `lastPlayedGroup`: this is the group the user *took*, which is the signal that
  // outranks curation. A group merely pinned in settings does not — see the gate-order block.
  const seadexRow = { title: '[SubsPlease] Show - 01', parseObject: { release_group: 'SubsPlease' }, seeders: 900, seadex: true, seadexBest: true, qualityScore: 400, totalScore: 400 }
  const lastUsed = { title: '[Erai-raws] Show - 01', parseObject: { release_group: 'Erai-raws' }, seeders: 40, qualityScore: 200, totalScore: 200 }
  const order = [seadexRow, lastUsed].sort((a, b) => compareWithSortEngine(a, b, {
    sortEngine: defaultSortEngine(), lastPlayedGroup: 'Erai-raws'
  }))
  assert.equal(order[0].parseObject.release_group, 'Erai-raws')
})
ok('group folding is case and punctuation insensitive', () => {
  const a = { title: 'x', parseObject: { release_group: 'erai-raws' }, seeders: 1, qualityScore: 1, totalScore: 1 }
  const b = { title: 'y', parseObject: { release_group: 'SubsPlease' }, seeders: 900, qualityScore: 500, totalScore: 500 }
  const order = [b, a].sort((x, y) => compareWithSortEngine(x, y, {
    sortEngine: defaultSortEngine(), preferredGroup: 'Erai-raws'
  }))
  assert.equal(order[0].parseObject.release_group, 'erai-raws')
})
ok('with no preference recorded the ranking is untouched', () => {
  // Must be completely inert on a first episode.
  const a = { title: 'x', parseObject: { release_group: 'A' }, seeders: 10, qualityScore: 100, totalScore: 100 }
  const b = { title: 'y', parseObject: { release_group: 'B' }, seeders: 900, qualityScore: 500, totalScore: 500 }
  const withNone = [a, b].sort((x, y) => compareWithSortEngine(x, y, { sortEngine: defaultSortEngine() }))
  const withEmpty = [a, b].sort((x, y) => compareWithSortEngine(x, y, { sortEngine: defaultSortEngine(), preferredGroup: '' }))
  assert.equal(withNone[0].parseObject.release_group, 'B')
  assert.equal(withEmpty[0].parseObject.release_group, 'B')
})

console.log('prelude gate order: resolution → last-played → seadex → pinned')
{
  const engine = defaultSortEngine()
  const row = (o) => ({ title: o.title || 'x', parseObject: { release_group: o.group || '' }, seeders: o.seeders ?? 50, ...o })
  /** Sort a pair and report which title leads. */
  const lead = (a, b, opts) => [a, b].sort((x, y) => compareSortPrelude(x, y, { sortEngine: engine, ...opts }))[0].title

  ok('a chosen resolution outranks the last-played group', () => {
    // The reordered gate. While resolution sat *below* the group terms, a last-played group
    // in the wrong resolution won — and the modal's display filter then dropped that winner
    // from the list, which is how AutoGrab ended up choosing 480p and 2160p rows.
    const wrongRes = row({ title: 'lastplayed-720', group: 'Erai-raws' })
    const rightRes = row({ title: 'other-1080', group: 'SubsPlease' })
    assert.equal(
      lead(wrongRes, rightRes, { settings: { resolution: '1080' }, lastPlayedGroup: 'Erai-raws' }),
      'other-1080',
      'resolution must gate the group preference'
    )
    // Non-vacuous: with no resolution chosen, the last-played group does win.
    assert.equal(lead(wrongRes, rightRes, { lastPlayedGroup: 'Erai-raws' }), 'lastplayed-720')
  })

  ok('the last-played group outranks SeaDex', () => {
    // What the user actually took beats a curated recommendation, however good.
    const taken = row({ title: 'taken', group: 'Erai-raws' })
    const curated = row({ title: 'curated', group: 'Vodes', seadex: true, seadexBest: true })
    assert.equal(lead(taken, curated, { lastPlayedGroup: 'Erai-raws' }), 'taken')
    // Non-vacuous: without the affinity, SeaDex leads.
    assert.equal(lead(taken, curated, {}), 'curated')
  })

  ok('SeaDex outranks a group merely pinned in settings', () => {
    // A pinned group is a standing wish; SeaDex has compared every release for this title.
    const pinned = row({ title: 'pinned', group: 'ASW' })
    const curated = row({ title: 'curated', group: 'Vodes', seadex: true })
    assert.equal(lead(pinned, curated, { preferredGroup: 'ASW' }), 'curated')
    // Non-vacuous: the same group passed as *last played* flips it.
    assert.equal(lead(pinned, curated, { lastPlayedGroup: 'ASW' }), 'pinned')
  })

  ok('the two group signals are no longer interchangeable', () => {
    // The whole point of the split. Before it, both arrived as one `preferredGroup` string
    // and these two calls could not have produced different answers.
    const g = row({ title: 'grouped', group: 'ASW' })
    const c = row({ title: 'curated', group: 'Vodes', seadex: true })
    assert.notEqual(lead(g, c, { lastPlayedGroup: 'ASW' }), lead(g, c, { preferredGroup: 'ASW' }))
  })
}

console.log('sort prelude (shared with the modal axis sorts)')
ok('the prelude is the comparator, not a copy of it', () => {
  // The modal's "smallest / newest / oldest / batch" sorts apply these gates above the
  // chosen axis. They used to be restated in the component and had drifted — no group
  // affinity, and SeaDex without the alive gate. Whenever the prelude separates two rows
  // the full comparator must agree with it, or the same pair orders one way under "Best"
  // and the other way under "Newest".
  const opts = { sortEngine: defaultSortEngine(), preferredGroup: 'Erai-raws' }
  const pairs = [
    // dead vs alive
    [{ title: 'a', parseObject: {}, seeders: 0 }, { title: 'b', parseObject: {}, seeders: 50 }],
    // preferred group vs a far better score
    [{ title: 'a', parseObject: { release_group: 'Erai-raws' }, seeders: 5, qualityScore: 10, totalScore: 10 },
      { title: 'b', parseObject: { release_group: 'SubsPlease' }, seeders: 900, qualityScore: 900, totalScore: 900 }],
    // seadex vs a better score, both alive
    [{ title: 'a', parseObject: {}, seeders: 20, seadexBest: true, qualityScore: 10, totalScore: 10 },
      { title: 'b', parseObject: {}, seeders: 900, qualityScore: 900, totalScore: 900 }]
  ]
  for (const [a, b] of pairs) {
    const prelude = compareSortPrelude(a, b, opts)
    assert.notEqual(prelude, 0)
    assert.equal(Math.sign(prelude), Math.sign(compareWithSortEngine(a, b, opts)))
    assert.equal(Math.sign(compareSortPrelude(b, a, opts)), -Math.sign(prelude))
  }
})
ok('a dead SeaDex row does not head the list', () => {
  // The component's old copy ranked SeaDex ungated, so a curated torrent nobody can
  // download led the axis sorts.
  const dead = { title: 'a', parseObject: {}, seeders: 0, seadexBest: true }
  const alive = { title: 'b', parseObject: {}, seeders: 50 }
  assert.ok(compareSortPrelude(dead, alive, { sortEngine: defaultSortEngine() }) > 0)
})
ok('the prelude returns 0 when nothing separates the rows', () => {
  // 0 is the caller's signal to fall through to its own axis — the modal sorts by size or
  // date there, and a non-zero return would silently outrank the sort the user picked.
  const a = { title: 'a', parseObject: { release_group: 'A' }, seeders: 10, qualityScore: 100, totalScore: 100 }
  const b = { title: 'b', parseObject: { release_group: 'B' }, seeders: 900, qualityScore: 500, totalScore: 500 }
  assert.equal(compareSortPrelude(a, b, { sortEngine: defaultSortEngine() }), 0)
  // …including when a resolution is set and both rows match it.
  assert.equal(compareSortPrelude(a, b, { sortEngine: defaultSortEngine(), settings: { resolution: '1080' } }), 0)
})

console.log('a number in the title is not an episode')
ok('a trailing franchise number is recognised as title text', () => {
  // Break Blade 5: anitomy reads the "5" as the episode, so the correct film resolved to
  // episode 5 against a target whose only episode is 1 and was discarded — including the
  // one seeded copy, leaving a dead 0-seeder row that happened to omit the number.
  const titles = ['Break Blade 5', 'Break Blade 5: Shisen no Hate', 'Broken Blade 5']
  assert.equal(numberBelongsToTitle('[G] Break Blade 5: Shisen no Hate (BD 720p)', titles, 5), true)
  assert.equal(numberBelongsToTitle('[G] Broken Blade 5 [1080p]', titles, 5), true)
  // A code the title writes zero-padded to three digits or more is its number too (`Code 044` read as episode 44, `0079` as 79);
  // a two-digit pad is how an episode is written as well (`07-Ghost - 07`).
  assert.equal(numberBelongsToTitle('Ultraviolet Code 044 [Eng Dub] [DVDrip]', ['Ultraviolet: Code 044'], 44), true)
  assert.equal(numberBelongsToTitle('[A] Mobile Suit Gundam MS IGLOO: Apocalypse 0079 (DVD 480p)', ['Mobile Suit Gundam MS IGLOO: Apocalypse 0079'], 79), true)
  assert.equal(numberBelongsToTitle('[G] 07-Ghost - 07 [720p]', ['07-Ghost'], 7), false)
  assert.equal(numberBelongsToTitle('[G] Ultraviolet - 044 [720p]', ['Ultraviolet: Code 044'], 44), false)
})
ok('an ordinary episode number is left alone', () => {
  // The guard must not fire when the number really is an episode. For "Show 2 - 05" the
  // parsed episode is 5, which is not the title's trailing 2, so nothing matches.
  assert.equal(numberBelongsToTitle('[G] Show 2 - 05 [1080p]', ['Show 2'], 5), false)
  // Nor when the release never spells the numbered form out.
  assert.equal(numberBelongsToTitle('[G] Break Blade - 05 [1080p]', ['Break Blade 5'], 5), false)
  // Nor on a near-miss number: "15" must not satisfy a target ending in 5.
  assert.equal(numberBelongsToTitle('[G] Break Blade 15 [1080p]', ['Break Blade 5'], 5), false)
})
ok('Specials and OVA markers share the same title-identity digit', () => {
  // AniList `Teekyuu 7 Specials` vs fansub `Teekyuu 7 - OVA` — anitomy reads 7 as the
  // episode unless the digit is recognised as title text across the format-word drift.
  assert.equal(
    numberBelongsToTitle(
      '[Onii-ChanSub] Teekyuu 7 - OVA (BDRip 1280x720 x264 FLAC)',
      ['Teekyuu 7 Specials', 'Te-kyuu 7 Specials'],
      7
    ),
    true
  )
})
await okAsync('a numbered film resolves against its single episode', async () => {
  const target = tgt({ nextEpisode: 1, latestAired: 1, titles: ['Break Blade 5', 'Break Blade 5: Shisen no Hate'] })
  const title = '[JacobSwaggedUp] Break Blade 5: Shisen no Hate (BD 1280x720) [MP4 Movie]'
  const parsed = await parseReleaseTitle(title)
  const r = await resolveReleaseToTarget(parsed, target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, true)
  assert.equal(r.episode, 1)
})
await okAsync('a multi-episode show keeps the ordinary pack rules', async () => {
  // A leftover episode digit that is NOT title identity stays a hard reject when the
  // release names no pack/range — ep 7 of a 12-ep "Show" is not covered by a bare title.
  const target = tgt({ nextEpisode: 3, latestAired: 12, titles: ['Show'] })
  const title = '[G] Show - 07'
  const parsed = await parseReleaseTitle(title)
  const r = await resolveReleaseToTarget(parsed, target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, false)
  // Title-identity trailing digits ("Show 5" / "Macross 7") clear the false episode and
  // may soft-accept an unlabeled rip as the whole series — that is intentional.
})
console.log('a single-entry work has no season or episode of its own')
await okAsync('a standalone film accepts the franchise numbering its release carries', async () => {
  // `"Uchuu Senkan Yamato" to Iu Jidai` is a standalone film; the only release files it
  // beside the parent TV series as `S13E00`. AniList gives the entry no season, so `want`
  // defaulted to 1 and the release's 13 rejected the one copy that exists.
  const target = tgt({
    nextEpisode: 1,
    latestAired: 1,
    format: 'MOVIE',
    titles: ['"Uchuu Senkan Yamato" to Iu Jidai: Seireki 2202-nen no Sentaku', 'Star Blazers Chronicle 2202']
  })
  const title = 'Star Blazers Space Battleship Yamato S13E00 Star Blazers Chronicle 2202 1080p CR WEB-DL AAC2.0 H 264-VARYG'
  const parsed = await parseReleaseTitle(title)
  const r = await resolveReleaseToTarget(parsed, target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, true)
  assert.equal(r.episode, 1)
})
await okAsync('a numbered instalment still has to identify itself', async () => {
  // The waiver is off the moment the target states a number of its own: `absoluteEpisode`
  // above 1 marks a franchise instalment, where telling Movie 1 from Movie 3 is the job.
  const target = tgt({
    nextEpisode: 1,
    latestAired: 1,
    format: 'MOVIE',
    absoluteEpisode: 3,
    titles: ['Towa no Quon 3']
  })
  const title = '[G] Towa no Quon Movie 1 [BD 1080p]'
  const parsed = await parseReleaseTitle(title)
  const r = await resolveReleaseToTarget(parsed, target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, false)
})
await okAsync('a multi-season TV target keeps the season gate', async () => {
  // Nothing here may loosen the ordinary case: a season 1 pack must not satisfy season 2.
  const target = tgt({ nextEpisode: 1, latestAired: 12, format: 'TV', seasonHint: 2, titles: ['Some Show'] })
  const title = '[G] Some Show S01 [BD 1080p]'
  const parsed = await parseReleaseTitle(title)
  const r = await resolveReleaseToTarget(parsed, target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, false)
})

console.log('the last-resort parent stem')
ok('a long AniList title reduces to the name the scene actually types', () => {
  // Ten of a 36-entry sample that had audited as "nothing exists on any index" answered a
  // stem like these with live rows — the entry is inside a franchise pack nobody filed
  // under its full name.
  assert.deepEqual(parentSearchStems(['Douluo Dalu: Ayin Fuhuo']), ['Douluo Dalu'])
  assert.deepEqual(parentSearchStems(['Mononoke: Hebigami']), ['Mononoke'])
  assert.deepEqual(parentSearchStems(['KING OF PRISM -Your Endless Call- Minna de Kirameke!']), ['KING OF PRISM'])
  assert.deepEqual(parentSearchStems(['Urashimasakatasen no Nichijou OVA']), ['Urashimasakatasen no Nichijou'])
  assert.deepEqual(parentSearchStems(['Jiu Tian Xuan Di Jue 5']), ['Jiu Tian Xuan Di Jue'])
})
ok('a title with nothing to reduce costs no extra request', () => {
  assert.deepEqual(parentSearchStems(['Cowboy Bebop']), [])
  assert.deepEqual(parentSearchStems(['Bakugan Battle Planet']), [])
  // Nor may a reduction collapse into a one-word prefix search — the 8-character floor.
  assert.deepEqual(parentSearchStems(['Aos: Something Long Here']), [])
  // A stem the title bag already holds is not a new question.
  assert.deepEqual(parentSearchStems(['Mononoke: Hebigami', 'Mononoke']), [])
})

console.log('a one-word gloss cannot be searched for')
ok('a short single-word synonym is dropped from the query list', () => {
  // Nyaa prefix-matches a phrase's last term, so a one-word phrase is all last term:
  // `"bridge"` returned 247 rows for Fengyu Lang Qiao and matched none, while spending a
  // whole 75-row budget the precise stem needed.
  const r = collectTitleSources({ title: { romaji: 'Fengyu Lang Qiao', native: '风雨廊桥' }, synonyms: ['Bridge'] }, {}, {})
  assert.deepEqual(r.searchPriority, ['Fengyu Lang Qiao'])
  // Search list only — it stays matchable, which costs nothing.
  assert.ok(r.matchTitles.includes('Bridge'))
})
ok('the entry\'s own name is never dropped, however short', () => {
  // A show genuinely called `Naruto` has nothing else to search for.
  const r = collectTitleSources({ title: { romaji: 'Naruto', english: 'Naruto' }, synonyms: ['Naruto Shippuden Extra'] }, {}, {})
  assert.ok(r.searchPriority.includes('Naruto'))
  // Nor the sole surviving stem — a flood still beats having no query at all.
  const only = collectTitleSources({ title: { romaji: '001', native: '001' }, synonyms: ['One'] }, {}, {})
  assert.deepEqual(only.searchPriority, ['One'])
  // Nor a long single word, which is specific enough that the prefix match costs nothing.
  const long = collectTitleSources({ title: { romaji: 'Bakemonogatari Series' }, synonyms: ['Bakemonogatari'] }, {}, {})
  assert.ok(long.searchPriority.includes('Bakemonogatari'))
})

console.log('rows named only in the original script')
ok('a native-script name identifies the show', () => {
  // `[GM-Team][国漫][镇魂街 第2季 …]` and `[Animax] みちるレスキュー!` carry no latin name the
  // title bag could match, so both were discarded and their entries audited as having
  // nothing — while the row sat in the response.
  assert.equal(releaseCarriesNativeTitle('[GM-Team][国漫][镇魂街 第2季 北落师门][2021][06][AVC][GB][1080P]', ['镇魂街']), true)
  assert.equal(releaseCarriesNativeTitle('[Animax] みちるレスキュー! | Michiru Rescue! (2020)', ['みちるレスキュー!']), true)
  // Separators are padded arbitrarily and the scripts do not space their words, so the
  // compare ignores both.
  assert.equal(releaseCarriesNativeTitle('[G] 【镇魂街】 - 06', ['镇魂街']), true)
})
ok('a native name too short to identify anything is refused', () => {
  // Two ideographs are a fragment that would match half the index.
  assert.equal(releaseCarriesNativeTitle('[G] 全然関係ない作品 - 01', ['関係']), false)
  // Latin words of a native title match in any case.
  assert.equal(releaseCarriesNativeTitle('Seifuku Shojo The Animation (制服処女 THE ANIMATION) - 01.avi', ['制服処女 the Animation']), true)
  assert.equal(releaseCarriesNativeTitle('[G] Some Unrelated Show - 01', ['镇魂街']), false)
  assert.equal(releaseCarriesNativeTitle('[Erai-raws] Sousou no Frieren - 01', []), false)
  // A latin-only "native" is not a native name — the ordinary title gate owns that case.
  assert.equal(releaseCarriesNativeTitle('[G] Some Show - 01', ['Some Show']), false)
})
ok('native titles are collected from every source that carries them', () => {
  const got = nativeTitlesFor(
    { title: { romaji: 'Zhen Hun Jie 2', native: '镇魂街 第二季' }, synonyms: ['镇魂街', 'Rakshasa Street 2'] },
    { titles: { 'x-jat': 'Zhen Hun Jie 2', ja: '鎮魂街', en: 'Rakshasa Street II' } }
  )
  assert.deepEqual(got, ['镇魂街 第二季', '镇魂街', '鎮魂街'])
  // Latin spellings are the search list's job and are never duplicated into this one.
  assert.deepEqual(nativeTitlesFor({ title: { romaji: 'Some Show', native: '' }, synonyms: ['Some Show Alt'] }), [])
})

console.log('season markers written in another script')
ok('Unicode Roman numerals read the same as the ASCII spelling', () => {
  // GM-Team and the donghua groups ship `Rakshasa Street Ⅱ` (U+2161), which parsed as no
  // season at all while `II` parsed as 2 — so every release of the season 2 entry was
  // rejected as season-1 drift.
  assert.equal(releaseSeasonFromTitle('Rakshasa Street Ⅱ'), 2)
  assert.equal(releaseSeasonFromTitle('Rakshasa Street II'), 2)
  assert.equal(releaseSeasonFromTitle('The Rule of Burning Sun Ⅱ'), 2)
  // The name-identity guard still applies: a Roman that is part of the title is not a season.
  assert.equal(romanSeasonIsTitleIdentity('[G] Combattler V [DVD]', ['Chou Denji Robo Combattler V']), true)
})
ok('第N季 / 第N部 / 第N期 read as a season', () => {
  // The number sits *before* the marker, so the existing `季`-with-trailing-digit pattern
  // matched nothing and left `第2季` glued to the body.
  assert.equal(releaseSeasonFromTitle('斗罗大陆 第三季'), 3)
  assert.equal(releaseSeasonFromTitle('進撃の巨人 第2期'), 2)
  assert.equal(releaseSeasonFromTitle('[GM-Team][国漫][烈阳天道 第2部][The Rule of Burning Sun Ⅱ][Movie]'), 2)
  assert.deepEqual(stripSeasonWords('斗罗大陆 第三季'), { body: '斗罗大陆', season: 3 })
})
ok('a season stated in the media title outranks the mapping count', () => {
  // ani.zip numbers the OVAs and films between seasons, so AniList 117756 — titled
  // "SAC_2045 Season 2" — came back as season 4 and every stem went out as S4 / 4th
  // Season / IV while the real release says S02.
  assert.equal(declaredSeasonFromMediaTitle('Koukaku Kidoutai: SAC_2045 Season 2'), 2)
  assert.equal(declaredSeasonFromMediaTitle('Dandadan 2nd Season'), 2)
  // Only a worded declaration counts — a bare trailing digit is a guess, and a range names
  // no single season.
  assert.equal(declaredSeasonFromMediaTitle('Steins;Gate 0'), null)
  assert.equal(declaredSeasonFromMediaTitle('Overlord II'), null)
  assert.equal(declaredSeasonFromMediaTitle('Seasons 1-3 Complete'), null)
})

await okAsync('an extras word in the show\'s own name cannot veto its only release', async () => {
  // The AniList entry *is* two commercials, and its one release is the unnumbered
  // compilation of both — but "CM" in the release name was read as "this is a CM
  // bundled with some series", so the row came back in the response and was thrown out,
  // and the show audited as `query_flood` with nothing accepted.
  const target = tgt({ nextEpisode: 1, latestAired: 2, titles: ['Puzzle & Dragons CM'] })
  assert.equal(await packResolves(target, '[RoS] Puzzle & Dragons CM [WebRip 1280x720 x264 AAC]'), true)
  // A word the target does not claim still vetoes, before any delivery that reads no files.
  const series = tgt({ nextEpisode: 3, latestAired: 12, titles: ['Some Show'] })
  assert.ok(await unreadRefused('[G] Some Show CM [720p]', series))
  assert.ok(await unreadRefused('[G] Some Show Movie [720p]', series))
})

console.log('the official upload is the release')
ok('a very short web piece offers its official upload', () => {
  // These have no torrent anywhere and never will — a run of one-minute noodle ads, a
  // two-minute web short, a four-minute ward-office promo. The studio published them on
  // its own channel and AniList files that link under `trailer`, where it is not a
  // trailer at all but the work. Without this they sit on the miss list forever, looking
  // exactly like a real coverage failure.
  const cases = [
    { format: 'SPECIAL', duration: 1, trailer: { id: 'cRGHzSiUs9Y', site: 'youtube' } }, // Dongitsune S2
    { format: 'ONA', duration: 2, trailer: { id: 'qW-4AP8A--U', site: 'youtube' } }, // Yume Juuya
    { format: 'MUSIC', duration: 2, trailer: { id: 'fwA_0N5NyEY', site: 'youtube' } }, // Tak a ja lubię
    { format: 'MOVIE', duration: 6, trailer: { id: '-FjwxPhnLqo', site: 'youtube' } }, // Crocotires
    { format: 'SPECIAL', duration: 12, trailer: { id: 'hlarZQssDvA', site: 'youtube' } }, // Horizon Special
    { format: 'TV_SHORT', duration: 1, trailer: { id: 'FVjKPmVBBmM', site: 'youtube' } }, // Ohiru no Shocker-san
    { format: 'TV_SHORT', duration: 11, trailer: { id: 'Ov3xDgOMioQ', site: 'youtube' } } // Princess Catch! Tiniping
  ]
  for (const media of cases) assert.ok(officialUploadFor(media), JSON.stringify(media))
})
ok('a real programme is never written off as its own trailer', () => {
  const yt = { id: 'abc', site: 'youtube' }
  // A full-length broadcast series is ripped, and its trailer is a trailer. The
  // 15-minute gate is what separates a short (where the trailer *is* the work)
  // from a 24-minute TV short or a feature film.
  assert.equal(officialUploadFor({ format: 'TV_SHORT', duration: 24, trailer: yt }), null)
  assert.equal(officialUploadFor({ format: 'TV', duration: 24, trailer: yt }), null)
  assert.equal(officialUploadFor({ format: 'TV', duration: 3, trailer: yt }), null)
  assert.equal(officialUploadFor({ format: 'MOVIE', duration: 110, trailer: yt }), null)
  // Unknown is not short. AniList leaves `duration` null on plenty of obscure entries.
  assert.equal(officialUploadFor({ format: 'MOVIE', duration: null, trailer: yt }), null)
  // Nothing to embed.
  assert.equal(officialUploadFor({ format: 'ONA', duration: 2, trailer: null }), null)
  assert.equal(officialUploadFor({ format: 'ONA', duration: 2, trailer: { id: 'x', site: 'dailymotion' } }), null)
  assert.equal(officialUploadFor(null), null)
})
ok('last-resort trailer when duration is unknown and search is empty', () => {
  // Sakkai Eightraid and similar: AniList has the YouTube upload, format is ONA/SPECIAL,
  // but duration is null. Primary path stays null so a feature film with a missing
  // runtime is never auto-classified; lastResort is only for the empty-result CTA.
  const yt = { id: 'w9BNLERkXrk', site: 'youtube' }
  assert.equal(officialUploadFor({ format: 'ONA', duration: null, trailer: yt }), null)
  assert.ok(officialUploadFor({ format: 'ONA', duration: null, trailer: yt }, { lastResort: true }))
  // Still not for TV even as a last resort — those get ripped.
  assert.equal(officialUploadFor({ format: 'TV', duration: null, trailer: yt }, { lastResort: true }), null)
  // A long `trailer` is still a trailer, even after an empty search.
  assert.equal(officialUploadFor({ format: 'MOVIE', duration: 110, trailer: yt }, { lastResort: true }), null)
})
ok('an official stream counts even when `trailer` is empty', () => {
  // `trailer` is not where AniList usually files this. Of the 405 audit misses with zero
  // rows on every host, 192 carry an `externalLinks` STREAMING entry and 75 name YouTube
  // while `trailer` is null — Poccolies, Tsukiusa. Gekijou, Kurayukaba Pilot.
  const stream = (url, site = 'YouTube', type = 'STREAMING') => [{ site, type, url }]
  const got = officialUploadFor({
    format: 'ONA', duration: 2, externalLinks: stream('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  })
  assert.deepEqual(got, { id: 'dQw4w9WgXcQ', site: 'youtube' })
  // Both short forms AniList stores.
  assert.equal(officialUploadFor({ format: 'ONA', duration: 2, externalLinks: stream('https://youtu.be/dQw4w9WgXcQ') })?.id, 'dQw4w9WgXcQ')
  assert.equal(officialUploadFor({ format: 'ONA', duration: 2, externalLinks: stream('https://www.youtube.com/embed/dQw4w9WgXcQ') })?.id, 'dQw4w9WgXcQ')
  // STREAMING wins when both exist — eight coverage shorts file a PV under
  // `trailer` and the film under STREAMING (PIANOMAN, Blink in the Desert).
  assert.equal(officialUploadFor({
    format: 'ONA', duration: 2, trailer: { id: 'aaaaaaaaaaa', site: 'youtube' },
    externalLinks: stream('https://youtu.be/dQw4w9WgXcQ')
  })?.id, 'dQw4w9WgXcQ')
})
ok('a studio homepage or a channel link is not the work', () => {
  const at = (url, site = 'YouTube', type = 'STREAMING') => ({ format: 'ONA', duration: 2, externalLinks: [{ site, type, url }] })
  // INFO/SOCIAL links are the official site and its Twitter.
  assert.equal(officialUploadFor(at('https://youtu.be/dQw4w9WgXcQ', 'YouTube', 'INFO')), null)
  assert.equal(officialUploadFor(at('https://youtu.be/dQw4w9WgXcQ', 'YouTube', 'SOCIAL')), null)
  // A channel or playlist address names no video.
  assert.equal(officialUploadFor(at('https://www.youtube.com/@somestudio')), null)
  assert.equal(officialUploadFor(at('https://www.youtube.com/playlist?list=PL1234567890')), null)
  // Without an empty search, a long STREAMING YouTube is not guessed to be the work.
  assert.equal(officialUploadFor({ format: 'MOVIE', duration: 129, externalLinks: [{ site: 'YouTube', type: 'STREAMING', url: 'https://youtu.be/dQw4w9WgXcQ' }] }), null)
  // Empty search: STREAMING YouTube embeds at any runtime.
  assert.equal(officialUploadFor({
    format: 'MOVIE', duration: 129,
    externalLinks: [{ site: 'YouTube', type: 'STREAMING', url: 'https://youtu.be/dQw4w9WgXcQ' }]
  }, { lastResort: true })?.id, 'dQw4w9WgXcQ')
  // Subscription shelves are not the studio publishing the work.
  assert.equal(officialUploadFor(at('https://www.netflix.com/title/80100172', 'Netflix')), null)
})
ok('a Chinese official stream is a link-out, not an embed', () => {
  // 117 unique zero-row audit entries name Bilibili / iQIYI / Tencent / Youku. Shiru
  // cannot embed them; the CTA opens the AniList URL in the system browser.
  const at = (url, site = 'Bilibili', extra = {}) => ({
    format: 'ONA', duration: 2, ...extra, externalLinks: [{ site, type: 'STREAMING', url }]
  })
  const bili = officialUploadFor(at('https://www.bilibili.com/bangumi/play/ss12345', 'Bilibili'))
  assert.deepEqual(bili, {
    site: 'bilibili',
    url: 'https://www.bilibili.com/bangumi/play/ss12345',
    label: 'Bilibili'
  })
  assert.equal(bili.id, undefined)
  assert.equal(officialUploadFor(at('https://www.iq.com/play/x', 'iQ'))?.label, 'iQIYI')
  assert.equal(officialUploadFor(at('https://www.iqiyi.com/v_x.html', 'iQIYI'))?.site, 'iqiyi')
  assert.equal(officialUploadFor(at('https://v.qq.com/x/cover/x.html', 'Tencent Video'))?.label, 'Tencent Video')
  assert.equal(officialUploadFor(at('https://v.youku.com/v_show/id_x.html', 'Youku'))?.site, 'youku')
  assert.equal(officialUploadFor(at('https://www.bilibili.tv/en/play/x', 'Bilibili TV'))?.site, 'bilibili')
  assert.equal(officialUploadFor(at('https://www.youku.tv/x', 'Youku TV'))?.site, 'youku')
  // Host fallback when AniList's site string is unfamiliar.
  assert.equal(officialUploadFor(at('https://www.bilibili.com/bangumi/play/ss1', 'Some Mirror'))?.site, 'bilibili')
  // YouTube still wins when both exist — one id, one embed.
  assert.equal(officialUploadFor({
    format: 'ONA',
    duration: 2,
    externalLinks: [
      { site: 'Bilibili', type: 'STREAMING', url: 'https://www.bilibili.com/bangumi/play/ss1' },
      { site: 'YouTube', type: 'STREAMING', url: 'https://youtu.be/dQw4w9WgXcQ' }
    ]
  })?.id, 'dQw4w9WgXcQ')
  // A 24-minute donghua with only Bilibili still needs lastResort — empty search
  // is what lifts the duration cap on link-outs, not on YouTube.
  const longDonghua = at('https://www.bilibili.com/bangumi/play/ss1', 'Bilibili', { duration: 24 })
  assert.equal(officialUploadFor(longDonghua), null)
  assert.deepEqual(officialUploadFor(longDonghua, { lastResort: true }), {
    site: 'bilibili',
    url: 'https://www.bilibili.com/bangumi/play/ss1',
    label: 'Bilibili'
  })
  // Empty search: STREAMING YouTube embeds even when longer than 15 minutes, and
  // beats a Chinese-platform CTA on the same record.
  assert.equal(officialUploadFor({
    format: 'ONA',
    duration: 24,
    externalLinks: [
      { site: 'YouTube', type: 'STREAMING', url: 'https://youtu.be/dQw4w9WgXcQ' },
      { site: 'Bilibili', type: 'STREAMING', url: 'https://www.bilibili.com/bangumi/play/ss1' }
    ]
  }, { lastResort: true })?.id, 'dQw4w9WgXcQ')
  // A long `trailer` is skipped so STREAMING YouTube (or a link-out) can surface.
  assert.equal(officialUploadFor({
    format: 'MOVIE',
    duration: 110,
    trailer: { id: 'aaaaaaaaaaa', site: 'youtube' },
    externalLinks: [{ site: 'YouTube', type: 'STREAMING', url: 'https://youtu.be/dQw4w9WgXcQ' }]
  }, { lastResort: true })?.id, 'dQw4w9WgXcQ')
  // Still not a broadcast TV series, even as a last resort.
  assert.equal(officialUploadFor({
    format: 'TV',
    duration: 24,
    externalLinks: [{ site: 'Bilibili', type: 'STREAMING', url: 'https://www.bilibili.com/bangumi/play/ss1' }]
  }, { lastResort: true }), null)
  // javascript: and non-STREAMING stay out.
  assert.equal(officialUploadFor(at('javascript:alert(1)', 'Bilibili')), null)
  assert.equal(officialUploadFor({
    format: 'ONA',
    duration: 2,
    externalLinks: [{ site: 'Bilibili', type: 'INFO', url: 'https://www.bilibili.com/bangumi/play/ss1' }]
  }), null)
})
ok('a YouTube clip that is a PV is not the work', () => {
  // Duration ratio, not the AniList 15-minute gate: Kumarba is a 2-minute TV_SHORT
  // whose "trailer" is a 30-second 予告. Tiniping is 11 minutes / 37-second 예고편.
  assert.equal(isLikelyTrailerClip({
    title: 'テレビアニメ「クマーバ」予告映像', seconds: 30, durationMinutes: 2
  }), true)
  assert.equal(isLikelyTrailerClip({
    title: '[재능TV] 프린세스 캐치! 티니핑 예고편', seconds: 37, durationMinutes: 11
  }), true)
  assert.equal(isLikelyTrailerClip({
    title: 'Foxing：Kitsuné-tsuki　30-Second Trailer', seconds: 30, durationMinutes: 15
  }), true)
  // The work itself, including a 2-minute CM whose AniList duration is also 2 minutes.
  assert.equal(isLikelyTrailerClip({
    title: '【番組本編】『るーにー・てゅーんずごっこ』第1話', seconds: 65, durationMinutes: 1
  }), false)
  assert.equal(isLikelyTrailerClip({
    title: 'Nescafé香港 「一罐醒神」TVCM', seconds: 114, durationMinutes: 2
  }), false)
  // Theatrical 予告 of a film — the 15-minute AniList cap already skips these;
  // the clip test agrees so a long lastResort trailer is not un-capped.
  assert.equal(isLikelyTrailerClip({
    title: '「涼宮ハルヒの消失」劇場版予告編', seconds: 60, durationMinutes: 162
  }), true)
  // SpoGOMI-shaped 本編: AniList 29 minutes, YouTube 28.5 minutes, not a trailer.
  assert.equal(isLikelyTrailerClip({
    title: 'SpoGomi: World Cup Exhibition Match Arc', seconds: 1712, durationMinutes: 29
  }), false)
})
await okAsync('confirmOfficialUpload drops a PV and keeps STREAMING when that is the film', async () => {
  const fetchClip = async (id) => {
    if (id === 'trailervid1') return { title: 'Blink in the Desert Trailer', seconds: 59 }
    if (id === 'dQw4w9WgXcQ') return { title: 'Blink in the Desert', seconds: 634 }
    return null
  }
  const media = {
    format: 'MOVIE',
    duration: 11,
    trailer: { id: 'trailervid1', site: 'youtube' },
    externalLinks: [{ site: 'YouTube', type: 'STREAMING', url: 'https://youtu.be/dQw4w9WgXcQ' }]
  }
  // Cheap path still offers something (STREAMING). Confirm keeps the film, not the PV.
  assert.equal(officialUploadFor(media)?.id, 'dQw4w9WgXcQ')
  assert.equal((await confirmOfficialUpload(media, { fetchClip }))?.id, 'dQw4w9WgXcQ')
  // Trailer-only PV of a short: cheap path would embed it; confirm refuses.
  const pvOnly = {
    format: 'TV_SHORT',
    duration: 2,
    trailer: { id: 'trailervid1', site: 'youtube' }
  }
  assert.ok(officialUploadFor(pvOnly))
  assert.equal(await confirmOfficialUpload(pvOnly, { fetchClip }), null)
  // Long lastResort trailer that *is* the 本編.
  const honpen = {
    format: 'ONA',
    duration: 29,
    trailer: { id: 'spogomi00001', site: 'youtube' }
  }
  assert.equal(officialUploadFor(honpen, { lastResort: true }), null)
  assert.equal(
    (await confirmOfficialUpload(honpen, {
      lastResort: true,
      fetchClip: async () => ({ title: 'SpoGomi World Cup', seconds: 1712 })
    }))?.id,
    'spogomi00001'
  )
  // Long lastResort theatrical 予告 stays out.
  assert.equal(
    await confirmOfficialUpload({
      format: 'MOVIE',
      duration: 162,
      trailer: { id: 'haruhi000001', site: 'youtube' }
    }, {
      lastResort: true,
      fetchClip: async () => ({ title: '「涼宮ハルヒの消失」劇場版予告編', seconds: 60 })
    }),
    null
  )
})

console.log('trailing match noise and numbered movie installments')
ok('Robot Romance siblings do not share Super Electromagnetic gloss', () => {
  // AniList synonym "Super Electromagnetic Robo Combattler V" and the Voltes V release
  // "Super Electromagnetic Machine Voltes V" share a 20-char folded prefix, and the
  // both-leftover franchise-head gate used to accept that. Raising the threshold to 24
  // fixed it at a cost of 64 real matches on the probe corpus, so the gate is back at 20
  // and the pair is refused for what actually separates it: the two sides continue into
  // different brand words ("Robo …" vs "Machine …"), each absent from the other.
  assert.equal(
    titlesLooselyMatch(
      'Super Electromagnetic Machine Voltes V (USBD, 480p)',
      'Super Electromagnetic Robo Combattler V'
    ),
    false
  )
  assert.equal(
    releaseMatchesTargetTitles(
      'Super Electromagnetic Machine Voltes V (USBD, 480p)',
      [
        'Combattler V',
        'Chou Denji Robo Combattler V',
        'Super Electromagnetic Robo Combattler V',
        'Robot Romance Trilogy (Part 1)'
      ]
    ),
    false
  )
  // Chuunibyou Ren ↔ Rikka Wars still needs the both-leftover gate (prefix 27).
  assert.equal(
    titlesLooselyMatch(
      '[Kantai] Chuunibyou demo Koi ga Shitai! Ren - The Rikka Wars (BD 1920x1080 FLAC) [F3075E98].mkv',
      'Chuunibyou demo Koi ga Shitai! Ren: Saisei no... Jaou Shingan Mokushiroku'
    ),
    true
  )
  // Probe-corpus rows in the 20-23 band the raised threshold used to swallow. What the
  // release adds is noise or a format word (`Movie`, `OVA`), never a competing name — and
  // a CRC the bracket keeper let through (`[7D25ADF1]`) is not one either.
  const bandCases = [
    [
      ['Kyochuu Rettou Movie', 'The Island of Giant Insects Movie', 'The Island of Giant Insects'],
      '[Koten_Gars] The Island of Giant Insects {Kickstarter} [BD][Hi10][1080p][DTS-HD MA] (Dual Audio)',
      true
    ],
    [
      ['Saezuru Tori wa Habatakanai: The clouds gather', 'Twittering Birds Never Fly: The Clouds Gather'],
      '[izu] Saezuru Tori wa Habatakanai (2020-2021) - MOVE / OVA / BONUS / MUSIC [BD 1080P | DVD 480P]',
      true
    ],
    [
      ['Date A Bullet: Dead or Bullet', 'Date A Bullet: Dead or Bullet & Nightmare or Queen'],
      '[FS] Date A Bullet - Dead or Bullet (2020) [BD 1920x1080 x264 AAC]',
      true
    ],
    [
      ['Princess Principal: Crown Handler - Chapter 1', 'Princess Principal Movie 1'],
      '[Erai-raws] Princess Principal - Crown Handler - 01 [1080p][7D25ADF1].mkv',
      true
    ],
    // Refused for the same reason as Combattler: names that diverge into brands neither
    // side shares. Crystal is the TV series, not the Eternal films; Aria of a Starless
    // Night is Progressive film 1, not the Scherzo.
    [
      ['Bishoujo Senshi Sailor Moon: Eternal - Zenpen', 'Bishoujo Senshi Sailor Moon Eternal Part 1'],
      '[Erai-raws] Bishoujo Senshi Sailor Moon Crystal - 01 ~ 26 [1080p][BATCH][Multiple Subtitle]',
      false
    ],
    [
      ['Sword Art Online: Progressive - Kuraki Yuuyami no Scherzo'],
      '[MTBB] Sword Art Online Progressive - Aria of a Starless Night (v2) (BD 1080p)',
      false
    ]
  ]
  for (const [titles, release, want] of bandCases) {
    assert.equal(releaseMatchesTargetTitles(release, expandTitleVariants(titles).titles), want, release)
  }
  // One opening, named twice: AniList romanises the medium as `Eizou`, the release says
  // `video`. Two names for the medium are not two brands — but two *different* extras
  // still are, so `Opening` against `Ending` has to stay refused.
  assert.equal(
    titlesLooselyMatch(
      'Sword Art Online -FULLDIVE- Opening video',
      'Sword Art Online: FULLDIVE - Opening Eizou'
    ),
    true
  )
  assert.equal(
    titlesLooselyMatch(
      'Sword Art Online -FULLDIVE- Ending video',
      'Sword Art Online: FULLDIVE - Opening Eizou'
    ),
    false
  )
})

ok('fansub English episode titles do not trip the remake-qualifier guard', () => {
  // HnY singles append the English ep name after "NN SUB - …". Folded into the match
  // key that looked like a remake qualifier (rest ≥8 after the show prefix).
  assert.equal(
    titlesLooselyMatch(
      '[HnY] Bakugan Battle Brawlers 03 SUB - Just Do What You Want (854x480 RAW DVD-Rip)(PokePoring Edition).mkv',
      'Bakugan Battle Brawlers'
    ),
    true
  )
  assert.equal(
    releaseMatchesTargetTitles(
      '[HnY] Bakugan Battle Brawlers 03 SUB - Just Do What You Want (854x480 RAW DVD-Rip)(PokePoring Edition).mkv',
      ['Bakugan Battle Brawlers'],
      { wantedEpisodes: [3] }
    ),
    true
  )
  // Double-dash shape: "Show - 03 - Episode Title"
  assert.equal(
    titlesLooselyMatch('[Group] Bakugan Battle Brawlers - 03 - Just Do What You Want', 'Bakugan Battle Brawlers'),
    true
  )
  // Movie subtitle after brand digits must stay (not an ep-title strip).
  assert.equal(
    stripReleaseNoise('Mobile Suit Gundam 00 - A Wakening of the Trailblazer').includes('Wakening'),
    true
  )
  // Remake qualifiers without an ep+lang marker still reject.
  assert.equal(titlesLooselyMatch('Fullmetal Alchemist Brotherhood', 'Fullmetal Alchemist'), false)
})

ok('trailing Special / alias / Movie N do not trip the remake-qualifier guard', () => {
  // Ojii-san: the only release appends "- Special" and a project prefix.
  assert.equal(
    releaseMatchesTargetTitles(
      '[DeadFish] Young Animator Training Project: Ojii-san no Lamp - Special [720p][AAC].mp4',
      ['Ojii-san no Lamp']
    ),
    true
  )
  // Herlock: trailing (Captain Harlock) alias used to make startsWith+rest≥8 reject.
  assert.equal(
    releaseMatchesTargetTitles(
      'Space Pirate Captain Herlock - Outside Legend - The Endless Odyssey (Captain Harlock)',
      ['SPACE PIRATE CAPTAIN HERLOCK: OUTSIDE LEGEND - The Endless Odyssey']
    ),
    true
  )
  // Film-series head vs Movie N / glued batch name.
  assert.equal(
    releaseMatchesTargetTitles('[Aurora] Towa No Quon - Movie 3 [1080p]', ['Towa no Quon']),
    true
  )
  assert.equal(
    releaseMatchesTargetTitles('[Exiled-Destiny] Towanoquon Movie 1-6 [BD 1080P]', ['Towa no Quon']),
    true
  )
  assert.ok(stripTrailingMatchNoise('Ojii-san no Lamp - Special').endsWith('Lamp'))
  assert.equal(stripTrailingMatchNoise('Show (Captain Harlock)'), 'Show')
  assert.equal(
    stripTrailingMatchNoise('Gintama: Dai Hanseikai | Anime Gintama Daihanseikai'),
    'Gintama: Dai Hanseikai'
  )
  assert.equal(
    releaseMatchesTargetTitles(
      '[lucidwolfe] Gintama: Dai Hanseikai | Anime Gintama Daihanseikai (DVD x264 8-bit 764x576 FLAC)',
      ['Gintama: Dai Hanseikai']
    ),
    true
  )
  // Lupin III 3DCG only exists on the Master File BD; scene names the disc.
  assert.equal(
    stripTrailingMatchNoise('Lupin III - Master File 3DCG'),
    'Lupin III - 3DCG'
  )
  assert.equal(
    releaseMatchesTargetTitles(
      '[TardS] Lupin III - Master File 3DCG (480p) [95028AE3]',
      ['Lupin III 3DCG']
    ),
    true
  )
  // Other Master File contents must not satisfy the 3DCG pilot.
  assert.equal(
    releaseMatchesTargetTitles(
      '[seba609] Lupin III Master File Special 2012 [BD 1280x720]',
      ['Lupin III 3DCG']
    ),
    false
  )
})

ok('OVA/special parent packs match under the parent series name', () => {
  assert.deepEqual(
    extrasParentTitles(['Yuru Camp△ OVA', 'Laid-Back Camp OVA', 'Mob Psycho mini', "Wolf's Rain OVA"]),
    ['Yuru Camp△', 'Laid-Back Camp', 'Mob Psycho', "Wolf's Rain"]
  )
  assert.equal(extrasKindFromTitles(['Mob Psycho mini']), 'mini')
  assert.equal(extrasKindFromTitles(['2.43 Mini Anime']), 'mini')
  assert.equal(extrasKindFromTitles(['Munou na Nana: Mini Anime']), 'mini')
  assert.deepEqual(extrasParentTitles(['2.43 Mini Anime']), ['2.43'])
  assert.deepEqual(extrasParentTitles(['Adachi to Shimamura Mini Anime']), ['Adachi to Shimamura'])
  assert.equal(extrasKindFromTitles(['Yuru Camp△ OVA']), 'ova')
  assert.equal(extrasKindFromTitles(['Horizon Special']), 'special')
  assert.equal(releaseMatchesExtrasKind('Mob Psycho 100 Specials', 'mini'), true)
  assert.equal(releaseMatchesExtrasKind('Mob Psycho 100 (S01+S02+S03+OVA)', 'mini'), false)
  assert.equal(releaseMatchesExtrasKind('Mob Psycho 100 (S01+S02+S03+OVA)', 'ova'), true)
  assert.equal(releaseMatchesExtrasKind('Complete Series+OVA+Special', 'mini'), true)
})

await okAsync('parent-series packs satisfy an extras target', async () => {
  const yuru = tgt({
    nextEpisode: 1,
    latestAired: 3,
    titles: ['Yuru Camp△ OVA', 'Laid-Back Camp OVA']
  })
  const yuruPack = await parseReleaseTitle(
    '[SavI0r-Pro] Yuru Camp△ (Laid-Back Camp) Season S1 + Movie + OVAs [BD][1080p]'
  )
  assert.equal(
    (await resolveReleaseToTarget(yuruPack, yuru, {
      releaseTitle: '[SavI0r-Pro] Yuru Camp△ (Laid-Back Camp) Season S1 + Movie + OVAs [BD][1080p]'
    })).ok,
    true
  )
  const wolf = tgt({ nextEpisode: 1, latestAired: 4, titles: ["Wolf's Rain OVA"] })
  const wolfPack = await parseReleaseTitle("Wolf's Rain (Serie + Ova) [BD 1080p]")
  assert.equal(
    (await resolveReleaseToTarget(wolfPack, wolf, {
      releaseTitle: "Wolf's Rain (Serie + Ova) [BD 1080p]"
    })).ok,
    true
  )
  const mob = tgt({ nextEpisode: 1, latestAired: 6, titles: ['Mob Psycho mini'] })
  // Specials / mini packs satisfy the mini entry.
  assert.equal(
    (await resolveReleaseToTarget(
      await parseReleaseTitle('[Fluke] Mob Psycho 100 Specials (BD 1080p HEVC Opus)'),
      mob,
      { releaseTitle: '[Fluke] Mob Psycho 100 Specials (BD 1080p HEVC Opus)' }
    )).ok,
    true
  )
  assert.equal(
    (await resolveReleaseToTarget(
      await parseReleaseTitle('[DB] Mob Psycho 100 (Complete Series+OVA+Special) [Dual Audio 10bit BD1080p]'),
      mob,
      { releaseTitle: '[DB] Mob Psycho 100 (Complete Series+OVA+Special) [Dual Audio 10bit BD1080p]' }
    )).ok,
    true
  )
  // REIGEN / S2 OVA packs must not satisfy Mob Psycho mini (different AniList entry).
  assert.equal(
    (await resolveReleaseToTarget(
      await parseReleaseTitle('[Anime Time] Mob Psycho 100 (Season 01+Season 02+Season 03+OVA) [BD]'),
      mob,
      { releaseTitle: '[Anime Time] Mob Psycho 100 (Season 01+Season 02+Season 03+OVA) [BD]' }
    )).ok,
    false
  )
})

await okAsync('an entry named "<series> OVA" keeps match keys of its own', () => {
  // A title ending in a short acronym-shaped tag used to be classified as a franchise
  // *head* and dropped from the match bag wholesale. Whole entries were left with no
  // usable name: 93 `… OVA` entries in the 2020+ non-TV audit corpus, plus `… II`,
  // `… PV`, `… CM`, `… EX`. The head is what must stay query-only, never the tagged
  // spelling — that spelling is the entry's most specific name.
  const kabuki = expandTitleVariants(
    ['kabulock ova', 'Kabukichou Sherlock OVA', 'Case File nº221: Kabukicho OVA'],
    { forSearch: ['kabulock ova', 'Kabukichou Sherlock OVA', 'Case File nº221: Kabukicho OVA'] }
  )
  assert.ok(
    kabuki.titles.some((t) => foldAlnum(t) === 'kabukichousherlockova'),
    `entry title dropped from match bag: ${JSON.stringify(kabuki.titles)}`
  )
  // The franchise head stays out, so a sibling entry cannot claim this one's releases.
  assert.ok(!kabuki.titles.some((t) => foldAlnum(t) === 'kabukichousherlock'))

  // Same shape with a Roman-numeral tag, and with the tag on every title the entry has.
  const burning = expandTitleVariants(
    ['Lie Yang Tiandao II', 'The Rule of Burning Sun II'],
    { forSearch: ['Lie Yang Tiandao II', 'The Rule of Burning Sun II'] }
  )
  assert.ok(burning.titles.length > 0)
})

await okAsync('an extras entry takes its own release, not the parent\'s episode', async () => {
  const resolveLine = async (line, target) =>
    (await resolveReleaseToTarget(await parseReleaseTitle(line), target, { releaseTitle: line })).ok

  const kabuki = tgt({
    nextEpisode: 1,
    latestAired: 6,
    format: 'OVA',
    titles: ['kabulock ova', 'Kabukichou Sherlock OVA', 'kabukichou sherlock ova']
  })
  // The whole point: Erai/FFA publish this exactly as the entry is named.
  assert.equal(await resolveLine('[Erai-raws] Kabukichou Sherlock - OVA [1080p].mkv', kabuki), true)
  assert.equal(await resolveLine('[FFA] Kabukichou Sherlock - OVA [1080p][HEVC].mkv', kabuki), true)
  // A pack that advertises the extra holds it.
  assert.equal(
    await resolveLine(
      'Kabukichou Sherlock | Case File nº221: Kabukicho [Season 1 + OVA] [WEB 1080p x265 HEVC AAC]',
      kabuki
    ),
    true
  )

  const kandagawa = tgt({
    nextEpisode: 1,
    latestAired: 1,
    format: 'OVA',
    titles: ['Kandagawa JET GIRLS OVA', 'kandagawa jet girls ova', 'Kandagawa Jet Girls OVA']
  })
  assert.equal(
    await resolveLine('[Judas] Kandagawa Jet Girls - OVA 01 [BD 1080p][HEVC x265 10bit][Eng-Subs]', kandagawa),
    true
  )
  // …and a numbered episode of the TV series it is an extra of is not this entry. Three
  // characters separate the two names, which is under every length threshold the loose
  // title match has, so nothing downstream would catch it.
  assert.ok(await unreadRefused('[-KS-] Kandagawa Jet Girls - 01 [1080p] [English Dub] [VRV] [Uncensored]', kandagawa))
  assert.ok(await unreadRefused('[Erai-raws] Kandagawa Jet Girls - 01 (Uncut) [1080p].mkv', kandagawa))

  // A release that *adds* a marker the entry's own name lacks is still the entry — the
  // check has to be directional. AniList files this OVA under a bare title.
  const sono = tgt({ nextEpisode: 1, latestAired: 1, format: 'OVA', titles: ['Onna no Sono no Hoshi'] })
  assert.equal(await resolveLine('Onna no Sono no Hoshi OVA [ARR-Badi][1080p]', sono), true)
})

await okAsync('parent TV packs and group tags do not satisfy extras / short-title films', async () => {
  // `[Monorail]` is the fansub, not an alias for the film titled Monorail.
  assert.equal(
    releaseAliasNamesTarget('[Monorail] Just Because! (BD 1080p HEVC FLAC)', ['Monorail']),
    false
  )
  assert.equal(
    (
      await resolveReleaseToTarget(
        await parseReleaseTitle('[Monorail] Just Because! (BD 1080p HEVC FLAC)'),
        tgt({ nextEpisode: 1, latestAired: 1, format: 'MOVIE', titles: ['Monorail'] }),
        { releaseTitle: '[Monorail] Just Because! (BD 1080p HEVC FLAC)' }
      )
    ).ok,
    false
  )
  // Part I must not contain-match Part III (`parti` ⊂ `partiii`).
  assert.equal(titlesLooselyMatch('Lupin III Part I', 'Lupin III: Part III'), false)
  assert.equal(
    (
      await resolveReleaseToTarget(
        await parseReleaseTitle('[HorribleSubs] Lupin III Part I (01-23) [480p] (Batch)'),
        tgt({
          nextEpisode: 1,
          latestAired: 50,
          format: 'TV',
          seasonHint: 3,
          absoluteEpisode: 179,
          titles: ['Lupin III: Part III', 'Lupin the Third Part 3']
        }),
        { releaseTitle: '[HorribleSubs] Lupin III Part I (01-23) [480p] (Batch)' }
      )
    ).ok,
    false
  )
  // Full-run parent packs are not Specials entries.
  const smash = tgt({
    nextEpisode: 1,
    latestAired: 2,
    format: 'SPECIAL',
    titles: ['Hit wo Nerae! Specials', 'Smash Hit! Specials', 'Smash Hit Specials']
  })
  assert.ok(await unreadRefused('Smash Hit! (Hit wo Nerae!) [Unofficial Batch]', smash))
  // Unlabeled specials brand without Batch still is.
  assert.equal(
    (
      await resolveReleaseToTarget(await parseReleaseTitle('Smash Hit!'), smash, {
        releaseTitle: 'Smash Hit!'
      })
    ).ok,
    true
  )
  const sweet = tgt({
    nextEpisode: 1,
    latestAired: 2,
    format: 'SPECIAL',
    titles: ['Sweet Valerian Specials']
  })
  assert.ok(await unreadRefused('Sweet Valerian 1-26  DeathSquad & AF-F & Y-F', sweet))
})

await okAsync('ToonsHub unique-title tail beats a wrong headline season', async () => {
  const star = tgt({
    anilistId: 182159,
    nextEpisode: 1,
    latestAired: 26,
    format: 'TV_SHORT',
    seasonHint: 5,
    titles: ['Shooting Star Catch! Tiniping', 'Star Catch! Teenieping']
  })
  const s1 = tgt({
    anilistId: 132034,
    nextEpisode: 1,
    latestAired: 52,
    format: 'TV_SHORT',
    seasonHint: 1,
    titles: ['Catch! Tiniping', 'Catch! Teenieping: Fairies of Emotion']
  })
  const line =
    '[ToonsHub] Catch! Teenieping S02E01 1080p AMZN WEB-DL DDP2.0 H.264 (Shooting Star Catch! Tiniping, Japanese Dub)'
  const parsed = await parseReleaseTitle(line)
  assert.equal((await resolveReleaseToTarget(parsed, star, { releaseTitle: line })).ok, true)
  assert.equal((await resolveReleaseToTarget(parsed, s1, { releaseTitle: line })).ok, false)
  const { searchPriority } = collectTitleSources(
    { id: 199603, title: { romaji: 'Princess Catch! Tiniping' } },
    {}
  )
  assert.ok(searchPriority.some((t) => /princess catch/i.test(t)), String(searchPriority))
})

await okAsync('the catalog names each Tiniping season with no shipped alias', async () => {
  // AniList and ani.zip as read on 2026-10-31 (titles, synonyms, anime relations; ani.zip titles; no TVDB id on any of them).
  // The shipped alias table these entries once had only repeated these names: the targets built from the catalog alone must
  // still give the ToonsHub rows (`Catch! Teenieping S0N ... (<this season's name>)`, live on nyaa) to the one season they name.
  const node = (id, romaji, english) => ({ id, type: 'ANIME', format: 'TV_SHORT', title: { romaji, english } })
  const s1 = node(132034, 'Catch! Tiniping', 'Catch! Teenieping: Fairies of Emotion')
  const s2 = node(157304, 'Banjjagbanjjag Catch! Tiniping', 'Twinkle Catch! Teenieping')
  const s3 = node(166046, 'Alssongdalssong Catch! Tiniping', 'Secret Catch! Teenieping')
  const s4 = node(180520, 'Seakomdalkom Catch! Tiniping', 'Dessert Catch! Teenieping')
  const s5 = node(182159, 'Shooting Star Catch! Tiniping', 'Star Catch! Teenieping')
  const s6 = node(199603, 'Princess Catch! Tiniping', null)
  const chain = [s1, s2, s3, s4, s5, s6]
  const catalog = {
    132034: { synonyms: [], episodes: 52, anizip: { 'x-kot': 'Catch! Tiniping', en: 'Catch! Teenieping: Fairies of Emotion' } },
    157304: { synonyms: [], episodes: 26, anizip: { 'x-kot': 'Banjjagbanjjag Catch! Tiniping', en: 'Twinkle Catch! Teenieping' } },
    166046: { synonyms: ['Secret Catch! Teenieping'], episodes: 26, anizip: { 'x-kot': 'Alssongdalssong Catch! Tiniping', en: 'Secret Catch! Teenieping' } },
    180520: { synonyms: ['Sweet and Sour Catch! Teenieping'], episodes: 26, anizip: { 'x-kot': 'Seakomdalkom Catch! Tiniping', en: 'Dessert Catch! Teenieping' } },
    182159: { synonyms: [], episodes: 26, anizip: { 'x-kot': 'Shooting Star Catch! Tiniping', en: 'Star Catch! Teenieping' } },
    199603: { synonyms: [], episodes: 26, anizip: { 'x-kot': 'Princess Catch! Tiniping', en: 'Princess Catch! Teenieping' } }
  }
  const built = chain.map((own, i) => {
    const edges = [
      ...(i > 0 ? [{ relationType: 'PREQUEL', node: chain[i - 1] }] : []),
      ...(i < chain.length - 1 ? [{ relationType: 'SEQUEL', node: chain[i + 1] }] : [])
    ]
    const media = { id: own.id, format: 'TV_SHORT', episodes: catalog[own.id].episodes, title: own.title, synonyms: catalog[own.id].synonyms, relations: { edges } }
    const mappings = { titles: catalog[own.id].anizip }
    const seasonHint = resolveSeasonHint(media, mappings, 1)
    const { searchPriority, matchTitles } = collectTitleSources(media, {}, { mappingTitles: titlesFromAniMappings(mappings) })
    const { titles } = expandTitleVariants(matchTitles, { forSearch: searchPriority, seasonHint: seasonHint || undefined })
    return { id: own.id, seasonHint, searchPriority, target: tgt({ anilistId: own.id, nextEpisode: 1, latestAired: media.episodes, format: 'TV_SHORT', seasonHint: seasonHint || undefined, titles }) }
  })
  // No season hint on any of them: the search was never season-tagged, so the shipped `untaggedSearch` flag changed no query.
  for (const { id, seasonHint } of built) assert.equal(seasonHint ?? null, null, `${id} season hint`)
  // ani.zip's English names Princess's Teenieping spelling, which AniList leaves empty.
  assert.ok(built[5].searchPriority.some((t) => /^princess catch! teenieping$/i.test(t)), String(built[5].searchPriority))
  const rows = {
    182159: '[ToonsHub] Catch! Teenieping S02E01 1080p AMZN WEB-DL DDP2.0 H.264 (Shooting Star Catch! Tiniping, Japanese Dub)',
    132034: '[ToonsHub] Catch! Teenieping S01E01 1080p AMZN WEB-DL DDP2.0 H.264 (Catch! Tiniping, Japanese Dub)'
  }
  for (const [owner, line] of Object.entries(rows)) {
    const parsed = await parseReleaseTitle(line)
    for (const { id, target } of built) {
      const got = (await resolveReleaseToTarget(parsed, target, { releaseTitle: line })).ok
      assert.equal(got, String(id) === owner, `${id} on ${line}`)
    }
  }
})

await okAsync('Fei Ren Zai Xianzhi takes no 2025-26 Bilibili season by a Gecko label', async () => {
  // AniList 130447 `Fei Ren Zai: Xianzhi Pian` is a 2021 ONA (12 x 5 min, synonym `Non-human Part 4`; ani.zip `Fei Ren Zai Part 5`,
  // no TVDB). A shipped alias named it `Fei Ren Zai 3rd Season Part 2`, Gecko's label for episodes Bilibili put out weekly in
  // June-July 2026 after a `3rd Season` tagged 2025 (nyaa, read 2026-10-31). No catalog source ties the entry to that label.
  const xianzhi = tgt({
    anilistId: 130447,
    nextEpisode: 1,
    latestAired: 12,
    format: 'ONA',
    titles: ['Fei Ren Zai: Xianzhi Pian', 'Non-human Part 4', 'Fei Ren Zai Part 5']
  })
  for (const line of [
    '[Gecko] Nonhuman - S03E13-E20 (非人哉; Fei Ren Zai 3rd Season Part 2) [BILI.WEB-DL 1080P AVC, AAC, SUB][BATCH]',
    '[Gecko] Nonhuman - S03E21 (非人哉; Fei Ren Zai 3rd Season Part 2) [BILI.WEB-DL 1080P AVC, AAC, SUB][295E34D1]'
  ]) {
    assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(line), xianzhi, { releaseTitle: line })).ok, false, line)
  }
})

await okAsync('Fei Ren Zai Xianzhi does not take the S01-S02 Nonhuman batch', async () => {
  const xianzhi = tgt({
    anilistId: 130447,
    nextEpisode: 1,
    latestAired: 12,
    format: 'ONA',
    titles: [
      'Fei Ren Zai: Xianzhi Pian',
      'Non-human Part 4',
      'Fei Ren Zai 3rd Season Part 2',
      'Nonhuman 3rd Season Part 2'
    ]
  })
  const batch =
    '[Gecko] Nonhuman - S01E01-S02E48/E01-E144 (非人哉; Fei Ren Zai) [WETV.WEB-DL 1080P AVC, AAC, SUB][BATCH]'
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(batch), xianzhi, { releaseTitle: batch })).ok,
    false
  )
})

await okAsync('an entity-encoded Nyaa line is decoded before the title gate reads it', async () => {
  // Nyaa RSS entity-encodes; anitomy decodes into `raw.file_name`, the caller's `item.title`
  // keeps the entity. Once the caller's line is preferred, `&#39;` folds to `39` inside the
  // stem and `&amp;` puts an `amp` token where the separator between two works should be.
  const yokoo = tgt({
    anilistId: 8663,
    nextEpisode: 1,
    latestAired: 1,
    format: 'MOVIE',
    titles: ['KISS KISS KISS', "Yokoo's 3 Animation Films", 'Tadanori Yokoo: 3 Animation Films']
  })
  const film = '[Anonymoose] Yokoo&#39;s 3 Animation Films (DVD, 10bit)'
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(film), yokoo, { releaseTitle: film })).ok,
    true
  )

  const chiyuki = tgt({
    anilistId: 143391,
    nextEpisode: 1,
    latestAired: 9,
    format: 'ONA',
    titles: ['Chiyuki no Fashion Check', "Chiyuki's Fashion Check"]
  })
  const dual = '[Alex28] Runway de Waratte Mini Anime SP1-42 &amp; Chiyuki no Fashion Check SP1-9 [1080p]'
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(dual), chiyuki, { releaseTitle: dual })).ok,
    true
  )
})

await okAsync('an alias tail naming a sibling stops the franchise head satisfying them all', async () => {
  // Six Tiniping seasons are all named `<Qualifier> Catch! Teenieping`, so the bare head
  // is a suffix of every one of them and `titlesLooselyMatch` handed season 1's episode 1
  // to all six at once. The row says which season it is in its own tail.
  const seasons = {
    132034: ['Catch! Tiniping', 'Catch! Teenieping: Fairies of Emotion'],
    157304: ['Twinkle Catch! Teenieping', 'Banjjagbanjjag Catch! Tiniping'],
    182159: ['Shooting Star Catch! Tiniping', 'Star Catch! Teenieping'],
    199603: ['Princess Catch! Teenieping', 'Princess Catch! Tiniping']
  }
  const s1line =
    '[ToonsHub] Catch! Teenieping S01E01 1080p AMZN WEB-DL DDP2.0 H.264 (Catch! Tiniping, Japanese Dub)'
  const s1parsed = await parseReleaseTitle(s1line)
  for (const [id, titles] of Object.entries(seasons)) {
    const target = tgt({ anilistId: Number(id), nextEpisode: 1, latestAired: 26, format: 'TV_SHORT', titles })
    const got = (await resolveReleaseToTarget(s1parsed, target, { releaseTitle: s1line })).ok
    assert.equal(got, id === '132034', `${id} took season 1 episode 1`)
  }

  // The reprieve: a tail that is this entry under another spelling. Word order and an
  // article apart from the AniList English, and the same 1987 film.
  const honne = tgt({
    anilistId: 1034,
    nextEpisode: 1,
    latestAired: 1,
    format: 'MOVIE',
    titles: ['Ouritsu Uchuugun: Honneamise no Tsubasa', 'Royal Space Force: The Wings of Honneamise']
  })
  const film =
    'Honneamise no Tsubasa [Royal Space Force Wings of the Honneamise] (1987) (BDRip 1788x1023p x265 HEVC)[sxales]'
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(film), honne, { releaseTitle: film })).ok,
    true
  )
})

await okAsync('a release numbered with a CJK part counter states its episode', async () => {
  // Anitomy hands back the counter glued to the digit (`"1巻"`), which parsed as no
  // episode at all — so a disc release naming `- 01` was judged unnumbered and refused
  // by the pack rules.
  assert.deepEqual(parseEpisodeField('1巻'), { single: 1, lo: null, hi: null })
  assert.deepEqual(parseEpisodeField('3話'), { single: 3, lo: null, hi: null })
  assert.deepEqual(parseEpisodeField('2章'), { single: 2, lo: null, hi: null })
  // Season / cour counters name a span, not an episode inside it — reading `第2季` as
  // episode 2 would be the same error pointing the other way.
  assert.deepEqual(parseEpisodeField('2季'), { single: null, lo: null, hi: null })
  assert.deepEqual(parseEpisodeField('2期'), { single: null, lo: null, hi: null })

  const eroge = tgt({
    nextEpisode: 1,
    latestAired: 2,
    format: 'OVA',
    titles: ['Real Eroge Situation! 2 The Animation', 'real eroge situation 2 the animation']
  })
  const line =
    '[SakuraCircle] Real Eroge Situation! 2 The Animation - 01 (リアルエロゲシチュエーション！2 THE ANIMATION 第1巻) - English Softsubs'
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(line), eroge, { releaseTitle: line })).ok,
    true
  )
})

await okAsync('numbered movie installments map to absolute episode', async () => {
  assert.equal(installmentNumberFromTitles(['Towa no Quon 3: Mugen no Renza']), 3)
  assert.equal(installmentNumberFromTitles(['Mob Psycho 100']), null)
  assert.equal(
    seasonHintFromTrailingDigit({
      format: 'TV',
      episodes: 12,
      title: { romaji: 'Thunderbolt Fantasy: Touriken Yuuki 4' }
    }),
    4
  )
  assert.equal(
    seasonHintFromTrailingDigit({
      format: 'TV',
      episodes: 25,
      title: { romaji: 'Oshiri Tantei 7 Part 2', english: 'Butt Detective 7 Part 2' }
    }),
    null
  )
  assert.equal(
    seasonHintFromTrailingDigit({
      format: 'TV',
      episodes: 12,
      title: { romaji: '5-Oku-nen Button Part 2' }
    }),
    null
  )
  assert.equal(
    seasonHintFromTrailingDigit({
      format: 'MOVIE',
      episodes: 1,
      title: { romaji: 'Broken Blade 5' }
    }),
    null
  )
  assert.deepEqual(movieInstallmentFromRelease('[Aurora] Towa No Quon - Movie 3 [1080p]'), {
    single: 3,
    lo: null,
    hi: null
  })
  assert.deepEqual(movieInstallmentFromRelease('Towanoquon Movie 1-6'), {
    single: null,
    lo: 1,
    hi: 6
  })

  const titles = ['Towa no Quon 3: Mugen no Renza', 'Towa no Quon']
  const quon3 = tgt({ nextEpisode: 1, latestAired: 1, absoluteEpisode: 3, titles })
  const right = await parseReleaseTitle('[Aurora] Towa No Quon - Movie 3 [1080p HEVC BDRip Flac Dual Audio]')
  assert.deepEqual(
    await resolveReleaseToTarget(right, quon3, {
      releaseTitle: '[Aurora] Towa No Quon - Movie 3 [1080p HEVC BDRip Flac Dual Audio]'
    }),
    { ok: true, episode: 1 }
  )
  const wrong = await parseReleaseTitle('[Aurora] Towa No Quon - Movie 1 [1080p HEVC BDRip Flac Dual Audio]')
  assert.equal(
    (await resolveReleaseToTarget(wrong, quon3, {
      releaseTitle: '[Aurora] Towa No Quon - Movie 1 [1080p HEVC BDRip Flac Dual Audio]'
    })).ok,
    false
  )
  const batch = await parseReleaseTitle('[Exiled-Destiny] Towanoquon Movie 1-6 [BD 1080P] [Dual Audio]')
  assert.deepEqual(
    await resolveReleaseToTarget(batch, quon3, {
      releaseTitle: '[Exiled-Destiny] Towanoquon Movie 1-6 [BD 1080P] [Dual Audio]'
    }),
    { ok: true, episode: 1 }
  )
  // ani.zip stamps every single-entry film absoluteEpisodeNumber=1. That must not
  // engage the installment gate — otherwise Ojii-san's only Nyaa rip (unnumbered) is
  // refused while Quon 3 still correctly demands Movie 3.
  const ojii = tgt({
    nextEpisode: 1,
    latestAired: 1,
    absoluteEpisode: 1,
    titles: ['Ojii-san no Lamp', "Grandfather's Lamp"]
  })
  const ojiiRip = await parseReleaseTitle(
    '[DeadFish] Young Animator Training Project: Ojii-san no Lamp - Special [720p][AAC].mp4'
  )
  assert.deepEqual(
    await resolveReleaseToTarget(ojiiRip, ojii, {
      releaseTitle: '[DeadFish] Young Animator Training Project: Ojii-san no Lamp - Special [720p][AAC].mp4'
    }),
    { ok: true, episode: 1 }
  )
  const bareHead = await parseReleaseTitle('[Group] Towa no Quon [BD]')
  assert.equal(
    (await resolveReleaseToTarget(bareHead, quon3, { releaseTitle: '[Group] Towa no Quon [BD]' })).ok,
    false,
    'franchise head alone must not satisfy Movie 3'
  )
  // Festival-slot absoluteEpisode: uniquely named film still accepts its unlabeled rip
  // (live Kaseki Dorobou / 103730). Franchise-head Quon refuse above must stay intact.
  const kaseki = tgt({
    nextEpisode: 1,
    latestAired: 1,
    absoluteEpisode: 4,
    titles: ['Kaseki Dorobou to Kyouryuuseki', 'Fossil Thief and the Dinosaur Stones'],
    format: 'ONA'
  })
  const kasekiRip = await parseReleaseTitle(
    'Kaseki Dorobou to Kyouryuuseki [化石ドロボウと恐竜石] (MOVIE 2011)'
  )
  assert.deepEqual(
    await resolveReleaseToTarget(kasekiRip, kaseki, {
      releaseTitle: 'Kaseki Dorobou to Kyouryuuseki [化石ドロボウと恐竜石] (MOVIE 2011)'
    }),
    { ok: true, episode: 1 }
  )
  // Short exact festival-slot identity (INTERIOR abs=3) — not a franchise head.
  const interior = tgt({
    nextEpisode: 1,
    latestAired: 1,
    absoluteEpisode: 3,
    titles: ['INTERIOR', 'Interior'],
    format: 'ONA'
  })
  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle('Interior [インテリア] (MOVIE 2011)'), interior, {
      releaseTitle: 'Interior [インテリア] (MOVIE 2011)'
    }),
    { ok: true, episode: 1 }
  )
  // Franchise-head rip of film 1 must not satisfy film 2 just because abs>1 and the
  // unique title loosely contains the head (live Robot Taekwon V sequels).
  const taekwon2 = tgt({
    nextEpisode: 1,
    latestAired: 1,
    absoluteEpisode: 2,
    titles: ['Robot Taekwon V: Wooju Jakjeon', 'Robot Taekwon V'],
    format: 'MOVIE'
  })
  assert.equal(
    (
      await resolveReleaseToTarget(await parseReleaseTitle('Robot Taekwon V (1976)[ARR]'), taekwon2, {
        releaseTitle: 'Robot Taekwon V (1976)[ARR]'
      })
    ).ok,
    false
  )
  // Whisper of the Heart: ani.zip absolute=10 must not engage the installment gate.
  // Synonym "Ghibli Movie 10" is a studio catalog tag — not Movie 10.
  assert.equal(
    installmentNumberFromTitles([
      'Mimi wo Sumaseba',
      'Whisper of the Heart',
      'Ghibli Movie 10',
      'If You Listen Carefully'
    ]),
    null
  )
  assert.equal(
    resolveAbsoluteEpisodeForTarget({
      mappings: { episodes: { 1: { absoluteEpisodeNumber: 10 } } },
      episode: 1,
      titles: ['Mimi wo Sumaseba', 'Whisper of the Heart', 'Ghibli Movie 10'],
      format: 'MOVIE',
      episodes: 1
    }),
    null
  )
  const whisper = tgt({
    nextEpisode: 1,
    latestAired: 1,
    absoluteEpisode: undefined,
    titles: ['Mimi wo Sumaseba', 'Whisper of the Heart']
  })
  const whisperRip = await parseReleaseTitle('Whisper of the Heart (1995) [1080p]')
  assert.deepEqual(
    await resolveReleaseToTarget(whisperRip, whisper, {
      releaseTitle: 'Whisper of the Heart (1995) [1080p]'
    }),
    { ok: true, episode: 1 }
  )
  // Kara no Kyoukai chapter from English title; complete box covers chapter films.
  assert.equal(
    installmentNumberFromTitles(['the Garden of sinners Chapter 3: remaining sense of pain']),
    3
  )
  assert.equal(isFranchiseCompleteMoviePack('[Group] Kara no Kyoukai Full Series [BD]'), true)
  assert.equal(isFranchiseCompleteMoviePack('[Group] Kara no Kyoukai Movie 3 [BD]'), false)
  const knk3 = tgt({
    nextEpisode: 1,
    latestAired: 1,
    absoluteEpisode: 3,
    titles: ['Kara no Kyoukai', 'the Garden of sinners Chapter 3: remaining sense of pain']
  })
  const knkBox = await parseReleaseTitle('[Group] Kara no Kyoukai Full Series INTEGRALE [BD]')
  assert.deepEqual(
    await resolveReleaseToTarget(knkBox, knk3, {
      releaseTitle: '[Group] Kara no Kyoukai Full Series INTEGRALE [BD]'
    }),
    { ok: true, episode: 1 }
  )
  const knkChap = await parseReleaseTitle('[Group] Kara no Kyoukai Chapter 3 [BD]')
  assert.deepEqual(
    await resolveReleaseToTarget(knkChap, knk3, {
      releaseTitle: '[Group] Kara no Kyoukai Chapter 3 [BD]'
    }),
    { ok: true, episode: 1 }
  )
  // The complete-box waiver is for numbered installment films only. Applied to any
  // target it becomes a franchise-head wildcard — these two entries are not
  // installments of the boxes that share their head, so the boxes cannot hold them.
  // `Haibara Ai Monogatari` is a compilation special, not a numbered Conan film.
  const conanTarget = tgt({
    nextEpisode: 1,
    latestAired: 1,
    absoluteEpisode: null,
    titles: [
      'Meitantei Conan: Haibara Ai Monogatari - Kurogane no Mystery Train',
      'Detective Conan: The Story of Ai Haibara'
    ]
  })
  const conanBox = 'Detective Conan Movies 01-23 + Specials + Trailers (Multiple Subtitles) (Bili WEB-DL) [eva]'
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(conanBox), conanTarget, { releaseTitle: conanBox })).ok,
    false
  )
  // `Otome wa Boku ni Koishiteru [Complete]` is the 2006 TV run; the target is a
  // separate 2020 OVA that only shares the head.
  const otomeTarget = tgt({
    nextEpisode: 1,
    latestAired: 1,
    absoluteEpisode: null,
    titles: ['Otome wa Boku ni Koishiteru: Mittsu no Kiraboshi - The Animation']
  })
  const otomeBox = 'Otome wa Boku ni Koishiteru [Complete]'
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(otomeBox), otomeTarget, { releaseTitle: otomeBox })).ok,
    false
  )
})

await okAsync('seadex_only misses: Episode-N abs, Hepburn drift, extras packs, S00 OVA', async () => {
  // K-ON Live House: synonym "Episode 14" must not set absoluteEpisode.
  assert.equal(
    installmentNumberFromTitles(['K-ON!: Live House!', 'K-On! OVA', 'K-On! Episode 14']),
    null
  )
  assert.equal(
    resolveAbsoluteEpisodeForTarget({
      mappings: { episodes: { 1: { absoluteEpisodeNumber: 14 } } },
      episode: 1,
      titles: ['K-ON!: Live House!', 'K-On! Episode 14'],
      format: 'OVA',
      episodes: 1
    }),
    null
  )
  // …but the TV-slot number is still a search/resolve hint for SPECIAL/OVA entries
  // that ship under the parent series' episode numbering (`Momentary Lily - 14`).
  assert.equal(tvSlotEpisodeFromTitles(['Momentary Lily Episode 14', 'Momentary Lily SPECIAL']), 14)
  assert.equal(
    resolveTvSlotEpisodeForTarget({
      titles: ['Momentary Lily: Tsuzuite iku Kappou, Kappou!', 'Momentary Lily Episode 14'],
      format: 'SPECIAL',
      episodes: 1
    }),
    14
  )
  assert.ok(titlesLooselyMatch('Momentary Lily Episode 14', 'Momentary Lily'))
  const momentary = tgt({
    nextEpisode: 1,
    latestAired: 1,
    format: 'SPECIAL',
    tvSlotEpisode: 14,
    titles: expandTitleVariants(
      ['Momentary Lily: Tsuzuite iku Kappou, Kappou!', 'Momentary Lily Episode 14'],
      { format: 'SPECIAL' }
    ).titles
  })
  assert.deepEqual(
    await resolveReleaseToTarget(
      await parseReleaseTitle('[Erai-raws] Momentary Lily - 14 [1080p CR WEBRip HEVC EAC3][MultiSub]'),
      momentary,
      { releaseTitle: '[Erai-raws] Momentary Lily - 14 [1080p CR WEBRip HEVC EAC3][MultiSub]' }
    ),
    { ok: true, episode: 1 }
  )
  assert.equal(
    (await resolveReleaseToTarget(
      await parseReleaseTitle('[Erai-raws] Momentary Lily - 01 [1080p CR WEBRip HEVC EAC3][MultiSub]'),
      momentary,
      { releaseTitle: '[Erai-raws] Momentary Lily - 01 [1080p CR WEBRip HEVC EAC3][MultiSub]' }
    )).ok,
    false,
    'TV ep 1 must not satisfy the Episode-14 SPECIAL'
  )
  // The gate has to hold on a target that never stated its length. Comparing an absent
  // count against `<= 1` answers false — NaN loses every comparison — and the guard used
  // to switch itself off on exactly the entries it protects, readmitting parent ep 1.
  assert.deepEqual(allowedSearchEpisodes({ nextEpisode: 1, tvSlotEpisode: 14, episodes: 1 }), [14])
  assert.deepEqual(
    allowedSearchEpisodes({ nextEpisode: 1, latestAired: 1, tvSlotEpisode: 14, episodes: 1 }),
    [14]
  )
  // `mappedEpisode` / `absoluteEpisode` carry the same placeholder 1 on these entries,
  // so passing them through would put parent ep 1 back in the allowed list.
  for (const extra of [{ mappedEpisode: 1 }, { absoluteEpisode: 1 }]) {
    assert.deepEqual(
      allowedSearchEpisodes({ nextEpisode: 1, latestAired: 1, tvSlotEpisode: 14, episodes: 1, ...extra }),
      [14],
      String(Object.keys(extra))
    )
  }
  // A genuine multi-episode entry keeps its own seasonal numbering either way.
  assert.deepEqual(
    allowedSearchEpisodes({ nextEpisode: 3, latestAired: 12, tvSlotEpisode: 14, episodes: 12 }),
    [3, 14]
  )
  assert.equal(
    seasonHintFromTrailingDigit({
      format: 'SPECIAL',
      episodes: 2,
      title: { romaji: 'Hourou Musuko Specials' },
      synonyms: ['Hourou Musuko Episode 10', 'Wandering Son Specials']
    }),
    null
  )
  const kon = tgt({
    nextEpisode: 1,
    latestAired: 1,
    titles: ['K-ON!: Live House!', 'K-On! OVA']
  })
  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle('K-On! Live House'), kon, {
      releaseTitle: 'K-On! Live House'
    }),
    { ok: true, episode: 1 }
  )

  // Parol / Paroru + Mirai Shima / Miraijima.
  assert.equal(softHepburnFold('Parol no Mirai Shima'), softHepburnFold('Paroru no Miraijima'))
  assert.ok(titlesLooselyMatch('Parol no Miraijima', 'Paroru no Miraijima'))
  assert.ok(titlesLooselyMatch('Parol no Miraijima', 'Parol no Mirai Shima'))

  // Kotoura "Yori" connector.
  assert.ok(
    titlesLooselyMatch('Kotoura-san Yori - Haruka no Heya', 'Kotoura-san: Haruka no Heya')
  )
  const kotoura = tgt({
    nextEpisode: 1,
    latestAired: 6,
    titles: ['Kotoura-san: Haruka no Heya', 'The Troubled Life of Miss Kotoura: Haruka no Heya']
  })
  const kotouraRel =
    'Kotoura-san Yori - Haruka no Heya 琴浦さんより 春香の部屋 第1-6回 (ONA 1280x720 x264 AAC)'
  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(kotouraRel), kotoura, {
      releaseTitle: kotouraRel
    }),
    { ok: true, episode: 1 }
  )

  // Chuunibyou Ren OVA: long AL subtitle ↔ fansub "The Rikka Wars"; S00E02 slot.
  const chuuniTitles = [
    'Chuunibyou demo Koi ga Shitai! Ren: Saisei no... Jaou Shingan Mokushiroku',
    'Love, Chunibyo & Other Delusions - Heart Throb -: The Rikka Wars/ Apocalypse of the Wicked Lord Shingan Reborn'
  ]
  const kantai =
    '[Kantai] Chuunibyou demo Koi ga Shitai! Ren - The Rikka Wars (BD 1920x1080 FLAC) [F3075E98].mkv'
  assert.ok(releaseMatchesTargetTitles(kantai, chuuniTitles, { wantedEpisodes: [1] }))
  const chuuni = tgt({ nextEpisode: 1, latestAired: 1, titles: chuuniTitles, format: 'OVA' })
  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(kantai), chuuni, { releaseTitle: kantai }),
    { ok: true, episode: 1 }
  )
  const uba =
    '[uba] Love, Chunibyo & Other Delusions! - S00E02 - OVA 2: The Rikka Wars (Apocalypse of the Wicked Lord Shingan Reborn) (BD Remux 1080p AVC FLAC 2.0) [Dual-Audio] | Chuunibyou demo Koi ga Shitai! Ren Special | Heart Throb - The Rikka Wars'
  assert.equal(unaccountedSequelMarker(uba, chuuniTitles, [1]), null)
  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(uba), chuuni, { releaseTitle: uba }),
    { ok: true, episode: 1 }
  )

  // DearS Special inside parent complete pack.
  assert.equal(releaseMatchesExtrasKind('DearS Anime Complete (Special + Preview)', 'special'), true)
  assert.ok(releaseMatchesExtrasParent('DearS Anime Complete (Special)', ['DearS']))
  const dears = tgt({
    nextEpisode: 1,
    latestAired: 1,
    titles: ['DearS: Kin no Tama desu no?', 'DearS Special'],
    format: 'SPECIAL'
  })
  const dearsPack =
    '[SD] DearS Anime Complete (Special [Dual Audio FLAC] + Preview + UnAired) 2004'
  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(dearsPack), dears, {
      releaseTitle: dearsPack
    }),
    { ok: true, episode: 1 }
  )

  // Hourou Musuko Specials ↔ Season 1 + OVA pack.
  assert.equal(
    releaseMatchesExtrasKind('[smol] Wandering Son (Season 1 + OVA)', 'special'),
    true
  )
  const hourou = tgt({
    nextEpisode: 1,
    latestAired: 2,
    titles: ['Hourou Musuko Specials', 'Wandering Son Specials'],
    format: 'SPECIAL'
  })
  const hourouPack =
    '[smol] Wandering Son (Season 1 + OVA) (BD 1080p HEVC Opus) | Hourou Musuko'
  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(hourouPack), hourou, {
      releaseTitle: hourouPack
    }),
    { ok: true, episode: 1 }
  )

  // Anime Mirai films: franchise absolute must not gate unlabeled rips.
  assert.equal(
    resolveAbsoluteEpisodeForTarget({
      mappings: { episodes: { 1: { absoluteEpisodeNumber: 13 } } },
      episode: 1,
      titles: ['Harmonie', 'Anime Mirai 2014'],
      format: 'MOVIE',
      episodes: 1
    }),
    null
  )
  const harmonie = tgt({
    nextEpisode: 1,
    latestAired: 1,
    titles: ['Harmonie', 'Anime Mirai 2014'],
    format: 'MOVIE'
  })
  assert.deepEqual(
    await resolveReleaseToTarget(
      await parseReleaseTitle('[YURI] Harmonie [BD 1080p x264 10bit FLAC]'),
      harmonie,
      { releaseTitle: '[YURI] Harmonie [BD 1080p x264 10bit FLAC]' }
    ),
    { ok: true, episode: 1 }
  )
})

ok('short titles get year anchors for Nyaa disambiguation', () => {
  assert.equal(needsYearDisambiguation('Memory'), true)
  assert.equal(needsYearDisambiguation('Ai'), true)
  assert.equal(needsYearDisambiguation('X OVA'), true)
  assert.equal(needsYearDisambiguation('Memory 1987'), false)
  assert.equal(needsYearDisambiguation('Fullmetal Alchemist Brotherhood'), false)
  const anchored = withYearAnchoredTitles(['Memory', 'Ai'], 1987)
  assert.ok(anchored.some((t) => /Memory.*1987/.test(t)))
  // Pre-1980 Tezuka shorts still get year forms (Memory 1964).
  const classic = withYearAnchoredTitles(['Memory'], 1964)
  assert.ok(classic.some((t) => /Memory.*1964/.test(t)))
  const specs = buildBaselineOrSearchSpecs(
    tgt({
      titles: ['Memory'],
      searchQueries: ['Memory'],
      nextEpisode: 1,
      year: 1987,
      format: 'MOVIE',
      latestAired: 1
    }),
    { includeAbsolute: false }
  )
  assert.ok(
    specs.some((s) => s.role === 'or_year' && /1987/.test(s.q)),
    JSON.stringify(specs.map((s) => s.role + ':' + s.q))
  )
  // Year / classic-pack must precede bare OR so False Memory cannot fill the feed first.
  const yearIdx = specs.findIndex((s) => s.role === 'or_year')
  const bareIdx = specs.findIndex((s) => s.role === 'or_bare')
  assert.ok(yearIdx >= 0 && bareIdx >= 0 && yearIdx < bareIdx)
  const classicSpecs = buildBaselineOrSearchSpecs(
    tgt({
      titles: ['Memory'],
      searchQueries: ['Memory'],
      nextEpisode: 1,
      year: 1964,
      format: 'MOVIE',
      latestAired: 1
    }),
    { includeAbsolute: false }
  )
  assert.ok(
    classicSpecs.some((s) => s.role === 'or_classic_pack' && /Tezuka/.test(s.q)),
    JSON.stringify(classicSpecs.map((s) => s.role + ':' + s.q))
  )
})

ok('3x3 brand digits are title identity, not season/episode', () => {
  assert.equal(
    compoundBrandDigitIsTitleIdentity('3x3 Eyes: Seima Densetsu OVA', ['3x3 EYES Seima Densetsu'], 3),
    true
  )
  assert.equal(arabicSeasonIsTitleIdentity('3x3 Eyes OVA', ['3x3 Eyes'], 3), true)
  assert.equal(numberBelongsToTitle('[Joe] 3x3 Eyes OVA', ['3x3 Eyes'], 3), true)
})

ok('collab CM titles match extended Kate-style commercial names', () => {
  // AniList keeps `… CM`; fansubs ship the full partner + spot subtitle.
  assert.equal(
    titlesLooselyMatch(
      '[TardSubs] Evangelion x Kate Tokyo: Ayanami Rei, Hajimete no Kuchibeni Extended 20s version (WEB 1080p)',
      'Evangelion x KATE CM'
    ),
    true
  )
  assert.equal(
    releaseMatchesTargetTitles(
      '[TardSubs] Evangelion x Kate Tokyo: Ayanami Rei, Hajimete no Kuchibeni Extended 20s version (WEB 1080p)',
      ['Evangelion x KATE CM']
    ),
    true
  )
})

ok('short brand tokens match Movie/year tagged releases', () => {
  assert.equal(
    titlesLooselyMatch('[Live-eviL]_Windaria_Movie_1986_[DVD]', 'Windaria'),
    true
  )
  assert.equal(installmentNumberFromTitles(['DAICON IV Opening Animation', 'DAICON 4']), null)
  assert.equal(installmentNumberFromTitles(['Break Blade 5', 'Break Blade 5: Shisen no Hate']), 5)
  assert.equal(
    installmentNumberFromTitles(['Macross 7: Ginga ga Ore wo Yonde Iru', 'Macross 7']),
    null
  )
})

ok('anthology inventories and installment chapter names resolve', () => {
  const tezuka =
    'Osamu Tezuka Experimental Films BDRip (Broken down film, Cigarettes and ashes, Drop, Genesis, Jumping, Legend of the forest 1-2, Male, Memory, Mermaid, Muramasa, Pictures at the exhibition, Push, Selfportrait, Tales of the street corner)'
  assert.equal(anthologyListsTargetTitle(tezuka, ['Memory']), true)
  assert.equal(anthologyListsTargetTitle(tezuka, ['Broken Down Film']), true)
  assert.equal(
    releaseNamesInstallmentFilm(
      'The Garden of Sinners - Epilogue (2011)',
      ['Kara no Kyoukai: Shuushou', 'The Garden of Sinners: Epilogue'],
      8
    ),
    true
  )
})

ok('RahXephon Interlude / AoT Gaiden expose extras parents', () => {
  assert.deepEqual(
    extrasParentTitles([
      'RahXephon Interlude: Her and Herself/Thatness and Thereness',
      'RahXephon Kansoukyoku: Kanojo to Kanojo Jishin to'
    ]),
    ['RahXephon']
  )
  const aot = extrasParentTitles([
    'Shingeki no Kyojin Gaiden: Kuinaki Sentaku',
    'Attack on Titan: No Regrets'
  ])
  assert.ok(aot.includes('Shingeki no Kyojin'))
  assert.ok(aot.includes('Attack on Titan'))
})

await okAsync('query_flood hard cases resolve after matching fixes', async () => {
  const three = tgt({
    nextEpisode: 1,
    latestAired: 3,
    titles: ['3x3 EYES Seima Densetsu', 'Shin 3x3 Eyes'],
    format: 'OVA'
  })
  assert.deepEqual(
    await resolveReleaseToTarget(
      await parseReleaseTitle('[Joe] 3x3 Eyes: Seima Densetsu (BD 960x720 HEVC 10bit AAC) OVA'),
      three,
      { releaseTitle: '[Joe] 3x3 Eyes: Seima Densetsu (BD 960x720 HEVC 10bit AAC) OVA' }
    ),
    { ok: true, episode: 1 }
  )
  const rah = tgt({
    nextEpisode: 1,
    latestAired: 1,
    titles: [
      'RahXephon Interlude: Her and Herself/Thatness and Thereness',
      'RahXephon Kansoukyoku: Kanojo to Kanojo Jishin to'
    ],
    format: 'OVA'
  })
  assert.deepEqual(
    await resolveReleaseToTarget(
      await parseReleaseTitle('[UQW] RahXephon - OVA [DVDRip 576p]'),
      rah,
      { releaseTitle: '[UQW] RahXephon - OVA [DVDRip 576p]' }
    ),
    { ok: true, episode: 1 }
  )
  const nine = tgt({
    nextEpisode: 1,
    latestAired: 12,
    titles: ['009-1', 'Zero Zero Nine One'],
    format: 'TV',
    seasonHint: 1
  })
  assert.deepEqual(
    await resolveReleaseToTarget(
      await parseReleaseTitle('[cLT]_009-1_[01-13][Complete][DVDrip_Dual_Audio]'),
      nine,
      { releaseTitle: '[cLT]_009-1_[01-13][Complete][DVDrip_Dual_Audio]' }
    ),
    { ok: true, episode: 1 }
  )
})

await okAsync('a Roman numeral that is the show name is not a season', async () => {
  assert.equal(
    romanSeasonIsTitleIdentity('Chou Denji Robo Combattler V (1976)(480p BD)[scs]', [
      'Chou Denji Robo Combattler V'
    ]),
    true
  )
  // Mid-title franchise Roman: Lupin III 3DCG / Master File disc naming.
  assert.equal(
    romanSeasonIsTitleIdentity(
      '[TardS] Lupin III - Master File 3DCG (480p) [95028AE3]',
      ['Lupin III 3DCG']
    ),
    true
  )
  // Overlord II is a real season tag when the target is unmarked Overlord.
  assert.equal(romanSeasonIsTitleIdentity('Overlord II - 01', ['Overlord']), false)
  // The season *hint* side of the same problem. `stripSeasonWords` reads a trailing Roman
  // numeral as a season for every one of these, and the string alone does not separate the
  // name from the tag. The catalog does: the numeral is the name where every AniList title
  // form carries it and AniList records relations with no prequel (`Overlord II` has one).
  assert.equal(stripSeasonWords('Chou Denji Robo Combattler V').season, 5)
  assert.equal(stripSeasonWords('Overlord II').season, 2)
  // AniList 1068 as the MAL-10k library recorded it (relations: two CHARACTER manga edges).
  const combattler = {
    id: 1068,
    format: 'TV',
    episodes: 54,
    title: { romaji: 'Chou Denji Robo Combattler V', english: 'Combattler V', native: '超電磁ロボ コン・バトラーV' },
    relations: { edges: [{ relationType: 'CHARACTER', node: { id: 138644, type: 'MANGA', format: 'MANGA', title: { romaji: 'God Bird' } } }] }
  }
  const overlord2 = {
    id: 98437,
    format: 'TV',
    episodes: 13,
    title: { romaji: 'Overlord II', english: 'Overlord II', native: 'オーバーロードⅡ' },
    relations: { edges: [{ relationType: 'PREQUEL', node: { id: 20832, type: 'ANIME', format: 'TV', title: { romaji: 'Overlord' } } }] }
  }
  assert.equal(titleNumeralIsShowName(combattler, 'V'), true)
  assert.equal(titleNumeralIsShowName(overlord2, 'II'), false)
  // Relations not given answer nothing; nor does a form without the numeral.
  assert.equal(titleNumeralIsShowName({ ...combattler, relations: { edges: [] } }, 'V'), false)
  assert.equal(titleNumeralIsShowName({ ...combattler, title: { ...combattler.title, english: 'Combattler' } }, 'V'), false)
  assert.equal(titleNumeralIsShowName(null, 'V'), false)
  // Without TVDB's season the title alone would make it season 5; with TVDB's season 1 too.
  assert.equal(resolveSeasonHint(combattler, null, 1), null)
  assert.equal(resolveSeasonHint(combattler, { episodes: { 1: { seasonNumber: 1, episodeNumber: 1 } } }, 1), 1)
  assert.equal(resolveSeasonHint(overlord2, null, 1), 2)
  const parsed = await parseReleaseTitle('Chou Denji Robo Combattler V (1976)(480p BD)[scs]')
  const r = await resolveReleaseToTarget(
    parsed,
    tgt({ nextEpisode: 1, latestAired: 54, titles: ['Chou Denji Robo Combattler V'] }),
    { releaseTitle: 'Chou Denji Robo Combattler V (1976)(480p BD)[scs]' }
  )
  assert.equal(r.ok, true)
  // With the season hint the live AutoGrab target actually carries. `resolve` waives the
  // Roman numeral at its own season gate, but the title gate runs first and used to
  // return `no_match` — every release of Combattler V, the only season there is, was
  // refused as "season 5 ≠ season 1". Found by the live download matrix, not the corpus:
  // the replay harness never passes `seasonHint`, so it cannot see this.
  const hinted = await resolveReleaseToTarget(
    parsed,
    tgt({
      nextEpisode: 1,
      latestAired: 54,
      seasonHint: 1,
      titles: ['Chou Denji Robo Combattler V', 'Combattler V']
    }),
    { releaseTitle: 'Chou Denji Robo Combattler V (1976)(480p BD)[scs]' }
  )
  assert.equal(hinted.ok, true)
  // The season gate still works where the numeral is a real season tag.
  assert.equal(
    releaseMatchesTargetTitles('[HorribleSubs] Overlord II - 01 [1080p]', ['Overlord'], {
      seasonHint: 1
    }),
    false
  )
  assert.ok(searchSpellingVariants('Chou Denji Robo Combattler V').some((v) => /Robot/i.test(v)))

  const lupinParsed = await parseReleaseTitle('[TardS] Lupin III - Master File 3DCG (480p) [95028AE3]')
  const lupin = await resolveReleaseToTarget(
    lupinParsed,
    tgt({ nextEpisode: 1, latestAired: 1, titles: ['Lupin III 3DCG'], format: 'SPECIAL' }),
    { releaseTitle: '[TardS] Lupin III - Master File 3DCG (480p) [95028AE3]' }
  )
  assert.equal(lupin.ok, true)
})

await okAsync('an audio channel layout is not an episode number', async () => {
  // Scene names carry `DTS-HD MA 5.1` / `DDP 2.0` outside the brackets, and the "whatever
  // digits survive is an episode" scan read the 5 of 5.1 as episode 5 — which rejected
  // the only 1080p remux of Mazinkaiser as if it were a numbered single.
  const target = tgt({ nextEpisode: 1, latestAired: 7, titles: ['Mazinkaiser'] })
  assert.equal(await packResolves(target, 'Mazinkaiser S01 1080p BluRay REMUX AVC Dual-Audio DTS-HD MA 5.1-NAN0'), true)
  // A real episode number alongside the same audio spec still reads as a single.
  assert.ok(await unreadRefused('Mazinkaiser - 05 1080p WEB-DL DDP 5.1 H.264-GRP', target))
})

ok('a franchise number in the middle of a title is title text too', () => {
  // A number the title carries *before* more title words costs the parser everything
  // after it: "Mob Psycho 100 Reigen Shirarezaru Kiseki no Reinouryokusha" parses as
  // episode 100 of "Mob Psycho". Only the trailing shape was recognised, so this one
  // failed the title gate as well as the episode gate.
  const titles = ['Mob Psycho 100 REIGEN', 'Mob Psycho 100 REIGEN: Shirarezaru Kiseki Reinouryokusha']
  const line = '[Erai-raws] Mob Psycho 100 Reigen Shirarezaru Kiseki no Reinouryokusha [1080p]'
  assert.equal(numberBelongsToTitle(line, titles, 100), true)
  // The number still has to be a word of the title, not any digits inside it: episode 10
  // of a show called "… 100" is a real episode.
  assert.equal(numberBelongsToTitle('[G] Mob Psycho 100 - 10 [1080p]', ['Mob Psycho 100'], 10), false)
})
await okAsync('a mid-title franchise number does not fail the title gate', async () => {
  // Every group carrying this OVA (Erai-raws, FreakCrSuBuS, KiyoshiStar) was rejected as
  // `no_match`, because the parsed title had been cut back to "Mob Psycho" — the show
  // audited as `query_flood` with the right rows sitting in the response.
  const target = tgt({
    nextEpisode: 1,
    latestAired: 1,
    titles: ['Mob Psycho 100 REIGEN', 'Mob Psycho 100 REIGEN: Shirarezaru Kiseki Reinouryokusha']
  })
  const title = '[Erai-raws] Mob Psycho 100 Reigen Shirarezaru Kiseki no Reinouryokusha [1080p][Multiple Subtitle].mkv'
  const parsed = await parseReleaseTitle(title)
  const r = await resolveReleaseToTarget(parsed, target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, true)
  assert.equal(r.episode, 1)

  // …and a real episode of the numbered parent series must still not satisfy it.
  const sequel = '[NC-Raws] Mob Psycho 100 III - 12 (B-Global 1920x1080 HEVC AAC MKV)'
  const sequelParsed = await parseReleaseTitle(sequel)
  const rejected = await resolveReleaseToTarget(sequelParsed, target, { host: 'nyaa', releaseTitle: sequel })
  assert.equal(rejected.ok, false)
})

console.log('a bracketed season tag still declares a season')
ok('Season N inside brackets is read, not discarded', () => {
  // Group tags are stripped before the season parse, which also deleted every legitimate
  // "(Season 1)" / "[Season 1 Part 2]" — so those releases reported no season at all and
  // sailed past the season gate.
  assert.equal(releaseSeasonFromTitle('Show (Season 1)'), 1)
  assert.equal(releaseSeasonFromTitle('Show [Season 1]'), 1)
  assert.equal(releaseSeasonFromTitle('Show [Season 1 Part 2 + Specials]'), 1)
  assert.equal(releaseSeasonFromTitle('Show (Season 2 | Part 2)'), 2)
})
ok('the bracket strip still protects one-letter titles', () => {
  // Why the strip exists: "[Group] X - 01" read X as Roman numeral 10, so the show X never
  // matched its own releases. The new rule needs the word "Season", so it cannot reach these.
  assert.equal(releaseSeasonFromTitle('[Group] X - 01'), null)
  assert.equal(releaseSeasonFromTitle('[C] Show - 01'), null)
  assert.equal(releaseSeasonFromTitle('Show (2024) - 04'), null)
})
ok('a multi-season pack is left to the span check', () => {
  // Picking one season out of a pack would reject a release that contains the wanted one.
  assert.equal(releaseSeasonFromTitle('Show (Seasons 1-3 + Specials)'), null)
  assert.equal(explicitSeasonFromTitle('Show (Seasons 1-3 + Specials)'), null)
  assert.deepEqual(releaseSeasonSpan('Show (Seasons 1-3 + Specials)'), { lo: 1, hi: 3 })
})
ok('a season pack written S01-S04 is a span, not season 1', () => {
  assert.deepEqual(releaseSeasonSpan('Zhen Wu Dianfeng (The Peak of True Martial Arts) S01-S04'), { lo: 1, hi: 4 })
  // A single season is not a span — it must keep going through the ordinary gate.
  assert.equal(releaseSeasonSpan('[G] Show S02 [1080p]'), null)
})
ok('an elided title rebuilds the spelling a release actually uses', () => {
  // AniList walks the whole franchise chain; the scene names only its ends.
  assert.deepEqual(
    elidedSegmentTitles('Soukyuu no Fafner: Dead Aggressor - THE BEYOND Part 4'),
    ['Soukyuu no Fafner THE BEYOND Part 4']
  )
  // Two segments are an ordinary "Show: Subtitle" — nothing interior to drop.
  assert.deepEqual(elidedSegmentTitles('Sousou no Frieren: Beyond Journey’s End'), [])
  // A positional tail orders a work instead of naming one. Without this guard both
  // Sailor Moon films collapse onto "Bishoujo Senshi Sailor Moon Kouhen".
  assert.deepEqual(elidedSegmentTitles('Bishoujo Senshi Sailor Moon: Eternal - Kouhen'), [])
  assert.deepEqual(elidedSegmentTitles('Bishoujo Senshi Sailor Moon: Cosmos - Kouhen'), [])
  // A one-word head split off a comma is a crumb: "Kanojo, Okarishimasu" is one name,
  // and a bare "Kanojo" head merges the 2nd-Season and base Date Movie entries.
  assert.deepEqual(elidedSegmentTitles('Kanojo, Okarishimasu 2nd Season: Date Movie'), [])
  assert.deepEqual(elidedSegmentTitles('Kanojo, Okarishimasu: Date Movie'), [])
  // A tail that restates the head adds nothing.
  assert.deepEqual(elidedSegmentTitles('Etotama: Nyankyaku Banrai - Etotama Pretty Gekijou'), [])
})
ok('the elided title is narrower than the canonical it derives from', () => {
  const elided = elidedSegmentTitles('Soukyuu no Fafner: Dead Aggressor - THE BEYOND Part 4')[0]
  // It reaches the release the full title cannot…
  assert.equal(releaseMatchesTargetTitles('Soukyuu no Fafner: The Beyond', [elided], {}), true)
  // …while refusing a different work in the same franchise that the full canonical
  // title *does* accept through the shared-prefix rule.
  assert.equal(releaseMatchesTargetTitles('Soukyuu no Fafner Dead Aggressor Exodus', [elided], {}), false)
  assert.equal(releaseMatchesTargetTitles('Soukyuu no Fafner Behind The Line', [elided], {}), false)
  assert.equal(releaseMatchesTargetTitles('Soukyuu no Fafner Right of Left', [elided], {}), false)
})
await okAsync('the complete run of a film-part series resolves for the part that needs it', async () => {
  // Measured live: Fafner THE BEYOND Part 3 and Part 4 both missed while Erai's complete
  // run of the very episodes they are made of sat in the results. Anitomy reads `01 ~ 12`
  // as the single episode 01, so the prior-cour gate saw a bare arc restarting at 1 and
  // threw the only usable release away.
  const target = (part, abs) => ({
    anilistId: 130033,
    titles: [
      `Soukyuu no Fafner: Dead Aggressor - THE BEYOND Part ${part}`,
      `Fafner THE BEYOND Part ${part}`,
      `Soukyuu no Fafner THE BEYOND Part ${part}`
    ],
    nativeTitles: [],
    searchQueries: [],
    progress: 0,
    nextEpisode: 1,
    absoluteEpisode: abs,
    latestAired: 3,
    episodes: 3,
    behind: 3,
    format: 'MOVIE',
    enabled: true
  })
  const check = async (title, t) => resolveReleaseToTarget(await parseReleaseTitle(title), t, { releaseTitle: title })
  const run = '[Erai-raws] Soukyuu no Fafner: The Beyond - 01 ~ 12 [1080p CR WEB-DL AVC EAC3][MultiSub]'
  assert.equal((await check(run, target(3, 3))).ok, true)
  assert.equal((await check(run, target(4, 4))).ok, true)
  // Exodus is a different 26-episode series under the same franchise head. It must stay
  // out however the part is numbered — this is the false positive the span waiver opened.
  const exodus = '[Zurako] Soukyuu no Fafner - Dead Aggressor - Exodus - 01 (BD 1080p)'
  assert.equal((await check(exodus, target(4, 4))).ok, false)
})
ok('a multi-episode film part is placed inside the complete run', () => {
  // THE BEYOND is four 3-episode parts. Each is its own AniList entry restarting at 1,
  // while Erai's `01 ~ 12` numbers the same files 1..12, so Part 4 episode 1 is file 10.
  const beyond = { episodesPerInstallment: 3, span: { lo: 1, hi: 12 }, format: 'MOVIE' }
  assert.deepEqual(installmentAbsoluteRange({ ...beyond, installment: 4 }), { lo: 10, hi: 12 })
  assert.deepEqual(installmentAbsoluteRange({ ...beyond, installment: 3 }), { lo: 7, hi: 9 })
  // Only MOVIE entries carry an installment index in `absoluteEpisode`. Everywhere else
  // it is a real episode number, and a long enough pack would divide evenly by accident:
  // a TV Part 2 at absolute 13 against `01 ~ 156` would be read as installment 13 and
  // sent to episodes 145-156.
  assert.equal(installmentAbsoluteRange({ installment: 4, episodesPerInstallment: 3, span: { lo: 1, hi: 12 }, format: 'TV' }), null)
  assert.equal(installmentAbsoluteRange({ installment: 13, episodesPerInstallment: 12, span: { lo: 1, hi: 156 }, format: 'TV' }), null)
  assert.equal(installmentAbsoluteRange({ installment: 4, episodesPerInstallment: 3, span: { lo: 1, hi: 12 } }), null)
  // The pack has to corroborate the partition. A run that does not divide evenly into
  // parts of this size is not an equal partition of this work…
  assert.equal(installmentAbsoluteRange({ ...beyond, span: { lo: 1, hi: 13 }, installment: 4 }), null)
  // …and one that stops short never reaches this installment.
  assert.equal(installmentAbsoluteRange({ ...beyond, span: { lo: 1, hi: 6 }, installment: 4 }), null)
  // A partial range is not a complete run, so nothing can be counted off from its start.
  assert.equal(installmentAbsoluteRange({ ...beyond, span: { lo: 4, hi: 15 }, installment: 4 }), null)
  // Single-episode films keep the ordinary Movie-N path: the installment index already
  // addresses them, and `Movie 1-6` must not be re-read as an episode partition.
  assert.equal(installmentAbsoluteRange({ ...beyond, episodesPerInstallment: 1, span: { lo: 1, hi: 6 }, installment: 3 }), null)
  // Part 1 starts at 1, which is what `nextEpisode` already says.
  assert.equal(installmentAbsoluteRange({ ...beyond, installment: 1 }), null)
})
ok('a complete-run batch is not a prior cour', () => {
  assert.deepEqual(releaseEpisodeSpan('[Erai-raws] Soukyuu no Fafner: The Beyond - 01 ~ 12 [1080p]'), { lo: 1, hi: 12 })
  assert.deepEqual(releaseEpisodeSpan('[G][Show][EP1-72][Hardsub]'), { lo: 1, hi: 72 })
  // A re-cut endpoint still bounds a range. `[JR-F]Dragonaut ~The Resonance~ 01v2 - 02` is a
  // 347 MiB two-episode batch — twice the same group's standalone `- 01` — and reading past
  // the `v2` left the trailing `- 02` as the only episode stated, so the batch scored as a
  // single file of the wrong episode against an episode-1 target.
  assert.deepEqual(releaseEpisodeSpan('[JR-F]Dragonaut ~The Resonance~ 01v2 - 02'), { lo: 1, hi: 2 })
  assert.deepEqual(releaseEpisodeSpan('[Group] Show 01v2 - 12v3 [1080p]'), { lo: 1, hi: 12 })
  // Resolutions, years and single episodes are not ranges — version tag or not. `01v2 - 720p`
  // is the trap the version tolerance opens: a lone re-cut episode beside its resolution.
  assert.equal(releaseEpisodeSpan('[G] Show - 04 (1920x1080)'), null)
  assert.equal(releaseEpisodeSpan('[G] Show - 04v2 (1920x1080)'), null)
  assert.equal(releaseEpisodeSpan('[G] Show 01v2 - 720p'), null)
  assert.equal(releaseEpisodeSpan('[G] Show - 01v2 [1080p]'), null)
  assert.equal(releaseEpisodeSpan('Show Complete 2020-2026'), null)
  // A sequel whose own name ends in a number meets the range's first endpoint as a *descending*
  // pair — `Season 3 - 01` reads 3→1, `2020 - 01` reads 2020→1. Discarding that match also
  // consumed the `01` the real range starts at, leaving the trailing `- 07` as the only episode
  // stated, so a seven-episode batch scored as a single file of episode 7 against an episode-1
  // target. 270 titles across the recorded corpora gain a span from resuming one character in;
  // none change and none lose one.
  assert.deepEqual(releaseEpisodeSpan('[FFA] Kiratto Pri☆chan Season 3 - 01 - 07 [1080p][HEVC][AAC]'), { lo: 1, hi: 7 })
  assert.deepEqual(releaseEpisodeSpan('[FFA] Hakushon Daimaou 2020 - 01 - 20 [1080p][HEVC]'), { lo: 1, hi: 20 })
  assert.deepEqual(releaseEpisodeSpan('[Erai-raws] Nomad - Megalo Box 2 - 01 ~ 13 [1080p]'), { lo: 1, hi: 13 })
  assert.deepEqual(releaseEpisodeSpan('[Underwater] Strike Witches 2 - 01-12 [TV-720p]'), { lo: 1, hi: 12 })
  // …and a numbered name beside a single episode is still not a range.
  assert.equal(releaseEpisodeSpan('[Erai-raws] Macross 7 - 01 [1080p]'), null)
  // A dotted `Ep.` marker bounds a range too. Spacing alone decided this: `Ep.01-02` glued
  // reaches the pack path because anitomy names no episode for it, while the spaced twin
  // `Haha Sange Ep.01 - 02` — a two-episode OVA with four sibling rows spelling the same
  // batch glued — parsed as episode 2 and scored as a wrong-episode accept.
  assert.deepEqual(releaseEpisodeSpan('(18禁アニメ) 義母散華 - Haha Sange Ep.01 - 02 [EngSubs]'), { lo: 1, hi: 2 })
  assert.deepEqual(releaseEpisodeSpan('[Jan55] Haha Sange Ep.01-02 [Uncensor]'), { lo: 1, hi: 2 })
  assert.deepEqual(releaseEpisodeSpan('[G] Show (ep.1-4of4) [DVDRip]'), { lo: 1, hi: 4 })
  // A number with letters glued on is a subtitle's word, not a range end: episode 6 titled
  // `20min Walk From ...` is no 6-20 pack.
  assert.equal(releaseEpisodeSpan('[G] Show 06 - 20min Walk From the Station, 2 Bedrooms (BD 720p)'), null)
  assert.deepEqual(releaseEpisodeSpan('[G] Show 01-12話 [1080p]'), { lo: 1, hi: 12 })
  // The dot binds to the marker: a bare one before a digit is not a range start, or a
  // version stamp and a channel layout would start reading as episode ranges.
  assert.equal(releaseEpisodeSpan('[G] Show - 04 [DTS 5.1-2.0]'), null)
  assert.equal(releaseEpisodeSpan('[G] Show Ep.01 - 720p'), null)
  const elided = elidedSegmentTitles('Soukyuu no Fafner: Dead Aggressor - THE BEYOND Part 4')[0]
  const span = releaseEpisodeSpan('[Erai-raws] Soukyuu no Fafner: The Beyond - 01 ~ 12 [1080p]')
  // The batch names no part, but it plainly holds the wanted episodes.
  assert.equal(
    releaseMatchesTargetTitles('Soukyuu no Fafner: The Beyond', [elided], { partHint: 4, wantedEpisodes: [10, 11, 12], episodeSpan: span }),
    true
  )
  // A range that stops short of the wanted episodes stays a prior cour.
  assert.equal(
    releaseMatchesTargetTitles('Soukyuu no Fafner: The Beyond', [elided], { partHint: 4, wantedEpisodes: [10, 11, 12], episodeSpan: { lo: 1, hi: 6 } }),
    false
  )
  // No span at all keeps the original bare-arc rejection.
  assert.equal(
    releaseMatchesTargetTitles('Soukyuu no Fafner: The Beyond', [elided], { partHint: 4, wantedEpisodes: [10, 11, 12], episodeSpan: null }),
    false
  )
})
ok('a covering range does not let a different work in the same franchise through', () => {
  // Exodus is its own 26-episode series. It shares the entire "Dead Aggressor" head with
  // the THE BEYOND target, so the loose title rule accepts it on prefix alone, and its
  // "(01-26)" range covers every wanted episode. The part gate was the only thing
  // refusing it — waiving that on span alone handed a whole different series to the
  // target, which is exactly what the live probe did before this guard.
  const canonical = 'Soukyuu no Fafner: Dead Aggressor - THE BEYOND Part 4'
  const exodus = 'Soukyuu no Fafner Dead Aggressor - Exodus'
  assert.equal(
    releaseMatchesTargetTitles(exodus, [canonical], {
      partHint: 4,
      wantedEpisodes: [1, 4, 10],
      episodeSpan: { lo: 1, hi: 26 }
    }),
    false
  )
  // The genuine complete run of the target itself still passes.
  const elided = elidedSegmentTitles(canonical)[0]
  assert.equal(
    releaseMatchesTargetTitles('Soukyuu no Fafner: The Beyond', [elided], {
      partHint: 4,
      wantedEpisodes: [10, 11, 12],
      episodeSpan: { lo: 1, hi: 12 }
    }),
    true
  )
})
ok('explicit season reads only declarations, never guesses', () => {
  assert.equal(explicitSeasonFromTitle('Show (Season 2 | Part 2)'), 2)
  assert.equal(explicitSeasonFromTitle('Show - S02E04'), 2)
  // A bare trailing digit is a guess — releaseSeasonFromTitle may use it, this must not.
  assert.equal(explicitSeasonFromTitle('KonoSuba 3 - 01'), null)
  assert.equal(explicitSeasonFromTitle('Show 2nd Season'), null)
})
await okAsync('matching part numbers do not waive a declared season mismatch', async () => {
  // "Part N" alignment exists because some groups label an AniList season as a part. But
  // when the release says its season out loud they are separate facts: Season 1 Part 2 is
  // not Season 2 Part 2, and letting the part match waive it accepted a season 1 pack for
  // the Mushoku Tensei S2 Part 2 target.
  const target = tgt({
    nextEpisode: 4,
    seasonHint: 2,
    latestAired: 12,
    titles: ['Mushoku Tensei: Jobless Reincarnation Season 2 Part 2', 'Mushoku Tensei']
  })
  const bad = '[neoHEVC] Mushoku Tensei: Jobless Reincarnation [Season 1 Part 2 + Specials] [BD 1080p x265]'
  const good = '[EMBER] Mushoku Tensei: Jobless Reincarnation (2024) (Season 2 | Part 2) [BDRip] [1080p]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(bad), target, { host: 'nyaa', releaseTitle: bad })).ok, false)
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(good), target, { host: 'nyaa', releaseTitle: good })).ok, true)
})

console.log('repeated punctuation as a season signal')
ok('a season-1 spelling is rejected for a season-2 target', () => {
  // "Hataraku Maou-sama!" and "!!" are seasons 1 and 2 and nothing else distinguishes
  // them — no S2 tag, no year, no ordinal. Punctuation is folded away before matching, so
  // AutoGrab picked Chihiro's 2013 season 1 Blu-ray for the 2022 season 2 target.
  const s2 = ['Hataraku Maou-sama!!', 'hataraku maou sama', 'Hataraku Maou-sama']
  assert.equal(punctuationSeasonMismatch('Hataraku Maou-sama!', s2), true)
  assert.equal(punctuationSeasonMismatch('Hataraku Maou-sama!!', s2), false)
})
ok('it works in the other direction too', () => {
  const s1 = ['Hataraku Maou-sama!', 'hataraku maou sama']
  assert.equal(punctuationSeasonMismatch('Hataraku Maou-sama!!', s1), true)
  assert.equal(punctuationSeasonMismatch('Hataraku Maou-sama!', s1), false)
})
ok('a release that drops the punctuation is never rejected', () => {
  // The common case by far. Treating "absent" as "different" would throw away the correct
  // release far more often than the wrong one — the whole reason punctuation is folded.
  const s2 = ['Hataraku Maou-sama!!', 'hataraku maou sama']
  assert.equal(punctuationSeasonMismatch('Hataraku Maou-sama', s2), false)
  assert.equal(punctuationSeasonMismatch('HATARAKU MAOU SAMA', s2), false)
})
ok('franchises that do not use the convention are untouched', () => {
  // No same-stem target title carries marks, so a marked release proves nothing.
  assert.equal(punctuationSeasonMismatch('Yowamushi Pedal!', ['Yowamushi Pedal']), false)
  // A different stem in the same title list must not be compared against.
  assert.equal(punctuationSeasonMismatch('The Devil Is a Part-Timer!', ['Hataraku Maou-sama!!']), false)
})
ok('only ! and ? count as ordinal marks', () => {
  // Dots, tildes and dashes are ordinary release-name punctuation; counting them would
  // fire on nearly every title.
  assert.equal(trailingMarkRun('Show!!'), 2)
  assert.equal(trailingMarkRun('Show?!'), 2)
  assert.equal(trailingMarkRun('Show...'), 0)
  assert.equal(trailingMarkRun('Show~'), 0)
  assert.equal(trailingMarkRun('Show - '), 0)
})
await okAsync('a spanning pack keeps the earlier spelling and is still accepted', async () => {
  // "S1+S2" packs legitimately carry the season 1 title while containing season 2.
  const target = tgt({ nextEpisode: 1, seasonHint: 2, latestAired: 12, titles: ['Hataraku Maou-sama!!', 'Hataraku Maou-sama'] })
  const title = '[Group] Hataraku Maou-sama! S1+S2 (BD 1080p) [Dual Audio]'
  const parsed = await parseReleaseTitle(title)
  const r = await resolveReleaseToTarget(parsed, target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, true)
})

await okAsync('a literal related movie pack cannot win a TV episode; a mixed pack resolves and is held on its listing contradiction', async () => {
  // The production picker used the broad franchise head `One Piece` to treat Judas's six
  // films as TV episode 1. The relation title is positive evidence that this is a sibling,
  // not a fuzzy-name guess. Conversely, a pack that explicitly covers S01-S20 as well as
  // the films still contains the requested TV episode and must remain in the candidate pool.
  const target = tgt({
    nextEpisode: 1,
    latestAired: 12,
    episodes: 12,
    format: 'TV',
    seasonHint: 1,
    titles: ['One Piece'],
    rawSearchTitles: ['One Piece'],
    relatedTitles: [{
      id: 459,
      relationType: 'SIDE_STORY',
      format: 'MOVIE',
      titles: ['ONE PIECE (Movie)', 'One Piece: The Movie']
    }]
  })
  const siblingOnly = '[Judas] One Piece - Movies 01-06 [BD 1080p][HEVC][x265][10bit][Eng-Subs]'
  const numberedSibling = '[Group] One Piece: The Movie - 01 [1080p]'
  const mixed = '[Group] One Piece Movies 01-06 + S01-S20 [1080p][Batch]'

  // Refused before ranking: the resolver's qualifier, or the listing verifier's naming of the film (its contradiction the picker consults).
  assert.ok(await pickRefusal(siblingOnly, target))
  assert.ok(await pickRefusal(numberedSibling, target))
  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(mixed), target, { host: 'nyaa', releaseTitle: mixed }),
    { ok: true, episode: 1 }
  )

  // The listing verifier reads the film word heading the mixed pack's line as naming the films (`work_kind_for_series`), a
  // contradiction its delivery check carries too: the picker consults it (`listingContradiction`) and holds neither row.
  const picked = await pickAcceptableRelease([
    nyaa({ title: siblingOnly, seeders: 50, infoHash: 'a'.repeat(40), host: 'nyaa' }),
    nyaa({ title: mixed, seeders: 1, infoHash: 'b'.repeat(40), host: 'nyaa', isBatch: true })
  ], target, settings({ allowUntrustedDownloads: true }), {})
  assert.equal(picked.ok, false)
  assert.ok(picked.skips.some((row) => row.title === siblingOnly && row.reason))
  assert.ok(picked.skips.some((row) => row.title === mixed && row.reason === 'work_kind_for_series'))
})

console.log('seadex outranks the score but not the user')
ok('a SeaDex pick beats a higher-scoring release', () => {
  // SeaDex is people comparing releases directly. As a score term a big enough stack of
  // disc/codec points could outvote it — which is the judgement it already made better.
  const curated = toRankCandidate({ title: '[Kaya] Show - 01 [1080p][AVC][AAC]', seeders: 4, seadex: true, seadexBest: true }, { releaseGroup: 'Kaya' }, { preferenceRank: 0 })
  const flashier = toRankCandidate({ title: '[Other] Show - 01 [1080p][AV1][BD][FLAC][10-bit]', seeders: 900 }, { releaseGroup: 'Other' }, { preferenceRank: 0 })
  const order = [flashier, curated].sort((a, b) => compareReleaseCandidates(a, b, { sortEngine: defaultSortEngine() }))
  assert.equal(order[0].parsed.releaseGroup, 'Kaya')
})
ok('an explicitly chosen resolution still beats SeaDex', () => {
  // A curated 1080p pick is useless on a display that cannot show it. What the user chose
  // outranks what anyone recommends.
  const curated = toRankCandidate({ title: '[Kaya] Show - 01 [1080p][HEVC]', seeders: 4, seadex: true, seadexBest: true }, { releaseGroup: 'Kaya', videoResolution: '1080' }, { preferenceRank: 0, preferredResolution: '720' })
  const rightRes = toRankCandidate({ title: '[Other] Show - 01 [720p][AVC]', seeders: 20 }, { releaseGroup: 'Other', videoResolution: '720' }, { preferenceRank: 0, preferredResolution: '720' })
  const opts = { sortEngine: defaultSortEngine(), settings: { resolution: '720' }, target: { resolution: '720' } }
  const order = [curated, rightRes].sort((a, b) => compareReleaseCandidates(a, b, opts))
  assert.equal(order[0].parsed.releaseGroup, 'Other')
})
ok('the group the user keeps taking still beats SeaDex', () => {
  const curated = toRankCandidate({ title: '[Kaya] Show - 01 [1080p][HEVC]', seeders: 400, seadex: true, seadexBest: true }, { releaseGroup: 'Kaya' }, { preferenceRank: 0 })
  const theirs = toRankCandidate({ title: '[Erai-raws] Show - 01 [1080p][AVC]', seeders: 40 }, { releaseGroup: 'Erai-raws' }, { preferenceRank: 0 })
  const order = [curated, theirs].sort((a, b) => compareReleaseCandidates(a, b, { sortEngine: defaultSortEngine(), lastPlayedGroup: 'Erai-raws' }))
  assert.equal(order[0].parsed.releaseGroup, 'Erai-raws')
})
ok('preferred download size beats SeaDex huge on unattended paths', () => {
  // Modal leaves preferredSizeBand unset → SeaDex huge still leads.
  // AutoGrab / context-menu pass autoGrabSize=standard → do not take a remux just because
  // it is curated.
  const GiB = 1024 ** 3
  const hugeCurated = toRankCandidate(
    { title: '[Kaya] Show - 01 [BD Remux 1080p FLAC]', seeders: 400, seadex: true, seadexBest: true, size: 8 * GiB },
    { releaseGroup: 'Kaya' },
    { preferenceRank: 0 }
  )
  const standard = toRankCandidate(
    { title: '[Other] Show - 01 [1080p][HEVC]', seeders: 80, size: 1.2 * GiB },
    { releaseGroup: 'Other' },
    { preferenceRank: 0 }
  )
  const modal = [hugeCurated, standard].sort((a, b) =>
    compareReleaseCandidates(a, b, { sortEngine: defaultSortEngine() })
  )
  assert.equal(modal[0].parsed.releaseGroup, 'Kaya', 'modal: SeaDex still first')
  const grab = [hugeCurated, standard].sort((a, b) =>
    compareReleaseCandidates(a, b, { sortEngine: defaultSortEngine(), preferredSizeBand: 'standard' })
  )
  assert.equal(grab[0].parsed.releaseGroup, 'Other', 'unattended: standard band beats SeaDex huge')
})

console.log('usenet ranks beside torrents, not below them')
ok('a healthy torrent still beats an equal Usenet row', () => {
  // Usenet needs a provider account and cannot stream while downloading, so it is the
  // fallback, not the default. Only a weak swarm should change that.
  const nzb = toRankCandidate({ title: 'Show - 01 [1080p][HEVC]', kind: 'nzb' }, { releaseGroup: 'G' }, { preferenceRank: 0 })
  const healthy = toRankCandidate({ title: 'Show - 01 [1080p][HEVC]', seeders: 400 }, { releaseGroup: 'G' }, { preferenceRank: 0 })
  const order = [nzb, healthy].sort((a, b) => compareReleaseCandidates(a, b, { sortEngine: defaultSortEngine() }))
  assert.equal(order[0].kind, 'torrent')
})
ok('a Usenet row beats a barely-seeded torrent', () => {
  // The case Usenet exists for: nothing is seeding, so a direct download is the only one
  // that will actually finish.
  const nzb = toRankCandidate({ title: 'Show - 01 [1080p][HEVC]', kind: 'nzb' }, { releaseGroup: 'G' }, { preferenceRank: 0 })
  const dying = toRankCandidate({ title: 'Show - 01 [1080p][HEVC]', seeders: 1 }, { releaseGroup: 'G' }, { preferenceRank: 0 })
  const order = [dying, nzb].sort((a, b) => compareReleaseCandidates(a, b, { sortEngine: defaultSortEngine() }))
  assert.equal(order[0].kind, 'nzb')
})
ok('unmeasured seeders do not count as a weak swarm', () => {
  // SeaDex ships no seeder count; unknown must not be read as "nearly dead" and
  // hand the win to Usenet on every one of its rows.
  assert.equal(swarmIsWeak({ kind: 'torrent', seeders: null }), false)
  assert.equal(swarmIsWeak({ kind: 'torrent', seeders: 1 }), true)
  assert.equal(swarmIsWeak({ kind: 'torrent', seeders: 3 }), false)
  assert.equal(swarmIsWeak({ kind: 'nzb' }), false)
})
ok('a healthy torrent beats a better-tagged Usenet pack', () => {
  // The rule stated as "prefer torrents, use Usenet when torrents are weak" has to cut
  // both ways. One-directional it was only a thumb on the scale for Usenet: aniNZB season
  // packs outscored a 148-seeder torrent on encode tags alone and took the top five rows.
  const nzb = toRankCandidate({ title: '[G] Show S01 [BD 1080p x265 HEVC FLAC][Dual Audio]', kind: 'nzb' }, { releaseGroup: 'G' }, { preferenceRank: 0 })
  const healthy = toRankCandidate({ title: '[H] Show - 03 [1080p][HEVC]', seeders: 148 }, { releaseGroup: 'H' }, { preferenceRank: 0 })
  const order = [nzb, healthy].sort((a, b) => compareReleaseCandidates(a, b, { sortEngine: defaultSortEngine() }))
  assert.equal(order[0].kind, 'torrent')
})
ok('an explicit delivery preference overrides the swarm heuristic', () => {
  // Same principle as a chosen resolution beating SeaDex: what the user set wins.
  const nzb = toRankCandidate({ title: '[G] Show S01 [BD 1080p x265]', kind: 'nzb' }, { releaseGroup: 'G' }, { preferenceRank: 0 })
  const healthy = toRankCandidate({ title: '[H] Show - 03 [1080p][HEVC]', seeders: 900 }, { releaseGroup: 'H' }, { preferenceRank: 0 })
  const order = [healthy, nzb].sort((a, b) => compareReleaseCandidates(a, b, {
    sortEngine: defaultSortEngine(), settings: { usenet: { preferDelivery: 'usenet' } }
  }))
  assert.equal(order[0].kind, 'nzb')
})
ok('a much better torrent still wins even with a weak swarm', () => {
  // The nudge is bounded on purpose — it must not turn every 2-seeder show into a Usenet
  // download regardless of what the torrent actually is.
  const nzb = toRankCandidate({ title: 'Show - 01 [480p][AVC]', kind: 'nzb' }, { releaseGroup: 'G' }, { preferenceRank: 0 })
  const better = toRankCandidate({ title: 'Show - 01 [1080p][AV1][BD][FLAC]', seeders: 2 }, { releaseGroup: 'G' }, { preferenceRank: 0 })
  const order = [nzb, better].sort((a, b) => compareReleaseCandidates(a, b, { sortEngine: defaultSortEngine() }))
  assert.equal(order[0].kind, 'torrent')
})

console.log('dead torrents are never picked')
await okAsync('a zero-seeder release is refused with a reason of its own', async () => {
  // It would sit at 0% forever and, worse, mark the episode handled while nothing happened.
  const target = tgt({ nextEpisode: 1, latestAired: 1, titles: ['Some Movie'] })
  const items = [{ title: '[G] Some Movie (BD 1080p)', seeders: 0, infoHash: 'a'.repeat(40), link: 'magnet:?xt=urn:btih:' + 'a'.repeat(40), host: 'nyaa' }]
  const r = await pickAcceptableRelease(items, target, settings({ allowUntrustedDownloads: true }), {})
  assert.equal(r.ok, false)
  assert.equal(r.reason, 'no_seeders')
  assert.equal(r.pick.deadOnly, 1)
  assert.ok(r.skips.some((s) => s.reason === 'no_seeders'), 'the dead row must be reported as a skip')
})
await okAsync('an unknown seeder count yields to a healthy counted swarm', async () => {
  /**
   * AnimeTosho and SeaDex ship no swarm data at all. Treating `null` as
   * a strong swarm let AutoGrab take a likely-dead AT fansub over a 200-seed Nyaa row
   * (Death Note: KamiFS `null` vs a BDRip with 202). Unmeasured stays eligible when it is
   * the only option — refusing null would still drop every AT-only show.
   */
  const target = tgt({ nextEpisode: 1, latestAired: 1, titles: ['Some Movie'] })
  const mag = (c) => 'magnet:?xt=urn:btih:' + c.repeat(40)
  const items = [
    { title: '[Good] Some Movie (BD 1080p FLAC)', seeders: null, infoHash: 'a'.repeat(40), link: mag('a'), host: 'animetosho' },
    { title: '[Meh] Some Movie (WEB 1080p AAC)', seeders: 40, infoHash: 'b'.repeat(40), link: mag('b'), host: 'nyaa' }
  ]
  const r = await pickAcceptableRelease(items, target, settings({ allowUntrustedDownloads: true }), {})
  assert.equal(r.ok, true)
  assert.equal(r.pick.winner.releaseGroup, 'Meh', 'a counted swarm beats an unmeasured peer')

  const onlyUnknown = await pickAcceptableRelease(
    [items[0]], target, settings({ allowUntrustedDownloads: true }), {}
  )
  assert.equal(onlyUnknown.ok, true)
  assert.equal(onlyUnknown.pick.winner.releaseGroup, 'Good', 'unmeasured stays eligible when nothing counted exists')

  const zeroed = await pickAcceptableRelease(
    [{ ...items[0], seeders: 0 }, items[1]], target, settings({ allowUntrustedDownloads: true }), {}
  )
  assert.equal(zeroed.pick.winner.releaseGroup, 'Meh', 'a known-zero swarm is still refused')

  const thin = await pickAcceptableRelease(
    [{ ...items[0], seeders: 1 }, items[1]], target, settings({ allowUntrustedDownloads: true }), {}
  )
  assert.equal(thin.pick.winner.releaseGroup, 'Meh', 'the thin-swarm floor still applies to measured rows')
})
await okAsync('an unmeasured fansub does not beat a seeded ripper', async () => {
  // Same shape as Death Note: KamiFS from AnimeTosho (`seeders: null`) claimed the
  // fansub ladder slot while Erai-raws had 319 seeders.
  const target = tgt({ nextEpisode: 1, latestAired: 37, titles: ['Death Note'] })
  const mag = (c) => 'magnet:?xt=urn:btih:' + c.repeat(40)
  const r = await pickAcceptableRelease([
    {
      title: '[KamiFS]_Death_Note_-_Complete_[MP4][1080P][H.264]',
      seeders: null,
      infoHash: 'a'.repeat(40),
      link: mag('a'),
      host: 'animetosho',
      isBatch: true,
      size: 40 * 1024 ** 3
    },
    {
      title: '[Erai-raws] Death Note - 01 ~ 37 [1080p][BATCH]',
      seeders: 319,
      infoHash: 'b'.repeat(40),
      link: mag('b'),
      host: 'nyaa',
      isBatch: true,
      size: 12 * 1024 ** 3
    }
  ], target, settings({ allowUntrustedDownloads: true }), {})
  assert.equal(r.ok, true)
  assert.equal(r.pick.winner.releaseGroup, 'Erai-raws')
})
ok('AutoGrab scrapes blank seeders only when nothing counted remains', () => {
  // A Nyaa row with a live swarm does not justify scraping every AnimeTosho null beside it.
  assert.equal(poolNeedsSeederScrape([
    { kind: 'torrent', seeders: 202 },
    { kind: 'torrent', seeders: null }
  ]), false)
  assert.equal(poolNeedsSeederScrape([
    { kind: 'torrent', seeders: null },
    { kind: 'torrent', seeders: null }
  ]), true)
  // Counted rows that already failed (explicit 0 is dropped before this) leave only blanks.
  assert.equal(poolNeedsSeederScrape([{ kind: 'torrent', seeders: null }]), true)
  assert.equal(poolNeedsSeederScrape([{ kind: 'nzb', seeders: null }]), true)
  assert.equal(poolNeedsSeederScrape([]), true)
})
ok('a pack is banded per episode, a film by its whole file', () => {
  /**
   * `bytesPerEpisode` divides by `episodesCovered`, which nothing set on a rank candidate —
   * so every pack was banded by its *total* size and the download-size preference steered
   * away from exactly the batches it should have chosen. A ten-episode pack at 800 MB an
   * episode read as an 8 GB "huge" release.
   *
   * The correction cannot key on "no episode number": a film has none either, and dividing
   * a 5 GiB feature by a guessed cour length bands it as if it were 400 MB. The indexer's
   * batch flag is what separates the two.
   */
  const band = (item, parsed, target = { latestAired: 10 }) =>
    sizeBand(bytesPerEpisode(toRankCandidate(item, parsed, { target })))
  const GiB = 1024 ** 3
  const series = { latestAired: 10 }
  // A pack under a ten-episode target, whether the indexer flagged it or the title spans it.
  assert.equal(band({ title: '[G] Show [BD 1080p]', size: 8 * GiB, isBatch: true }, { releaseGroup: 'G' }, series), 'standard')
  assert.equal(band({ title: '[G] Show [BD 1080p]', size: 8 * GiB }, { releaseGroup: 'G' }, series), 'standard')
  assert.equal(band({ title: '[G] Show 01-10 [BD]', size: 8 * GiB }, { episodeNumber: ['01', '10'], releaseGroup: 'G' }, series), 'standard')
  /**
   * Non-vacuous, and the case that constrains the rule: identical bytes and an equally
   * absent episode number, but the target is a film — so there is nothing to divide by and
   * it must stay huge. Guessing a cour length here banded a 5 GiB feature as if it were
   * 400 MB.
   */
  assert.equal(band({ title: '[G] Film [BD Remux]', size: 8 * GiB }, { releaseGroup: 'G' }, { latestAired: 1 }), 'huge')
  assert.equal(band({ title: '[G] Film [BD Remux]', size: 8 * GiB }, { releaseGroup: 'G' }, { duration: 110 }), 'huge')
  assert.equal(band({ title: '[G] Show - 04 [1080p]', size: 900 * 1024 * 1024 }, { episodeNumber: '04', releaseGroup: 'G' }, series), 'standard')
})
ok('known season packs survive Anitomy mistaking series and season ordinals for episodes', () => {
  const GiB = 1024 ** 3
  const samurai = toRankCandidate({
    title: '[Anime Time] Samurai 7 (Complete) [1080p] [Batch]',
    size: 17.3 * GiB, isBatch: true, host: 'nyaa'
  }, { animeTitle: 'Samurai', episodeNumber: '7' }, { target: { format: 'TV', episodes: 26 } })
  assert.equal(samurai.episodesCovered, 26)
  assert.equal(sizeBand(bytesPerEpisode(samurai), 24), 'standard')
  const seasonTwo = toRankCandidate({
    title: '[DB] Akagami no Shirayuki-hime 2nd Season [BD 1080p]',
    size: 2.9 * GiB, isBatch: true, host: 'nyaa'
  }, { animeTitle: 'Akagami no Shirayuki-hime', animeSeason: '2', episodeNumber: '2' },
  { target: { format: 'TV', episodes: 12 } })
  assert.equal(seasonTwo.episodesCovered, 12)
  assert.equal(sizeBand(bytesPerEpisode(seasonTwo), 24), 'tiny')
  // Explicit episode addresses remain one file even if an indexer mislabeled them as batches.
  const episode = toRankCandidate({
    title: '[Group] Samurai 7 - 07 [1080p] [Batch]', size: 1.8 * GiB,
    isBatch: true, host: 'nyaa'
  }, { episodeNumber: '07' }, { target: { format: 'TV', episodes: 26 } })
  assert.equal(episode.episodesCovered, 1)
  const file = toRankCandidate({
    title: '[Group] Samurai 7 [Batch]', size: 0.8 * GiB,
    isBatch: true, sizeIsPerFile: true, host: 'torrentio'
  }, { episodeNumber: '7' }, { target: { format: 'TV', episodes: 26 } })
  assert.equal(bytesPerEpisode(file), file.size, 'per-file sizes are never divided')
  const film = toRankCandidate({
    title: '[Group] Film [BD Remux]', size: 8 * GiB, isBatch: true, host: 'nyaa'
  }, { episodeNumber: '7' }, { target: { format: 'MOVIE', episodes: 1, duration: 110 } })
  assert.equal(film.episodesCovered, 1)
  assert.equal(sizeBand(bytesPerEpisode(film), 110), 'huge')
})
ok('the size band is a ceiling, and the closest one under it wins', () => {
  /**
   * The band names a limit, not an exact match. Hellsing Ultimate had only a `huge` remux
   * (63 GB) and a `mini` encode (8.5 GB) — with exact matching neither was `standard`, the
   * gate tied them, and raw score handed over the 63 GB row.
   *
   * "Closest under" rather than merely "under": a flat at-or-below rule tied standard, mini
   * and tiny together and let score give a 250 MB rip to someone who asked for 2 GB.
   */
  const GiB = 1024 ** 3
  const row = (name, size) => toRankCandidate({ title: `[${name}] Show - 01 [1080p]`, seeders: 20, size }, { episodeNumber: '01', releaseGroup: name }, {})
  const tiny = row('T', 0.2 * GiB)
  const mini = row('M', 0.45 * GiB)
  const std = row('S', 1.2 * GiB)
  const huge = row('H', 9 * GiB)
  const o = (band) => ({ sortEngine: defaultSortEngine(), preferredSizeBand: band })
  const first = (rows, band) => [...rows].sort((a, b) => compareSortPrelude(a, b, o(band)))[0].parseObject.releaseGroup
  const all = [huge, std, mini, tiny]
  assert.equal(first(all, 'standard'), 'S', 'standard takes standard')
  assert.equal(first(all, 'mini'), 'M', 'mini takes mini')
  assert.equal(first(all, 'tiny'), 'T', 'tiny takes tiny')
  // A ceiling with nothing at it falls to the next size down, never up.
  assert.equal(first([huge, mini, tiny], 'standard'), 'M', 'no standard row → the largest under it')
  assert.equal(first([huge, tiny], 'standard'), 'T', 'still never the oversized row')
  // Non-vacuous: without the preference the biggest/best-scoring row leads.
  assert.equal([...all].sort((a, b) => compareSortPrelude(a, b, { sortEngine: defaultSortEngine() }))[0].parseObject.releaseGroup, 'H')
})
ok('an unmeasured size loses to a measured in-band row under the size preference', () => {
  // Measured on Frieren / Mushoku: SeaDex rows shipped size '', ranked as if they were
  // in-band, and curated UNKNOWN beat a measured STANDARD encode — AutoGrab took Thighs /
  // LostYears instead of the standard alternative. Unmeasured is behind in-band and ahead
  // of overflow; fill sizes upstream rather than pretending unknown equals standard.
  const sized = toRankCandidate(
    { title: '[A] Show - 01 [1080p]', seeders: 20, size: 1400 * 1000 * 1000 }, { releaseGroup: 'A' }, {}
  )
  const unsized = toRankCandidate(
    { title: '[B] Show - 01 [1080p]', seeders: 20, seadex: true }, { releaseGroup: 'B' }, {}
  )
  const opts = { sortEngine: defaultSortEngine(), preferredSizeBand: 'standard' }
  assert.ok(compareSortPrelude(unsized, sized, opts) > 0, 'unmeasured must lose to an in-band row')

  const huge = toRankCandidate(
    { title: '[C] Show - 01 [1080p]', seeders: 20, seadex: true, size: 9000 * 1000 * 1000 }, { releaseGroup: 'C' }, {}
  )
  assert.ok(compareSortPrelude(huge, sized, opts) > 0, 'a measured out-of-band row is still demoted')

  const sgn = (x, y) => Math.sign(compareSortPrelude(x, y, opts))
  // Known huge is worse than unknown: when we truly have no size, do not prefer a remux.
  assert.equal(sgn(huge, unsized), 1, 'out-of-band must lose to unmeasured')
  const plainUnsized = toRankCandidate({ title: '[D] Show - 01 [1080p]', seeders: 20 }, { releaseGroup: 'D' }, {})
  const plainSized = toRankCandidate({ title: '[E] Show - 01 [1080p]', seeders: 20, size: 1400 * 1000 * 1000 }, { releaseGroup: 'E' }, {})
  const plainHuge = toRankCandidate({ title: '[F] Show - 01 [1080p]', seeders: 20, size: 9000 * 1000 * 1000 }, { releaseGroup: 'F' }, {})
  assert.equal(sgn(plainUnsized, plainSized), 1, 'unmeasured ranks behind the wanted band')
  assert.equal(sgn(huge, sized), 1, 'out-of-band must lose to in-band')
  // Transitive: unknown vs huge and sized vs huge must not disagree about huge.
  assert.equal(sgn(plainHuge, plainUnsized), 1, 'huge loses to unknown')
  assert.equal(sgn(plainHuge, plainSized), 1, 'huge loses to standard')
})

ok('SeaDex file lengths sum to a torrent size', () => {
  assert.equal(torrentSizeFromSeadexFiles([
    { name: '01.mkv', length: 700 * 1000 * 1000 },
    { name: '02.mkv', length: 700 * 1000 * 1000 }
  ]), 1400 * 1000 * 1000)
  assert.equal(torrentSizeFromSeadexFiles([]), 0)
  assert.equal(torrentSizeFromSeadexFiles(null), 0)
  assert.equal(isCuratedUnknownSize({ seadex: true, size: '' }), true)
  assert.equal(isCuratedUnknownSize({ seadex: true, size: 1400 * 1000 * 1000 }), false)
  assert.equal(isCuratedUnknownSize({ host: 'nyaa', size: '' }), false)
})

ok('SeaDex response rows retain and validate the requested AniList identity', () => {
  const response = {
    items: [{
      alID: 42,
      expand: {
        trs: [{
          infoHash: 'A'.repeat(40),
          isBest: true,
          releaseGroup: 'Group',
          files: [{ name: 'Show S01E01.mkv', length: 700_000_000 }]
        }]
      }
    }]
  }
  const rows = seadexTorrentsFromResponse(response, 42)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].sourceAnilistId, 42)
  assert.equal(rows[0].infoHash, 'a'.repeat(40))
  assert.equal(seadexTorrentsFromResponse(response, 43), null)
  assert.equal(seadexTorrentsFromResponse({ items: [{ expand: { trs: [] } }] }, 42), null)
  assert.equal(seadexTorrentsFromResponse({}, 42), null)
})

ok('merging keeps a known size when the other side is empty', () => {
  // Cascade used to spread SeaDex `size: ''` over a Nyaa row and wipe the measurement.
  const nyaa = { infoHash: 'ee', kind: 'torrent', host: 'nyaa', size: '5.7 GiB', seeders: 10 }
  const seadex = { infoHash: 'ee', kind: 'torrent', host: 'seadex', size: '', seadex: true, seeders: null }
  for (const [a, b] of [[nyaa, seadex], [seadex, nyaa]]) {
    const [merged] = mergeByHash([a], [b])
    assert.equal(sizeToBytes(merged.size) > 0, true, 'known size survives either order')
    assert.equal(merged.seadex, true)
  }
  // When both are known the size belongs to whichever title survives — `{...prev, ...it}`,
  // so the second argument's. Taking the larger instead pinned a Nyaa pack's byte count
  // onto a SeaDex title naming one episode inside it.
  const packRow = { infoHash: 'ff', title: '[G] Show S01 (BD 1080p)', size: 92 * 1000 * 1000 * 1000 }
  const fileRow = { infoHash: 'ff', title: '[G] Show - 04 (BD 1080p).mkv', size: 1400 * 1000 * 1000, seadex: true }
  const [asFile] = mergeByHash([packRow], [fileRow])
  assert.equal(asFile.title, fileRow.title)
  assert.equal(sizeToBytes(asFile.size), 1400 * 1000 * 1000, 'a single-episode title keeps a single episode of bytes')
  const [asPack] = mergeByHash([fileRow], [packRow])
  assert.equal(asPack.title, packRow.title)
  assert.equal(sizeToBytes(asPack.size), 92 * 1000 * 1000 * 1000, 'a pack title keeps the pack total')
})

ok('a curated row is sized as the file it is named after, not the pack behind it', () => {
  // The probe caught eight of these: `[LostYears] Frieren - S01E04` reported at 86 GiB,
  // `[sam] Hunter x Hunter - NCED 01v2` at 68 GiB. SeaDex hands over every file in the
  // torrent while the row is titled after one of them, and the row then counts as a single
  // episode — so summing banded a 1.4 GB WEB episode as a remux and the gate refused it.
  const files = [
    { name: '[LostYears] Frieren - S01E03.mkv', length: 1400 * 1000 * 1000 },
    { name: '[LostYears] Frieren - S01E04.mkv', length: 1500 * 1000 * 1000 },
    { name: '[LostYears] Frieren - S01E05.mkv', length: 1300 * 1000 * 1000 }
  ]
  assert.equal(seadexRowSize(files, files[1]), 1500 * 1000 * 1000, 'the named episode, not the sum')
  // One file, or nothing picked: the title covers the torrent, so the sum is right.
  assert.equal(seadexRowSize([files[0]], files[0]), 1400 * 1000 * 1000)
  assert.equal(seadexRowSize(files, null), 4200 * 1000 * 1000)
  assert.equal(seadexRowSize([], null), 0)
  // Named a file with no published length — unknown beats inventing the pack's total.
  assert.equal(seadexRowSize(files, { name: 'x.mkv' }), 0)
})

ok('a film is one thing, however the indexer flagged it', () => {
  // A 13 GiB remux of a 106-minute feature divided by a guessed cour read as 1.1 GiB
  // "per episode" — inside the standard ceiling, so the size preference passed it.
  const film = { format: 'MOVIE', episodes: 1 }
  const remux = toRankCandidate(
    { title: 'Your Name. (2016) (BD 1080p)', size: 13 * 1024 ** 3, isBatch: true },
    { releaseGroup: 'G' },
    { target: film }
  )
  assert.equal(remux.episodesCovered, 1, 'a batch flag on a film does not make it a season')
  assert.equal(sizeBand(bytesPerEpisode(remux), episodeMinutesForSize(film)), 'huge')
  // A real untagged pack still gets the cour guess.
  const pack = toRankCandidate(
    { title: '[G] Show S01 (BD 1080p)', size: 13 * 1024 ** 3, isBatch: true },
    { releaseGroup: 'G' },
    { target: { format: 'TV', latestAired: 12 } }
  )
  assert.equal(pack.episodesCovered, 12)
})

ok('a film release is counted in films, read off its own title', () => {
  // One film, whatever else the name carries.
  assert.equal(filmsCoveredFromTitle('[BlackRose] Your Name. (2016) (BD 1080p HEVC 10-bit)'), 1)
  assert.equal(filmsCoveredFromTitle('[MTBB] Fate stay night Heaven\'s Feel - I. presage flower (BD 1080p)'), 1)
  assert.equal(filmsCoveredFromTitle(''), 1)

  // A stated count is taken at its word.
  assert.equal(filmsCoveredFromTitle('[Arukoru] Kara No Kyoukai Movies 1 - 8 & Remix [1080p x265]'), 8)
  assert.equal(filmsCoveredFromTitle('Broken Blade 6 Movies [BD 720p]'), 6)
  assert.equal(filmsCoveredFromTitle('Rebuild of Evangelion Trilogy [BD 1080p]'), 3)

  /**
   * The dangerous direction. A release name is mostly numbers, and an unfenced range read
   * `Movie 1 - 1080p` as ten films and `Movie 1 - 2010` as twenty — dividing a *single*
   * feature by twenty bands a 13 GiB remux `tiny` and promotes it to the top, which is the
   * failure the size gate exists to prevent, reached from the opposite side.
   */
  assert.equal(filmsCoveredFromTitle('[Judas] Kara no Kyoukai - Movie 1 - 1080p BD'), 1)
  assert.equal(filmsCoveredFromTitle('Kara no Kyoukai Movie 1 - 2010 [BD 1080p]'), 1)
  assert.equal(filmsCoveredFromTitle('[G] Kara no Kyoukai Movie 3 - 10bit BD'), 1)

  // "Several, and I will not say how many" — the floor a plural marker guarantees, not 1.
  for (const title of [
    '[Trix] Kara no Kyoukai (All Movies) [Eng subs] (BD 1080p AV1)',
    '[AnimeRG] Broken Blade (Break Blade) Complete Movie Series [1080p] [x265]',
    '[Yūrei] Kara no Kyoukai Complete (The Garden of Sinners) [BD 1080p x265]',
    '[Anime Time] Kara No Kyoukai - Full Series [BD][All Movie][1080p]',
    '[Lulu] Break Blade (Broken Blade) Movies [BD 1080p Hi10 FLAC]'
  ]) assert.equal(filmsCoveredFromTitle(title), 2, title)
})

ok('a film collection is divided by the films a plural marker guarantees', () => {
  const film = { format: 'MOVIE', episodes: 1, duration: 50 }
  const minutes = episodeMinutesForSize(film)

  /**
   * 4.9 GiB of *eight* films. Divided by one film's 50 minutes that is 105 MB/min and
   * bands `huge`, so the size preference demoted the one row that is every chapter at
   * once. Nothing in the title says eight, so two — the floor — is what it is judged
   * against, and that is already enough to clear it.
   */
  const collection = toRankCandidate(
    { title: '[Trix] Kara no Kyoukai (All Movies) (BD 1080p AV1)', size: 4.9 * 1024 ** 3, isBatch: true },
    { releaseGroup: 'Trix' },
    { target: film }
  )
  assert.equal(collection.episodesCovered, 2)
  assert.equal(sizeBand(bytesPerEpisode(collection), minutes), 'standard')

  /**
   * And the floor still bands the genuinely oversized ones `huge`, which reporting them
   * `unknown` would not have: `unknown` ranks at `SIZE_BAND_NAMES.length`, ahead of every
   * measured overflow row, so a 58 GiB collection would have overtaken a measured feature
   * by saying nothing about itself.
   */
  const oversized = toRankCandidate(
    { title: 'Kara no Kyoukai - The Garden of Sinners [1080p] [ALL MOVIES]', size: 58 * 1024 ** 3, isBatch: true },
    { releaseGroup: '' },
    { target: film }
  )
  assert.equal(sizeBand(bytesPerEpisode(oversized), minutes), 'huge')

  // A stated count is measured normally: 17 GiB over eight 50-minute films is 45 MB/min.
  const counted = toRankCandidate(
    { title: '[Arukoru] Kara No Kyoukai Movies 1 - 8 [1080p x265]', size: 17 * 1024 ** 3, isBatch: true },
    { releaseGroup: 'Arukoru' },
    { target: film }
  )
  assert.equal(counted.episodesCovered, 8)
  assert.equal(sizeBand(bytesPerEpisode(counted), minutes), 'standard')

  /**
   * And the count survives the episode field disagreeing with it. Anitomy reads the real
   * `[Arukoru] … Movies 1 - 8 & Remix` as the *single* episode 8, which returned 1 and
   * banded 17 GiB of eight films as one — the stated-count branch never ran on the only
   * production row that states a count.
   */
  const misparsed = toRankCandidate(
    { title: '[Arukoru] Kara No Kyoukai Movies 1 - 8 & Remix [1080p x265]', size: 17 * 1024 ** 3, isBatch: true },
    { releaseGroup: 'Arukoru', episode_number: '8' },
    { target: film, originalParsed: { episode_number: '8' } }
  )
  assert.equal(misparsed.episodesCovered, 8, 'a chapter index must not shadow a stated film count')
  assert.equal(sizeBand(bytesPerEpisode(misparsed), minutes), 'standard')

  // A film whose title reads as one still defers to the episode field, which reads it better.
  const chapter = toRankCandidate(
    { title: '[nekotan] The Garden of Sinners S01E01 Chapter 1 (BD 1080p)', size: 3.4 * 1024 ** 3 },
    { releaseGroup: 'nekotan', episode_number: '1' },
    { target: film, originalParsed: { episode_number: '1' } }
  )
  assert.equal(chapter.episodesCovered, 1)

  // The single chapter it is nominally about stays measured and stays huge.
  const single = toRankCandidate(
    { title: '[nekotan] The Garden of Sinners S01E01 Chapter 1 (BD 1080p x265)', size: 3.4 * 1024 ** 3 },
    { releaseGroup: 'nekotan' },
    { target: film }
  )
  assert.equal(single.episodesCovered, 1)
  assert.equal(sizeBand(bytesPerEpisode(single), minutes), 'huge')
})

ok('the sort engine counts films the same way the size gate does', () => {
  const film = { format: 'MOVIE', episodes: 1, duration: 50 }
  const collection = { title: '[Trix] Kara no Kyoukai (All Movies) (BD 1080p AV1)', size: 4.9 * 1024 ** 3 }
  const single = { title: '[BlackRose] Your Name. (2016) (BD 1080p HEVC)', size: 13 * 1024 ** 3 }

  // Two copies of "how many episodes is this" drifting apart is what made AutoGrab and the
  // modal disagree in the first place; the film branch has to move on both sides together.
  assert.equal(episodesCovered(collection, film), 2)
  assert.equal(episodesCovered(single, film), 1)
  assert.equal(
    episodesCovered({ title: '[Arukoru] Kara No Kyoukai Movies 1 - 8 & Remix', size: 17 * 1024 ** 3, parseObject: { episode_number: '8' } }, film),
    8,
    'the chapter-index shadow is fixed on both sides or the two paths disagree again'
  )

  // Which is what the size axis then scores: 2.45 GiB per 50-minute film earns points, and
  // the 13 GiB feature it is competing with is still penalised for being a 13 GiB feature.
  assert.ok(sizeEfficiencyPoints(collection, DEFAULT_ADVANCED_WEIGHTS, film) > 0)
  assert.ok(sizeEfficiencyPoints(single, DEFAULT_ADVANCED_WEIGHTS, film) < 0)

  // The breakdown the UI prints divides by the same number, or the panel explains a rank
  // with arithmetic that did not produce it.
  const rows = formatScoreBreakdown(collection, { target: film }).rows
  const sizeRow = rows.find((r) => /^Size /.test(r.label))
  // Two decimals, not one: at one decimal every sub-100 MiB figure printed as "0.1GiB/ep",
  // which is where a Torrentio pack reporting a single file's bytes hid — the label read
  // plausible while the division behind it was wrong by a factor of the pack's length.
  assert.equal(sizeRow?.label, 'Size 2.45GiB/ep', JSON.stringify(rows.map((r) => r.label)))
})

ok('a Torrentio pack size is already one episode and is not divided again', () => {
  // Attack on Titan probe-16498: Torrentio reported 322 MB for
  // `[Trix] Shingeki no Kyojin (S01-04 + OVAs) (COMPLETE)` with episodesCovered 25.
  // Dividing that by 25 produced 0.06 GiB/ep and +42 for being "efficient".
  const GiB = 1024 ** 3
  const fileBytes = 322.93 * 1e6
  const pack = {
    title: '[Trix] Shingeki no Kyojin (S01-04 + OVAs) (COMPLETE) [Dual Audio]',
    size: fileBytes,
    episodesCovered: 25,
    sizeIsPerFile: true,
    host: 'torrentio',
    kind: 'torrent',
    seeders: 16
  }
  assert.equal(bytesPerEpisode(pack), fileBytes)
  assert.equal(sizeMeasuresOneFile(pack), true)

  const viaFactory = toRankCandidate(
    { title: pack.title, size: fileBytes, sizeIsPerFile: true, host: 'torrentio', seeders: 16 },
    { releaseGroup: 'Trix' },
    { target: { latestAired: 25 } }
  )
  assert.equal(viaFactory.sizeIsPerFile, true)
  assert.equal(bytesPerEpisode(viaFactory), fileBytes)

  // Old ledger rows recorded host but not the flag. Replay still must not divide.
  const legacy = { ...pack }
  delete legacy.sizeIsPerFile
  assert.equal(sizeMeasuresOneFile(legacy), true)
  assert.equal(bytesPerEpisode(legacy), fileBytes)

  const nyaaPack = {
    title: '[Trix] Shingeki no Kyojin (S01-04 + OVAs) (COMPLETE)',
    size: 25 * 0.4 * GiB,
    episodesCovered: 25,
    host: 'nyaa',
    kind: 'torrent'
  }
  assert.equal(sizeMeasuresOneFile(nyaaPack), false)
  assert.equal(bytesPerEpisode(nyaaPack), 0.4 * GiB)

  const sizeRow = formatScoreBreakdown(pack, { target: { duration: 24, latestAired: 25 } }).rows
    .find((r) => /^Size /.test(r.label))
  // 322 MB is one episode, so the label is ~0.30 GiB/ep, not 0.06.
  assert.ok(sizeRow, JSON.stringify(formatScoreBreakdown(pack).rows.map((r) => r.label)))
  assert.match(sizeRow.label, /^Size 0\.3\dGiB\/ep$/)
})

ok('Usenet is off under default AutoGrab settings', () => {
  assert.equal(DEFAULT_SEASONAL.usenet.enabled, false)
  assert.equal(usenetDownloadReady(DEFAULT_SEASONAL.usenet), false)
  // Newznab hosts stay out of the cascade until the user opts in.
  const { hosts, skipped } = hostsFor({
    nsfwMode: 'sfw',
    anilistId: 1,
    anidbAid: 1,
    anidbEid: 1,
    usenetOn: !!DEFAULT_SEASONAL.usenet.enabled
  })
  assert.ok(!hosts.includes('aninzb'), hosts.join(','))
  assert.ok(!hosts.includes('amenzb'), hosts.join(','))
  assert.ok(skipped.some((s) => s.host === 'aninzb' && s.reason === 'usenet_off'))
})

await okAsync('hydrateCuratedUnknownSizes only fetches curated rows with no size', async () => {
  resetCuratedSizeCacheForTest()
  let fetches = 0
  const fetch = async () => {
    fetches++
    return { ok: false, status: 404 }
  }
  const curated = { title: 'c', seadex: true, size: '', link: 'https://nyaa.si/download/1.torrent' }
  const viewOnly = { title: 'v', seadex: true, size: '', link: 'https://nyaa.si/view/99' }
  const nyaa = { title: 'n', host: 'nyaa', size: '', link: 'https://nyaa.si/download/2.torrent' }
  const known = { title: 'k', seadex: true, size: 1234, link: 'https://nyaa.si/download/3.torrent' }
  await hydrateCuratedUnknownSizes([curated, viewOnly, nyaa, known], { fetch })
  assert.equal(fetches, 2, 'curated unknown with download or view URL')
  assert.equal(known.size, 1234, 'already-sized curated rows are left alone')
  assert.equal(nyaa.size, '', 'non-curated rows are never fetched')

  // A poll re-runs the whole cascade every few minutes and a torrent's size cannot change
  // under its infohash, so the second pass must cost nothing — including the failures,
  // which is where an unreachable mirror otherwise bills 4 seconds on every poll forever.
  await hydrateCuratedUnknownSizes([curated, viewOnly], { fetch })
  assert.equal(fetches, 2, 'the second pass is served from cache')
})

await okAsync('AutoGrab with standard preference refuses a curated huge when a standard exists', async () => {
  // The Mushoku / Frieren probe failure: curated best + huge (or unknown) used to win.
  const target = tgt({ nextEpisode: 1, latestAired: 12, titles: ['Some Show'], allowPackFallback: true })
  const items = [
    {
      title: '[Thighs] Some Show (BD 1080p FLAC) [Batch]',
      seeders: 40,
      infoHash: 'a'.repeat(40),
      link: 'magnet:?xt=urn:btih:' + 'a'.repeat(40),
      size: 84 * (1024 ** 3),
      host: 'seadex',
      seadex: true,
      seadexBest: true,
      trusted: true
    },
    {
      title: '[Sokudo] Some Show - 01-11 [BD][1080p][AV1]',
      seeders: 30,
      infoHash: 'b'.repeat(40),
      link: 'magnet:?xt=urn:btih:' + 'b'.repeat(40),
      size: 5.7 * (1024 ** 3),
      host: 'nyaa',
      trusted: true
    }
  ]
  const res = await pickAcceptableRelease(
    items,
    target,
    settings({ autoGrabSize: 'standard', allowUntrustedDownloads: true }),
    {}
  )
  assert.equal(res.ok, true)
  assert.equal(res.item?.infoHash, 'b'.repeat(40), 'standard Sokudo, not curated huge Thighs')
})

await okAsync('NZB is skipped when Usenet has no download client', async () => {
  // Indexer-on alone used to let aniNZB claim the episode while nothing could enqueue it.
  // The batch NZB states no episode: Anime Tosho's file list of the torrent it posts proves it (`listingRefusal`).
  const titles = ['Nekomonogatari (Kuro)', 'Nekomonogatari Black']
  const target = tgt({ nextEpisode: 1, latestAired: 4, episodes: 4, titles, rawSearchTitles: titles })
  const hash = 'c'.repeat(40)
  const files = ['02 [1D10A665]', '03 [CCF41F3D]', '04 [9303DA92]', '01 [ACAAF6B4]']
    .map((n) => ({ path: `[project-gxs] Nekomonogatari - ${n.replace(' ', ' [10bit BD 1080p] ')}.mkv`, length: 400_000_000 }))
  const items = [
    {
      title: '[project-gxs] Nekomonogatari Black [10bit BD 1080p]',
      kind: 'nzb',
      seeders: 0,
      nzbUrl: 'https://aninzb.example/nzb/1',
      host: 'aninzb',
      trusted: true,
      infoHash: hash,
      size: String(4 * 400_000_000),
      listedFiles: { infoHash: hash, name: '[project-gxs] Nekomonogatari Black [10bit BD 1080p]', files }
    },
    {
      title: '[Live] Nekomonogatari (Black) - 01 [1080p]',
      seeders: 8,
      infoHash: 'b'.repeat(40),
      link: 'magnet:?xt=urn:btih:' + 'b'.repeat(40),
      host: 'nyaa',
      trusted: true
    }
  ]
  const noClient = await pickAcceptableRelease(
    items,
    target,
    settings({ allowUntrustedDownloads: true, usenet: { enabled: true, aninzb: true } }),
    {}
  )
  assert.equal(noClient.ok, true)
  assert.notEqual(noClient.item.kind, 'nzb')
  assert.equal(noClient.item.host, 'nyaa')

  const withSab = await pickAcceptableRelease(
    [items[0]],
    target,
    settings({
      allowUntrustedDownloads: true,
      usenet: { enabled: true, aninzb: true, clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'key' }
    }),
    {}
  )
  assert.equal(withSab.ok, true)
  assert.equal(withSab.item.kind, 'nzb')
  // Each key of the batch is its own file; without the list, the batch's name alone proves no episode.
  for (const nextEpisode of [2, 3, 4]) assert.equal(listingRefusal(items[0], { ...target, nextEpisode }), null)
  assert.equal(listingRefusal({ ...items[0], listedFiles: undefined }, target), UNREAD_DELIVERY_UNVERIFIED)
})
await okAsync('a live release still wins when a dead one is also present', async () => {
  const target = tgt({ nextEpisode: 1, latestAired: 1, titles: ['Some Movie'] })
  const items = [
    { title: '[Dead] Some Movie (BD 1080p HEVC)', seeders: 0, infoHash: 'a'.repeat(40), link: 'magnet:?xt=urn:btih:' + 'a'.repeat(40) },
    { title: '[Live] Some Movie (BD 1080p)', seeders: 12, infoHash: 'b'.repeat(40), link: 'magnet:?xt=urn:btih:' + 'b'.repeat(40) }
  ]
  const r = await pickAcceptableRelease(items, target, settings({ allowUntrustedDownloads: true }), {})
  assert.equal(r.ok, true)
  assert.equal(r.pick.winner.releaseGroup, 'Live')
})
await okAsync('unmeasured seeders are still eligible', async () => {
  // SeaDex ships no seeder count; refusing null would drop every row it returns.
  const target = tgt({ nextEpisode: 1, latestAired: 1, titles: ['Some Movie'] })
  const items = [{ title: '[G] Some Movie (BD 1080p)', seeders: null, infoHash: 'c'.repeat(40), link: 'magnet:?xt=urn:btih:' + 'c'.repeat(40) }]
  const r = await pickAcceptableRelease(items, target, settings({ allowUntrustedDownloads: true }), {})
  assert.equal(r.ok, true)
})
ok('the refusal has a user-facing explanation', () => {
  const info = eventReasonInfo({ reason: 'no_seeders' })
  assert.ok(info?.label, 'no_seeders must have a label')
  assert.ok(info.steps?.length, 'no_seeders must tell the user what to do')
})

console.log('one candidate shape for both ranking paths')
ok('the shared wrapper forwards the preferred group', () => {
  // `compareReleaseCandidates` is what AutoGrab and the modal both call; it used to drop
  // this option while a test against the inner `compareWithSortEngine` kept passing, so
  // the whole group-affinity feature was inert in production and green in CI.
  const seadexRow = { title: '[SubsPlease] S - 01', parseObject: { release_group: 'SubsPlease' }, seeders: 900, seadex: true, seadexBest: true, qualityScore: 400, totalScore: 400 }
  const lastUsed = { title: '[Erai-raws] S - 01', parseObject: { release_group: 'Erai-raws' }, seeders: 40, qualityScore: 200, totalScore: 200 }
  const order = [seadexRow, lastUsed].sort((a, b) => compareReleaseCandidates(a, b, {
    sortEngine: defaultSortEngine(), lastPlayedGroup: 'Erai-raws'
  }))
  assert.equal(order[0].parseObject.release_group, 'Erai-raws')
  // The wrapper must forward *both* signals now, not just one.
  const pinnedOrder = [seadexRow, lastUsed].sort((a, b) => compareReleaseCandidates(a, b, {
    sortEngine: defaultSortEngine(), preferredGroup: 'Erai-raws'
  }))
  assert.equal(pinnedOrder[0].parseObject.release_group, 'SubsPlease', 'a pinned group ranks below SeaDex')
})
ok('a candidate built by the factory carries everything the score reads', () => {
  // The scorer works off `title` and `parseObject`. AutoGrab used to keep the release
  // under `item`/`parsed` only, so every quality axis measured `undefined` and came out
  // identical for every candidate — it silently degraded to "trusted, then most seeders".
  const item = { title: '[Erai-raws] Show - 01 [1080p][HEVC][BDRip].mkv', seeders: 42, pubDate: '2024-01-01', trusted: true }
  const cand = toRankCandidate(item, { releaseGroup: 'Erai-raws', episodeNumber: 1 }, {})
  assert.equal(cand.title, item.title)
  assert.ok(cand.parseObject, 'parseObject must be set')
  assert.equal(cand.date, '2024-01-01')
  assert.ok(cand._breakdown, 'must be enriched')
  assert.ok(cand.qualityScore > 0, `expected a real quality score, got ${cand.qualityScore}`)
})
ok('the factory shape scores the same as a hand-built modal row', () => {
  // The regression itself: identical release, two shapes, two very different scores.
  const engine = defaultSortEngine()
  const title = '[Erai-raws] Show - 01 [1080p][HEVC][BDRip].mkv'
  const parsed = { releaseGroup: 'Erai-raws', episodeNumber: 1 }
  const viaFactory = toRankCandidate({ title, seeders: 42 }, parsed, {})
  const handBuilt = { title, parseObject: parsed, seeders: 42 }
  enrichResultScores(handBuilt, {})
  const o = { sortEngine: engine }
  assert.equal(
    formatScoreBreakdown(viaFactory, o).total,
    formatScoreBreakdown(handBuilt, o).total
  )
})
ok('the factory finds the group on an AutoGrab-shaped candidate', () => {
  // `releaseGroupKey` read `parseObject`/`releaseGroup` only, so a pick.js row resolved to
  // an empty key — the affinity could never match and the same-group version gate died.
  const pref = toRankCandidate({ title: '[Erai-raws] S - 01', seeders: 40 }, { releaseGroup: 'Erai-raws' }, {})
  const other = toRankCandidate({ title: '[SubsPlease] S - 01', seeders: 900 }, { releaseGroup: 'SubsPlease' }, {})
  const order = [other, pref].sort((a, b) => compareReleaseCandidates(a, b, {
    sortEngine: defaultSortEngine(), preferredGroup: 'Erai-raws'
  }))
  assert.equal(order[0].parsed.releaseGroup, 'Erai-raws')
})
ok('delivery preference decides between an equal NZB and torrent', () => {
  // Seed health must not leak across delivery kinds — Usenet has no swarm, so a torrent
  // would otherwise always win or lose on a number only one side has. What breaks the
  // resulting tie is the user's stated preference, not array order.
  const nzb = toRankCandidate({ title: 'Show 01 1080p HEVC', kind: 'nzb' }, { releaseGroup: 'G' }, { preferenceRank: 0 })
  const torrent = toRankCandidate({ title: 'Show 01 1080p HEVC', seeders: 900 }, { releaseGroup: 'G' }, { preferenceRank: 0 })
  const cmp = (s) => compareReleaseCandidates(nzb, torrent, { sortEngine: defaultSortEngine(), settings: { usenet: { preferDelivery: s } } })
  assert.ok(cmp('usenet') < 0, 'preferDelivery=usenet must put the NZB first')
  assert.ok(cmp('torrent') > 0, 'preferDelivery=torrent must put the torrent first')
  assert.ok(cmp('auto') > 0, 'auto prefers the healthy torrent')
})
ok('unmeasured seeders are not punished as dead', () => {
  // SeaDex ships no seeder count; null must read as unknown, not as zero.
  const unknown = toRankCandidate({ title: 'Show 01 1080p HEVC' }, { releaseGroup: 'G' }, {})
  assert.equal(unknown.seeders, null)
  assert.equal(seedHealthPoints(unknown), 0)
  assert.equal(seedHealthPoints({ seeders: 1 }), -60)
  assert.equal(seedHealthPoints({ seeders: 8 }), 0)
  assert.equal(seedHealthPoints({ seeders: 500 }), 8)
  // Already last by aliveRank and already carrying deadPenalty — no third punishment.
  assert.equal(seedHealthPoints({ seeders: 0 }), 0)
})

console.log('group preference precedence and reset')
ok('a group pinned in Fix the search beats the one merely clicked last', () => {
  // Both feed the same top sort key, so the order they resolve in decides which wins.
  // A setting the user typed out must never lose to a side effect of one click.
  rememberGroup(9001, 'SubsPlease', 3)
  const pref = effectivePreferredGroup(9001, 'Erai-raws')
  assert.equal(pref.group, 'Erai-raws')
  assert.equal(pref.source, 'override')
  clearGroup(9001)
})
ok('with nothing pinned the learned group is used and labelled as learned', () => {
  rememberGroup(9002, 'SubsPlease', 3)
  const pref = effectivePreferredGroup(9002, '')
  assert.equal(pref.group, 'SubsPlease')
  assert.equal(pref.source, 'learned')
  assert.equal(pref.episode, 3)
  clearGroup(9002)
})
ok('a blank pinned group does not shadow the learned one', () => {
  // `perShow[id].preferredGroup` is an optional field: absent, '' and '   ' all mean
  // "not set", and any of them reading as a pin would silently disable the preference.
  rememberGroup(9003, 'SubsPlease', 1)
  for (const blank of [undefined, null, '', '   ']) {
    assert.equal(effectivePreferredGroup(9003, blank)?.group, 'SubsPlease', String(blank))
  }
  clearGroup(9003)
})
ok('resetting clears the learned group and nothing else', () => {
  rememberGroup(9004, 'SubsPlease', 5)
  rememberGroup(9005, 'Erai-raws', 5)
  assert.equal(clearGroup(9004), true)
  assert.equal(effectivePreferredGroup(9004, ''), null)
  // A neighbouring show must survive — this is a per-show reset, not a wipe.
  assert.equal(effectivePreferredGroup(9005, '')?.group, 'Erai-raws')
  clearGroup(9005)
})
ok('resetting a show with no learned group reports that nothing changed', () => {
  // Drives whether the UI shows a toast; a "reset" confirmation for a no-op is a lie.
  assert.equal(clearGroup(9006), false)
})
ok('a reset does not remove a pinned group', () => {
  // Reset exists to undo an accidental click, not to erase configuration.
  rememberGroup(9007, 'SubsPlease', 2)
  clearGroup(9007)
  assert.equal(effectivePreferredGroup(9007, 'Erai-raws')?.group, 'Erai-raws')
})
ok('the tooltip says which of the two sources is in force', () => {
  rememberGroup(9008, 'SubsPlease', 4)
  assert.match(describeAutoGrabGroup(9008, ''), /SubsPlease/)
  assert.match(describeAutoGrabGroup(9008, ''), /episode 4/)
  // The pin passed here is the *unattended* one. This tooltip claims what AutoGrab will
  // take, and AutoGrab resolves through `configuredGroup` — reading the browsing preference
  // made it wrong in exactly the case the per-mission split created.
  assert.match(describeAutoGrabGroup(9008, 'Erai-raws'), /Erai-raws/)
  assert.match(describeAutoGrabGroup(9008, 'Erai-raws'), /Pinned for AutoGrab/)
  clearGroup(9008)
  // No preference is still worth a sentence — a blank tooltip reads as broken.
  assert.match(describeAutoGrabGroup(9008, ''), /no preferred group/i)
})

console.log('host circuit breaker')
await okAsync('a repeatedly timing-out host stops being waited on', async () => {
  // Measured across 11 shows while one extended host was degraded: the Nyaa ladder finished in
  // 1.5–3.5s yet every search took ~5050ms, because one dead host sat on its full budget
  // every time. Three strikes and it is skipped until the cooldown lapses.
  resetHostBreakers()
  // A ref'd timer keeps the loop alive; the host timeout (unref'd) fires first.
  const hang = () => new Promise((r) => setTimeout(() => r([]), 3000))
  for (let i = 0; i < 3; i++) {
    const r = await timedFetchHostForTest('seadex', hang, 30)
    assert.equal(r.timedOut, true)
  }
  assert.equal(hostIsTrippedForTest('seadex'), true)
  // A host that never failed is unaffected — the breaker must be per-host.
  assert.equal(hostIsTrippedForTest('nyaa'), false)
})
await okAsync('one success clears the count', async () => {
  resetHostBreakers()
  // A ref'd timer keeps the loop alive; the host timeout (unref'd) fires first.
  const hang = () => new Promise((r) => setTimeout(() => r([]), 3000))
  await timedFetchHostForTest('seadex', hang, 30)
  await timedFetchHostForTest('seadex', hang, 30)
  await timedFetchHostForTest('seadex', async () => [{ title: 'x' }], 1000)
  // Two strikes then a success must not leave it one failure from tripping.
  await timedFetchHostForTest('seadex', hang, 30)
  assert.equal(hostIsTrippedForTest('seadex'), false)
  resetHostBreakers()
})

console.log('host labels')
ok('every routable host has a display label', () => {
  // The ids are internal routing keys. One reaching the UI unlabelled reads like a typo,
  // so this fails when a host is added without a name rather than at render time.
  const { hosts } = hostsFor({ nsfwMode: 'sfw', anilistId: 1, anidbAid: 1, anidbEid: 1, usenetOn: true, amenzbKey: 'k' })
  for (const h of hosts) assert.ok(HOST_LABELS[h], `no label for host "${h}"`)
})
ok('an unknown host degrades to its id, never to blank', () => {
  assert.equal(hostLabel('nyaa'), 'Nyaa')
  // A removed host (Tokyo Toshokan, still named by old recorded corpora) is just an id now.
  assert.equal(hostLabel('tokyotosho'), 'tokyotosho')
  assert.equal(Object.hasOwn(HOST_LABELS, 'tokyotosho'), false)
  assert.equal(hostLabel('somethingnew'), 'somethingnew')
})

console.log('host budgets')
await okAsync('Nyaa and AnimeTosho get their longer budgets while ordinary single-request hosts do not', async () => {
  // Nyaa issues a query ladder. AnimeTosho is one logical request, but its public feed has
  // shown valid responses beyond five seconds. Both receive bounded 15-second headroom;
  // the other single-request hosts retain the five-second base.
  const slow = (ms) => async () => { await new Promise((r) => setTimeout(r, ms)); return [{ title: 'x' }] }
  // 120ms of work, 40ms base budget: nyaa is lifted to the ladder budget and survives…
  const nyaa = await timedFetchHostForTest('nyaa', slow(120), 40)
  assert.equal(nyaa.timedOut, false)
  const tosho = await timedFetchHostForTest('animetosho', slow(120), 40)
  assert.equal(tosho.timedOut, false)
  // …while an ordinary single-request host on the same base budget is cut off.
  const seadex = await timedFetchHostForTest('seadex', slow(120), 40)
  assert.equal(seadex.timedOut, true)
  assert.equal(hostBudgetForTest('animetosho', DEFAULT_HOST_TIMEOUT_MS), ANIMETOSHO_HOST_TIMEOUT_MS)
  assert.equal(ANIMETOSHO_HOST_TIMEOUT_MS, 15000)
})
ok('the ladder budget never shrinks an explicitly raised one', () => {
  // The retry path passes LONG_HOST_TIMEOUT_MS; a ladder host must not be capped down.
  assert.ok(LONG_HOST_TIMEOUT_MS > LADDER_HOST_TIMEOUT_MS ||
    LADDER_HOST_TIMEOUT_MS >= DEFAULT_HOST_TIMEOUT_MS)
})

console.log('foreign season words (match-only)')
ok('a foreign season word is stripped like an English one', () => {
  // The exact rejection: Torrentio's only Micro Patrol release kept "Stagione" glued on.
  assert.equal(stripSeasonWords('Siamo Fatti Così: Esplorando Il Corpo Umano Stagione 01').body,
    'Siamo Fatti Così: Esplorando Il Corpo Umano')
  assert.equal(stripSeasonWords('Il était une fois la vie Saison 2').season, 2)
  assert.equal(stripSeasonWords('Było sobie życie Sezon 01').body, 'Było sobie życie')
  assert.equal(stripSeasonWords('Show Temporada 3').season, 3)
  assert.equal(stripSeasonWords('Show Staffel 2').season, 2)
})
await okAsync('the Italian release now matches its Italian title', async () => {
  // Through the parser, the way `resolveReleaseToTarget` actually calls it — matching
  // the raw release line is a different (and much looser) question.
  const parsed = await parseReleaseTitle(
    'Siamo Fatti Così: Esplorando Il Corpo Umano - Stagione 01 (1987 ITA/FRA) [COMPLETA] [Pir8]'
  )
  assert.equal(
    releaseMatchesTargetTitles(
      parsed.animeTitle,
      ['Seimei no Kagaku: Micro Patrol', 'Siamo Fatti Così - Esplorando il Corpo Umano'],
      {}
    ),
    true
  )
})
await okAsync('a two-part title released in the other order still matches', async () => {
  // Micro Patrol's English release writes the halves reversed and flattens the dots, so
  // there is no separator left to split on: "Esplorando Il Corpo Umano Siamo Fatti Così"
  // against a target of "Siamo Fatti Così - Esplorando il Corpo Umano".
  const parsed = await parseReleaseTitle(
    'Esplorando.Il.Corpo.Umano.Siamo.Fatti.Così.1989.S01E01-26.DLMux.1080p.E-AC3-AC3.ITA.ENG.SUBS'
  )
  assert.equal(
    releaseMatchesTargetTitles(
      parsed.animeTitle,
      ['Seimei no Kagaku: Micro Patrol', 'Siamo Fatti Così - Esplorando il Corpo Umano'],
      {}
    ),
    true
  )
})
ok('reordering needs the whole token multiset, not an overlap', () => {
  // Partial overlap is a franchise crumb — the thing this must never let through.
  assert.equal(titlesLooselyMatch('Monogatari Series Second Season', 'Owarimonogatari Second Season Series'), false)
  // A shared word in a different position is not a permutation.
  assert.equal(titlesLooselyMatch('Fate stay night Unlimited Blade Works', 'Unlimited Blade Works Fate Zero night'), false)
  // Too few tokens to be safe, even though it is a genuine reordering.
  assert.equal(titlesLooselyMatch('Boku no Hero', 'Hero no Boku'), false)
})

ok('foreign season words never reach a search query', () => {
  // Recognition only. If one of these ever shows up in a built query it means the locale
  // titles leaked into the search set, which is what floods the 75-row cap.
  const { searchQueries } = expandTitleVariants(
    ['Seimei no Kagaku: Micro Patrol', 'Siamo Fatti Così - Esplorando il Corpo Umano'],
    { forSearch: ['Seimei no Kagaku: Micro Patrol'] }
  )
  assert.ok(!searchQueries.some((q) => /stagione|saison|temporada|staffel|sezon/i.test(q)), String(searchQueries))
})

console.log('cascade host timeout')
await okAsync('a timed-out host keeps the rows it already had', async () => {
  // Nyaa runs a serial query ladder that routinely outlives the 5s modal budget. Before
  // the sink, a timeout returned items:[] and every already-paid-for row was discarded —
  // measured on Mushoku Tensei II Part 2, that was 100 rows and 24 usable releases.
  // Driven through a non-ladder host so the budget under test is the one passed in —
  // `nyaa` would be lifted to LADDER_HOST_TIMEOUT_MS and never trip. The sink itself is
  // host-agnostic; Nyaa is simply the host that hits it in practice.
  let latePartial
  const { items, timedOut, ok: hostOk } = await timedFetchHostForTest('seadex', async (partial) => {
    latePartial = partial
    partial.push({ title: 'a', infoHash: 'h1' })
    partial.push({ title: 'b', infoHash: 'h2' })
    await new Promise((r) => setTimeout(r, 200))
    return partial
  }, 40)
  assert.equal(timedOut, true)
  assert.equal(items.length, 2)
  // Salvaged rows make the host a contributor, so callers merge them.
  assert.equal(hostOk, true)
  latePartial.push({ title: 'too late', infoHash: 'h3' })
  assert.equal(items.length, 2, 'late requests cannot mutate the already-returned ranking pool')
})
await okAsync('a host that fails outright salvages nothing', async () => {
  // Only a timeout is safe to salvage from: a thrown error may mean the rows collected
  // so far are garbage, so those are dropped.
  const { items, timedOut, ok: hostOk } = await timedFetchHostForTest('nyaa', async (partial) => {
    partial.push({ title: 'a', infoHash: 'h1' })
    throw new Error('boom')
  }, 1000)
  assert.equal(timedOut, false)
  assert.equal(items.length, 0)
  assert.equal(hostOk, false)
})

console.log('release language')
ok('slash-paired language tags are still tags', () => {
  // The real title that exposed this: Torrentio's only Micro Patrol release.
  assert.equal(
    detectReleaseLanguage('Siamo Fatti Così: Esplorando Il Corpo Umano - Stagione 01 (1987 ITA/FRA) [COMPLETA]'),
    'it'
  )
  assert.equal(detectReleaseLanguage('[Grp] Show - 01 [ESP/CAT]'), 'es')
  // "CHS/JPN" is Chinese subtitles over the Japanese track: JPN names the audio and is not
  // a language tag at all (owner C4), so the subtitle tag decides.
  assert.equal(detectReleaseLanguage('[Grp] Show - 01 [CHS/JPN]'), 'zh')
})
ok('an English marker still wins over a paired tag', () => {
  // A dual ENG/ITA release is usable in English — it is not a foreign-only result.
  assert.equal(detectReleaseLanguage('[Grp] Show - 01 (ENG/ITA)'), null)
  assert.equal(detectReleaseLanguage('[Erai-raws] Show - 01 [Multi-Sub]'), null)
})
ok('a group name ending in -Raws is not a language', () => {
  // Erai-raws ships multi-sub; treating the group as a RAW marker mislabels half the
  // scene, which is why the boundary excludes the hyphen.
  assert.equal(detectReleaseLanguage('[Erai-raws] Show - 01 [1080p]'), null)
  assert.equal(detectReleaseLanguage('[Lilith-Raws] Show - 01'), null)
})
ok('a real raw marker still reads as raw', () => {
  assert.equal(detectReleaseLanguage('[Grp] Show - 01 [RAW]'), 'raw')
})
ok('a group named for a language is evidence the title never gave', () => {
  // The row this exists for: AutoGrab's pick on Steins;Gate, with no language tag anywhere
  // in its title. Only the group name gives it away.
  assert.equal(detectGroupLanguage('[Diogo4D-PT-Fansub] Steins;Gate - 01 [1080p]'), 'pt')
  assert.equal(detectReleaseLanguage('[Diogo4D-PT-Fansub] Steins;Gate - 01 [1080p]'), 'pt')
  assert.equal(detectReleaseLanguage('[Anime-ITA] Show - 01 [1080p]'), 'it')
  assert.equal(detectReleaseLanguage('[SubsPL] Show - 01'), null, 'not a delimited token')

  // The whole safety property: evidence of *no English sub*, never "has a non-English tag".
  // A title that says English outright beats what the group usually subs in.
  assert.equal(detectReleaseLanguage('[Diogo4D-PT-Fansub] Show - 01 [Multi-Sub]'), null)
  assert.equal(detectReleaseLanguage('[Grupo-PT-Fansub] Show - 01 [Eng subs]'), null)

  // Delimited tokens only, in the group and nowhere else. `PT` is also Part, and a title
  // token is a tag rather than a statement about what the release contains.
  assert.equal(detectGroupLanguage('[Vodes] Show - Part 01 - PT 2 [1080p]'), null)
  assert.equal(detectGroupLanguage('[Portugues] Show - 01'), null, 'substring must not match')
  assert.equal(detectReleaseLanguage('[SubsPlease] Show - 01 (1080p)'), null)
  assert.equal(detectReleaseLanguage('[MTBB] Show - 01 (BD 1080p)'), null)
  // No bracketed group at all — nothing to read, and nothing invented.
  assert.equal(detectGroupLanguage('Show - 01 [1080p]'), null)
  assert.equal(detectGroupLanguage(''), null)

  /**
   * The measurement that decides whether the code list is safe.
   *
   * Every one of these groups subs in English, so a single hit is a release the user would
   * never see — the exact failure the "evidence of absence" rule exists to prevent. Run
   * against the whole committed list rather than a sample, because the risk is one unlucky
   * name, not a trend.
   */
  const folded = [...FANSUB_GROUPS].filter((g) => detectGroupLanguage(`[${g}] Show - 01 [1080p]`))
  assert.deepEqual(folded, [], `English fansub groups must never fold: ${folded.join(', ')}`)
  assert.ok(FANSUB_GROUPS.size > 500, 'non-vacuous: the list has to be loaded to prove anything')
})
ok('labels resolve for the badge', () => {
  assert.equal(releaseLanguageLabel('[Grp] Show - 01 (1987 ITA/FRA)'), 'Italian')
  assert.equal(releaseLanguageLabel('[Grp] Show - 01', 'other'), 'Non-English')
})
ok('in-title English evidence: subs, Dual Audio, Multi-Sub, [EN]', () => {
  for (const title of [
    '[Exiled-Destiny] Comic Party: Revolution Complete (Dual Audio)',
    '[Exiled-Destiny] Comic Party Revolution v2 [Dual Audio]',
    'Show.S01.1080p.BluRay.Dual-Audio.x265',
    '[Grp] Show - 01 [EngSubs]',
    '[Grp] Show - 01 [Eng Sub]',
    '[Grp] Show - 01 (English Subbed)',
    '[Grp] Show - 01 [EN]',
    '[Grp] Show - 01 [Sub ENG]',
    '[Grp] Show - 01 [JPN+ENG]',
    '[Grp] Show - 01 [Multi-Subs]',
    '[PSP]Comic Party Revolution eng dub'
  ]) {
    assert.equal(hasEnglishReleaseMarker(title), true, title)
  }
  // No marker at all is not evidence of English — it is the absence of evidence.
  for (const title of [
    '[HnY] Bakuten Shoot Beyblade 2002 1-11',
    '[Grp] Show - 01 [1080p]',
    '[Grp] Garden - 01',
    '[Grp] Show - 01 [Engage]',
    '[Grp] Ending Story - 01'
  ]) {
    assert.equal(hasEnglishReleaseMarker(title), false, title)
  }
})
ok('a Dual Audio title that names another language is that language', () => {
  // Japanese + Spanish/Italian/Portuguese packs say so; they are not English releases.
  assert.equal(statedReleaseLanguage('[Grp] Show [Dual Audio][Sub Esp]'), 'es')
  assert.equal(statedReleaseLanguage('[Grp] Show [Dual Audio Latino] 1080p'), 'es')
  assert.equal(statedReleaseLanguage('[Grp] Show - 01 [Dual Audio] ITA'), 'it')
  assert.equal(statedReleaseLanguage('[Grp] Show - 01 [Dual Audio] VOSTFR'), 'fr')
  assert.equal(statedReleaseLanguage('[Grp] Show - 01 [Dual Audio] PT-BR'), 'pt')
  assert.equal(statedReleaseLanguage('[Grp] Show - 01 [Dual Audio] [RUS]'), 'ru')
  assert.equal(statedReleaseLanguage('[Grp] Show - 01 [Dual Audio] [CHS]'), 'zh')
  assert.equal(statedReleaseLanguage('[Diogo4D-PT-Fansub] Show [Dual Audio]'), 'pt')
  for (const title of ['[Grp] Show [Dual Audio][Sub Esp]', '[Grp] Show - 01 [Dual Audio] VOSTFR']) {
    assert.equal(hasEnglishReleaseMarker(title), false, title)
  }
  // …but the Japanese track, and a Japanese title in kanji, are not "another language".
  assert.equal(statedReleaseLanguage('[Grp] Show - 01 [Dual Audio] [JPN]'), null)
  assert.equal(statedReleaseLanguage('[Grp] 魔法少女 Show [Dual Audio]'), null)
  // English named outright still wins over a paired foreign tag.
  assert.equal(statedReleaseLanguage('[Grp] Show [Dual Audio][Eng/Spa Subs]'), null)
  // "Multi-Sub" does not say which languages either: a French service's multi-sub pack that
  // names French in a comma list is French, and is no English evidence.
  const adn = 'Sailor Moon S04 MULTi 1080p WEB x264 AAC -Tsundere-Raws (ADN) (VF, FRENCH, VOSTFR, Multi-Subs, Multi-Audio, Sailor Moon SuperS)'
  assert.equal(statedReleaseLanguage(adn), 'fr')
  assert.equal(hasEnglishReleaseMarker(adn), false)
  assert.equal(statedReleaseLanguage('[Trix] Show S01E05 [WEBRip 1080p AV1 Opus] (Multi Subs, VOSTFR)'), 'fr')
  assert.equal(hasEnglishReleaseMarker('[Trix] Show S01E05 [WEBRip 1080p AV1 Opus] (Multi Subs, VOSTFR)'), false)
  // …unless English is named outright among them.
  assert.equal(statedReleaseLanguage('[Trix] Show S01E05 [Multi Subs] (EN|DE|ES|FR) [Eng subs - VOSTFR]'), null)
  // Native-script titles are not a subtitle claim on a multi-track release.
  assert.equal(statedReleaseLanguage('[Grp] Шоу Show [Multi-Sub]'), null)
  // Scope: only the source-bucket reading changes. The label every host gets is untouched.
  assert.equal(detectReleaseLanguage('[Grp] Show [Dual Audio][Sub Esp]'), null)
  assert.equal(detectReleaseLanguage('[Grp] Show - 01 [Dual Audio] VOSTFR'), null)
  assert.equal(detectReleaseLanguage('[Grp] Show - 01 [Multi Subs] VOSTFR'), 'fr')
})
ok('a Dual Audio / Multi-Sub title naming a language without a badge is not English', () => {
  // These have no badge of their own, but "Dual Audio" must not promote them to English.
  for (const [title, code] of [
    ['[Group] Show - 01 [1080p] [Dual Audio] [Sub Indo]', 'id'],
    ['[Group] Show - 01 [Dual Audio] [Indonesian]', 'id'],
    ['[Group] Show - 01 [1080p] [Dual Audio] [Vietsub]', 'vi'],
    ['[Group] Show - 01 [Multi-Sub] [Türkçe]', 'tr'],
    ['[Group] Show - 01 [Multi-Sub] [Türkçe Altyazılı]', 'tr'],
    ['[Group] Show - 01 [Multi-Sub] [Magyar felirat]', 'hu'],
    ['[Group] Show - 01 [Dual Audio] [Thai Sub]', 'th']
  ]) {
    assert.equal(statedReleaseLanguage(title), code, title)
    assert.equal(hasEnglishReleaseMarker(title), false, title)
    assert.equal(sourceBucketLanguageLabel(title), 'Non-English', title)
  }
  // English named outright still wins over them.
  assert.equal(hasEnglishReleaseMarker('[Group] Show - 01 [Eng Sub] [Sub Indo]'), true)
  // The general badge reader is unchanged.
  assert.equal(detectReleaseLanguage('[Group] Show - 01 [1080p] [Dual Audio] [Sub Indo]'), null)
})
ok('in Nyaa 1_2 only an outright subtitle claim overturns the category', () => {
  // Words of a show's name, a size, and Japanese are not claims: Nyaa's English-translated
  // classification stands.
  for (const title of [
    '[Exiled-Destiny] Alya Sometimes Hides Her Feelings in Russian (Dual Audio) [BD 1080p]',
    '[HorribleSubs] Alya Sometimes Hides Her Feelings in Russian - 01 [1080p]',
    '[Golumpa] Tokyo ESP (Dual Audio) [BD 1080p]',
    '[Group] Tokyo ESP - 01 (Multi-Sub)',
    '[Group] Polar Bear Cafe (Dual Audio) [10.2 GB]',
    '[Group] Russian Doll Hearts [Multi-Subs]',
    '[Group] Show - 01 [JPN] [1080p]',
    '[Group] Kowloon Generic Romance - 01 [Italian Job Edition]'
  ]) {
    assert.equal(subtitleLanguageClaim(title), null, title)
    assert.equal(sourceBucketLanguageLabel(title, { category: '1_2' }), null, title)
  }
  // Without the category the broad reading keeps them foreign — the safe side of a guess.
  assert.equal(sourceBucketLanguageLabel('[Golumpa] Tokyo ESP (Dual Audio) [BD 1080p]'), 'Spanish')
  // An outright claim still keeps a `1_2` row foreign: a tag, a bracket of its own, a group.
  for (const [title, label] of [
    ['[Grp] Show - 01 VOSTFR', 'French'],
    ['[Grp] Show - 01 [Russian]', 'Russian'],
    ['[Grp] Show - 01 (ESP)', 'Spanish'],
    ['[Grp] Show - 01 [GB]', 'Chinese'],
    ['[Grp] Show - 01 [Russian Subs]', 'Russian'],
    ['[Grp] Show (Dual Audio) [Sub Indo]', 'Non-English'],
    // A French-only service's "Multi-Subs" is French and German, not English.
    ['Sailor Moon S04 -Tsundere-Raws (ADN) (VF, FRENCH, VOSTFR, Multi-Subs)', 'French'],
    // "Dual Audio" names no language: the second track here is the claim.
    ['Byousoku 5 Centimeter [1280x720 XviD] [DualAudio JAP-RUS] [9D239610]', 'Russian'],
    ['[anon] Tower of God 01-08 [Judas] [Squirrel] [Dual Audio KOR+JPN]', 'Korean'],
    ['Cutey Honey Flash ep 01-34 (Dual Audio - Jpn,Ger) [h264 10-bit | 720x480 | AC3 2.0]', 'German'],
    ['Lupin III The First (2019) BD 1080p.x264.Dual-Audio.Ita.Jap  [Rady]', 'Italian'],
    ['[Rurōni] Made in Abyss ։ Dawn of the Deep Soul (ITA BD 1080p - 5.1ch Dual Audio)', 'Italian'],
    ['[Lumen] Sewayaki Kitsune no Senko san [720p AV1][BD][Dual Audio vostfr]', 'French'],
    // A mixed-case code is still a claim alone in a bracket or as the last word.
    ['Detective Conan Movie 16 The Eleventh Striker (Rus)', 'Russian'],
    ['Kaitou Joker [S02] / Mysterious Joker (2015) 720 Rus', 'Russian']
  ]) {
    assert.equal(sourceBucketLanguageLabel(title, { category: '1_2' }), label, title)
  }
  // English named outright in a multi-language list still wins, as it does without a category.
  assert.equal(sourceBucketLanguageLabel('[Erai-raws] Show - 01 [1080p][Multiple Subtitle][ENG][POR-BR][SPA-LA][SPA][ARA][FRE][GER][ITA][RUS]', { category: '1_2' }), null)
  // A mecha's model number is not a French tag.
  assert.equal(subtitleLanguageClaim('[Grp] Macross VF-25 - 01 [1080p]'), null)
})
ok('in Nyaa 1_2 English anywhere in a list, or a multi-sub pack, keeps the row English', () => {
  // Review round 2: every one of these was folded when the `1_0` fallback found it, and
  // counted as English when the `1_2` ladder found the same row.
  for (const title of [
    // A Japanese word ("there was"), not Italian; a multi-sub CR rip.
    '[Erai-raws] Yuusha Party ni Kawaii Ko ga Ita node, Kokuhaku shitemita - 10 [1080p CR WEB-DL AVC AAC][MultiSub][7AB2475F]',
    // An English group whose name splits into "de" + "us": the group is not read in `1_2`.
    '[De.us] Suzumiya Haruhi no Shoushitsu (1920x1080 h.264 Dual-Audio FLAC 10-bit) [017CB24D].mkv',
    '[Diogo4D-PT-Fansub] Show - 01',
    // The leading bracket is the group, not a language word.
    '[GB] Dominion Tank Police + New Dominion Tank Police -Complete-Remastered- 480p H264 DUAL-AUDIO (2022)',
    // Multi-sub packs that also name French.
    '[Trix] Spy x Family - Season 1 (Part 1 + 2) (BD 1080p AV1) [Dual Audio] [Multi Subs] - SPY×FAMILY (VOSTFR)',
    'Code Geass Roze of the Recapture S01E01 720p WEB H.264 E-AC-3 -Tsundere-Raws (DSNP) (Multi-Subs, VOSTFR, Code Geass: Dakkan no Rozé)',
    '[Erai-raws] Kakegurui Twin - 01 ~ 06 [1080p][Multiple Subtitle] [US][BR][MX][ES][SA][FR][DE][IT][RU][JP][PT][PL]',
    // English as one item of a list.
    '[Kamigami] Perfect Blue [BD x264 1080P FLAC(5.1ch) Sub(GB,BIG5,JP,EN)].mkv',
    '[224] Tokyo Ravens [BDRip 1080p x265 FLAC][sub:eng,fre]',
    '[seba609] Ozma [BD 1920x1080][H264 AAC 10bit][PL&ENG subs]',
    '[Saiko-Animes] Death Note - 01 (BD 1920x1080) [JP, PT-BR, EN, SP, FR]',
    '[sono1998] Trigun (DVD R2J 704x480 x264 aac +eng&rus softsub) rev1',
    '[Trix] Slam Dunk (1-101) (EN|VOSTFR) (BD 1080p AV1)',
    '[MeruMeruSubs] Rockman Irregular Hunter X - The Day of Sigma v2 [Dual-Audio] [En-Fr Sub]',
    '[Mabors Sub] K MISSING KINGS [ENG&GB&BIG5](BDrip_1080_AVC_yuv420p10_FLAC)'
  ]) {
    assert.equal(statedReleaseLanguage(title, { category: '1_2' }), null, title)
    assert.equal(sourceBucketLanguageLabel(title, { category: '1_2' }), null, title)
  }
  // The same row through the `1_0` fallback, with Nyaa's category on it, competes as English.
  const rows = tagSourceBucket([
    nyaa({ title: '[Kamigami] Perfect Blue [BD x264 1080P FLAC(5.1ch) Sub(GB,BIG5,JP,EN)].mkv', infoHash: '5'.repeat(40), category: '1_2' }),
    nyaa({ title: '[De.us] Suzumiya Haruhi no Shoushitsu (1280x720 h.264 Dual-Audio FLAC)', infoHash: '6'.repeat(40), category: '1_2' }),
    nyaa({ title: '[Kamigami] Perfect Blue [BD x264 1080P FLAC(5.1ch) Sub(GB,BIG5,JP,EN)].mkv', infoHash: '7'.repeat(40), category: '1_3' })
  ])
  assert.deepEqual(rows.map((r) => !!r.fallbackLanguage), [false, false, true])
  // The French "en" of a title is not an English list item.
  assert.equal(sourceBucketLanguageLabel('Death Note Kaï Films 1 à 6 en VOSTFR', { category: '1_2' }), 'French')
  // English list items are English evidence without a category too — the readings agree.
  assert.equal(hasEnglishReleaseMarker('[224] Tokyo Ravens [BDRip 1080p x265 FLAC][sub:eng,fre]'), true)
  assert.equal(hasEnglishReleaseMarker('[sono1998] Trigun (DVD R2J 704x480 x264 aac +eng&rus softsub) rev1'), true)
  assert.equal(statedReleaseLanguage('[Saiko-Animes] Death Note - 01 (BD 1920x1080) [JP, PT-BR, EN, SP, FR]'), null)
  // A bracket of codes naming EN is English without a category too (owner C4: fold only on evidence of no
  // English sub; 29c62c34). A foreign tag beside an English word that is no code list still comes first.
  assert.equal(statedReleaseLanguage('[Grp] Show - 01 VOSTFR (EN|FR)'), null)
  assert.equal(statedReleaseLanguage('[Grp] Show - 01 VOSTFR [EN ROUTE]'), 'fr')
  assert.equal(statedReleaseLanguage('[Grp] Show - 01 VOSTFR (EN|FR)', { category: '1_2' }), null)
})
ok('a source bucket labels a row only when the row itself does not say English', () => {
  const isEnglishGroup = (g) => ['hny', 'exileddestiny'].includes(g.toLowerCase().replace(/[^a-z0-9]/g, ''))
  const label = (title, opts = {}) => sourceBucketLanguageLabel(title, { isEnglishGroup, ...opts })
  // Nyaa's own English-translated classification is English, whatever bucket found it.
  assert.equal(label('[HnY] Bakuten Shoot Beyblade 2002 1-11', { category: '1_2' }), null)
  assert.equal(label('[Unheard] Show - 01', { category: '1_2' }), null)
  // The row's own stated classification wins over an English marker in its title: uploaders
  // file `[Eng Sub]` packs under raw, and the category is the curated of the two.
  assert.equal(label('[Exiled-Destiny] Comic Party: Revolution Complete (Dual Audio)', { category: '1_3' }), 'Non-English')
  assert.equal(label('[Grp] Show - 01 [Eng Subs]', { category: '1_4' }), 'RAW')
  assert.equal(label('[Grp] Show - 01 [Eng Subs]', { category: '1_1' }), 'Non-English', 'AMV is not English-translated')
  // With no classification, explicit English in the title decides…
  assert.equal(label('[Exiled-Destiny] Comic Party: Revolution Complete (Dual Audio)'), null)
  assert.equal(label('[Unheard] Show - 01 [Eng Subs]'), null)
  assert.equal(label('[Unheard] Show - 01 [Multi-Sub]'), null)
  // …and so does a known English fansub group.
  assert.equal(label('[HnY] Bakuten Shoot Beyblade 2002 1-11'), null)
  assert.equal(label('[HnY] Bakuten Shoot Beyblade 2002 1-11', { category: '1_3' }), 'Non-English')
  assert.equal(label('[HnY] Bakuten Shoot Beyblade 2002 1-11', { category: '1_4' }), 'RAW')
  // Generic uploader names are in the archive too, and say nothing about who subbed.
  assert.equal(sourceBucketLanguageLabel('[Anonymous] Show - 01', { isEnglishGroup: () => true }), 'Non-English')
  // A title stating another subtitle language stays foreign — even in `1_2`, even from a
  // known group, even with Dual Audio.
  assert.equal(label('[Grp] Show - 01 VOSTFR', { category: '1_2' }), 'French')
  assert.equal(label('[Grp] Show - 01 Legendado'), 'Portuguese')
  assert.equal(label('[Grp] Show - 01 [Sub ITA]'), 'Italian')
  assert.equal(label('[Grp] Show - 01 [RUS]'), 'Russian')
  assert.equal(label('[Grp] Show - 01 PT-BR', { category: '1_2' }), 'Portuguese')
  assert.equal(label('[HnY] Show - 01 [Dual Audio] VOSTFR'), 'French')
  // No evidence either way keeps the bucket's label.
  assert.equal(label('[Unheard] Show - 01'), 'Non-English')
  assert.equal(label('[Unheard] Show - 01', { category: '1_3' }), 'Non-English')
  assert.equal(label('[Unheard] Show - 01', { category: '1_4' }), 'RAW')
})
ok('tagSourceBucket leaves English rows untagged and keeps prior tags', () => {
  const rows = tagSourceBucket([
    nyaa({ title: '[Exiled-Destiny] Comic Party: Revolution Complete (Dual Audio)', infoHash: 'a'.repeat(40), category: '1_2' }),
    nyaa({ title: '[HnY] Bakuten Shoot Beyblade 2002 1-11', infoHash: 'b'.repeat(40) }),
    nyaa({ title: '[l33t-raws] Comic Party Revolution Complete', infoHash: 'c'.repeat(40), category: '1_4' }),
    nyaa({ title: '[Pikari-Teshima Fansub] Bakuten Shoot Beyblade 2002 01 VOSTFR DVD', infoHash: 'd'.repeat(40), category: '1_3' }),
    nyaa({ title: '[Grp] Show - 01', infoHash: 'e'.repeat(40), fallbackLanguage: true, languageLabel: 'Polish' })
  ])
  assert.equal(rows[0].fallbackLanguage, undefined)
  assert.equal(rows[1].fallbackLanguage, undefined, 'HnY is in the committed fansub archive')
  assert.deepEqual([rows[2].fallbackLanguage, rows[2].languageLabel], [true, 'RAW'])
  assert.deepEqual([rows[3].fallbackLanguage, rows[3].languageLabel], [true, 'French'])
  assert.equal(rows[4].languageLabel, 'Polish')
  // A `1_3` listing is the row's stated classification: neither a group name nor an English
  // marker overturns it.
  const stated = tagSourceBucket([
    nyaa({ title: '[HnY] Bakuten Shoot Beyblade 2002 1-11', infoHash: 'f'.repeat(40), category: '1_3' }),
    nyaa({ title: '[Exiled-Destiny] Comic Party Revolution [Dual Audio]', infoHash: '1'.repeat(40), category: '1_3' })
  ])
  assert.deepEqual([stated[0].fallbackLanguage, stated[0].languageLabel, stated[0].languageStated], [true, 'Non-English', true])
  assert.deepEqual([stated[1].fallbackLanguage, stated[1].languageLabel, stated[1].languageStated], [true, 'Non-English', true])
  // A `1_3` row with an English marker stays folded; an unclassified one with it does not.
  const marked = tagSourceBucket([
    nyaa({ title: '[Grp] Show - 01 [Eng Sub]', infoHash: '2'.repeat(40), category: '1_3' }),
    nyaa({ title: '[Grp] Show - 01 [Eng Sub]', infoHash: '3'.repeat(40) })
  ])
  assert.equal(marked[0].fallbackLanguage, true)
  assert.equal(marked[1].fallbackLanguage, undefined)
})
ok('mergeByHash: a bucket guess never overrides English evidence on another copy', () => {
  const hash = '44edfc7247d8aadd112734fcd79682473a6c109e'
  const title = '[Exiled-Destiny] Comic Party: Revolution Complete (Dual Audio)'
  // A guess: an unclassified row the `1_0` fallback tagged for want of any evidence.
  const [guessed] = tagSourceBucket([{ title: '[Exiled-Destiny] Comic Party Revolution Complete', infoHash: hash, host: 'nyaa', seeders: null }])
  assert.deepEqual([guessed.fallbackLanguage, guessed.languageLabel, guessed.languageStated], [true, 'Non-English', undefined])
  const nyaa12 = { title: '[Exiled-Destiny] Comic Party Revolution Complete', infoHash: hash, host: 'nyaa', seeders: 7, category: '1_2' }
  const marked = { title, infoHash: hash, host: 'animetosho', seeders: null }
  const plain = { title: '[Exiled-Destiny] Comic Party Revolution Complete', infoHash: hash, host: 'animetosho', seeders: null }
  // Own `1_2` category on either side, in either order, unfolds the merged row.
  for (const [a, b] of [[guessed, nyaa12], [nyaa12, guessed]]) {
    const [row] = mergeByHash([a], [b])
    assert.equal(row.fallbackLanguage, undefined)
    assert.equal(row.languageLabel, undefined)
    assert.equal(row.category, '1_2')
  }
  // So does an explicit English marker on the other copy's title.
  for (const [a, b] of [[guessed, marked], [marked, guessed]]) {
    assert.equal(mergeByHash([a], [b])[0].fallbackLanguage, undefined)
  }
  // An untagged copy with no evidence is not English: the tag survives either order.
  for (const [a, b] of [[guessed, plain], [plain, guessed]]) {
    const [row] = mergeByHash([a], [b])
    assert.deepEqual([row.fallbackLanguage, row.languageLabel], [true, 'Non-English'])
  }
  // A positive non-English classification on any copy beats English evidence elsewhere.
  const raw14 = { title: '[Grp] Show Complete [Eng Sub]', infoHash: hash, host: 'nyaa', seeders: 1, category: '1_4', fallbackLanguage: true, languageLabel: 'RAW' }
  const markedAt = { title: '[Grp] Show Complete [Eng Sub]', infoHash: hash, host: 'animetosho', seeders: null }
  for (const [a, b] of [[raw14, markedAt], [markedAt, raw14]]) {
    const [row] = mergeByHash([a], [b])
    assert.deepEqual([row.fallbackLanguage, row.languageLabel], [true, 'RAW'])
  }
  // …and so does a title that names another language, even beside a `1_2` copy.
  const vostfr = { title: '[Grp] Show - 01 VOSTFR', infoHash: hash, host: 'torrentio', seeders: null, fallbackLanguage: true, languageLabel: 'French' }
  const nyaaPlain = { title: '[Grp] Show - 01', infoHash: hash, host: 'nyaa', seeders: 3, category: '1_2' }
  for (const [a, b] of [[vostfr, nyaaPlain], [nyaaPlain, vostfr]]) {
    const [row] = mergeByHash([a], [b])
    assert.deepEqual([row.fallbackLanguage, row.languageLabel], [true, 'French'])
  }
  // Untagged on both sides stays untagged — the merge never invents a fold.
  assert.equal(mergeByHash([nyaa12], [plain])[0].fallbackLanguage, undefined)
  // In `1_2`, a word of the show's name in a title is no foreign evidence either.
  const esp12 = { title: '[Golumpa] Tokyo ESP (Dual Audio) [BD 1080p]', infoHash: hash, host: 'nyaa', seeders: 4, category: '1_2' }
  const espGuess = { title: '[Golumpa] Tokyo ESP (Dual Audio) [BD 1080p]', infoHash: hash, host: 'animetosho', seeders: null, fallbackLanguage: true, languageLabel: 'Spanish' }
  for (const [a, b] of [[esp12, espGuess], [espGuess, esp12]]) {
    assert.equal(mergeByHash([a], [b])[0].fallbackLanguage, undefined)
  }
  // Nor is a French tag beside "Multi Subs", or English inside a sub list: the `1_2` copy's
  // own reading carries the merge.
  for (const t of [
    '[Trix] Hyouka (+ OVA) [Dual Audio] [Multi Subs] (BD 720p AV1) - VOSTFR',
    '[Kamigami] Perfect Blue [BD x264 720P AAC Sub(GB,BIG5,JP,EN)].mkv'
  ]) {
    const c12 = { title: t, infoHash: hash, host: 'nyaa', seeders: 4, category: '1_2' }
    const guess = { title: t, infoHash: hash, host: 'animetosho', seeders: null, fallbackLanguage: true, languageLabel: 'Non-English' }
    for (const [a, b] of [[c12, guess], [guess, c12]]) {
      assert.equal(mergeByHash([a], [b])[0].fallbackLanguage, undefined, t)
    }
    // A `1_3` copy of the same torrent is positive non-English evidence and still wins.
    const c13 = { ...c12, category: '1_3', fallbackLanguage: true, languageLabel: 'Non-English', languageStated: true }
    for (const [a, b] of [[c12, c13], [c13, c12]]) {
      assert.equal(mergeByHash([a], [b])[0].fallbackLanguage, true, t)
    }
  }
})
ok('mergeByHash: a stated non-English listing survives any duplicate', () => {
  // Review repro: the row alone stays folded on its listing/category, English marker in the
  // title notwithstanding. A duplicate copy — another host's, or the same listing's under
  // another guid — must not turn it English.
  const hash = 'b'.repeat(40)
  const title = '[Raws] Show - 01 (TBS 1280x720) [Eng Sub]'
  const [foreign] = tagSourceBucket([{ title, link: 'l1', guid: 'g1', infoHash: hash, host: 'nyaa', seeders: 1, category: '1_3' }])
  const [amv] = tagSourceBucket([{ title, link: 'l2', guid: 'g2', infoHash: hash, host: 'nyaa', seeders: 3, category: '1_1' }])
  const [raw] = tagSourceBucket([{ title, link: 'l5', guid: 'g5', infoHash: hash, host: 'nyaa', seeders: 3, category: '1_4' }])
  const at = { title, link: 'l3', guid: 'g3', infoHash: hash, host: 'animetosho', seeders: null }
  for (const stated of [foreign, amv, raw]) {
    assert.equal(stated.fallbackLanguage, true, stated.host + ' alone')
    assert.equal(stated.languageStated, true, stated.host + ' alone')
    for (const [a, b] of [[stated, at], [at, stated], [stated, { ...stated, guid: 'g4', link: 'l4' }]]) {
      const [row] = mergeByHash([a], [b])
      assert.equal(row.fallbackLanguage, true, `${a.host}+${b.host}`)
      assert.equal(row.languageLabel, stated.languageLabel)
      assert.equal(row.languageStated, true)
    }
  }
  // …and keeps that standing through a further merge with an English-marked copy.
  const twice = mergeByHash(mergeByHash([foreign], [at]), [{ ...at, guid: 'g6', host: 'torrentio' }])
  assert.equal(twice[0].fallbackLanguage, true)
  // The stated listing beats a guess too, and a `1_2` copy on Nyaa does not unfold it: stated
  // non-English on any copy wins, the conservative side of a conflict.
  const [guess] = tagSourceBucket([{ title: '[Raws] Show - 01 (TBS 1280x720)', link: 'l7', guid: 'g7', infoHash: hash, host: 'nyaa', seeders: 2 }])
  assert.equal(mergeByHash([guess], [foreign])[0].fallbackLanguage, true)
  assert.equal(mergeByHash([{ ...at, category: '1_2', host: 'nyaa' }], [foreign])[0].fallbackLanguage, true)
})

await okAsync('an English row found by the language fallback beats an unseeded raw', async () => {
  // Comic Party Revolution: the only English release was reached through `1_0`, labelled
  // "Non-English" by the bucket, and lost to a raw nobody seeds.
  const target = tgt({
    nextEpisode: 1,
    latestAired: 13,
    episodes: 13,
    format: 'TV',
    titles: ['Comic Party Revolution'],
    searchQueries: ['Comic Party Revolution']
  })
  const pool = tagSourceBucket([
    nyaa({
      title: '[l33t-raws] Comic Party Revolution 01-13 Complete (DVD 480p)',
      infoHash: '4'.repeat(40),
      seeders: 0,
      trusted: false,
      size: '3.9 GiB',
      host: 'nyaa',
      kind: 'torrent',
      category: '1_4'
    }),
    nyaa({
      title: '[Exiled-Destiny] Comic Party: Revolution Complete (Dual Audio)',
      infoHash: '44edfc7247d8aadd112734fcd79682473a6c109e',
      seeders: 7,
      trusted: false,
      size: '4.3 GiB',
      host: 'nyaa',
      kind: 'torrent',
      category: '1_2'
    })
  ])
  const pick = await pickAcceptableRelease(pool, target, settings({ allowUntrustedDownloads: true }), {})
  assert.equal(pick.ok, true)
  assert.equal(pick.item?.infoHash, '44edfc7247d8aadd112734fcd79682473a6c109e')
  assert.ok(!pick.item?.fallbackLanguage)
})

await okAsync('an English label from the bucket fix never lifts an identity veto', async () => {
  // The language fix only moves rows between the English and fallback passes. Every one of
  // these is English by category and title — and still the wrong release.
  const target = tgt({
    nextEpisode: 1,
    latestAired: 1,
    episodes: 13,
    format: 'TV',
    year: 2003,
    titles: ['Comic Party Revolution'],
    searchQueries: ['Comic Party Revolution']
  })
  const cfg = settings({ allowUntrustedDownloads: true })
  const wrong = [
    ['wrong work', '[Exiled-Destiny] Comic Party Revelation - 01 (Dual Audio)'],
    ['sibling season', '[Exiled-Destiny] Comic Party Revolution Season 2 - 01 (Dual Audio)'],
    ['wrong episode', '[Exiled-Destiny] Comic Party Revolution - 05 (Dual Audio)'],
    ['movie for TV', '[Exiled-Destiny] Comic Party Revolution The Movie (Dual Audio)'],
    ['OVA for TV', '[Exiled-Destiny] Comic Party Revolution - OVA 01 (Dual Audio)'],
    ['remake', '[Exiled-Destiny] Comic Party Revolution (2024) - 01 (Dual Audio)']
  ]
  for (const [why, title] of wrong) {
    const pool = tagSourceBucket([nyaa({ title, infoHash: '9'.repeat(40), seeders: 50, size: '300 MiB', category: '1_2', host: 'nyaa', kind: 'torrent' })])
    assert.ok(!pool[0].fallbackLanguage, `${why}: precondition — the row is English`)
    const pick = await pickAcceptableRelease(pool, target, cfg, {})
    assert.equal(pick.ok, false, `${why} must stay rejected: ${title}`)
  }
  // Non-vacuous: the right episode under the same name, group and category is taken.
  const right = tagSourceBucket([nyaa({ title: '[Exiled-Destiny] Comic Party Revolution - 01 (Dual Audio)', infoHash: '8'.repeat(40), seeders: 50, size: '300 MiB', category: '1_2', host: 'nyaa', kind: 'torrent' })])
  const control = await pickAcceptableRelease(right, target, cfg, {})
  assert.equal(control.ok, true)
  assert.ok(!control.item?.fallbackLanguage)
})

await okAsync('foreign-only matches resolve; AutoGrab takes them when English is empty', async () => {
  const target = tgt({
    nextEpisode: 1,
    latestAired: 1,
    titles: ['Crazy Monkey'],
    searchQueries: ['Crazy Monkey']
  })
  const foreign = {
    title: '[SubITA] Crazy Monkey - 01 [1080p][ITA]',
    link: 'magnet:?xt=urn:btih:deadbeef',
    guid: 'deadbeef',
    infoHash: 'deadbeef',
    seeders: 1,
    trusted: false,
    kind: 'torrent',
    host: 'nyaa',
    fallbackLanguage: true,
    languageLabel: 'Italian'
  }
  const englishNoise = {
    title: '[SubsPlease] Completely Unrelated Show - 01 (1080p)',
    link: 'magnet:?xt=urn:btih:cafebabe',
    guid: 'cafebabe',
    infoHash: 'cafebabe',
    seeders: 50,
    trusted: true,
    kind: 'torrent',
    host: 'nyaa'
  }
  const matches = await listForeignMatches([foreign, englishNoise], target)
  assert.equal(matches.length, 1)
  assert.equal(matches[0].languageLabel, 'Italian')
  // No English hit for this target → language gate relaxes and the Italian row wins.
  const pick = await pickAcceptableRelease(
    [foreign, englishNoise],
    target,
    settings({ allowUntrustedDownloads: true }),
    {}
  )
  assert.equal(pick.ok, true)
  assert.equal(pick.item?.infoHash, 'deadbeef')
})

await okAsync('English still beats language-fallback when both resolve', async () => {
  const target = tgt({
    nextEpisode: 1,
    latestAired: 1,
    titles: ['Crazy Monkey'],
    searchQueries: ['Crazy Monkey']
  })
  const foreign = {
    title: '[SubITA] Crazy Monkey - 01 [1080p][ITA]',
    link: 'magnet:?xt=urn:btih:deadbeef',
    guid: 'deadbeef',
    infoHash: 'deadbeef',
    seeders: 20,
    trusted: false,
    kind: 'torrent',
    host: 'nyaa',
    fallbackLanguage: true,
    languageLabel: 'Italian'
  }
  const english = {
    title: '[SubsPlease] Crazy Monkey - 01 (1080p)',
    link: 'magnet:?xt=urn:btih:cafebabe',
    guid: 'cafebabe',
    infoHash: 'cafebabe',
    seeders: 5,
    trusted: true,
    kind: 'torrent',
    host: 'nyaa'
  }
  const pick = await pickAcceptableRelease(
    [foreign, english],
    target,
    settings({ allowUntrustedDownloads: true }),
    {}
  )
  assert.equal(pick.ok, true)
  assert.equal(pick.item?.infoHash, 'cafebabe')
})

console.log('sort engine defaults')
ok('the shipped ranking weighs file size, with no preset to supply it', () => {
  // This is the whole risk of removing the presets. `sizeEfficiency` used to be 0 in the
  // defaults and 14 in the "Balanced" preset, and because nothing ever set `preset`, every
  // install ran 14. Deleting the presets without moving that number here would have shipped
  // the old "High quality" behaviour to everyone silently — no error, just a different
  // ranking on every size-sensitive show.
  for (const raw of [undefined, {}, { mode: 'simple' }, { mode: 'advanced' }]) {
    assert.equal(normalizeSortEngine(raw).weights.sizeEfficiency, 14, `default for ${JSON.stringify(raw)}`)
  }
  // The capability the preset used to provide is still one field away.
  assert.equal(normalizeSortEngine({ mode: 'advanced', weights: { sizeEfficiency: 0 } }).weights.sizeEfficiency, 0)
  assert.ok(EDITABLE_ADVANCED_WEIGHTS.includes('sizeEfficiency'), 'and it is reachable in the settings UI')
  // A settings file saved before the collapse still carries `preset`. It must be inert,
  // not resurrect the old behaviour.
  assert.equal(normalizeSortEngine({ mode: 'simple', preset: 'quality' }).weights.sizeEfficiency, 14)
  assert.ok(!('preset' in normalizeSortEngine({ mode: 'simple', preset: 'quality' })))
})
ok('every editable weight has a default the settings form can render', () => {
  // The advanced-weights form falls back to `DEFAULT_SEASONAL.sortEngine.weights[key]`, so a
  // key that is editable but missing there renders as an empty number box while the engine
  // quietly runs a different value. Adding `sizeEfficiency` to the editable list without
  // adding it here would have done exactly that.
  const missing = EDITABLE_ADVANCED_WEIGHTS.filter((k) => DEFAULT_SEASONAL.sortEngine.weights[k] === undefined)
  assert.deepEqual(missing, [], `editable weights with no settings default: ${missing.join(', ')}`)
  /**
   * The number in the box must be the number the ranking uses.
   *
   * These drifted for as long as simple mode has existed: `DEFAULT_SEASONAL` was written by
   * hand with the unscaled factor templates (seadexBest 200, codec 40) while
   * `weightsFromSimpleOrder` scales each by its position, so the engine ran 180 and 24. The
   * form falls back to this object, so it displayed values the ranking was not using.
   *
   * `DEFAULT_SEASONAL.sortEngine` is now `defaultSortEngine()`, so they agree by
   * construction. This assertion is what stops anyone hand-editing them apart again.
   */
  for (const k of EDITABLE_ADVANCED_WEIGHTS) {
    const shown = DEFAULT_SEASONAL.sortEngine.weights[k]
    assert.ok(Number.isFinite(Number(shown)), `${k}: settings default is not a number`)
    assert.equal(shown, normalizeSortEngine({ mode: 'advanced' }).weights[k], `${k}: the settings form would show a number the engine does not use`)
  }
})
ok('every editable weight has a default the settings input can fall back to', () => {
  // The settings row renders `weights[key] ?? DEFAULT_SEASONAL.sortEngine.weights[key]`, so a
  // key that is editable but absent from the defaults shows an empty number box. Adding
  // `sizeEfficiency` to the editable list without adding it here did exactly that.
  for (const key of EDITABLE_ADVANCED_WEIGHTS) {
    assert.equal(
      typeof DEFAULT_SEASONAL.sortEngine.weights[key], 'number',
      `${key} is editable but has no DEFAULT_SEASONAL.sortEngine.weights entry`
    )
  }
  // …and the two sources of truth must not drift apart on the value either.
  assert.equal(DEFAULT_SEASONAL.sortEngine.weights.sizeEfficiency, normalizeSortEngine(undefined).weights.sizeEfficiency)
})

console.log('best-release badge')
ok('a curated row loses its stale badge instead of keeping a second one', () => {
  // The bug this replaced: the component skipped SeaDex rows with a bare `continue`, so a
  // SeaDex row already crowned by `judgeModalResults` kept `type: 'best'` while a second row
  // was crowned too. Two Best Release badges, on 16 of 30 shows measured.
  const rows = [
    { title: 'curated', seadex: true, type: 'best' },
    { title: 'best match', type: 'alt' },
    { title: 'third', type: 'alt' }
  ]
  crownBestRelease(rows)
  assert.equal(rows.filter((r) => r.type === 'best').length, 1, 'exactly one badge')
  assert.equal(rows[0].type, 'alt', 'the curated row gives the badge up')
  assert.equal(rows[1].title, 'best match', 'the badge lands on the top non-curated row')
})
ok('packs are crownable — only curated rows are skipped', () => {
  // Deliberately changed. The old rule skipped `type === 'batch'`, which nothing ever set,
  // so it was dead; wiring batch detection up would have made two thirds of all rows
  // ineligible for the badge. The comparator ranks a pack equally with a single episode on
  // purpose, because only the wanted episode's files are downloaded out of one.
  const rows = [
    { title: 'pack', batch: true },
    { title: 'single' }
  ]
  crownBestRelease(rows)
  assert.equal(rows[0].type, 'best', 'the top row wins the badge even though it is a pack')
  assert.equal(rows.filter((r) => r.type === 'best').length, 1)

  // A curated pack still stands aside and drops a stale badge.
  const curatedPack = [{ title: 'pack', batch: true, seadex: true, type: 'best' }, { title: 'single' }]
  crownBestRelease(curatedPack)
  assert.equal(curatedPack[0].type, 'alt')
  assert.equal(curatedPack[1].type, 'best')
})
ok('a list of only curated rows crowns nothing rather than crowning a curated row', () => {
  const rows = [{ title: 'a', seadex: true, type: 'best' }, { title: 'b', seadex: true, type: 'alt' }]
  crownBestRelease(rows)
  assert.equal(rows.filter((r) => r.type === 'best').length, 0)
})

console.log('fansub tier')
ok('a real fansub release reaches the head of a pool of re-encodes', () => {
  // The case this exists for: a handful of fansub episodes against dozens of re-encodes of
  // the same source. On score alone the fansub is buried — it is rarely the best-scoring
  // row, and the pool is full of near-identical rips that outrank it.
  //
  // The rips and the fansub row deliberately have the *same* shape — untagged 1080p at the
  // same size band, which is what a simulcast pool actually looks like. Give the fansub row
  // a codec token the rips lack and the control below stops testing anything: section 6's
  // profile fill would promote it for being a different kind, and the run with the fansub
  // section disabled would show it anyway.
  const rip = (i) => ({
    title: `[Erai-raws] Show - 04 [1080p]`,
    parseObject: { release_group: `Ripper${i}` },
    seeders: 500 - i,
    size: 1400 * 1000 * 1000
  })
  const pool = [
    ...Array.from({ length: 20 }, (_, i) => rip(i)),
    // Real fansub group from the generated list, ranked last on every axis.
    { title: '[Commie] Show - 04 [1080p]', parseObject: { release_group: 'Commie' }, seeders: 1, size: 1300 * 1000 * 1000 }
  ]
  const head = arrangeLadder(pool, { topN: 10 }).slice(0, 10)
  assert.ok(head.some((r) => r.parseObject.release_group === 'Commie'), 'the fansub release is shown')

  // Non-vacuous: with the section disabled it stays buried, which is the old behaviour. The ripper roles are off too: Commie
  // is the pool's only known group, so it would take the simulcast role there instead.
  const without = arrangeLadder(pool, { topN: 10, fansubSlots: 0, ripperSlots: 0 }).slice(0, 10)
  assert.ok(!without.some((r) => r.parseObject.release_group === 'Commie'))
})
ok('the fansub list knows groups from re-encoders', () => {
  // The distinction the slot depends on. fansubdb lists translation groups; Erai-raws,
  // SubsPlease and ASW re-mux a streaming service's subtitles and are not fansubs — if they
  // were listed, the reserved slot would go to the rows that already dominate the pool.
  for (const g of ['Commie', 'Vodes', 'MTBB', 'MiniMTBB', 'UTW', 'Doki']) {
    assert.ok(isFansubGroup(g), `${g} should be a known fansub`)
  }
  for (const g of ['Erai-raws', 'SubsPlease', 'ASW', 'Judas', 'EMBER']) {
    assert.ok(!isFansubGroup(g), `${g} is a re-encoder, not a fansub`)
  }
  // Release titles capitalise and punctuate inconsistently.
  assert.ok(isFansubGroup('COMMIE') && isFansubGroup('kaleido subs'))
  assert.ok(!isFansubGroup('') && !isFansubGroup(undefined))
})

ok('the show mapping survives fansubdb\'s free-text title annotations', () => {
  // fansubdb appends unparenthesised annotations that AniList titles never carry —
  // "Nichijou TV", "Hunter x Hunter 2011 Series remake", "Kimetsu no Yaiba Aniplex Saturday
  // Night Block". Exact folding missed all three despite every one being in the archive.
  for (const title of ['Nichijou', 'Hunter x Hunter (2011)', 'Kimetsu no Yaiba']) {
    assert.ok(fansubGroupsForShow([title]).length, `${title} should resolve to its groups`)
  }
  // Exact entries still win over the prefix fallback.
  assert.deepEqual(fansubGroupsForShow(['Steins;Gate']), ['Commie', 'Steins;Sub'])
  // Any of the show's titles may be the one fansubdb listed it under.
  assert.ok(fansubGroupsForShow([null, '', 'Mushoku Tensei: Isekai Ittara Honki Dasu']).length)
  assert.deepEqual(fansubGroupsForShow(['Totally Not A Real Show 9999']), [])
  assert.deepEqual(fansubGroupsForShow([]), [])
  /**
   * The floor on the prefix fallback. Without it a short title matches whatever happens to
   * start the same way — this asserts the guard rather than the absence of data, so it fails
   * if the floor is ever dropped.
   */
  assert.ok('air'.length < 8 && fansubGroupsForShow(['Air']).length === 0)
})

await okAsync('a failed refresh keeps the committed fansub list', async () => {
  const realFetch = globalThis.fetch
  // There is no remote by default (the GitHub repo was taken down); the optional source path
  // is what this exercises, so configure one for the duration.
  setFansubSourceUrl('https://fansub-source.test/fansubGroups.json')
  try {
    // Non-vacuous half: a *good* refresh really does change the set, so the fallback
    // assertions below are testing the fallback and not an inert code path.
    resetFansubGroupsForTest()
    assert.ok(!isFansubGroup('TotallyNewGroup'))
    let refreshOptions = null
    globalThis.fetch = async (_url, options) => {
      refreshOptions = options
      return {
        ok: true,
        json: async () => ({ groups: ['Commie', 'TotallyNewGroup'], shows: {} })
      }
    }
    const fresh = await ensureFansubGroups({ force: true })
    assert.equal(fresh.source, 'network')
    assert.ok(refreshOptions?.signal instanceof AbortSignal, 'the sweep refresh has a bounded abort signal')
    assert.ok(isFansubGroup('TotallyNewGroup'), 'a successful refresh replaces the set')
    assert.ok(isFansubGroup('MiniMTBB'), 'local extras survive a refresh that never listed them')

    // Every way the network can fail must leave the committed list in force. An empty tier
    // does not announce itself — it silently turns the reserved slot off.
    for (const [label, stub] of [
      ['throws', async () => { throw new Error('offline') }],
      ['404', async () => ({ ok: false, status: 404 })],
      ['malformed', async () => ({ ok: true, json: async () => ({}) })],
      ['empty groups', async () => ({ ok: true, json: async () => ({ groups: [] }) })],
      // A captive portal answering 200 with an HTML login page.
      ['not json', async () => ({ ok: true, json: async () => { throw new Error('bad json') } })]
    ]) {
      resetFansubGroupsForTest()
      globalThis.fetch = stub
      const res = await ensureFansubGroups({ force: true })
      assert.equal(res.source, 'seed', `${label} should fall back to the committed list`)
      assert.ok(isFansubGroup('Commie'), `${label} must not empty the tier`)
      assert.ok(!isFansubGroup('TotallyNewGroup'), `${label} must not install a bad payload`)
      assert.ok(fansubGroupsForShow(['Steins;Gate']).length, `${label} keeps the show mapping`)
    }
    /**
     * A previously-stored good copy outranks the seed on the failure path — it is strictly
     * fresher, and discarding it would throw away the last successful refresh every time the
     * network blinked. This is the branch the seed assertions above cannot see, because
     * `resetFansubGroupsForTest` clears the store precisely so they reach the seed.
     */
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({ groups: ['Commie', 'StoredGroup'], shows: {} })
    })
    await ensureFansubGroups({ force: true })
    globalThis.fetch = async () => { throw new Error('offline') }
    const cached = await ensureFansubGroups({ force: true })
    assert.equal(cached.source, 'cache')
    assert.ok(isFansubGroup('StoredGroup'), 'the last good refresh survives a later failure')

    // A stale disk copy should trigger one bounded refresh attempt, then use an in-memory
    // cooldown. Otherwise every sweep can block on the same offline endpoint.
    resetFansubGroupsForTest()
    localStorage.setItem('seasonalFansubGroups', JSON.stringify({
      payload: { groups: ['Commie', 'StoredGroup'], shows: {} },
      fetchedAt: Date.now() - (8 * 24 * 60 * 60 * 1000)
    }))
    let failedRefreshes = 0
    globalThis.fetch = async () => {
      failedRefreshes++
      throw new Error('offline')
    }
    const staleFallback = await ensureFansubGroups()
    const cooldownFallback = await ensureFansubGroups()
    assert.equal(staleFallback.source, 'cache')
    assert.equal(cooldownFallback.source, 'memory')
    assert.equal(failedRefreshes, 1, 'a failed refresh is attempted only once per in-memory TTL')
  } finally {
    globalThis.fetch = realFetch
    setFansubSourceUrl('')
    resetFansubGroupsForTest()
  }
})

await okAsync('the targeted follow-up asks for the groups that subbed this show', async () => {
  const { fetchFansubFollowUp } = await import('./cascadeSearch.js')
  const { SEASONAL } = await import('@/modules/bridge.js')
  const realSearch = SEASONAL.searchNyaa
  /** @type {string[]} */
  const asked = []
  try {
    SEASONAL.searchNyaa = async (q) => {
      asked.push(q)
      return { ok: true, items: [nyaa({ title: '[Commie] Steins;Gate - 04 [1080p]', infoHash: 'ff', seeders: 3 })] }
    }
    const target = tgt({ nextEpisode: 4, titles: ['Steins;Gate'], displayTitle: 'Steins;Gate' })
    const modalTarget = { ...target, groupScope: 'modal' }

    /**
     * The search modal, owner rule C2: one targeted query per known group whose release of the
     * episode is missing. A pool that already carries Commie's episode 4 spends no request on
     * Commie, but Steins;Sub's episode 4 is still missing, so Steins;Sub alone is asked for.
     */
    const partial = await fetchFansubFollowUp(
      [nyaa({ title: '[Commie] Steins;Gate - 04 [1080p]', infoHash: 'aa', seeders: 9 })],
      modalTarget, {}
    )
    assert.deepEqual(partial.specs.map((s) => s.groups), [['Steins;Sub']])
    assert.deepEqual(asked, ['"Steins;Gate" "Steins;Sub"'], 'only the group whose episode is missing is asked for')
    // Every known group's episode already in the pool: no request at all.
    asked.length = 0
    const filled = await fetchFansubFollowUp([
      nyaa({ title: '[Commie] Steins;Gate - 04 [1080p]', infoHash: 'aa', seeders: 9 }),
      nyaa({ title: '[Steins;Sub] Steins;Gate - 04 [720p]', infoHash: 'ab', seeders: 2 })
    ], modalTarget, {})
    assert.equal(filled.skipped, 'tier_filled')
    assert.equal(asked.length, 0, 'no query issued when every known group is present')

    /**
     * AutoGrab (any target that is not the modal's) asks the same per-group questions: one pool for both pickers, every
     * discovery method of both (owner, 2026-10-31). Commie's episode 4 in hand, Steins;Sub's is still asked for.
     */
    asked.length = 0
    const autograbPartial = await fetchFansubFollowUp(
      [nyaa({ title: '[Commie] Steins;Gate - 04 [1080p]', infoHash: 'aa', seeders: 9 })],
      { ...target, groupScope: 'autograb' }, {}
    )
    assert.deepEqual(autograbPartial.specs.map((s) => s.groups), [['Steins;Sub']])
    assert.deepEqual(asked, ['"Steins;Gate" "Steins;Sub"'], 'AutoGrab asks what the modal asks')

    // The case it exists for: only re-encodes came back, so nobody asked for the fansub.
    asked.length = 0
    const pool = [nyaa({ title: '[Erai-raws] Steins;Gate - 04 [1080p]', infoHash: 'bb', seeders: 90 })]
    const res = await fetchFansubFollowUp(pool, target, {})
    assert.equal(asked.length, 2, 'one query per group: one alternation, one phrase pass for the unquotable name')
    assert.ok(res.items.length && res.specs.length)
    /**
     * Both archived groups are asked for, in the two shapes nyaa accepts. `Steins;Sub`
     * cannot ride the alternation — measured live, `(Commie|Steins;Sub)` returns 75
     * *unrelated* rows rather than none — so it gets an AND'd phrase pair of its own, which
     * returns 75 rows all genuinely from that group.
     */
    assert.deepEqual(fansubGroupsForShow(['Steins;Gate']), ['Commie', 'Steins;Sub'])
    assert.deepEqual(res.specs.flatMap((s) => s.groups), ['Commie', 'Steins;Sub'])
    assert.equal(asked[0], '("Steins;Gate") (Commie)')
    assert.equal(asked[1], '"Steins;Gate" "Steins;Sub"')
    // Shape matters more than content — a quoted phrase alone returns nothing, and a quote
    // inside the parenthesised alternation breaks the parse outright.
    assert.match(asked[0], /^\("[^"]+"\) \([^"]+\)$/)
    assert.ok(!/[("|)]/.test(asked[1].replace(/"/g, '')), 'the phrase pair carries no group syntax')

    // A show fansubdb does not list gets no query rather than a guessed one.
    asked.length = 0
    const unknown = await fetchFansubFollowUp(pool, tgt({ nextEpisode: 4, titles: ['Totally Not A Real Show 9999'] }), {})
    assert.equal(unknown.skipped, 'no_known_groups')
    assert.equal(asked.length, 0)

    // A failing host degrades to "no extra rows", never to a thrown search.
    asked.length = 0
    SEASONAL.searchNyaa = async () => { throw new Error('nyaa down') }
    const failed = await fetchFansubFollowUp(pool, target, {})
    assert.deepEqual(failed.items, [])
    assert.ok(failed.specs.length, 'the attempt is still reported so the wave is visible')
  } finally {
    SEASONAL.searchNyaa = realSearch
  }
})

await okAsync('no known fansub group is dropped for being awkward to quote', async () => {
  const { fansubFollowUpQueries } = await import('./cascadeSearch.js')

  // 76 of 790 archived groups cannot ride an alternation, and on 68 shows *every* group is
  // such a name. Filtering them out meant those shows got no follow-up at all.
  const specs = fansubFollowUpQueries('Some Show', ['Commie', 'Steins;Sub', '/a/nonymous'])
  assert.deepEqual(specs.flatMap((s) => s.groups), ['Commie', 'Steins;Sub', '/a/nonymous'])
  assert.equal(specs[0].q, '("Some Show") (Commie)')

  // A show whose only group is unquotable still gets asked for.
  const onlyUnsafe = fansubFollowUpQueries('Some Show', ['Steins;Sub'])
  assert.equal(onlyUnsafe.length, 1)
  assert.equal(onlyUnsafe[0].q, '"Some Show" "Steins;Sub"')

  // Hyphens stay in the alternation — they sit inside the token, so `Vodes` reaches
  // `Vodes-Raws` by prefix and `Kaleido-subs` needs no special handling.
  assert.equal(
    fansubFollowUpQueries('X', ['Kaleido-subs', 'Tortoise-Commie'])[0].q,
    '("X") (Kaleido-subs|Tortoise-Commie)'
  )

  // Scrape artefacts are not worth a request of their own — a one-word phrase degrades into
  // a prefix search, so `:v` would match on its initial letters and return noise.
  assert.deepEqual(fansubFollowUpQueries('X', [':v']), [])

  // Nothing a caller passes may inject query syntax into either shape.
  const nasty = fansubFollowUpQueries('Some ("Show") | X', ['Commie'])
  assert.equal(nasty[0].q, '("Some Show X") (Commie)')
  assert.equal((nasty[0].q.match(/"/g) || []).length, 2)

  // The cap is above the archive's busiest show (10), so it never silently truncates.
  const many = fansubFollowUpQueries('X', Array.from({ length: 10 }, (_, i) => `G${i}`))
  assert.equal(many[0].groups.length, 10)

  // Unquotable names used to be capped at 2 phrase queries — shows whose *entire* fansub
  // list was awkward then silently lost most of it. Ask for each of them, same spirit as
  // the safe-alternation cap above.
  const manyUnsafe = fansubFollowUpQueries(
    'X',
    Array.from({ length: 6 }, (_, i) => `Group;${i}`)
  )
  assert.equal(manyUnsafe.length, 6)
  assert.deepEqual(manyUnsafe.map((s) => s.groups[0]), ['Group;0', 'Group;1', 'Group;2', 'Group;3', 'Group;4', 'Group;5'])
})

ok('a refresh payload is validated before it can replace the list', () => {
  assert.ok(isValidFansubPayload({ groups: ['Commie'] }))
  assert.ok(isValidFansubPayload({ groups: ['Commie'], shows: { x: ['Commie'] } }))
  for (const bad of [null, undefined, {}, [], 'text', { groups: [] }, { groups: 'Commie' }, { groups: [''] }, { groups: [1] }, { groups: ['Commie'], shows: [] }]) {
    assert.ok(!isValidFansubPayload(bad), `${JSON.stringify(bad)} must be rejected`)
  }
})

console.log('download-size preference (unattended paths only)')
await okAsync('each size band steers AutoGrab to a different release', async () => {
  const { pickAcceptableRelease } = await import('./pick.js')
  const MB = 1000 * 1000
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'] })
  // One release per band, deliberately in the *opposite* order of quality so the preference
  // has to overcome the score rather than agree with it.
  const items = [
    nyaa({ title: '[Huge] Some Show - 04 [BD 1080p FLAC]', infoHash: 'aa', seeders: 10, size: 9000 * MB }),
    nyaa({ title: '[StdEnc] Some Show - 04 [1080p]', infoHash: 'bb', seeders: 20, size: 1400 * MB }),
    nyaa({ title: '[Mini] Some Show - 04 [1080p HEVC]', infoHash: 'cc', seeders: 30, size: 450 * MB }),
    nyaa({ title: '[Tiny] Some Show - 04 [1080p x265]', infoHash: 'dd', seeders: 40, size: 250 * MB })
  ]
  const pickFor = async (band) => {
    const res = await pickAcceptableRelease(items, target, settings({ autoGrabSize: band }), {})
    assert.equal(res.ok, true, `band ${band || '(none)'} picked nothing`)
    return res.item.title
  }
  assert.ok((await pickFor('huge')).startsWith('[Huge]'))
  assert.ok((await pickFor('standard')).startsWith('[StdEnc]'))
  assert.ok((await pickFor('mini')).startsWith('[Mini]'))
  assert.ok((await pickFor('tiny')).startsWith('[Tiny]'))

  // Non-vacuous: the four answers are genuinely different, so the preference is doing the
  // steering rather than the score happening to agree.
  const all = new Set([await pickFor('huge'), await pickFor('standard'), await pickFor('mini'), await pickFor('tiny')])
  assert.equal(all.size, 4)

  // Shipped default prefers standard so unattended grabs skip huge remuxes.
  const shipped = await pickAcceptableRelease(
    items,
    target,
    settings({ autoGrabSize: DEFAULT_SEASONAL.autoGrabSize }),
    {}
  )
  assert.equal(DEFAULT_SEASONAL.autoGrabSize, 'standard')
  assert.ok(shipped.item.title.startsWith('[StdEnc]'), `default steered to standard, got ${shipped.item.title}`)
  // Explicit empty still means no size steering.
  const empty = await pickAcceptableRelease(items, target, settings({ autoGrabSize: '' }), {})
  assert.equal(empty.ok, true)
  assert.notEqual(empty.item.title, shipped.item.title, 'empty preference must not steer like the default')

  /**
   * The same four bands over *packs*, which is where the preference was actually dead.
   *
   * Every case above names an episode ("- 04"), and that is exactly why this class of bug
   * survived the suite: `pick` overwrites `episodeNumber` with the target's resolved episode
   * before building the candidate, so a pack's "01-10" span becomes the single "3" and
   * `episodesCovered` collapses to 1. A single episode is unaffected — it was already 1 —
   * so four green assertions sat directly on top of a preference that did nothing for packs.
   *
   * Measured live on Hellsing Ultimate: all five surviving rows spanned 0.71–6.35 GB/ep, all
   * five collapsed to one episode, all five banded `huge`, the gate tied them, and raw score
   * handed over the largest release for every preference including `tiny`.
   */
  const packTarget = tgt({ nextEpisode: 3, latestAired: 10, titles: ['Some Show'] })
  // No episode token anywhere — a whole-series rip, the shape that broke. Seeders run
  // opposite to size so the raw score fights the preference rather than agreeing with it.
  const packs = [
    nyaa({ title: '[Huge] Some Show [BD 1080p FLAC]', infoHash: 'p1', seeders: 90, size: 70000 * MB }),
    // 1400 MB/episode across ten — inside the 1500 MB standard ceiling, not on it.
    nyaa({ title: '[StdEnc] Some Show [BD 1080p]', infoHash: 'p2', seeders: 40, size: 14000 * MB }),
    nyaa({ title: '[Mini] Some Show [BD 1080p HEVC]', infoHash: 'p3', seeders: 20, size: 4500 * MB }),
    nyaa({ title: '[Tiny] Some Show [BD 1080p x265]', infoHash: 'p4', seeders: 10, size: 2500 * MB })
  ]
  const packPick = async (band) => {
    const res = await pickAcceptableRelease(packs, packTarget, settings({ autoGrabSize: band }), {})
    assert.equal(res.ok, true, `pack band ${band} picked nothing`)
    return res.item.title
  }
  assert.ok((await packPick('huge')).startsWith('[Huge]'), `huge → ${await packPick('huge')}`)
  assert.ok((await packPick('standard')).startsWith('[StdEnc]'), `standard → ${await packPick('standard')}`)
  assert.ok((await packPick('mini')).startsWith('[Mini]'), `mini → ${await packPick('mini')}`)
  assert.ok((await packPick('tiny')).startsWith('[Tiny]'), `tiny → ${await packPick('tiny')}`)
  // Non-vacuous in the direction that actually failed: with the span collapsed every pack
  // banded `huge`, so `tiny` and `huge` returned the *same* row. They must not.
  assert.notEqual(await packPick('tiny'), await packPick('huge'))

  // Context-menu path: untrusted allowed, size preference still applies.
  const untrustedStd = nyaa({ title: '[UStd] Some Show - 04 [1080p]', infoHash: 'ee', seeders: 50, size: 1400 * MB, trusted: false })
  const untrustedHuge = nyaa({ title: '[UHuge] Some Show - 04 [BD 1080p FLAC]', infoHash: 'ff', seeders: 60, size: 9000 * MB, trusted: false })
  const manualTarget = { ...target, airing: true, userInitiated: true }
  const manualPick = await pickAcceptableRelease(
    [untrustedHuge, untrustedStd],
    manualTarget,
    settings({ autoGrabSize: 'standard', allowUntrustedDownloads: false }),
    {}
  )
  assert.equal(manualPick.ok, true)
  assert.ok(manualPick.item.title.startsWith('[UStd]'), `manual+size should prefer standard untrusted, got ${manualPick.item?.title}`)
})

await okAsync('AutoGrab takes the sort-engine winner, not a fansub ladder slot', async () => {
  // The modal rearranges its head so a person can reach a fansub from the first screen.
  // AutoGrab used to consume that layout and download Commie because section 3 claimed
  // first, while Erai-raws outscored it on every axis the list already showed.
  const MB = 1000 * 1000
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'] })
  const items = [
    nyaa({ title: '[Erai-raws] Some Show - 04 [1080p]', infoHash: 'r1', seeders: 900, size: 1400 * MB }),
    nyaa({ title: '[Commie] Some Show - 04 [1080p]', infoHash: 'f1', seeders: 40, size: 1300 * MB }),
    nyaa({ title: '[Other] Some Show - 04 [1080p]', infoHash: 'o1', seeders: 400, size: 1350 * MB })
  ]
  const res = await pickAcceptableRelease(items, target, settings({ autoGrabSize: 'standard' }), {})
  assert.equal(res.ok, true)
  assert.ok(res.item.title.startsWith('[Erai-raws]'), `sort winner should decide, got ${res.item.title}`)
})

await okAsync('the same torrent found twice is one pick', async () => {
  // Death Note Nyaa 1193069 arrived as or_bare and or_pack, identical hash and score.
  const GiB = 1024 ** 3
  const target = tgt({ nextEpisode: 1, latestAired: 37, titles: ['Death Note'] })
  const hash = '263611b70841a768436e71e6e05c6faa1e78ff29'
  const body = {
    title: 'Death Note [BDRip 1080p][HEVC x265 10bit][Dual-Audio]',
    infoHash: hash,
    seeders: 202,
    size: 5.7 * GiB,
    isBatch: true,
    host: 'nyaa',
    link: 'https://nyaa.si/download/1193069.torrent',
    guid: 'https://nyaa.si/view/1193069'
  }
  const res = await pickAcceptableRelease(
    [
      { ...body, queryRoles: ['or_bare'] },
      { ...body, queryRoles: ['or_pack'] }
    ],
    target,
    settings({ allowUntrustedDownloads: true, autoGrabSize: 'standard' }),
    {}
  )
  assert.equal(res.ok, true)
  assert.equal(res.item.infoHash, hash)
  assert.equal(res.pick.ranked.filter((r) => r.title === body.title).length, 1)
})

await okAsync('default size refuses a huge fansub pack in favour of an in-band encode', async () => {
  // Attack on Titan: MTBB's 98 GiB pack claimed the fansub slot while MiniMTBB sat in
  // band and outscored it. The shipped default is `standard`; a ceiling that high is
  // exactly what autoGrabSize is for.
  const GiB = 1024 ** 3
  const target = tgt({ nextEpisode: 1, latestAired: 25, titles: ['Some Show'] })
  const res = await pickAcceptableRelease(
    [
      nyaa({
        title: '[MTBB] Some Show (BD 1080p FLAC)',
        infoHash: 'mtbb',
        seeders: 80,
        size: 98 * GiB,
        isBatch: true
      }),
      nyaa({
        title: '[MiniMTBB] Some Show (BD 1080p HEVC)',
        infoHash: 'mini',
        seeders: 40,
        size: 5.7 * GiB,
        isBatch: true
      })
    ],
    target,
    settings({ autoGrabSize: DEFAULT_SEASONAL.autoGrabSize, allowUntrustedDownloads: true }),
    {}
  )
  assert.equal(res.ok, true)
  assert.ok(res.item.title.startsWith('[MiniMTBB]'), `default size should take MiniMTBB, got ${res.item.title}`)
})

await okAsync('an empty or wrong-episode pool is not reported as above the size ceiling', async () => {
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'] })
  for (const pool of [[], [nyaa({ title: '[Group] Some Show - 05 [1080p]', seeders: 30, size: 9000 * 1000 * 1000 })]]) {
    const result = await pickAcceptableRelease(pool, target, settings({ autoGrabSize: 'mini' }), {})
    assert.equal(result.ok, false)
    assert.notEqual(result.reason, 'over_size_band')
  }
})

ok('a film skips bare OAV releases before delivery attempts', () => {
  const parsed = { episodeNumber: 1, releaseGroup: 'Exiled-Destiny', videoResolution: '1080' }
  const movie = tgt({ format: 'MOVIE', title: 'Project Eden', titles: ['Project Eden'],
    rawSearchTitles: ['Project Eden'], nextEpisode: 1 })
  assert.equal(acceptCandidate(nyaa({ title: '[Exiled-Destiny] Dirty Pair OAV [Dual Audio]' }),
    parsed, movie, settings()).reason, 'wrong_episode')
  assert.equal(acceptCandidate(nyaa({ title: '[Exiled-Destiny] Dirty Pair Movie + OAV [Dual Audio]' }),
    parsed, movie, settings()).ok, true)
  const namedOav = tgt({ ...movie, title: 'Project Eden OAV', titles: ['Project Eden OAV'],
    rawSearchTitles: ['Project Eden OAV'] })
  assert.equal(acceptCandidate(nyaa({ title: 'Project Eden OAV [Dual Audio]' }),
    parsed, namedOav, settings()).ok, true)
})

ok('a movie with its own title does not accept numbered episodes of the bare parent series', () => {
  const movie = tgt({ format: 'MOVIE', title: 'Sword Art Online: Ordinal Scale',
    english: 'Sword Art Online the Movie: Ordinal Scale',
    titles: ['Sword Art Online: Ordinal Scale', 'Sword Art Online the Movie: Ordinal Scale', 'Sword Art Online'],
    rawSearchTitles: ['Sword Art Online: Ordinal Scale'], nextEpisode: 1, latestAired: 1,
    allowedEpisodes: [1, 22] })
  const parsedParent = { animeTitle: 'Sword Art Online', episodeNumber: 1,
    releaseGroup: 'Group', videoResolution: '1080' }
  for (const title of [
    '[Group] Sword Art Online - 01 [1080p].mkv',
    '[Group] Sword Art Online - 22 [1080p].mkv',
    '[Group] Sword Art Online 01-25 (1080p Blu-ray)',
    '[Group] Sword Art Online S01+S02 [BD 1080p]'
  ]) assert.equal(acceptCandidate(nyaa({ title }), parsedParent, movie, settings(),
    { episodeResolved: true }).reason, 'wrong_episode', title)

  for (const title of [
    '[Group] Sword Art Online Ordinal Scale [BD 1080p]',
    '[Group] Sword Art Online the Movie: Ordinal Scale [BD 1080p]',
    '[Group] Sword Art Online S01+S02+Movie [BD 1080p]'
  ]) assert.equal(acceptCandidate(nyaa({ title }), parsedParent, movie, settings(),
    { episodeResolved: true }).ok, true, title)

  const tv = tgt({ format: 'TV', title: 'Sword Art Online', titles: ['Sword Art Online'],
    nextEpisode: 1, latestAired: 25 })
  assert.equal(acceptCandidate(nyaa({ title: '[Group] Sword Art Online - 01 [1080p].mkv' }),
    parsedParent, tv, settings(), { episodeResolved: true }).ok, true)
  const unqualifiedMovie = tgt({ format: 'MOVIE', title: 'Project Eden',
    titles: ['Project Eden'], nextEpisode: 1, latestAired: 1 })
  assert.equal(acceptCandidate(nyaa({ title: '[Group] Project Eden - 01 [1080p].mkv' }),
    { ...parsedParent, animeTitle: 'Project Eden' }, unqualifiedMovie, settings(),
    { episodeResolved: true }).ok, true)

  const anotherFilm = tgt({ format: 'MOVIE', title: 'Starlight Saga: Final Journey',
    titles: ['Starlight Saga: Final Journey', 'Starlight Saga'], nextEpisode: 1,
    latestAired: 1, allowedEpisodes: [1] })
  const anotherParsed = { ...parsedParent, animeTitle: 'Starlight Saga' }
  for (const title of ['[Group] Starlight Saga E01 [1080p]',
    '[Group] Starlight Saga Season 1 - 01 [BD 1080p]',
    '[Group] Starlight Saga 01-12 Complete [BD 1080p]']) {
    assert.equal(acceptCandidate(nyaa({ title }), anotherParsed, anotherFilm, settings(),
      { episodeResolved: true }).reason, 'wrong_episode', title)
  }
  for (const title of ['[Group] Starlight Saga: Final Journey - 01 [BD 1080p]',
    '[Group] Starlight Saga Season 1 + Final Journey Movie [BD 1080p]']) {
    assert.equal(acceptCandidate(nyaa({ title }), anotherParsed, anotherFilm, settings(),
      { episodeResolved: true }).ok, true, title)
  }
})

await okAsync('movie picker keeps the film ahead of high-seeder base-series episodes', async () => {
  const movie = tgt({ format: 'MOVIE', title: 'Sword Art Online: Ordinal Scale',
    english: 'Sword Art Online the Movie: Ordinal Scale',
    titles: ['Sword Art Online: Ordinal Scale', 'Sword Art Online the Movie: Ordinal Scale'],
    rawSearchTitles: ['Sword Art Online: Ordinal Scale'], nextEpisode: 1, latestAired: 1,
    allowedEpisodes: [1, 22] })
  const baseEpisode = nyaa({ title: '[Group] Sword Art Online - 01 [1080p].mkv',
    infoHash: 'base01', seeders: 500, size: 900 * 1000 * 1000 })
  const baseMappedEpisode = nyaa({ title: '[Group] Sword Art Online - 22 [1080p].mkv',
    infoHash: 'base22', seeders: 400, size: 900 * 1000 * 1000 })
  const film = nyaa({ title: '[Group] Sword Art Online: Ordinal Scale [BD 1080p].mkv',
    infoHash: 'film01', seeders: 5, size: 2 * 1024 ** 3 })
  const result = await pickAcceptableRelease([baseEpisode, baseMappedEpisode, film], movie,
    settings({ autoGrabSize: '', allowUntrustedDownloads: true }), {})
  assert.equal(result.ok, true)
  assert.equal(result.item.title, film.title)
  assert.ok(result.pick.ranked.every(row => row.title !== baseEpisode.title &&
    row.title !== baseMappedEpisode.title))
})

/** 1/1500 of the binary standard ceiling at 24 minutes (1.5 GiB): the unit of the oversized-tier pools below. */
const OVERSIZE_POOL_MB = 1.5 * 1024 ** 3 / 1500

await okAsync('AutoGrab takes the smallest release above the ceiling when nothing fits, and refuses on request', async () => {
  // The modal shows these rows and a person picks. Unattended, a stated size is a
  // preference: when nothing at or under it exists, the release that overshoots it least is
  // the one that honours it best — never the biggest thing that survived the other gates,
  // which is what the old soft ordering degraded to.
  const MB = 1000 * 1000
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const oversized = [
    nyaa({ title: '[BigA] Some Show - 04 [BD 1080p FLAC]', infoHash: 'b1', seeders: 90, size: 9000 * MB }),
    nyaa({ title: '[BigB] Some Show - 04 [BD 1080p]', infoHash: 'b2', seeders: 50, size: 6000 * MB })
  ]
  const fallback = await pickAcceptableRelease(oversized, target, settings({ autoGrabSize: 'mini' }), {})
  assert.equal(fallback.ok, true, `expected the smallest oversized release, got ${fallback.reason}`)
  assert.ok(fallback.item.title.startsWith('[BigB]'), `smallest per episode must win, got ${fallback.item.title}`)
  const bigB = { title: '[BigB] Some Show - 04 [BD 1080p]', hash: 'b2', group: 'BigB', bytesPerEpisode: 6000 * MB, seeders: 50, trusted: true, seadexBest: false }
  const evidence = { ceiling: 'mini', overCeiling: 2, band: 'huge', bytesPerEpisode: 6000 * MB, episodesCovered: 1, ceilingBytesPerEpisode: 500 * 1024 * 1024,
    healthOverride: null, smallest: bigB, chosen: bigB }
  assert.deepEqual(fallback.pick.sizeFallback, evidence)
  assert.deepEqual(fallback.pick.winner.sizeFallback, evidence)
  assert.deepEqual(fallback.event.sizeFallback, evidence)
  // Every oversized row is still reported with its measurement, taken or not.
  assert.deepEqual(fallback.skips.filter(s => s.reason === 'over_size_band').map(s => s.hash), ['b1', 'b2'])

  // The strict refusal is still one flag away, for discovery probes and historical replays.
  const refused = await pickAcceptableRelease(oversized, target, settings({ autoGrabSize: 'mini' }), { oversizeFallback: false })
  assert.equal(refused.ok, false, `expected a refusal, got ${refused.item?.title}`)
  assert.equal(refused.reason, 'over_size_band')
  assert.equal(refused.pick.overCeiling, 2)
  assert.equal(refused.pick.sizeFallback, undefined)
  // The refusal has to be explainable, not a silent nothing — it is what the banner reads.
  assert.ok(eventReasonInfo('over_size_band')?.label, 'the reason needs user-facing copy')

  // Same pool with the ceiling raised: an ordinary in-band pick, with no fallback evidence.
  const taken = await pickAcceptableRelease(oversized, target, settings({ autoGrabSize: 'huge' }), {})
  assert.equal(taken.ok, true)
  assert.equal(taken.pick.sizeFallback, undefined)
  assert.equal(taken.pick.winner.sizeFallback, undefined)
  assert.equal(taken.event.sizeFallback, undefined)

  // Unmeasured is not "too big": a row whose size we failed to obtain stays in the first
  // tier, so the fallback never runs while it is alive.
  const unmeasured = await pickAcceptableRelease(
    [...oversized, nyaa({ title: '[NoSize] Some Show - 04 [1080p]', infoHash: 'n1', seeders: 30, size: '' })],
    target,
    settings({ autoGrabSize: 'mini' }),
    {}
  )
  assert.equal(unmeasured.ok, true)
  assert.ok(unmeasured.item.title.startsWith('[NoSize]'), `got ${unmeasured.item?.title}`)
  assert.equal(unmeasured.pick.sizeFallback, undefined)
})

await okAsync('the oversize fallback takes the smallest over score, SeaDex-best and trust', async () => {
  // These pools were sized against the decimal 1500 MB ceiling; one unit here is 1/1500 of the binary
  // standard ceiling (1.5 GiB), so every row keeps its place against the band and every ratio holds.
  const MB = OVERSIZE_POOL_MB
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const curated = nyaa({ title: '[Curated] Some Show - 04 [BD 1080p FLAC]', infoHash: 'c1', seeders: 120, size: 9000 * MB,
    seadex: true, sourceAnilistId: 1, seadexBest: true, trusted: true })
  const small = nyaa({ title: '[Small] Some Show - 04 [1080p]', infoHash: 's1', seeders: 12, size: 1600 * MB, trusted: false })
  const cfg = (autoGrabSize) => settings({ autoGrabSize, allowUntrustedDownloads: true })
  // Control: with no size preference the curated, trusted, better-seeded remux wins, so the
  // fallback below is overriding every one of those signals rather than agreeing with them.
  assert.equal((await pickAcceptableRelease([curated, small], target, cfg(''), {})).item.infoHash, 'c1')
  for (const pool of [[curated, small], [small, curated]]) {
    const res = await pickAcceptableRelease(pool, target, cfg('standard'), {})
    assert.equal(res.ok, true)
    assert.equal(res.item.infoHash, 's1', `smallest oversized must win, got ${res.item.title}`)
    assert.equal(res.pick.sizeFallback.bytesPerEpisode, 1600 * MB)
  }
})

await okAsync('the oversize fallback judges a pack per episode, not by its total', async () => {
  const MB = 1000 * 1000
  const target = tgt({ nextEpisode: 4, latestAired: 12, episodes: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const pack = nyaa({ title: '[Pack] Some Show 01-12 [BD 1080p]', infoHash: 'p1', seeders: 40, size: 24000 * MB })
  const single = nyaa({ title: '[Single] Some Show - 04 [1080p]', infoHash: 'e1', seeders: 40, size: 2500 * MB })
  const res = await pickAcceptableRelease([single, pack], target, settings({ autoGrabSize: 'standard' }), {})
  assert.equal(res.ok, true)
  assert.equal(res.item.infoHash, 'p1', `2 GB/episode beats 2.5 GB/episode, got ${res.item.title}`)
  assert.equal(res.pick.sizeFallback.episodesCovered, 12)
  assert.equal(res.pick.sizeFallback.bytesPerEpisode, 2000 * MB)
})

await okAsync('the oversize fallback still refuses raw disc dumps and Usenet', async () => {
  const MB = 1000 * 1000
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const dump = nyaa({ title: '[Dump] Some Show - 04 [BDMV]', infoHash: 'd1', seeders: 200, size: 2000 * MB })
  const encode = nyaa({ title: '[Enc] Some Show - 04 [BD 1080p]', infoHash: 'e2', seeders: 20, size: 5000 * MB })
  const withEncode = await pickAcceptableRelease([dump, encode], target, settings({ autoGrabSize: 'standard' }), {})
  assert.equal(withEncode.ok, true)
  assert.equal(withEncode.item.infoHash, 'e2', 'the smaller disc dump must not be the fallback')
  const onlyDump = await pickAcceptableRelease([dump], target, settings({ autoGrabSize: 'standard' }), {})
  assert.equal(onlyDump.ok, false)
  assert.equal(onlyDump.reason, 'raw_disc')

  // An NZB has no file selection or manifest check, so above the ceiling it would land its
  // whole size. It stays refused there even when it is the smallest; in band it is still fine.
  const usenet = { enabled: true, clientApiKey: 'key', clientUrl: 'http://sab.test' }
  const nzb = nyaa({ title: '[Usenet] Some Show - 04 [1080p]', infoHash: 'z1', kind: 'nzb', seeders: null, size: 2000 * MB })
  const cfg = settings({ autoGrabSize: 'standard', usenet })
  const nzbOnly = await pickAcceptableRelease([nzb], target, cfg, {})
  assert.equal(nzbOnly.ok, false)
  assert.equal(nzbOnly.reason, 'over_size_band')
  const nzbAndTorrent = await pickAcceptableRelease([nzb, encode], target, cfg, {})
  assert.equal(nzbAndTorrent.ok, true)
  assert.equal(nzbAndTorrent.item.infoHash, 'e2')
  assert.equal(nzbAndTorrent.kind, 'torrent')
  const inBandNzb = await pickAcceptableRelease([{ ...nzb, size: 1000 * MB }], target, cfg, {})
  assert.equal(inBandNzb.ok, true)
  assert.equal(inBandNzb.kind, 'nzb')
})

await okAsync('the oversize fallback never relaxes identity', async () => {
  // Wrong work, sibling season, wrong episode, same title from another year, a film for a
  // TV entry and an OVA: each stays refused whether it is the only oversized row, sits in
  // band beside a correct oversized row, or is smaller than every correct row.
  const MB = 1000 * 1000
  const target = tgt({ nextEpisode: 4, latestAired: 12, episodes: 12, titles: ['Some Show'], rawSearchTitles: ['Some Show'],
    format: 'TV', seasonHint: 1, year: 2023, duration: 24 })
  const wrong = [
    '[G] Other Show - 04 [1080p]',
    '[G] Some Show S02E04 [1080p]',
    '[G] Some Show - 05 [1080p]',
    '[G] Some Show (2009) - 04 [1080p]',
    '[G] Some Show Movie [BD 1080p]',
    '[G] Some Show OVA - 04 [1080p]'
  ]
  const cfg = settings({ autoGrabSize: 'standard', allowUntrustedDownloads: true })
  for (const [index, title] of wrong.entries()) {
    const hash = `w${index}`
    const alone = await pickAcceptableRelease([nyaa({ title, infoHash: hash, seeders: 90, size: 2000 * MB })], target, cfg, {})
    assert.equal(alone.ok, false, `${title} must stay refused above the ceiling`)
    assert.notEqual(alone.reason, 'over_size_band', title)
  }
  const correct = nyaa({ title: '[Right] Some Show - 04 [1080p]', infoHash: 'r1', seeders: 10, size: 9000 * MB })
  for (const size of [1000 * MB, 2000 * MB]) {
    const pool = [correct, ...wrong.map((title, index) => nyaa({ title, infoHash: `x${index}`, seeders: 90, size }))]
    const res = await pickAcceptableRelease(pool, target, cfg, {})
    assert.equal(res.ok, true)
    assert.equal(res.item.infoHash, 'r1', `only the correct release may be taken, got ${res.item.title}`)
    assert.ok(res.pick.sizeFallback)
    assert.ok(res.pick.ranked.every(row => row.hash === 'r1'))
  }
  // A film target, too: a TV episode of the parent series is not the film at any size.
  const film = tgt({ format: 'MOVIE', nextEpisode: 1, latestAired: 1, episodes: 1, duration: 110,
    titles: ['Some Film'], rawSearchTitles: ['Some Film'] })
  const episode = nyaa({ title: '[G] Some Film - 03 [1080p]', infoHash: 'f3', seeders: 90, size: 7000 * MB })
  assert.equal((await pickAcceptableRelease([episode], film, cfg, {})).ok, false)
})

await okAsync('the oversized tier admits only listing-verified rows: Sword Art Offline II refuses the Ordinal Scale bundle', async () => {
  // Integration review: on the retained pool, Sword Art Offline II (a 9-episode special)
  // took a 11.2 GiB Ordinal Scale movie through the oversize fallback, its only accepted row,
  // because a trailing `(+ Sword Art Offline)` note made it resolve. The listing verifier
  // rates it `ambiguous`, so it never enters the oversized tier: the strict refusal stands.
  const sao = tgt({ anilistId: 21155, displayTitle: 'Sword Art Offline II', title: 'Sword Art Offline II',
    rawSearchTitles: ['Sword Art Offline II'],
    titles: ['Sword Art Offline II', 'Sword Art Offline', 'sword art offline S2', 'sword art offline Season 2'],
    searchQueries: ['sword art offline II', 'sword art offline S2'], format: 'SPECIAL', episodes: 9, nextEpisode: 1,
    latestAired: 9, absoluteEpisode: 11, allowedEpisodes: [1, 11], seasonHint: 2, extrasParentSeasonHint: 2, year: 2014,
    duration: 13, airing: false, resolution: '1080',
    relatedTitles: [
      { id: 20895, nodeType: 'ANIME', relationType: 'PREQUEL', format: 'SPECIAL', episodes: 1, year: 2014, titles: ['Sword Art Offline: Extra Edition'] },
      { id: 101965, nodeType: 'ANIME', relationType: 'SEQUEL', format: 'SPECIAL', episodes: 1, year: 2017,
        titles: ['Sword Art Online: Ordinal Scale - Sword Art Offline', 'Sword Art Online Movie: Ordinal Scale - Sword Art Offline'] },
      { id: 20594, nodeType: 'ANIME', relationType: 'PARENT', format: 'TV', episodes: 24, year: 2014, titles: ['Sword Art Online II', 'SAO2', 'GGO'] }] })
  const bundle = nyaa({ title: '[RH] Gekijouban Sword Art Online Ordinal Scale (Dual Audio 5.1 FLAC) [B7E3B1B2].mkv (+ Sword Art Offline)',
    infoHash: '2767e6a51b9a22dba7028c6e1d22dd66ebf3dc51', host: 'nyaa', seeders: 4, size: '11.2 GiB' })
  assert.notEqual(verifyBenchmarkCandidate(bundle, sao).verdict, 'verified')
  const cfg = (autoGrabSize) => settings({ autoGrabSize, groups: [], allowUntrustedDownloads: true, allowRemake: true })
  // Precondition: the resolver accepts it, so only the size tier stands between it and a pick.
  const inBand = await pickAcceptableRelease([{ ...bundle }], sao, cfg('huge'), {})
  assert.equal(inBand.ok, true, `precondition: the bundle resolves, got ${inBand.reason}`)
  for (const ledger of [{}, { oversizeFallback: false }]) {
    const res = await pickAcceptableRelease([{ ...bundle }], sao, cfg('standard'), ledger)
    assert.equal(res.ok, false, `the Ordinal Scale bundle must not be taken above the ceiling, got ${res.item?.title}`)
    assert.equal(res.reason, 'over_size_band')
    assert.equal(res.pick.overCeiling, 1)
    assert.equal(res.pick.sizeFallback, undefined)
    assert.deepEqual(res.skips.filter(row => row.reason === 'over_size_band').map(row => row.hash), [bundle.infoHash])
  }
})

await okAsync('the oversized tier admits only listing-verified rows: no sequel takes a prequel pack by size, floor or health', async () => {
  // Reviewers' synthetic pools on a Nanbaka 2 target (seasonHint 2): X states the target's
  // season, Y is the prequel's bare or spanned pack. Every oversized row here is `ambiguous`
  // to the listing verifier, so smallest-first (N1), the health override (N2), the seeder
  // floor (N3, N5) and a plain smaller pack can no longer hand the pick to Y: each pool is
  // the strict over_size_band refusal, exactly as with the fallback switched off.
  const GiB = 1024 ** 3
  const nanbaka = tgt({ anilistId: 97875, displayTitle: 'Nanbaka 2', title: 'Nanbaka 2', english: 'NANBAKA - Part Two',
    rawSearchTitles: ['Nanbaka 2', 'NANBAKA - Part Two', 'Nambaka 2', 'Nambaka (2017)', 'Nanbaka (2017)'],
    titles: ['Nanbaka (2017)', 'Nanbaka 2', 'NANBAKA Part Two', 'NANBAKA - Part Two', 'Nambaka 2'],
    searchQueries: ['nanbaka part two', 'nanbaka 2'], format: 'ONA', episodes: 12, nextEpisode: 1, latestAired: 12,
    allowedEpisodes: [1], seasonHint: 2, year: 2017, duration: 23, airing: false, resolution: '1080',
    relatedTitles: [{ id: 21051, nodeType: 'ANIME', relationType: 'PREQUEL', format: 'TV', episodes: 13, year: 2016,
      titles: ['Nanbaka', 'NANBAKA', 'Nambaka', 'The Numbers'] }] })
  const cfg = settings({ autoGrabSize: 'standard', groups: [], allowUntrustedDownloads: true })
  const row = (title, hash, seeders, gib) => nyaa({ title, infoHash: hash.repeat(40), host: 'nyaa', trusted: false, seeders, size: Math.round(gib * GiB) })
  const X = (seeders, gib) => row('[GrpA] Nanbaka Season 2 [Dual Audio 10bit BD1080p] [HEVC-x265]', 'a', seeders, gib)
  const Y = (seeders, gib) => row('[GrpB] Nanbaka [Dual Audio 10bit BD1080p] [HEVC-x265]', 'b', seeders, gib)
  const Yspan = (seeders, gib) => row('[GrpB] Nanbaka - 01 ~ 13 [Dual Audio 10bit BD1080p] [HEVC-x265]', 'c', seeders, gib)
  const pools = [
    ['N1 smaller bare prequel', [X(30, 30), Y(40, 26)]],
    ['N2 healthier bare prequel within 1.25x', [X(8, 30), Y(40, 34)]],
    ['N3 thin own season, healthy bare prequel', [X(5, 30), Y(40, 34)]],
    ['N5 thin own season, spanned prequel', [X(5, 30), Yspan(40, 34)]],
    ['N6 own season, spanned prequel', [X(8, 30), Yspan(40, 34)]]
  ]
  for (const [name, rows] of pools) {
    for (const r of rows) assert.notEqual(verifyBenchmarkCandidate(r, nanbaka).verdict, 'verified', `${name}: ${r.title}`)
    for (const pool of [rows, [...rows].reverse()]) {
      const res = await pickAcceptableRelease(pool.map(r => ({ ...r })), nanbaka, cfg, {})
      assert.equal(res.ok, false, `${name}: took ${res.item?.title}`)
      assert.equal(res.reason, 'over_size_band', name)
      const strict = await pickAcceptableRelease(pool.map(r => ({ ...r })), nanbaka, cfg, { oversizeFallback: false })
      assert.deepEqual([strict.ok, strict.reason, strict.pick.overCeiling], [res.ok, res.reason, res.pick.overCeiling], `${name}: the strict refusal`)
    }
  }
  // In band nothing changed: the gate reads only rows above the ceiling.
  const inBand = await pickAcceptableRelease([X(30, 3), Y(40, 2.6)], nanbaka, cfg, {})
  assert.equal(inBand.ok, true)
  assert.equal(inBand.pick.sizeFallback, undefined)
})

await okAsync('the oversized tier still takes a verified release over a smaller or healthier unverified prequel pack', async () => {
  // The correct season's release is listing-verified; a bare prequel-named pack beside it is
  // not. Smaller, healthier and trusted, the pack never enters the tier, so the verified row
  // is taken; and the health override still applies between two verified rows.
  const MB = 1000 * 1000
  const s2 = tgt({ anilistId: 910003, format: 'TV', nextEpisode: 4, latestAired: 12, episodes: 12, duration: 24, seasonHint: 2,
    titles: ['Some Show Season 2', 'Some Show 2nd Season'], rawSearchTitles: ['Some Show Season 2'],
    searchQueries: ['Some Show Season 2'], displayTitle: 'Some Show Season 2', year: 2021,
    relatedTitles: [{ id: 910002, nodeType: 'ANIME', relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2019, titles: ['Some Show'] }] })
  const cfg = settings({ autoGrabSize: 'standard', groups: [], allowUntrustedDownloads: true })
  const right = nyaa({ title: '[Right] Some Show S02E04 [1080p]', infoHash: 'r'.repeat(40), seeders: 8, size: 5000 * MB, trusted: false })
  const healthier = nyaa({ title: '[Other] Some Show S02E04 [1080p]', infoHash: 's'.repeat(40), seeders: 400, size: 6000 * MB, trusted: false })
  const prequelPack = nyaa({ title: '[Grp] Some Show [BD 1080p]', infoHash: 'p'.repeat(40), seeders: 300, size: 12 * 4500 * MB, trusted: true })
  assert.equal(verifyBenchmarkCandidate(right, s2).verdict, 'verified')
  assert.equal(verifyBenchmarkCandidate(healthier, s2).verdict, 'verified')
  assert.notEqual(verifyBenchmarkCandidate(prequelPack, s2).verdict, 'verified')
  for (const pool of [[prequelPack, right], [right, prequelPack]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), s2, cfg, {})
    assert.equal(res.ok, true, res.reason)
    assert.equal(res.item.infoHash, right.infoHash, `the verified release must be taken, got ${res.item.title}`)
    assert.equal(res.pick.sizeFallback.healthOverride, null)
    assert.ok(res.pick.ranked.every(row => row.hash !== prequelPack.infoHash), 'the unverified pack is not in the tier')
  }
  // Health override between two verified rows: the clearly healthier copy at 1.2x replaces
  // the smallest, with the prequel pack present or not.
  for (const pool of [[right, healthier], [prequelPack, healthier, right], [healthier, right, prequelPack]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), s2, cfg, {})
    assert.equal(res.item.infoHash, healthier.infoHash, `got ${res.item.title}`)
    assert.equal(res.pick.sizeFallback.healthOverride, 'seeders')
    assert.equal(res.pick.sizeFallback.smallest.hash, right.infoHash)
  }
})

await okAsync('the oversized tier proves a production target against its literal catalog titles, never the expanded stems', async () => {
  // Review: a production target (workQueue) carries no `rawSearchTitles` / `title` / `english`,
  // and the verifier then proves identity from the expanded `titles`, which hold the parent
  // series' stem (`Ghost in the Shell Stand Alone Complex` on Tachikoma na Hibi). It verified
  // the parent's 26-episode pack, so production took it above the ceiling while the
  // benchmark-shaped target refused it. The gate now verifies against `oversizeIdentity`, the
  // benchmark's literal title set, and a target with no literal titles keeps the tier shut.
  const media = {
    title: { romaji: 'Koukaku Kidoutai: STAND ALONE COMPLEX - Tachikoma na Hibi', english: 'Ghost in the Shell: Stand Alone Complex: Tachikomatic Days',
      userPreferred: 'Koukaku Kidoutai: STAND ALONE COMPLEX - Tachikoma na Hibi' },
    synonyms: ['Ghost in the Shell: Stand Alone Complex - Tachikoma na Hibi Specials']
  }
  const mappings = { titles: { 'x-jat': 'GitS: Stand Alone Complex - Tachikoma na Hibi', ja: '攻殻機動隊 STAND ALONE COMPLEX タチコマな日々' } }
  const identity = oversizeIdentityFromMedia(media, mappings)
  // The same set, in the same order, the retained benchmark target recorded as rawSearchTitles.
  assert.deepEqual(identity, {
    rawSearchTitles: ['Koukaku Kidoutai: STAND ALONE COMPLEX - Tachikoma na Hibi', 'Ghost in the Shell: Stand Alone Complex: Tachikomatic Days',
      'Ghost in the Shell: Stand Alone Complex - Tachikoma na Hibi Specials', 'GitS: Stand Alone Complex - Tachikoma na Hibi'],
    title: 'Koukaku Kidoutai: STAND ALONE COMPLEX - Tachikoma na Hibi',
    english: 'Ghost in the Shell: Stand Alone Complex: Tachikomatic Days'
  })
  assert.equal(oversizeIdentityFromMedia({ title: {}, synonyms: [] }, null), undefined)
  const production = tgt({ anilistId: 10870, displayTitle: 'Koukaku Kidoutai: STAND ALONE COMPLEX - Tachikoma na Hibi',
    titles: ['GitS: Stand Alone Complex - Tachikoma na Hibi', 'Ghost in the Shell Stand Alone Complex', 'Ghost in the Shell: Stand Alone Complex: Tachikomatic Days',
      'Koukaku Kidoutai STAND ALONE COMPLEX', 'Koukaku Kidoutai: STAND ALONE COMPLEX - Tachikoma na Hibi',
      'Ghost in the Shell: Stand Alone Complex - Tachikoma na Hibi Specials', 'Koukaku Kidoutai Tachikoma na Hibi', 'Ghost in the Shell Tachikomatic Days'],
    searchQueries: ['Ghost in the Shell Tachikomatic Days'], format: 'TV_SHORT', episodes: 12, nextEpisode: 1, latestAired: 12, allowedEpisodes: [1],
    year: 2007, duration: 3, airing: false, resolution: '1080', groupScope: 'autograb', nativeTitles: ['攻殻機動隊 STAND ALONE COMPLEX タチコマな日々'],
    relatedTitles: [{ id: 1566, nodeType: 'ANIME', relationType: 'PARENT', format: 'SPECIAL', episodes: 1, year: 2006,
      titles: ['Koukaku Kidoutai: STAND ALONE COMPLEX - Solid State Society', 'Ghost in the Shell: Stand Alone Complex - Solid State Society', 'GitS SAC SSS'] }],
    oversizeIdentity: identity })
  const { oversizeIdentity, ...stemsOnly } = production
  const benchmark = { ...stemsOnly, ...identity }
  const cfg = (autoGrabSize) => settings({ autoGrabSize, groups: ['SubsPlease', 'Erai-raws', 'ASW', 'New-raws'], allowRemake: true })
  const parentPack = nyaa({ title: '[a-S] Ghost In The Shell - Stand Alone Complex (01-26) (1080p)', infoHash: '80e461e989a0401f8cbf90ed4aaceaa684562314',
    host: 'nyaa', trusted: true, seeders: 4, size: '13.3 GiB' })
  // The hole: proven from the stems the parent pack's name alone would verify; from the literal
  // titles it does not. Since review round 1 (strict-title-v24) the stems-only reading is also
  // held by its packaging: `(01-26)` numbers past this 12-episode entry's own count.
  const stemProof = verifyBenchmarkCandidate(parentPack, stemsOnly)
  assert.equal(stemProof.verdict, 'ambiguous')
  assert.deepEqual(stemProof.uncertainties, ['unproven_pack_beyond_own_count'], 'only the packaging holds the stems-only reading')
  assert.equal(verifyBenchmarkCandidate(parentPack, benchmark).verdict, 'ambiguous')
  assert.equal((await pickAcceptableRelease([{ ...parentPack }], production, cfg('huge'), {})).ok, true, 'precondition: the pack resolves in band')
  for (const [shape, target] of [['production', production], ['stems only', stemsOnly], ['benchmark', benchmark]]) {
    const res = await pickAcceptableRelease([{ ...parentPack }], target, cfg('standard'), {})
    assert.equal(res.ok, false, `${shape}: the parent pack must not be taken above the ceiling, got ${res.item?.title}`)
    assert.equal(res.reason, 'over_size_band', shape)
    assert.equal(res.pick.sizeFallback, undefined, shape)
  }
  // The entry's own oversized release is still proven, and taken, on the production target and
  // the benchmark target alike; without literal titles there is nothing to prove it against.
  const own = nyaa({ title: '[Grp] Koukaku Kidoutai Stand Alone Complex - Tachikoma na Hibi (01-12) [1080p]', infoHash: 'ab'.repeat(20),
    host: 'nyaa', trusted: true, seeders: 30, size: '9 GiB' })
  for (const target of [production, benchmark]) {
    for (const pool of [[parentPack, own], [own, parentPack]]) {
      const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, cfg('standard'), {})
      assert.equal(res.ok, true, res.reason)
      assert.equal(res.item.infoHash, own.infoHash, `got ${res.item.title}`)
      assert.ok(res.pick.sizeFallback)
    }
  }
  assert.equal((await pickAcceptableRelease([{ ...own }], stemsOnly, cfg('standard'), {})).reason, 'over_size_band')
})

await okAsync('the oversized tier refuses a production row named only by an alias another list entry owns', async () => {
  // Review: a row named only by a name another library work also answers to is `ambiguous`
  // (unproven_alias_ownership) and the oversized tier refuses it. The production target once
  // had no ledger, called the same row `verified` and took it above the ceiling (Lupin vs
  // Clone took a bare `Rupan Sansei` pack that way). Production derives the alias-ownership
  // ledger over its list the same way the benchmark does over its library.
  const MB = 1000 * 1000
  const movie = { id: 990101, format: 'MOVIE', episodes: 1, title: { romaji: 'Shared Name', english: 'Shared Name: Distinct Movie Story', userPreferred: 'Shared Name' }, synonyms: [] }
  const series = { id: 990102, format: 'TV', title: { romaji: 'Shared Name', english: null, userPreferred: 'Shared Name' }, synonyms: ['Shared Name TV Series'] }
  const unrelated = { id: 990103, title: { romaji: 'Other Show Entirely', userPreferred: 'Other Show Entirely' }, synonyms: [] }
  const ledger = aliasOwnershipIndex([movie, series, unrelated, { id: 0, title: { romaji: 'Shared Name' } }, null])
  const identity = oversizeIdentityFromMedia(movie, null)
  const owners = aliasOwnersFor(movie.id, identity.rawSearchTitles, ledger)
  // The series answers to the movie's bare name; the movie's own subtitle is owned by nobody else.
  assert.deepEqual(owners.map(owner => `${owner.key}@${owner.id}`), ['sharedname|1|1@990102'])
  assert.deepEqual(aliasOwnersFor(unrelated.id, ['Other Show Entirely'], ledger), [])
  const base = { anilistId: movie.id, format: 'MOVIE', episodes: 1, nextEpisode: 1, latestAired: 1, duration: 100, year: 2019, titles: ['Shared Name', 'Shared Name: Distinct Movie Story'], searchQueries: ['Shared Name'], displayTitle: 'Shared Name' }
  const production = tgt({ ...base, oversizeIdentity: identity, aliasOwners: owners })
  const blind = tgt({ ...base, oversizeIdentity: identity, aliasOwners: [] })
  const benchmark = tgt({ ...base, rawSearchTitles: identity.rawSearchTitles, title: identity.title, english: identity.english, aliasOwners: owners })
  const cfg = (autoGrabSize) => settings({ autoGrabSize, groups: [], allowUntrustedDownloads: true })
  const shared = nyaa({ title: '[Grp] Shared Name [BD 1080p x265]', infoHash: 'c1'.repeat(20), host: 'nyaa', seeders: 50, size: 40000 * MB })
  assert.equal(verifyBenchmarkCandidate(shared, benchmark).verdict, 'ambiguous')
  assert.ok(verifyBenchmarkCandidate(shared, benchmark).uncertainties.includes('unproven_alias_ownership'))
  // Without the set the row reads as proven, and the tier takes it: the set is what refuses it.
  const blindRes = await pickAcceptableRelease([{ ...shared }], blind, cfg('standard'), {})
  assert.equal(blindRes.ok, true, 'precondition: without a collision set the shared-name row is taken')
  assert.ok(blindRes.pick.sizeFallback)
  for (const [shape, target] of [['production', production], ['benchmark', benchmark]]) {
    const res = await pickAcceptableRelease([{ ...shared }], target, cfg('standard'), {})
    assert.equal(res.ok, false, `${shape}: a shared-name row must not be taken above the ceiling, got ${res.item?.title}`)
    assert.equal(res.reason, 'over_size_band', shape)
  }
  // A row naming the entry's own unshared alias is still proven and taken on both shapes.
  const own = nyaa({ title: '[Grp] Shared Name: Distinct Movie Story [BD 1080p x265]', infoHash: 'c2'.repeat(20), host: 'nyaa', seeders: 50, size: 30000 * MB })
  for (const [shape, target] of [['production', production], ['benchmark', benchmark]]) {
    for (const pool of [[shared, own], [own, shared]]) {
      const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, cfg('standard'), {})
      assert.equal(res.ok, true, `${shape}: ${res.reason}`)
      assert.equal(res.item.infoHash, own.infoHash, `${shape}: got ${res.item.title}`)
      assert.ok(res.pick.sizeFallback, shape)
    }
  }
})

await okAsync('the oversize size key sits below identity: a smaller wrong-season row never leads', async () => {
  // Season 2 numbered absolutely: `S01E16` resolves (it is the same episode in continuous
  // numbering) but names season 1, which the shared prelude ranks below a row naming season 2.
  // The smallest-first key must not lift it over that term — each such row costs one of the
  // bounded delivery inspections, and the correct release may never be reached.
  const MB = 1000 * 1000
  const s2 = tgt({ anilistId: 910003, format: 'TV', nextEpisode: 4, latestAired: 12, episodes: 12, duration: 24, seasonHint: 2,
    titles: ['Some Show Season 2', 'Some Show 2nd Season'], rawSearchTitles: ['Some Show Season 2'],
    searchQueries: ['Some Show Season 2'], displayTitle: 'Some Show Season 2', year: 2021, absoluteEpisode: 16 })
  const right = nyaa({ title: '[Right] Some Show S02E04 [1080p]', infoHash: 'sr1', seeders: 40, size: 5000 * MB })
  const rightSmaller = nyaa({ title: '[Other] Some Show S02E04 [1080p]', infoHash: 'sr2', seeders: 40, size: 4000 * MB })
  const contradicting = ['Ga', 'Gb', 'Gc'].map((g, i) =>
    nyaa({ title: `[${g}] Some Show S01E16 [1080p]`, infoHash: `sc${i}`, seeders: 90, size: (2000 + i * 10) * MB }))
  const cfg = (autoGrabSize) => settings({ autoGrabSize, allowUntrustedDownloads: true })
  // The contradicting rows resolve, but the listing verifier contradicts them, and the picker consults that
  // (`listingContradiction`): no tier, in band or above it, holds one.
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(contradicting[0].title), s2, { host: 'nyaa', releaseTitle: contradicting[0].title })).ok, true,
    'precondition: S01E16 resolves for the absolute-16 target')
  assert.ok(listingContradiction(contradicting[0], s2))
  for (const band of ['standard', 'huge']) {
    const alone = await pickAcceptableRelease([contradicting[0]], s2, cfg(band), {})
    assert.equal(alone.ok, false, `S01E16 must not be picked, got ${alone.item?.title}`)
  }
  for (const pool of [[...contradicting, right], [right, ...contradicting]]) {
    const res = await pickAcceptableRelease(pool, s2, cfg('standard'), {})
    assert.equal(res.ok, true)
    assert.equal(res.item.infoHash, 'sr1', `the row naming the right season must lead, got ${res.item.title}`)
    assert.ok(res.pick.sizeFallback, 'every row is above the ceiling, so this is the fallback tier')
    assert.equal(res.pick.ranked[0].hash, 'sr1')
  }
  // Size still decides among rows identity cannot separate: the smaller correct release wins.
  const both = await pickAcceptableRelease([...contradicting, right, rightSmaller], s2, cfg('standard'), {})
  assert.equal(both.item.infoHash, 'sr2', `smallest among identity-equal rows, got ${both.item.title}`)
  assert.deepEqual(both.pick.ranked.slice(0, 2).map(row => row.hash), ['sr2', 'sr1'])
  // Control: with no ceiling the same pool already ranks the correct row first.
  assert.equal((await pickAcceptableRelease([...contradicting, right], s2, cfg(''), {})).item.infoHash, 'sr1')
})

await okAsync('the oversize size key sits below identity: a smaller parent bundle never leads the exact extras release', async () => {
  const MB = 1000 * 1000
  const ova = tgt({ anilistId: 910001, format: 'OVA', nextEpisode: 1, latestAired: 1, episodes: 1, duration: 24,
    titles: ['Some Show OVA'], rawSearchTitles: ['Some Show OVA'], searchQueries: ['Some Show OVA'],
    displayTitle: 'Some Show OVA', year: 2016, extrasParentSeasonHint: 1 })
  const exact = nyaa({ title: '[sam] Some Show OVA (BD 1080p HEVC x265)', infoHash: 'oe1', seeders: 40, size: 4000 * MB })
  // Three OVAs in 6 GB: 2 GB per episode, smaller than the exact release, both above the ceiling.
  const bundle = nyaa({ title: '[Breeze] Some Show OVA 01-03 [1080p BD]', infoHash: 'ob1', seeders: 90, size: 6000 * MB })
  const cfg = (autoGrabSize) => settings({ autoGrabSize, allowUntrustedDownloads: true })
  const bundleAlone = await pickAcceptableRelease([bundle], ova, cfg('standard'), {})
  assert.equal(bundleAlone.ok, true, `precondition: the bundle is a usable fallback alone, got ${bundleAlone.reason}`)
  assert.ok(bundleAlone.pick.sizeFallback)
  assert.ok(bundleAlone.pick.sizeFallback.bytesPerEpisode < 4000 * MB, 'precondition: the bundle is smaller per episode')
  for (const pool of [[bundle, exact], [exact, bundle]]) {
    const res = await pickAcceptableRelease(pool, ova, cfg('standard'), {})
    assert.equal(res.ok, true)
    assert.equal(res.item.infoHash, 'oe1', `the exact extras release must lead the smaller bundle, got ${res.item.title}`)
    assert.ok(res.pick.sizeFallback)
  }
})

await okAsync('when every in-band row scrapes dead the oversized tier is scraped next, in order', async () => {
  const { fetchSeederScrape } = await import('./seederScrape.js')
  const MB = 1000 * 1000
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const h1 = '11'.repeat(20)
  const h2 = '22'.repeat(20)
  const fit = nyaa({ title: '[Fit] Some Show - 04 [1080p]', infoHash: h1, seeders: null, size: 1000 * MB, host: 'nyaa' })
  const big = nyaa({ title: '[Big] Some Show - 04 [1080p]', infoHash: h2, seeders: null, size: 3000 * MB, host: 'nyaa' })
  const counts = { [h1]: 0, [h2]: 14 }
  const body = rows => Buffer.concat([Buffer.from('d5:filesd'), ...rows.flatMap(([hash, count]) => [
    Buffer.from('20:'), Buffer.from(hash, 'hex'), Buffer.from(`d8:completei${count}ee`)
  ]), Buffer.from('ee')])
  const run = async (extra = {}) => {
    const scraped = []
    const res = await pickAcceptableRelease([big, fit], target, settings({ autoGrabSize: 'standard' }), {
      ...extra,
      scrapeSeeders: async hashes => {
        scraped.push(hashes)
        return fetchSeederScrape(hashes, { fetchImpl: async url => {
          const response = new Response(body(hashes.map(hash => [hash, counts[hash]])))
          Object.defineProperty(response, 'url', { value: url })
          return response
        } })
      }
    })
    return { res, scraped }
  }
  const { res, scraped } = await run()
  assert.equal(res.ok, true, res.reason)
  assert.equal(res.item.infoHash, h2)
  assert.deepEqual(scraped, [[h1], [h2]], 'the in-band tier is measured before the oversized one')
  assert.deepEqual(res.pick.seederScrapes.map(receipt => receipt.hashes), [[h1], [h2]])
  assert.ok(res.skips.some(row => row.hash === h1 && row.reason === 'no_seeders'))
  assert.equal(res.pick.sizeFallback.bytesPerEpisode, 3000 * MB)

  const strict = await run({ oversizeFallback: false })
  assert.equal(strict.res.ok, false)
  assert.equal(strict.res.reason, 'no_seeders')
  assert.deepEqual(strict.scraped, [[h1]], 'the strict picker never measures a release it refuses')
})

await okAsync('a film uses its runtime-scaled ceiling and takes the smaller oversized encode', async () => {
  const MB = 1000 * 1000
  const film = tgt({ format: 'MOVIE', nextEpisode: 1, latestAired: 1, episodes: 1, duration: 110,
    titles: ['Princess Forest'], rawSearchTitles: ['Princess Forest'] })
  const remux = nyaa({ title: '[Remux] Princess Forest [BD 1080p FLAC]', infoHash: 'm1', seeders: 80, size: 13000 * MB })
  const encode = nyaa({ title: '[Enc] Princess Forest [BD 1080p]', infoHash: 'm2', seeders: 20, size: 8000 * MB })
  const res = await pickAcceptableRelease([remux, encode], film, settings({ autoGrabSize: 'standard', allowUntrustedDownloads: true }), {})
  assert.equal(res.ok, true)
  assert.equal(res.item.infoHash, 'm2')
  // 1.5 GiB × 110/24 — the 8 GB encode is above it, so this is the fallback, not the band.
  assert.equal(res.pick.sizeFallback.ceilingBytesPerEpisode, Math.round(1.5 * 1024 ** 3 * 110 / 24))
  assert.equal(res.pick.sizeFallback.band, 'huge')
})

await okAsync('equal oversized sizes fall to the shared comparator, deterministically', async () => {
  const MB = 1000 * 1000
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const fewer = nyaa({ title: '[Fewer] Some Show - 04 [1080p]', infoHash: 't1', seeders: 8, size: 3000 * MB })
  const more = nyaa({ title: '[More] Some Show - 04 [1080p]', infoHash: 't2', seeders: 400, size: 3000 * MB })
  const picks = []
  for (const pool of [[fewer, more], [more, fewer]]) {
    picks.push((await pickAcceptableRelease(pool, target, settings({ autoGrabSize: 'standard' }), {})).item.infoHash)
  }
  assert.deepEqual(picks, ['t2', 't2'])
})

await okAsync('family diversity still orders oversized re-picks ahead of size', async () => {
  const { deliveryAttemptFamily } = await import('./variety.js')
  const MB = 1000 * 1000
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const smaller = nyaa({ title: '[North] Some Show - 04 [1080p]', infoHash: 'g1', seeders: 40, size: 2000 * MB })
  const larger = nyaa({ title: '[South] Some Show - 04 [1080p]', infoHash: 'g2', seeders: 40, size: 3000 * MB })
  const first = await pickAcceptableRelease([larger, smaller], target, settings({ autoGrabSize: 'standard' }), {})
  assert.equal(first.item.infoHash, 'g1')
  const family = deliveryAttemptFamily({ ...first.item, parsed: first.parsed })
  assert.ok(family)
  const again = await pickAcceptableRelease([larger, smaller], target, settings({ autoGrabSize: 'standard' }),
    { deliveryAttemptedFamilies: { [family]: 1 } })
  assert.equal(again.item.infoHash, 'g2', 'a family whose files already failed yields to a different release first')
  assert.ok(again.pick.sizeFallback)
})

await okAsync('the oversize size key sits below the season run lock: a smaller other-group row never breaks it', async () => {
  // The run lock (target.preferredGroup -> lastPlayedGroup) outranks the size preference in
  // band and with no ceiling. The oversized tier must keep that order: its smallest-first
  // key belongs at the size preference's height, not above the last-played group.
  // These pools were sized against the decimal 1500 MB ceiling; one unit here is 1/1500 of the binary
  // standard ceiling (1.5 GiB), so every row keeps its place against the band and every ratio holds.
  const MB = OVERSIZE_POOL_MB
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] }, preferredGroup: 'Keep' })
  const s = (autoGrabSize) => settings({ autoGrabSize, groups: [], allowUntrustedDownloads: true })
  for (const [keepMB, otherMB] of [[3000, 2000], [1600, 1550]]) {
    const keep = nyaa({ title: '[Keep] Some Show - 04 [1080p]', infoHash: 'k'.repeat(40), seeders: 40, size: keepMB * MB })
    const other = nyaa({ title: '[Other] Some Show - 04 [1080p]', infoHash: 'o'.repeat(40), seeders: 40, size: otherMB * MB })
    for (const pool of [[other, keep], [keep, other]]) {
      const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, s('standard'), {})
      assert.equal(res.ok, true, res.reason)
      assert.ok(res.pick.sizeFallback, 'both rows are above the ceiling')
      assert.ok(res.item.title.startsWith('[Keep]'), `${keepMB}/${otherMB}: run-locked group must win, got ${res.item.title}`)
    }
    const free = await pickAcceptableRelease([other, keep].map(row => ({ ...row })), target, s(''), {})
    assert.ok(free.item.title.startsWith('[Keep]'), 'same answer with no ceiling')
  }
  // Without a lock, size decides between the same two rows.
  const unlocked = await pickAcceptableRelease([
    nyaa({ title: '[Keep] Some Show - 04 [1080p]', infoHash: 'k'.repeat(40), seeders: 40, size: 3000 * MB }),
    nyaa({ title: '[Other] Some Show - 04 [1080p]', infoHash: 'o'.repeat(40), seeders: 40, size: 2000 * MB })
  ], tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } }), s('standard'), {})
  assert.ok(unlocked.item.title.startsWith('[Other]'), `smallest wins absent a lock, got ${unlocked.item.title}`)
})

await okAsync('the oversize size key never puts a superseded revision ahead of its replacement', async () => {
  const MB = 1000 * 1000
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const v1 = nyaa({ title: '[Grp] Some Show - 04 [1080p]', infoHash: '1'.repeat(40), seeders: 40, size: 2000 * MB })
  const v2 = nyaa({ title: '[Grp] Some Show - 04v2 [1080p]', infoHash: '2'.repeat(40), seeders: 40, size: 2010 * MB })
  for (const autoGrabSize of ['', 'huge', 'standard']) {
    for (const pool of [[v1, v2], [v2, v1]]) {
      const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target,
        settings({ autoGrabSize, groups: [], allowUntrustedDownloads: true }), {})
      assert.equal(res.ok, true, res.reason)
      assert.equal(res.item.infoHash, v2.infoHash, `${autoGrabSize || 'no ceiling'}: v2 replaces v1, got ${res.item.title}`)
      assert.equal(!!res.pick.sizeFallback, autoGrabSize === 'standard')
    }
  }
  // A superseded revision only yields to its replacement; between unrelated rows size still
  // decides, and the v2 itself is still taken over a bigger release from another group.
  const bigger = nyaa({ title: '[Else] Some Show - 04 [1080p]', infoHash: 'e'.repeat(40), seeders: 40, size: 2500 * MB })
  const res = await pickAcceptableRelease([bigger, v1, v2].map(row => ({ ...row })), target,
    settings({ autoGrabSize: 'standard', groups: [], allowUntrustedDownloads: true }), {})
  assert.equal(res.item.infoHash, v2.infoHash)
})

await okAsync('the oversize tier orders by a revision of the same stated episode only, never by the pool-level mark', async () => {
  // The pool-level mark keys every row of a group on one episode (the resolved one here),
  // so a group's v2 of any pack marks its other packs superseded — on retained evidence
  // that sent a Specials entry from the group's OVA bundle to a 60 GB TV batch. Among
  // oversized packs, size decides; the mark stays a score term, as in band.
  const MB = 1000 * 1000
  const target = tgt({ nextEpisode: 4, latestAired: 12, episodes: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const small = nyaa({ title: '[Grp] Some Show (01-12) [BD 1080p]', infoHash: 'p'.repeat(40), seeders: 40, size: 24000 * MB })
  const big = nyaa({ title: '[Grp] Some Show (01-12) v2 [BD 1080p FLAC]', infoHash: 'q'.repeat(40), seeders: 40, size: 36000 * MB })
  for (const pool of [[small, big], [big, small]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target,
      settings({ autoGrabSize: 'standard', groups: [], allowUntrustedDownloads: true }), {})
    assert.equal(res.ok, true, res.reason)
    assert.ok(res.pick.sizeFallback)
    assert.equal(res.item.infoHash, small.infoHash, `packs order by size, got ${res.item.title}`)
    assert.equal(res.pick.sizeFallback.bytesPerEpisode, 2000 * MB)
  }
  // A group's v2 of the episode itself does not make its season pack a "v1" either: the
  // pool-level mark flags the pack (same group, same resolved episode), the stated-episode
  // mark does not, so the smaller-per-episode pack still leads.
  const single = nyaa({ title: '[Grp] Some Show - 04v2 [1080p]', infoHash: 'r'.repeat(40), seeders: 40, size: 3000 * MB })
  for (const pool of [[small, single], [single, small]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target,
      settings({ autoGrabSize: 'standard', groups: [], allowUntrustedDownloads: true }), {})
    assert.equal(res.ok, true, res.reason)
    assert.equal(res.item.infoHash, small.infoHash, `pack vs another release's v2: size decides, got ${res.item.title}`)
  }
})

/**
 * The oversized tier's health override, as the user put it: when nothing fits, take the
 * smallest healthy release above the size — unless one at most 1.25x larger is clearly
 * healthier or better by our own measurements. "Clearly" is two named rules and nothing else
 * (`oversizeHealthOverride` in pick.js); every other case must take what the plain
 * smallest-first order takes. `oversizeRow` mirrors the `smallest` / `chosen` evidence shape.
 */
function oversizeRow (row) {
  return {
    title: row.title,
    hash: row.infoHash,
    group: /^\[([^\]]+)\]/.exec(row.title)?.[1] || '',
    bytesPerEpisode: Number(row.size),
    seeders: row.seeders ?? null,
    trusted: !!row.trusted,
    seadexBest: !!row.seadexBest
  }
}

await okAsync('the oversize health override: a clearly healthier or curated release up to 1.25x replaces the smallest', async () => {
  const { OVERSIZE_NEAR_SMALLEST_RATIO, OVERSIZE_HEALTHY_SEEDERS } = await import('./pick.js')
  assert.equal(OVERSIZE_NEAR_SMALLEST_RATIO, 1.25)
  assert.equal(OVERSIZE_HEALTHY_SEEDERS, 20)
  // These pools were sized against the decimal 1500 MB ceiling; one unit here is 1/1500 of the binary
  // standard ceiling (1.5 GiB), so every row keeps its place against the band and every ratio holds.
  const MB = OVERSIZE_POOL_MB
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const cfg = settings({ autoGrabSize: 'standard', groups: [], allowUntrustedDownloads: true })
  const smallest = nyaa({ title: '[Small] Some Show - 04 [1080p]', infoHash: 'a'.repeat(40), seeders: 7, size: 1600 * MB, trusted: false })
  const cases = [
    // 7 counted seeders: the override needs at least max(14, 17).
    ['far more seeders', 'seeders', nyaa({ title: '[Swarm] Some Show - 04 [1080p]', infoHash: 'b'.repeat(40), seeders: 300, size: 1900 * MB, trusted: false })],
    ['exactly the seeder bar', 'seeders', nyaa({ title: '[Bar] Some Show - 04 [1080p]', infoHash: 'c'.repeat(40), seeders: 17, size: 1900 * MB, trusted: false })],
    ['trusted over untrusted', 'curated', nyaa({ title: '[Trust] Some Show - 04 [1080p]', infoHash: 'd'.repeat(40), seeders: 7, size: 1900 * MB, trusted: true })],
    ['SeaDex-best', 'curated', nyaa({ title: '[Curated] Some Show - 04 [1080p]', infoHash: 'e'.repeat(40), seeders: 6, size: 1900 * MB, trusted: false, seadex: true, sourceAnilistId: 1, seadexBest: true })],
    // Inclusive: exactly 1.25x is still "a bit larger".
    ['the band edge', 'seeders', nyaa({ title: '[Edge] Some Show - 04 [1080p]', infoHash: 'f'.repeat(40), seeders: 300, size: 2000 * MB, trusted: false })]
  ]
  for (const [name, reason, better] of cases) {
    for (const pool of [[smallest, better], [better, smallest]]) {
      const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, cfg, {})
      assert.equal(res.ok, true, `${name}: ${res.reason}`)
      assert.equal(res.item.infoHash, better.infoHash, `${name}: got ${res.item.title}`)
      const evidence = { ceiling: 'standard', overCeiling: 2, band: res.pick.sizeFallback.band, bytesPerEpisode: Number(better.size),
        episodesCovered: 1, ceilingBytesPerEpisode: 1500 * MB, healthOverride: reason, smallest: oversizeRow(smallest), chosen: oversizeRow(better) }
      assert.deepEqual(res.pick.sizeFallback, evidence, name)
      assert.deepEqual(res.pick.winner.sizeFallback, evidence, name)
      assert.deepEqual(res.event.sizeFallback, evidence, name)
      assert.equal(res.pick.ranked[0].hash, better.infoHash, `${name}: the explain list leads with the pick`)
    }
  }
  // The first qualifying row in smallest-first order wins, not the healthiest one.
  const nearer = nyaa({ title: '[Near] Some Show - 04 [1080p]', infoHash: '1'.repeat(40), seeders: 40, size: 1700 * MB, trusted: false })
  const healthiest = nyaa({ title: '[Most] Some Show - 04 [1080p]', infoHash: '2'.repeat(40), seeders: 900, size: 1900 * MB, trusted: false })
  for (const pool of [[smallest, healthiest, nearer], [healthiest, nearer, smallest]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, cfg, {})
    assert.equal(res.item.infoHash, nearer.infoHash, `got ${res.item.title}`)
  }
})

await okAsync('the oversize health override: nothing short of its two named rules moves the pick off the smallest', async () => {
  // These pools were sized against the decimal 1500 MB ceiling; one unit here is 1/1500 of the binary
  // standard ceiling (1.5 GiB), so every row keeps its place against the band and every ratio holds.
  const MB = OVERSIZE_POOL_MB
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const cfg = settings({ autoGrabSize: 'standard', groups: [], allowUntrustedDownloads: true })
  const row = (tag, hash, seeders, size, extra = {}) =>
    nyaa({ title: `[${tag}] Some Show - 04 [1080p]`, infoHash: hash.repeat(40), seeders, size: size * MB, trusted: false, ...extra })
  const cases = [
    ['one seeder short of the bar', row('Small', 'a', 7, 1600), row('Peer', 'b', 16, 1900)],
    ['twice the seeders but not ten more', row('Small', 'a', 9, 1600), row('Peer', 'b', 18, 1900)],
    ['ten more but not twice', row('Small', 'a', 15, 1600), row('Peer', 'b', 29, 1900)],
    ['a healthy smallest is never traded on seeders', row('Small', 'a', 20, 1600), row('Peer', 'b', 900, 1900)],
    ['just past 1.25x', row('Small', 'a', 7, 1600), row('Far', 'b', 900, 2001, { trusted: true, seadex: true, sourceAnilistId: 1, seadexBest: true })],
    ['curation needs an uncurated smallest', row('Small', 'a', 7, 1600, { trusted: true }), row('Best', 'b', 7, 1900, { seadex: true, sourceAnilistId: 1, seadexBest: true })],
    ['a curated peer below the floor', row('Small', 'a', 7, 1600), row('Best', 'b', null, 1900, { trusted: true, seadex: true, sourceAnilistId: 1, seadexBest: true })],
    // Encode quality (BD, FLAC, 10-bit) and a SeaDex alternative are not named reasons.
    ['a better encode', row('Small', 'a', 7, 1600), nyaa({ title: '[Enc] Some Show - 04 [BD 1080p HEVC 10-bit FLAC]', infoHash: 'b'.repeat(40), seeders: 9, size: 1900 * MB, trusted: false, seadex: true, sourceAnilistId: 1 })]
  ]
  const noNet = async () => { throw new Error('no network in selftest') }
  for (const [name, smallest, peer] of cases) {
    for (const pool of [[smallest, peer], [peer, smallest]]) {
      const res = await pickAcceptableRelease(pool.map(r => ({ ...r })), target, cfg, { scrapeSeeders: noNet })
      assert.equal(res.ok, true, `${name}: ${res.reason}`)
      assert.equal(res.item.infoHash, smallest.infoHash, `${name}: got ${res.item.title}`)
      assert.equal(res.pick.sizeFallback.healthOverride, null, name)
      assert.deepEqual(res.pick.sizeFallback.chosen, res.pick.sizeFallback.smallest, name)
      assert.equal(res.pick.sizeFallback.smallest.hash, smallest.infoHash, name)
    }
  }
})

await okAsync('the oversize health override never touches identity: wrong season, run lock, a replaced copy', async () => {
  // These pools were sized against the decimal 1500 MB ceiling; one unit here is 1/1500 of the binary
  // standard ceiling (1.5 GiB), so every row keeps its place against the band and every ratio holds.
  const MB = OVERSIZE_POOL_MB
  // Season 2 numbered absolutely: `S01E16` resolves but names season 1. Identity ranks it
  // last, so it is never the smallest and never a replacement, however healthy or curated.
  const s2 = tgt({ anilistId: 910003, format: 'TV', nextEpisode: 4, latestAired: 12, episodes: 12, duration: 24, seasonHint: 2,
    titles: ['Some Show Season 2', 'Some Show 2nd Season'], rawSearchTitles: ['Some Show Season 2'],
    searchQueries: ['Some Show Season 2'], displayTitle: 'Some Show Season 2', year: 2021, absoluteEpisode: 16 })
  const cfg = settings({ autoGrabSize: 'standard', groups: [], allowUntrustedDownloads: true })
  const right = nyaa({ title: '[Right] Some Show S02E04 [1080p]', infoHash: 'r'.repeat(40), seeders: 8, size: 5000 * MB, trusted: false })
  const wrong = nyaa({ title: '[Wrong] Some Show S01E16 [1080p]', infoHash: 'w'.repeat(40), seeders: 900, size: 5200 * MB,
    seadex: true, sourceAnilistId: 910003, seadexBest: true })
  for (const pool of [[wrong, right], [right, wrong]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), s2, cfg, {})
    assert.equal(res.ok, true, res.reason)
    assert.equal(res.item.infoHash, right.infoHash, `got ${res.item.title}`)
    assert.equal(res.pick.sizeFallback.healthOverride, null)
  }
  // Same season, a healthier peer at 1.2x: the override applies inside the right season.
  const rightHealthy = nyaa({ title: '[Other] Some Show S02E04 [1080p]', infoHash: 's'.repeat(40), seeders: 400, size: 6000 * MB, trusted: false })
  for (const pool of [[wrong, right, rightHealthy], [rightHealthy, wrong, right]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), s2, cfg, {})
    assert.equal(res.item.infoHash, rightHealthy.infoHash, `got ${res.item.title}`)
    assert.equal(res.pick.sizeFallback.smallest.hash, right.infoHash)
  }
  // The season's run lock outranks health: a far healthier, curated, smaller other-group row
  // does not break it.
  const locked = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] }, preferredGroup: 'Keep' })
  const keep = nyaa({ title: '[Keep] Some Show - 04 [1080p]', infoHash: 'k'.repeat(40), seeders: 8, size: 2000 * MB, trusted: false })
  const other = nyaa({ title: '[Other] Some Show - 04 [1080p]', infoHash: 'o'.repeat(40), seeders: 600, size: 2100 * MB,
    seadex: true, sourceAnilistId: 1, seadexBest: true })
  for (const pool of [[other, keep], [keep, other]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), locked, cfg, {})
    assert.equal(res.item.infoHash, keep.infoHash, `the run lock outranks health, got ${res.item.title}`)
    assert.equal(res.pick.sizeFallback.healthOverride, null)
  }
  // A copy its own group replaced is never the replacement, however healthy.
  const plain = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const v1 = nyaa({ title: '[Grp] Some Show - 04 [1080p]', infoHash: '1'.repeat(40), seeders: 900, size: 2000 * MB })
  const v2 = nyaa({ title: '[Grp] Some Show - 04v2 [1080p]', infoHash: '2'.repeat(40), seeders: 8, size: 2100 * MB })
  for (const pool of [[v1, v2], [v2, v1]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), plain, cfg, {})
    assert.equal(res.item.infoHash, v2.infoHash, `v2 replaces v1, got ${res.item.title}`)
    assert.equal(res.pick.sizeFallback.healthOverride, null)
  }
  // A hardsub in another language is never a healthier copy of the English release.
  for (const title of [
    '[ANi] Some Show - 04 [1080P][Baha][WEB-DL][AAC AVC][CHT][MP4]',
    '[Sub] Some Show - 04 [1080p][CHS]',
    '[Sub] Some Show - 04 [1080p] [RUS]',
    // No language detector reads a spelled-out "Portuguese"; the stated hardsub still differs.
    '[Sub] Some Show - 04 [1080p] [Hardsub] [Portuguese]'
  ]) {
    const english = nyaa({ title: '[Good] Some Show - 04 [1080p]', infoHash: 'g'.repeat(40), seeders: 7, size: 1600 * MB, trusted: false })
    const foreign = nyaa({ title, infoHash: 'h'.repeat(40), seeders: 300, size: 1900 * MB, trusted: true })
    for (const pool of [[english, foreign], [foreign, english]]) {
      const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), plain, cfg, {})
      if (!res.ok) continue
      assert.equal(res.item.infoHash, english.infoHash, `${title}: got ${res.item.title}`)
    }
  }
  // A Y whose release family already failed a delivery attempt is not the X's peer.
  const { deliveryAttemptFamily } = await import('./variety.js')
  const smallest = nyaa({ title: '[Small] Some Show - 04 [1080p]', infoHash: 'a'.repeat(40), seeders: 7, size: 1600 * MB, trusted: false })
  const swarm = nyaa({ title: '[Swarm] Some Show - 04 [1080p]', infoHash: 'b'.repeat(40), seeders: 300, size: 1900 * MB, trusted: false })
  const first = await pickAcceptableRelease([{ ...smallest }, { ...swarm }], plain, cfg, {})
  assert.equal(first.item.infoHash, swarm.infoHash)
  const family = deliveryAttemptFamily({ ...first.item, parsed: first.parsed })
  assert.ok(family, 'the swarm row has a delivery family')
  const retry = await pickAcceptableRelease([{ ...smallest }, { ...swarm }], plain, cfg, { deliveryAttemptedFamilies: { [family]: 1 } })
  assert.equal(retry.item.infoHash, smallest.infoHash, `got ${retry.item.title}`)
  assert.equal(retry.pick.sizeFallback.healthOverride, null)
})

await okAsync('the oversize health override: reviewers\' repro pools take the plain smallest-first pick', async () => {
  // Each pool below once made a score-ranked near-smallest band pick something the plain
  // smallest-first order would not. None of them meets a named override rule, so each must
  // take exactly what that order takes.
  // These pools were sized against the decimal 1500 MB ceiling; one unit here is 1/1500 of the binary
  // standard ceiling (1.5 GiB), so every row keeps its place against the band and every ratio holds.
  const MB = OVERSIZE_POOL_MB
  const target = tgt({ nextEpisode: 4, latestAired: 12, episodes: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const cfg = settings({ autoGrabSize: 'standard', groups: [], allowUntrustedDownloads: true })
  const expectPick = async (name, rows, want, opts = {}) => {
    const orders = [rows, [...rows].reverse(), [...rows.slice(1), rows[0]]]
    for (const pool of orders) {
      const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), opts.target || target, opts.cfg || cfg, {})
      assert.equal(res.ok, true, `${name}: ${res.reason}`)
      assert.equal(res.item.infoHash, want.infoHash, `${name}: got ${res.item.title}`)
      assert.equal(res.pick.sizeFallback.healthOverride, null, name)
    }
  }
  // A group's v2 elsewhere in the pool (a 108 GB season pack, live or dead) marks its single
  // superseded; the healthy trusted single is the smallest and keeps the pick.
  const single = nyaa({ title: '[Grp] Some Show - 04 [1080p]', infoHash: 'a'.repeat(40), seeders: 300, trusted: true, size: 2000 * MB })
  const thinner = nyaa({ title: '[Oth] Some Show - 04 [1080p]', infoHash: 'c'.repeat(40), seeders: 7, trusted: false, size: 2400 * MB })
  for (const packSeeders of [300, 0]) {
    const packV2 = nyaa({ title: '[Grp] Some Show (01-12) v2 [1080p]', infoHash: 'b'.repeat(40), seeders: packSeeders, trusted: true, size: 12 * 9000 * MB })
    await expectPick(`pack v2 with ${packSeeders} seeders`, [single, packV2, thinner], single)
  }
  // Equal health: the group's 04v2 single marks its own season pack; the pack is smallest.
  const pack = nyaa({ title: '[Grp] Some Show (01-12) [1080p]', infoHash: 'd'.repeat(40), seeders: 40, size: 24000 * MB })
  const single04v2 = nyaa({ title: '[Grp] Some Show - 04v2 [1080p]', infoHash: 'e'.repeat(40), seeders: 40, size: 9000 * MB })
  const other = nyaa({ title: '[Oth] Some Show - 04 [1080p]', infoHash: 'f'.repeat(40), seeders: 40, size: 2300 * MB })
  await expectPick('an unrelated v2', [pack, single04v2, other], pack)
  // A newer upload is not health: a fresher, thinner, larger release loses at any age, and
  // so does a fresher equal peer.
  const now = Date.parse('2026-10-09T12:00:00Z')
  const dated = tgt({ nextEpisode: 4, latestAired: 12, episodes: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] }, rankingNow: now })
  const old = new Date(now - 500 * 86400000).toISOString()
  const healthy = nyaa({ title: '[Grp] Some Show - 04 [1080p]', infoHash: 'a'.repeat(40), seeders: 60, trusted: true, size: 2000 * MB, pubDate: old, date: old })
  for (const days of [2, 30, 100, 300]) {
    const fresh = new Date(now - days * 86400000).toISOString()
    const newer = nyaa({ title: '[Oth] Some Show - 04 [1080p]', infoHash: 'c'.repeat(40), seeders: 7, trusted: true, size: 2450 * MB, pubDate: fresh, date: fresh })
    await expectPick(`${days}-day-old thinner upload`, [healthy, newer], healthy, { target: dated })
    await expectPick(`${days}-day-old equal peer`, [healthy, { ...newer, seeders: 60 }], healthy, { target: dated })
  }
  const small30 = nyaa({ title: '[Small] Example Saga - 01 (1080p)', infoHash: '3'.repeat(40), seeders: 30, size: 1600 * MB, trusted: true,
    pubDate: new Date(now - 600 * 86400000).toISOString() })
  const big30 = nyaa({ title: '[Big] Example Saga - 01 (1080p)', infoHash: '4'.repeat(40), seeders: 30, size: 1950 * MB, trusted: true,
    pubDate: new Date(now - 2 * 86400000).toISOString() })
  await expectPick('freshness only', [small30, big30], small30,
    { target: tgt({ nextEpisode: 1, latestAired: 12, episodes: 12, titles: ['Example Saga'], oversizeIdentity: { rawSearchTitles: ['Example Saga'] }, rankingNow: now }) })
  // A group's v1 and v2 of one release: the override never chooses between two releases of
  // one group, so a far healthier v1 never replaces the v2 the order put first — including
  // pack shapes the stated-episode key cannot pair, and `S01E04v2`, whose version no
  // detector reads (there the plain order takes the v1 only when it is no larger).
  // Only rows the listing verifier proves enter the oversized tier: a spanless batch stays
  // out, so where neither copy is proven the result is the strict refusal. `S01E04v2` is proven
  // (the name ends at its episode token, version and all), so the plain order decides that pair.
  // An unknown bracket (`v2 fixed ep04 subs`) names no work, so that v2 is proven.
  const pairs = [
    ['[Grp] Some Show (01-12) [1080p]', '[Grp] Some Show (01-12) v2 [1080p]', 12, ['v2', 'v2', 'v2']],
    ['[Grp] Some Show [1080p] [Batch]', '[Grp] Some Show [1080p] [Batch] [v2]', 12, [null, null, null]],
    ['[Grp] Some Show (01-12) [1080p]', '[Grp] Some Show (01-12) [1080p] (v2 fixed ep04 subs)', 12, ['v2', 'v2', 'v2']],
    ['[Grp] Some Show S01 [1080p][Batch]', '[Grp] Some Show S01 [1080p][Batch][Fixed v2]', 12, [null, null, null]],
    ['[Grp] Some Show S01E04 [1080p]', '[Grp] Some Show S01E04v2 [1080p]', 1, ['v1', 'v2', 'v2']]
  ]
  for (const [v1Title, v2Title, eps, wants] of pairs) {
    const sizes = [[2000, 2000, 25], [2100, 2000, 25], [1900, 1600, 8]]
    for (let i = 0; i < sizes.length; i++) {
      const [v1Size, v2Size, v2Seeders] = sizes[i]
      const v1 = nyaa({ title: v1Title, infoHash: '1'.repeat(40), seeders: 400, size: eps * v1Size * MB })
      const v2 = nyaa({ title: v2Title, infoHash: '2'.repeat(40), seeders: v2Seeders, size: eps * v2Size * MB })
      const want = wants[i] === 'v2' ? v2 : wants[i] === 'v1' ? v1 : null
      for (const pool of [[v1, v2], [v2, v1]]) {
        const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, cfg, {})
        if (!want) {
          assert.equal(res.ok, false, `${v2Title}: an unproven oversized pair is refused, took ${res.item?.title}`)
          assert.equal(res.reason, 'over_size_band', v2Title)
          continue
        }
        assert.equal(res.ok, true, `${v2Title}: ${res.reason}`)
        assert.equal(res.item.infoHash, want.infoHash, `${v2Title} at ${v1Size}/${v2Size}: took ${res.item.title}`)
        assert.equal(res.pick.sizeFallback.healthOverride, null, v2Title)
      }
    }
  }
  // Tiny ceiling: a dead or thin v2 of the group's live 400 MB v1 never hands the pick to a
  // release five times larger, and the evidence names the 400 MB release.
  const tinyCfg = settings({ autoGrabSize: 'tiny', groups: [], allowUntrustedDownloads: true })
  const v1Tiny = nyaa({ title: '[Grp] Some Show - 04 [1080p]', infoHash: '5'.repeat(40), seeders: 50, size: 400 * MB })
  const big = nyaa({ title: '[Big] Some Show - 04 [1080p]', infoHash: '6'.repeat(40), seeders: 100, size: 2000 * MB })
  for (const v2Seeders of [0, 3]) {
    const v2Tiny = nyaa({ title: '[Grp] Some Show - 04v2 [1080p]', infoHash: '7'.repeat(40), seeders: v2Seeders, size: 400 * MB })
    for (const pool of [[v1Tiny, v2Tiny, big], [big, v2Tiny, v1Tiny]]) {
      const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, tinyCfg, {})
      assert.equal(res.item?.infoHash, v1Tiny.infoHash, `v2 with ${v2Seeders} seeders: got ${res.item?.title}`)
      assert.equal(res.pick.sizeFallback.smallest.bytesPerEpisode, 400 * MB)
      assert.equal(res.pick.sizeFallback.healthOverride, null)
    }
  }
  const deadInBandV2 = nyaa({ title: '[Grp] Some Show - 04v2 [1080p]', infoHash: '7'.repeat(40), seeders: 0, size: 250 * MB })
  const huge = nyaa({ title: '[Big] Some Show - 04 [1080p]', infoHash: '6'.repeat(40), seeders: 100, size: 9000 * MB })
  for (const pool of [[v1Tiny, deadInBandV2, huge], [huge, deadInBandV2, v1Tiny]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, tinyCfg, {})
    assert.equal(res.item?.infoHash, v1Tiny.infoHash, `got ${res.item?.title}`)
  }
})

await okAsync('the oversize health override: round-2 review pools keep the plain smallest-first pick', async () => {
  // These pools were sized against the decimal 1500 MB ceiling; one unit here is 1/1500 of the binary
  // standard ceiling (1.5 GiB), so every row keeps its place against the band and every ratio holds.
  const MB = OVERSIZE_POOL_MB
  // Untrusted unless stated: `nyaa` defaults to trusted, which is itself a curated reason.
  const row = (o) => nyaa({ trusted: false, ...o })
  const target = tgt({ nextEpisode: 4, latestAired: 12, episodes: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const cfg = settings({ autoGrabSize: 'standard', groups: [], allowUntrustedDownloads: true })
  const expectPick = async (name, rows, want, opts = {}) => {
    const orders = [rows, [...rows].reverse(), [...rows.slice(1), rows[0]]]
    for (const pool of orders) {
      const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), opts.target || target, opts.cfg || cfg, {})
      assert.equal(res.ok, true, `${name}: ${res.reason}`)
      assert.equal(res.item.infoHash, want.infoHash, `${name}: got ${res.item.title}`)
      assert.equal(res.pick.sizeFallback.healthOverride, opts.reason ?? null, name)
      assert.equal(res.pick.sizeFallback.smallest.hash, (opts.smallest || want).infoHash, name)
    }
  }
  // A release with no parsed group (bracketless, or scene `…-GRP`) cannot be shown to be
  // another group's release: its older, healthier copy never replaces the v2 / REPACK /
  // PROPER the order put first.
  // Only listing-verified rows enter the oversized tier: `S01E04v2` is proven (its name ends at
  // the episode token, version and all); `S01` is the season of a series with no prequel, and
  // `REPACK` / `PROPER` name no work.
  for (const [v1Title, v2Title, want] of [
    ['Some Show - 04 [1080p]', 'Some Show - 04v2 [1080p]', 'v2'],
    ['Some Show S01E04 1080p WEB-DL', 'Some Show S01E04v2 1080p WEB-DL', 'v2'],
    ['Some.Show.S01E04.1080p.WEB.H264-GRP', 'Some.Show.S01E04.REPACK.1080p.WEB.H264-GRP', 'v2'],
    ['Some.Show.S01E04.1080p.WEB.H264-GRP', 'Some.Show.S01E04.PROPER.1080p.WEB.H264-GRP', 'v2'],
    ['[Grp] Some Show - 04 [1080p]', '[Grp] Some Show - 04 [1080p] REPACK', 'v2']
  ]) {
    const v1 = row({ title: v1Title, infoHash: '1'.repeat(40), seeders: 300, size: 1900 * MB })
    const v2 = row({ title: v2Title, infoHash: '2'.repeat(40), seeders: 8, size: 1600 * MB })
    if (want) {
      await expectPick(`groupless ${v2Title}`, [v1, v2], want === 'v2' ? v2 : v1)
      continue
    }
    for (const pool of [[v1, v2], [v2, v1]]) {
      const res = await pickAcceptableRelease(pool.map(r => ({ ...r })), target, cfg, {})
      assert.equal(res.ok, false, `groupless ${v2Title}: took ${res.item?.title}`)
      assert.equal(res.reason, 'over_size_band')
    }
  }
  // An ungrouped smallest is never replaced, and an ungrouped peer never replaces.
  const grouped = row({ title: '[Good] Some Show - 04 [1080p]', infoHash: '3'.repeat(40), seeders: 7, size: 1600 * MB })
  const ungrouped = row({ title: 'Some Show - 04 [1080p]', infoHash: '4'.repeat(40), seeders: 300, size: 1900 * MB })
  await expectPick('ungrouped peer', [grouped, ungrouped], grouped)
  await expectPick('ungrouped smallest', [{ ...ungrouped, seeders: 7, size: 1600 * MB }, { ...grouped, seeders: 300, size: 1900 * MB }],
    { ...ungrouped })
  // Spelled-out and regional language tags the detector leaves alone (so they reach the
  // English pass in production), and dubs: never a healthier copy of the English release.
  const english = row({ title: '[Good] Some Show - 04 [1080p]', infoHash: 'g'.repeat(40), seeders: 7, size: 1600 * MB })
  for (const tag of ['Latino', 'Sub Indo', 'Spanish', 'Vietsub', 'Turkish', 'Portuguese', 'Hindi Dub', 'English Dub', 'Hardsubbed']) {
    const foreign = row({ title: `[Fan] Some Show - 04 [1080p] [${tag}]`, infoHash: 'h'.repeat(40), seeders: 300, size: 1900 * MB })
    await expectPick(`language ${tag}`, [english, foreign], english)
    await expectPick(`language ${tag}, trusted`, [english, { ...foreign, trusted: true }], english)
  }
  // The same tag on both sides is no difference: the override still applies.
  const dubX = row({ title: '[Good] Some Show - 04 [1080p] [Dub]', infoHash: 'g'.repeat(40), seeders: 7, size: 1600 * MB })
  const dubY = row({ title: '[Fan] Some Show - 04 [1080p] [Dub]', infoHash: 'h'.repeat(40), seeders: 300, size: 1900 * MB })
  await expectPick('dub to dub', [dubX, dubY], dubY, { reason: 'seeders', smallest: dubX })
  // The user's own group wishes: a trusted or far healthier release from another group never
  // replaces the pinned group's or a listed group's smallest; SeaDex-best still may, exactly
  // as it outranks both in band.
  const good = row({ title: '[Good] Some Show - 04 [1080p]', infoHash: 'a'.repeat(40), seeders: 500, size: 1600 * MB })
  const thinGood = { ...good, seeders: 7 }
  const trustedPeer = row({ title: '[Tr] Some Show - 04 [1080p]', infoHash: 'b'.repeat(40), seeders: 6, trusted: true, size: 1990 * MB })
  const swarmPeer = row({ title: '[Swarm] Some Show - 04 [1080p]', infoHash: 'c'.repeat(40), seeders: 400, size: 1990 * MB })
  const bestPeer = row({ title: '[Curated] Some Show - 04 [1080p]', infoHash: 'd'.repeat(40), seeders: 6, seadex: true, sourceAnilistId: 1, seadexBest: true, size: 1990 * MB })
  const pinTarget = { ...target, groupScope: 'autograb' }
  const wishes = [
    ['pinned', pinTarget, settings({ autoGrabSize: 'standard', allowUntrustedDownloads: true, perShow: { 1: { preferredGroup: 'Good', autoGrabGroup: 'Good' } } })],
    ['listed', target, settings({ autoGrabSize: 'standard', allowUntrustedDownloads: true, groups: ['Good'] })]
  ]
  for (const [name, t, c] of wishes) {
    await expectPick(`${name} vs trusted`, [good, trustedPeer], good, { target: t, cfg: c })
    await expectPick(`${name} vs swarm`, [thinGood, swarmPeer], thinGood, { target: t, cfg: c })
    await expectPick(`${name} vs SeaDex-best`, [good, bestPeer], bestPeer, { target: t, cfg: c, reason: 'curated', smallest: good })
  }
  // Without group wishes the spec's trusted reason stands; with trust ranked off it does not.
  await expectPick('trusted, no wishes', [good, trustedPeer], trustedPeer, { reason: 'curated', smallest: good })
  await expectPick('trusted, trustedFirst off', [good, trustedPeer], good,
    { cfg: settings({ autoGrabSize: 'standard', groups: [], allowUntrustedDownloads: true, trustedFirst: false }) })
})

await okAsync('the oversize health override: a dead or below-floor smallest neither wins nor anchors the 1.25x reach', async () => {
  // These pools were sized against the decimal 1500 MB ceiling; one unit here is 1/1500 of the binary
  // standard ceiling (1.5 GiB), so every row keeps its place against the band and every ratio holds.
  const MB = OVERSIZE_POOL_MB
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const cfg = settings({ autoGrabSize: 'standard', groups: [], allowUntrustedDownloads: true })
  const live = nyaa({ title: '[Live] Some Show - 04 [1080p]', infoHash: 'b'.repeat(40), seeders: 9, size: 3000 * MB, trusted: false })
  const larger = nyaa({ title: '[Larger] Some Show - 04 [1080p]', infoHash: 'c'.repeat(40), seeders: 500, size: 3600 * MB, trusted: false })
  for (const [name, smallest] of [
    ['measured dead', nyaa({ title: '[Dead] Some Show - 04 [1080p]', infoHash: 'a'.repeat(40), seeders: 0, size: 1600 * MB, trusted: false })],
    ['below the seeder floor', nyaa({ title: '[Thin] Some Show - 04 [1080p]', infoHash: 'a'.repeat(40), seeders: 3, size: 1600 * MB, trusted: false })]
  ]) {
    for (const pool of [[smallest, live, larger], [larger, live, smallest]]) {
      const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, cfg, {})
      assert.equal(res.ok, true, `${name}: ${res.reason}`)
      // Measured from the smallest *surviving* release: 3600 MB is 1.2x of it.
      assert.equal(res.item.infoHash, larger.infoHash, `${name}: got ${res.item.title}`)
      assert.equal(res.pick.sizeFallback.healthOverride, 'seeders', name)
      assert.equal(res.pick.sizeFallback.smallest.hash, live.infoHash, name)
      assert.ok(res.pick.ranked.every(row => row.hash !== smallest.infoHash), `${name}: never ranked`)
    }
  }
  // A smallest release measured dead by the tracker scrape is dropped the same way.
  const { fetchSeederScrape } = await import('./seederScrape.js')
  const hDead = '31'.repeat(20)
  const hLive = '32'.repeat(20)
  const counts = { [hDead]: 0, [hLive]: 14 }
  const body = rows => Buffer.concat([Buffer.from('d5:filesd'), ...rows.flatMap(([hash, count]) => [
    Buffer.from('20:'), Buffer.from(hash, 'hex'), Buffer.from(`d8:completei${count}ee`)
  ]), Buffer.from('ee')])
  const scrapeSeeders = async hashes => fetchSeederScrape(hashes, { fetchImpl: async url => {
    const response = new Response(body(hashes.map(hash => [hash, counts[hash]])))
    Object.defineProperty(response, 'url', { value: url })
    return response
  } })
  const scrapedDead = nyaa({ title: '[Dead] Some Show - 04 [1080p]', infoHash: hDead, seeders: null, size: 1600 * MB, host: 'nyaa' })
  const scrapedLive = nyaa({ title: '[Live] Some Show - 04 [1080p]', infoHash: hLive, seeders: null, size: 3000 * MB, host: 'nyaa' })
  for (const pool of [[scrapedDead, scrapedLive], [scrapedLive, scrapedDead]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, cfg, { scrapeSeeders })
    assert.equal(res.ok, true, res.reason)
    assert.equal(res.item.infoHash, hLive)
    assert.equal(res.pick.sizeFallback.smallest.hash, hLive)
    assert.equal(res.pick.sizeFallback.smallest.seeders, 14, 'the evidence carries the scraped count')
    assert.ok(res.skips.some(row => row.hash === hDead && row.reason === 'no_seeders'))
  }
  // Every oversized row dead: nothing is taken.
  const allDead = await pickAcceptableRelease([{ ...scrapedDead }, { ...live, seeders: 0 }], target, cfg, { scrapeSeeders })
  assert.equal(allDead.ok, false)
  assert.equal(allDead.reason, 'no_seeders')
})

await okAsync('the oversize tier keeps the seeder floor a preference: a thin release is taken only when nothing clears it', async () => {
  // Exactly as master and as in band: a 1-5 seeder release is never chosen while a counted
  // floor-passing one survives, but when it is all there is, something beats nothing.
  // These pools were sized against the decimal 1500 MB ceiling; one unit here is 1/1500 of the binary
  // standard ceiling (1.5 GiB), so every row keeps its place against the band and every ratio holds.
  const MB = OVERSIZE_POOL_MB
  const target = tgt({ nextEpisode: 4, latestAired: 12, episodes: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const cfg = settings({ autoGrabSize: 'standard', groups: [], allowUntrustedDownloads: true })
  const noNet = async () => { throw new Error('no network in selftest') }
  // Review repro P1: the only oversized release has 4 seeders.
  const thinOnly = nyaa({ title: '[Grp] Some Show - 04 [1080p]', infoHash: 'a'.repeat(40), seeders: 4, size: 1600 * MB, trusted: false })
  const p1 = await pickAcceptableRelease([{ ...thinOnly }], target, cfg, { scrapeSeeders: noNet })
  assert.equal(p1.ok, true, `P1 thin-only: ${p1.reason}`)
  assert.equal(p1.item.infoHash, thinOnly.infoHash)
  assert.equal(p1.pick.sizeFallback.healthOverride, null)
  assert.equal(p1.pick.belowSeederFloor, undefined, 'no floor gate in the oversized tier')
  // Review repro P1b: a 3-seeder row and a 0-seeder row; the live one is taken in both orders.
  const thin3 = nyaa({ title: '[Grp] Some Show - 04 [1080p]', infoHash: 'b'.repeat(40), seeders: 3, size: 1600 * MB, trusted: false })
  const dead0 = nyaa({ title: '[Oth] Some Show - 04 [1080p]', infoHash: 'c'.repeat(40), seeders: 0, size: 1550 * MB, trusted: false })
  for (const pool of [[thin3, dead0], [dead0, thin3]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, cfg, { scrapeSeeders: noNet })
    assert.equal(res.ok, true, `P1b thin+dead: ${res.reason}`)
    assert.equal(res.item.infoHash, thin3.infoHash, `P1b: got ${res.item.title}`)
  }
  // Two thin rows: the smaller one, even when the other is curated; neither override rule is
  // met (5 is not max(4, 12); a curated replacement must clear the floor).
  const thinA = nyaa({ title: '[ThinA] Some Show - 04 [1080p]', infoHash: 'd'.repeat(40), seeders: 2, size: 1600 * MB, trusted: false })
  const thinB = nyaa({ title: '[ThinB] Some Show - 04 [1080p]', infoHash: 'e'.repeat(40), seeders: 5, size: 1700 * MB, trusted: true, seadex: true, sourceAnilistId: 1, seadexBest: true })
  for (const pool of [[thinA, thinB], [thinB, thinA]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, cfg, { scrapeSeeders: noNet })
    assert.equal(res.item?.infoHash, thinA.infoHash, `two thin rows: got ${res.item?.title}`)
    assert.equal(res.pick.sizeFallback.healthOverride, null)
    assert.equal(res.skips.filter(row => row.reason === 'over_size_band').length, 2, 'each oversized row is still reported')
  }
  // A floor-passing row exists: the thin one is never chosen, nor ranked, however small.
  const ok9 = nyaa({ title: '[Ok] Some Show - 04 [1080p]', infoHash: 'f'.repeat(40), seeders: 9, size: 3000 * MB, trusted: false })
  for (const pool of [[thinA, ok9], [ok9, thinA]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, cfg, { scrapeSeeders: noNet })
    assert.equal(res.item?.infoHash, ok9.infoHash, `got ${res.item?.title}`)
    assert.equal(res.pick.sizeFallback.smallest.hash, ok9.infoHash, 'a below-floor row is never the smallest while a floor-passing one survives')
    assert.ok(res.pick.ranked.every(row => row.hash !== thinA.infoHash))
  }
  // The same, counted by the picker's own scrape: 3 seeders is passed over for 9, and taken
  // when it is alone.
  const { fetchSeederScrape } = await import('./seederScrape.js')
  const hThin = '41'.repeat(20)
  const hOk = '42'.repeat(20)
  const counts = { [hThin]: 3, [hOk]: 9 }
  const body = rows => Buffer.concat([Buffer.from('d5:filesd'), ...rows.flatMap(([hash, count]) => [
    Buffer.from('20:'), Buffer.from(hash, 'hex'), Buffer.from(`d8:completei${count}ee`)
  ]), Buffer.from('ee')])
  const scrapeSeeders = async hashes => fetchSeederScrape(hashes, { fetchImpl: async url => {
    const response = new Response(body(hashes.map(hash => [hash, counts[hash]])))
    Object.defineProperty(response, 'url', { value: url })
    return response
  } })
  const scrapedThin = nyaa({ title: '[Thin] Some Show - 04 [1080p]', infoHash: hThin, seeders: null, size: 1600 * MB, host: 'nyaa', trusted: true })
  const scrapedOk = nyaa({ title: '[Ok] Some Show - 04 [1080p]', infoHash: hOk, seeders: null, size: 3000 * MB, host: 'nyaa' })
  for (const pool of [[scrapedThin, scrapedOk], [scrapedOk, scrapedThin]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, cfg, { scrapeSeeders })
    assert.equal(res.ok, true, res.reason)
    assert.equal(res.item.infoHash, hOk)
    assert.ok(res.pick.ranked.every(row => row.hash !== hThin))
  }
  const scrapedOnlyThin = await pickAcceptableRelease([{ ...scrapedThin }], target, cfg, { scrapeSeeders })
  assert.equal(scrapedOnlyThin.ok, true, scrapedOnlyThin.reason)
  assert.equal(scrapedOnlyThin.item.infoHash, hThin)
  // The in-band tier is unchanged: a lone thin in-band release is taken before any oversized one.
  const thinInBand = nyaa({ title: '[ThinC] Some Show - 04 [1080p]', infoHash: '9'.repeat(40), seeders: 2, size: 1200 * MB })
  const inBand = await pickAcceptableRelease([{ ...thinInBand }, { ...ok9 }], target, cfg, { scrapeSeeders: noNet })
  assert.equal(inBand.item?.infoHash, thinInBand.infoHash)
  assert.equal(inBand.pick.sizeFallback, undefined)
})

await okAsync('the oversize tier keeps a thin preferred-resolution rung, never another resolution of any size', async () => {
  // The rung is chosen by liveness, as in band: a thin live 1080p row keeps it, and the
  // override never crosses resolution. 2160p (5x), an unlabelled remux (19x), 480p and 720p
  // are not "a bit larger" at the user's resolution.
  // These pools were sized against the decimal 1500 MB ceiling; one unit here is 1/1500 of the binary
  // standard ceiling (1.5 GiB), so every row keeps its place against the band and every ratio holds.
  const MB = OVERSIZE_POOL_MB
  const H = c => c.repeat(40)
  const target = tgt({ nextEpisode: 4, latestAired: 12, episodes: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const cfg = settings({ autoGrabSize: 'standard', groups: [], allowUntrustedDownloads: true })
  const thin1080 = nyaa({ title: '[Grp] Some Show - 04 [1080p]', infoHash: H('a'), seeders: 4, size: 1600 * MB })
  const others = [
    nyaa({ title: '[Oth] Some Show - 04 [2160p]', infoHash: H('b'), seeders: 50, size: 8000 * MB }),
    nyaa({ title: '[Oth] Some Show - 04 [BD Remux]', infoHash: H('c'), seeders: 50, size: 30000 * MB }),
    nyaa({ title: '[Oth] Some Show - 04 [480p]', infoHash: H('d'), seeders: 50, size: 1550 * MB }),
    nyaa({ title: '[Oth] Some Show - 04 [720p]', infoHash: H('e'), seeders: 50, size: 1700 * MB })
  ]
  const noNet = async () => { throw new Error('no network in selftest') }
  for (const other of others) {
    for (const pool of [[thin1080, other], [other, thin1080]]) {
      const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, cfg, { scrapeSeeders: noNet })
      assert.equal(res.item?.infoHash, thin1080.infoHash, `${other.title}: took ${res.item?.title}`)
      assert.equal(res.pick.sizeFallback.healthOverride, null)
    }
  }
  const all = await pickAcceptableRelease([thin1080, ...others].map(row => ({ ...row })), target, cfg, { scrapeSeeders: noNet })
  assert.equal(all.item?.infoHash, thin1080.infoHash, `took ${all.item?.title}`)
  // A preferred row measured dead leaves the rung, and the next live resolution is taken.
  const dead1080 = { ...thin1080, seeders: 0 }
  const res720 = await pickAcceptableRelease([dead1080, others[3]].map(row => ({ ...row })), target, cfg, { scrapeSeeders: noNet })
  assert.equal(res720.item?.infoHash, others[3].infoHash, `got ${res720.item?.title}`)
  // A floor-passing 1080p peer in the rung: the thin row is not even the smallest any more
  // (the floor preference, exactly as master), so the peer is taken with no override.
  const peer = nyaa({ title: '[Peer] Some Show - 04 [1080p]', infoHash: H('f'), seeders: 40, size: 1900 * MB })
  for (const pool of [[thin1080, peer, ...others], [...others, peer, thin1080]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, cfg, { scrapeSeeders: noNet })
    assert.equal(res.item?.infoHash, peer.infoHash, `got ${res.item?.title}`)
    assert.equal(res.pick.sizeFallback.healthOverride, null)
    assert.equal(res.pick.sizeFallback.smallest.hash, peer.infoHash)
  }
  // A 7-seeder 1080p row clears the floor, so it is the smallest, and the 40-seeder peer at
  // 1.19x replaces it on seeders, in-rung.
  const ok1080 = { ...thin1080, seeders: 7 }
  for (const pool of [[ok1080, peer, ...others], [...others, peer, ok1080]]) {
    const res = await pickAcceptableRelease(pool.map(row => ({ ...row })), target, cfg, { scrapeSeeders: noNet })
    assert.equal(res.item?.infoHash, peer.infoHash, `got ${res.item?.title}`)
    assert.equal(res.pick.sizeFallback.healthOverride, 'seeders')
    assert.equal(res.pick.sizeFallback.smallest.hash, ok1080.infoHash)
  }
})

await okAsync('the oversize health override follows the curation order every ranker uses: SeaDex alt is never traded for trusted', async () => {
  // Review repro P2 / P2b: a SeaDex-alt smallest (untrusted) against a plain Nyaa-trusted
  // release 1.19x its size. Every ranker orders SeaDex above the trusted flag, so the trusted
  // release never replaces it on curation — not with more seeders (P2), and not with far
  // fewer (P2b).
  // These pools were sized against the decimal 1500 MB ceiling; one unit here is 1/1500 of the binary
  // standard ceiling (1.5 GiB), so every row keeps its place against the band and every ratio holds.
  const MB = OVERSIZE_POOL_MB
  const target = tgt({ nextEpisode: 4, latestAired: 12, episodes: 12, titles: ['Some Show'], oversizeIdentity: { rawSearchTitles: ['Some Show'] } })
  const std = settings({ resolution: '1080', autoGrabSize: 'standard', groups: [], allowUntrustedDownloads: true })
  const huge = settings({ resolution: '1080', autoGrabSize: 'huge', groups: [], allowUntrustedDownloads: true })
  const alt = nyaa({ title: '[Alt] Some Show - 04 [1080p]', infoHash: 'a'.repeat(40), seeders: 50, size: 1600 * MB, trusted: false, seadex: true, sourceAnilistId: 1 })
  const tru = nyaa({ title: '[Tru] Some Show - 04 [1080p]', infoHash: 'b'.repeat(40), seeders: 60, size: 1900 * MB, trusted: true })
  const pickOf = async (rows, cfg) => {
    const out = []
    for (const pool of [rows, [...rows].reverse()]) out.push(await pickAcceptableRelease(pool.map(row => ({ ...row })), target, cfg, {}))
    return out
  }
  for (const res of await pickOf([alt, tru], std)) {
    assert.equal(res.item?.infoHash, alt.infoHash, `P2: got ${res.item?.title}`)
    assert.equal(res.pick.sizeFallback.healthOverride, null)
  }
  // In-band control: the comparator itself ranks the SeaDex alt first.
  for (const res of await pickOf([alt, tru], huge)) assert.equal(res.item?.infoHash, alt.infoHash, `P2 control: got ${res.item?.title}`)
  for (const res of await pickOf([{ ...alt, seeders: 200 }, { ...tru, seeders: 6 }], std)) {
    assert.equal(res.item?.infoHash, alt.infoHash, `P2b: got ${res.item?.title}`)
    assert.equal(res.pick.sizeFallback.healthOverride, null)
  }
  // SeaDex-best still outranks a SeaDex alt, as it does in band, once it clears the floor.
  const best = nyaa({ title: '[Best] Some Show - 04 [1080p]', infoHash: 'c'.repeat(40), seeders: 6, size: 1900 * MB, trusted: false, seadex: true, sourceAnilistId: 1, seadexBest: true })
  for (const res of await pickOf([alt, best], std)) {
    assert.equal(res.item?.infoHash, best.infoHash, `best over alt: got ${res.item?.title}`)
    assert.equal(res.pick.sizeFallback.healthOverride, 'curated')
    assert.equal(res.pick.sizeFallback.smallest.hash, alt.infoHash)
  }
  for (const res of await pickOf([alt, { ...best, seeders: 5 }], std)) {
    assert.equal(res.item?.infoHash, alt.infoHash, `best below the floor: got ${res.item?.title}`)
  }
  // A clearly healthier swarm is still its own named reason, whatever the curation.
  for (const res of await pickOf([{ ...alt, seeders: 7 }, { ...tru, seeders: 300 }], std)) {
    assert.equal(res.item?.infoHash, tru.infoHash, `seeders over a thin alt: got ${res.item?.title}`)
    assert.equal(res.pick.sizeFallback.healthOverride, 'seeders')
  }
  // An uncurated smallest still yields to a trusted release.
  const plain = { ...alt, seadex: false }
  for (const res of await pickOf([plain, tru], std)) {
    assert.equal(res.item?.infoHash, tru.infoHash, `trusted over uncurated: got ${res.item?.title}`)
    assert.equal(res.pick.sizeFallback.healthOverride, 'curated')
  }
})

await okAsync('AutoGrab refuses a raw disc dump even when it scores first', async () => {
  // The residual §2 named after the untagged-is-AVC fix: when ranked #1 is a BDMV/ISO dump,
  // the modal pushes it down the head but AutoGrab used to take it. Gate on isIdentifiable
  // directly — display arrangement is not a pick rule.
  const MB = 1000 * 1000
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'] })
  const dump = nyaa({
    title: '[Dump] Some Show - 04 [BDMV]',
    infoHash: 'd1',
    seeders: 200,
    size: 40000 * MB
  })
  const encode = nyaa({
    title: '[StdEnc] Some Show - 04 [1080p]',
    infoHash: 'e1',
    seeders: 10,
    size: 1400 * MB
  })
  const steered = await pickAcceptableRelease(
    [dump, encode],
    target,
    settings({ allowUntrustedDownloads: true, autoGrabSize: '' }),
    {}
  )
  assert.equal(steered.ok, true)
  assert.ok(steered.item.title.startsWith('[StdEnc]'), `expected the encode, got ${steered.item?.title}`)

  const onlyDump = await pickAcceptableRelease(
    [dump],
    target,
    settings({ allowUntrustedDownloads: true, autoGrabSize: '' }),
    {}
  )
  assert.equal(onlyDump.ok, false, `expected a refusal, got ${onlyDump.item?.title}`)
  assert.equal(onlyDump.reason, 'raw_disc')
  assert.ok(reasonInfo('raw_disc')?.label, 'the reason needs user-facing copy')
})

console.log('disc pair in the ladder')
ok('the ladder pins two disc rows and leaves the rest in ranked order', () => {
  // The disc section pins two rows of different category. Past it the list is the
  // comparator's order (owner 2026-10-30): the old disc cap and variety fill reordered the
  // tail, and the variety fill's size band is what promoted small no-name rows.
  const disc = (i, codec) => ({
    title: `[G${i}] Show - 04 [BD 1080p ${codec}]`,
    parseObject: { release_group: `G${i}` },
    seeders: 100 - i,
    size: (2 + i) * 1024 * 1024 * 1024
  })
  const web = (i, codec) => ({
    title: `[W${i}] Show - 04 [WEB 1080p ${codec}]`,
    parseObject: { release_group: `W${i}` },
    seeders: 10 - i,
    size: 900 * 1024 * 1024
  })
  // The pool must be larger than the head, or `rest` simply refills the visible top 10 and
  // the cap looks broken when it is working — `arrangeLadder` arranges, it never filters.
  const pool = [
    ...['x264', 'x265', 'AV1', 'HEVC', 'AVC', 'x264 10bit', 'x265 10bit', 'AV1 10bit',
      'AVC Hi10', 'HEVC Main10', 'x264 8bit', 'x265 12bit'].map((c, i) => disc(i, c)),
    ...['x264', 'HEVC', 'AV1', 'x265', 'AVC', 'HEVC 10bit', 'AV1 10bit', 'x264 10bit'].map((c, i) => web(i, c))
  ]
  const out = arrangeLadder(pool, { topN: 10 })
  const pinned = out.filter((r) => r.ladderSection === 'disc')
  assert.equal(pinned.length, 2)
  assert.notEqual(pinned[0].title.replace(/^\[G\d+\]/, ''), pinned[1].title.replace(/^\[G\d+\]/, ''), 'of different category')
  const unclaimed = out.filter((r) => r.ladderSection === null)
  assert.deepEqual(unclaimed, pool.filter((r) => unclaimed.includes(r)), 'the rest keeps ranked order')
})
ok('the cap never leaves the head short when only disc rows exist', () => {
  // A disc-only pool must still fill: the cap bounds *arrangement*, and everything not
  // promoted keeps its ranked position behind the head. No release becomes unreachable.
  const pool = Array.from({ length: 8 }, (_, i) => ({
    title: `[G${i}] Show - 04 [BD 1080p x26${i % 2}]`,
    parseObject: { release_group: `G${i}` },
    seeders: 50 - i,
    size: 3 * 1024 * 1024 * 1024
  }))
  const out = arrangeLadder(pool, { topN: 10 })
  assert.equal(out.length, pool.length, 'nothing is dropped')
})

console.log('autograb resolution gate')
await okAsync('AutoGrab only ranks releases at the chosen resolution', async () => {
  // The drift this closes: the displayed list *filters* on resolution, AutoGrab only
  // *ranked* by it, so AutoGrab could commit to a row the user can never see. Measured over
  // 30 shows that was most of the cases where its pick was missing from the visible top 10.
  const { pickAcceptableRelease } = await import('./pick.js')
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'], resolution: '1080' })
  const items = [
    // Wrong resolution but otherwise the strongest row: most seeders, trusted.
    nyaa({ title: '[G] Some Show - 04 [2160p]', infoHash: 'aa', seeders: 900 }),
    nyaa({ title: '[G] Some Show - 04 (854x480)', infoHash: 'bb', seeders: 800 }),
    nyaa({ title: '[H] Some Show - 04 [1080p]', infoHash: 'cc', seeders: 5 })
  ]
  const res = await pickAcceptableRelease(items, target, settings({ resolution: '1080' }), {})
  assert.equal(res.ok, true)
  assert.ok(/1080p/.test(res.item.title), `picked ${res.item.title}`)
  assert.ok(!res.event.resolutionFallback, 'no fallback needed when a match exists')

  // Non-vacuous: drop the only matching row and the same pool now yields a 2160p pick,
  // which is exactly what the old behaviour did with the 1080p row present.
  const noMatch = await pickAcceptableRelease(items.slice(0, 2), target, settings({ resolution: '1080' }), {})
  assert.equal(noMatch.ok, true, 'still grabs rather than downloading nothing')
  assert.equal(noMatch.event.resolutionFallback, true, 'and records that the gate was relaxed')
})

console.log('batch detection')
await okAsync('the indexer\'s batch flag beats filename inference', async () => {
  // `[BDMV] … [BD-BOX]` carries no episode token, so `episodeSpanRank` reads it as a single
  // episode. AnimeTosho publishes `is_batch` and actually knows — the parser has always
  // mapped it to `isBatch`, and until now nothing read it.
  const { judgeModalResults } = await import('./modalJudge.js')
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'] })
  const rows = await judgeModalResults([
    nyaa({ title: '[BDMV] Some Show [BD-BOX]', infoHash: 'aa', isBatch: true, seeders: 20 }),
    nyaa({ title: '[G] Some Show - 04 [1080p]', infoHash: 'bb', seeders: 50 }),
    nyaa({ title: '[G] Some Show 01-12 [1080p]', infoHash: 'cc', seeders: 30 })
  ], target, settings(), { usenetOn: false })

  const bdmv = rows.find((r) => r.title.includes('BDMV'))
  const single = rows.find((r) => r.title.includes('- 04'))
  const span = rows.find((r) => r.title.includes('01-12'))
  assert.equal(bdmv?.batch, true, 'the indexer flag makes it a batch')
  assert.equal(single?.batch, false, 'a numbered single episode is not')
  assert.equal(span?.batch, true, 'an explicit range still infers correctly without the flag')
  assert.equal(bdmv?.rawDisc, true, 'a BDMV row is flagged for the modal badge')
  assert.equal(single?.rawDisc, false, 'an ordinary encode is not')

  // Packs stay eligible for the badge. Folding "is a pack" into `type` would have made two
  // thirds of all rows ineligible, and the comparator ranks packs equally on purpose.
  assert.equal(rows.filter((r) => r.type === 'best').length, 1)
})

console.log('modal judging')
await okAsync('the modal still lists rows and crowns exactly one Best Release', async () => {
  // The check the structural-review plan named for removing the modal's discarded pick:
  // `cascadeSearch` no longer computes one on that path, so the badge has to come from
  // `judgeModalResults` alone. Nothing asserted that, which is how a silent regression
  // would have shipped — the list would render fine with no row marked best.
  const { judgeModalResults } = await import('./modalJudge.js')
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'] })
  const items = [
    nyaa({ title: '[SubsPlease] Some Show - 04 (1080p) [ABCD1234].mkv', infoHash: 'aa', seeders: 200, size: '1.4 GiB' }),
    nyaa({ title: '[Erai-raws] Some Show - 04 [1080p][Multiple Subtitle]', infoHash: 'bb', seeders: 90, size: '1.3 GiB' }),
    nyaa({ title: '[Judas] Some Show - 04 [1080p][HEVC x265 10bit]', infoHash: 'cc', seeders: 40, size: '500 MiB' })
  ]
  const rows = await judgeModalResults(items, target, settings(), { usenetOn: false })

  assert.equal(rows.length, 3, 'every matching row should reach the list')
  const best = rows.filter((r) => r.type === 'best')
  assert.equal(best.length, 1, 'exactly one row carries the Best Release badge')
  // The badge must sit on the row the list was ordered by, not a separately chosen one —
  // a badge picked by different rules than the sort lands somewhere other than the top.
  assert.equal(best[0].title, rows[0].title, 'the badge belongs to the top-ranked row')
  assert.ok(!best[0].seadex, 'and never to a curated row — those carry their own badge')
  // Every row must be actionable; a row with no link, hash or NZB is filtered out upstream.
  for (const r of rows) assert.ok(r.link || r.hash || r.nzbUrl, `row is reachable: ${r.title}`)
})
await okAsync('a curated row is never crowned, so the axis sorts cannot show two badges', async () => {
  // The component only re-crowns on its score-ordered modes. Under "Smallest" / "Newest" /
  // "Oldest" / "Batch" it leaves `type` exactly as `judgeModalResults` set it, so if a
  // curated row were crowned here it would reach the card marked `best` and render
  // "Curated Best" and "Best Release" together — which is what the card's old
  // `&& !result.seadex` guard was hiding.
  const { judgeModalResults } = await import('./modalJudge.js')
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'] })
  const items = [
    // Curated *and* the strongest row on every axis, so it wins the comparator outright.
    nyaa({ title: '[Vodes] Some Show - 04 [BD 1080p FLAC]', infoHash: 'aa', seeders: 400, size: '2.0 GiB', seadex: true, seadexBest: true }),
    nyaa({ title: '[SubsPlease] Some Show - 04 (1080p)', infoHash: 'bb', seeders: 120, size: '1.4 GiB' }),
    nyaa({ title: '[Erai-raws] Some Show - 04 [1080p]', infoHash: 'cc', seeders: 30, size: '1.3 GiB' })
  ]
  const rows = await judgeModalResults(items, target, settings(), { usenetOn: false })
  const crowned = rows.filter((r) => r.type === 'best')
  assert.equal(crowned.length, 1, 'exactly one row crowned')
  assert.ok(!crowned[0].seadex, 'and it is not the curated one')
  assert.ok(rows.some((r) => r.seadex), 'the curated row is still listed, just not crowned')
})
await okAsync('a fan re-dub AutoGrab refuses is still offered in the modal', async () => {
  // Refusing to *commit* to a re-dub unattended is not a reason to hide it from someone
  // choosing by hand. A bundle that only *lists* the re-dub among its contents (`(OVAs, The
  // Dawn, Abridged)`) is no re-dub: it is judged as any pack, and its re-dub files are never
  // selected (refusal audit D7). The "possible matches" fold is otherwise last-resort only
  // (`!englishOk`), so a well-served show like Hellsing — 34 accepted rows — would have
  // dropped these silently, which is exactly the case where the fold has to work.
  const { judgeModalResults } = await import('./modalJudge.js')
  const target = tgt({ nextEpisode: 3, latestAired: 10, titles: ['Hellsing Ultimate', 'Hellsing OVA', 'HELLSING'] })
  const items = [
    nyaa({ title: '[ItachiUchiha] Hellsing Ultimate [BDRip 1080p][AV1 OPUS]', infoHash: 'aa', seeders: 32, size: '14.8 GiB' }),
    nyaa({ title: '[izu] Hellsing Ultimate Abridged - Episodes 01-10 [YT-Rip 480p 720p 1080p x264 AAC Eng]', infoHash: 'bb', seeders: 8, size: '1.0 GiB' }),
    nyaa({ title: 'HELLSING Anime (2001-2018) - Complete ORIGINAL and ULTIMATE (OVAs, The Dawn, Abridged) TV Series', infoHash: 'cc', seeders: 4, size: '40 GiB' })
  ]
  const rows = await judgeModalResults(items, target, settings(), { usenetOn: false })
  const abridged = rows.find((r) => r.hash === 'bb')
  const bundle = rows.find((r) => r.hash === 'cc')
  assert.ok(abridged, 'the re-dub is listed even though the real encode passed')
  assert.notEqual(bundle?.rejectReason, 'derivative_work', 'a bundle listing the re-dub among its contents is no re-dub')
  // Folded, flagged and never crowned — the component renders `possibleMatch` in its own
  // "Possibly inaccurate" section.
  for (const r of [abridged]) {
    assert.equal(r.possibleMatch, true)
    assert.equal(r.rejectReason, 'derivative_work')
    assert.equal(r.accuracy, 'low')
    assert.equal(r.type, 'alt')
  }
  const real = rows.find((r) => r.hash === 'aa')
  assert.equal(real?.possibleMatch, false, 'the genuine encode is an ordinary row')
  assert.equal(real?.type, 'best', 'and is still the one crowned')
  // The section shows whenever it has rows (owner, 2026-10-29): an ordinary title miss is
  // listed beside a full list too, in the section, after the re-dubs, and never crowned.
  const withMiss = await judgeModalResults([
    ...items,
    nyaa({ title: '[G] Hellsing Ultimate - 09 [1080p]', infoHash: 'dd', seeders: 5, size: '1.4 GiB' })
  ], target, settings(), { usenetOn: false })
  const miss = withMiss.find((r) => r.hash === 'dd')
  assert.equal(miss?.possibleMatch, true, 'a wrong-episode row is in the section')
  assert.equal(miss?.type, 'alt')
  assert.equal(withMiss.find((r) => r.hash === 'aa')?.type, 'best', 'the genuine encode keeps the badge')
})

console.log('possibly inaccurate')
{
  const { judgeModalResults } = await import('./modalJudge.js')
  const { possiblyInaccurateFromWalk, possiblyInaccurateBadge, possiblyInaccurateWhy, setReleaseIndexNameOnlySource, walkUnprovenReason } = await import('./possiblyInaccurate.js')
  const { selectVerifiedRelease } = await import('./verifiedSelection.js')
  const hex = (/** @type {string} */ c) => c.repeat(40)
  const target = tgt({ nextEpisode: 4, latestAired: 12, titles: ['Some Show'] })
  const pool = () => [
    // The strongest row on every axis: crowned whenever it is allowed in the list.
    nyaa({ title: '[SubsPlease] Some Show - 04 (1080p) [ABCD1234].mkv', infoHash: hex('a'), seeders: 400, size: '1.4 GiB' }),
    nyaa({ title: '[Erai-raws] Some Show - 04 [1080p][Multiple Subtitle]', infoHash: hex('b'), seeders: 90, size: '1.3 GiB' }),
    nyaa({ title: '[Judas] Some Show - 04 [1080p][HEVC x265 10bit]', infoHash: hex('c'), seeders: 40, size: '500 MiB' })
  ]
  /** The record a walk leaves after refusing `hash` for its files (`client.js` stores it on the grab). */
  const record = (/** @type {string} */ hash, reason = 'files_unproven', extra = {}) => ({ infoHash: hash, title: `walk row ${hash.slice(0, 4)}`, reason, size: '1.4 GiB', seeders: 12, ...extra })

  await okAsync('a release the walk refused for its files lands in the section, never crowned', async () => {
    const rows = await judgeModalResults(pool(), target, settings(), { usenetOn: false, unproven: [record(hex('a'))] })
    const refused = rows.find((r) => r.hash === hex('a'))
    assert.equal(refused?.possibleMatch, true, 'in the section')
    assert.equal(refused?.rejectReason, 'files_unproven')
    assert.equal(refused?.type, 'alt', 'never Best Release, though it is the strongest row')
    assert.equal(refused?.accuracy, 'low')
    assert.equal(refused?.title, pool()[0].title, 'listed from the search row the pool has')
    const best = rows.filter((r) => r.type === 'best')
    assert.equal(best.length, 1, 'the list still crowns exactly one row')
    // Ranked and crowned exactly as the same pool without the refused row.
    const without = await judgeModalResults(pool().slice(1), target, settings(), { usenetOn: false })
    assert.equal(best[0].hash, without.find((r) => r.type === 'best')?.hash, 'the strongest row the walk did not refuse')
    assert.deepEqual(rows.filter((r) => !r.possibleMatch).map((r) => r.hash), without.map((r) => r.hash), 'the ranked list is the rest, in order')
    assert.equal(possiblyInaccurateBadge(refused.rejectReason), 'Files don\'t prove this episode')
  })

  await okAsync('a refused release the search did not return is listed from the walk\'s record', async () => {
    const rows = await judgeModalResults(pool(), target, settings(), { usenetOn: false,
      unproven: [record(hex('d'), 'oversized_unproven', { title: 'Some Show S1 BD Box', size: '60 GiB' })] })
    const pack = rows.find((r) => r.hash === hex('d'))
    assert.equal(pack?.possibleMatch, true)
    assert.equal(pack?.rejectReason, 'oversized_unproven')
    assert.equal(possiblyInaccurateBadge(pack.rejectReason), "Pack's files don't prove this episode")
    assert.match(pack.link, /^magnet:\?xt=urn:btih:d{40}/, 'downloadable by hand from its hash')
    // Parsed like a search row: the component's resolution filter and the card read the parse.
    assert.equal(pack.parseObject?.raw?.file_name, 'Some Show S1 BD Box')
    assert.ok(pack.parseObject?.anime_title || pack.parseObject?.animeTitle, 'the recorded title is parsed')
    assert.equal(pack.type, 'alt')
    assert.equal(rows.find((r) => r.type === 'best')?.hash, hex('a'), 'the list is ranked as without the record')
    // A malformed record (bad hash, a reason the walk never records) is dropped, not shown.
    const junk = await judgeModalResults(pool(), target, settings(), { usenetOn: false,
      unproven: [{ infoHash: 'nothex', reason: 'files_unproven' }, record(hex('e'), 'contradicted_delivery')] })
    assert.ok(!junk.some((r) => r.possibleMatch), 'nothing malformed reaches the section')
  })

  await okAsync('the release index\'s name-only answers go to the section (hook, nothing connected by default)', async () => {
    const plain = await judgeModalResults(pool(), target, settings(), { usenetOn: false })
    assert.ok(!plain.some((r) => r.possibleMatch), 'no source connected: no row moves')
    setReleaseIndexNameOnlySource(() => [{ btih: hex('a'), name: 'whatever' }])
    try {
      const rows = await judgeModalResults(pool(), target, settings(), { usenetOn: false })
      const named = rows.find((r) => r.hash === hex('a'))
      assert.equal(named?.rejectReason, 'index_name_only')
      assert.equal(named?.type, 'alt')
      assert.equal(possiblyInaccurateBadge('index_name_only'), 'Matched by name only')
    } finally {
      setReleaseIndexNameOnlySource(null)
    }
  })

  await okAsync('a name-only answer the search did not return is listed from its name; a failing source answers nothing', async () => {
    setReleaseIndexNameOnlySource(() => [{ btih: hex('f'), name: 'Some Show - 04 [Unknown]', size: '700 MiB' }, { btih: 'bad' }])
    try {
      const rows = await judgeModalResults(pool(), target, settings(), { usenetOn: false })
      const named = rows.find((r) => r.hash === hex('f'))
      assert.deepEqual([named?.possibleMatch, named?.rejectReason, named?.title, named?.type], [true, 'index_name_only', 'Some Show - 04 [Unknown]', 'alt'])
      assert.match(named.link, /^magnet:\?xt=urn:btih:f{40}/)
      setReleaseIndexNameOnlySource(() => { throw new Error('index down') })
      assert.ok(!(await judgeModalResults(pool(), target, settings(), { usenetOn: false })).some((r) => r.possibleMatch))
    } finally {
      setReleaseIndexNameOnlySource(null)
    }
  })

  await okAsync('an empty search still yields the section from the walk\'s records alone', async () => {
    const rows = await judgeModalResults([], target, settings(), { usenetOn: false,
      unproven: [record(hex('d'), 'files_unproven', { title: 'Some Show S1 BD Box', uncertainties: ['manifest_unproven_season_numbering'] })] })
    assert.deepEqual(rows.map((r) => [r.hash, r.possibleMatch, r.rejectReason, r.type]), [[hex('d'), true, 'files_unproven', 'alt']])
    // The row carries what the file check left open, for the section's why line.
    assert.deepEqual(rows[0].uncertainties, ['manifest_unproven_season_numbering'])
    assert.equal(possiblyInaccurateWhy(rows[0].rejectReason, rows[0].uncertainties),
      'AutoGrab opened its file list and could not prove it holds this episode (unclear: season numbering).')
    assert.deepEqual(await judgeModalResults([], target, settings(), { usenetOn: false }), [], 'nothing recorded: nothing listed')
    // The built-in search builds that section on an empty pool instead of returning nothing.
    const { readFileSync } = await import('node:fs')
    const search = readFileSync(new URL('./torrentSearch.js', import.meta.url), 'utf8')
    assert.match(search, /return unproven\.length \|\| releaseIndexNameOnlyAnswers\(target\)\.length \? buildResults\(\[\]\) : \[\]/)
  })

  await okAsync('the records are exactly the walk\'s unproven refusals, and never what AutoGrab took', async () => {
    const items = [hex('1'), hex('2'), hex('3'), hex('4')].map((infoHash, i) => ({ title: `Some Show - 04 v${i}`, seeders: 10, infoHash }))
    const files = (/** @type {string} */ verdict) => ({ manifest: { files: [{ path: 'Some Show - 04.mkv' }] }, deliverySelectedFileIndexes: [0],
      deliveryWholePackFallback: false, verification: { verdict, uncertainties: verdict === 'ambiguous' ? ['manifest_unproven_season_numbering'] : [] } })
    const verdicts = ['ambiguous', 'contradicted', 'unavailable', 'verified']
    const walk = await selectVerifiedRelease({ items, initialResult: { ok: true, item: items[0] }, picker: async (rest) => ({ ok: true, item: rest[0] }),
      inspectCandidate: async (item) => files(verdicts[items.indexOf(item)]) })
    assert.equal(walk.ok, true, 'AutoGrab delivers the verified release')
    assert.equal(walk.result.item.infoHash, hex('4'))
    const records = possiblyInaccurateFromWalk(walk)
    assert.deepEqual(records.map((r) => [r.infoHash, r.reason]), [[hex('1'), 'files_unproven']],
      'only the ambiguous one: not the contradicted, not the unreadable, not the delivered')
    assert.deepEqual(records[0].uncertainties, ['manifest_unproven_season_numbering'], 'what the file check left open is kept')
    // The same release refused again with nothing else to take: still never delivered.
    const alone = await selectVerifiedRelease({ items: items.slice(0, 1), initialResult: { ok: true, item: items[0] }, picker: async (rest) => ({ ok: true, item: rest[0] }),
      inspectCandidate: async () => files('ambiguous') })
    assert.equal(alone.ok, false, 'a possibly-inaccurate release is never AutoGrab\'s pick')
    assert.deepEqual(possiblyInaccurateFromWalk(alone).map((r) => r.reason), ['files_unproven'])
    // Oversized: the pick sat above the ceiling (oversized tier, or a pack measured over it).
    assert.equal(walkUnprovenReason({ decision: 'unproven', reason: 'delivery_unproven', verdict: 'ambiguous', oversized: true }), 'oversized_unproven')
    assert.equal(walkUnprovenReason({ decision: 'rejected', reason: 'over_size_band', verdict: 'ambiguous' }), 'oversized_unproven')
    assert.equal(walkUnprovenReason({ decision: 'rejected', reason: 'over_size_band', verdict: 'verified' }), null, 'proven but big is not "possibly"')
    assert.equal(walkUnprovenReason({ decision: 'rejected', reason: 'dead_swarm', verdict: 'ambiguous' }), null)
  })
}

ok('the group ladder opens one rung per step after the episode airs', () => {
  const HOUR = 60 * 60 * 1000
  const airedAt = Date.UTC(2026, 0, 10, 12, 0, 0)
  const target = tgt({ groupScope: 'autograb', airedAt, anilistId: 77 })
  const cfg = settings({
    groups: ['Erai-raws', 'SubsPlease', 'ASW'],
    groupPriority: 'ladder',
    groupLadderStepMins: 180
  })

  // At broadcast the first rung has the episode to itself.
  const atAir = groupLadderAt(target, cfg, airedAt)
  assert.deepEqual(atAir.groups, ['Erai-raws'])
  assert.equal(atAir.gated, true)
  assert.equal(atAir.nextStepAt, airedAt + 3 * HOUR, 'and says when rung 2 joins')

  // A minute short of the step is still one rung — the boundary is not rounded down to it.
  assert.deepEqual(groupLadderAt(target, cfg, airedAt + 3 * HOUR - 60000).groups, ['Erai-raws'])
  assert.deepEqual(groupLadderAt(target, cfg, airedAt + 3 * HOUR).groups, ['Erai-raws', 'SubsPlease'])
  assert.deepEqual(
    groupLadderAt(target, cfg, airedAt + 6 * HOUR).groups,
    ['Erai-raws', 'SubsPlease', 'ASW']
  )

  // Fully open stops promising a next step, but is still a restriction: a ladder that
  // eventually admitted everyone would only be a delay before falling back, which is the
  // opposite of waiting for the group.
  const wideOpen = groupLadderAt(target, cfg, airedAt + 99 * HOUR)
  assert.equal(wideOpen.gated, true)
  assert.equal(wideOpen.nextStepAt, null)
  assert.equal(groupAdmissibleNow('SomeoneElse', target, cfg, airedAt + 99 * HOUR), false)

  assert.equal(groupAdmissibleNow('SubsPlease', target, cfg, airedAt), false)
  assert.equal(groupAdmissibleNow('SubsPlease', target, cfg, airedAt + 3 * HOUR), true)
  // Folded, so the settings list and the parsed release name are one rung.
  assert.equal(groupAdmissibleNow('erai raws', target, cfg, airedAt), true)
})

ok('the ladder gates only unattended runs, and only in ladder mode', () => {
  const airedAt = Date.UTC(2026, 0, 10, 12, 0, 0)
  const cfg = settings({ groups: ['Erai-raws', 'SubsPlease'], groupPriority: 'ladder', groupLadderStepMins: 180 })

  // The modal is a person choosing by hand; the lock is about what runs without them.
  const modal = tgt({ groupScope: 'modal', airedAt, anilistId: 78 })
  assert.equal(groupLadderAt(modal, cfg, airedAt).gated, false)
  assert.equal(groupAdmissibleNow('SubsPlease', modal, cfg, airedAt), true)

  // `equivalent` is the default and must keep the historical meaning exactly.
  const auto = tgt({ groupScope: 'autograb', airedAt, anilistId: 79 })
  const equivalent = settings({ groups: ['Erai-raws', 'SubsPlease'], groupLadderStepMins: 180 })
  assert.equal(equivalent.groupPriority, undefined, 'unset reads as equivalent')
  assert.equal(groupLadderAt(auto, equivalent, airedAt).gated, false)
  assert.equal(groupAdmissibleNow('SubsPlease', auto, equivalent, airedAt), true)
})

ok('a ladder with no clock opens every rung at once; an empty one does not apply', () => {
  const cfg = settings({ groups: ['Erai-raws', 'SubsPlease'], groupPriority: 'ladder', groupLadderStepMins: 180 })

  // AniList carries schedule nodes only for releasing shows and prunes old ones, so a
  // missing `airedAt` is common and says nothing about age. Reading it as "aired just now"
  // would pin the show to rung 1 forever, because the escalation could never run.
  const noClock = tgt({ groupScope: 'autograb', anilistId: 80 })
  const state = groupLadderAt(noClock, cfg)
  assert.deepEqual(state.groups, ['Erai-raws', 'SubsPlease'], 'every rung, immediately')
  assert.equal(state.nextStepAt, null, 'and no step to wait for')
  assert.equal(groupAdmissibleNow('SubsPlease', noClock, cfg), true)
  // Losing the clock loosens the *timing*, not the choice of groups.
  assert.equal(groupAdmissibleNow('ASW', noClock, cfg), false)

  // Nothing configured and nothing learned is no preference to enforce, and refusing
  // everything would be a lock the user never asked for.
  const bare = tgt({ groupScope: 'autograb', airedAt: Date.now(), anilistId: 81 })
  const empty = settings({ groups: [], groupPriority: 'ladder' })
  assert.equal(groupLadderAt(bare, empty).gated, false)
  assert.equal(groupAdmissibleNow('Anyone', bare, empty), true)
})

ok('a one-group ladder means that group and no other, forever', () => {
  // The settings screen says as much ("nothing else will ever be taken"), and it falls out
  // of the same rule: the ladder is fully open from the start and contains one name.
  const cfg = settings({ groups: ['Erai-raws'], groupPriority: 'ladder', groupLadderStepMins: 180 })
  const target = tgt({ groupScope: 'autograb', airedAt: Date.UTC(2020, 0, 1), anilistId: 86 })
  assert.equal(groupAdmissibleNow('Erai-raws', target, cfg), true)
  assert.equal(groupAdmissibleNow('SubsPlease', target, cfg), false)
})

ok('ladder SubsPlease also admits HorribleSubs', () => {
  const cfg = settings({ groups: ['SubsPlease'], groupPriority: 'ladder', groupLadderStepMins: 180 })
  const target = tgt({ groupScope: 'autograb', airedAt: Date.UTC(2018, 0, 1), anilistId: 87 })
  assert.equal(groupAdmissibleNow('SubsPlease', target, cfg), true)
  assert.equal(groupAdmissibleNow('HorribleSubs', target, cfg), true)
  assert.equal(groupAdmissibleNow('Erai-raws', target, cfg), false)
  // Listing both names still collapses to one rung — same family.
  const both = settings({
    groups: ['SubsPlease', 'HorribleSubs', 'Erai-raws'],
    groupPriority: 'ladder',
    groupLadderStepMins: 180
  })
  assert.deepEqual(groupLadderRungs(target, both), ['SubsPlease', 'Erai-raws'])
})

ok('the group being watched leads the ladder, wherever it sits in the list', () => {
  const HOUR = 60 * 60 * 1000
  const airedAt = Date.UTC(2026, 0, 10, 12, 0, 0)
  // A group pinned for *this show* is a more specific statement than the global list, so it
  // takes rung 1 even though the list puts it third.
  const target = tgt({
    groupScope: 'autograb',
    airedAt,
    anilistId: 82,
    preferredGroup: 'ASW'
  })
  const cfg = settings({
    groups: ['Erai-raws', 'SubsPlease', 'ASW'],
    groupPriority: 'ladder',
    groupLadderStepMins: 180
  })
  const rungs = groupLadderRungs(target, cfg)
  assert.deepEqual(rungs, ['ASW', 'Erai-raws', 'SubsPlease'], 'led by the pinned group, listed once')
  assert.equal(groupAdmissibleNow('ASW', target, cfg, airedAt), true)
  assert.equal(groupAdmissibleNow('Erai-raws', target, cfg, airedAt), false)
  assert.equal(groupAdmissibleNow('Erai-raws', target, cfg, airedAt + 3 * HOUR), true)

  // A blacklisted rung can only stall the ladder, so it is not a rung.
  const blocked = settings({
    groups: ['Erai-raws', 'SubsPlease'],
    blacklistGroups: ['Erai-raws'],
    groupPriority: 'ladder',
    groupLadderStepMins: 180
  })
  assert.deepEqual(groupLadderRungs(tgt({ groupScope: 'autograb', anilistId: 83 }), blocked), ['SubsPlease'])
})

ok('a held episode says what it is waiting for and when that widens', () => {
  const HOUR = 60 * 60 * 1000
  const airedAt = Date.UTC(2026, 0, 10, 12, 0, 0)
  const target = tgt({ groupScope: 'autograb', airedAt, anilistId: 84 })
  const cfg = settings({
    groups: ['Erai-raws', 'SubsPlease'],
    groupPriority: 'ladder',
    groupLadderStepMins: 180
  })
  // Waiting indefinitely means a show can sit still for days. "Nothing happened" with no
  // stated cause is indistinguishable from a broken search, so the hold has to be legible.
  const held = heldForGroupDetail(target, cfg, airedAt)
  assert.equal(held.waitingFor, 'Erai-raws')
  // `heldUntil` is when the hold may reach the banner: a day after airing, later than the 3h step.
  assert.equal(held.heldUntil, airedAt + DECISION_DELAY_MS)
  assert.match(held.message, /SubsPlease/, 'and names the group that joins next')

  // A fully open ladder has no further step, but its hold still ends: 24 hours after airing it
  // becomes a pending decision. With no end stated, the banner never fired for a group that
  // never came.
  const open = heldForGroupDetail(target, cfg, airedAt + 3 * HOUR)
  assert.equal(open.waitingFor, 'Erai-raws, SubsPlease')
  assert.equal(open.heldUntil, airedAt + DECISION_DELAY_MS, 'a fully open ladder holds until a day after airing')
  // A step later than the day keeps the hold to the step: the app is still widening the search.
  const slow = settings({ groups: ['Erai-raws', 'SubsPlease'], groupPriority: 'ladder', groupLadderStepMins: 1440 + 60 })
  assert.equal(heldForGroupDetail(target, slow, airedAt).heldUntil, airedAt + 25 * HOUR)
  // No airing clock: no end is stated, and the decision clock (first attempt) decides.
  assert.equal(heldForGroupDetail(tgt({ groupScope: 'autograb', anilistId: 88 }), cfg).heldUntil, undefined)

  // The ladder's own hold, end to end on the banner rule: held a day, then a decision.
  const row = (detail) => ({ anilistId: 84, episode: 4, status: 'skipped', reason: 'wrong_group', detail, updatedAt: airedAt + 23 * HOUR })
  const at = (now) => pendingDecisions([row(heldForGroupDetail(target, cfg, airedAt + 3 * HOUR))], { now, airedAt: () => airedAt }).length
  assert.equal(at(airedAt + 23 * HOUR), 0)
  assert.equal(at(airedAt + 25 * HOUR), 1)
})

ok('the group a show was last played in gates unattended grabs in the default mode', () => {
  const HOUR = 60 * 60 * 1000
  const airedAt = Date.UTC(2026, 0, 10, 12, 0, 0)
  const cfg = settings({ groups: ['SubsPlease', 'Erai-raws'], groupLadderStepMins: 180 })
  assert.equal(cfg.groupPriority, undefined, 'the default mode')
  const id = 89
  rememberGroup(id, 'Erai-raws', 3)
  try {
    const auto = tgt({ groupScope: 'autograb', airedAt, anilistId: id })
    const state = groupLadderAt(auto, cfg, airedAt + 99 * HOUR)
    assert.equal(state.gated, true, 'a last-played group is a gate, not a ranking preference')
    assert.deepEqual(state.groups, ['Erai-raws'])
    // Never a silent fall back: SubsPlease is listed and present, and still not taken, however late.
    assert.equal(groupAdmissibleNow('SubsPlease', auto, cfg, airedAt + 99 * HOUR), false)
    assert.equal(groupAdmissibleNow('erai raws', auto, cfg, airedAt), true)
    assert.equal(groupAdmissibleNow('', auto, cfg, airedAt), false, 'an unnamed group is not the one waited for')
    // The modal is someone choosing by hand.
    assert.equal(groupAdmissibleNow('SubsPlease', tgt({ groupScope: 'modal', airedAt, anilistId: id }), cfg, airedAt), true)

    const held = heldForGroupDetail(auto, cfg, airedAt)
    assert.equal(held.waitingFor, 'Erai-raws')
    assert.match(held.message, /last played/)
    assert.equal(held.heldUntil, airedAt + DECISION_DELAY_MS, 'the banner fires a day after airing')

    // A group pinned for the show is admitted beside it, or the pin could never move the show.
    const pinned = settings({ groups: [], perShow: { [id]: { autoGrabGroup: 'ASW' } } })
    assert.deepEqual(groupLadderAt(auto, pinned, airedAt).groups, ['Erai-raws', 'ASW'])
    assert.equal(groupAdmissibleNow('ASW', auto, pinned, airedAt), true)
    assert.equal(groupAdmissibleNow('SubsPlease', auto, pinned, airedAt), false)
  } finally {
    clearGroup(id)
  }
  // No last-played group: the full logic, ungated — and a pin alone is a preference, not a gate.
  const fresh = tgt({ groupScope: 'autograb', airedAt, anilistId: id })
  assert.equal(groupLadderAt(fresh, cfg, airedAt).gated, false)
  assert.equal(groupLadderAt(fresh, settings({ perShow: { [id]: { autoGrabGroup: 'ASW' } } }), airedAt).gated, false)
  // A run-level lock (a multi-episode download's first group) is the run's last-played group.
  const locked = tgt({ groupScope: 'autograb', airedAt, anilistId: id, preferredGroup: 'Erai-raws' })
  assert.equal(groupAdmissibleNow('SubsPlease', locked, cfg, airedAt), false)
})

await okAsync('AutoGrab holds an episode whose last-played group is absent, instead of taking another', async () => {
  const id = 90
  const cfg = settings({ groups: ['SubsPlease', 'Erai-raws'], resolution: '' })
  const items = [nyaa({ title: '[SubsPlease] Some Show - 04 (1080p)', infoHash: 'cc', seeders: 120, size: '1.4 GiB' })]
  const target = tgt({ groupScope: 'autograb', airedAt: Date.now() - 48 * 60 * 60 * 1000, anilistId: id, nextEpisode: 4, latestAired: 12, titles: ['Some Show'] })
  // Control: nothing learned, the full logic takes SubsPlease.
  assert.equal((await pickAcceptableRelease(items, target, cfg)).ok, true)
  assert.equal(await hasAcceptableRelease(items, target, cfg), true)
  rememberGroup(id, 'Erai-raws', 3)
  try {
    const pick = await pickAcceptableRelease(items, target, cfg)
    assert.equal(pick.ok, false, 'the other group is not taken')
    const skip = pick.skips?.find((s) => s.reason === 'wrong_group')
    assert.ok(skip, 'the hold is reported as wrong_group')
    assert.equal(skip.detail?.waitingFor, 'Erai-raws')
    assert.equal(skip.detail?.heldUntil, target.airedAt + DECISION_DELAY_MS)
    assert.equal(await hasAcceptableRelease(items, target, cfg), false, 'and the cascade does not stop early on it')
    // The group it waits for arrives: taken.
    const arrived = [...items, nyaa({ title: '[Erai-raws] Some Show - 04 [1080p]', infoHash: 'dd', seeders: 30, size: '1.3 GiB' })]
    const taken = await pickAcceptableRelease(arrived, target, cfg)
    assert.equal(taken.ok, true)
    assert.equal(taken.item?.infoHash, 'dd')
  } finally {
    clearGroup(id)
  }
})

ok('the decision clock is the airing time, else the first attempt', () => {
  const HOUR = 60 * 60 * 1000
  const airedAt = Date.UTC(2026, 0, 10, 12, 0, 0)
  const first = airedAt + 2 * HOUR
  const ev = { anilistId: 1, episode: 4, status: 'skipped', reason: 'wrong_group', firstAttemptAt: first, updatedAt: airedAt + 70 * HOUR }
  const releasing = (nodes = []) => ({ status: 'RELEASING', airingSchedule: { nodes } })
  // The schedule node for that episode.
  assert.equal(decisionClock(ev, releasing([{ episode: 3, airingAt: 1 }, { episode: 4, airingAt: airedAt / 1000 }])), airedAt)
  // No node cached (the lean list query carries none): the airing time the sweep recorded.
  assert.equal(decisionClock({ ...ev, airedAt }, releasing()), airedAt)
  assert.equal(decisionClock({ ...ev, airedAt }, null), airedAt)
  // Neither: the first attempt — never the row's updatedAt, which every sweep rewrites, and
  // which pushed the decision a day further out on every poll.
  assert.equal(decisionClock(ev, releasing()), first)
  // Back-catalogue: the first attempt, giving the sweeps a day before the user is asked.
  assert.equal(decisionClock({ ...ev, airedAt: Date.UTC(2011, 0, 1) }, { status: 'FINISHED' }), first)
  // A row written before firstAttemptAt existed falls back to its timestamp.
  assert.equal(decisionClock({ anilistId: 1, episode: 4, updatedAt: 5 }, null), 5)

  // On the banner rule: a day after the first attempt, however many sweeps rewrote the row since.
  const queue = [{ ...ev, reason: 'no_match' }]
  const clock = (e) => decisionClock(e, releasing())
  assert.equal(pendingDecisions(queue, { now: first + 23 * HOUR, airedAt: clock }).length, 0)
  assert.equal(pendingDecisions(queue, { now: first + 25 * HOUR, airedAt: clock }).length, 1)
})

ok('a used-up dead-swarm cap holds the episode and feeds the banner', () => {
  const HOUR = 60 * 60 * 1000
  const now = Date.UTC(2026, 0, 10, 12, 0, 0)
  // The status bridge's cycle: each dead pick adds one; the last allowed one is `skipped`.
  let row = { anilistId: 1, episode: 4, status: 'queued', updatedAt: now - DEAD_SWARM_MS - 1 }
  const stalled = { progress: 0, numSeeders: 0 }
  for (let pick = 1; pick <= MAX_DEAD_RETRIES; pick++) {
    const { dead, exhausted } = deadSwarmVerdict(stalled, row, { now })
    assert.equal(dead, true)
    row = { ...row, status: exhausted ? 'skipped' : 'failed', reason: 'dead_swarm', deadRetries: (Number(row.deadRetries) || 0) + 1 }
    assert.equal(deadRetriesExhausted(row), pick === MAX_DEAD_RETRIES, `pick ${pick}`)
    // The sweep picks the next release; the row's count carries over (the ledger merges rows).
    if (pick < MAX_DEAD_RETRIES) row = { ...row, status: 'queued', reason: undefined, updatedAt: now - DEAD_SWARM_MS - 1 }
  }
  // Only a used-up cap holds: an earlier dead pick stays retriable, and so does any other skip.
  assert.equal(deadRetriesExhausted({ status: 'failed', reason: 'dead_swarm', deadRetries: 1 }), false)
  assert.equal(deadRetriesExhausted({ status: 'skipped', reason: 'no_match', deadRetries: 9 }), false)
  assert.equal(deadRetriesExhausted(null), false)
  // The held row is a decision once its clock has run a day.
  assert.equal(pendingDecisions([row], { now: now + 25 * HOUR, airedAt: () => now }).length, 1)
  assert.equal(pendingDecisions([row], { now: now + 25 * HOUR, airedAt: () => now })[0].reason, 'dead_swarm')
})

ok('a hand grab that took nothing hands its episode to the picker', () => {
  const res = { ok: true, matched: 0, enqueued: 0, misses: [{ anilistId: 7, episode: 3, reason: 'wrong_group' }, { anilistId: 8, episode: 1, reason: 'no_match' }] }
  const picked = withManualPicker(res, 7, 3)
  assert.deepEqual(picked.picker, { anilistId: 7, episode: 3, reason: 'wrong_group' })
  assert.equal(picked.reason, 'wrong_group', 'the toast says why')
  // Another show's miss in a sweep already running is not this click's.
  assert.equal(withManualPicker(res, 9, 1).picker, undefined)
  assert.equal(withManualPicker(res, 7, 4).picker, undefined)
  assert.equal(withManualPicker(res, 8).picker?.episode, 1, 'no episode asked: any episode of that show')
  assert.equal(withManualPicker({ ok: true }, 7, 3).picker, undefined)
})

await okAsync('AutoGrab holds a later rung until the step elapses, then takes it', async () => {
  const HOUR = 60 * 60 * 1000
  const cfg = settings({
    groups: ['Erai-raws', 'SubsPlease'],
    groupPriority: 'ladder',
    groupLadderStepMins: 180,
    resolution: ''
  })
  const items = [nyaa({ title: '[SubsPlease] Some Show - 04 (1080p)', infoHash: 'bb', seeders: 120, size: '1.4 GiB' })]

  // Fresh episode: only Erai-raws may be committed to, so the one SubsPlease row is held —
  // reported, not silently dropped, and with the reason code the UI already explains.
  const fresh = tgt({
    groupScope: 'autograb',
    airedAt: Date.now(),
    anilistId: 85,
    nextEpisode: 4,
    latestAired: 12,
    titles: ['Some Show']
  })
  const heldPick = await pickAcceptableRelease(items, fresh, cfg)
  assert.equal(heldPick.ok, false, 'nothing is committed while rung 1 is still alone')
  const heldSkip = heldPick.skips?.find((s) => s.reason === 'wrong_group')
  assert.ok(heldSkip, 'the held row is reported, not silently dropped')
  assert.equal(heldSkip.detail?.waitingFor, 'Erai-raws')
  assert.equal(heldSkip.group, 'SubsPlease')

  // The same row, once the step has elapsed, is taken normally.
  const aged = { ...fresh, airedAt: Date.now() - 4 * HOUR }
  const takenPick = await pickAcceptableRelease(items, aged, cfg)
  assert.equal(takenPick.ok, true, 'rung 2 is committed to once it opens')
  assert.equal(takenPick.item?.infoHash, 'bb')

  // And the cascade's stop-early gate agrees with the picker in both states, or it would
  // end the search on a row that is about to be held.
  assert.equal(await hasAcceptableRelease(items, fresh, cfg), false)
  assert.equal(await hasAcceptableRelease(items, aged, cfg), true)
})

await okAsync('exported grab rules carry how the group list should be read', async () => {
  const { exportGrabRules, parseGrabRulesImport } = await import('./grabRules.js')
  const rules = exportGrabRules(settings({
    groups: ['Erai-raws', 'SubsPlease'],
    groupPriority: 'ladder',
    groupLadderStepMins: 90
  }))
  // The same four names mean "rank these higher" or "hold the episode for each in turn"
  // depending on the mode, so a list exported without it imports as a different rule.
  assert.equal(rules.groupPriority, 'ladder')
  assert.equal(rules.groupLadderStepMins, 90)

  const back = parseGrabRulesImport(JSON.stringify(rules))
  assert.ok(back.ok)
  assert.equal(back.patch.groupPriority, 'ladder')
  assert.equal(back.patch.groupLadderStepMins, 90)

  // A file predating the ladder leaves both alone rather than forcing a default onto them.
  const legacy = parseGrabRulesImport({ kind: 'shiru-seasonal-grab-rules', groups: ['ASW'] })
  assert.ok(legacy.ok)
  assert.equal(legacy.patch.groupPriority, undefined)
  assert.equal(legacy.patch.groupLadderStepMins, undefined)

  // A hand-edited zero step would open every rung at once — a ladder that is not one.
  const clamped = parseGrabRulesImport({ groups: [], groupLadderStepMins: 0 })
  assert.ok(clamped.ok)
  assert.equal(clamped.patch.groupLadderStepMins, 5)
})

console.log('the title a web-rip carries beside its own')
await okAsync('an alias tail naming the entry in full identifies the release', async () => {
  // Streaming rips are published under the service's English name and append the original
  // title in a trailing parenthetical. Anitomy reports the headline only, so the row was
  // refused with the matching spelling written on it. Measured on the 2020-2026 non-TV
  // corpus: 15 entries had every copy of themselves rejected exactly this way.
  const target = tgt({ nextEpisode: 1, latestAired: 1, format: 'ONA', titles: ['Tsuru ga Mau Yoru ni'] })
  const title = '[G] Gratitude of the Crane in Timeless (Tsuru ga Mau Yoru ni) [Web 1080p AAC].mkv'
  const parsed = await parseReleaseTitle(title)
  assert.notEqual(parsed.animeTitle, 'Tsuru ga Mau Yoru ni')
  const r = await resolveReleaseToTarget(parsed, target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, true)
})
await okAsync('a `|` alias list is read segment by segment', async () => {
  const target = tgt({ nextEpisode: 1, latestAired: 26, format: 'ONA', titles: ['Xianwu Dizun'] })
  const title = '[G] Legend of Xianwu (Xian Wu Chuan | Xianwu Dizun) [01-26 END] [1080p]'
  const r = await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, true)
})
await okAsync('an alias tail that only names the franchise is not this entry', async () => {
  // The rule is exact equality against a whole target title, never containment — an alias
  // tail is precisely where a franchise lists its *other* entries. A sub-arc must keep
  // refusing the parent's rows, or every arc inherits the whole series.
  const target = tgt({ nextEpisode: 1, latestAired: 12, format: 'ONA', titles: ['Fei Ren Zai: Lichun Pian'] })
  const title = '[G] Nonhuman - S01E01-S02E48 (非人哉; Fei Ren Zai) [WEB-DL 1080P AVC, AAC, SUB][BATCH]'
  const r = await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, false)
})
await okAsync('decoration in the tail is too short to be mistaken for a title', async () => {
  // `(Multi-Subs)`, `(Batch)`, a bare year: the 6-character floor is what keeps the tail
  // from matching a target whose name happens to be that short.
  const target = tgt({ nextEpisode: 1, latestAired: 1, format: 'MOVIE', titles: ['Batch'] })
  const title = '[G] Some Unrelated Film (2021) [1080p] (Batch)'
  const r = await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, false)
})

console.log('a season digit that is the entry\'s own name')
await okAsync('the season gate waives a number the target title owns', async () => {
  // `Teekyuu 4 Specials` is an AniList entry whose name carries the 4. Read as "season 4"
  // against a target with no season of its own, the show's own name became the evidence
  // for refusing its only release — every Teekyuu N Specials entry missed this way.
  const target = tgt({ nextEpisode: 1, latestAired: 2, format: 'SPECIAL', titles: ['Teekyuu 4 Specials'] })
  const title = 'Teekyuu 4 Specials [BD 720p AAC] Soft English subtitles'
  const r = await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, true)
})
await okAsync('a different installment fails the same test and stays refused', async () => {
  // The waiver is evidence-based, not a blanket exemption: no target title owns the 5, so
  // the digit is read as a season again and the neighbouring entry is rejected.
  const target = tgt({ nextEpisode: 1, latestAired: 2, format: 'SPECIAL', titles: ['Teekyuu 4 Specials'] })
  const title = 'Teekyuu 5 Specials [BD 720p AAC] Soft English subtitles'
  const r = await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, false)
})

console.log('Part N as an installment label')
await okAsync('a split theatrical release labels its installment with Part, not Movie', async () => {
  // Recap films ship as "… - Recap Part 2"; the installment gate only read `Movie N`, so
  // the only releases of Bocchi the Rock! Re:Re: were refused as the wrong episode.
  const target = tgt({
    nextEpisode: 1,
    latestAired: 1,
    format: 'MOVIE',
    absoluteEpisode: 2,
    titles: ['Bocchi the Rock! Re:Re:', 'BOCCHI THE ROCK! Recap Part 2']
  })
  const title = '[G] Bocchi the Rock - Recap Part 2 [1080p CR WEBRip HEVC EAC3][MultiSub].mkv'
  const r = await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, true)
  assert.equal(r.episode, 1)
})
await okAsync('Part 1 does not satisfy the Part 2 installment', async () => {
  const target = tgt({
    nextEpisode: 1,
    latestAired: 1,
    format: 'MOVIE',
    absoluteEpisode: 2,
    titles: ['Bocchi the Rock! Re:Re:', 'BOCCHI THE ROCK! Recap Part 2']
  })
  const title = '[G] Bocchi the Rock - Recap Part 1 [1080p CR WEBRip HEVC EAC3][MultiSub].mkv'
  const r = await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, false)
})

console.log('CJK counters on the episode field')
ok('a counter that counts inside the work is an episode', () => {
  // Anitomy returns the counter attached to the digit. 話/集/巻 index within this entry…
  assert.equal(parseEpisodeField('1巻').single, 1)
  assert.equal(parseEpisodeField('12話').single, 12)
  assert.equal(parseEpisodeField('09集').single, 9)
})
ok('a counter that counts works is not an episode', () => {
  // …while 季/部/期 say *which* entry this is. Parsing those would make season 2 look
  // like episode 2 — the numbering mistake this module exists to prevent.
  assert.equal(parseEpisodeField('2季').single, null)
  assert.equal(parseEpisodeField('2部').single, null)
  assert.equal(parseEpisodeField('3期').single, null)
  assert.equal(parseEpisodeField('2季').lo, null)
})
await okAsync('a volume-numbered OVA resolves to the episode it states twice', async () => {
  const target = tgt({ nextEpisode: 1, latestAired: 2, format: 'OVA', titles: ['Real Eroge Situation! 2 The Animation'] })
  const title = '[G] Real Eroge Situation! 2 The Animation - 01 (リアルエロゲシチュエーション！2 THE ANIMATION 第1巻) - English Softsubs'
  const r = await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, true)
})
await okAsync('an abbreviation the title ends on keeps its number, off the episode field', async () => {
  // "No. 6" splits into title "No." + episode 6, so every NO.6 pack read as episode 6 and
  // was refused as the wrong one — the full "TV + Extras" BD remux among them. The number
  // has to go back on the title as well: clearing it alone leaves "No.", which stops being
  // the wrong episode only to become the wrong show.
  const packed = await parseReleaseTitle('[cal@izuAnime] No. 6 (2011) - TV + Extras [JP Blu-Ray Remux]')
  assert.equal(packed.episodeNumber, '')
  assert.equal(packed.animeTitle, 'No.6')
  const sub = await parseReleaseTitle('Blue Submarine No. 6 [BD 1080p][Batch]')
  assert.equal(sub.episodeNumber, '')
  assert.equal(sub.animeTitle, 'Blue Submarine No.6')
})
ok('a decorative mark gets a folded stem beside the one that keeps it', () => {
  // The mark is real in release names — all 41 nyaa rows for `yuru yuri ♪` carry one — so it
  // cannot just be folded away. But the folded spelling is a search superset (19 rows → 75),
  // so both run: the parent keeps `♪♪` as the season-2 marker, the variant reaches the rows
  // that drop it. Parent first, variant directly behind it.
  assert.deepEqual(
    expandTitleVariants(['Yuru Yuri♪♪'], {}).searchQueries,
    ['yuru yuri♪♪', 'yuru yuri']
  )
  assert.deepEqual(
    expandTitleVariants(['xxxHOLiC◆Kei'], {}).searchQueries,
    ['xxxholic◆kei', 'xxxholic kei']
  )
  // Nothing to fold — no second stem spent out of the query budget.
  assert.deepEqual(expandTitleVariants(['Bocchi the Rock!'], {}).searchQueries, ['bocchi the rock'])
})
ok('an inner hyphen gets a stem that keeps it, beside the spaced one', () => {
  // Nyaa phrase search ignores punctuation except a hyphen with no spaces around it — that
  // one is inside the token. The fold spaces it, so 1,331 of 1,332 hyphenated entries had no
  // stem that could match a release spelling the hyphen ("Go-toubun no Hanayome": 0 rows
  // spaced, 75 hyphenated). Emitted beside, not instead: "Tenchi Muyo! Ryo-Ohki" measures the
  // other way round (6 spaced, 0 hyphenated), so neither spelling is right in general.
  assert.deepEqual(
    expandTitleVariants(['Go-toubun no Hanayome'], {}).searchQueries,
    ['go toubun no hanayome', 'go-toubun no hanayome']
  )
  assert.deepEqual(
    expandTitleVariants(['Gaikotsu Shotenin Honda-san OVA'], {}).searchQueries,
    ['gaikotsu shotenin honda san ova', 'gaikotsu shotenin honda-san ova']
  )
  assert.deepEqual(expandTitleVariants(['Sword Art Online'], {}).searchQueries, ['sword art online'])
})
ok('the hyphen gate skips joins too short to discriminate', () => {
  // A stem costs a slot out of a budget the 75-row cap already makes scarce, so a two-run
  // join that adds no narrowing power does not get one.
  assert.equal(hyphenatedStemVariant('Go-toubun no Hanayome'), 'go-toubun no hanayome')
  assert.equal(hyphenatedStemVariant('Honda-san'), 'honda-san')
  assert.equal(hyphenatedStemVariant('EX-ARM'), null)
  assert.equal(hyphenatedStemVariant('K-On!'), null)
  assert.equal(hyphenatedStemVariant('e-1 test'), null)
  // No inner hyphen at all — a spaced dash is a separate token, not this shape.
  assert.equal(hyphenatedStemVariant('Non Non Biyori'), null)
  assert.equal(hyphenatedStemVariant('Bear - Punch!'), null)
})
ok('spelling variants never cost a real stem its slot', () => {
  // Variants are extra spellings of stems already running, so when the ladder is full they
  // are shed from the tail rather than pushing a distinct title out of the budget.
  const many = ['Go-toubun no Hanayome', 'Quintessential Quintuplets', 'Gotoubun', '5-toubun no Hanayome']
  const out = expandTitleVariants(many, {}).searchQueries
  assert.ok(out.length <= 8, `expected <= 8 stems, got ${out.length}`)
  // The primary title's own stem survives regardless of how many variants wanted a slot.
  assert.equal(out[0], 'go toubun no hanayome')
})
ok('the decorative-mark variant is stateless across calls', () => {
  // The mark class is a /g regex; `test`ing it would carry lastIndex and answer differently
  // on alternate calls for the same string.
  assert.equal(decorativeMarkVariant('yuru yuri♪♪'), 'yuru yuri')
  assert.equal(decorativeMarkVariant('yuru yuri♪♪'), 'yuru yuri')
  assert.equal(decorativeMarkVariant('bocchi the rock'), null)
  // Left out on purpose: these read as words, and 〇 is a real numeral.
  assert.equal(decorativeMarkVariant('minarai kishi♀'), null)
  assert.equal(decorativeMarkVariant('ma〇ko'), null)
})
await okAsync('a stated episode survives a title that ends in a number', async () => {
  // The other side of the same rule: these end on the digit, not on the abbreviation, so
  // the dashed episode is real and must not be cleared.
  assert.equal((await parseReleaseTitle('[Erai-raws] Kaiju No. 8 - 01 [1080p]')).episodeNumber, '01')
  assert.equal((await parseReleaseTitle('Blue Submarine No. 6 - 01')).episodeNumber, '01')
  assert.equal((await parseReleaseTitle('[Doki] Bakuman. - 05 [1280x720]')).episodeNumber, '05')
  assert.equal((await parseReleaseTitle('[Judas] Komi-san wa, Komyushou desu. 2 - 04')).episodeNumber, '04')
})

console.log('coverage roadmap: season digit, continuous cour, comma head')
await okAsync('第N部 names the installment, not episode N', async () => {
  // GM-Team puts the whole title inside brackets; anitomy returns episode "2部" and the
  // season reader lifts 2. absoluteEpisode=2 marks this as installment 2 — comparing
  // season 2 against default want=1 used to refuse the only rip of the film.
  const target = tgt({
    nextEpisode: 1,
    latestAired: 1,
    format: 'ONA',
    absoluteEpisode: 2,
    titles: ['Lie Yang Tiandao II', 'The Rule of Burning Sun II'],
    nativeTitles: ['烈阳天道Ⅱ']
  })
  const title = '[GM-Team][国漫][烈阳天道 第2部][The Rule of Burning Sun Ⅱ][Movie][AVC][GB][1080P]'
  const r = await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, true)
  assert.equal(r.episode, 1)
})
await okAsync('a season digit read as the episode still names the season pack', async () => {
  // Anitomy lifts the trailing 2 of `Wo Shi Da Shenxian 2` as episode 2. Clearing it as
  // title identity left an unnumbered 16-episode show that soft-pack refused.
  const target = tgt({
    nextEpisode: 1,
    latestAired: 16,
    format: 'ONA',
    seasonHint: 2,
    absoluteEpisode: 17,
    titles: ['Wo Shi Da Shenxian 2', 'I Am a Great God 2']
  })
  const title = '[AniArchive] Wo Shi Da Shenxian 2 [www][1920x1080][HEVC 10bit] (我是大神仙 第二季) (I Am a Great God 2)'
  const r = await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, true)
  assert.equal(r.episode, 1)
})
await okAsync('a title number that is also a stated episode does not waive the episode gate', async () => {
  // The waiver above reads a trailing digit as title text and clears the episode. When the
  // release *also* states that number as its episode the digit is doing both jobs, and
  // clearing it handed the row over as whatever episode was asked for: want 1 returned
  // episode 1, want 3 returned episode 3, from the same episode-2 file. 279 entries in the
  // MAL-top corpus carry a bare trailing number <= their episode count, several in the top 100.
  const bnha = (want) => tgt({
    nextEpisode: want,
    latestAired: 25,
    format: 'TV',
    titles: ['Boku no Hero Academia 2', 'My Hero Academia 2']
  })
  const ep2 = '[HorribleSubs] Boku no Hero Academia 2 - 02 [1080p].mkv'
  const wrong = await resolveReleaseToTarget(await parseReleaseTitle(ep2), bnha(1), { host: 'nyaa', releaseTitle: ep2 })
  assert.equal(wrong.ok, false)
  assert.equal(wrong.reason, 'wrong_episode')
  // Assert the episode, not just ok: the bug was that it returned whatever was asked for.
  assert.equal(wrong.episode, undefined)

  const right = await resolveReleaseToTarget(await parseReleaseTitle(ep2), bnha(2), { host: 'nyaa', releaseTitle: ep2 })
  assert.equal(right.ok, true)
  assert.equal(right.episode, 2)

  const six = '[HorribleSubs] No. 6 - 06 [480p].mkv'
  const no6 = tgt({ nextEpisode: 1, latestAired: 11, format: 'TV', titles: ['NO.6', 'No.6'] })
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(six), no6, { host: 'nyaa', releaseTitle: six })).ok, false)
  // The episode this entry does want still resolves.
  const one = '[gg] No 6 - 01 [720p]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(one), no6, { host: 'nyaa', releaseTitle: one })).ok, true)

  // `SxxEyy` is the same claim in the other convention, and the dash reader above walks
  // straight past it. `Thunder 3` is the shape that shows it: the entry's own name ends in
  // the digit the release is numbering, so `numberBelongsToTitle` reports the episode as
  // title text and the waiver handed every `E03` rip over as episode 1. Ten such rows on
  // one corpus — and `E05`/`E09` were refused correctly, which is what proves the trailing
  // digit rather than the missing episode count is the cause.
  const thunder = (want) => tgt({ nextEpisode: want, latestAired: 1, format: 'TV', titles: ['Thunder 3', 'thunder 3'] })
  const e03 = '[ToonsHub] Thunder 3 S01E03 1080p NF WEB-DL DUAL AAC2.0 H.264 (Dual-Audio Multi-Subs)'
  const bad = await resolveReleaseToTarget(await parseReleaseTitle(e03), thunder(1), { host: 'nyaa', releaseTitle: e03 })
  assert.equal(bad.ok, false)
  assert.equal(bad.episode, undefined, 'the bug returned whatever episode was asked for')
  // The episode this entry does want still resolves, and so does E03 once it is wanted.
  const e01 = '[ToonsHub] Thunder 3 S01E01 1080p NF WEB-DL DUAL AAC2.0 H.264 (Dual-Audio Multi-Subs)'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(e01), thunder(1), { host: 'nyaa', releaseTitle: e01 })).ok, true)
  const got3 = await resolveReleaseToTarget(await parseReleaseTitle(e03), thunder(3), { host: 'nyaa', releaseTitle: e03 })
  assert.equal(got3.ok, true)
  assert.equal(got3.episode, 3)

  // The `NxN` shape stays out of it: `3x3 Eyes` carries no `S`/`E`, so reading the letter
  // form cannot take it for season 3 episode 3 and refuse the entry's only rip.
  const eyes = tgt({ nextEpisode: 1, latestAired: 1, format: 'OVA', titles: ['3x3 Eyes: Seima Densetsu', '3x3 EYES Seima Densetsu'] })
  const eyesRow = '[Central Anime] 3x3 Eyes - Seima Densetsu - 01 [BD 1080p]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(eyesRow), eyes, { host: 'nyaa', releaseTitle: eyesRow })).ok, true)
})
await okAsync('a film does not answer a release that spells out an episode of a season', async () => {
  // The dash rule above only sees the fansub `- 05` form, so the whole `SxxExx` convention
  // walked past it and stayed the largest single source of bad accepts: 949 of the 1,454
  // left across three corpora, on 80 entries. A release stating `S01E13` names the
  // thirteenth episode of a numbered run; an entry with one instalment has no such episode.
  //
  // Titles here are the entries' real AniList spellings, not plausible-looking stand-ins.
  // The first draft of this test invented shorter ones and both halves passed for the wrong
  // reason — the release never matched the target at all, so `no_match` was doing the work
  // and the gate under test was never reached.
  const violetGaiden = tgt({
    nextEpisode: 1,
    latestAired: 1,
    format: 'MOVIE',
    titles: ['Violet Evergarden Gaiden: Eien to Jidou Shuki Ningyou', 'Violet Evergarden: Eternity and the Auto Memory Doll']
  })
  const tvEp = '[SCY] Violet Evergarden (2018) - S01E13 - Extended (BD 1080p x264 10-bit Hi10P FLAC 2.0)'
  const bad = await resolveReleaseToTarget(await parseReleaseTitle(tvEp), violetGaiden, { host: 'nyaa', releaseTitle: tvEp })
  assert.equal(bad.ok, false)
  assert.equal(bad.reason, 'wrong_episode')

  // Episode zero is how a standalone film is filed beside its parent season, and the waiver
  // exists for exactly that shape — Crunchyroll numbers it that way and VARYG rips carry it
  // through. The season number is 17 against a defaulted 1 and it still has to accept.
  const given = tgt({
    nextEpisode: 1,
    latestAired: 1,
    format: 'MOVIE',
    titles: ['Given: Umi e', 'given The Movie: To the Sea', 'Given: To the Sea', 'Given Movie 3']
  })
  const e00 = 'given S17E00 given The Movie To the Sea 1080p CR WEB-DL AAC2.0 H 264-VARYG (Multi-Subs)'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(e00), given, { host: 'nyaa', releaseTitle: e00 })).ok, true)

  // The landmine the resolver's own comment records: narrowing the shared waiver once before
  // refused the only release that *is* the entry, because anitomy reads the `02` of the
  // film's name as an episode. It carries no `SxxExx`, so keying on the explicit tag rather
  // than on any parsed number steps around it.
  const digimon = tgt({
    nextEpisode: 1,
    latestAired: 1,
    format: 'MOVIE',
    titles: ['Digimon Adventure 02: The Beginning', 'Digimon Adventure 02 THE BEGINNING']
  })
  const hudie = '[Hudie] Digimon Adventure 02 THE BEGINNING (BD 1080p HEVC FLAC) [Dual Audio]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(hudie), digimon, { host: 'nyaa', releaseTitle: hudie })).ok, true)
})
await okAsync('an SxxE00 bonus must spell out the one-entry target', async () => {
  // Episode zero is valid when it is how the correct standalone work is filed beside a
  // parent season; it is not a wildcard for every film/OVA sharing the franchise head.
  const yamato = tgt({
    nextEpisode: 1,
    latestAired: 1,
    format: 'MOVIE',
    titles: ['Star Blazers Chronicle 2202', '"Uchuu Senkan Yamato" to Iu Jidai: Seireki 2202-nen no Sentaku']
  })
  const yamatoRow =
    'Star Blazers Space Battleship Yamato S13E00 Star Blazers Chronicle 2202 1080p CR WEB-DL AAC2.0 H 264-VARYG (Uchuu Senkan Yamato 2199)'
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(yamatoRow), yamato, { host: 'nyaa', releaseTitle: yamatoRow })).ok,
    true
  )

  const onsen = tgt({
    nextEpisode: 1,
    latestAired: 1,
    format: 'OVA',
    titles: [
      'danmachi ova',
      'Dungeon ni Deai wo Motomeru no wa Machigatteiru Darou ka: Dungeon ni Onsen wo Motomeru no wa Machigatteiru Darou ka',
      'Dungeon ni Deai wo Motomeru no wa Machigatteiru Darou ka OVA'
    ]
  })
  const recap = '[Spoony] DanMachi - S02E00 (S1 Recap) (WEB 1080p x264 10-bit AAC) [309BC7BA].mkv'
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(recap), onsen, { host: 'nyaa', releaseTitle: recap })).ok,
    false
  )

  const conan = tgt({
    nextEpisode: 1,
    latestAired: 1,
    format: 'MOVIE',
    titles: [
      'Meitantei Conan: Kurogane no Submarine',
      'Detective Conan: Black Iron Submarine',
      'Detective Conan Movie 26'
    ]
  })
  const goldStar =
    'Detective Conan S01E00 The Gold-Star Answer 1080p CR WEB-DL AAC2.0 H 264-VARYG (Meitantei Conan, Multi-Subs)'
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(goldStar), conan, { host: 'nyaa', releaseTitle: goldStar })).ok,
    false
  )
})
await okAsync('season adjudication corpus preserves every adjudicated verdict and reason', async () => {
  // The standing gate for the season/episode work. Each case is one *shape* of (release,
  // target) — 551 of them, mined from ~125,000 release titles across the probe corpora and
  // verified against the precision oracle at mining time, so every expectation here is a
  // decision the tree makes correctly rather than merely a decision it makes.
  //
  // A failure means a matcher change moved a verdict. That is not automatically wrong, but
  // it is never incidental: re-mine only after deciding the new behaviour is correct.
  const failures = []
  for (const c of SEASON_ADJUDICATION_CASES) {
    const target = tgt({
      titles: c.target.titles,
      nextEpisode: c.target.nextEpisode,
      seasonHint: c.target.seasonHint ?? undefined,
      absoluteEpisode: c.target.absoluteEpisode ?? undefined,
      format: c.target.format,
      latestAired: c.target.latestAired,
      year: c.target.year ?? undefined,
      airing: false
    })
    const parsed = await parseReleaseTitle(c.releaseTitle)
    const got = await resolveReleaseToTarget(parsed, target, { host: 'nyaa', releaseTitle: c.releaseTitle })
    const want = c.expect === 'accept' ? 'accept' : `refuse:${c.expectReason}`
    let actual = got.ok ? 'accept' : `refuse:${got.reason}`
    // A refusal a deleted resolver pre-filter gave is the listing reader's now: refused before any unread delivery keeps the verdict.
    if (actual !== want && ['no_match', 'release_year_mismatch', 'junk_extra'].includes(c.expectReason) && await unreadRefused(c.releaseTitle, target)) actual = want
    if (actual !== want) {
      failures.push(`${c.id} [${c.why}] expected ${want}, got ${actual}\n      ${c.releaseTitle.slice(0, 96)}`)
    }
  }
  assert.equal(failures.length, 0, `${failures.length} of ${SEASON_ADJUDICATION_CASES.length} shapes changed verdict:\n    ${failures.slice(0, 12).join('\n    ')}`)
})
await okAsync('an extras entry takes its own installment, not its siblings', async () => {
  // AniList numbers extras one entry per installment, and the extras-pack shortcut accepted on
  // *kind* alone — before the season and episode gates by design — so each of them took all
  // the others: `HELLSING OVA` wanting the first took OVA II, III and X, and `Shingeki no
  // Kyojin Gaiden` took OAD 06 and 07. 213 rows across 20 entries on the mal-top head.
  //
  // A stated index that is not the wanted one now drops the shortcut rather than refusing, so
  // the ordinary gates still decide; an unnumbered extras pack keeps it.
  const hellsing = tgt({
    nextEpisode: 1, latestAired: 10, format: 'OVA',
    titles: expandTitleVariants(['HELLSING OVA', 'Hellsing Ultimate']).titles
  })
  const third = '[Yap~nyA] Hellsing Ultimate OVA III [russian hardsub]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(third), hellsing, { host: 'nyaa', releaseTitle: third })).ok, false)
  const first = '[Yap~nyA] Hellsing Ultimate OVA I [russian hardsub]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(first), hellsing, { host: 'nyaa', releaseTitle: first })).ok, true)

  // Arabic form, dashed — the shape Anitomy does read as an episode.
  const gaiden = tgt({
    nextEpisode: 1, latestAired: 2, format: 'OVA',
    titles: expandTitleVariants(['Shingeki no Kyojin Gaiden: Kuinaki Sentaku', 'Shingeki no Kyojin OAD']).titles
  })
  const oad7 = '[Erai-raws] Shingeki no Kyojin OAD - 07 [1080p]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(oad7), gaiden, { host: 'nyaa', releaseTitle: oad7 })).ok, false)

  // The reader itself: Roman and Arabic both, and nothing at all from an unnumbered pack.
  assert.equal(extraInstallmentNumber('Hellsing Ultimate OVA III'), 3)
  assert.equal(extraInstallmentNumber('Shingeki no Kyojin OAD - 07'), 7)
  assert.equal(extraInstallmentNumber('HellSing Ultimate OVA X'), 10)
  assert.equal(extraInstallmentNumber('Kandagawa JET GIRLS OVA'), null)
})
await okAsync('a TV gaiden does not inherit its parent\'s OVA packs', async () => {
  const swordOratoria = tgt({
    nextEpisode: 1,
    latestAired: 12,
    format: 'TV',
    seasonHint: 1,
    titles: expandTitleVariants([
      'Dungeon ni Deai wo Motomeru no wa Machigatteiru Darou ka Gaiden: Sword Oratoria',
      'danmachi gaiden',
      'Sword Oratoria: Is It Wrong to Try to Pick Up Girls in a Dungeon? On the Side'
    ]).titles
  })
  const parentOvaPack = '[Anipakku] DanMachi (S03+OVA) [BD 1080p x265 OPUS][PT-BR] (Dungeon ni Deai wo Motomeru no wa Machigatteiru Darou ka | Is It Wrong to Try to Pick Up Girls in a Dungeon? Season 3)'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(parentOvaPack), swordOratoria, { host: 'nyaa', releaseTitle: parentOvaPack })).ok, false)
  // Missing metadata must not re-open the broad Gaiden heuristic. Only titles that
  // explicitly call themselves OVA/Special-style extras get the fallback.
  const untypedGaiden = { ...swordOratoria }
  delete untypedGaiden.format
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(parentOvaPack), untypedGaiden, { host: 'nyaa', releaseTitle: parentOvaPack })).ok, false)
  assert.equal(targetCanUseExtrasParent(untypedGaiden), false)
  assert.equal(
    buildBaselineOrSearchSpecs(swordOratoria, {}).some((spec) => spec.role === 'or_episode_extras'),
    false,
    'TV Gaiden must not spend a query on parent OVA packs it cannot match'
  )

  // The missing-format fallback remains deliberately narrow: an entry whose own title
  // explicitly says OVA still gets the parent-series discovery route.
  const untypedOva = tgt({
    nextEpisode: 1,
    latestAired: 1,
    titles: ['Example Series OVA']
  })
  assert.equal(targetCanUseExtrasParent(untypedOva), true)
  assert.equal(
    buildBaselineOrSearchSpecs(untypedOva, {}).some((spec) => spec.role === 'or_episode_extras'),
    true
  )
})
await okAsync('season-zero releases stay inside extras targets', async () => {
  const line = '[Group] Example Series S00E01 - OVA [1080p]'
  const tv = tgt({ nextEpisode: 1, latestAired: 1, format: 'TV', titles: ['Example Series'] })
  // The listing verifier's `season_zero_for_non_extra`, which the picker consults (`listingContradiction`).
  assert.equal(await pickRefusal(line, tv), 'season_zero_for_non_extra', 'TV ep 1 must not inherit a TVDB season-zero OVA')

  const ova = tgt({ nextEpisode: 1, latestAired: 1, format: 'OVA', titles: ['Example Series'] })
  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(line), ova, { host: 'nyaa', releaseTitle: line }),
    { ok: true, episode: 1 }
  )

  const untypedOva = tgt({ nextEpisode: 1, latestAired: 1, titles: ['Example Series OVA'] })
  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(line), untypedOva, { host: 'nyaa', releaseTitle: line }),
    { ok: true, episode: 1 }
  )

  // S00 bonuses also appear inside full-season bundles. The normal season may be written
  // with a separator rather than compact S01E01 notation, and that real episode range must
  // keep the pack eligible for the TV target.
  const mixedPack = '[Group] Example Series S00E01 + S01 - 01-12 [1080p]'
  const fullTv = tgt({ nextEpisode: 1, latestAired: 12, format: 'TV', episodes: 12, titles: ['Example Series'] })
  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(mixedPack), fullTv, { host: 'nyaa', releaseTitle: mixedPack }),
    { ok: true, episode: 1 }
  )
})

ok('benchmark verification only certifies literal target evidence', () => {
  const target = tgt({
    nextEpisode: 1,
    latestAired: 12,
    episodes: 12,
    format: 'TV',
    seasonHint: 2,
    titles: ['Example Saga Season 2'],
    // The verifier must use raw metadata aliases, never the title-expansion output it is
    // meant to audit.
    rawSearchTitles: ['Example Saga Season 2']
  })
  const right = verifyBenchmarkCandidate(
    { title: '[Group] Example Saga S02E01 [1080p]' },
    target
  )
  assert.equal(right.verdict, 'verified')

  // `Multiple Subtitle` is release metadata, not an unaccounted second work title.  It
  // appears on ordinary Erai files, so treating it as identity made an exact selected
  // SxxEyy path unprovable even when the immutable torrent manifest was otherwise clean.
  const multiSubtitle = verifyBenchmarkCandidate(
    { title: '[Erai-raws] Example Saga S02E01 [1080p][Multiple Subtitle]' },
    target
  )
  assert.equal(multiSubtitle.verdict, 'verified')
  assert.ok(right.evidence.includes('literal_base_plus_season'))

  const wrongSeason = verifyBenchmarkCandidate(
    { title: '[Group] Example Saga S03E01 [1080p]' },
    target
  )
  assert.equal(wrongSeason.verdict, 'contradicted')
  assert.ok(wrongSeason.conflicts.includes('wrong_season'))

  const wrongEpisode = verifyBenchmarkCandidate(
    { title: '[Group] Example Saga S02E02 [1080p]' },
    target
  )
  assert.equal(wrongEpisode.verdict, 'contradicted')
  assert.ok(wrongEpisode.conflicts.includes('wrong_episode'))

  // A sibling with the franchise head and the right number is not evidence for this entry.
  const sibling = verifyBenchmarkCandidate(
    { title: '[Group] Example Saga: Side Story S02E01 [1080p]' },
    target
  )
  assert.notEqual(sibling.verdict, 'verified')

  const namedSibling = verifyBenchmarkCandidate(
    { title: '[Group] Example Saga: Side Story S02E01 [1080p]' },
    {
      ...target,
      relatedTitles: [{ id: 9002, relationType: 'SIDE_STORY', titles: ['Example Saga: Side Story'] }]
    }
  )
  assert.equal(namedSibling.verdict, 'contradicted')
  assert.ok(namedSibling.conflicts.includes('wrong_sibling:9002'))

  // A normal first season has no explicit S01 metadata. With no prequel it is season 1, so a
  // later-season filename contradicts it; with a prequel its season is unknown, and no stated
  // season (S01 included) certifies it.
  const unsuffixed = tgt({
    nextEpisode: 1, latestAired: 12, episodes: 12, format: 'TV',
    titles: ['Example Show'], rawSearchTitles: ['Example Show']
  })
  const unknownSeason = verifyBenchmarkCandidate(
    { title: '[Group] Example Show S02E01 [1080p]' },
    unsuffixed
  )
  assert.equal(unknownSeason.verdict, 'contradicted')
  assert.ok(unknownSeason.conflicts.includes('wrong_season'))
  assert.equal(verifyBenchmarkCandidate({ title: '[Group] Example Show S01E01 [1080p]' }, unsuffixed).verdict, 'verified')
  const unsuffixedSequel = { ...unsuffixed, relatedTitles: [{ id: 9100, relationType: 'PREQUEL', format: 'TV', titles: ['Example Prologue'] }] }
  const unknownSeasonOne = verifyBenchmarkCandidate(
    { title: '[Group] Example Show S01E01 [1080p]' },
    unsuffixedSequel
  )
  assert.equal(unknownSeasonOne.verdict, 'ambiguous')
  assert.ok(unknownSeasonOne.uncertainties.includes('unproven_season_for_unsuffixed_target'))

  const punctuationTarget = tgt({
    nextEpisode: 1, latestAired: 12, episodes: 12, format: 'TV', seasonHint: 1,
    titles: ['Hataraku Maou-sama!'], rawSearchTitles: ['Hataraku Maou-sama!']
  })
  const punctuationSibling = verifyBenchmarkCandidate(
    { title: '[Group] Hataraku Maou-sama!! - 01 [1080p]' }, punctuationTarget
  )
  assert.equal(punctuationSibling.verdict, 'contradicted')
  assert.ok(punctuationSibling.conflicts.includes('wrong_punctuation_season'))

  // A work-kind word (`Side Story`) anywhere in a one-file line names another kind of work,
  // bracketed or leading.
  for (const title of ['[Group] Example Saga [Side Story] S02E01 [1080p]', '(Side Story) Example Saga S02E01 [1080p]']) {
    const hidden = verifyBenchmarkCandidate({ title }, target)
    assert.equal(hidden.verdict, 'contradicted', title)
    assert.ok(hidden.conflicts.includes('work_kind_for_series'), title)
  }
  const leadingBracketSibling = verifyBenchmarkCandidate(
    { title: '[Side Story] Example Saga S02E01 [1080p]' },
    { ...target, relatedTitles: [{ id: 9002, relationType: 'SIDE_STORY', titles: ['Example Saga: Side Story'] }] }
  )
  assert.equal(leadingBracketSibling.verdict, 'contradicted')

  // A bracket holding exactly what a related title adds to the target's name names that work.
  const shortRelatedQualifier = verifyBenchmarkCandidate(
    { title: '[Kai] Dragon Ball Z S01E01 [1080p]' },
    tgt({
      nextEpisode: 1, latestAired: 291, episodes: 291, format: 'TV', seasonHint: 1,
      titles: ['Dragon Ball Z'], rawSearchTitles: ['Dragon Ball Z'],
      relatedTitles: [{ id: 223, relationType: 'ALTERNATIVE', titles: ['Dragon Ball Z Kai'] }]
    })
  )
  assert.equal(shortRelatedQualifier.verdict, 'contradicted')
  assert.ok(shortRelatedQualifier.conflicts.includes('wrong_sibling:223'))

  // Keep the conventional leading release-group interpretation when no semantic or direct
  // relation evidence gives the short bracket a different meaning.
  assert.equal(
    verifyBenchmarkCandidate({ title: '[Kai] Example Saga S02E01 [1080p]' }, target).verdict,
    'verified'
  )

  const partOneTarget = tgt({
    nextEpisode: 1, latestAired: 12, episodes: 12, format: 'TV', seasonHint: 1, partHint: 1,
    titles: ['Example Show Part 1'], rawSearchTitles: ['Example Show Part 1']
  })
  const wrongPartCandidate = {
    title: '[Group] Example Show S01E01 [Part 2]',
    infoHash: 'e'.repeat(40)
  }
  const wrongPart = verifyBenchmarkCandidate(wrongPartCandidate, partOneTarget)
  assert.equal(wrongPart.verdict, 'contradicted')
  assert.ok(wrongPart.conflicts.includes('wrong_part'))
  assert.equal(
    verifyBenchmarkTorrentManifest(wrongPartCandidate, partOneTarget, {
      infoHash: wrongPartCandidate.infoHash,
      name: wrongPartCandidate.title,
      files: [{ path: 'Example Show S01E01 [Part 2].mkv', length: 700_000_000 }]
    }, { selectedFileIndexes: [0] }).verdict,
    'contradicted'
  )
  assert.equal(
    verifyBenchmarkCandidate({ title: '[Group] Example Show Part 1 S01E01' }, partOneTarget).verdict,
    'verified'
  )

  // An explicitly labelled OVA can share a season/episode number with the TV run. Without a
  // pack/file proof it is not evidence for the ordinary episode (nor proof of another work: the
  // word after the episode may be the group's name for it).
  const extraWithTvNumber = verifyBenchmarkCandidate(
    { title: '[Group] Example Saga S02E01 OVA [1080p]' }, target
  )
  assert.equal(extraWithTvNumber.verdict, 'ambiguous')
  assert.ok(extraWithTvNumber.uncertainties.includes('unproven_work_kind'))

  const remakeTarget = tgt({
    nextEpisode: 1, latestAired: 12, episodes: 12, format: 'TV', seasonHint: 1, year: 1999,
    titles: ['Example Show', 'Example Show (1999)'], rawSearchTitles: ['Example Show', 'Example Show (1999)']
  })
  const explicitRemakeYear = verifyBenchmarkCandidate(
    { title: '[Group] Example Show (2024) S01E01 [1080p]' }, remakeTarget
  )
  assert.equal(explicitRemakeYear.verdict, 'contradicted')
  assert.ok(explicitRemakeYear.conflicts.includes('release_year_mismatch'))

  const dimensionTarget = tgt({
    nextEpisode: 1, latestAired: 12, episodes: 12, format: 'TV', seasonHint: 1, year: 2024,
    titles: ['Dimension Show'], rawSearchTitles: ['Dimension Show']
  })
  const dimensionCandidate = {
    title: '[Group] Dimension Show S01E01 [1920x1080]',
    infoHash: 'd'.repeat(40)
  }
  const dimensionVerification = verifyBenchmarkCandidate(dimensionCandidate, dimensionTarget)
  assert.equal(dimensionVerification.verdict, 'verified')
  assert.deepEqual(dimensionVerification.statedTitleYears, [])
  const dimensionManifest = {
    infoHash: dimensionCandidate.infoHash,
    name: dimensionCandidate.title,
    files: [{ path: 'Dimension Show S01E01 [1920 x 1080].mkv', length: 700_000_000 }]
  }
  assert.equal(
    verifyBenchmarkTorrentManifest(
      dimensionCandidate,
      dimensionTarget,
      dimensionManifest,
      { selectedFileIndexes: [0] }
    ).verdict,
    'verified'
  )

  const lugerTarget = tgt({
    nextEpisode: 1, latestAired: 1, episodes: 1, format: 'TV', year: 2016,
    titles: ['Luger Code 1951'], rawSearchTitles: ['Luger Code 1951']
  })
  assert.equal(
    verifyBenchmarkCandidate({ title: '[Group] Luger Code 1951 [1080p]' }, lugerTarget).verdict,
    'verified'
  )
  const maicoTarget = tgt({
    nextEpisode: 1, latestAired: 24, episodes: 24, format: 'TV', seasonHint: 1, year: 1998,
    titles: ['Android Ana MAICO 2010'], rawSearchTitles: ['Android Ana MAICO 2010']
  })
  assert.equal(
    verifyBenchmarkCandidate({ title: '[Group] Android Ana MAICO 2010 S01E01 [1080p]' }, maicoTarget).verdict,
    'verified'
  )

  // Distribution tags are not identity or production-year evidence. The independent oracle
  // must judge the actual title/season/episode statements the same way for WEB and disc rows.
  const catalogTarget = tgt({
    nextEpisode: 1, latestAired: 26, episodes: 26, format: 'TV', seasonHint: 1,
    airing: false, year: 2002, evaluationYear: 2026,
    titles: ['Ghost in the Shell Stand Alone Complex'],
    rawSearchTitles: ['Ghost in the Shell Stand Alone Complex']
  })
  const onlineCandidate = {
    title: '[SubsPlease] Ghost in the Shell Stand Alone Complex S01E01 [WEB 1080p]',
    infoHash: 'a'.repeat(40)
  }
  const onlineVerification = verifyBenchmarkCandidate(onlineCandidate, catalogTarget)
  assert.equal(onlineVerification.verdict, 'verified')
  const onlineManifest = verifyBenchmarkTorrentManifest(onlineCandidate, catalogTarget, {
    infoHash: onlineCandidate.infoHash,
    name: onlineCandidate.title,
    files: [{ path: 'Ghost in the Shell Stand Alone Complex S01E01.mkv', length: 700_000_000 }]
  }, { selectedFileIndexes: [0] })
  assert.equal(onlineManifest.verdict, 'verified')
  const oldDisc = verifyBenchmarkCandidate({
    title: '[Group] Ghost in the Shell Stand Alone Complex S01E01 [BD 1080p]'
  }, catalogTarget)
  assert.equal(oldDisc.verdict, 'verified')
  const catalogWebWithYear = verifyBenchmarkCandidate({
    title: '[Group] Ghost in the Shell Stand Alone Complex (2002) S01E01 [WEB-DL 1080p]'
  }, catalogTarget)
  assert.equal(catalogWebWithYear.verdict, 'verified')

  const splitCourTarget = tgt({
    nextEpisode: 1, mappedEpisode: 13, absoluteEpisode: 13, latestAired: 12, episodes: 12,
    format: 'TV', seasonHint: 2, partHint: 2,
    titles: ['Example Saga Season 2 Part 2'], rawSearchTitles: ['Example Saga Season 2 Part 2']
  })
  const restartCour = verifyBenchmarkCandidate(
    { title: '[Group] Example Saga S02E01 [1080p]' }, splitCourTarget
  )
  assert.equal(restartCour.verdict, 'ambiguous')
  assert.ok(restartCour.uncertainties.includes('unproven_part_restart_episode'))
  const continuousCour = verifyBenchmarkCandidate(
    { title: '[Group] Example Saga S02E13 [1080p]' }, splitCourTarget
  )
  assert.equal(continuousCour.verdict, 'verified')

  const tvSlotSpecial = tgt({
    nextEpisode: 1, tvSlotEpisode: 14, latestAired: 1, episodes: 1, format: 'SPECIAL',
    titles: ['Example Show Special'], rawSearchTitles: ['Example Show Special']
  })
  assert.equal(
    verifyBenchmarkCandidate({ title: '[Group] Example Show Special [1080p]' }, tvSlotSpecial).verdict,
    'ambiguous'
  )
  const mappedOva = tgt({
    nextEpisode: 1, mappedEpisode: 13, latestAired: 1, episodes: 1, format: 'OVA',
    titles: ['Example Show OVA'], rawSearchTitles: ['Example Show OVA']
  })
  assert.equal(
    verifyBenchmarkCandidate({ title: '[Group] Example Show OVA [1080p]' }, mappedOva).verdict,
    'ambiguous'
  )

  // A frozen parent mapping turns an otherwise silent one-entry OVA into a known season
  // association. The oracle must reject a different-season extras bundle, not call it merely
  // ambiguous because the OVA's own name has no ordinal.
  const parentSeasonExtra = tgt({
    nextEpisode: 1, latestAired: 1, format: 'OVA', extrasParentSeasonHint: 1,
    titles: ['Example Show OVA'], rawSearchTitles: ['Example Show OVA']
  })
  const wrongParentSeason = verifyBenchmarkCandidate(
    { title: '[Group] Example Show Season 2 + OVA [1080p]', isPack: true },
    parentSeasonExtra
  )
  assert.equal(wrongParentSeason.verdict, 'contradicted')
  assert.ok(wrongParentSeason.conflicts.includes('wrong_season'))

  const xWrong = verifyBenchmarkCandidate(
    { title: '[Group] Example Saga 01x02 [1080p]' },
    target
  )
  assert.equal(xWrong.verdict, 'contradicted')
  assert.ok(xWrong.conflicts.includes('wrong_season'))
  assert.ok(xWrong.conflicts.includes('wrong_episode'))

  // `[0x539]` is a release group, not `season 0, episode 539`. The verifier must not
  // manufacture a contradiction from that common group spelling.
  const xNamedGroup = verifyBenchmarkCandidate(
    { title: '[0x539] Example Saga Season 2 - 01-12 [1080p]', isPack: true },
    target
  )
  assert.equal(xNamedGroup.verdict, 'verified')
  assert.equal(xNamedGroup.statedEpisode, null)

  // An ID-pinned source without a frozen selected-file trace is provenance, not a verification
  // shortcut. This avoids SeaDex turning an opaque filename into a false positive.
  const opaqueSeadex = verifyBenchmarkCandidate(
    { title: '[Group] Unrelated Upload S02E01 [1080p]', seadex: true },
    target
  )
  assert.equal(opaqueSeadex.verdict, 'ambiguous')
  assert.ok(!opaqueSeadex.evidence.includes('source_id_pinned'))
  assert.ok(opaqueSeadex.uncertainties.includes('unproven_source_id_binding'))

  const idPinnedSeadex = verifyBenchmarkCandidate(
    { title: right.title, seadex: true, sourceAnilistId: target.anilistId },
    target
  )
  assert.equal(idPinnedSeadex.verdict, 'verified')
  assert.ok(idPinnedSeadex.evidence.includes('source_id_pinned'))
  const wrongIdSeadex = verifyBenchmarkCandidate(
    { title: right.title, seadex: true, sourceAnilistId: target.anilistId + 1 },
    target
  )
  assert.equal(wrongIdSeadex.verdict, 'ambiguous')
  assert.ok(wrongIdSeadex.uncertainties.includes('unproven_source_id_binding'))

  const pack = verifyBenchmarkCandidate(
    { title: '[Group] Example Saga Season 2 - 01-12 [1080p]', isPack: true },
    target
  )
  assert.equal(pack.verdict, 'verified')
  assert.ok(pack.evidence.includes('span_covers_target'))

  const strict = verifyBenchmarkAccepts([{ title: right.title }], target)
  assert.equal(strict.entryVerdict, 'confirmed_clean')
  const unsafe = verifyBenchmarkAccepts([{ title: right.title }, { title: wrongSeason.title }], target)
  assert.equal(unsafe.entryVerdict, 'unsafe_accept')

  const seasonZero = verifyBenchmarkCandidate(
    { title: '[Group] Example Saga S00E01 [1080p]' },
    target
  )
  assert.equal(seasonZero.verdict, 'contradicted')
  assert.ok(seasonZero.conflicts.includes('season_zero_for_non_extra'))

  const mixedPack = verifyBenchmarkCandidate(
    { title: '[Group] Example Saga S00E01 + S02 - 01-12 [1080p]', isPack: true },
    target
  )
  assert.equal(mixedPack.verdict, 'verified')
})
ok('corpus-wide alias owners need a distinguishing fact or an exact source id', () => {
  const shared = {
    nextEpisode: 1,
    latestAired: 62,
    episodes: 62,
    format: 'TV',
    seasonHint: 1,
    titles: ['Hunter x Hunter'],
    rawSearchTitles: ['Hunter x Hunter']
  }
  // Ledger rows as listAliasOwnershipIndex builds them: each series' numbering ends at its own count.
  const owner = (id, episodes, year) => ({ key: 'hunterxhunter|1|1', id, episodes, year, format: 'TV', spellings: ['0'], reach: episodes, chain: [] })
  const original = tgt({ ...shared, anilistId: 136, year: 1999, aliasOwners: [owner(11061, 148, 2011)] })
  const remake = tgt({ ...shared, anilistId: 11061, year: 2011, aliasOwners: [owner(136, 62, 1999)] })
  const yearless = { title: '[Group] Hunter x Hunter S01E01 [1080p]' }
  for (const target of [original, remake]) {
    const verification = verifyBenchmarkCandidate(yearless, target)
    assert.equal(verification.verdict, 'ambiguous')
    assert.ok(verification.uncertainties.includes('unproven_alias_ownership'))
  }

  const originalYear = verifyBenchmarkCandidate(
    { title: '[Group] Hunter x Hunter (1999) S01E01 [1080p]' },
    original
  )
  assert.equal(originalYear.verdict, 'verified', 'the stated year is the original\'s and not the remake\'s')
  assert.equal(verifyBenchmarkCandidate({ title: '[Group] Hunter x Hunter (1999) S01E01 [1080p]' },
    { ...original, aliasOwners: [owner(11061, 148, 1999)] }).verdict, 'ambiguous', 'two owners of one name in one year')
  assert.equal(verifyBenchmarkCandidate({ title: '[Group] Hunter x Hunter - 120 [1080p]' },
    { ...remake, nextEpisode: 120, episodes: 148 }).verdict, 'verified', 'an episode the other owner cannot hold')
  const { reach, chain, ...unknownEnd } = owner(136, 62, 1999)
  assert.equal(verifyBenchmarkCandidate({ title: '[Group] Hunter x Hunter - 120 [1080p]' },
    { ...remake, nextEpisode: 120, episodes: 148, aliasOwners: [unknownEnd] }).verdict, 'ambiguous',
    'a series whose sequel chain the ledger does not show may number on past its count')
  for (const title of [
    '[Group 1999] Hunter x Hunter S01E01 [1080p]',
    '[Group] Hunter x Hunter S01E01 [BDRip 1999]',
    '[1999] Hunter x Hunter S01E01 [1080p]'
  ]) {
    const bracketYear = verifyBenchmarkCandidate({ title }, original)
    assert.equal(bracketYear.verdict, 'ambiguous', title)
    assert.ok(bracketYear.uncertainties.includes('unproven_alias_ownership'), title)
  }
  const wrongTarget = verifyBenchmarkCandidate(
    { title: '[Group] Hunter x Hunter (1999) S01E01 [1080p]' },
    remake
  )
  assert.equal(wrongTarget.verdict, 'contradicted')
  assert.ok(wrongTarget.uncertainties.includes('unproven_alias_ownership'))
  assert.ok(wrongTarget.conflicts.includes('release_year_mismatch'))

  const sourcePinned = verifyBenchmarkCandidate({
    ...yearless,
    seadex: true,
    sourceAnilistId: remake.anilistId
  }, remake)
  assert.equal(sourcePinned.verdict, 'verified')
  assert.ok(sourcePinned.evidence.includes('source_id_pinned'))
  // SeaDex pins the extra's id to its series' batch: a line naming the extra only by the series' name, no kind word (`K-ON! S2 - 01`
  // for `K-On!! 2nd Season Special`), keeps the ownership doubt an exact-hash binding keeps too.
  const pinnedExtra = tgt({ anilistId: 300, format: 'SPECIAL', nextEpisode: 1, episodes: 1, latestAired: 1, year: 2011,
    titles: ['Example Saga: Keikaku', 'Example Saga 2nd Season Special'], rawSearchTitles: ['Example Saga: Keikaku', 'Example Saga 2nd Season Special'],
    relatedTitles: [{ id: 301, relationType: 'PARENT', format: 'TV', episodes: 26, year: 2010, titles: ['Example Saga 2nd Season', 'Example Saga 2'] }] })
  const pin = { seadex: true, sourceAnilistId: 300 }
  assert.ok(verifyBenchmarkCandidate({ title: '[Grp] Example Saga S2 - 01 (BD 1080p).mkv', ...pin }, pinnedExtra).uncertainties.includes('unproven_alias_ownership'))
  assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Example Saga 2nd Season Special (BD 1080p).mkv', ...pin }, pinnedExtra).verdict, 'verified')
  // Round 40 pass 4: a SeaDex batch pinned to an extra's id and named by its series (`[MTBB] Beyond the Boundary (BD 1080p) | Kyoukai no
  // Kanata` for `Kyoukai no Kanata #0 Shinonome`) keeps that doubt, but the size tier may still try it (its files decide); a pinned
  // episode line never (real targets: fixtures/baseFiled.corpus.mjs).
  const kanata = { title: '[MTBB] Beyond the Boundary (BD 1080p) | Kyoukai no Kanata', infoHash: '42cd663bb626dcccb57c0b719b8a41d59cba115b', seadex: true, sourceAnilistId: 20779 }
  const kon = { title: '[MTBB] K-ON! S2 - 01 (BD 1080p) [1CE8E4F9].mkv', infoHash: 'a'.repeat(40), seadex: true, sourceAnilistId: 9734 }
  assert.deepEqual(verifyBenchmarkCandidate(kanata, baseFiled.targets['20779:1']).uncertainties, ['unproven_alias_ownership'])
  assert.equal(listingVerified(kanata, baseFiled.targets['20779:1']), true, 'pinned batch in the size tier')
  assert.equal(listingVerified(kanata, baseFiled.targets['20779:1'], true), false, 'never delivered unread')
  assert.equal(listingVerified({ ...kanata, sourceAnilistId: 20778 }, baseFiled.targets['20779:1']), false, 'another id')
  assert.notEqual(verifyBenchmarkCandidate(kon, baseFiled.targets['9734:1']).verdict, 'verified')
  assert.equal(listingVerified(kon, baseFiled.targets['9734:1']), false, 'a pinned episode line')

  const uniqueAlias = verifyBenchmarkCandidate(
    { title: '[Group] Hunter Association Classic S01E01 [1080p]' },
    { ...original, rawSearchTitles: ['Hunter x Hunter', 'Hunter Association Classic'] }
  )
  assert.equal(uniqueAlias.verdict, 'verified', 'a different non-collided alias remains proof')
})
await okAsync('a scene marker inside the parsed name closes it', async () => {
  const dotted = await parseReleaseTitle('Blue.Box.S01E21.A.Chance.to.Blossom.RERiP.1080p.NF.WEB-DL.DDP5.1.H.264-VARYG.mkv')
  assert.equal(dotted.animeTitle, 'Blue Box')
  assert.equal(dotted.episodeNumber, '21')
  assert.equal((await parseReleaseTitle('My.Happy.Marriage.S02E02.A.New.Ordeal.1080p.NF.WEB-DL.AAC2.0.H.264.MULTi-VARYG.mkv')).animeTitle, 'My Happy Marriage S2')
})

await okAsync('a shared relation alias cannot certify a sibling as this target', async () => {
  // `Target Show` is intentionally retained as a discovery alias for the Side Story, but
  // an episode named only `Target Show` belongs equally plausibly to the directly related
  // parent. It must not become an unattended AutoGrab pick or a benchmark certificate.
  const target = tgt({
    anilistId: 9201,
    nextEpisode: 1,
    latestAired: 12,
    episodes: 12,
    format: 'TV',
    seasonHint: 2,
    titles: ['Target Show: Side Story', 'Target Show'],
    rawSearchTitles: ['Target Show: Side Story', 'Target Show'],
    relatedTitles: [{ id: 9200, relationType: 'SIDE_STORY', titles: ['Target Show'] }]
  })
  const genericTitle = '[Group] Target Show S02E01 [1080p]'
  const specificTitle = '[Group] Target Show: Side Story S02E01 [1080p]'
  // The verifier weighs owners: the bare head with no season is the related entry's too.
  const headTitle = '[Group] Target Show - 01 [1080p]'

  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(genericTitle), target, {
      host: 'nyaa',
      releaseTitle: genericTitle
    }),
    { ok: false, reason: 'shared_relation_alias' }
  )
  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(specificTitle), target, {
      host: 'nyaa',
      releaseTitle: specificTitle
    }),
    { ok: true, episode: 1 }
  )
  // A line stating no season that the verifier proves the target's: the shared name's side work closes in marks the line does not write.
  const markedTitle = '[Group] Target Show - 05 [1080p]'
  const markedSibling = { ...target, anilistId: 9202, nextEpisode: 5, seasonHint: 1, titles: ['Target Show'], rawSearchTitles: ['Target Show'],
    relatedTitles: [{ id: 9203, relationType: 'SPIN_OFF', format: 'ONA', episodes: 12, titles: ['Target Show!'] }] }
  assert.deepEqual(await resolveReleaseToTarget(await parseReleaseTitle(markedTitle), markedSibling, { host: 'nyaa', releaseTitle: markedTitle }), { ok: true, episode: 5 })
  // A disc rip no week can date keeps the gate.
  const markedDisc = '[Group] Target Show - 05 [BD 1080p]'
  assert.deepEqual(await resolveReleaseToTarget(await parseReleaseTitle(markedDisc), markedSibling, { host: 'nyaa', releaseTitle: markedDisc }),
    { ok: false, reason: 'shared_relation_alias' })
  // Nor does the verifier settle a line stating a part or cour of the shared name: the name's other works may hold that installment.
  const markedCour = '[Group] Target Show Cour 1 - 05 [1080p]'
  assert.deepEqual(await resolveReleaseToTarget(await parseReleaseTitle(markedCour), markedSibling, { host: 'nyaa', releaseTitle: markedCour }),
    { ok: false, reason: 'shared_relation_alias' })
  // A related entry too short to hold the stated episode does not share the name for it.
  const laterTitle = '[Group] Target Show - 05 [1080p]'
  const shortSibling = { ...target, nextEpisode: 5, relatedTitles: [{ ...target.relatedTitles[0], episodes: 2 }] }
  assert.notDeepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(laterTitle), shortSibling, { host: 'nyaa', releaseTitle: laterTitle }),
    { ok: false, reason: 'shared_relation_alias' }
  )
  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(laterTitle), { ...shortSibling, relatedTitles: [{ ...target.relatedTitles[0], episodes: 12 }] },
      { host: 'nyaa', releaseTitle: laterTitle }),
    { ok: false, reason: 'shared_relation_alias' }
  )
  // A direct serial PREQUEL shorter than the number still shares it while the number may be
  // its numbering carried on into this target (`- 05` after 2 episodes is this entry's 3rd to
  // a continuous group); a number past the target's own count leaves no local reading.
  const continuing = { ...shortSibling, relatedTitles: [{ ...target.relatedTitles[0], relationType: 'PREQUEL', format: 'TV', episodes: 2 }] }
  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(laterTitle), continuing, { host: 'nyaa', releaseTitle: laterTitle }),
    { ok: false, reason: 'shared_relation_alias' }
  )
  const seasonStated = '[Group] Target Show S02E05 [1080p]'
  assert.notDeepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(seasonStated), continuing, { host: 'nyaa', releaseTitle: seasonStated }),
    { ok: false, reason: 'shared_relation_alias' },
    'a stated season the prequel is not numbers within that season'
  )
  const beyondOwn = '[Group] Target Show - 13 [1080p]'
  assert.notDeepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(beyondOwn), { ...continuing, nextEpisode: 11, absoluteEpisode: 13 }, { host: 'nyaa', releaseTitle: beyondOwn }),
    { ok: false, reason: 'shared_relation_alias' }
  )
  // A serial remake or homonym shorter than the number may number on into a sequel of its own
  // (`- 05` after its 2 episodes is its second season's 3rd): it keeps sharing the name until
  // the ledger shows where its numbering ends.
  const remake = { ...shortSibling, relatedTitles: [{ ...target.relatedTitles[0], relationType: 'ALTERNATIVE', format: 'TV', episodes: 2 }] }
  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle(laterTitle), remake, { host: 'nyaa', releaseTitle: laterTitle }),
    { ok: false, reason: 'shared_relation_alias' }
  )
  for (const [reach, shared] of [[2, false], [14, true]]) {
    const known = { ...remake, aliasOwners: [{ key: 'targetshow|1|1', id: 9200, episodes: 2, format: 'TV', spellings: ['0'], reach, chain: reach > 2 ? [9300] : [] }] }
    const result = await resolveReleaseToTarget(await parseReleaseTitle(laterTitle), known, { host: 'nyaa', releaseTitle: laterTitle })
    assert.equal(result.reason === 'shared_relation_alias', shared, `remake numbering reaching ${reach}`)
  }

  const hash = 'e'.repeat(40)
  const candidate = { title: headTitle, infoHash: hash }
  const titleVerification = verifyBenchmarkCandidate(candidate, target)
  assert.equal(titleVerification.verdict, 'ambiguous')
  assert.ok(titleVerification.uncertainties.includes('unproven_alias_ownership'))
  assert.equal(verifyBenchmarkCandidate({ ...candidate, title: specificTitle }, target).verdict, 'verified')
  // `S02` distinguishes it: the related entry answers to the bare name only.
  assert.equal(verifyBenchmarkCandidate({ ...candidate, title: genericTitle }, target).verdict, 'verified')

  const seasonQualifiedTarget = {
    ...target,
    titles: ['Target Show Season 2', 'Target Show'],
    rawSearchTitles: ['Target Show Season 2', 'Target Show']
  }
  const seasonHead = verifyBenchmarkCandidate(candidate, seasonQualifiedTarget)
  assert.equal(seasonHead.verdict, 'ambiguous')
  assert.ok(seasonHead.uncertainties.includes('unproven_alias_ownership'))
  assert.equal(
    verifyBenchmarkCandidate(
      { ...candidate, title: '[Group] Target Show Season 2 - 01 [1080p]' },
      seasonQualifiedTarget
    ).verdict,
    'verified'
  )

  const manifest = {
    infoHash: hash,
    name: headTitle,
    files: [{ path: 'Target Show - 01.mkv', length: 700_000_000 }]
  }
  const delivery = seasonalManifestDeliverySelection(target, headTitle, manifest, { resolvedEpisode: 1 })
  const manifestVerification = verifyBenchmarkTorrentManifest(candidate, target, manifest, { ...delivery, selectedFileIndexes: [0] })
  assert.equal(manifestVerification.verdict, 'ambiguous')
  assert.ok(manifestVerification.uncertainties.includes('candidate_unproven_alias_ownership'))

  const runtimeVerification = verifySeasonalRuntimeFileMapping(candidate, target, manifest, 0)
  assert.equal(runtimeVerification.verdict, 'ambiguous')
  assert.ok(runtimeVerification.uncertainties.includes('candidate_unproven_alias_ownership'))
})
ok('torrent manifests prove the selected video file, not just the tracker headline', () => {
  const target = tgt({
    nextEpisode: 1,
    latestAired: 12,
    episodes: 12,
    format: 'TV',
    seasonHint: 2,
    titles: ['Example Saga Season 2'],
    rawSearchTitles: ['Example Saga Season 2']
  })
  const hash = 'a'.repeat(40)
  const selected = { title: '[Group] Example Saga S02E01 [1080p]', infoHash: hash }
  const manifest = {
    infoHash: hash,
    name: '[Group] Example Saga Season 2 [1080p]',
    // A numbered subtitle before the video used to be selectable as episode one. The
    // shared file plan must select index 1, and only the actual video may prove delivery.
    files: [
      { path: 'Subs/Example Saga S02E01.ass', length: 14_000 },
      { path: 'Video/Example Saga S02 - 01.mkv', length: 700_000_000 }
    ]
  }
  const delivery = seasonalManifestDeliverySelection(target, selected.title, manifest)
  assert.deepEqual(delivery.deliveryPlan, seasonalDeliveryPlan(target, selected.title))
  assert.deepEqual(delivery.selectedFileIndexes, [1])
  assert.equal(delivery.wholePackFallback, false)
  const verified = verifyBenchmarkTorrentManifest(selected, target, manifest, delivery)
  assert.equal(verified.verdict, 'verified')
  assert.equal(verified.infoHashMatches, true)
  assert.equal(verified.selectedFiles[0].verification?.verdict, 'verified')
  assert.equal(verified.selectedFiles[0].verification?.basenameVerification?.statedEpisode, 1)

  // File identity is necessary but not sufficient for a real AutoGrab delivery.  The
  // torrent worker rejects the entire swarm before selection if any executable/script is in
  // its metadata; the benchmark must reproduce that veto rather than certify only the clean
  // `.mkv` it would otherwise choose.
  const unsafeManifest = {
    ...manifest,
    files: [
      ...manifest.files,
      { path: 'Extras/Install Player Setup.EXE', length: 12_345 }
    ]
  }
  const unsafe = verifyBenchmarkTorrentManifest(
    selected,
    target,
    unsafeManifest,
    seasonalManifestDeliverySelection(target, selected.title, unsafeManifest)
  )
  // The selected episode is delivered with the installer left out: the worker's store never writes it.
  assert.equal(unsafe.verdict, 'verified')
  assert.equal(unsafe.torrentSafety.verdict, 'deselected')
  assert.deepEqual(unsafe.torrentSafety.dangerousFiles, ['Install Player Setup.EXE'])
  assert.ok(!unsafe.conflicts.includes('torrent_safety_dangerous_files'))
  // A whole-pack fallback downloads what it cannot name, so the all-files veto stands.
  const unsafeFallback = verifyBenchmarkTorrentManifest(selected, target, unsafeManifest,
    { ...seasonalManifestDeliverySelection(target, selected.title, unsafeManifest), wholePackFallback: true })
  assert.equal(unsafeFallback.verdict, 'contradicted')
  assert.equal(unsafeFallback.torrentSafety.verdict, 'rejected')
  assert.ok(unsafeFallback.conflicts.includes('torrent_safety_dangerous_files'))

  const wrongHash = verifyBenchmarkTorrentManifest(
    { ...selected, infoHash: 'b'.repeat(40) }, target, manifest, delivery
  )
  assert.equal(wrongHash.verdict, 'contradicted')
  assert.ok(wrongHash.conflicts.includes('infohash_mismatch'))

  const wrongSeasonManifest = {
    ...manifest,
    name: '[Group] Example Saga Season 3 [1080p]',
    files: [{ path: 'Video/Example Saga S03 - 01.mkv', length: 700_000_000 }]
  }
  const wrongSeason = verifyBenchmarkTorrentManifest(
    selected,
    target,
    wrongSeasonManifest,
    seasonalManifestDeliverySelection(target, selected.title, wrongSeasonManifest)
  )
  assert.equal(wrongSeason.verdict, 'contradicted')
  assert.ok(wrongSeason.conflicts.some((conflict) => conflict.includes('wrong_season')))

  // A multi-season root is not permission for a contradictory child directory to borrow the
  // basename's season. This previously certified S01E01 inside `Season 02/` because the
  // full path's S01+S02 span and the basename's S01 were both individually acceptable.
  const seasonOneTarget = tgt({
    anilistId: 101,
    nextEpisode: 1,
    latestAired: 12,
    episodes: 12,
    format: 'TV',
    seasonHint: 1,
    titles: ['Example Saga Season 1'],
    rawSearchTitles: ['Example Saga Season 1']
  })
  const contradictoryTreeCandidate = {
    title: '[Group] Example Saga S01 + S02 - 01-12 [1080p]',
    infoHash: hash,
    isPack: true
  }
  const contradictoryTreeManifest = {
    infoHash: hash,
    name: contradictoryTreeCandidate.title,
    files: [{
      path: 'Example Saga S01 + S02/Season 02/Example Saga S01 - 01.mkv',
      length: 700_000_000
    }]
  }
  const contradictoryTreeDelivery = seasonalManifestDeliverySelection(
    seasonOneTarget,
    contradictoryTreeCandidate.title,
    contradictoryTreeManifest
  )
  assert.deepEqual(contradictoryTreeDelivery.selectedFileIndexes, [])
  assert.equal(contradictoryTreeDelivery.selectionVetoed, true)
  // The delivery planner refuses the contradictory path. Keep the oracle regression
  // independent by explicitly supplying the unsafe selection a legacy client could have
  // made, so this remains a hard verifier rejection rather than merely an absent mapping.
  const contradictoryTree = verifyBenchmarkTorrentManifest(
    contradictoryTreeCandidate,
    seasonOneTarget,
    contradictoryTreeManifest,
    { selectedFileIndexes: [0] }
  )
  assert.equal(contradictoryTree.verdict, 'contradicted')
  assert.ok(contradictoryTree.conflicts.includes('selected_file_wrong_path_season'))
  assert.equal(
    verifySeasonalRuntimeFileMapping(
      contradictoryTreeCandidate,
      seasonOneTarget,
      contradictoryTreeManifest,
      0
    ).verdict,
    'contradicted'
  )
  // Looking only at the nearest folder was still unsafe: a repacker can nest `Season 01/`
  // inside an outer `Season 02/` and make the last segment look compatible. Every explicit
  // single-season directory is an ownership claim, so this must remain non-certifying.
  const nestedContradictoryTreeManifest = {
    ...contradictoryTreeManifest,
    files: [{
      path: 'Example Saga/Season 02/Season 01/Example Saga S01 - 01.mkv',
      length: 700_000_000
    }]
  }
  const nestedContradictoryTree = verifyBenchmarkTorrentManifest(
    contradictoryTreeCandidate,
    seasonOneTarget,
    nestedContradictoryTreeManifest,
    { selectedFileIndexes: [0] }
  )
  assert.equal(nestedContradictoryTree.verdict, 'contradicted')
  assert.ok(nestedContradictoryTree.conflicts.includes('selected_file_wrong_path_season'))

  const parentExtra = tgt({
    nextEpisode: 1,
    latestAired: 6,
    episodes: 6,
    format: 'OVA',
    extrasParentSeasonHint: 1,
    titles: ['Example Show OVA'],
    rawSearchTitles: ['Example Show OVA']
  })
  const wrongParentManifest = {
    infoHash: hash,
    name: '[Group] Example Show Season 2 + OVA [1080p]',
    files: [{ path: 'OVA/Example Show S02 OVA - 01.mkv', length: 700_000_000 }]
  }
  const wrongParent = verifyBenchmarkTorrentManifest(
    { title: '[Group] Example Show OVA [1080p]', infoHash: hash },
    parentExtra,
    wrongParentManifest,
    seasonalManifestDeliverySelection(parentExtra, '[Group] Example Show OVA [1080p]', wrongParentManifest)
  )
  assert.equal(wrongParent.verdict, 'contradicted')
  assert.ok(wrongParent.conflicts.some((conflict) => conflict.includes('wrong_season')))

  // An OVA that inherited its parent's plain title and starts at local episode one must not
  // certify the parent's S01E01. The old file oracle accepted this exact shape because the
  // parent-season hint and shared title made both sides appear consistent.
  const inheritedTitleOva = tgt({
    nextEpisode: 1,
    latestAired: 1,
    episodes: 1,
    format: 'OVA',
    extrasParentSeasonHint: 1,
    titles: ['Example Saga'],
    rawSearchTitles: ['Example Saga'],
    relatedTitles: [{ id: 9300, relationType: 'PARENT', format: 'TV', episodes: 12, titles: ['Example Saga'] }]
  })
  const inheritedParentEpisode = { title: '[Group] Example Saga S01E01 [1080p]', infoHash: hash }
  const inheritedParentCandidate = verifyBenchmarkCandidate(inheritedParentEpisode, inheritedTitleOva)
  assert.equal(inheritedParentCandidate.verdict, 'ambiguous')
  assert.ok(inheritedParentCandidate.uncertainties.includes('unproven_alias_ownership'))
  const inheritedParentManifest = {
    infoHash: hash,
    name: '[Group] Example Saga S01E01 [1080p]',
    files: [{ path: 'Video/Example Saga S01E01.mkv', length: 700_000_000 }]
  }
  const inheritedParentFile = verifyBenchmarkTorrentManifest(
    inheritedParentEpisode,
    inheritedTitleOva,
    inheritedParentManifest,
    { selectedFileIndexes: [0] }
  )
  assert.equal(inheritedParentFile.verdict, 'ambiguous')
  assert.ok(inheritedParentFile.uncertainties.includes('selected_file_unproven_alias_ownership'))

  // A broad tracker title can still be credited when the immutable selected file itself
  // names the OVA. This avoids turning the fail-closed guard into a blanket extras ban.
  const explicitInheritedOva = verifyBenchmarkTorrentManifest(
    inheritedParentEpisode,
    inheritedTitleOva,
    {
      ...inheritedParentManifest,
      files: [{ path: 'OVA/Example Saga S01 OVA - 01.mkv', length: 700_000_000 }]
    },
    { selectedFileIndexes: [0] }
  )
  assert.equal(explicitInheritedOva.verdict, 'verified')

  const multiSeasonBundle = {
    infoHash: hash,
    name: '[Group] Example Show S01 + S02 + OVA [1080p]',
    files: [{ path: 'OVA/Example Show OVA - 01.mkv', length: 700_000_000 }]
  }
  const multiSeasonCandidate = { title: '[Group] Example Show S01 + S02 + OVA [1080p]', infoHash: hash, isPack: true }
  // Which season's OVA a generic `Example Show OVA` file is, the ownership check answers: a
  // second-season OVA answering to the same name keeps it ambiguous.
  const twoOvas = { ...parentExtra, relatedTitles: [{ id: 9301, relationType: 'SIDE_STORY', format: 'OVA', episodes: 2, titles: ['Example Show OVA'] }] }
  const genericMultiSeasonFile = verifyBenchmarkTorrentManifest(
    multiSeasonCandidate,
    twoOvas,
    multiSeasonBundle,
    { selectedFileIndexes: [0] }
  )
  assert.equal(genericMultiSeasonFile.verdict, 'ambiguous')
  assert.ok(genericMultiSeasonFile.uncertainties.includes('selected_file_unproven_alias_ownership'))
  const wrongMultiSeasonParent = verifyBenchmarkCandidate(
    multiSeasonCandidate,
    { ...parentExtra, extrasParentSeasonHint: 3 }
  )
  assert.notEqual(wrongMultiSeasonParent.verdict, 'verified')
  const explicitParentFile = {
    ...multiSeasonBundle,
    files: [{ path: 'OVA/Example Show S01 OVA - 01.mkv', length: 700_000_000 }]
  }
  assert.equal(
    verifyBenchmarkTorrentManifest(
      multiSeasonCandidate,
      parentExtra,
      explicitParentFile,
      seasonalManifestDeliverySelection(parentExtra, multiSeasonCandidate.title, explicitParentFile)
    ).verdict,
    'verified'
  )

  // A path-confirmed Torrentio file claim can explain different numbering, but cannot turn
  // that provider assertion into independent episode proof. It downgrades to ambiguity and
  // still preserves season/sibling contradictions if present.
  const hintedOvaManifest = {
    infoHash: hash,
    name: '[Group] Example Show OVA [1080p]',
    files: [{ path: 'OVA/Example Show S00E02 OVA.mkv', length: 700_000_000 }]
  }
  const hintedOva = verifyBenchmarkTorrentManifest(
    { title: '[Group] Example Show OVA [1080p]', infoHash: hash },
    parentExtra,
    hintedOvaManifest,
    {
      selectedFileIndexes: [0],
      usedFileIndexHint: true,
      fileIndexHintStatus: 'path_confirmed_video_index'
    }
  )
  assert.equal(hintedOva.verdict, 'ambiguous')
  assert.ok(hintedOva.uncertainties.includes('delivery_indexer_file_hint_episode_mapping_unverified'))
  assert.ok(!hintedOva.conflicts.includes('selected_file_wrong_episode'))

  // The resolver accepts ani.zip's season-continuous number for a split cour. The exact
  // delivery plan must carry it too, or the client can only fall back to the entire pack.
  const courTarget = tgt({
    nextEpisode: 1,
    mappedEpisode: 13,
    absoluteEpisode: 43,
    latestAired: 12,
    episodes: 12,
    format: 'TV',
    titles: ['Example Saga Season 2']
  })
   assert.deepEqual(seasonalDeliveryPlan(courTarget, '[Group] Example Saga S02 - 13 [1080p]').wantedEpisodes, [1, 13, 43])
  // Once a concrete candidate is picked, its resolver result is stronger than the target's
  // search alternatives: only S02E13 is queued from a mixed file list.
  assert.deepEqual(
    seasonalDeliveryPlan(courTarget, '[Group] Example Saga S02 - 13 [1080p]', { resolvedEpisode: 13 }).wantedEpisodes,
    [13]
  )
  assert.deepEqual(
    seasonalManifestDeliverySelection(courTarget, '[Group] Example Saga S02 - 13 [1080p]', {
      files: [{ path: 'Video/Example Saga S02 - 13.mkv' }]
    }).selectedFileIndexes,
    [0]
  )
  assert.deepEqual(
    seasonalManifestDeliverySelection(courTarget, '[Group] Example Saga S02 - 13 [1080p]', {
      files: [
        { path: 'Video/Example Saga S01 - 01.mkv' },
        { path: 'Video/Example Saga S02 - 13.mkv' }
      ]
    }, { resolvedEpisode: 13 }).selectedFileIndexes,
    [1]
  )

  // Torrentio's numeric field cannot safely be read as a raw torrent-file index: a text
  // file can precede the first video. The literal provider path is what establishes the
  // coordinate and must point at exactly one video before it changes delivery.
  const hintedManifest = {
    files: [
      { path: 'README.txt' },
      { path: 'OVA/Example Show S00E02 OVA.mkv' },
      { path: 'OVA/Example Show S00E03 OVA.mkv' }
    ]
  }
  const pathConfirmed = manifestFileIndexHintSelection(hintedManifest, [{
    index: 0,
    path: 'OVA/Example Show S00E02 OVA.mkv',
    source: 'torrentio'
  }])
  assert.deepEqual(pathConfirmed.selectedFileIndexes, [1])
  assert.equal(pathConfirmed.usedFileIndexHint, true)
  assert.equal(pathConfirmed.fileIndexHintStatus, 'path_confirmed_video_index')
  const pathless = manifestFileIndexHintSelection(hintedManifest, [{
    index: 0,
    source: 'torrentio'
  }])
  assert.deepEqual(pathless.selectedFileIndexes, [])
  assert.equal(pathless.usedFileIndexHint, false)
  assert.equal(pathless.fileIndexHintStatus, 'unusable_missing_provider_path')
  const ambiguousPath = manifestFileIndexHintSelection({
    files: [
      { path: 'A/episode.mkv' },
      { path: 'B/episode.mkv' }
    ]
  }, [{ index: 0, path: 'episode.mkv', source: 'torrentio' }])
  assert.equal(ambiguousPath.usedFileIndexHint, false)
  assert.equal(ambiguousPath.fileIndexHintStatus, 'ambiguous_provider_path')

  assert.equal(verifyBenchmarkTorrentManifest(selected, target, null).verdict, 'unavailable')
})

ok('an unrelated manifest or root cannot borrow an exact selected basename', () => {
  const hash = '9'.repeat(40)
  const target = tgt({
    anilistId: 909,
    nextEpisode: 1,
    latestAired: 12,
    episodes: 12,
    format: 'TV',
    seasonHint: 1,
    titles: ['Target Show'],
    rawSearchTitles: ['Target Show']
  })
  const candidate = { title: '[Group] Target Show S01E01 [1080p]', infoHash: hash }
  const verify = (name, filePath) => verifyBenchmarkTorrentManifest(candidate, target, {
    infoHash: hash,
    name,
    files: [{ path: filePath, length: 700_000_000 }]
  }, { selectedFileIndexes: [0] })

  // The selected file names the bytes. A folder or torrent name no work answers to neither
  // proves nor vetoes it; a folder naming another kind of work (`OVA/`) does veto.
  assert.equal(verify('Completely Different Anime S01', 'Completely Different Anime S01/Target Show S01E01.mkv').verdict, 'verified')
  for (const kind of ['OVA', 'Side Story', 'Specials']) {
    assert.equal(verify(candidate.title, `Target Show S01/${kind}/Target Show S01E01.mkv`).verdict, 'contradicted', kind)
  }
  // A folder that is another known work's name contradicts through the sibling check.
  assert.notEqual(verifyBenchmarkTorrentManifest(candidate, { ...target, relatedTitles: [{ id: 910, relationType: 'SEQUEL', titles: ['Target Show Next Generation'] }] }, {
    infoHash: hash, name: candidate.title, files: [{ path: 'Target Show Next Generation/Target Show S01E01.mkv', length: 700_000_000 }]
  }, { selectedFileIndexes: [0] }).verdict, 'verified')

  const groupCandidate = { title: '[Lost Years] Target Show S01E01', infoHash: hash }
  const groupFolder = verifyBenchmarkTorrentManifest(groupCandidate, target, {
    infoHash: hash,
    name: groupCandidate.title,
    files: [{ path: 'Lost Years/Target Show S01E01.mkv', length: 700_000_000 }]
  }, { selectedFileIndexes: [0] })
  assert.equal(groupFolder.verdict, 'verified', 'a parent repeating the observed release group is neutral')

  for (const neutralPath of [
    'Video/Target Show S01E01.mkv',
    '[Release Group]/Video/Target Show S01E01.mkv',
    'Release Group/Season 01/Target Show S01E01.mkv',
    'Target Show S01/Target Show S01E01.mkv'
  ]) {
    assert.equal(verify(candidate.title, neutralPath).verdict, 'verified', `${neutralPath} remains a neutral/target-owned container`)
  }
})

ok('a path-confirmed file can resolve only a mixed-package sibling conflict', () => {
  const hash = 'c'.repeat(40)
  const target = tgt({
    anilistId: 40748,
    nextEpisode: 1,
    latestAired: 12,
    episodes: 12,
    format: 'TV',
    seasonHint: 1,
    titles: ['Jujutsu Kaisen'],
    rawSearchTitles: ['Jujutsu Kaisen'],
    relatedTitles: [{ id: 51009, relationType: 'SEQUEL', titles: ['Jujutsu Kaisen 2nd Season'] }]
  })
  const candidate = {
    title: '[RigAV1] Jujutsu Kaisen S01 + S02 | Jujutsu Kaisen 2nd Season [1080p]',
    infoHash: hash,
    isPack: true
  }
  const manifest = {
    infoHash: hash,
    name: candidate.title,
    files: [
      { path: 'Season 1/Jujutsu Kaisen - S01E01 [1080p][AB5B4E86].mkv', length: 700_000_000 },
      { path: 'Season 2/Jujutsu Kaisen 2nd Season - S02E01 [1080p].mkv', length: 700_000_000 }
    ]
  }
  const exact = verifyBenchmarkTorrentManifest(candidate, target, manifest, {
    selectedFileIndexes: [0],
    usedFileIndexHint: true,
    fileIndexHintStatus: 'path_confirmed_video_index'
  })
  assert.equal(exact.verdict, 'verified')
  assert.ok(exact.resolvedPackageSiblingConflicts.every((conflict) => /^wrong_sibling/.test(conflict)))
  assert.equal(exact.conflicts.length, 0)

  // The exact file supplies the same evidence without a provider hint. Whole-pack,
  // extra-video and wrong-sibling selections must remain non-certifying.
  const noHint = verifyBenchmarkTorrentManifest(candidate, target, manifest, { selectedFileIndexes: [0] })
  assert.equal(noHint.verdict, 'verified')
  const wholePack = verifyBenchmarkTorrentManifest(candidate, target, manifest, {
    selectedFileIndexes: [0], wholePackFallback: true, usedFileIndexHint: true,
    fileIndexHintStatus: 'path_confirmed_video_index'
  })
  assert.notEqual(wholePack.verdict, 'verified')
  const multiple = verifyBenchmarkTorrentManifest(candidate, target, manifest, {
    selectedFileIndexes: [0, 1], usedFileIndexHint: true,
    fileIndexHintStatus: 'path_confirmed_video_index'
  })
  assert.notEqual(multiple.verdict, 'verified')
  const wrongFile = verifyBenchmarkTorrentManifest(candidate, target, manifest, {
    selectedFileIndexes: [1], usedFileIndexHint: true,
    fileIndexHintStatus: 'path_confirmed_video_index'
  })
  assert.notEqual(wrongFile.verdict, 'verified')

  // A sibling-only movie pack has no multi-season scope to waive, so it remains
  // non-certifying even where its terse filename cannot name the movie's full sibling alias.
  const movies = verifyBenchmarkTorrentManifest({
    title: '[Judas] One Piece - Movies 01-06 [1080p]',
    infoHash: hash,
    isPack: true
  }, tgt({
    anilistId: 21,
    nextEpisode: 1,
    latestAired: 1000,
    episodes: 1000,
    format: 'TV',
    seasonHint: 1,
    titles: ['One Piece'],
    rawSearchTitles: ['One Piece'],
    relatedTitles: [{ id: 459, relationType: 'OTHER', titles: ['One Piece Movie 01: The Great Gold Pirate'] }]
  }), {
    infoHash: hash,
    name: '[Judas] One Piece - Movies 01-06 [1080p]',
    files: [{ path: 'Movie 01/One Piece Movie 01.mkv', length: 700_000_000 }]
  }, {
    selectedFileIndexes: [0], usedFileIndexHint: true,
    fileIndexHintStatus: 'path_confirmed_video_index'
  })
  assert.notEqual(movies.verdict, 'verified')
  assert.equal(movies.resolvedPackageSiblingConflicts.length, 0)
  assert.ok(movies.conflicts.some(conflict => conflict.startsWith('selected_file_work_kind')))
})

ok('direct torrent metadata URLs include AnimeTosho download endpoints only', () => {
  assert.equal(isHttpTorrentMetadataUrl('https://nyaa.si/download/123.torrent'), true)
  assert.equal(isHttpTorrentMetadataUrl('https://nyaa.si/download/123'), true)
  assert.equal(isHttpTorrentMetadataUrl('https://animetosho.org/download/580969/torrent'), true)
  assert.equal(isHttpTorrentMetadataUrl('https://animetosho.org/download/580969/html'), false)
  assert.equal(isHttpTorrentMetadataUrl('https://example.invalid/download/580969'), false)
  assert.equal(isHttpTorrentMetadataUrl('magnet:?xt=urn:btih:' + 'a'.repeat(40)), false)
})

ok('seasonal target-file mappings require a unique selected, explicit file', () => {
  assert.deepEqual(
    normalizeSeasonalTargetReference({ anilistId: 101, nextEpisode: 0 }),
    { targetMediaId: 101, targetEpisode: 0 }
  )
  assert.equal(normalizeSeasonalTargetReference({ targetMediaId: 101, targetEpisode: -1 }), null)
  assert.equal(normalizeSeasonalTargetReference({ targetMediaId: 'not-an-id', targetEpisode: 1 }), null)

  const mixedSeasonManifest = {
    files: [
      { path: 'Pack/Example Saga S01E01.mkv', length: 700_000_000 },
      { path: 'Pack/Example Saga S02E01.mkv', length: 700_000_000 }
    ]
  }
  const seasonTwoTarget = tgt({
    anilistId: 202,
    nextEpisode: 1,
    latestAired: 12,
    episodes: 12,
    format: 'TV',
    seasonHint: 2,
    titles: ['Example Saga Season 2']
  })
  const frozenRuntimeProof = seasonalRuntimeProofForCandidate(
    seasonTwoTarget,
    { title: '[Group] Example Saga S02E01 [1080p]', infoHash: 'e'.repeat(40) }
  )
  assert.deepEqual(
    normalizeSeasonalRuntimeProof(frozenRuntimeProof, { targetMediaId: 202, targetEpisode: 1 }),
    frozenRuntimeProof
  )
  assert.equal(
    normalizeSeasonalRuntimeProof(frozenRuntimeProof, { targetMediaId: 101, targetEpisode: 1 }),
    null
  )
  assert.equal(seasonalRuntimeProofForCandidate(seasonTwoTarget, { title: 'missing hash' }), null)
  // This is the same selector the torrent worker uses. A broad pack with two `E01`s may
  // deliver only S02E01 for a Season 2 request; the other one is a wrong-season sibling.
  assert.deepEqual(
    seasonalManifestDeliverySelection(
      seasonTwoTarget,
      '[Group] Example Saga S02E01 [1080p]',
      mixedSeasonManifest
    ).selectedFileIndexes,
    [1]
  )
  const distinctTargets = seasonalManifestTargetFileMappings(
    mixedSeasonManifest,
    [
      { targetMediaId: 101, targetEpisode: 1, wantedEpisodes: [1], seasonHint: 1 },
      { targetMediaId: 202, targetEpisode: 1, wantedEpisodes: [1], seasonHint: 2 }
    ],
    { selectedFileIndexes: [0, 1] }
  )
  assert.deepEqual(distinctTargets.mappings, [
    { fileIndex: 0, targetMediaId: 101, targetEpisode: 1 },
    { fileIndex: 1, targetMediaId: 202, targetEpisode: 1 }
  ])
  assert.deepEqual(distinctTargets.suppressed, [])

  // One file cannot silently become the local proof for two independently requested
  // AniList entries, even if both requests have the same episode label.
  const sameFileClaim = seasonalManifestTargetFileMappings(
    { files: [mixedSeasonManifest.files[1]] },
    [
      { targetMediaId: 202, targetEpisode: 1, wantedEpisodes: [1], seasonHint: 2 },
      { targetMediaId: 303, targetEpisode: 1, wantedEpisodes: [1], seasonHint: 2 }
    ],
    { selectedFileIndexes: [0] }
  )
  assert.deepEqual(sameFileClaim.mappings, [])
  assert.deepEqual(
    sameFileClaim.suppressed.map(({ targetMediaId, reason }) => ({ targetMediaId, reason })),
    [
      { targetMediaId: 202, reason: 'multiple_targets_claim_same_file' },
      { targetMediaId: 303, reason: 'multiple_targets_claim_same_file' }
    ]
  )

  // Episode-number aliases for one AniList target are separate delivery intents: e.g.
  // local episode 01 and ani.zip's continuous episode 13.  If they select two different
  // files, neither is the single exact file that may certify this target as local.
  const alternateEpisodeClaims = seasonalManifestTargetFileMappings(
    {
      files: [
        { path: 'Pack/Example Saga S02E01.mkv' },
        { path: 'Pack/Example Saga S02E13.mkv' }
      ]
    },
    [
      { targetMediaId: 202, targetEpisode: 1, wantedEpisodes: [1], seasonHint: 2 },
      { targetMediaId: 202, targetEpisode: 1, wantedEpisodes: [13], seasonHint: 2 }
    ],
    { selectedFileIndexes: [0, 1] }
  )
  assert.deepEqual(alternateEpisodeClaims.mappings, [])
  assert.deepEqual(
    alternateEpisodeClaims.suppressed.map(({ targetMediaId, targetEpisode, reason, fileIndexes }) => ({ targetMediaId, targetEpisode, reason, fileIndexes })),
    [{
      targetMediaId: 202,
      targetEpisode: 1,
      reason: 'multiple_files_claimed_for_target',
      fileIndexes: [0, 1]
    }]
  )

  // Exact duplicate staging intent is harmless bookkeeping, not a second independent file
  // claim. Keep the single-file proof available so the ambiguity guard above stays narrow.
  const duplicateIntent = seasonalManifestTargetFileMappings(
    { files: [{ path: 'Pack/Example Saga S02E01.mkv' }] },
    [
      { targetMediaId: 202, targetEpisode: 1, wantedEpisodes: [1], seasonHint: 2 },
      { targetMediaId: 202, targetEpisode: 1, wantedEpisodes: [1], seasonHint: 2 }
    ],
    { selectedFileIndexes: [0, 0] }
  )
  assert.deepEqual(duplicateIntent.mappings, [
    { fileIndex: 0, targetMediaId: 202, targetEpisode: 1 }
  ])
  assert.deepEqual(duplicateIntent.suppressed, [])

  // Multipart delivery, a dropped file, and a provider-selected opaque path may keep a
  // torrent alive, but none can become an exact `already_local` mapping automatically.
  const multipart = seasonalManifestTargetFileMappings(
    {
      files: [
        { path: 'Pack/Example Saga S02E01 Part A.mkv' },
        { path: 'Pack/Example Saga S02E01 Part B.mkv' }
      ]
    },
    [{ targetMediaId: 202, targetEpisode: 1, wantedEpisodes: [1], seasonHint: 2 }],
    { selectedFileIndexes: [0, 1] }
  )
  assert.deepEqual(multipart.mappings, [])
  assert.equal(multipart.suppressed[0]?.reason, 'multiple_explicit_target_files')
  const providerOnly = seasonalManifestTargetFileMappings(
    { files: [{ path: 'Pack/Example Saga S02 bonus.mkv' }] },
    [{ targetMediaId: 202, targetEpisode: 1, wantedEpisodes: [1], seasonHint: 2 }],
    { selectedFileIndexes: [0] }
  )
  assert.deepEqual(providerOnly.mappings, [])
  assert.equal(providerOnly.suppressed[0]?.reason, 'provider_only_or_unproven_file')

  // ONA is an extras target too. Its explicit S00/ONA filename can guide downloading, but
  // still needs relation proof before it represents a ready/local exact target.
  const onaPlan = seasonalDeliveryPlan(
    tgt({ anilistId: 404, nextEpisode: 1, latestAired: 1, format: 'ONA', titles: ['Example Saga ONA'] }),
    '[Group] Example Saga ONA - 01 [1080p]'
  )
  assert.equal(onaPlan.extrasTarget, true)
  assert.equal(onaPlan.extrasKind, 'ona')
  assert.deepEqual(
    wantedEpisodeFileIndexes(
      ['Season 2/Example Saga S02E01.mkv', 'ONAs/Example Saga ONA - 01.mkv'],
      [1],
      { extrasTarget: true, extrasKind: 'ona' }
    ),
    [1]
  )
  const onaMapping = seasonalManifestTargetFileMappings(
    { files: [{ path: 'ONA/Example Saga ONA S00E01.mkv' }] },
    [{ targetMediaId: 404, targetEpisode: 1, wantedEpisodes: [1], extrasTarget: true, extrasKind: 'ona' }],
    { selectedFileIndexes: [0] }
  )
  assert.deepEqual(onaMapping.mappings, [])
  assert.equal(onaMapping.suppressed[0]?.reason, 'extra_target_requires_relation_proof')
})

ok('the strict oracle retains missing relation and path-context uncertainty', () => {
  const hash = 'c'.repeat(40)
  const target = tgt({
    nextEpisode: 1,
    latestAired: 12,
    episodes: 12,
    format: 'TV',
    seasonHint: 2,
    titles: ['Example Saga Season 2'],
    rawSearchTitles: ['Example Saga Season 2']
  })
  const seasonless = verifyBenchmarkCandidate(
    { title: '[Group] Example Saga - 01 [1080p]' },
    target
  )
  assert.equal(seasonless.verdict, 'ambiguous', 'the bare franchise name is not the season-2 entry\'s name')

  // An ONA named like its parent series: the parent, answering to the name, keeps episode 01.
  const unknownParentOna = verifyBenchmarkCandidate(
    { title: '[Group] Example Saga - 01 [1080p]' },
    {
      ...target,
      format: 'ONA',
      titles: ['Example Saga ONA'],
      rawSearchTitles: ['Example Saga ONA'],
      seasonHint: null,
      extrasParentSeasonHint: null,
      relatedTitles: [{ id: 9400, relationType: 'PARENT', format: 'TV', episodes: 12, titles: ['Example Saga'] }]
    }
  )
  assert.equal(unknownParentOna.verdict, 'ambiguous')
  assert.ok(unknownParentOna.uncertainties.includes('unproven_alias_ownership'))

  // Part 2's restart label is never proof, even if a mapping source has not supplied its
  // continuous episode yet. This prevents `S02E01` from resolving to the prior cour by
  // omission alone.
  const restartWithoutMapping = verifyBenchmarkCandidate(
    { title: '[Group] Example Saga S02E01 [1080p]' },
    {
      ...target,
      partHint: 2,
      titles: ['Example Saga Season 2 Part 2'],
      rawSearchTitles: ['Example Saga Season 2 Part 2']
    }
  )
  assert.equal(restartWithoutMapping.verdict, 'ambiguous')
  assert.ok(restartWithoutMapping.uncertainties.includes('unproven_part_restart_episode'))

  // A clean selected basename cannot erase an OVA marker in the actual selected release.
  const cleanFileUnderOva = verifyBenchmarkTorrentManifest(
    { title: '[Group] Example Saga S02E01 OVA [1080p]', infoHash: hash },
    target,
    {
      infoHash: hash,
      name: '[Group] Example Saga S02E01 OVA [1080p]',
      files: [{ path: 'Video/Example Saga S02E01.mkv', length: 700_000_000 }]
    },
    { selectedFileIndexes: [0] }
  )
  assert.notEqual(cleanFileUnderOva.verdict, 'verified')
  assert.ok(cleanFileUnderOva.uncertainties.includes('candidate_unproven_work_kind'))

  // Folder identity is just as material as a tracker headline. A generic `Side Story/`
  // directory must not be washed out by an otherwise exact basename before a relation map
  // has proved it belongs to the target entry.
  const cleanFileUnderSiblingFolder = verifyBenchmarkTorrentManifest(
    { title: '[Group] Example Saga S02E01 [1080p]', infoHash: hash },
    {
      ...target,
      relatedTitles: [{ id: 9002, relationType: 'SIDE_STORY', titles: ['Example Saga: Side Story'] }]
    },
    {
      infoHash: hash,
      name: '[Group] Example Saga S02E01 [1080p]',
      files: [{ path: 'Side Story/Example Saga S02E01.mkv', length: 700_000_000 }]
    },
    { selectedFileIndexes: [0] }
  )
  assert.notEqual(cleanFileUnderSiblingFolder.verdict, 'verified')
})

ok('the runtime file oracle uses file identity proof and preserves unresolved extras', () => {
  const hash = 'd'.repeat(40)
  const target = tgt({
    anilistId: 202,
    nextEpisode: 1,
    latestAired: 12,
    episodes: 12,
    format: 'TV',
    seasonHint: 2,
    titles: ['Example Saga Season 2'],
    rawSearchTitles: ['Example Saga Season 2']
  })
  const candidate = { title: '[Group] Example Saga S02E01 [1080p]', infoHash: hash }
  const manifest = {
    infoHash: hash,
    name: '[Group] Example Saga Season 2 [1080p]',
    files: [{ path: 'Video/Example Saga S02E01.mkv', length: 700_000_000 }]
  }
  const exact = verifySeasonalRuntimeFileMapping(candidate, target, manifest, 0)
  assert.equal(exact.verdict, 'verified')

  const noDirectSeason = verifySeasonalRuntimeFileMapping(
    candidate,
    { ...target, seasonHint: null },
    manifest,
    0
  )
  assert.equal(noDirectSeason.verdict, noDirectSeason.verification.verdict)
  assert.equal(noDirectSeason.verdict, 'verified', '`S02E01` is the target\'s own `Season 2` name')

  const seasonlessFile = verifySeasonalRuntimeFileMapping(
    candidate,
    target,
    { ...manifest, files: [{ path: 'Video/Example Saga - 01.mkv', length: 700_000_000 }] },
    0
  )
  assert.notEqual(seasonlessFile.verdict, 'verified')

  const ona = verifySeasonalRuntimeFileMapping(
    { title: '[Group] Example Saga ONA S02E01 [1080p]', infoHash: hash },
    { ...target, format: 'ONA', titles: ['Example Saga ONA'], rawSearchTitles: ['Example Saga ONA'] },
    {
      ...manifest,
      name: '[Group] Example Saga ONA Season 2 [1080p]',
      files: [{ path: 'Video/Example Saga ONA S02E01.mkv', length: 700_000_000 }]
    },
    0
  )
  assert.equal(ona.verdict, 'ambiguous')
  assert.ok(ona.uncertainties.includes('runtime_extra_target_requires_relation_proof'))
})

ok('extras parent mapping supplies a season only when the metadata proves one', () => {
  const extra = {
    id: 125368,
    format: 'OVA',
    relations: {
      edges: [
        { relationType: 'PARENT', node: { id: 112641, type: 'ANIME', format: 'TV' } },
        { relationType: 'SOURCE', node: { id: 86635, type: 'MANGA', format: 'MANGA' } }
      ]
    }
  }
  assert.equal(extrasParentMedia(extra)?.id, 112641)
  assert.equal(resolveExtrasParentSeasonHint(extra, { episodes: { 1: { seasonNumber: 2 } } }), 2)
  assert.equal(resolveExtrasParentSeasonHint(extra, null), null)
})
await okAsync('an extras entry that declares a season does not take a different season pack', async () => {
  // The season half of the same fact. AniList files one extras entry per season, so a pack that
  // names a season is naming which of them it carries — `Yuru Camp△ SEASON 2 OVA` was taking
  // `Season S1 + Movie + OVAs` and `Season S3 + OVAs` alike, and `Hyakushou Kizoku 2nd Season
  // OVA` was taking the third season's pack.
  const camp2 = tgt({
    nextEpisode: 1, latestAired: 1, format: 'OVA', seasonHint: 2, year: 2021,
    titles: expandTitleVariants(['Yuru Camp△ SEASON 2 OVA', 'Laid-Back Camp Season 2 OVA']).titles
  })
  const s3 = '[SavI0r-Pro] Yuru Camp△ (Laid-Back Camp) Season S3 + OVAs [BD][1080p][AV1]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(s3), camp2, { host: 'nyaa', releaseTitle: s3 })).ok, false)
  const s2 = '[SavI0r-Pro] Yuru Camp△ (Laid-Back Camp) Season S2 + OVAs [BD][1080p][AV1]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(s2), camp2, { host: 'nyaa', releaseTitle: s2 })).ok, true)

  // An entry that declares nothing keeps the shortcut: reading a silent name as season 1 is a
  // guess, and `Kaguya-sama … Zunousen OVA` spells the season 1 title while hanging off season
  // 2, where all eleven of its recorded releases say S2.
  const kaguya = tgt({
    nextEpisode: 1, latestAired: 1, format: 'OVA', year: 2021,
    titles: expandTitleVariants(['Kaguya-sama wa Kokurasetai: Tensaitachi no Renai Zunousen OVA']).titles
  })
  const kag = '[Cat66] Kaguya-sama wa Kokurasetai S2 - OVA - 1080p WEB H.265 DDP2.0 (AMZN)'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(kag), kaguya, { host: 'nyaa', releaseTitle: kag })).ok, true)

  // When the direct AniList parent mapping establishes the otherwise silent association, it
  // becomes a real season fact. This is the counterpart of the generic fallback above:
  // Kaguya's parent is season 2, whereas the original One Punch Man OVA's parent is season 1.
  const kaguyaParentS2 = { ...kaguya, extrasParentSeasonHint: 2 }
  const kagS1 = '[Cat66] Kaguya-sama wa Kokurasetai S1 - OVA - 1080p WEB H.265 DDP2.0 (AMZN)'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(kag), kaguyaParentS2, { host: 'nyaa', releaseTitle: kag })).ok, true)
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(kagS1), kaguyaParentS2, { host: 'nyaa', releaseTitle: kagS1 })).ok, false)

  const onePunchS1 = tgt({
    nextEpisode: 1, latestAired: 1, format: 'OVA', extrasParentSeasonHint: 1, year: 2015,
    titles: expandTitleVariants(['One Punch Man OVA', 'One-Punch Man OVA']).titles
  })
  const onePunchS1Pack = '[sam] One Punch Man Season 1 (S01) + OVA (BD 1080p HEVC x265 10-bit FLAC)'
  const onePunchS2Pack = '[sam] One Punch Man Season 2 (S02) + OVA (BD 1080p HEVC x265 10-bit FLAC)'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(onePunchS1Pack), onePunchS1, { host: 'nyaa', releaseTitle: onePunchS1Pack })).ok, true)
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(onePunchS2Pack), onePunchS1, { host: 'nyaa', releaseTitle: onePunchS2Pack })).ok, false)

  // A pack spanning several seasons names none of them, and ani.zip numbers extras among the
  // seasons — `High School DxD OAD` arrives as season 15 on a four-season franchise.
  const dxd = tgt({
    nextEpisode: 1, latestAired: 2, format: 'OVA', seasonHint: 15, year: 2012,
    titles: expandTitleVariants(['High School DxD OAD']).titles
  })
  const span = 'High School DxD S1 - S4 + OVAs + Specials [uncensored] [BD][1080p]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(span), dxd, { host: 'nyaa', releaseTitle: span })).ok, true)
})
await okAsync('a matching part number does not waive a season the release states as a token', async () => {
  // `partAligned` waives the season check because some groups label what AniList calls a
  // season as "Part N". It was already withdrawn when the release *declares* a season, so
  // that `Season 1 Part 2` could not satisfy a Season 2 Part 2 target — but declaration was
  // read by `explicitSeasonFromTitle`, which counts the word and `S03E07` and not a bare
  // `S03`. `[Reaktor] Attack on Titan - S03 Part 2` therefore satisfied the Final Season
  // Part 2 target on the strength of the part number alone.
  const finalPart2 = tgt({
    nextEpisode: 1, latestAired: 12, format: 'TV', seasonHint: 4, absoluteEpisode: 76, year: 2022,
    titles: expandTitleVariants([
      'Shingeki no Kyojin: The Final Season Part 2',
      'Attack on Titan Final Season Part 2'
    ]).titles
  })
  const s3p2 = '[Reaktor] Attack on Titan - Shingeki no Kyojin - S03 Part 2 [1080p][BD][x265][10-bit][Dual-Audio]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(s3p2), finalPart2, { host: 'nyaa', releaseTitle: s3p2 })).ok, false)

  // The waiver itself is untouched: a release that states no season at all still has its
  // part number read as the season, which is the case `partAligned` exists for.
  const p2 = '[Reaktor] Attack on Titan - Shingeki no Kyojin - Part 2 [1080p][BD][x265][10-bit][Dual-Audio]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(p2), finalPart2, { host: 'nyaa', releaseTitle: p2 })).ok, true)

  // Anitomy leaves a bare S3 embedded in the parsed title (`Bakuman_S3_-_01`) rather
  // than assigning animeSeason. The token is still explicit and must reach the gate.
  const bakuman = tgt({
    nextEpisode: 1,
    latestAired: 25,
    format: 'TV',
    seasonHint: 1,
    titles: expandTitleVariants(['Bakuman.']).titles
  })
  const bakumanS3 = '[hyrax]_Bakuman_S3_-_01.mkv'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(bakumanS3), bakuman, { host: 'nyaa', releaseTitle: bakumanS3 })).ok, false)
})
await okAsync('a standalone film does not take the season pack it was cut from', async () => {
  // `noOwnNumbering` waives the season check for an entry that has no numbering of its own —
  // one episode, no season, no absolute — because a season digit read off such a release is
  // usually noise. The waiver was withdrawn once already for a release that spells the word
  // (`Season 2`), but the scene mostly writes the token, and every `S02` release stayed
  // waived: the Code Geass films took `Lelouch of the Rebellion S02`, `Cardcaptor Sakura
  // Movie` took `Cardcaptor Sakura S02`, `Kimetsu no Yaiba: Mugen Ressha-hen` took S3, S4
  // and S5 alike. 752 rows across ~101 entries, the largest population left on the corpora.
  const geass = tgt({
    nextEpisode: 1, latestAired: 1, format: 'MOVIE', year: 2019,
    titles: expandTitleVariants(['Code Geass: Fukkatsu no Lelouch', 'Code Geass: Lelouch of the Re;surrection']).titles
  })
  const s2 = '[DragsterPS] Code Geass - Lelouch of the Rebellion S02 [1080p] [Multi-Audio] [Multi-Subs]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(s2), geass, { host: 'nyaa', releaseTitle: s2 })).ok, false)

  // The ordinal spelling is the same statement.
  const ccs = tgt({
    nextEpisode: 1, latestAired: 1, format: 'MOVIE', year: 1999,
    titles: expandTitleVariants(['Cardcaptor Sakura Movie', 'Cardcaptor Sakura: The Movie']).titles
  })
  const ord = '[DmonHiro] Cardcaptor Sakura - 2nd Season (BD, 720p)'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(ord), ccs, { host: 'nyaa', releaseTitle: ord })).ok, false)

  // A number that is part of the name is still not a claim about a season: `Armitage III`
  // reads as season 3 to the heuristic, and `romanIsName` — a separate term of the same
  // conjunction — keeps the row. Withdrawing this waiver must not disturb that.
  const armitage = tgt({
    nextEpisode: 1, latestAired: 1, format: 'MOVIE', year: 2002,
    titles: expandTitleVariants(['Armitage III: DUAL-MATRIX', 'Armitage III: Dual Matrix']).titles
  })
  const arm = 'Armitage III DUAL-MATRIX (BDRip 1440x1080p x265 HEVC FLACx2 2.0x2)(Dual Audio)[sxales]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(arm), armitage, { host: 'nyaa', releaseTitle: arm })).ok, true)

  // …unless the headline, with the season taken back out, is this entry and nothing else.
  // `HIGH CARD: THE FLOWERS BLOOM` is an ONA that shipped with the second season and has no
  // season of its own; Erai files it under the season it came with, and refusing that cost
  // the entry every row it had. Exact fold equality, so the Digimon shape below stays out.
  const bloomTarget = tgt({
    nextEpisode: 1, latestAired: 1, format: 'ONA', year: 2024,
    titles: expandTitleVariants(['HIGH CARD: THE FLOWERS BLOOM']).titles
  })
  const bloom = '[Erai-raws] High Card 2nd Season - The Flowers Bloom [1080p][HEVC][EAC3][Multiple Subtitle][C52EAAD6].mkv'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(bloom), bloomTarget, { host: 'nyaa', releaseTitle: bloom })).ok, true)
  assert.equal(releaseHeadlineNamesTarget(bloom, ['HIGH CARD: THE FLOWERS BLOOM']), true)
  // The movie entry carries the TV series' own synonym, so containment would rescue it.
  assert.equal(releaseHeadlineNamesTarget(
    'Digimon Digital Monsters 1999 S02 1080p Discotek EN Bluray Remux AVC PCM 2.0',
    ['Digimon Adventure (Movie)', 'Digimon Adventure', 'Digimon: Digital Monsters']
  ), false)

  // The season reader itself: a token is a statement, a name digit is not, and a pack that
  // names several seasons states none of them.
  assert.equal(seasonTokenFromReleaseTitle('Bishoujo Senshi Sailor Moon Crystal S03 BDRip 1080p Dual Audio [-ZR-]'), 3)
  assert.equal(seasonTokenFromReleaseTitle('[DmonHiro] Mobile Suit Gundam IBO - 2nd Season (BD, 720p)'), 2)
  assert.equal(seasonTokenFromReleaseTitle('KENGAN.ASHURA.S02.1080p.NF.WEB-DL.DUAL.DDP5.1.H.264-NanDesuKa'), 2)
  assert.equal(seasonTokenFromReleaseTitle('Armitage III (BDRip 1440x1080p x265 HEVC FLACx2 2.0x2)(Dual Audio)[sxales]'), null)
  assert.equal(seasonTokenFromReleaseTitle('High School DxD S1 - S4 + OVAs + Specials [uncensored] [BD][1080p]'), null)
  assert.equal(seasonTokenFromReleaseTitle('[Group] Ranma 1/2 - 01 [1080p]'), null)
})
ok('a disc volume is a slice of a season, not a different one', () => {
  // `[RH] Shokugeki no Souma Vol. 2` and `Sankarea Vol. 2` are season-1 Blu-ray volumes.
  // Reading them as season 2 put 653 of 11,524 recorded season flags on releases that are the
  // wanted season on disc two — and the same misreading is in the resolver's own season gate,
  // so it was a coverage question as much as a measurement one. The two spellings disagreed
  // before this: `Vol.3` returned null while `Vol. 3` returned 3.
  assert.equal(releaseSeasonFromTitle('[RH] Shokugeki no Souma Vol. 2 (Food Wars!) [BDRip]'), null)
  assert.equal(releaseSeasonFromTitle('[Kuroi-Nozomi] Sankarea Vol. 2 [720p BD]'), null)
  assert.equal(releaseSeasonFromTitle('Show Vol.3'), null)
  assert.equal(releaseSeasonFromTitle('Show Volume 2'), null)
  assert.equal(releaseSeasonFromTitle('Show Vol. 1-3'), null)
  // A real season still reads, and survives a volume tag sitting beside it.
  assert.equal(releaseSeasonFromTitle('Show Season 2'), 2)
  assert.equal(releaseSeasonFromTitle('Show S02E01'), 2)
  assert.equal(releaseSeasonFromTitle('Show Season 2 Vol. 1'), 2)
})
ok('a season ordinal inside a title gets the spelling releases actually use', () => {
  // The season-form expansion appends `2nd Season` to a stem, so it cannot reach a title
  // whose number is followed by more name. AniList calls the blooper reels `Kuroko no Basket
  // 2 NG-shuu`; nyaa carries `Kuroko no Basket 2nd Season NG-shuu (Complete)`. That was the
  // highest-ranked miss in the mal-top corpus (#3019), with its sibling `3 NG-shuu` (#3667)
  // returning no rows at all because no query ever stated the release's spelling.
  const v = midTitleSeasonVariants('Kuroko no Basket 2 NG-shuu')
  assert.ok(v.includes('Kuroko no Basket 2nd Season NG-shuu'))
  assert.ok(v.includes('Kuroko no Basket S2 NG-shuu'))
  assert.ok(v.includes('Kuroko no Basket II NG-shuu'))
  // A tail that is itself a season word means the ordinary expansion already owns it.
  assert.deepEqual(midTitleSeasonVariants('Show 2 Season'), [])
  assert.deepEqual(midTitleSeasonVariants('Byousoku 5 Centimeter'), [])
  assert.deepEqual(midTitleSeasonVariants('Macross 7 Plus'), [])
  // No digit, or too short a head to be a franchise name.
  assert.deepEqual(midTitleSeasonVariants('Kuroko no Basket NG-shuu'), [])
  assert.deepEqual(midTitleSeasonVariants('AB 2 X'), [])
})
await okAsync('an all-brackets disc raw recovers its title instead of parsing as BDMV', async () => {
  // `[Thanks88@U2][BDMV][CYBORG009 CALL OF JUSTICE][Vol.1]` has no unbracketed run, so Anitomy
  // called the title `BDMV` — a container format. Every gate then matched against that, and
  // all three CYBORG009 entries were misses (#8296, #9327, #9470) with their only rips sitting
  // in the index. The volume segment has to survive the rebuild, or all three installments
  // collapse onto one franchise name and any of them claims any disc.
  const soup = (n) => `[Thanks88@U2][BDMV][CYBORG009 CALL OF JUSTICE][Vol.${n}]`
  assert.equal((await parseReleaseTitle(soup(1))).animeTitle, 'CYBORG009 CALL OF JUSTICE Vol.1')
  assert.equal((await parseReleaseTitle(soup(3))).animeTitle, 'CYBORG009 CALL OF JUSTICE Vol.3')

  const part = (n) => tgt({
    nextEpisode: 1,
    latestAired: 1,
    format: 'MOVIE',
    titles: expandTitleVariants([`CYBORG009 CALL OF JUSTICE ${n}`]).titles
  })
  for (const want of [1, 2, 3]) {
    for (const got of [1, 2, 3]) {
      const line = soup(got)
      const r = await resolveReleaseToTarget(await parseReleaseTitle(line), part(want), { host: 'nyaa', releaseTitle: line })
      assert.equal(!!r.ok, want === got, `part ${want} vs Vol.${got}`)
    }
  }

  // A release with a real unbracketed title is untouched, and a bracket soup whose segments
  // are all tags has nothing to recover — it keeps the container word rather than inventing.
  assert.equal((await parseReleaseTitle('[Judas] Some Normal Show - 05 [1080p]')).animeTitle, 'Some Normal Show')
  assert.equal((await parseReleaseTitle('[grp][BDMV][1080p][FLAC]')).animeTitle, 'BDMV')
})
ok('a trailing installment number also spells as a disc volume', () => {
  // AniList numbers the three parts `1`/`2`/`3`; the only rips on nyaa are `[…][CYBORG009
  // CALL OF JUSTICE][Vol.1]` and siblings, so all three entries were misses with the exact
  // release sitting in the index.
  const v = volumeNumberVariants('CYBORG009 CALL OF JUSTICE 1')
  assert.deepEqual(v, [
    'CYBORG009 CALL OF JUSTICE Vol.1',
    'CYBORG009 CALL OF JUSTICE Vol. 1',
    'CYBORG009 CALL OF JUSTICE Volume 1'
  ])
  // The key is specific enough that it cannot claim a sibling installment.
  assert.ok(releaseMatchesTargetTitles('CYBORG009 CALL OF JUSTICE Vol.1', v, {}))
  assert.ok(!releaseMatchesTargetTitles('CYBORG009 CALL OF JUSTICE Vol.3', v, {}))
  // Heads too short to be a franchise name are left alone.
  assert.deepEqual(volumeNumberVariants('Macro 7'), [])
})
await okAsync('a franchise name in the tail cannot switch off the headline season tag', async () => {
  // `aliasOwnsSeason` exists so a container tag yields to an alias that carries the real
  // identity (ToonsHub files Star Catch Tiniping as `Catch! Teenieping S02`). It was
  // waiving the season check whenever *any* matching alias appeared, which on the mal-top
  // head population was 545 bad accepts across 151 entries and reached rank 1: the romaji
  // name in `Attack on Titan S03E01 (38) … (Shingeki no Kyojin)` folds to the season-1
  // entry, declares no season, and switched off a perfectly good S03.
  //
  // The waiver now asks whether the alias did work the headline could not.
  const snk = tgt({
    nextEpisode: 1,
    latestAired: 25,
    seasonHint: 1,
    format: 'TV',
    titles: ['Shingeki no Kyojin', 'Attack on Titan']
  })
  const s3 = '[LostYears] Attack on Titan S03E01 (38) (WEB 1080p Hi10 AAC) [Dual Audio] (Shingeki no Kyojin)'
  const got = await resolveReleaseToTarget(await parseReleaseTitle(s3), snk, { host: 'nyaa', releaseTitle: s3 })
  assert.equal(got.ok, false)

  // The season this entry does want still resolves through the same path.
  const s1 = '[LostYears] Attack on Titan S01E01 (WEB 1080p Hi10 AAC) [Dual Audio] (Shingeki no Kyojin)'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(s1), snk, { host: 'nyaa', releaseTitle: s1 })).ok, true)

  // And an alias that genuinely carries the identity still overrules a container tag —
  // the headline names a different work, so only the tail identifies this entry.
  const star = tgt({
    nextEpisode: 1,
    latestAired: 13,
    format: 'TV',
    titles: ['Shooting Star Catch! Tiniping', 'Star Catch! Teenieping']
  })
  const tini = '[ToonsHub] Catch! Teenieping S02E01 1080p (Shooting Star Catch! Tiniping)'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(tini), star, { host: 'nyaa', releaseTitle: tini })).ok, true)
})
await okAsync('a stale parenthetical cannot rewrite the headline SxxEyy', async () => {
  // VARYG (and the same CR-rip template) put a leftover AniList name in parentheses while
  // numbering the actual episode in the headline. Anitomy then rewrites `S04E01` / `S03E01`
  // to the tail's "2nd Season", and the season gate never fires because parse and want
  // agree. The episode titles are the proof: "Assassin From the White Room" is Classroom
  // of the Elite season 4, "Theatrical Malice" is Re:Zero season 3.
  const cote = tgt({
    nextEpisode: 1,
    latestAired: 13,
    seasonHint: 2,
    format: 'TV',
    titles: expandTitleVariants([
      'Youkoso Jitsuryoku Shijou Shugi no Kyoushitsu e 2nd Season',
      'Classroom of the Elite Season 2'
    ]).titles
  })
  const coteS4 = 'Classroom of the Elite S04E01 Assassin From the White Room 1080p CR WEB-DL MULTi AAC2.0 H 264-VARYG (Youkoso Jitsuryoku Shijou Shugi no Kyoushitsu e 2nd Season, Multi-Audio, Multi-Subs)'
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(coteS4), cote, { host: 'nyaa', releaseTitle: coteS4 })).ok,
    false
  )
  const coteS2 = 'Classroom of the Elite S02E01 1080p CR WEB-DL AAC2.0 H 264-VARYG (Youkoso Jitsuryoku Shijou Shugi no Kyoushitsu e 2nd Season, Multi-Subs)'
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(coteS2), cote, { host: 'nyaa', releaseTitle: coteS2 })).ok,
    true
  )

  const rz = tgt({
    nextEpisode: 1,
    latestAired: 12,
    seasonHint: 2,
    format: 'TV',
    titles: expandTitleVariants([
      'Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season Part 2',
      'Re:ZERO -Starting Life in Another World- Season 2 Part 2'
    ]).titles
  })
  const rzS3 = 'Re ZERO Starting Life in Another World S03E01 Theatrical Malice 1080p CR WEB-DL AAC2.0 H 264-VARYG (Re:Zero kara Hajimeru Isekai Seikatsu 2nd Season Part 2, Multi-Subs)'
  const rzGot = await resolveReleaseToTarget(await parseReleaseTitle(rzS3), rz, { host: 'nyaa', releaseTitle: rzS3 })
  assert.equal(rzGot.ok, false)

  // The other direction is franchise-absolute numbering, not a stale tail: S01E13 of a
  // 12-episode cour is Part 2 episode 1, and the parenthetical names that entry.
  const sugar = tgt({
    nextEpisode: 1,
    latestAired: 12,
    seasonHint: 2,
    format: 'TV',
    titles: expandTitleVariants(['Sugar Apple Fairy Tale Part 2', 'Sugar Apple Fairy Tale Season 2']).titles
  })
  const sugarRow = '[ToonsHub] Sugar Apple Fairy Tale - S01E13 (JAP 2160p 4K x264 AAC) [Multi-Subs] (Sugar Apple Fairy Tale Season 2)'
  const sugarGot = await resolveReleaseToTarget(await parseReleaseTitle(sugarRow), sugar, { host: 'nyaa', releaseTitle: sugarRow })
  assert.notEqual(sugarGot.reason, 'wrong_season')

  // A worded "season 2" in a pack note must not outrank a headline `S01` — the box still
  // holds season 1. Only `SxxEyy` is the stale-alias signal.
  const dandy = tgt({
    nextEpisode: 1,
    latestAired: 13,
    seasonHint: 1,
    format: 'TV',
    titles: expandTitleVariants(['Space Dandy', 'Space☆Dandy']).titles
  })
  const dandyRow = 'Space Dandy S01 1080p Hi10p BluRay FLAC5.1 x264 [CTR] (English Dubbed Dual Audio) (Includes season 2)'
  assert.equal(
    (await resolveReleaseToTarget(await parseReleaseTitle(dandyRow), dandy, { host: 'nyaa', releaseTitle: dandyRow })).ok,
    true
  )

  // The container case this must not disturb: headline names a different work, only the
  // tail identifies the entry, and the S02 is the umbrella's numbering.
  const star = tgt({
    nextEpisode: 1,
    latestAired: 13,
    format: 'TV',
    titles: ['Shooting Star Catch! Tiniping', 'Star Catch! Teenieping']
  })
  const tini = '[ToonsHub] Catch! Teenieping S02E01 1080p (Shooting Star Catch! Tiniping)'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(tini), star, { host: 'nyaa', releaseTitle: tini })).ok, true)
})
await okAsync('a headline naming this entry and then a sequel subtitle keeps its season tag', async () => {
  // The residue of the waiver above, and the largest remaining source of wrong-season accepts
  // on the head population — 181 rows across 55 entries, reaching rank 23. AniList files a
  // sequel's subtitle as its own work, so `Nanatsu no Taizai - Fundo no Shinpan Season 5`
  // headlines the franchise *this entry heads* and then says which season it is. The tail
  // alias (`The Seven Deadly Sins`) is the same name in the other language and adds nothing
  // the headline had not already said, so it cannot be what carries the identity.
  //
  // The check is a prefix on purpose. The waiver's own case is a *suffix* — `Catch!
  // Teenieping` inside `Star Catch! Teenieping` — where the headline really is a different,
  // umbrella work, and the test above keeps it waived.
  const nanatsu = tgt({
    nextEpisode: 1,
    latestAired: 24,
    seasonHint: 1,
    format: 'TV',
    titles: expandTitleVariants(['Nanatsu no Taizai', 'The Seven Deadly Sins']).titles
  })
  for (const bad of [
    '[GST] Nanatsu no Taizai - Fundo no Shinpan Season 5 - (01-24) [720p][Multi-Subs] (The Seven Deadly Sins)',
    '[AnimeRG] Nanatsu no Taizai - Imashime no Fukkatsu - Season 2 - (01-24) (Complete) (The Seven Deadly Sins)'
  ]) {
    assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(bad), nanatsu, { host: 'nyaa', releaseTitle: bad })).ok, false)
  }
  // The season this entry does want still resolves through the same path.
  const own = '[Judas] Nanatsu no Taizai - 01 [1080p][HEVC] (The Seven Deadly Sins)'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(own), nanatsu, { host: 'nyaa', releaseTitle: own })).ok, true)

  // Same shape where the subtitle is parenthesised rather than dashed, and where the extra
  // text is a disc marker (`DanMachi (S03+OVA)`) instead of a sequel name.
  const danmachi = tgt({
    nextEpisode: 1,
    latestAired: 13,
    seasonHint: 1,
    format: 'TV',
    titles: expandTitleVariants(['Dungeon ni Deai wo Motomeru no wa Machigatteiru Darou ka', 'DanMachi']).titles
  })
  const s3 = '[Anipakku] DanMachi (S03+OVA) [BD 1080p x265 OPUS][PT-BR] (Dungeon ni Deai wo Motomeru no wa Machigatteiru Darou ka)'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(s3), danmachi, { host: 'nyaa', releaseTitle: s3 })).ok, false)
  const s1 = '[Anipakku] DanMachi - 01 [BD 1080p x265 OPUS] (Dungeon ni Deai wo Motomeru no wa Machigatteiru Darou ka)'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(s1), danmachi, { host: 'nyaa', releaseTitle: s1 })).ok, true)
})
await okAsync('a season standing in its own segment is not a container tag any alias can withdraw', async () => {
  // The residue after the two tests above, and the whole of what was left of
  // `soft_pack_fallback`: 27 rows, every one of them TV, reaching rank 38. Those two tests
  // handle a season the headline *glues to a name* — `Attack on Titan S03E01`, `Nanatsu no
  // Taizai - Fundo no Shinpan Season 5`. Groups also write it as a bare parenthetical
  // standing beside the alias:
  //
  //     [Judas] Nanatsu no Taizai (The Seven Deadly Sins) (Season 3)
  //                               └─ alias, no season     └─ season, no alias
  //
  // `releaseAliasSegments` splits parentheticals apart, so the season was never inside the
  // segment `matchingAliasDeclaresSeason` matched, and that term returned null for every
  // release written this way — dead for exactly the shape it was written to catch. It also
  // folded each segment *with* its season words still on, which excludes any segment that
  // declares one.
  //
  // A segment that is nothing but a season names no work, so it cannot be some other work's
  // container label. The waiver's own case survives because there the season is part of the
  // headline's name phrase — see the Tiniping assertion above, which this must not disturb.
  const seisen = tgt({
    nextEpisode: 1,
    latestAired: 4,
    format: 'TV',
    titles: expandTitleVariants(['Nanatsu no Taizai: Seisen no Shirushi', 'The Seven Deadly Sins: Signs of A Holy War']).titles
  })
  const judas = '[Judas] Nanatsu no Taizai (The Seven Deadly Sins) (Season 3) [1080p][HEVC x265 10bit][Eng-Subs] (Batch)'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(judas), seisen, { host: 'nyaa', releaseTitle: judas })).ok, false)

  // Same shape with the alias in the parenthetical and the season dashed off after it.
  const kaiju = tgt({
    nextEpisode: 1,
    latestAired: 12,
    format: 'TV',
    titles: expandTitleVariants(['Kaijuu 8-gou', 'Kaiju No. 8']).titles
  })
  const s2 = '[Anime Time] Kaiju No. 8 (Kaijuu 8-gou) - (Season 2) + NC [BD] [Dual Audio][1080p][HEVC 10bit x265][AAC][Eng Sub] [Batch]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(s2), kaiju, { host: 'nyaa', releaseTitle: s2 })).ok, false)
  // The season this entry does want still resolves.
  const s1 = '[Anime Time] Kaiju No. 8 (Kaijuu 8-gou) [BD] [Dual Audio][1080p][HEVC 10bit x265][AAC][Eng Sub] [Batch]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(s1), kaiju, { host: 'nyaa', releaseTitle: s1 })).ok, true)

  // The boundary this must not cross. AniList disambiguates the 2009 Haruhi broadcast by
  // *year* rather than by `seasonHint` — `Suzumiya Haruhi no Yuuutsu (2009)`, 28 episodes,
  // whose own Russian synonym reads "Второй сезон". A release calling it Season 2 is naming
  // this entry correctly, and the precision oracle counts it a wrong-season violation only
  // because an absent `seasonHint` defaults `want` to 1. The alias here carries the season
  // *inside* its own name phrase and folds to a year-less form no title holds, so neither
  // branch above claims it and the waiver stands. Refusing it would drop the only recorded
  // BD remux of the entry.
  const haruhi2009 = tgt({
    nextEpisode: 1,
    latestAired: 28,
    format: 'TV',
    titles: expandTitleVariants(['Suzumiya Haruhi no Yuuutsu (2009)', 'The Melancholy of Haruhi Suzumiya (2009)']).titles
  })
  const cleo = '[Cleo] Suzumiya Haruhi no Yuuutsu (2009) | The Melancholy of Haruhi Suzumiya Season 2 [Dual Audio 10bit BD1080p][HEVC-x265]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(cleo), haruhi2009, { host: 'nyaa', releaseTitle: cleo })).ok, true)
})
await okAsync('an unrelated headline is not a container the alias can overrule', async () => {
  // The same waiver, failing the other way. Sylvar appends `| <romaji>` to everything it
  // posts, so `[Sylvar] WIND BREAKER Season 2 … | Gakuen Mokushiroku: HIGHSCHOOL OF THE DEAD`
  // carries this entry's romaji name while being an entirely different show — and the waiver,
  // seeing a headline that does not name the entry, read it as a container to be overruled
  // and dropped the `Season 2`. The row that actually belongs here is the sibling below.
  //
  // A real container shares vocabulary with the work it umbrellas (`Catch! Teenieping` over
  // `Star Catch! Teenieping`); an unrelated headline shares none.
  const hotd = tgt({
    nextEpisode: 1,
    latestAired: 12,
    seasonHint: 1,
    format: 'TV',
    titles: expandTitleVariants(['Gakuen Mokushiroku: HIGHSCHOOL OF THE DEAD', 'Highschool of the Dead']).titles
  })
  const wind = '[Sylvar] WIND BREAKER Season 2 (BD Remux 1080p x264 8-bit FLAC) [Dual Audio] | Gakuen Mokushiroku: HIGHSCHOOL OF THE DEAD'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(wind), hotd, { host: 'nyaa', releaseTitle: wind })).ok, false)
  const own = '[Sylvar] High School of the Dead Season 1 (BD Remux 1080p x264 8-bit FLAC) [Dual Audio] | Gakuen Mokushiroku: HIGHSCHOOL OF THE DEAD'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(own), hotd, { host: 'nyaa', releaseTitle: own })).ok, true)

  // Evidence of unrelatedness, not absence of evidence: a CJK headline tokenises to no latin
  // words at all, and treating that as unrelated refused the one BDMV that is the entry.
  const mono = tgt({
    nextEpisode: 1,
    latestAired: 26,
    seasonHint: 3,
    format: 'TV',
    titles: expandTitleVariants(['Monogatari Series: Second Season', 'Monogatari Series Second Season']).titles
  })
  const bdmv = '[U2娘@Share][BDMV][アニメ][131023]物語シリーズ セカンドシーズン 猫物語(白) 第一巻/つばさタイガー(上) (Monogatari Series: Second Season)'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(bdmv), mono, { host: 'nyaa', releaseTitle: bdmv })).ok, true)
})
await okAsync('a number opening the entry\'s own subtitle is not the episode after the dash', async () => {
  // `Detective Conan OVA 02 - 16 Suspects!?` puts `- 16` where an episode goes, but the 16
  // opens this entry's own name (`Case Closed: 16 Suspects`) and the episode is the `02`
  // before it. The dash test alone read the 16 as a stated episode and refused the only rip.
  // The word after the number decides: a real episode token is followed by a tag or the end
  // of the line, never by a word the entry's title carries beside that same number.
  const conan = tgt({
    nextEpisode: 1,
    latestAired: 1,
    format: 'OVA',
    titles: ['Meitantei Conan: 16 Nin no Yougisha', 'Case Closed: 16 Suspects', 'Detective Conan OVA 02: 16 Suspects']
  })
  const line = '[AnimeBassMe] Detective Conan OVA 02 - 16 Suspects!? [480p]'
  const got = await resolveReleaseToTarget(await parseReleaseTitle(line), conan, { host: 'nyaa', releaseTitle: line })
  assert.equal(got.ok, true)
  // Decoration on the release (`!?`) is absent from the AniList spelling, so the comparison
  // reads letters only — carrying the punctuation across made the phrase never match.
  const decorated = '[X] Detective Conan OVA 02 - 16 Suspects [480p]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(decorated), conan, { host: 'nyaa', releaseTitle: decorated })).ok, true)
})
await okAsync('an unnumbered rip is a pack even when the name ends in an abbreviated number', async () => {
  // `correctTitleNumberFalseEpisode` repairs `Attack No. 1` to the title `Attack No.1` and
  // clears the false episode — and the soft-pack heuristic then re-derived an episode from
  // the raw line, because its title-digit strippers covered `Macross 7`, `6 Angels` and
  // `OME-1` but not the abbreviation-dot form. The only rip of a 104-episode series was
  // refused as a numbered single.
  const attack = tgt({ nextEpisode: 1, latestAired: 104, format: 'TV', titles: ['Attack No.1', 'Attack No. 1'] })
  const rip = '[OldCastle] Attack No. 1'
  const got = await resolveReleaseToTarget(await parseReleaseTitle(rip), attack, { host: 'nyaa', releaseTitle: rip })
  assert.equal(got.ok, true)
  assert.equal(got.episode, 1)

  // Same shape from a disc section rather than an identity number.
  const poly = tgt({ nextEpisode: 1, latestAired: 12, format: 'TV', titles: ['Shinkyoku Soukai Polyphonica'] })
  const disc = '[DVDISO] Shinkyoku Soukai Polyphonica Sec. 1 R2J 2007'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(disc), poly, { host: 'nyaa', releaseTitle: disc })).ok, true)

  // `Ep.` is the opposite claim and must keep reading as an episode.
  const other = tgt({ nextEpisode: 5, latestAired: 12, format: 'TV', titles: ['Some Show'] })
  const single = '[Group] Some Show Ep. 3 [720p]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(single), other, { host: 'nyaa', releaseTitle: single })).ok, false)
})
ok('a CJK native title declares the season the romaji digit cannot', () => {
  // `Wanmei Shijie 5` is below the Latin headToks floor; `完美世界 第五季` is unambiguous.
  assert.equal(
    seasonHintFromTrailingDigit({
      format: 'ONA',
      episodes: 52,
      title: { romaji: 'Wanmei Shijie 5', native: '完美世界 第五季' }
    }),
    5
  )
})
await okAsync('a continuous-cour pack dated before the AniList year is not a remake', async () => {
  const target = tgt({
    nextEpisode: 1,
    latestAired: 52,
    format: 'ONA',
    year: 2024,
    airing: false,
    absoluteEpisode: 53,
    seasonHint: 5,
    titles: ['Wanmei Shijie 5', 'Perfect World 5', 'Perfect World']
  })
  const title = '[GM-Team][国漫][完美世界][Perfect World][2021][53][AVC][GB][1080P]'
  const r = await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })
  assert.equal(r.ok, true)
  assert.equal(r.episode, 1)
})
await okAsync('a franchise absolute does not license the episode numbered twice it, less one', async () => {
  // The mapped-season gate reads a franchise-continuous number back into this entry's own
  // numbering — the case directly above. That is only a match when it lands on the episode we
  // asked for. It used to also accept when the landing point happened to equal a number in
  // `allowedSearchEpisodes`, which always holds `absoluteEpisode`, and `ep - abs + 1 === abs`
  // is just `ep === 2 * abs - 1`.
  //
  // ani.zip hands out a non-1 absolute for episode 1 of plenty of ordinary first seasons
  // (Cowboy Bebop 4, Terra Formars 3, Guilty Crown 2), so this let one specific mid-season
  // episode of each stand in for episode 1. Nineteen recorded rows, fourteen of them TV.
  const target = tgt({
    nextEpisode: 1,
    latestAired: 26,
    format: 'TV',
    year: 1998,
    airing: false,
    absoluteEpisode: 4,
    titles: ['Cowboy Bebop']
  })
  const seven = '[EG] Cowboy Bebop - 07 [BD 10-bit, Dual-Audio]'
  const r = await resolveReleaseToTarget(await parseReleaseTitle(seven), target, { host: 'nyaa', releaseTitle: seven })
  assert.equal(r.ok, false, JSON.stringify(r))
  // The same line still resolves for the episode it actually is.
  const wantsSeven = tgt({ ...target, nextEpisode: 7, progress: 6 })
  const rs = await resolveReleaseToTarget(await parseReleaseTitle(seven), wantsSeven, { host: 'nyaa', releaseTitle: seven })
  assert.equal(rs.ok, true, JSON.stringify(rs))
  assert.equal(rs.episode, 7)
})
ok('a comma head is query-only, not a match key', () => {
  // Bare `Welcome to Japan` out of `Welcome to Japan, Ms. Elf! Mini Anime` let the parent
  // series' episode 1 satisfy the Mini-Anime extras entry.
  const { titles } = expandTitleVariants(
    ['Welcome to Japan, Ms. Elf! Mini Anime', 'Nihon e Youkoso Elf-san. Mini Anime'],
    { format: 'ONA', forSearch: ['Welcome to Japan, Ms. Elf! Mini Anime'] }
  )
  assert.equal(
    titles.some((t) => foldAlnum(t) === foldAlnum('Welcome to Japan')),
    false,
    String(titles)
  )
  assert.equal(
    titles.some((t) => foldAlnum(t).includes(foldAlnum('Mini Anime')) || foldAlnum(t).includes('minianime')),
    true
  )
})
await okAsync('the Mini-Anime extras entry refuses a bare parent episode', async () => {
  const { titles } = expandTitleVariants(
    ['Welcome to Japan, Ms. Elf! Mini Anime'],
    { format: 'ONA', forSearch: ['Welcome to Japan, Ms. Elf! Mini Anime'] }
  )
  const target = tgt({ nextEpisode: 1, latestAired: 12, format: 'ONA', titles })
  const parent = '[EMBER] Nihon e Youkoso Elf-san. S01E01 [1080p] (Welcome to Japan, Ms. Elf!)'
  const r = await resolveReleaseToTarget(await parseReleaseTitle(parent), target, {
    host: 'nyaa',
    releaseTitle: parent
  })
  assert.equal(r.ok, false)
})

await okAsync('Mini Anime bookends accept a parent name inserted between head and marker', async () => {
  // AniList: `2.43 Mini Anime`. Fansub: `2.43 • Seiin Koukou Danshi Volley-bu - Mini Anime`.
  const titles = expandTitleVariants(['2.43 Mini Anime'], {
    format: 'ONA',
    forSearch: ['2.43 Mini Anime']
  }).titles
  const line = '[Kyupi-RAWs] 2.43 • Seiin Koukou Danshi Volley-bu - Mini Anime [WebRip]'
  assert.equal(releaseMatchesTargetTitles(line, titles), true)
  const target = tgt({ nextEpisode: 1, latestAired: 1, format: 'ONA', titles })
  const r = await resolveReleaseToTarget(await parseReleaseTitle(line), target, { releaseTitle: line })
  assert.equal(r.ok, true)
  // A different franchise's Mini Anime must stay refused.
  assert.equal(
    releaseMatchesTargetTitles('[CenturyZeta] Yanineko Mini Anime - 01-13 (1080p)', titles),
    false
  )
})

ok('the Movie and Movie are the same film label', () => {
  assert.equal(
    titlesLooselyMatch(
      'New Initial D the Movie: Battle Digest',
      'New Initial D Movie: BATTLE DIGEST'
    ),
    true
  )
  assert.equal(
    releaseMatchesTargetTitles(
      '[DBD-Raws][头文字D 新剧场版 竞赛特辑篇/New Initial D the Movie: Battle Digest/新劇場版 頭文字D Battle Digest][1080P][BDRip]',
      ['New Initial D Movie BATTLE DIGEST', 'Shin Gekijouban Initial D BATTLE DIGEST']
    ),
    true
  )
})

ok('a short title still matches when the release only adds an OVA marker', () => {
  assert.equal(titlesLooselyMatch('Ningyo no Kizu OVA', 'Ningyo no Kizu'), true)
  assert.equal(
    releaseMatchesTargetTitles('Ningyo no Kizu OVA [Kingmenu].mkv', ['Ningyo no Kizu', "Mermaid's Scar"]),
    true
  )
})

ok('a dual pack names the second work after &', () => {
  assert.equal(
    anthologyListsTargetTitle(
      '[Alex28] Runway de Waratte Mini Anime SP1-42 & Chiyuki no Fashion Check SP1-9 [1080p]',
      ['Chiyuki no Fashion Check', "Chiyuki's Fashion Check"]
    ),
    true
  )
  // Season 1 + Specials is a pack note, not a second titled work.
  assert.equal(
    anthologyListsTargetTitle(
      '[EMBER] OniAi (2012) (Season 1 + Specials) [BDRip]',
      ['LOVE♥LOVE? Specials', 'Love Love? Specials']
    ),
    false
  )
  // Scrap Diary ≠ Scrap Diary 3 (FETISH DOLL).
  assert.equal(
    anthologyListsTargetTitle(
      '[Anonymoose] Scrap Diary + Animed!! (DVD, 10bit)',
      ['FETISH DOLL', 'Scrap Diary 3']
    ),
    false
  )
  assert.equal(
    anthologyListsTargetTitle(
      '[Anonymoose] Scrap Diary + Animed!! (DVD, 10bit)',
      ['Scrap Diary']
    ),
    true
  )
  // Identity split across a dual-pack joiner (`… Pack + Character DVD`).
  assert.equal(
    anthologyListsTargetTitle(
      '[Zero-Raws] Green Green DVD Special Footage Pack + Character DVD',
      ['Green Green Character DVD']
    ),
    true
  )
})

ok('locale and year tags do not break an otherwise exact title', () => {
  assert.equal(
    releaseMatchesTargetTitles('Luger Code 1951 - VOSTFR 1080p', ['Luger Code 1951']),
    true
  )
  assert.equal(
    releaseMatchesTargetTitles(
      '[7³ACG] Bocchi the Rock! Re:Re: ぼっち・ざ・ろっく! Re:Re: 2024 [BDRip 1080p x265 OPUS]',
      ['Bocchi the Rock! Re:Re:']
    ),
    true
  )
  // Recap Part 2 synonym sets partHint=2; the Re:Re: identity must still pass.
  assert.equal(
    releaseMatchesTargetTitles(
      '[7ACG] Bocchi the Rock! Re:Re: 2024 [BDRip]',
      ['Bocchi the Rock! Re:Re:', 'BOCCHI THE ROCK! Recap Part 2'],
      { partHint: 2 }
    ),
    true
  )
})

ok('trailing format tags and number-words do not block a title match', () => {
  assert.equal(titlesLooselyMatch('Six Angels ONA 01-06 (HKRip)', 'Six Angels'), true)
  assert.equal(titlesLooselyMatch('Six Angels', '6 Angels'), true)
  assert.equal(
    releaseMatchesTargetTitles('Six Angels ONA 01-06 (HKRip)', ['6 Angels', 'Six Angels']),
    true
  )
})

ok('volume-side and staff-credit tails are not remake qualifiers', () => {
  assert.equal(titlesLooselyMatch('A-Ko The Versus: Blue Side', 'A-Ko The Versus'), true)
  assert.equal(titlesLooselyMatch('Oval X Over - Hiroyuki Imaishi 2005', 'Oval x Over'), true)
  assert.equal(titlesLooselyMatch('Magical Play 3D DVD Remux', '3D Magical Play'), true)
})

ok('compacted synonym + title concatenates to the entry', () => {
  assert.equal(
    releaseIsTitleConcatenation('Endsky Tsui no Sora', ['End Sky', 'Tsui no Sora']),
    true
  )
  assert.equal(
    releaseMatchesTargetTitles('Endsky Tsui no Sora', ['End Sky', 'Tsui no Sora']),
    true
  )
})

ok('safe leftover recoveries: anthology slash, AL head, theatre spelling, underscore alts', () => {
  assert.equal(
    releaseMatchesTargetTitles(
      '3 Short Films: A Bite of Bone/ Anxious Body/ Bird in the Peninsula',
      ['Hantou no Tori', 'Bird in the Peninsula'],
      { wantedEpisodes: [1] }
    ),
    true
  )
  assert.equal(
    anthologyListsTargetTitle(
      '3 Short Films: A Bite of Bone/ Anxious Body/ Bird in the Peninsula',
      ['Bird in the Peninsula']
    ),
    true
  )
  assert.equal(
    releaseMatchesTargetTitles('Two on the Road (LD)', [
      'TWO ON THE ROAD: Itsumo Futari de',
      'Always Two of Us'
    ]),
    true
  )
  assert.equal(
    releaseMatchesTargetTitles('Operation Return the Treasure (neo1024)', [
      'Lupin III: Operation Return the Treasure',
      'Lupin III Otakara Henkyaku Daisakusen!!'
    ]),
    true
  )
  assert.equal(
    titlesLooselyMatch(
      'Ushio and Tora (old OAVs + Comic Deformed Theatre)',
      'Ushio to Tora: Comically Deformed Theater'
    ),
    true
  )
  assert.equal(
    releaseMatchesTargetTitles(
      '[Kurofune] Kouchou_sensei_to_kujira_-_Il_preside_e_la_balena_(x264_AAC_SUB ITA).mkv',
      ['Man & Whale', 'Kouchou-sensei to Kujira', 'Man and Whale']
    ),
    true
  )
  assert.equal(
    titlesLooselyMatch('[dmhy] Macross XX - from 20th Anniversary Premium', 'Macross XX'),
    true
  )
  assert.equal(titlesLooselyMatch('TardS] Yoru no Hi', 'Yoru no Hi'), true)
  assert.equal(
    titlesLooselyMatch('Telepathist IQ Psycho OVA [ARR]', 'IQ Psycho'),
    true
  )
  assert.equal(
    titlesLooselyMatch(
      "Cats Eye S01E08 Dads Self-Portrait",
      'Kihachiro Kawamoto\'s Self-Portrait'
    ),
    false
  )
  // Vertical presentation pipe (`︱`) must not pad the primary title past equality.
  assert.equal(
    titlesLooselyMatch(
      "[Vpan's EXTASY] Kegareboshi ao ︱ Falling Star Azure [Digital].zip",
      'Kegareboshi Ao'
    ),
    true
  )
  // English plural + filler drift on long multi-token synonyms.
  assert.equal(
    titlesLooselyMatch(
      'Transformers: Legends of the Microns [The Ultimate Collection]',
      'Transformers Legend of Micron'
    ),
    true
  )
  // Format + Batch packing after a short brand (`Mazinkaiser SKL - OVA - Batch`).
  assert.equal(
    titlesLooselyMatch('[DeadFish] Mazinkaiser SKL - OVA - Batch [BD]', 'Mazinkaiser SKL'),
    true
  )
  // Bare trailing Batch (no dash) must not pad past Mk.I / franchise-head equality.
  assert.equal(
    stripTrailingMatchNoise('Mobile Suit SD Gundam Batch'),
    'Mobile Suit SD Gundam'
  )
  assert.equal(
    releaseMatchesTargetTitles(
      '[Inka-Subs] Mobile Suit SD Gundam Batch [1080p]',
      ['Mobile Suit SD Gundam Mk. I', 'Kidou Senshi SD Gundam'],
      { format: 'SPECIAL' }
    ),
    true
  )
  // Capcom OVA: AniList `Dark Warrior` ↔ scene `Night Warriors Darkstalkers' Revenge`.
  {
    const dark = collectTitleSources({
      title: { romaji: 'Makyuu Senjou', english: 'Dark Warrior' },
      synonyms: []
    })
    assert.ok(dark.matchTitles.some((t) => /night warriors/i.test(t)))
    assert.ok(
      releaseMatchesTargetTitles(
        'Night Warriors Darkstalkers Revenge - CUSTOM BDRIP - VOSTFR',
        dark.matchTitles,
        { format: 'OVA' }
      )
    )
    assert.ok(
      releaseMatchesTargetTitles(
        '[Exiled-Destiny] Night Warriors Darkstlakers Revenge [Dual Audio]',
        dark.matchTitles,
        { format: 'OVA' }
      )
    )
  }
  // Mid-title Second ↔ II (Beast Wars); Victory stays a different show.
  assert.equal(
    titlesLooselyMatch(
      'Beast Wars II Chou Seimeitai Transformers',
      'Beast Wars Second Chou Seimeitai Transformers'
    ),
    true
  )
  assert.equal(
    titlesLooselyMatch(
      'Fight! Super Robot Lifeform Transformers Victory',
      'Beast Wars Second Chou Seimeitai Transformers'
    ),
    false
  )
  // Colon-subtitle noun phrase keeps the second noun (`Hungry Wolf`, not stop at Hungry).
  assert.ok(
    titleStems('Fatal Fury: Legend of the Hungry Wolf').some((s) =>
      /hungry\s+wolf/i.test(s)
    )
  )
  assert.ok(
    titleStems('Urotsukidoji II: Legend of the Demon Womb').some((s) =>
      /demon\s+womb/i.test(s)
    )
  )
  // Scene VS ↔ catalog Versus, including Blue/Grey Side disc labels.
  assert.equal(titlesLooselyMatch('A-Ko The Versus', 'A-Ko The VS'), true)
  assert.equal(titlesLooselyMatch('A-Ko The Versus: Blue Side', 'A-Ko The VS'), true)
  // Pinyin zhuan/chuan token drift.
  assert.equal(titlesLooselyMatch('Tai Yi Jian Xian Chuan', 'Tai Yi Jian Xian Zhuan'), true)
  // Wrong-work crumbs stay refused.
  assert.equal(
    titlesLooselyMatch(
      'Dragon Ball - Movie 2 - Sleeping Beauty in Devil Castle (Sample)',
      'Ibara-Hime mata wa Nemuri-Hime'
    ),
    false
  )
  // Article-collapsed brands must not claim episode titles that merely utter them.
  assert.equal(
    releaseMatchesTargetTitles(
      'Toilet bound Hanako kun S02E01 Hanako-kun of the Bathroom 1080p CR WEB-DL',
      ['The Bathroom', 'Bathroom']
    ),
    false
  )
  assert.equal(
    releaseMatchesTargetTitles(
      'Lord of Mysteries S01E01 The Fool 1080p AMZN WEB-DL (Guimi Zhi Zhu)',
      ['THE FOOL !', 'the fool', 'Au Fou!', 'Satsujinkyou Jidai']
    ),
    false
  )
})

await okAsync('unlabeled multi-ep OVA packs soft-accept without an OVA marker on the line', async () => {
  const two = tgt({
    nextEpisode: 1,
    latestAired: 2,
    titles: ['TWO ON THE ROAD: Itsumo Futari de', 'Always Two of Us'],
    format: 'OVA'
  })
  assert.deepEqual(
    await resolveReleaseToTarget(await parseReleaseTitle('[LonelyChaser] TWO ON THE ROAD'), two, {
      releaseTitle: '[LonelyChaser] TWO ON THE ROAD'
    }),
    { ok: true, episode: 1 }
  )
  // Parent TV for an extras OVA still refuses.
  const neko = tgt({
    nextEpisode: 1,
    latestAired: 1,
    titles: ['Nekopara OVA'],
    format: 'OVA'
  })
  assert.ok(await unreadRefused('[Erai-raws] Nekopara - 01 ~ 12 [1080p][BATCH]', neko))
})

console.log('parse determinism')
// `[JR-F]Dragonaut ~The Resonance~ 01v2 - 02` (entry 2795) is the shape a precision run was
// reported to read two different ways: episode 1 standalone, episode 2 inside a full replay.
// It is the worst kind of title to be unsure about — "episode 1 version 2, through episode 2"
// packs a version suffix, a range and a tilde-wrapped subtitle into eight characters — and an
// order-dependent answer here would make every `.local/scripts` precision and coverage figure
// unreproducible, since those compare run against run.
//
// Measured, the parser is not the variable: 27,295 corpus titles parsed forward, reversed and
// all-concurrent give byte-identical results. What did move was the tree under test — a
// concurrent edit to `releaseEpisodeSpan` between the two runs — so what these assertions pin
// is the parse itself, in every shape a caller can reach it through.
const JR_F = '[JR-F]Dragonaut ~The Resonance~ 01v2 - 02'
await okAsync('a version suffix before a range keeps the first episode', async () => {
  const parsed = await parseReleaseTitle(JR_F)
  assert.equal(parsed.episodeNumber, '01', 'the 01 of 01v2 is the episode, not the 02 after the dash')
  assert.equal(parsed.releaseVersion, '2', 'the v2 is a release version')
  assert.equal(parsed.animeTitle, 'Dragonaut ~The Resonance~')
  assert.equal(parsed.releaseGroup, 'JR-F')
})
await okAsync('the same title parses the same standalone, batched and reversed', async () => {
  // Three routes into the parser that a caller can actually take: `parseReleaseTitle` (one
  // string → `parseSingle`), `anitomyscript([…])` (an array → `parseMultiple`, which the
  // extensions handler uses), and the same array with the neighbours reordered. Anitomy holds
  // one WASM module across all of them, so a batch that leaked state between rows would show
  // up as a disagreement between these three.
  const neighbours = [
    '[SubsPlease] Frieren - 01 (1080p) [ABCD1234].mkv',
    '[Erai-raws] Rent-a-Girlfriend 3rd Season - 01 [1080p].mkv',
    '[I-Z] Dragonaut -The Resonance- 01-25',
    '[JR-F] Dragonaut - The Resonance - 01'
  ]
  const shape = (o) => `${o.anime_title || ''}|${o.episode_number || ''}|${o.release_version || ''}|${o.release_group || ''}`
  const alone = shape((await anitomyscript([JR_F]))[0])

  const forward = [...neighbours, JR_F]
  const inBatch = await anitomyscript(forward)
  assert.equal(shape(inBatch[forward.indexOf(JR_F)]), alone, 'batched must equal alone')

  const reversed = [...forward].reverse()
  const inReverse = await anitomyscript(reversed)
  assert.equal(shape(inReverse[reversed.indexOf(JR_F)]), alone, 'batch order must not matter')
  for (const t of neighbours) {
    assert.equal(
      shape(inBatch[forward.indexOf(t)]),
      shape(inReverse[reversed.indexOf(t)]),
      `neighbour parsed differently by batch position: ${t}`
    )
  }

  // Concurrent callers share one lazily-booted WASM module. `cascadeSearch` fans out over
  // host rows this way, so a cold start used to hand every in-flight caller a module of its
  // own; the results agreed but the cost did not, and a bench whose cost depends on fan-out
  // is not comparable run to run.
  const sequential = []
  for (const t of forward) sequential.push(shape((await anitomyscript([t]))[0]))
  const concurrent = await Promise.all(forward.map(async (t) => shape((await anitomyscript([t]))[0])))
  assert.deepEqual(concurrent, sequential, 'concurrent parses must match sequential ones')

  // And repeating it never drifts — the module is reused, not reset, between calls.
  for (let i = 0; i < 3; i++) assert.equal(shape((await anitomyscript([JR_F]))[0]), alone)
})

ok('file evidence resolves omitted container seasons and conventional numbered filenames', () => {
  const hash = 'a'.repeat(40)
  const target = tgt({ anilistId: 16498, format: 'TV', episodes: 25, nextEpisode: 1,
    seasonHint: 1, titles: ['Shingeki no Kyojin'], rawSearchTitles: ['Shingeki no Kyojin'] })
  const candidate = { title: '[Trix] Shingeki no Kyojin (Complete Series + OVAs) [Subbed]', infoHash: hash, isPack: true }
  const manifest = { infoHash: hash, name: '[Trix] Shingeki no Kyojin', files: [
    { path: '[Trix] Shingeki no Kyojin/Season 1/[Trix] Shingeki no Kyojin S01E01.mkv', length: 700000000 },
    { path: '[Trix] Shingeki no Kyojin/Season 2/[Trix] Shingeki no Kyojin S02E01.mkv', length: 700000000 }
  ] }
  assert.equal(verifyBenchmarkTorrentManifest(candidate, target, manifest, { selectedFileIndexes: [0] }).verdict, 'verified')
  assert.equal(verifyBenchmarkTorrentManifest(candidate, target, manifest, { selectedFileIndexes: [1] }).verdict, 'contradicted')
  for (const invalid of [null, '0', 0.5, -1]) {
    assert.equal(verifyBenchmarkTorrentManifest(candidate, target, manifest, { selectedFileIndexes: [0, invalid] }).verdict, 'contradicted')
  }
  assert.equal(verifyBenchmarkTorrentManifest(candidate, target, { ...manifest, name: 'Unrelated Show' }, { selectedFileIndexes: [0] }).verdict, 'verified',
    'a package name no work answers to does not veto the file that names the target')
  const deathNote = { ...target, seasonHint: null, titles: ['Death Note'], rawSearchTitles: ['Death Note'] }
  assert.equal(verifyBenchmarkCandidate({ title: '[Nep_Blanc] Death Note 01 .mkv' }, deathNote).verdict, 'verified')
  assert.equal(verifySeasonalRuntimeFileMapping({ title: '[Nep_Blanc] Death Note [Subbed]', infoHash: hash }, deathNote,
    { infoHash: hash, name: 'Death Note', files: [{ path: 'Death Note 01 .mkv', length: 700000000 }] }, 0).verdict, 'verified')
  assert.equal(verifyBenchmarkCandidate({ title: '[Nep_Blanc] Death Note 02 .mkv' }, deathNote).verdict, 'contradicted')
  assert.notEqual(verifyBenchmarkCandidate({ title: '[Nep_Blanc] Death Note [Side Story] 01 .mkv' }, deathNote).verdict, 'verified')
  assert.equal(verifyBenchmarkCandidate({ title: 'Death Note 01' }, deathNote).verdict, 'verified', 'a bare number after the complete name is its episode')
  assert.notEqual(verifyBenchmarkCandidate({ title: 'Death Note 2 [BD]' }, { ...deathNote, nextEpisode: 2,
    relatedTitles: [{ id: 9500, relationType: 'SEQUEL', format: 'TV', episodes: 12, titles: ['Death Note 2'] }] }).verdict, 'verified',
  'a trailing digit that is a sequel\'s name is not an episode')
})

ok('base-season relations and unknown seasons cannot select every E01 in a franchise pack', () => {
  const media = {
    id: 16498, format: 'TV', episodes: 25,
    title: { romaji: 'Shingeki no Kyojin', english: 'Attack on Titan' },
    relations: { edges: [
      { relationType: 'SEQUEL', node: { id: 20958, format: 'TV', title: { romaji: 'Shingeki no Kyojin Season 2' } } },
      { relationType: 'PREQUEL', node: { id: 20811, format: 'OVA', title: { romaji: 'Attack on Titan: No Regrets' } } }
    ] }
  }
  const seasonHint = resolveSeasonHint(media, null, 1)
  assert.equal(seasonHint, 1)
  assert.equal(resolveSeasonHint({ ...media, relations: { edges: [] } }, null, 1), null)
  assert.equal(resolveSeasonHint({ ...media, relations: { edges: [...media.relations.edges,
    { relationType: 'PREQUEL', node: { format: 'TV', title: { romaji: 'Earlier Arc' } } }
  ] } }, null, 1), null)
  const names = [1, 2, 3, 4].map((s) => `Season ${s}/Shingeki no Kyojin S0${s}E01.mkv`)
  const target = tgt({ anilistId: 16498, format: 'TV', episodes: 25, nextEpisode: 1,
    titles: ['Shingeki no Kyojin'], rawSearchTitles: ['Shingeki no Kyojin'], seasonHint })
  const manifest = { files: names.map((path) => ({ path })) }
  assert.deepEqual(seasonalManifestDeliverySelection(target, 'Shingeki no Kyojin Complete Series', manifest).selectedFileIndexes, [0])
  const unknown = seasonalManifestDeliverySelection({ ...target, seasonHint: null }, 'Shingeki no Kyojin Complete Series', manifest)
  assert.deepEqual(unknown.selectedFileIndexes, [])
  assert.equal(unknown.selectionVetoed, true)
  const opaque = seasonalManifestDeliverySelection(target, 'Shingeki no Kyojin Complete Series', { files: [{ path: 'a.mkv' }, { path: 'b.mkv' }] })
  assert.deepEqual(opaque.selectedFileIndexes, [])
  assert.equal(opaque.wholePackFallback, false)
  assert.equal(opaque.selectionVetoed, true)
  const proof = seasonalRuntimeProofForCandidate({ ...target, year: null, episodeOffset: null }, { title: 'Shingeki no Kyojin', infoHash: 'a'.repeat(40) })
  assert.equal(Object.hasOwn(proof.target, 'year'), false)
  assert.equal(Object.hasOwn(proof.target, 'episodeOffset'), false)
})

ok('shared delivery selection isolates Fairy Tail S1E1 from a broad franchise pack', () => {
  const target = tgt({
    anilistId: 6702,
    nextEpisode: 1,
    latestAired: 175,
    episodes: 175,
    format: 'TV',
    seasonHint: 1,
    titles: ['Fairy Tail'],
    rawSearchTitles: ['Fairy Tail']
  })
  const root = '[Anime Time] Fairy Tail Complete Series (Season 01 to 09+Movies+OVAs+OST) [Dual Audio]'
  const names = [
    `${root}/[Anime Time] Fairy Tail OP And ED (Plus Full OP And ED MP3)/OP And ED (2009)/001 OP/[Anime Time] Fairy Tail OP 001 Snow fairy.mkv`,
    `${root}/Movies/[Anime Time] Fairy Tail - Movie 01 - Dragon Cry.mkv`,
    `${root}/Season 01/[Anime Time] Fairy Tail - 001 - The Fairy Tail.mkv`,
    `${root}/Season 06/[Anime Time] Fairy Tail - 167 - 100 Against 1.mkv`
  ]
  const shared = seasonalWantedFileSelection(names, [1], { seasonHint: 1 })
  assert.deepEqual(shared.selectedFileIndexes, [2])
  // Episode 167 is filtered by its filename before structural vetoes; the final
  // "1" belongs to its subtitle, so it never enters the episode-one candidates.
  assert.deepEqual(shared.rejectedFileIndexes, [0, 1])
  // A movie carries no season ownership claim, so its conventional `Movies/` folder remains
  // eligible. The veto is deliberately specific to the Season 1 TV request above.
  assert.deepEqual(
    seasonalWantedFileSelection(['Movies/Example Film - 01.mkv'], [1]),
    { selectedFileIndexes: [0], rejectedFileIndexes: [] }
  )

  // The benchmark replay uses the same selector as WebTorrent, so it records the one file
  // the client is allowed to queue rather than a mixture of OP/ED, film, and Season 06.
  const delivery = seasonalManifestDeliverySelection(
    target,
    `${root} [1080p] [Batch]`,
    { files: names.map((path) => ({ path })) }
  )
  assert.deepEqual(delivery.selectedFileIndexes, [2])
  assert.equal(delivery.wholePackFallback, false)

  // A package containing only contradictory apparent E01s must not silently revert to
  // downloading every video. That is an unsafe selection failure, not missing evidence.
  const onlyUnsafe = seasonalManifestDeliverySelection(
    target,
    `${root} [1080p] [Batch]`,
    { files: [names[0], names[1], names[3]].map((path) => ({ path })) }
  )
  assert.deepEqual(onlyUnsafe.selectedFileIndexes, [])
  assert.equal(onlyUnsafe.wholePackFallback, false)
  assert.equal(onlyUnsafe.selectionVetoed, true)
})

ok('provider paths and shared swarms cannot bypass a seasonal selection veto', () => {
  const hash = 'd'.repeat(40)
  const target = tgt({
    anilistId: 40748,
    nextEpisode: 1,
    latestAired: 24,
    episodes: 24,
    format: 'TV',
    seasonHint: 1,
    titles: ['Jujutsu Kaisen'],
    rawSearchTitles: ['Jujutsu Kaisen'],
    relatedTitles: [{ id: 51009, relationType: 'SEQUEL', titles: ['Jujutsu Kaisen 2nd Season'] }]
  })
  const candidate = '[Group] Jujutsu Kaisen S01 + S02 | Jujutsu Kaisen 2nd Season [1080p]'
  const seasonOne = 'Season 1/Jujutsu Kaisen - S01E01 [1080p].mkv'
  const seasonTwo = 'Season 2/Jujutsu Kaisen 2nd Season - S02E01 [1080p].mkv'
  const manifest = {
    infoHash: hash,
    name: candidate,
    files: [
      { path: 'README.txt', length: 10_000 },
      { path: seasonOne, length: 700_000_000 },
      { path: seasonTwo, length: 700_000_000 }
    ]
  }
  const targetHint = [{ index: 0, path: seasonOne, source: 'torrentio' }]
  const safeHint = seasonalManifestDeliverySelection(target, candidate, manifest, { fileIndexHints: targetHint })
  assert.deepEqual(safeHint.selectedFileIndexes, [1])
  assert.equal(safeHint.usedFileIndexHint, true)
  assert.equal(safeHint.fileIndexHintStatus, 'path_confirmed_video_index')

  // A path-confirmed hint remains only delivery guidance. A sibling S02 file loses that
  // shortcut and ordinary matching selects the actual S01 file instead.
  const siblingHint = seasonalManifestDeliverySelection(target, candidate, manifest, {
    fileIndexHints: [{ index: 1, path: seasonTwo, source: 'torrentio' }]
  })
  assert.deepEqual(siblingHint.selectedFileIndexes, [1])
  assert.equal(siblingHint.usedFileIndexHint, undefined)
  assert.equal(siblingHint.fileIndexHintStatus, 'unsafe_provider_path')
  assert.equal(siblingHint.providerHintRejected, true)

  // Rejecting a provider's wrong-season path must still check the ordinary
  // fallback. A correctly numbered zero-length video is not deliverable.
  const brokenFallback = seasonalManifestDeliverySelection(target, candidate, {
    ...manifest,
    files: manifest.files.map((file, index) => index === 1 ? { ...file, length: 0 } : file)
  }, {
    fileIndexHints: [{ index: 1, path: seasonTwo, source: 'torrentio' }]
  })
  assert.deepEqual(brokenFallback.selectedFileIndexes, [])
  assert.equal(brokenFallback.selectionVetoed, true)
  assert.equal(brokenFallback.providerHintRejected, true)

  // If neither the unsafe provider path nor ordinary matching can supply a target file, the
  // intent explicitly vetoes whole-pack fallback. A second, merely unparseable intent cannot
  // override that veto when both requests share one torrent.
  const onlySibling = {
    infoHash: hash,
    name: candidate,
    files: [{ path: seasonTwo, length: 700_000_000 }]
  }
  const vetoed = seasonalManifestIntentFileSelection(onlySibling, {
    wantedEpisodes: [1],
    seasonHint: 1,
    fileIndexHints: [{ index: 0, path: seasonTwo, source: 'torrentio' }]
  }, {
    target,
    candidate: { title: candidate, infoHash: hash }
  })
  assert.deepEqual(vetoed.selectedFileIndexes, [])
  assert.equal(vetoed.selectionVetoed, true)
  assert.equal(vetoed.fileIndexHintStatus, 'unsafe_provider_path')
  const unresolved = seasonalManifestIntentFileSelection({
    infoHash: hash,
    name: 'Opaque package',
    files: [{ path: 'Video/opaque-video.mkv', length: 700_000_000 }]
  }, { wantedEpisodes: [1], seasonHint: 1 })
  assert.equal(unresolved.selectionVetoed, false)
  assert.equal(seasonalWholePackFallbackIsSafe([vetoed, unresolved]), false)
})

await okAsync('an oversize-only primary falls back to the smallest, with no extended wave to ask', async () => {
  const { cascadeSearch } = await import('./cascadeSearch.js')
  const { SEASONAL } = await import('@/modules/bridge.js')
  const { settings: appSettings } = await import('@/modules/settings.js')
  const previousNyaa = SEASONAL.searchNyaa
  const previousAppSettings = appSettings.value
  const target = tgt({
    nextEpisode: 1,
    latestAired: 12,
    titles: ['Gate Show'],
    oversizeIdentity: { rawSearchTitles: ['Gate Show'], title: 'Gate Show' },
    searchQueries: ['Gate Show'],
    displayTitle: 'Gate Show',
    title: 'Gate Show',
    format: 'TV',
    resolution: '1080',
    mediaIsAdult: true,
    mediaGenres: ['Hentai']
  })
  const cfg = settings({ groups: [], allowUntrustedDownloads: true, allowRemake: true, autoGrabSize: 'standard' })
  const larger = nyaa({ title: '[Larger] Gate Show - 01 [1080p]', infoHash: 'e'.repeat(40), size: 9_000_000_000, seeders: 60 })
  const smaller = nyaa({ title: '[Smaller] Gate Show - 01 [1080p]', infoHash: 'f'.repeat(40), size: 3_000_000_000, seeders: 10 })
  try {
    appSettings.value = { ...previousAppSettings, adult: 'hentai' }
    SEASONAL.searchNyaa = async () => ({ ok: true, items: [larger, smaller] })
    const out = await cascadeSearch(target, cfg, { serial: false, requestGapMs: 0 })
    // The extended sources are gone: the gate record says so, and no wave E is asked.
    assert.deepEqual(out.debug.waveEGate, { policy: 'english_primary_final_picker_v1', applicable: false,
      primaryEnglishCount: null, pickable: null, reason: 'no_extended_hosts', candidate: null })
    assert.ok(!out.debug.waves.some((wave) => wave.wave === 'E'))
    // Nothing in band came back, so the final pick is the smallest oversized release.
    assert.equal(out.ok, true)
    assert.equal(out.item.infoHash, smaller.infoHash)
    assert.equal(out.pick.sizeFallback.bytesPerEpisode, 3_000_000_000)
    assert.ok(out.event.sizeFallback)
  } finally {
    SEASONAL.searchNyaa = previousNyaa
    appSettings.value = previousAppSettings
  }
})

await okAsync('a sukebei-routed show asks nyaa, titles only first, once sukebei finds nothing acceptable', async () => {
  const { cascadeSearch } = await import('./cascadeSearch.js')
  const { SEASONAL } = await import('@/modules/bridge.js')
  const { settings: appSettings } = await import('@/modules/settings.js')
  const previousNyaa = SEASONAL.searchNyaa
  const previousAppSettings = appSettings.value
  // AniList tags the boys'-love OVA `Yarichin☆Bitch-bu` Hentai; sukebei holds nothing of it, nyaa holds the batch (final live run, 101374).
  const target = tgt({ anilistId: 101374, nextEpisode: 1, latestAired: 2, episodes: 2, titles: ['Yarichin☆Bitch-bu', 'yarichin bitch bu', 'Yarichin☆Bitch Club'],
    rawSearchTitles: ['Yarichin☆Bitch-bu', 'Yarichin☆Bitch Club'], searchQueries: ['yarichin bitch bu', 'yarichin bitch club'], displayTitle: 'Yarichin☆Bitch-bu',
    title: 'Yarichin☆Bitch-bu', format: 'OVA', resolution: '1080', mediaIsAdult: true, mediaGenres: ['Comedy', 'Hentai', 'Romance'] })
  const cfg = settings({ groups: [], allowUntrustedDownloads: true, allowRemake: true })
  const batch = nyaa({ title: '[YS] Yarichin Bitch Club OVA 1+2 [1080p] [Eng-Sub] [x265]', infoHash: 'c'.repeat(40), size: 700_000_000, seeders: 12 })
  try {
    appSettings.value = { ...previousAppSettings, adult: 'hentai' }
    resetHostBreakers()
    const calls = []
    SEASONAL.searchNyaa = async (q, opts) => {
      calls.push({ q, domain: opts?.domain, category: opts?.category })
      return { ok: true, items: opts?.domain === 'nyaa.si' ? [batch] : [] }
    }
    const out = await cascadeSearch(target, cfg, { serial: false, requestGapMs: 0 })
    const asked = calls.filter((call) => call.domain === 'nyaa.si')
    assert.ok(calls.some((call) => call.domain === 'sukebei.nyaa.si'), 'sukebei stays the primary host')
    assert.equal(asked.length, 1, 'the titles-only question answered it')
    assert.equal(asked[0].category, '1_0')
    assert.ok(!/\(01\|/.test(asked[0].q), `titles only: ${asked[0].q}`)
    assert.ok(out.items.some((item) => item.infoHash === batch.infoHash && item.host === 'nyaa'))
    // Sukebei answering with an acceptable release asks nyaa nothing.
    resetHostBreakers()
    calls.length = 0
    const own = nyaa({ title: '[Grp] Yarichin Bitch-bu - 01 [1080p]', infoHash: 'd'.repeat(40), size: 400_000_000, seeders: 5 })
    SEASONAL.searchNyaa = async (q, opts) => {
      calls.push({ q, domain: opts?.domain })
      return { ok: true, items: opts?.domain === 'sukebei.nyaa.si' ? [own] : [] }
    }
    await cascadeSearch(target, cfg, { serial: false, requestGapMs: 0 })
    assert.ok(!calls.some((call) => call.domain === 'nyaa.si'))
  } finally {
    SEASONAL.searchNyaa = previousNyaa
    appSettings.value = previousAppSettings
    resetHostBreakers()
  }
})

await okAsync('live benchmark wrong movie and transitive arc picks are rejected before delivery', async () => {
  // The arc (`Hashira Geiko Hen` of the TV series) is the title qualifier's: the verifier leaves it unproven.
  // The film pack is the listing verifier's `movie_for_tv_target`, which the picker consults (`listingContradiction`).
  for (const [titles, release, reason, conflict] of [
    [['Naruto'], '[Judas] Naruto - Movies 01-03 [BD 1080p][HEVC x265 10bit][Dual-Audio][Eng-Subs]', 'movie_for_tv_target', 'movie_for_tv_target'],
    [['Kimetsu no Yaiba', 'Demon Slayer'], '[Erai-raws] Kimetsu no Yaiba - Hashira Geiko Hen - 01 [1080p][HEVC]', null, null]
  ]) {
    const target = tgt({ anilistId: 1, format: 'TV', nextEpisode: 1, latestAired: 26, episodes: 26,
      titles, rawSearchTitles: titles, relatedTitles: [] })
    if (reason) assert.equal(await pickRefusal(release, target), reason, release)
    const oracle = verifyBenchmarkCandidate({ title: release }, target)
    assert.notEqual(oracle.verdict, 'verified', release)
    if (!conflict) continue
    assert.ok(oracle.conflicts.includes(conflict))
    const hash = 'a'.repeat(40)
    const manifest = { infoHash: hash, name: release, files: [{ path: `${release}.mkv`, length: 123456 }] }
    const selection = seasonalManifestDeliverySelection(target, release, manifest)
    assert.deepEqual(selection.selectedFileIndexes, [])
    assert.equal(selection.selectionVetoed, true)
  }
})

await okAsync('an own subtitle a bare episode number follows is no title qualifier', async () => {
  const target = tgt({ anilistId: 1, format: 'TV', nextEpisode: 9, latestAired: 13, episodes: 13,
    titles: ['Ajin', 'Ajin: Demi-Human'], rawSearchTitles: ['Ajin', 'Ajin: Demi-Human'], relatedTitles: [] })
  for (const [release, accepted] of [['[Grp] Ajin - Demi-Human 09 (720p).mp4', true], ['[Grp] Ajin - Other Story 09 (720p).mp4', false]]) {
    const resolved = await resolveReleaseToTarget(await parseReleaseTitle(release), target, { host: 'nyaa', releaseTitle: release })
    assert.equal(resolved.ok, accepted, release)
  }
  // Packaging words after an own name are no qualifier; another work's name before them still is.
  const pack = tgt({ anilistId: 2, format: 'TV', nextEpisode: 11, latestAired: 12, episodes: 12,
    titles: ['No Game No Life'], rawSearchTitles: ['No Game No Life'], relatedTitles: [] })
  for (const [release, accepted] of [['[Grp] No Game No Life - Vol.06 END [BD 720p AAC]', true],
    ['[Grp] No Game No Life - English Dub Batch [BD 720p AAC]', true], ['[Grp] No Game No Life - Zero Story Batch [BD 720p AAC]', false]]) {
    const resolved = await resolveReleaseToTarget(await parseReleaseTitle(release), pack, { host: 'nyaa', releaseTitle: release })
    assert.equal(resolved.ok, accepted, release)
  }
  // A season's number closing an own subtitle stays the season's (`Show: The Animation - Season 1`), not an episode to cut.
  const named = tgt({ anilistId: 3, format: 'TV', nextEpisode: 9, latestAired: 13, episodes: 13, seasonHint: 1,
    titles: ['Danganronpa', 'Danganronpa: The Animation'], rawSearchTitles: ['Danganronpa: The Animation', 'Danganronpa'], relatedTitles: [] })
  const season = '[Grp] Danganronpa: The Animation - Season 1 [BD 1080p]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(season), named, { host: 'nyaa', releaseTitle: season })).ok, true)
})

ok('Roman-numbered direct sequel establishes SAO first season, not a generic default', () => {
  const media = { id: 11757, format: 'TV', episodes: 25, title: { romaji: 'Sword Art Online' },
    relations: { edges: [{ relationType: 'SEQUEL', node: { id: 20594, format: 'TV', title: { romaji: 'Sword Art Online II' } } }] } }
  assert.equal(resolveSeasonHint(media, null, 1), 1)
  assert.equal(resolveSeasonHint({ ...media, relations: { edges: [] } }, null, 1), null)
  assert.equal(resolveSeasonHint({ ...media, relations: { edges: [...media.relations.edges,
    { relationType: 'PREQUEL', node: { format: 'TV' } }] } }, null, 1), null)
  const hash = 'a'.repeat(40)
  const target = tgt({ format: 'TV', nextEpisode: 1, episodes: 25, latestAired: 25, seasonHint: 1,
    titles: ['Sword Art Online'], rawSearchTitles: ['Sword Art Online'] })
  const candidate = { title: '[Breeze] Sword Art Online S1 [1080p BD][AV1][dual audio]', infoHash: hash }
  const manifest = { infoHash: hash, name: '[Breeze] Sword Art Online', files: [
    { path: '[Breeze] Sword Art Online/[Breeze] Sword Art Online - 01 [1080p BD].mkv', length: 123456 }
  ] }
  assert.equal(verifyBenchmarkTorrentManifest(candidate, target, manifest, { selectedFileIndexes: [0] }).verdict, 'verified')
  manifest.files[0].path = 'Season 2/[Breeze] Sword Art Online - 01 [1080p BD].mkv'
  assert.equal(verifyBenchmarkTorrentManifest(candidate, target, manifest, { selectedFileIndexes: [0] }).verdict, 'contradicted')
})

ok('bound groups and parenthesized remake years do not invent path identity warnings', () => {
  const hash = 'b'.repeat(40)
  const target = tgt({ format: 'TV', nextEpisode: 1, episodes: 148, latestAired: 148, year: 2011,
    titles: ['Hunter x Hunter (2011)'], rawSearchTitles: ['Hunter x Hunter (2011)'] })
  const candidate = { title: '[Kaya] Hunter x Hunter 2011 1-148 (BD 1080P X265 AAC)', infoHash: hash }
  const manifest = { infoHash: hash, name: 'Hunter x Hunter (2011)', files: [
    { path: 'Hunter x Hunter (2011)/[Kaya] Hunter x Hunter 2011 - 01 (BD 1080P X265 AAC)[D63FE8E2].mkv', length: 123456 }
  ] }
  const result = verifyBenchmarkTorrentManifest(candidate, target, manifest, { selectedFileIndexes: [0] })
  assert.equal(result.verdict, 'verified')
  assert.deepEqual(result.selectedFiles[0].verification.uncertainties, [])
  manifest.files[0].path = 'Side Story/[Kaya] Hunter x Hunter 2011 - 01.mkv'
  assert.notEqual(verifyBenchmarkTorrentManifest(candidate, target, manifest, { selectedFileIndexes: [0] }).verdict, 'verified')
})

ok('a target-bound standalone film selects one verified unnumbered video, never an opaque or mixed pack', () => {
  const target = tgt({ anilistId: 21519, format: 'MOVIE', nextEpisode: 1, episodes: 1, latestAired: 1, year: 2016,
    titles: ['Kimi no Na wa.', 'Your Name.'], rawSearchTitles: ['Kimi no Na wa.', 'Your Name.'] })
  const hash = 'c'.repeat(40)
  const title = '[MTBB] Your Name. (Dual Audio) (BD 1080p) | Kimi no Na wa. (v2)'
  const path = '[MTBB] Kimi no Na wa. (2016) v2 [97681524].mkv'
  const manifest = { infoHash: hash, name: path, files: [{ path, length: 123456 }] }
  const selection = seasonalManifestDeliverySelection(target, title, manifest)
  assert.deepEqual(selection.selectedFileIndexes, [0])
  assert.equal(verifyBenchmarkTorrentManifest({ title, infoHash: hash }, target, manifest, selection).verdict, 'verified')
  const intent = { targetMediaId: 21519, targetEpisode: 1, wantedEpisodes: [1],
    runtimeProof: seasonalRuntimeProofForCandidate(target, { title, infoHash: hash }) }
  assert.deepEqual(seasonalManifestTargetFileMappings(manifest.files, [intent], { selectedFileIndexes: [0], infoHash: hash }).mappings,
    [{ fileIndex: 0, targetMediaId: 21519, targetEpisode: 1 }])
  assert.deepEqual(seasonalManifestTargetFileMappings(manifest.files, [intent], { selectedFileIndexes: [0] }).mappings, [],
    'an array-backed worker manifest requires its independent actual torrent hash')
  assert.deepEqual(seasonalManifestTargetFileMappings(manifest.files, [{ ...intent, runtimeProof: null }],
    { selectedFileIndexes: [0] }).mappings, [])
  const withBonuses = { ...manifest, files: [
    ...manifest.files,
    { path: 'Your Name./MENU + PV/MENU.mkv', length: 123456 },
    { path: 'Your Name./MENU + PV/PV.mkv', length: 123456 }
  ] }
  const bonusSelection = seasonalManifestDeliverySelection(target, title, withBonuses)
  assert.deepEqual(bonusSelection.selectedFileIndexes, [0], 'select only the independently verified film')
  assert.equal(bonusSelection.wholePackFallback, false)
  assert.equal(verifyBenchmarkTorrentManifest({ title, infoHash: hash }, target, withBonuses,
    bonusSelection).verdict, 'verified')
  for (const files of [[{ path: 'Opaque.mkv', length: 123456 }],
    [...manifest.files, { path: 'Unrelated Movie.mkv', length: 123456 }]]) {
    assert.deepEqual(seasonalManifestDeliverySelection(target, title, { ...manifest, files }).selectedFileIndexes, [])
  }
  const collided = { ...target, aliasOwners: ['kiminonawa', 'yourname'].map(base =>
    ({ key: `${base}|1|1`, id: 2, episodes: 1, year: 2016, format: 'MOVIE', spellings: ['0'] })) }
  assert.deepEqual(seasonalManifestDeliverySelection(collided, title, manifest).selectedFileIndexes, [],
    'do not claim a film proven when another corpus entry owns all its aliases')
})

await okAsync('paced Nyaa breadth overlaps two requests without bursting starts or losing queries', async () => {
  const { runPooled } = await import('./cascadeSearch.js')
  const starts = []
  const completed = []
  let inFlight = 0
  let peak = 0
  await runPooled([0, 1, 2, 3, 4, 5], 2, async (id) => {
    starts.push(Date.now())
    peak = Math.max(peak, ++inFlight)
    await new Promise((resolve) => setTimeout(resolve, 60))
    inFlight--
    completed.push(id)
  }, 15)
  assert.equal(peak, 2, 'pacing must not serialize whole round trips')
  assert.deepEqual(completed.sort(), [0, 1, 2, 3, 4, 5])
  assert.ok(starts.slice(1).every((start, i) => start - starts[i] >= 15), 'request starts must stay paced')
})

ok('metadata-backed adaptation roots establish first runs without defaulting unknown seasons', () => {
  const media = { format: 'TV', episodes: 64, mediaStatus: 'FINISHED',
    title: { romaji: 'Hagane no Renkinjutsushi: FULLMETAL ALCHEMIST', english: 'Fullmetal Alchemist: Brotherhood' },
    relations: { edges: [
      { relationType: 'SOURCE', node: { format: 'MANGA', title: { romaji: 'Hagane no Renkinjutsushi' } } },
      { relationType: 'ALTERNATIVE', node: { format: 'TV', title: { romaji: 'Hagane no Renkinjutsushi' } } }
    ] } }
  assert.equal(resolveSeasonHint(media, null, 1), 1)
  assert.equal(resolveSeasonHint({ ...media, relations: { edges: [] } }, null, 1), null)
  assert.equal(resolveSeasonHint({ ...media, mediaStatus: 'RELEASING' }, null, 1), null)
  for (const format of ['TV', 'ONA', 'MOVIE', undefined]) {
    assert.equal(resolveSeasonHint({ ...media, relations: { edges: [...media.relations.edges,
      { relationType: 'PREQUEL', node: { format } }] } }, null, 1), null)
  }
  const ghoul = { ...media, episodes: 12, title: { romaji: 'Tokyo Ghoul' }, relations: { edges: [
    { relationType: 'SOURCE', node: { format: 'MANGA', title: { romaji: 'Tokyo Ghoul' } } },
    { relationType: 'SEQUEL', node: { format: 'TV', title: { romaji: 'Tokyo Ghoul √A' } } },
    { relationType: 'PREQUEL', node: { format: 'OVA', title: { romaji: 'Tokyo Ghoul: [JACK]' } } }
  ] } }
  assert.equal(resolveSeasonHint(ghoul, null, 1), 1, 'a supplementary OVA is not a preceding TV season')
})

ok('tilde episode ranges retain identity and still reject out-of-range requests', () => {
  const hash = 'd'.repeat(40)
  for (const separator of ['~', '-', '–', '—']) {
    const title = `[Erai-raws] Boku no Hero Academia - 01${separator}13 [1080p][Multiple Subtitle]`
    const target = tgt({ format: 'TV', nextEpisode: 13, episodes: 13, latestAired: 13, seasonHint: 1,
      titles: ['Boku no Hero Academia'], rawSearchTitles: ['Boku no Hero Academia'] })
    const manifest = { infoHash: hash, name: title, files: [
      { path: `${title}/[Erai-raws] Boku no Hero Academia - 13 [1080p].mkv`, length: 123456 }
    ] }
    assert.equal(verifyBenchmarkTorrentManifest({ title, infoHash: hash }, target, manifest,
      { selectedFileIndexes: [0] }).verdict, 'verified', separator)
    assert.equal(verifyBenchmarkCandidate({ title }, { ...target, nextEpisode: 14 }).verdict, 'contradicted')
  }
})

ok('delivery and oracle cover later episodes, season boundaries, and extras instead of episode one only', () => {
  const hash = 'e'.repeat(40)
  const title = '[Group] Boundary Saga Complete Series S01-S02'
  const files = [1, 2].flatMap((season) => [1, 2, 12, 13].map((episode) => ({
    path: `Season ${season}/[Group] Boundary Saga S0${season}E${String(episode).padStart(2, '0')}.mkv`, length: 123456
  })))
  files.push({ path: 'Extras/Boundary Saga S00E01 OVA.mkv', length: 123456 })
  const manifest = { infoHash: hash, name: title, files }
  for (const season of [1, 2]) {
    for (const episode of [1, 2, 12, 13]) {
      const target = tgt({ anilistId: season, format: 'TV', nextEpisode: episode, episodes: 13, latestAired: 13,
        seasonHint: season, titles: ['Boundary Saga'], rawSearchTitles: ['Boundary Saga'] })
      const selection = seasonalManifestDeliverySelection(target, title, manifest)
      assert.equal(selection.selectedFileIndexes.length, 1)
      const index = selection.selectedFileIndexes[0]
      assert.ok(files[index].path.includes(`S0${season}E${String(episode).padStart(2, '0')}`))
      assert.equal(verifyBenchmarkTorrentManifest({ title, infoHash: hash }, target, manifest, selection).verdict, 'verified')
      const wrong = files.findIndex((file) => file.path.includes(`S0${3 - season}E${String(episode).padStart(2, '0')}`))
      assert.equal(verifyBenchmarkTorrentManifest({ title, infoHash: hash }, target, manifest,
        { selectedFileIndexes: [wrong] }).verdict, 'contradicted')
      assert.notEqual(verifyBenchmarkTorrentManifest({ title, infoHash: hash }, target, manifest,
        { selectedFileIndexes: [files.length - 1] }).verdict, 'verified')
    }
  }
})

await okAsync('AutoGrab actually uses paced concurrent breadth and keeps the same final pick', async () => {
  const { cascadeSearch, resetHostBreakers } = await import('./cascadeSearch.js')
  const { SEASONAL } = await import('@/modules/bridge.js')
  const { settings: appSettings } = await import('@/modules/settings.js')
  const previousNyaa = SEASONAL.searchNyaa
  const previousSettings = appSettings.value
  try {
    appSettings.value = { ...previousSettings, adult: 'hentai' }
    const target = tgt({ titles: ['Boundary Show'], searchQueries: ['Boundary Show'],
      displayTitle: 'Boundary Show', title: 'Boundary Show', format: 'TV', seasonHint: 1,
      latestAired: 12, episodes: 12, nextEpisode: 1, resolution: '1080',
      mediaIsAdult: true, mediaGenres: ['Hentai'] })
    const cfg = settings({ groups: [], allowUntrustedDownloads: true, allowRemake: true })
    const run = async (requestGapMs) => {
      resetHostBreakers()
      let active = 0
      let peak = 0
      const queries = []
      const starts = []
      SEASONAL.searchNyaa = async (query) => {
        queries.push(query)
        starts.push(Date.now())
        peak = Math.max(peak, ++active)
        await new Promise(resolve => setTimeout(resolve, 60))
        active--
        return { ok: true, items: [nyaa({ title: '[Group] Boundary Show S01E01 [1080p]',
          infoHash: 'a'.repeat(40), size: 500_000_000, seeders: 10 })] }
      }
      const out = await cascadeSearch(target, cfg, { serial: requestGapMs > 0, requestGapMs })
      assert.equal(out.ok, true)
      return { peak, queries, starts, out }
    }
    const paced = await run(15)
    const unpaced = await run(0)
    assert.equal(paced.peak, 2, 'AutoGrab must overlap requests, not just expose a pool test seam')
    assert.ok(paced.queries.length > 1)
    // A timer may fire a ms or two before the wall clock reaches it (libuv's cached loop time, seen on Linux).
    for (let i = 1; i < paced.starts.length; i++) assert.ok(paced.starts[i] - paced.starts[i - 1] >= 13, `start gap ${paced.starts[i] - paced.starts[i - 1]} ms`)
    assert.deepEqual([...paced.queries].sort(), [...unpaced.queries].sort())
    assert.equal(paced.out.item.infoHash, unpaced.out.item.infoHash)
  } finally {
    SEASONAL.searchNyaa = previousNyaa
    appSettings.value = previousSettings
    resetHostBreakers()
  }
})

await okAsync('a sibling episode batch cannot borrow the parent target through its range', async () => {
  const target = tgt({ titles: ['Naruto'], rawSearchTitles: ['Naruto'], format: 'TV',
    episodes: 220, latestAired: 220, nextEpisode: 1, seasonHint: 1,
    relatedTitles: [{ id: 1735, titles: ['Naruto Shippuden', 'Naruto Shippuuden'] }] })
  const title = 'Naruto Shippuden 001-250 1080p AV1 BD+WEB Dual Audio'
  assert.ok(await pickRefusal(title, target))
  const withExtras = 'Naruto Shippuden 001-250 + OVAs 1080p'
  assert.ok(await pickRefusal(withExtras, target))
  const manifest = { infoHash: 'a'.repeat(40), files: [{ path: 'Naruto Shippuden - 01.mkv', length: 1000 }] }
  assert.deepEqual(seasonalManifestDeliverySelection(target, title, manifest, { resolvedEpisode: 1 }).selectedFileIndexes, [])
})

await okAsync('an unowned trailing title before episode numbering cannot borrow a franchise parent', async () => {
  const target = tgt({ titles: ['Nanatsu no Taizai', 'The Seven Deadly Sins'],
    rawSearchTitles: ['Nanatsu no Taizai', 'The Seven Deadly Sins'], format: 'TV', nextEpisode: 1 })
  for (const title of [
    'The Seven Deadly Sins Four Knights of the Apocalypse S01E01-E11 1080p REPACK NF WEB-DL AAC2.0 H 264-VARYG (Nanatsu no Taizai: Mokushiroku no Yonkishi, Dual-Audio, Multi-Subs)',
    '[Erai-raws] Nanatsu no Taizai - Mokushiroku no Yonkishi - 01 ~ 11 [1080p][HEVC][BATCH]',
    '[Erai-raws] Nanatsu no Taizai - Kamigami no Gekirin - 01 [1080p]'
  ]) assert.ok(await unreadRefused(title, target), title)
  for (const title of [
    '[NewbSubs] Nanatsu no Taizai 01-24 (1080p Blu-ray x265 Dual Audio) [NoobSubs]',
    '[Group] Nanatsu no Taizai - The Seven Deadly Sins S1 - 01 [1080p]',
    '[Group] Nanatsu no Taizai - 01 - The Seven Deadly Knights [1080p]',
    '[Group] Nanatsu no Taizai S01E01 - The Seven Deadly Knights [1080p]'
  ]) assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })).ok, true, title)
})

await okAsync('an unowned leading title qualifier cannot borrow the unqualified work', async () => {
  const target = tgt({ titles: ['Nanatsu no Taizai', 'The Seven Deadly Sins'],
    rawSearchTitles: ['Nanatsu no Taizai', 'The Seven Deadly Sins'], nextEpisode: 1 })
  const wrong = '[AOmundson] Sin: Nanatsu no Taizai | Seven Mortal Sins (BD 1080p x264 Hi10P FLAC Dual Audio)'
  assert.ok(await unreadRefused(wrong, target))
  for (const title of ['[Group] Nanatsu no Taizai - 01 [1080p]',
    '[Group] Nanatsu no Taizai | The Seven Deadly Sins - 01 [1080p]',
    '[Group] The Seven Deadly Sins: Nanatsu no Taizai - 01 [1080p]',
    '[Group] BD: Nanatsu no Taizai - 01 [1080p]']) {
    assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })).ok, true, title)
  }
  const own = tgt({ titles: ['Sin: Nanatsu no Taizai', 'Seven Mortal Sins'],
    rawSearchTitles: ['Sin: Nanatsu no Taizai', 'Seven Mortal Sins'], nextEpisode: 1 })
  const ownRelease = '[Group] Sin: Nanatsu no Taizai - 01 [1080p]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(ownRelease), own, { host: 'nyaa', releaseTitle: ownRelease })).ok, true)
})

await okAsync('one-word titles cannot match an interior word of an unrelated release', async () => {
  const target = tgt({ titles: ['Another'], rawSearchTitles: ['Another'], nextEpisode: 1, seasonHint: 1 })
  const wrong = '[Headpatter] Loner Life in Another World Season 1 v4 (BD 1080p HEVC 10-bit Opus) [Dual Audio] | Hitoribocchi no Isekai Kouryaku'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(wrong), target, { host: 'nyaa', releaseTitle: wrong })).ok, false)
  for (const title of ['[Group] Another - 01 [1080p]', '[Group] Another 01-12 Complete [1080p]']) {
    assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })).ok, true)
  }
})

await okAsync('explicit scene spin-offs cannot borrow a parent identity absent relation metadata', async () => {
  const parent = tgt({ titles: ['Naruto'], rawSearchTitles: ['Naruto'], format: 'TV',
    nextEpisode: 1, seasonHint: 1, relatedTitles: [] })
  for (const marker of ['Spin-Off', 'Spin.Off', 'Spin_Off', 'Spinoff']) {
    const title = `NARUTO.${marker}.Rock.Lee.and.His.Ninja.Pals.S01E01.1080p.WEB-DL`
    assert.ok(await unreadRefused(title, parent), title)
  }
  const title = 'Example Saga Spin Off - 01 [1080p]'
  const own = tgt({ titles: ['Example Saga Spin Off'], rawSearchTitles: ['Example Saga Spin Off'], nextEpisode: 1 })
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(title), own,
    { host: 'nyaa', releaseTitle: title })).ok, true)
})

ok('mapped batch delivery and runtime completion use one proven file and reject competing numbers', () => {
  const target = tgt({ anilistId: 123, titles: ['Example Saga Season 2'], rawSearchTitles: ['Example Saga Season 2'],
    format: 'TV', seasonHint: 2, nextEpisode: 1, absoluteEpisode: 26, mappedEpisode: 1,
    episodes: 12, latestAired: 12 })
  const candidate = { title: '[Group] Example Saga S2 (BD 1080p)', infoHash: 'a'.repeat(40) }
  const manifest = { infoHash: candidate.infoHash, name: candidate.title,
    files: [26, 27].map(ep => ({ path: `${candidate.title}/[Group] Example Saga - ${ep}.mkv`, length: 1000 })) }
  const selection = seasonalManifestDeliverySelection(target, candidate.title, manifest, { resolvedEpisode: 1 })
  assert.deepEqual(selection.selectedFileIndexes, [0])
  assert.equal(verifyBenchmarkTorrentManifest(candidate, target, manifest, selection).verdict, 'verified')
  const intent = { ...selection.deliveryPlan, targetMediaId: 123, targetEpisode: 1,
    runtimeProof: seasonalRuntimeProofForCandidate(target, candidate) }
  assert.deepEqual(seasonalManifestTargetFileMappings(manifest, [intent], { selectedFileIndexes: [0] }).mappings,
    [{ fileIndex: 0, targetMediaId: 123, targetEpisode: 1 }])
  assert.deepEqual(seasonalManifestDeliverySelection(target, candidate.title,
    { ...manifest, files: [manifest.files[1]] }, { resolvedEpisode: 1 }).selectedFileIndexes, [])
  const conflicting = { ...manifest, files: [{ path: 'Example Saga S03/Example Saga - 26.mkv', length: 1000 }] }
  assert.deepEqual(seasonalManifestDeliverySelection(target, candidate.title, conflicting, { resolvedEpisode: 1 }).selectedFileIndexes, [])
  const ambiguous = { ...manifest, files: [...manifest.files, { path: `${candidate.title}/Example Saga - 13.mkv`, length: 1000 }] }
  assert.deepEqual(seasonalManifestDeliverySelection({ ...target, mappedEpisode: 13 }, candidate.title,
    ambiguous, { resolvedEpisode: 1 }).selectedFileIndexes, [])
  const mixedCandidate = { ...candidate, title: 'Example Saga S1-S2 Complete' }
  const mixed = { infoHash: candidate.infoHash, name: mixedCandidate.title, files: [
    { path: 'Example Saga S01E01.mkv', length: 1000 },
    { path: 'Example Saga S02E26.mkv', length: 1000 }
  ] }
  assert.deepEqual(seasonalManifestDeliverySelection(target, mixedCandidate.title, mixed,
    { resolvedEpisode: 1 }).selectedFileIndexes, [1])
  assert.deepEqual(seasonalManifestDeliverySelection(target, mixedCandidate.title,
    { ...mixed, files: [mixed.files[0]] }, { resolvedEpisode: 1 }).selectedFileIndexes, [])
})

ok('episode title files inherit literal folder identity but unrelated works do not', () => {
  const target = tgt({ titles: ['Steins;Gate'], rawSearchTitles: ['Steins;Gate'], format: 'TV', seasonHint: 1, nextEpisode: 1 })
  const candidate = { title: 'Steins;Gate S01 [Dual Audio Eng AC3 5.1 + Jap AAC]', infoHash: 'a'.repeat(40) }
  const verify = path => verifyBenchmarkTorrentManifest(candidate, target,
    { infoHash: candidate.infoHash, name: 'Steins;Gate S01', files: [{ path, length: 1000 }] }, { selectedFileIndexes: [0] })
  assert.equal(verify('Steins;Gate S01/S01E01 - Turning Point.mkv').verdict, 'verified')
  assert.notEqual(verify('Steins;Gate S01/S01E02 - Turning Point.mkv').verdict, 'verified')
  assert.notEqual(verify('Steins;Gate S02/S01E01 - Turning Point.mkv').verdict, 'verified')
  assert.notEqual(verify('Steins;Gate S01/Unrelated Work - 01.mkv').verdict, 'verified')
  assert.deepEqual(seasonalWantedFileSelection(['AnimeRG Sample/Sample - 01.mkv', 'Naruto Shippuden - 001.mkv'], [1]).selectedFileIndexes, [1])
})

ok('provider OR phrases are deduplicated after query-operator stripping', () => {
  const query = buildBaselineOrQuery(['Example Saga', 'Example Saga', 'Example (Saga)'])
  const phrases = query.q.match(/"[^"]+"/g) || []
  assert.ok(phrases.length)
  assert.equal(new Set(phrases.map(value => value.toLowerCase())).size, phrases.length)
})

ok('one-episode delivery narrows numbered extras only to a unique independently verified file', () => {
  const target = tgt({ anilistId: 123, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'],
    format: 'TV', seasonHint: 1, nextEpisode: 1 })
  const candidate = { title: 'Example Saga S01 Complete', infoHash: 'a'.repeat(40) }
  const files = ['Example Saga S01E01.mkv', 'Unknown Supplement 1.mkv']
    .map(path => ({ path, length: 1000 }))
  const select = (files, wantedEpisodes = [1]) => seasonalManifestIntentFileSelection(
    { infoHash: candidate.infoHash, files }, { wantedEpisodes, seasonHint: 1 }, { target, candidate })
  assert.deepEqual(select(files).selectedFileIndexes, [0])
  assert.deepEqual(select([...files, { path: 'Example Saga S01E01.mp4', length: 1000 }]).selectedFileIndexes, [0, 1, 2])
  assert.deepEqual(select([files[1], { path: 'Opaque - 01.mkv', length: 1000 }]).selectedFileIndexes, [0, 1])
  assert.deepEqual(select(files, [1, 2]).selectedFileIndexes, [0, 1])
})

ok('normalized runtime proofs preserve catalog sibling format and year for mixed bundles', () => {
  const target = tgt({ anilistId: 123, anidbAid: 456, titles: ['Example Saga'], rawSearchTitles: ['Example Saga'],
    nextEpisode: 1, seasonHint: 1, format: 'TV', relatedTitles: [
      { id: 124, titles: ['Example Saga Voyage'], format: 'movie', year: '2020' },
      { id: 125, titles: ['Unknown'], format: 'invalid', year: null }
    ] })
  const candidate = { title: 'Example Saga (S01 + Movie)', infoHash: 'a'.repeat(40) }
  const manifest = { infoHash: candidate.infoHash, name: candidate.title, files: [
    { path: `${candidate.title}/Example Saga S01E01.mkv`, length: 1000 },
    { path: `${candidate.title}/Example Saga Voyage (2020).mkv`, length: 1000 }
  ] }
  const proof = normalizeSeasonalRuntimeProof(seasonalRuntimeProofForCandidate(target, candidate), target)
  assert.equal(proof.target.anidbAid, 456)
  for (const anidbAid of [null, 0, -1, 1.5, '456', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(seasonalRuntimeProofForCandidate({ ...target, anidbAid }, candidate).target.anidbAid, undefined)
  }
  assert.deepEqual(proof.target.relatedTitles[0], { id: 124, titles: ['Example Saga Voyage'], format: 'MOVIE', year: 2020 })
  assert.deepEqual(proof.target.relatedTitles[1], { id: 125, titles: ['Unknown'] })
  const original = { ...target, relatedTitles: [{ ...target.relatedTitles[0], format: 'MOVIE', year: 2020 }] }
  assert.equal(verifyBenchmarkTorrentManifest(candidate, original, manifest, { selectedFileIndexes: [0] }).verdict, 'verified')
  assert.equal(verifyBenchmarkTorrentManifest(proof.candidate, proof.target, manifest, { selectedFileIndexes: [0] }).verdict, 'verified')
  assert.notEqual(verifyBenchmarkTorrentManifest(proof.candidate, proof.target, manifest, { selectedFileIndexes: [1] }).verdict, 'verified')
})

ok('ordinary delivery separates numbered interviews and alternate-cut partitions from episode numbers', () => {
  const paths = ['[CBM]_Example_Saga_English_Interview_1__[HEVC_480p].mkv',
    'Interviews/Example Saga - 01.mkv', "Director’s Cut/Example Saga - 01.mkv",
    'Shin Henshuu-ban/Example Saga - EP01.mkv', 'Re-Edited/Example Saga - 01.mkv',
    'Example Saga - 01.mkv', 'Example Saga - 01 - The Interview.mkv']
  for (const seasonHint of [undefined, 1]) {
    assert.deepEqual(seasonalWantedFileSelection(paths, [1], { seasonHint }).selectedFileIndexes, [5, 6])
    assert.deepEqual(seasonalWantedFileSelection([paths[1]], [1], { seasonHint, targetTitles: ['Example Interviews'] }).selectedFileIndexes, [0])
    assert.deepEqual(seasonalWantedFileSelection([paths[2]], [1], { seasonHint, targetTitles: ["Example Saga Director’s Cut"] }).selectedFileIndexes, [0])
  }
  assert.deepEqual(seasonalWantedFileSelection([paths[1]], [1], { extrasTarget: true }).selectedFileIndexes, [0])
})

ok('numbered omake, picture dramas and extras cannot become ordinary episode one', () => {
  const paths = ['[Group]_Example_R2_Omake_1_[1080p].mkv',
    '[Group]_Example_R2_Picture_Drama_-_09_-_Episode_25.01_[1080p].mkv',
    '[Group]_Example_-_Extra_01_-_Clean_Opening_[1080p].mkv',
    '[Group]_Example_-_Extra_02_-_Ending_1_[1080p].mkv',
    '[Group]_Example_-_01_-_Dog_&_Chainsaw_[1080p].mkv']
  assert.deepEqual(seasonalWantedFileSelection(paths, [1], { seasonHint: 1 }).selectedFileIndexes, [4])
  assert.deepEqual(seasonalWantedFileSelection([paths[0]], [1], { extrasTarget: true }).selectedFileIndexes, [0])
  assert.deepEqual(seasonalWantedFileSelection([paths[0]], [1], { targetTitles: ['Example Omake'] }).selectedFileIndexes, [0])
  assert.deepEqual(seasonalWantedFileSelection(['Example - 01 - Extra 01.mkv'], [1]).selectedFileIndexes, [0])
})

ok('standalone E episode markers select the intended file without reading codecs', () => {
  const paths = ['[Group] Example - E01 [1080p].mkv', '[Group] Example - E02 [1080p].mkv',
    '[Group] Example - HEVC1080p.mkv', '[Group] Example - E01080p.mkv']
  assert.deepEqual(seasonalWantedFileSelection(paths, [1]).selectedFileIndexes, [0])
  assert.equal(explicitEpisodeFromTitle('Example - E01.5.mkv'), null)
})

ok('a mixed root season-plus-OVA list does not classify the normal episode as an extra', () => {
  const root = 'Example Saga (Season 01 + OVA)'
  const target = tgt({ anilistId: 1, nextEpisode: 1, format: 'TV', seasonHint: 1,
    titles: ['Example Saga'], rawSearchTitles: ['Example Saga'],
    relatedTitles: [{ id: 2, format: 'OVA', titles: ['Example Saga OVA'] }] })
  const manifest = { infoHash: 'a'.repeat(40), name: root, files: [
    { path: `${root}/Example Saga S01E01.mkv`, length: 1000 },
    { path: `${root}/OVA/Example Saga OVA - 01.mkv`, length: 1000 }
  ] }
  const delivery = seasonalManifestDeliverySelection(target, root, manifest, { resolvedEpisode: 1 })
  assert.deepEqual(delivery.selectedFileIndexes, [0])
  assert.equal(delivery.wholePackFallback, false)
  assert.deepEqual(seasonalWantedFileSelection([`${root}/OVA/Example Saga - 01.mkv`], [1]).selectedFileIndexes, [])
  assert.deepEqual(seasonalWantedFileSelection([`${root}/Example Saga OVA - 01.mkv`], [1]).selectedFileIndexes, [])
  assert.deepEqual(seasonalWantedFileSelection(['Example Saga (Season 01 + OVA + Unknown)/Example Saga - 01.mkv'], [1]).selectedFileIndexes, [])
})

ok('hexadecimal group labels cannot outrank the actual episode marker', () => {
  const path = '[0x539] Example Saga/[0x539] Example Saga - 01 [1080p].mkv'
  assert.deepEqual(episodesFromFileName(path), [1])
  assert.deepEqual(explicitEpisodesFromTitle('[0x539] Example Saga - 01-02 [1080p]'), [1, 2])
  assert.equal(explicitEpisodeFromTitle('[0x539] Example Saga - 01 [1080p]').episode, 1)
  assert.deepEqual(explicitEpisodesFromTitle('Example Saga 01x12-13.mkv'), [12, 13])
  assert.deepEqual(explicitEpisodeFromTitle('Example Saga 0x01.mkv'), { season: 0, episode: 1 })
  assert.deepEqual(explicitEpisodesFromTitle('[S01E02] Example Saga.mkv'), [2])
  assert.deepEqual(seasonalWantedFileSelection([path], [1]).selectedFileIndexes, [0])
})

ok('unbracketed root extra lists preserve explicit ordinary season files only', () => {
  for (const root of ['Example Saga S1 + S2 + OVA + Movie [BD 1080p]', 'Example Saga (2008) + OVA [BD 1080p]']) {
    assert.deepEqual(episodesFromFileName(`${root}/Example Saga S01E01.mkv`), [1])
    assert.deepEqual(episodesFromFileName(`${root}/OVA/Example Saga S01E01.mkv`), [])
    assert.deepEqual(episodesFromFileName(`${root}/Example Saga OVA S01E01.mkv`), [])
  }
  for (const root of ['Example Saga + OVA + Unknown', 'Example Saga (OVA + Unknown)', 'Example Saga OVA + Movie']) {
    assert.deepEqual(episodesFromFileName(`${root}/Example Saga S01E01.mkv`), [])
  }
  assert.deepEqual(episodesFromFileName('Example Saga + OVA [BD]/Example Saga - 01.mkv'), [])
  assert.deepEqual(episodesFromFileName('Example Saga + OVA/Example Saga S00E01.mkv'), [])
  const title = 'Example Saga (2008) + OVA'
  const target = tgt({ anilistId: 1, year: 2008, nextEpisode: 1, format: 'TV', seasonHint: 1,
    titles: ['Example Saga'], rawSearchTitles: ['Example Saga'],
    relatedTitles: [{ id: 2, format: 'OVA', titles: ['Example Saga OVA'] }] })
  const manifest = { infoHash: 'a'.repeat(40), name: title, files: [
    { path: `${title}/Example Saga S01E01.mkv`, length: 1000 },
    { path: `${title}/OVA/Example Saga OVA - 01.mkv`, length: 1000 }
  ] }
  const delivery = seasonalManifestDeliverySelection(target, title, manifest, { resolvedEpisode: 1 })
  assert.deepEqual(seasonalWantedFileSelection(manifest.files.map(file => file.path), [1], { seasonHint: 1 }).selectedFileIndexes, [0])
  // Parsing an ordinary episode is not permission to waive unresolved bundle identity.
  assert.deepEqual(delivery.selectedFileIndexes, [])
  assert.equal(delivery.wholePackFallback, false)
})

ok('ordinary delivery excludes dedicated credits directories without inventing a season', () => {
  const credits = ['NC/NCED/01 - Wind.mkv', 'NC/NCOP/01 - R★O★C★K★S.mkv',
    'OP/Show - 01.mkv', 'ED/Show - 01.mkv']
  const files = [...credits, 'Show/Show - 01.mkv', 'Show/Show - 01 - OP Hero.mkv']
  for (const seasonHint of [undefined, 1]) {
    assert.deepEqual(seasonalWantedFileSelection(files, [1], { seasonHint }).selectedFileIndexes, [4, 5])
    assert.deepEqual(seasonalWantedFileSelection(['OP/Show - 01.mkv'], [1],
      { seasonHint, targetTitles: ['OP'] }).selectedFileIndexes, [0])
  }
  assert.deepEqual(seasonalWantedFileSelection(['OP/Show - 01.mkv'], [1],
    { extrasTarget: true }).selectedFileIndexes, [0])
})

await okAsync('alternate TV cuts cannot borrow the original series catalog identity', async () => {
  const target = tgt({ titles: ['Re:Zero kara Hajimeru Isekai Seikatsu'],
    rawSearchTitles: ['Re:Zero kara Hajimeru Isekai Seikatsu'], format: 'TV',
    nextEpisode: 1, latestAired: 25, seasonHint: 1 })
  for (const label of ["Director's Cut", 'Director’s Cut', 'Directors.Cut', 'Re-Edit', 'Shin Henshuu-ban']) {
    const title = `[Group] Re:Zero kara Hajimeru Isekai Seikatsu S01 ${label} 01 [1080p]`
    for (const seadex of [false, true]) assert.ok(await unreadRefused(title, target, { seadex }), title)
  }
})

console.log('search coverage: spellings the bare query cannot reach')
/** Comic Party Revolution (AniList 706) as the AutoGrab target builder hands it over. */
const comicPartyRevolution = (o = {}) => tgt({
  anilistId: 706,
  displayTitle: 'Comic Party Revolution',
  title: 'Comic Party Revolution',
  english: 'Comic Party Revolution',
  rawSearchTitles: ['Comic Party Revolution', 'Comic Party: Revolution', 'Comic Party Revolution TV', 'Comic Party Revolution (2005)'],
  titles: ['Comic Party Revolution TV', 'comic party revolution tv', 'comic party revolution tv 2nd Season',
    'comic party revolution tv Season 2', 'comic party revolution tv S2', 'comic party revolution tv II',
    'comic party revolution 2nd Season', 'comic party revolution Season 2', 'comic party revolution S2',
    'comic party revolution II', 'Comic Party Revolution (2005)', 'comic party revolution 2005',
    'comic party revolution 2005 2nd Season', 'comic party revolution 2005 Season 2', 'comic party revolution 2005 S2',
    'comic party revolution 2005 II', 'Comic Party Revolution', 'comic party revolution', 'comic party 2nd Season',
    'comic party Season 2', 'comic party S2', 'comic party II', 'Comic Party: Revolution'],
  mappingTitles: ['Comic Party Revolution TV', 'Comic Party Revolution (2005)'],
  searchPriority: ['Comic Party Revolution TV', 'Comic Party Revolution (2005)', 'Comic Party Revolution'],
  searchQueries: ['comic party revolution 2005 S2', 'comic party revolution 2005 2nd Season', 'comic party revolution 2005 II',
    'comic party revolution S2', 'comic party revolution tv S2', 'comic party revolution 2nd Season',
    'comic party revolution tv 2nd Season', 'comic party revolution II'],
  format: 'TV', episodes: 13, nextEpisode: 1, latestAired: 13, progress: 0, mappedEpisode: 1, absoluteEpisode: 14,
  allowedEpisodes: [1, 14], seasonHint: 2, year: 2005, duration: 24, airing: false, anidbAid: 3068, anidbEid: 35842,
  relatedTitles: [
    { id: 289, relationType: 'PREQUEL', format: 'TV', episodes: 13, year: 2001, titles: ['Comic Party', 'comipa, cp'] },
    { id: 5147, relationType: 'ALTERNATIVE', format: 'OVA', episodes: 4, year: 2003, titles: ['Comic Party Revolution OVA', 'Comic Party OVA'] }
  ],
  ...o
})
/** Mai-Otome (AniList 99) as the AutoGrab target builder hands it over. */
const maiOtome = (o = {}) => tgt({
  anilistId: 99,
  displayTitle: 'Mai-Otome',
  title: 'Mai-Otome',
  english: 'My-Otome',
  rawSearchTitles: ['Mai-Otome', 'My-Otome', 'Mai Oto-Hime', 'Mai-OtoHiME', 'Dancing Maiden', 'My ZHiME', 'maiotome', 'My-OTOME'],
  titles: ['Mai-Otome', 'mai otome', 'maiotome', 'Mai Oto-Hime', 'mai oto hime', 'Dancing Maiden', 'dancing maiden',
    'My ZHiME', 'my zhime', 'My-OTOME', 'my otome', 'myotome', 'My-Otome', 'Mai-OtoHiME', 'mai otohime', 'maiotohime'],
  mappingTitles: ['maiotome', 'My-OTOME'],
  searchPriority: ['Mai-Otome', 'Mai Oto-Hime', 'Dancing Maiden', 'My ZHiME'],
  searchQueries: ['mai otome', 'mai-otome', 'mai oto hime', 'mai oto-hime', 'dancing maiden', 'my zhime'],
  format: 'TV', episodes: 26, nextEpisode: 1, latestAired: 26, progress: 0, mappedEpisode: 1, absoluteEpisode: 1,
  allowedEpisodes: [1], seasonHint: 1, year: 2005, duration: 24, airing: false, anidbAid: 3216, anidbEid: 41774,
  relatedTitles: [
    { id: 3268, relationType: 'PREQUEL', format: 'OVA', episodes: 3, year: 2008, titles: ['Mai-Otome 0: S.ifr', 'My-Otome 0: S.ifr', 'Mai-Otome Zero', 'My-Otome Zero', 'My ZHiME 0: S.ifr'] },
    { id: 1609, relationType: 'SEQUEL', format: 'OVA', episodes: 4, year: 2006, titles: ['Mai-Otome ZWEI', 'My-Otome Zwei', 'My ZHiME Zwei'] },
    { id: 1659, relationType: 'SIDE_STORY', format: 'SPECIAL', episodes: 9, year: 2006, titles: ['Mai-Otome Specials'] },
    { id: 98, relationType: 'ALTERNATIVE', format: 'TV', episodes: 26, year: 2004, titles: ['Mai-HiME', 'My-HiME', 'My Princess'] }
  ],
  ...o
})
/** The phrases of an unparenthesised phrase-OR query. */
const orPhrases = (q) => String(q || '').split('|').map((p) => p.trim().replace(/^"|"$/g, ''))

ok('a finished sequel asks for its own unmarked name, once', () => {
  // Every query for Comic Party Revolution carried a generated season spelling
  // ("… 2nd Season", "… S2") or an episode number, so its only English release —
  // "[Exiled-Destiny] Comic Party Revolution v2 [Dual Audio]", a batch — was never asked for.
  const specs = buildBaselineOrSearchSpecs(comicPartyRevolution(), {})
  const roles = specs.map((s) => s.role)
  const alt = specs.find((s) => s.role === 'or_bare_alt')
  assert.ok(alt, String(roles))
  assert.ok(roles.indexOf('or_bare_alt') === roles.indexOf('or_bare') + 1, String(roles))
  assert.equal(roles[roles.length - 1], 'or_pack', 'pack vocabulary stays the last resort')
  // Unparenthesised: a parenthesised group of bare phrases matches zero rows on Nyaa.
  assert.ok(!/[()]/.test(alt.q), alt.q)
  assert.deepEqual(orQueryEpisodeTokens(alt.q), [])
  const phrases = orPhrases(alt.q)
  assert.ok(phrases.some((p) => p.toLowerCase() === 'comic party revolution'), alt.q)
  // Own catalogue names only: no generated season spelling, and never the prequel's head.
  for (const p of phrases) {
    assert.ok(!/\b(?:S2|II|2nd Season|Season 2)\b/i.test(p), p)
    // Every phrase names this entry, so none can bring in a bare "Comic Party - 01" row of
    // the prequel (a row the matcher does not refuse on its own today).
    assert.match(p, /revolution/i)
  }
  assert.ok(encodeURIComponent(alt.q).length <= 820, String(encodeURIComponent(alt.q).length))
  // `or_bare` itself is unchanged — the franchise-head rule still holds there.
  const bare = specs.find((s) => s.role === 'or_bare')
  assert.ok(!orPhrases(bare.q).some((p) => p.toLowerCase() === 'comic party revolution'), bare.q)
  // Exactly one request more than before, and none for a live show.
  const live = buildBaselineOrSearchSpecs(comicPartyRevolution({ airing: true }), {})
  assert.ok(!live.some((s) => s.role === 'or_bare_alt'))
  assert.equal(specs.length, live.length + 1)
})

ok('a sequel whose own name is the franchise head gets no bare head query', () => {
  // "Gintama'" folds to the prequel's own title: as a bare phrase it is every season at
  // once, which is exactly what the sequel-head rule exists to keep out of the feed.
  const target = tgt({
    displayTitle: "Gintama'", title: "Gintama'", searchPriority: ["Gintama'"],
    titles: ["Gintama'", 'gintama', 'gintama S2', 'gintama 2nd Season', 'gintama II'],
    nextEpisode: 1, latestAired: 51, episodes: 51, seasonHint: 2, year: 2011, airing: false,
    relatedTitles: [{ id: 918, relationType: 'PREQUEL', format: 'TV', titles: ['Gintama'] }]
  })
  assert.deepEqual(ownNameSequelHeads(target, target.titles), [])
  assert.ok(!buildBaselineOrSearchSpecs(target, {}).some((s) => s.role === 'or_bare_alt'))
  // A first season never takes the head path at all.
  assert.deepEqual(ownNameSequelHeads(maiOtome(), maiOtome().titles), [])
})

ok('an underscore-era show is asked by its underscore-joined spelling', () => {
  // "[Coalgirls]_Mai_Otome_(960x720_Blu-Ray_FLAC)" is one token to Nyaa: the phrase
  // "mai otome" never returns it, the phrase "Mai_Otome" does.
  const specs = buildBaselineOrSearchSpecs(maiOtome(), {})
  const alt = buildBareAltSpellingQuery(maiOtome(), maiOtome().titles, { titles: [] })
  const phrases = orPhrases(alt.q)
  assert.ok(phrases.some((p) => p.toLowerCase() === 'mai_otome'), alt.q)
  assert.ok(phrases.length <= 3, alt.q)
  assert.equal(alt.heads, 0)
  for (const p of phrases) {
    assert.ok(p.includes('_') && !/\s/.test(p), p)
    assert.ok(!/\b(?:19|20)\d{2}\b/.test(p), p)
  }
  // Underscore spellings alone ride along in `or_bare` when they fit: no extra request.
  const bare = specs.find((s) => s.role === 'or_bare')
  assert.ok(orPhrases(bare.q).some((p) => p.toLowerCase() === 'mai_otome'), bare.q)
  assert.ok(orPhrases(bare.q).some((p) => p.toLowerCase() === 'mai otome'), bare.q)
  assert.ok(!/[()]/.test(bare.q), bare.q)
  assert.ok(encodeURIComponent(bare.q).length <= 820)
  assert.ok(!specs.some((s) => s.role === 'or_bare_alt'), String(specs.map((s) => s.role)))
  assert.equal(specs[specs.length - 1].role, 'or_pack')
  // Era-bound and evidence-bound: a newer show, an unknown year or a live show is untouched.
  for (const o of [{ year: 2018 }, { year: undefined }, { airing: true }]) {
    const plain = buildBaselineOrSearchSpecs(maiOtome(o), {})
    assert.ok(!plain.some((s) => s.role === 'or_bare_alt'), JSON.stringify(o))
    assert.ok(!plain.some((s) => s.q.includes('_')), JSON.stringify(o))
    // (No year also means no `or_year`, so only the dated variants keep the same count.)
    if (o.year !== undefined || o.airing) assert.equal(plain.length, specs.length, JSON.stringify(o))
  }
  // When the bare query has no room left, the spellings still get asked, on their own.
  const longTitles = Array.from({ length: 14 }, (_, i) => `mai otome extraordinarily long alternate title number ${i}`)
  const crowded = buildBaselineOrSearchSpecs(tgt({ displayTitle: 'Mai-Otome', title: 'Mai-Otome', english: 'My-Otome',
    searchPriority: ['Mai-Otome'], titles: ['Mai-Otome', 'mai otome', ...longTitles], nextEpisode: 1, year: 2005, airing: false }), {})
  const crowdedBare = crowded.find((s) => s.role === 'or_bare')
  const crowdedAlt = crowded.find((s) => s.role === 'or_bare_alt')
  assert.ok(encodeURIComponent(crowdedBare.q).length <= 820)
  assert.ok(crowdedAlt && orPhrases(crowdedAlt.q).every((p) => p.includes('_')), String(crowded.map((s) => s.role)))
  assert.equal(underscoreJoinedTitle('Mai-Otome'), 'Mai_Otome')
  assert.equal(underscoreJoinedTitle('mai otome'), 'mai_otome')
  assert.equal(underscoreJoinedTitle('Fate/stay night'), 'Fate_stay_night')
  assert.equal(underscoreJoinedTitle("Hell's Angels"), 'Hells_Angels')
  assert.equal(underscoreJoinedTitle('Pokémon Advanced'), 'Pokemon_Advanced')
  for (const none of ['Windaria', 'Mai-Otome (2005)', '舞-乙HiME', '', '1999']) {
    assert.equal(underscoreJoinedTitle(none), '', none)
  }
  // One-word titles have no underscore spelling, so they never buy the extra request.
  const windaria = tgt({ displayTitle: 'Windaria', titles: ['Windaria'], searchPriority: ['Windaria'],
    nextEpisode: 1, latestAired: 1, year: 1986, airing: false })
  const windariaAlt = buildBareAltSpellingQuery(windaria, ['Windaria'], { titles: ['Windaria'] })
  assert.equal(windariaAlt.q, '')
})

await okAsync('rows the new spellings reach still face every identity check', async () => {
  const s = settings({ allowUntrustedDownloads: true })
  const row = (title, o = {}) => ({ title, infoHash: 'a'.repeat(40), link: 'https://nyaa.si/download/1.torrent',
    guid: 'https://nyaa.si/view/1', seeders: 5, trusted: false, remake: false, size: '350 MiB', kind: 'torrent', host: 'nyaa', ...o })
  const judge = async (target, item) => hasAcceptableRelease([item], target, s)
  const cpr = comicPartyRevolution()
  assert.equal(await judge(cpr, row('[Exiled-Destiny] Comic Party Revolution v2 [Dual Audio]', { size: '4.2 GiB' })), true)
  assert.equal(await judge(cpr, row('[G] Comic Party Revolution - 01 [DVD]')), true)
  for (const [why, item] of [
    ['wrong work', row('[G] Comic Girls - 01 [DVD]')],
    ['sibling season (the prequel)', row('[G] Comic Party S01E01 [DVD]')],
    ['sibling season by year', row('[G] Comic Party (2001) - 01 [DVD]')],
    ['remake by year', row('[G] Comic Party Revolution (2025) - 01 [1080p]')],
    ['OVA for a TV target', row('[G] Comic Party Revolution OVA - 01 [DVD]')],
    ['OVA for a TV target, underscored', row('[G]_Comic_Party_Revolution_OVA_-_01_[DVD]')],
    ['wrong episode', row('[G] Comic Party Revolution - 05 [DVD]')],
    ['wrong episode, underscored', row('[G]_Comic_Party_Revolution_-_05_[DVD]')],
    ['movie for a TV target', row('[G] Comic Party Revolution Movie [BD]', { size: '4.2 GiB' })],
    ['flagged remake', row('[G] Comic Party Revolution - 01 [DVD]', { remake: true })]
  ]) assert.equal(await judge(cpr, item), false, why)

  const mai = maiOtome()
  assert.equal(await judge(mai, row('[Coalgirls]_Mai_Otome_(960x720_Blu-Ray_FLAC)', { size: '14.7 GiB' })), true)
  assert.equal(await judge(mai, row('[G]_Mai_Otome_-_01_[DVD]')), true)
  for (const [why, item] of [
    ['sibling sequel', row('[G]_Mai_Otome_Zwei_-_01_[DVD]')],
    ['sibling sequel pack', row('[Coalgirls]_Mai_Otome_Zwei_(960x720_Blu-Ray_FLAC)', { size: '3 GiB' })],
    ['wrong work (the sister series)', row('[G]_Mai_HiME_-_01_[DVD]')],
    ['wrong episode', row('[G]_Mai_Otome_-_05_[DVD]')],
    ['OVA for a TV target', row('[G]_Mai_Otome_OVA_-_01_[DVD]')],
    ['movie for a TV target', row('[G]_Mai_Otome_Movie_[BD]', { size: '4.2 GiB' })],
    ['flagged remake', row('[G]_Mai_Otome_-_01_[DVD]', { remake: true })]
  ]) assert.equal(await judge(mai, item), false, why)
  // The extra-work guard reads underscores as the spaces they stand for, both ways round.
  for (const title of ['[G]_Mai_Otome_OVA_-_01_[DVD]', '[G]_Mai_Otome_OVA01_[DVD]', '[G]_Mai_Otome_Specials_-_01_[DVD]']) {
    const verdict = acceptCandidate(row(title), { episodeNumber: 1, releaseGroup: 'G' }, mai, s, { episodeResolved: true })
    assert.equal(verdict.reason, 'wrong_episode', title)
  }
  assert.equal(acceptCandidate(row('[G]_Mai_Otome_-_01_[DVD]'), { episodeNumber: 1, releaseGroup: 'G' },
    { ...mai, resolution: undefined }, { ...s, resolution: undefined }, { episodeResolved: true }).ok, true)
  const film = tgt({ format: 'MOVIE', title: 'Some Story', titles: ['Some Story'], nextEpisode: 1, latestAired: 1 })
  const filmVerdict = (title) => acceptCandidate(row(title), { episodeNumber: 1, releaseGroup: 'G' },
    { ...film, resolution: undefined }, { ...s, resolution: undefined }, { episodeResolved: true })
  assert.equal(filmVerdict('[G]_Some_Story_OVA_[DVD]').reason, 'wrong_episode')
  assert.equal(filmVerdict('[G]_Some_Story_OVA_Movie_[DVD]').ok, true)
  // Reading `_` as a space never loosens the veto: a spaced OVA row is not let through by an
  // underscore-glued tag that merely contains the film word.
  for (const title of [
    '[G] Some Story OVA [DVD]',
    '[G] Some Story OVA [BD 1080p Film_Grain]',
    '[Movie_Subs] Some Story OVA [DVD]',
    '[G] Some Story OVA [DVD][Movie_Extras]'
  ]) {
    assert.equal(filmVerdict(title).reason, 'wrong_episode', title)
    assert.equal(await judge({ ...film, resolution: undefined }, row(title, { size: '4.2 GiB' })), false, title)
  }
  assert.equal(filmVerdict('[G] Some Story OVA Movie [DVD]').ok, true)
})

ok('an own-name head needs its relations to prove it is not the franchise head', () => {
  const headsOf = (t) => ownNameSequelHeads(t, t.titles)
  const altOf = (t) => buildBaselineOrSearchSpecs(t, {}).find((s) => s.role === 'or_bare_alt')
  // Phrases asked with nothing AND'd after them (no episode, year or pack word).
  const allPhrases = (t) => buildBaselineOrSearchSpecs(t, {})
    .filter((s) => s.role === 'or_bare' || s.role === 'or_bare_alt')
    .flatMap((s) => orPhrases(s.q)).map((p) => p.toLowerCase())
  // The manual-search target carries neither `relatedTitles` nor `airing`. K-On!! built the
  // way the modal builds it: no extra request, and no bare franchise head in any spelling —
  // its feed holds `[Chihiro]_K-ON!_` and `[Tsundere] K-On!` first-season packs.
  const konTitles = ['K-On!!', 'K-ON! Season 2', 'K-ON! 2', 'Keion! 2']
  const konExpanded = expandTitleVariants(konTitles, { forSearch: konTitles, seasonHint: 2 })
  const konModal = tgt({ anilistId: 7791, displayTitle: 'K-On!!', title: 'K-On!!', english: 'K-ON! Season 2',
    titles: konExpanded.titles, searchQueries: konExpanded.searchQueries, rawSearchTitles: konTitles,
    searchPriority: konTitles, nextEpisode: 1, latestAired: 1, seasonHint: 2, year: 2010, format: 'TV', episodes: 26 })
  const konRelated = [
    { id: 5680, relationType: 'PREQUEL', format: 'TV', episodes: 13, year: 2009, titles: ['K-On!', 'K-ON!', 'Keion!'] },
    { id: 9617, relationType: 'SEQUEL', format: 'MOVIE', episodes: 1, year: 2011, titles: ['K-On! Movie', 'K-ON! The Movie'] }
  ]
  for (const t of [konModal, { ...konModal, airing: false, relatedTitles: konRelated }, { ...konModal, relatedTitles: konRelated }]) {
    assert.deepEqual(headsOf(t), [])
    assert.ok(!altOf(t), JSON.stringify(altOf(t)))
    for (const p of allPhrases(t)) assert.ok(!['k-on', 'k on', 'k_on', 'k-on!', 'keion', 'k-on!!'].includes(p), p)
  }
  // Gintama' in the modal: "Gintama'" is the one-word `gintama*` prefix — every season.
  const ginModal = tgt({ displayTitle: "Gintama'", title: "Gintama'", searchPriority: ["Gintama'", 'Gintama 2'],
    titles: ["Gintama'", 'gintama', 'Gin Tama\'', 'gintama S2', 'gintama 2nd Season', 'gintama II'],
    nextEpisode: 1, latestAired: 1, seasonHint: 2, year: 2011, format: 'TV' })
  assert.deepEqual(headsOf(ginModal), [])
  assert.ok(!altOf(ginModal))
  // A sequel nobody classified as finished, or one with no related list, asks nothing extra.
  assert.ok(!altOf(comicPartyRevolution({ airing: undefined })))
  assert.deepEqual(headsOf(comicPartyRevolution({ relatedTitles: undefined })), [])
  assert.deepEqual(headsOf(comicPartyRevolution({ relatedTitles: [] })), [])

  // Captain Tsubasa: Road to 2002. Its English name is the franchise name, and its related
  // list holds only "Captain Tsubasa J" — nothing proves "Captain Tsubasa" is its own.
  const tsubasaRaw = ['Captain Tsubasa: Road to 2002', 'Captain Tsubasa', 'Captain Tsubasa: Road to Dream',
    'Holly & Benji Forever', 'CT2001']
  const tsubasa = tgt({ anilistId: 1614, displayTitle: 'Captain Tsubasa: Road to 2002', title: 'Captain Tsubasa: Road to 2002',
    english: 'Captain Tsubasa', searchPriority: tsubasaRaw, mappingTitles: ['Captain Tsubasa: Road to Dream', 'CT2001'],
    rawSearchTitles: tsubasaRaw,
    titles: ['Captain Tsubasa Road to 2002', 'captain tsubasa 7th Season', 'captain tsubasa S7', 'Captain Tsubasa',
      'captain tsubasa', 'Captain Tsubasa Road to Dream', 'Holly & Benji Forever', 'holly and benji forever S7', 'CT2001', 'ct2001 S7'],
    nextEpisode: 1, latestAired: 52, episodes: 52, seasonHint: 7, year: 2001, format: 'TV', airing: false,
    relatedTitles: [{ id: 1674, relationType: 'ALTERNATIVE', format: 'TV', episodes: 47, year: 1994, titles: ['Captain Tsubasa J'] }] })
  assert.deepEqual(headsOf(tsubasa), [])
  assert.ok(!altOf(tsubasa))
  assert.ok(!allPhrases(tsubasa).includes('captain tsubasa'), String(allPhrases(tsubasa)))

  // Shapes the proof refuses, each with a related title that is a prefix of the own name.
  const sequel = (own, related, o = {}) => tgt({
    displayTitle: own,
    title: own,
    searchPriority: [own],
    titles: [own, `${own} 2nd Season`, `${own} S2`],
    nextEpisode: 1,
    latestAired: 12,
    episodes: 12,
    seasonHint: 2,
    year: 2015,
    format: 'TV',
    airing: false,
    relatedTitles: [{ id: 2, relationType: 'PREQUEL', format: 'TV', titles: related }],
    ...o
  })
  for (const [own, related, why] of [
    ['Senran Kagura 2', ['Senran Kagura'], 'a bare trailing number'],
    ['Yami Shibai 8', ['Yami Shibai'], 'a bare trailing number'],
    ['Last Exile II', ['Last Exile'], 'a roman numeral'],
    ['Record of Lodoss War TV', ['Record of Lodoss War'], 'a format label'],
    ['Foo Bar OVA', ['Foo Bar'], 'an extra-work label'],
    ['Masamune-kun no Revenge R', ['Masamune-kun no Revenge'], 'a tail Nyaa may not index'],
    ['Nukunuku', ['Nuku'], 'one word'],
    ['Major2', ['Major'], 'one Nyaa token, which prefix-matches'],
    ['Captain Tsubasa', ['Captain Tsubasa J'], 'the head of a related entry'],
    ['Foo Bar', ['Foo', 'Foo Bar Zeta'], 'the head of a related sequel']
  ]) {
    assert.deepEqual(headsOf(sequel(own, related)), [], `${own}: ${why}`)
  }
  // The one shape it lets through: a related title is a word prefix, the added words are a
  // name, and the only related title extending it is that work's own OVA.
  assert.deepEqual(headsOf(sequel('Foo Bar', ['Foo', 'Foo Bar OVA'])), ['Foo Bar'])
  assert.deepEqual(headsOf(sequel('Foo Bar', ['Foo'], { airing: true })), [])
  assert.deepEqual(headsOf(sequel('Foo Bar', ['Foo'], { seasonHint: 1 })), [])
})

await okAsync('AnimeTosho asks for the bare title once when the episode search is empty', async () => {
  const original = SEASONAL.searchAnimetosho
  /** @type {any[]} */
  let calls = []
  const answer = (byCall) => async (opts) => {
    calls.push(opts)
    return byCall[calls.length - 1] || { ok: true, items: [], anidbAid: null }
  }
  const tvBatch = { title: '[Exiled-Destiny] Comic Party Revolution v2 [Dual Audio]', infoHash: 'd'.repeat(40), host: 'animetosho' }
  try {
    // AnimeTosho files these TV batches under the 2003 OVA's aid (1225), not the TV aid.
    SEASONAL.searchAnimetosho = answer([{ ok: true, items: [], anidbAid: null }, { ok: true, items: [tvBatch], anidbAid: 1225 }])
    const target = comicPartyRevolution()
    const rows = await fetchAnimetoshoTitleRoute(target, 1, {})
    assert.deepEqual(rows, [tvBatch])
    assert.equal(calls.length, 2)
    assert.equal(calls[0].episode, 1)
    assert.equal(calls[1].episode, undefined)
    assert.equal(calls[1].title, calls[0].title)
    assert.equal(target.anidbAid, 3068, 'a related entry\'s aid never replaces our own')
    // Nor is it learned by a target that has none: a series-wide vote is where it wins.
    calls = []
    const unmapped = comicPartyRevolution({ anidbAid: undefined })
    SEASONAL.searchAnimetosho = answer([{ ok: true, items: [], anidbAid: null }, { ok: true, items: [tvBatch], anidbAid: 1225 }])
    await fetchAnimetoshoTitleRoute(unmapped, 1, {})
    assert.equal(unmapped.anidbAid, undefined)
    // An episode-qualified answer still teaches the id, and ends the route in one request.
    calls = []
    SEASONAL.searchAnimetosho = answer([{ ok: true, items: [tvBatch], anidbAid: 3068 }])
    const learned = comicPartyRevolution({ anidbAid: undefined })
    assert.deepEqual(await fetchAnimetoshoTitleRoute(learned, 1, {}), [tvBatch])
    assert.equal(calls.length, 1)
    assert.equal(learned.anidbAid, 3068)
    // Bounded: no episode to drop, or no time left, means no second request.
    calls = []
    SEASONAL.searchAnimetosho = answer([])
    await fetchAnimetoshoTitleRoute(comicPartyRevolution(), undefined, {})
    assert.equal(calls.length, 1)
    calls = []
    await fetchAnimetoshoTitleRoute(comicPartyRevolution(), 1, { deadlineAt: Date.now() - 1 })
    assert.equal(calls.length, 1)
  } finally {
    SEASONAL.searchAnimetosho = original
  }
})

await okAsync('a later part numbered on within its season resolves to its own key, the earlier part\'s numbers do not', async () => {
  // `BEASTARS FINAL SEASON Part 2` (12 episodes) after `Part 1` (12): Erai-raws numbers the season on, `- 13 ~ 24` and `- 13` for key 1
  // (final live run, 187267; every such row was refused as no_match).
  const beastars = tgt({ anilistId: 187267, title: 'BEASTARS FINAL SEASON Part 2', english: 'BEASTARS Final Season Part 2',
    rawSearchTitles: ['BEASTARS FINAL SEASON Part 2', 'BEASTARS Final Season Part 2'], titles: ['BEASTARS FINAL SEASON Part 2', 'beastars final season part 2'],
    format: 'ONA', episodes: 12, nextEpisode: 1, latestAired: 12, absoluteEpisode: 37, chainEpisodes: 36, allowedEpisodes: [1, 37], year: 2026,
    relatedTitles: [{ id: 178755, relationType: 'PREQUEL', format: 'ONA', episodes: 12, year: 2024, titles: ['BEASTARS FINAL SEASON Part 1', 'BEASTARS Final Season Part 1'] }] })
  for (const title of ['[Erai-raws] Beastars Final Season - 13 ~ 24 [1080p NF WEBRip HEVC EAC3][MultiSub] [BATCH]',
    '[Dough-Fansubs] Beastars Final Season - 13 [1080p NF WEB-DL AVC EAC3][English].mkv']) {
    const r = await resolveReleaseToTarget(await parseReleaseTitle(title), beastars, { host: 'nyaa', releaseTitle: title })
    assert.equal(r.ok, true, title)
    assert.equal(r.episode, 1, title)
  }
  // Part 1's own numbers, and Part 2's key 2, are not key 1.
  for (const title of ['[Dough-Fansubs] Beastars Final Season - 01v2 [1080p NF WEB-DL AVC EAC3][English].mkv', '[Dough-Fansubs] Beastars Final Season - 14 [1080p].mkv']) {
    assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(title), beastars, { host: 'nyaa', releaseTitle: title })).ok, false, title)
  }
})

await okAsync('an own title then another own title\'s closing words names the film; another film\'s subtitle or number does not', async () => {
  // `ONE PIECE THE MOVIE: Dead End no Bouken` answers to `One Piece Movie 04` and `One Piece The Movie: The Dead End Adventure`; every
  // release joins the two (final live run, 462: all refused as no_match).
  const deadEnd = tgt({ anilistId: 462, title: 'ONE PIECE THE MOVIE: Dead End no Bouken', english: 'One Piece The Movie: The Dead End Adventure',
    rawSearchTitles: ['ONE PIECE THE MOVIE: Dead End no Bouken', 'One Piece The Movie: The Dead End Adventure', 'One Piece Movie 04', 'One Piece: Dead End'],
    titles: ['ONE PIECE THE MOVIE: Dead End no Bouken', 'One Piece The Movie: The Dead End Adventure', 'One Piece Movie 04'], format: 'MOVIE', episodes: 1,
    nextEpisode: 1, latestAired: 1, mappedEpisode: 8, chainEpisodes: 3, allowedEpisodes: [1, 8], year: 2003,
    relatedTitles: [{ id: 21, relationType: 'PARENT', format: 'TV', year: 1999, titles: ['ONE PIECE'] },
      { id: 459, relationType: 'PREQUEL', format: 'MOVIE', episodes: 1, year: 2002, titles: ['ONE PIECE: Chinjuu-jima no Chopper Oukoku'] },
      { id: 464, relationType: 'SEQUEL', format: 'MOVIE', episodes: 1, year: 2004, titles: ['ONE PIECE: Norowareta Seiken', 'One Piece: The Cursed Holy Sword'] }] })
  for (const title of ['[df68] One Piece Movie 4 - Dead End Adventure [BD][1080p][x264][JPN][SUB]',
    '[Kaitou]_One_Piece_Movie_04_-_Dead_End_Adventure_[BD_1080p][10bit][FLAC_5.1][4F7BCD17].mkv']) {
    assert.equal(await pickRefusal(title, deadEnd), null, title)
  }
  for (const title of ['[Grp] One Piece Movie 05 - Dead End Adventure [BD]', '[Grp] One Piece Movie 04 - The Cursed Holy Sword [BD]']) {
    assert.notEqual(await pickRefusal(title, deadEnd), null, title)
  }
  assert.equal(verifyBenchmarkCandidate({ title: '[Kaitou]_One_Piece_Movie_04_-_Dead_End_Adventure_[BD_1080p][10bit][FLAC_5.1][4F7BCD17].mkv' }, deadEnd).verdict, 'verified')
})

await okAsync('a numbered film\'s line naming no film of its own takes its number as the film\'s index', async () => {
  // `Digimon Adventure tri. 3: Kokuhaku` (ani.zip index 3): Kametsu numbers the six films `Digimon Tri - 01..06`, and `- 01` (film 1)
  // was accepted as episode 1 of film 3 (ranking-v2 replay, 21596).
  const tri3 = tgt({ anilistId: 21596, title: 'Digimon Adventure tri. 3: Kokuhaku', english: 'Digimon Adventure tri. Chapter 3: Confession',
    rawSearchTitles: ['Digimon Adventure tri. 3: Kokuhaku', 'Digimon Adventure tri. Chapter 3: Confession', 'Digimon tri. 3'],
    titles: ['Digimon Adventure tri. 3: Kokuhaku', 'Digimon Adventure tri. Chapter 3: Confession', 'Digimon tri. 3', 'Digimon tri. Vol. 3'],
    format: 'MOVIE', episodes: 1, nextEpisode: 1, latestAired: 1, absoluteEpisode: 3, year: 2016 })
  assert.notEqual(await pickRefusal('[Kametsu] Digimon Tri - 01 (BD 1080p Hi10 FLAC) [FC82E2AE].mkv', tri3), null)
  for (const title of ['[Kametsu] Digimon Tri - 03 (BD 1080p Hi10 FLAC) [00000000].mkv',
    '[Koten_Gars] Digimon Adventure Tri - 3 - Kokuhaku (Confession) [JP.BD][Hi10][1080p][DTS-HD MA] (Dual Audio)']) {
    assert.equal(await pickRefusal(title, tri3), null, title)
  }
})

await okAsync('a film is no numbered special of its franchise', async () => {
  // `Dragon Ball Z: Ora no Gohan wo Kaese!!` took the TV specials `SP1 - Bardock` and `SP2 - The History Of Trunks` (ranking-v2 replay,
  // 894 and 901): `SP1` read as the film's key 1, `SP2` passed the single-entry waiver.
  const deadZone = tgt({ anilistId: 894, title: 'Dragon Ball Z: Ora no Gohan wo Kaese!!', english: 'Dragon Ball Z: Dead Zone',
    rawSearchTitles: ['Dragon Ball Z: Ora no Gohan wo Kaese!!', 'Dragon Ball Z: Dead Zone'], titles: ['Dragon Ball Z: Ora no Gohan wo Kaese!!', 'Dragon Ball Z: Dead Zone', 'Dragon Ball Z'],
    format: 'MOVIE', episodes: 1, nextEpisode: 1, latestAired: 1, absoluteEpisode: 1, mappedEpisode: 1, allowedEpisodes: [1], year: 1989 })
  for (const title of ['Dragon Ball Z - SP1 - Bardock The Father Of Goku (High Quality)(Multi Audio) [1080p] Blu-Ray Rip',
    'Dragon Ball Z - SP2 - The History Of Trunks (High Quality)(Multi Audio) [1080p] Blu-Ray Rip',
    '[BNDR] Dragon Ball Z - Special 01 - Bardock, the Father of Goku [Dual Audio] [1080p] [x265] [AAC]']) {
    assert.notEqual(await pickRefusal(title, deadZone), null, title)
  }
  assert.equal(await pickRefusal('Dragon Ball Z - Dead Zone (LaserDisc Pioneer - Ocean Group Dub) [ LDrip 480p MKV FLAC]', deadZone), null)
})

await okAsync('an own title that is only a kind word is no name of the work', async () => {
  // AniList gives `Usagi Drop Mini Story` the bare synonym `Specials`; read as a name it let every other work's `... Specials` line
  // through the title gate, and `[nekotan] Kobato. S00E01` passed the parent-slot file proof on it (night run, 11113, a wrong PASS).
  const target = () => tgt({ anilistId: 11113, title: 'Usagi Drop Mini Story', english: 'Bunny Drop Specials', format: 'SPECIAL', episodes: 4,
    nextEpisode: 1, latestAired: 4, allowedEpisodes: [1], year: 2011,
    rawSearchTitles: ['Usagi Drop Mini Story', 'Bunny Drop Specials', 'Usagi Drop Specials'],
    titles: ['Usagi Drop Mini Story', 'usagi drop mini story', 'Specials', 'specials', 'Bunny Drop Specials', 'bunny drop specials', 'Usagi Drop Specials', 'usagi drop specials'],
    parentSpecialSlot: { version: 'parent-special-slot-v1', slot: 1, known: [1, 2, 4] },
    relatedTitles: [{ id: 10162, relationType: 'PARENT', format: 'TV', episodes: 11, year: 2011, titles: ['Usagi Drop', 'Bunny Drop'] }] })
  // A kind and a number name no work; a series named so (`Special A`, the OVA `Hen`), an abbreviation (`CM6`) and a name in a script
  // the fold drops (`ผ่าพิภพไททัน OAD`) do.
  for (const title of ['Specials', 'Picture Drama', 'OVA 2', 'The Movie', 'Movies', 'Tokubetsu-hen', '特別編']) assert.equal(namesOnlyAKind(title), true, title)
  for (const title of ['Special A', 'Hen', 'CM6', 'Episode 0', 'ผ่าพิภพไททัน OAD', '에로망가 선생 OVA', 'Usagi Drop Specials']) assert.equal(namesOnlyAKind(title), false, title)
  const kobato = '[nekotan] Kobato. S00E01-E08 Specials (BD Remux 1080p x264 8-bit FLAC) | Hajimete no Kobato.'
  const paths = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `[nekotan] Kobato. Specials (BD Remux 1080p x264 8-bit FLAC)/[nekotan] Kobato. S00E0${n} (BD Remux 1080p x264 8-bit FLAC).mkv`)
  try {
    const v95 = target()
    for (const title of [kobato, '[SubsPlease] Kamisama Kiss Specials (01-05)', '[Grp] Some Other Show Specials - 01']) {
      assert.notEqual(await pickRefusal(title, v95), null, title)
    }
    assert.equal(await pickRefusal('[CyC-SCY] Usagi Drop Special 01', v95), null)
    assert.equal(parentSlotFileIndex(v95, paths, [kobato]), -1)
    // A row recorded before v95 replays as recorded (inspectionEra.js `kindWordNoName`).
    setInspectionEra({ kindWordNoName: false })
    const before = target()
    assert.equal(await pickRefusal(kobato, before), null)
    assert.equal(parentSlotFileIndex(before, paths, [kobato]), 0)
  } finally {
    setInspectionEra(null)
  }
})

await okAsync('a later part searched by a name its prequel shares learns no AniDB id from AnimeTosho\'s vote', async () => {
  const original = SEASONAL.searchAnimetosho
  const s1Batch = { title: '[DBD-Raws] Record of Ragnarok 01-12', infoHash: 'e'.repeat(40), host: 'animetosho' }
  // `Shuumatsu no Valkyrie II Part 2 01` answers with the first season's rows: the vote is aid 15932, the 2021 season.
  const valkyrie = () => ({ anilistId: 165356, title: 'Shuumatsu no Valkyrie II Part 2', english: 'Record of Ragnarok II Part 2',
    rawSearchTitles: ['Shuumatsu no Valkyrie II Part 2'], titles: ['Shuumatsu no Valkyrie II Part 2'], format: 'ONA', episodes: 5,
    nextEpisode: 1, seasonHint: 2,
    relatedTitles: [{ id: 138056, relationType: 'PREQUEL', format: 'ONA', episodes: 10, titles: ['Shuumatsu no Valkyrie II', 'Record of Ragnarok II'] }] })
  try {
    SEASONAL.searchAnimetosho = async () => ({ ok: true, items: [s1Batch], anidbAid: 15932 })
    const part2 = valkyrie()
    assert.deepEqual(await fetchAnimetoshoTitleRoute(part2, 1, {}), [s1Batch], 'the rows stay leads')
    assert.equal(part2.anidbAid, undefined)
    assert.equal(titleVoteReachesPrequel(part2, 'Shuumatsu no Valkyrie II Part 2'), true)
    // A first installment, an extra, or a prequel of another name still learns it.
    const first = { ...valkyrie(), relatedTitles: [] }
    await fetchAnimetoshoTitleRoute(first, 1, {})
    assert.equal(first.anidbAid, 15932)
    const ova = { ...valkyrie(), format: 'OVA' }
    await fetchAnimetoshoTitleRoute(ova, 1, {})
    assert.equal(ova.anidbAid, 15932)
    const renamed = { ...valkyrie(), relatedTitles: [{ relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Valkyrie Drive: Mermaid'] }] }
    await fetchAnimetoshoTitleRoute(renamed, 1, {})
    assert.equal(renamed.anidbAid, 15932)
  } finally {
    SEASONAL.searchAnimetosho = original
  }
})

await okAsync('a bare trailing season digit in the entry name matches the worded season, and only that season', async () => {
  // AniList names this season only `Tokyo Ghoul:re 2`; every release spells it out. The
  // worded rows were refused as no_match while seasonless prequel packs matched the
  // digit-bearing name, so the picker could only choose among prequel-named rows.
  const s2 = tgt({ anilistId: 102351, titles: ['Tokyo Ghoul:re 2', 'tokyo ghoul re 2'], format: 'TV',
    episodes: 12, nextEpisode: 1, latestAired: 12, seasonHint: 2, year: 2018,
    relatedTitles: [{ id: 100240, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2018, titles: ['Tokyo Ghoul:re'] }] })
  const resolve = async (title, target = s2) =>
    resolveReleaseToTarget(await parseReleaseTitle(title), target, { releaseTitle: title, host: 'nyaa' })
  for (const title of [
    '[Erai-raws] Tokyo Ghoul - re 2nd Season - 01 [1080p].mkv',
    '[Leopard-Raws] Tokyo Ghoul：Re 2nd Season - 01 RAW (BS11 1280x720 x264 AAC).mp4',
    '[DB] Tokyo Ghoul:re 2nd Season [Dual Audio 10bit BD1080p][HEVC-x265]',
    'Tokyo Ghoul:re S2 - 01 (Aniplus 720p)'
  ]) assert.deepEqual(await resolve(title), { ok: true, episode: 1 }, title)
  // Negatives: another season of the same work, another work under the same head,
  // another episode of the right season.
  for (const title of [
    '[Group] Tokyo Ghoul:re S3 - 01 [1080p].mkv',
    '[Group] Tokyo Ghoul:re 3rd Season - 01 [1080p].mkv',
    '[Group] Tokyo Ghoul S2 - 01 [1080p].mkv',
    '[Group] Tokyo Ghoul √A S2 - 01 [1080p].mkv',
    '[Erai-raws] Tokyo Ghoul - re 2nd Season - 02 [1080p].mkv'
  ]) assert.equal((await resolve(title)).ok, false, title)
  // The season-1 entry does not start taking the second season's rows.
  const s1 = tgt({ anilistId: 100240, titles: ['Tokyo Ghoul:re', 'tokyo ghoul re'], format: 'TV',
    episodes: 12, nextEpisode: 1, latestAired: 12, seasonHint: 1, year: 2018 })
  for (const title of [
    '[Erai-raws] Tokyo Ghoul - re 2nd Season - 01 [1080p].mkv',
    '[DB] Tokyo Ghoul:re 2nd Season [Dual Audio 10bit BD1080p][HEVC-x265]'
  ]) assert.equal((await resolve(title, s1)).ok, false, title)
  // A film whose name ends in its installment digit is not a season-2 TV entry.
  const film = tgt({ titles: ['Tokyo Ghoul:re 2'], format: 'MOVIE', episodes: 1, nextEpisode: 1, latestAired: 1 })
  assert.equal((await resolve('[Group] Tokyo Ghoul:re S2 - 01 [1080p].mkv', film)).ok, false)
  // The title gate itself: only the target's own declared season.
  assert.equal(releaseMatchesTargetTitles('Tokyo Ghoul:re S2', ['Tokyo Ghoul:re 2'], { seasonHint: 2 }), true)
  assert.equal(releaseMatchesTargetTitles('Tokyo Ghoul:re 2nd Season', ['Tokyo Ghoul:re 2'], { seasonHint: 2 }), true)
  assert.equal(releaseMatchesTargetTitles('Tokyo Ghoul:re S3', ['Tokyo Ghoul:re 2'], { seasonHint: 2 }), false)
  assert.equal(releaseMatchesTargetTitles('Tokyo Ghoul:re S2', ['Tokyo Ghoul:re 2'], {}), false)
  assert.equal(releaseMatchesTargetTitles('Ranma S2', ['Ranma 1/2'], { seasonHint: 2 }), false)

  // Picker: with the season-2 rows admitted, the season-1 batch uploaded before the
  // season aired, a two-season batch and a better-seeded third season no longer win.
  const row = (title, infoHash, seeders, pubDate = '') => ({ title, infoHash, seeders, trusted: false, remake: false,
    link: '', guid: infoHash, pubDate, host: 'nyaa', size: 0 })
  const preS2 = row('[Anime Land] Tokyo Ghoul Re - EP 01~12 [BS11 720p Hi10P AAC]', 'a'.repeat(40), 9, 'Sun, 15 Jul 2018 19:57:47 GMT')
  const db = row('[DB] Tokyo Ghoul:re 2nd Season [Dual Audio 10bit BD1080p][HEVC-x265]', 'b'.repeat(40), 6)
  const s3 = row('[Group] Tokyo Ghoul:re S3 - 01 [1080p].mkv', 'c'.repeat(40), 40)
  const both = row('[HorribleSubs] Tokyo Ghoul Re (01-24) [1080p] (Unofficial batch)', 'e'.repeat(40), 50)
  const base = settings({ allowUntrustedDownloads: true, trustedFirst: false, groups: [] })
  const aired = { ...s2, airedAt: Date.parse('2018-10-09T15:00:00Z') }
  const pick = await pickAcceptableRelease([preS2, db, s3], aired, base, {})
  assert.equal(pick.ok, true)
  assert.equal(pick.item?.infoHash, 'b'.repeat(40))
  // The pack that runs past this entry's length holds the prequel, with or without an
  // airing time on the target.
  for (const target of [aired, s2]) {
    const packs = await pickAcceptableRelease([both, db], target, base, {})
    assert.equal(packs.item?.infoHash, 'b'.repeat(40))
  }
})

await okAsync('a bare season digit with no part never matches a later cour of that season', async () => {
  // `Shingeki no Kyojin 3` is AniList's cour-1 entry; `… Part 2 - 01` is episode 1 of the
  // next entry. The digit rewrite must not hand those rows to the cour-1 target in any
  // spelling, including the ones anitomy folds to a bare `S3` and the parenthesis-free
  // ordinal and Roman forms.
  const aot3 = tgt({ anilistId: 99147, titles: ['Shingeki no Kyojin 3'], format: 'TV', episodes: 12,
    nextEpisode: 1, latestAired: 12, seasonHint: 3, year: 2018,
    relatedTitles: [{ id: 104578, relationType: 'SEQUEL', format: 'TV', episodes: 10, year: 2019,
      titles: ['Shingeki no Kyojin 3 Part 2', 'Attack on Titan Season 3 Part 2'] }] })
  const bsd2 = tgt({ titles: ['Bungou Stray Dogs 2'], format: 'TV', episodes: 12,
    nextEpisode: 1, latestAired: 12, seasonHint: 2, year: 2016 })
  const resolve = async (title, target) =>
    resolveReleaseToTarget(await parseReleaseTitle(title), target, { releaseTitle: title, host: 'nyaa' })
  for (const title of [
    '[X] Shingeki no Kyojin S3 Part 2 - 01 [1080p].mkv',
    '[X] Shingeki no Kyojin Season 3 Part 2 - 01 [1080p].mkv',
    '[X] Shingeki no Kyojin 3rd Season Part 2 - 01 [1080p].mkv',
    '[X] Shingeki no Kyojin S3 Cour 2 - 01 [1080p].mkv'
  ]) assert.equal((await resolve(title, aot3)).ok, false, title)
  for (const title of [
    '[X] Bungou Stray Dogs S2 Part 2 - 01 [1080p].mkv',
    '[X] Bungou Stray Dogs 2nd Season Part 2 - 01 [1080p].mkv',
    '[X] Bungou Stray Dogs Season 2 Part 2 - 01 [1080p].mkv',
    '[X] Bungou Stray Dogs S2 Cour 2 - 01 [1080p].mkv',
    '[X] Bungou Stray Dogs S2 2nd Cour - 01 [1080p].mkv',
    '[X] Bungou Stray Dogs S2 Part II - 01 [1080p].mkv',
    '[X] Bungou Stray Dogs Season 2 Part.2 - 01 [1080p].mkv',
    '[X] Bungou Stray Dogs 2nd Season Part.2 - 01 [1080p].mkv',
    '[X] Bungou Stray Dogs Season 2 Part2 - 01 [1080p].mkv'
  ]) assert.equal((await resolve(title, bsd2)).ok, false, title)
  // Punctuated and glued part markers, which the whitespace-only reader misses.
  for (const title of [
    '[X] Shingeki no Kyojin Season 3 Part.2 - 01 [1080p].mkv',
    '[X] Shingeki no Kyojin 3rd Season Part.2 - 01 [1080p].mkv',
    '[X] Shingeki no Kyojin Season 3 Part-2 - 01 [1080p].mkv',
    '[X] Shingeki no Kyojin Season 3 Part_2 - 01 [1080p].mkv',
    '[X] Shingeki no Kyojin Season 3 Part 02 - 01 [1080p].mkv',
    '[X] Shingeki no Kyojin Season 3 Part.II - 01 [1080p].mkv',
    '[X] Shingeki no Kyojin Season 3 Cour.2 - 01 [1080p].mkv',
    '[X] Shingeki no Kyojin Season 3 2nd Cour - 01 [1080p].mkv',
    '[X] Shingeki no Kyojin Season 3 Second Half - 01 [1080p].mkv'
  ]) assert.equal((await resolve(title, aot3)).ok, false, title)
  for (const [title, n] of [['Season 3 Part.2 - 01', 2], ['Part_2', 2], ['Part2', 2], ['Part.II', 2], ['Cour.2', 2],
    ['2nd Cour - 01', 2], ['Part Two', 2], ['第2クール', 2], ['Part 1 - 02', 1], ['Cour - 01', null],
    ['Counterpart 2', null], ['Season 2 - 01', null]]) assert.equal(releaseStatedPartAnyForm(title), n, title)
  // The cour-1 rows themselves still match, `Part 1` included.
  for (const title of [
    '[X] Shingeki no Kyojin S3 - 01 [1080p].mkv',
    '[X] Shingeki no Kyojin Season 3 - 01 [1080p].mkv'
  ]) assert.deepEqual(await resolve(title, aot3), { ok: true, episode: 1 }, title)
  for (const title of [
    '[X] Bungou Stray Dogs 2nd Season - 01 [1080p].mkv',
    '[X] Bungou Stray Dogs S2 Part 1 - 01 [1080p].mkv'
  ]) assert.deepEqual(await resolve(title, bsd2), { ok: true, episode: 1 }, title)
  // The title gate on the folded headline, told the part through `statedPart`.
  assert.equal(releaseMatchesTargetTitles('Shingeki no Kyojin S3', ['Shingeki no Kyojin 3'], { seasonHint: 3 }), true)
  assert.equal(releaseMatchesTargetTitles('Shingeki no Kyojin S3', ['Shingeki no Kyojin 3'], { seasonHint: 3, statedPart: 2 }), false)
  assert.equal(releaseMatchesTargetTitles('Shingeki no Kyojin S3', ['Shingeki no Kyojin 3'], { seasonHint: 3, statedPart: 1 }), true)

  // Picker: a better-seeded Part 2 episode does not displace the target's own episode 1.
  const row = (title, infoHash, seeders) => ({ title, infoHash, seeders, trusted: false, remake: false,
    link: '', guid: infoHash, pubDate: '', host: 'nyaa', size: 0 })
  const pick = await pickAcceptableRelease([
    row('[Y] Shingeki no Kyojin S3 - 01 [1080p].mkv', 'a'.repeat(40), 40),
    row('[Erai-raws] Shingeki no Kyojin Season 3 Part 2 - 01 [1080p][Multiple Subtitle].mkv', 'b'.repeat(40), 300)
  ], { ...aot3, resolution: '1080' }, settings({ allowUntrustedDownloads: true, trustedFirst: false, groups: [] }), {})
  assert.equal(pick.ok, true)
  assert.equal(pick.item?.infoHash, 'a'.repeat(40))
  const punctuated = await pickAcceptableRelease([
    row('[Y] Shingeki no Kyojin S3 - 01 [1080p].mkv', 'a'.repeat(40), 40),
    row('[Z] Shingeki no Kyojin Season 3 Part.2 - 01 [1080p].mkv', 'd'.repeat(40), 300)
  ], { ...aot3, resolution: '1080' }, settings({ allowUntrustedDownloads: true, trustedFirst: false, groups: [] }), {})
  assert.equal(punctuated.item?.infoHash, 'a'.repeat(40))
  const onlyPunctuated = await pickAcceptableRelease([
    row('[Z] Shingeki no Kyojin Season 3 Part.2 - 01 [1080p].mkv', 'd'.repeat(40), 300)
  ], { ...aot3, resolution: '1080' }, settings({ allowUntrustedDownloads: true, trustedFirst: false, groups: [] }), {})
  assert.notEqual(onlyPunctuated.item?.infoHash, 'd'.repeat(40))
  const onlyPart2 = await pickAcceptableRelease([
    row('[B] Bungou Stray Dogs 2nd Season Part 2 - 01 [1080p].mkv', 'c'.repeat(40), 300)
  ], { ...bsd2, resolution: '1080' }, settings({ allowUntrustedDownloads: true, trustedFirst: false, groups: [] }), {})
  assert.notEqual(onlyPart2.item?.infoHash, 'c'.repeat(40))
})

ok('a sequel row the prequel\'s own facts identify ranks behind every other row', () => {
  const prequel = { relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Tokyo Ghoul:re'] }
  const airedAt = Date.parse('2018-10-09T15:00:00Z')
  const s2 = { seasonHint: 2, episodes: 12, airedAt, relatedTitles: [prequel] }
  const row = (title, animeTitle, extra = {}) => ({ title, parseObject: { animeTitle, ...extra.parse }, seeders: 50, ...extra.row })
  const ambiguous = row('[Anime Land] Tokyo Ghoul Re - EP 01~12 [BS11 720p Hi10P AAC]', 'Tokyo Ghoul Re')
  const unnumbered = row('[Ranger] Tokyo Ghoul:re [Dual Audio 10bit 1080p][HEVC-x265]', 'Tokyo Ghoul:re')
  const aliased = row('[DB] Tokyo Ghoul:re | Tokyo Ghoul Re [Dual Audio 10bit BD1080p][HEVC-x265]', 'Tokyo Ghoul:re | Tokyo Ghoul Re')
  const stated = row('[Erai-raws] Tokyo Ghoul - re 2nd Season - 01 [1080p].mkv', 'Tokyo Ghoul re S2', { parse: { animeSeason: '2' }, row: { seeders: 3 } })
  const continuing = row('[HorribleSubs] Tokyo Ghoul Re (13-24) [1080p]', 'Tokyo Ghoul Re')
  // A span that opens inside the prequel's run carries the prequel too: still ambiguous.
  const combined = row('[HorribleSubs] Tokyo Ghoul Re (01-24) [1080p] (Unofficial batch)', 'Tokyo Ghoul Re')
  const single13 = row('[HorribleSubs] Tokyo Ghoul re - 13 [1080p].mkv', 'Tokyo Ghoul re', { row: { releaseEpisode: 13 } })
  const subtitled = row('[Group] Tokyo Ghoul re - Saishuushou - 01 [1080p].mkv', 'Tokyo Ghoul re - Saishuushou', { row: { releaseEpisode: 1 } })
  const curated = row('[UDF] Tokyo Ghoul Re (BDRip 1080p)', 'Tokyo Ghoul Re', { row: { seadex: true } })
  // Identified: a pack that opens inside the prequel's run and ends past this entry's
  // length, and a prequel-named row uploaded more than a month before the episode aired.
  const preAir = row('[Anime Land] Tokyo Ghoul Re - EP 01~12 [BS11 720p Hi10P AAC]', 'Tokyo Ghoul Re',
    { row: { date: 'Sun, 15 Jul 2018 19:57:47 GMT' } })
  const identified = [combined, preAir]
  for (const loser of identified) {
    for (const winner of [ambiguous, unnumbered, aliased, stated, continuing, single13, subtitled, curated]) {
      assert.ok(compareSortPrelude(loser, winner, { target: s2 }) > 0, `${loser.title} vs ${winner.title}`)
      assert.ok(compareSortPrelude(winner, loser, { target: s2 }) < 0, `${winner.title} vs ${loser.title}`)
    }
  }
  // Ambiguity alone moves nothing: a seasonless row that may be this season's keeps its
  // place against one that states the season, whatever else that row says.
  for (const named of [stated,
    row('[X] Tokyo Ghoul re S2 Part 2 - 01 [1080p].mkv', 'Tokyo Ghoul re S2 Part 2', { parse: { animeSeason: '2' } }),
    row('[X] Tokyo Ghoul re S2 Recap - 01 [1080p].mkv', 'Tokyo Ghoul re S2 Recap', { parse: { animeSeason: '2' } })]) {
    for (const plain of [ambiguous, unnumbered, aliased]) assert.equal(compareSortPrelude(plain, named, { target: s2 }), 0, named.title)
  }
  assert.equal(compareSortPrelude(combined, preAir, { target: s2 }), 0)
  // A restarted batch of this entry, a continued one, and an upload inside the month
  // before airing are not identified.
  const restarted = row('[Group] Tokyo Ghoul Re (01-12) [1080p]', 'Tokyo Ghoul Re')
  const recent = row('[Group] Tokyo Ghoul Re - 01 [1080p]', 'Tokyo Ghoul Re', { row: { releaseEpisode: 1, date: '2018-09-30T08:23:09Z' } })
  for (const plain of [restarted, continuing, recent]) assert.equal(compareSortPrelude(plain, stated, { target: s2 }), 0, plain.title)
  // Without an airing time the date says nothing; the pack still does.
  const noClock = { ...s2, airedAt: undefined }
  assert.equal(compareSortPrelude(preAir, stated, { target: noClock }), 0)
  assert.ok(compareSortPrelude(combined, stated, { target: noClock }) > 0)
  // Without this entry's own length the pack says nothing.
  assert.equal(compareSortPrelude(combined, stated, { target: { ...noClock, episodes: undefined } }), 0)
  // Inert for a first season, without relation evidence, for an unrelated relation and SeaDex.
  assert.equal(compareSortPrelude(combined, continuing, { target: { ...s2, seasonHint: 1 } }), 0)
  assert.equal(compareSortPrelude(combined, stated, { target: { ...s2, seasonHint: undefined } }), 0)
  assert.equal(compareSortPrelude(combined, stated, { target: { ...s2, relatedTitles: [] } }), 0)
  assert.equal(compareSortPrelude(combined, stated, {
    target: { ...s2, relatedTitles: [{ ...prequel, relationType: 'SIDE_STORY' }] } }), 0)
  assert.equal(compareSortPrelude({ ...combined, seadex: true }, { ...stated, seadex: true }, { target: s2 }), 0)
  // A dead stated row still loses to a live identified one: liveness gates first.
  assert.ok(compareSortPrelude({ ...stated, seeders: 0 }, combined, { target: s2 }) > 0)
  // The prequel's 13-episode batch cannot be a 12-episode sequel's restarted batch.
  const maou = { seasonHint: 2, episodes: 12, titles: ['Hataraku Maou-sama!!'],
    relatedTitles: [{ relationType: 'PREQUEL', format: 'TV', episodes: 13, titles: ['Hataraku Maou-sama!'] }] }
  const ownBatch = row('[SubsPlease] Hataraku Maou-sama S2 (01-12) (1080p) [Batch]', 'Hataraku Maou-sama', { parse: { animeSeason: '2' } })
  const priorBatch = row('[Erai-raws] Hataraku Maou-sama! - 01 ~ 13 [1080p] [ENG]', 'Hataraku Maou-sama!')
  assert.ok(compareSortPrelude(priorBatch, ownBatch, { target: maou }) > 0)
  assert.ok(compareSortPrelude(ownBatch, priorBatch, { target: maou }) < 0)
  // The season's run lock decides first: an identified row from the last-played group
  // keeps its place over another group's row.
  const locked = row('[Anime Land] Tokyo Ghoul Re (01-24) [BS11 1080p Hi10P AAC]', 'Tokyo Ghoul Re', { parse: { releaseGroup: 'Anime Land', release_group: 'Anime Land' } })
  const other = row('[Erai-raws] Tokyo Ghoul - re 2nd Season - 02 [1080p].mkv', 'Tokyo Ghoul re S2', { parse: { animeSeason: '2', releaseGroup: 'Erai-raws', release_group: 'Erai-raws' } })
  assert.ok(compareSortPrelude(locked, other, { target: s2, lastPlayedGroup: 'Anime Land' }) < 0)
  assert.ok(compareSortPrelude(other, locked, { target: s2, lastPlayedGroup: 'Anime Land' }) > 0)
  assert.ok(compareSortPrelude(locked, other, { target: s2 }) > 0)
})

await okAsync('sequel picks: the run lock holds and a combined S1+S2 batch never displaces the episode', async () => {
  const s2 = tgt({ titles: ['Shinigami Bocchan to Kuro Maid 2nd Season'], format: 'TV', episodes: 12,
    nextEpisode: 3, latestAired: 12, seasonHint: 2, year: 2023,
    relatedTitles: [{ id: 1, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2021, titles: ['Shinigami Bocchan to Kuro Maid'] }] })
  const row = (title, infoHash, seeders, extra = {}) => ({ title, infoHash, seeders, trusted: false, remake: false,
    link: '', guid: infoHash, pubDate: '', host: 'nyaa', size: 1400000000, ...extra })
  const subsplease = row('[SubsPlease] Shinigami Bocchan to Kuro Maid - 03 (1080p) [ABCDEF01].mkv', 'a'.repeat(40), 200, { trusted: true })
  const erai = row('[Erai-raws] Shinigami Bocchan to Kuro Maid 2nd Season - 03 [1080p][Multiple Subtitle].mkv', 'b'.repeat(40), 20, { trusted: true })
  const combined = row('[HorribleSubs] Shinigami Bocchan to Kuro Maid (01-24) [1080p] (Unofficial batch)', 'c'.repeat(40), 20, { size: 28000000000 })
  const base = settings({ allowUntrustedDownloads: true, trustedFirst: false, groups: [] })
  // Mid-season with SubsPlease locked: no switch to the group that names the season.
  const locked = await pickAcceptableRelease([subsplease, erai],
    { ...s2, latestAired: 3, preferredGroup: 'SubsPlease', resolution: '1080' }, base, {})
  assert.equal(locked.item?.infoHash, 'a'.repeat(40))
  // Without the lock, naming the season alone does not outrank the trusted, better-seeded
  // row: it may well be this season's.
  const unlocked = await pickAcceptableRelease([subsplease, erai], { ...s2, resolution: '1080' }, base, {})
  assert.equal(unlocked.item?.infoHash, 'a'.repeat(40))
  // Uploaded during the prequel's run, the same row is the prequel's episode 3.
  const aired = { ...s2, resolution: '1080', airedAt: Date.parse('2023-07-23T15:00:00Z') }
  const prequelEp = { ...subsplease, pubDate: 'Sun, 25 Jul 2021 15:31:00 GMT' }
  const old = await pickAcceptableRelease([prequelEp, erai], aired, base, {})
  assert.equal(old.item?.infoHash, 'b'.repeat(40))
  // Uploaded the day it aired, it keeps its place.
  const fresh = await pickAcceptableRelease([{ ...subsplease, pubDate: 'Sun, 23 Jul 2023 15:31:00 GMT' }, erai], aired, base, {})
  assert.equal(fresh.item?.infoHash, 'a'.repeat(40))
  // A 24-episode S1+S2 pack holds the prequel: the episode wins.
  for (const extra of [{}, { autoGrabSize: 'standard' }]) {
    const pick = await pickAcceptableRelease([subsplease, combined], { ...s2, resolution: '1080' },
      settings({ allowUntrustedDownloads: true, trustedFirst: false, groups: [], ...extra }), {})
    assert.equal(pick.item?.infoHash, 'a'.repeat(40), JSON.stringify(extra))
  }
})

await okAsync('a continued-numbering reading loses to the same line restarting at the requested episode', async () => {
  // ani.zip puts episode 1 at absolute 14, so the resolver allows `- 14` as episode 1.
  // Targets here carry what the work queue builds, never a precomputed `allowedEpisodes`.
  const maou = tgt({ titles: ['Hataraku Maou-sama!!', 'hataraku maou sama S2'], format: 'TV', episodes: 12, nextEpisode: 1, latestAired: 12,
    seasonHint: 2, year: 2022, absoluteEpisode: 14,
    relatedTitles: [{ id: 15809, relationType: 'PREQUEL', format: 'TV', episodes: 13, year: 2013, titles: ['Hataraku Maou-sama!'] }] })
  const row = (title, infoHash, seeders) => ({ title, infoHash, seeders, trusted: false, remake: false,
    link: '', guid: infoHash, pubDate: '', host: 'nyaa', size: 1400000000 })
  const base = settings({ allowUntrustedDownloads: true, trustedFirst: false, groups: [] })
  const ep14 = row('[SubsPlease] Hataraku Maou-sama S2 - 14 (1080p) [6BCA86F4].mkv', 'a'.repeat(40), 25)
  const ep01 = row('[SubsPlease] Hataraku Maou-sama S2 - 01 (1080p) [9A121B15].mkv', 'b'.repeat(40), 16)
  const resolve = async (title) => resolveReleaseToTarget(await parseReleaseTitle(title), maou, { releaseTitle: title, host: 'nyaa' })
  // Precondition: the resolver alone reads both rows as episode 1.
  assert.deepEqual(await resolve(ep14.title), { ok: true, episode: 1 })
  assert.deepEqual(await resolve(ep01.title), { ok: true, episode: 1 })
  const pick = await pickAcceptableRelease([ep14, ep01], { ...maou, resolution: '1080' }, base, {})
  assert.equal(pick.item?.infoHash, 'b'.repeat(40))
  assert.ok(pick.skips.some((x) => x.reason === 'wrong_episode' && x.title === ep14.title))
  // The group's own season batch is the same evidence.
  const batch = row('[SubsPlease] Hataraku Maou-sama S2 (01-12) (1080p) [Batch]', 'c'.repeat(40), 7)
  const withBatch = await pickAcceptableRelease([ep14, batch], { ...maou, resolution: '1080' }, base, {})
  assert.equal(withBatch.item?.infoHash, 'c'.repeat(40))
  // Alone, or beside another group's restart, the continued reading still stands.
  const alone = await pickAcceptableRelease([ep14], { ...maou, resolution: '1080' }, base, {})
  assert.equal(alone.item?.infoHash, 'a'.repeat(40))
  const otherGroup = await pickAcceptableRelease([ep14, row('[ASW] Hataraku Maou-sama S2 - 01 [1080p HEVC x265 10Bit][AAC]', 'd'.repeat(40), 1)],
    { ...maou, resolution: '1080' }, base, {})
  assert.ok(!otherGroup.skips.some((x) => x.title === ep14.title))
  // A seasonless `- 01` may be the prequel's: it never vetoes the continuing `- 14`.
  const joker = tgt({ titles: ['Kaitou Joker 2nd Season', 'kaitou joker S2'], format: 'TV', episodes: 13, nextEpisode: 1, latestAired: 13,
    seasonHint: 2, year: 2015, absoluteEpisode: 14,
    relatedTitles: [{ id: 1, relationType: 'PREQUEL', format: 'TV', episodes: 13, year: 2014, titles: ['Kaitou Joker'] }] })
  const seasonless = await pickAcceptableRelease([
    row('[G] Kaitou Joker - 14 [1080p].mkv', 'e'.repeat(40), 5),
    row('[G] Kaitou Joker - 01 [1080p].mkv', 'f'.repeat(40), 50)
  ], { ...joker, resolution: '1080' }, base, {})
  assert.equal(seasonless.ok, true)
  assert.ok(!seasonless.skips.some((x) => /- 14/.test(x.title)))

  // A number the mapping offers besides the franchise-absolute one is a within-season
  // continuation: for the second cour of S2, SubsPlease's `S2 - 13` is episode 1 and the
  // line's `S2 - 01` is the first cour's. The rule keeps its hands off.
  const cand = (title, releaseEpisode) => ({ title, releaseEpisode, resolved: { ok: true, episode: 1 },
    parsed: { releaseGroup: 'SubsPlease', animeTitle: 'Hataraku Maou-sama S2', animeSeason: '' } })
  const cour2 = [cand('[SubsPlease] Hataraku Maou-sama S2 - 13 (1080p).mkv', 13), cand('[SubsPlease] Hataraku Maou-sama S2 - 01 (1080p).mkv', 1)]
  assert.equal(numberingContradictedRows(cour2, { nextEpisode: 1, mappedEpisode: 13, absoluteEpisode: 26 }).size, 0)
  // A benchmark snapshot's precomputed list is not what decides it.
  assert.equal(numberingContradictedRows(cour2, { nextEpisode: 1, mappedEpisode: 13, absoluteEpisode: 26, allowedEpisodes: [1] }).size, 0)
  // The same pair against the franchise-absolute offset is contradicted.
  const absolute = [cand('[SubsPlease] Hataraku Maou-sama S2 - 14 (1080p).mkv', 14), cand('[SubsPlease] Hataraku Maou-sama S2 - 01 (1080p).mkv', 1)]
  assert.deepEqual([...numberingContradictedRows(absolute, { nextEpisode: 1, absoluteEpisode: 14 })].map((c) => c.releaseEpisode), [14])
  // Another group, or no stated season, is no evidence.
  assert.equal(numberingContradictedRows([absolute[0], { ...absolute[1], parsed: { ...absolute[1].parsed, releaseGroup: 'ASW' } }],
    { nextEpisode: 1, absoluteEpisode: 14 }).size, 0)
  const bare = absolute.map((c) => ({ ...c, title: c.title.replace(' S2', ''), parsed: { ...c.parsed, animeTitle: 'Hataraku Maou-sama' } }))
  assert.equal(numberingContradictedRows(bare, { nextEpisode: 1, absoluteEpisode: 14 }).size, 0)

  // End to end on the shape the work queue builds for the second cour (mappedEpisode 13,
  // absolute 26, no `allowedEpisodes`): the within-season `S2 - 13` is the pick, not
  // the first cour's `S2 - 01`.
  const cour2Target = tgt({ anilistId: 155168, titles: ['Hataraku Maou-sama!! 2nd Season', 'hataraku maou sama S2'], format: 'TV',
    episodes: 12, nextEpisode: 1, latestAired: 12, seasonHint: 2, year: 2023, mappedEpisode: 13, absoluteEpisode: 26,
    relatedTitles: [{ id: 130592, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2022, titles: ['Hataraku Maou-sama!!'] }] })
  const s2e13 = row('[SubsPlease] Hataraku Maou-sama S2 - 13 (1080p) [FFBC5B96].mkv', '1'.repeat(40), 30)
  const s2e01 = row('[SubsPlease] Hataraku Maou-sama S2 - 01 (1080p) [9A121B15].mkv', '2'.repeat(40), 20)
  const cour2Pick = await pickAcceptableRelease([s2e13, s2e01], { ...cour2Target, resolution: '1080' }, base, {})
  assert.equal(cour2Pick.item?.infoHash, '1'.repeat(40))
  assert.ok(!cour2Pick.skips.some((x) => x.title === s2e13.title))
  // Without ani.zip the work queue builds `absoluteEpisode` as prior cour + ep (13) and no
  // `mappedEpisode`, so 13 reads as the absolute number. The prequel shares season 2 —
  // its title says so, or the target's own says Part 2 — and the line's `S2 - 01` is
  // positively the first cour's: it never vetoes `S2 - 13`.
  const noZip = { ...cour2Target, mappedEpisode: undefined, absoluteEpisode: 13, resolution: '1080' }
  const sharedSeason = { ...noZip, relatedTitles: [{ ...cour2Target.relatedTitles[0], titles: ['Hataraku Maou-sama!!', 'The Devil is a Part-Timer! Season 2'] }] }
  const statedPart = { ...noZip, titles: [...cour2Target.titles, 'The Devil is a Part-Timer! Season 2 Part 2'] }
  for (const t of [sharedSeason, statedPart]) {
    assert.equal(numberingContradictedRows(cour2, t).size, 0)
    const p = await pickAcceptableRelease([s2e13, s2e01], t, base, {})
    assert.equal(p.item?.infoHash, '1'.repeat(40))
  }
  // A prequel that is the previous season (no shared season) keeps the rule.
  assert.equal(numberingContradictedRows(absolute, { nextEpisode: 1, absoluteEpisode: 14, seasonHint: 2, titles: ['Hataraku Maou-sama!!'],
    relatedTitles: [{ relationType: 'PREQUEL', titles: ['Hataraku Maou-sama!', 'The Devil is a Part-Timer!'] }] }).size, 1)
})

await okAsync('a number inside the name is not the episode when an episode marker closes the name', async () => {
  for (const [title, episode, name] of [
    ['[SubsPlease] Fairy Saga - 100 Years Quest - 01 (1080p) [1107F3A9].mkv', '1', 'Fairy Saga 100 Years Quest'],
    ['[Erai-raws] Meiji Saga - 1874 - 06 [1080p][Multiple Subtitle]', '6', 'Meiji Saga 1874'],
    ['[Erai-raws] 2-5 Jigen no Saga - 13 [1080p] [ENG]', '13', '2-5 Jigen no Saga'],
    ['[ToonsHub] Ranma 1-2 2024 S01E06 1080p NF WEB-DL AAC2.0', '6', 'Ranma 1-2']
  ]) {
    const parsed = await parseReleaseTitle(title)
    assert.equal(String(parsed.episodeNumber), episode, title)
    assert.equal(parsed.animeTitle, name, title)
  }
  // A season span in the name is the package's (`Seasons 1-2 S2 - 05`): left to the span rules.
  assert.notEqual(String((await parseReleaseTitle('[Grp] Example Saga Seasons 1-2 S2 - 05 [1080p]')).episodeNumber), '5')
  // A dashed episode before an episode title keeps its number.
  assert.equal(String((await parseReleaseTitle('[Grp] Example Saga - 05 - Title Part - 2 [1080p].mkv')).episodeNumber), '05')
  // A target whose first key is a prologue TVDB files before its S01E01 resolves `- 00`.
  const prologue = tgt({ nextEpisode: 1, latestAired: 12, titles: ['Example Saga'],
    sceneNumbering: { season: 0, episode: 1, sameNumberKey: 2, sameNumberSeason: 1, sameNumberAirDate: null, shift: 'special' } })
  const zero = '[HorribleSubs] Example Saga - 00 [480p].mkv'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(zero), prologue, { releaseTitle: zero })).ok, true)
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(zero), tgt({ nextEpisode: 1, latestAired: 12, titles: ['Example Saga'] }), { releaseTitle: zero })).ok, false)
})

await okAsync('a batch named by its spaced range states the range', async () => {
  for (const [title, range, name] of [
    ['[Grp] Example Saga - 05 - 08 - Batch [720p][MP4][AAC]', ['05', '08'], 'Example Saga'],
    ['[Grp] Example Saga - 01 - 03v2 - Batch [720p][MP4][AAC]', ['01', '03'], 'Example Saga'],
    ['[Grp] Example Saga: Arc - 142 & 143v2 - Batch [720p][MP4][AAC]', ['142', '143'], 'Example Saga: Arc']
  ]) {
    const parsed = await parseReleaseTitle(title)
    assert.deepEqual(parsed.episodeNumber, range, title)
    assert.equal(parsed.animeTitle, name, title)
  }
  // No batch word: an episode before an episode title keeps its own number.
  assert.equal(String((await parseReleaseTitle('[Grp] Example Saga - 05 - 08 Title [1080p].mkv')).episodeNumber), '05')
  const target = tgt({ nextEpisode: 6, latestAired: 12, titles: ['Example Saga'] })
  const batch = '[Grp] Example Saga - 05 - 08 - Batch [720p][MP4][AAC]'
  assert.equal((await resolveReleaseToTarget(await parseReleaseTitle(batch), target, { releaseTitle: batch })).ok, true)
})

await okAsync('the head of an own title beside the own start year names this version of the head', async () => {
  const remake = tgt({ nextEpisode: 1, latestAired: 12, year: 2017, format: 'TV', titles: ['Example Journey -the Beautiful World- the Animated Series'],
    rawSearchTitles: ['Example Journey -the Beautiful World- the Animated Series'],
    relatedTitles: [{ id: 9, relationType: 'ALTERNATIVE', format: 'TV', episodes: 13, year: 2003, titles: ['Example Journey: the Beautiful World'] }] })
  const resolve = async (target, title) => (await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })).ok
  assert.equal(await resolve(remake, '[Grp] Example Journey (2017) - 01 [1080p].mkv'), true)
  assert.equal(await resolve(remake, '[Grp] Example Journey (2003) - 01 [1080p].mkv'), false, 'the other version\'s year')
  assert.equal(await resolve(remake, '[Grp] Example Journey - 01 [1080p].mkv'), false, 'the bare head')
  const twin = { ...remake, relatedTitles: [...remake.relatedTitles, { id: 10, relationType: 'SIDE_STORY', format: 'SPECIAL', episodes: 2, year: 2017, titles: ['Example Journey: Extra'] }] }
  assert.equal(await resolve(twin, '[Grp] Example Journey (2017) - 01 [1080p].mkv'), false, 'another work of the head that year')
})

await okAsync('a later installment named by its franchise name and its own season, out in its airing week', async () => {
  const day = (k) => new Date(Date.UTC(2024, 0, 6) + (k - 1) * 7 * 864e5).toISOString().slice(0, 10)
  const rows = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, { airDate: day(i + 1), seasonNumber: 2, episodeNumber: i + 1, absoluteEpisodeNumber: 13 + i }]))
  const s2 = tgt({ nextEpisode: 3, latestAired: 12, seasonHint: 2, format: 'TV', episodes: 12, year: 2024, mappedSeason: 2, mappedEpisode: 3, absoluteEpisode: 15,
    titles: ['Example Nakama ja Nai to Party wo Oidasareta 2nd'], rawSearchTitles: ['Example Nakama ja Nai to Party wo Oidasareta 2nd'],
    episodeAirDate: `${day(3)}T15:00:00.000Z`, followingAirDate: `${day(4)}T15:00:00.000Z`, weeklyRelease: weeklyReleaseFacts({ episodes: rows }, 3),
    relatedTitles: [{ id: 11, relationType: 'PREQUEL', format: 'TV', episodes: 12, year: 2021, titles: ['Example Nakama ja Nai to Party wo Oidasareta'] }] })
  const resolve = async (title, pubDate) => (await resolveReleaseToTarget(await parseReleaseTitle(title), s2, { host: 'nyaa', releaseTitle: title, pubDate })).ok
  const week = `${day(3)}T18:00:00.000Z`
  assert.equal(await resolve('[Grp] Example Nakama S2 - 03 [1080p].mkv', week), true)
  assert.equal(await resolve('[Grp] Example Nakama S2 - 03 [1080p].mkv', '2024-06-01T18:00:00.000Z'), false, 'out of its week')
  assert.equal(await resolve('[Grp] Example Nakama S3 - 03 [1080p].mkv', week), false, 'another season')
  assert.equal(await resolve('[Grp] Example Nakama - 03 [1080p].mkv', week), false, 'no season stated')
  assert.equal(await resolve('[Grp] Example Party S2 - 03 [1080p].mkv', week), false, 'words no title opens with')
})

await okAsync('a subtitle the catalog titles lack is placed by the key\'s airing week', async () => {
  const day = (k) => new Date(Date.UTC(2020, 9, 3) + (k - 1) * 7 * 864e5).toISOString().slice(0, 10)
  const rows = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [i + 1, { airDate: day(i + 1), seasonNumber: 1, episodeNumber: i + 1, absoluteEpisodeNumber: i + 1 }]))
  const princess = tgt({ nextEpisode: 3, latestAired: 24, seasonHint: 1, format: 'TV', episodes: 24, year: 2020, mappedSeason: 1, mappedEpisode: 3, absoluteEpisode: 3,
    titles: ['Hanyou no Example'], rawSearchTitles: ['Hanyou no Example'],
    episodeAirDate: `${day(3)}T15:00:00.000Z`, followingAirDate: `${day(4)}T15:00:00.000Z`, weeklyRelease: weeklyReleaseFacts({ episodes: rows }, 3),
    relatedTitles: [{ id: 12, relationType: 'SEQUEL', format: 'TV', episodes: 24, year: 2021, titles: ['Hanyou no Example: Ni no Shou'] }] })
  const resolve = async (title, pubDate) => (await resolveReleaseToTarget(await parseReleaseTitle(title), princess, { host: 'nyaa', releaseTitle: title, pubDate })).ok
  const line = '[Grp] Hanyou no Example - Sengoku Otogizoushi - 03 [1080p].mkv'
  assert.equal(await resolve(line, `${day(3)}T18:00:00.000Z`), true)
  assert.ok(await unreadRefused(line, princess, { pubDate: '2022-06-01T18:00:00.000Z' }), 'out of its week')
  assert.ok(await unreadRefused('[Grp] Hanyou no Example - Ni no Shou - 03 [1080p].mkv', princess, { pubDate: `${day(3)}T18:00:00.000Z` }), 'a related work\'s own title')
})

await okAsync('an own title as written beside a head, a particle and a plural, a prequel name numbered on in its week', async () => {
  const resolve = async (target, title, pubDate) => (await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title, pubDate })).ok
  // `Gintama - 3-nen Z-gumi …`: the noise parser's ` - 3` is no episode of the owned title.
  const zgumi = tgt({ nextEpisode: 1, latestAired: 12, seasonHint: 1, format: 'TV', episodes: 12, year: 2025,
    titles: ['3-nen Z-gumi Example-sensei', 'Gintoki - 3-nen Z-gumi Example-sensei'], rawSearchTitles: ['3-nen Z-gumi Example-sensei', 'Gintoki - 3-nen Z-gumi Example-sensei'] })
  assert.equal(await resolve(zgumi, '[Grp] Gintoki: 3-nen Z-gumi Example-sensei - 01 [1080p].mkv'), true)
  assert.ok(await unreadRefused('[Grp] Sin: 3-nen Z-gumi Example-sensei - 01 [1080p].mkv', zgumi), 'an unowned head')
  // `Sekai o` / `Sekai wo`: an anchored own title beside a one-word alias.
  const ice = tgt({ nextEpisode: 1, latestAired: 12, seasonHint: 1, format: 'TV', episodes: 12, year: 2025,
    titles: ['Hyouken no Example ga Sekai wo Suberu', 'hyouken'], rawSearchTitles: ['Hyouken no Example ga Sekai wo Suberu', 'hyouken'] })
  assert.equal(await resolve(ice, '[Grp] Hyouken no Example ga Sekai o Suberu - 01 [1080p].mkv'), true)
  // `Mushoku Tensei - 12` for the 12-episode second part's key 1 after an 11-episode first: out in the key's week.
  const day = (k) => new Date(Date.UTC(2021, 9, 4) + (k - 1) * 7 * 864e5).toISOString().slice(0, 10)
  const rows = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, { airDate: day(i + 1), seasonNumber: 1, episodeNumber: 12 + i, absoluteEpisodeNumber: 12 + i }]))
  const part2 = tgt({ nextEpisode: 1, latestAired: 12, seasonHint: 1, format: 'TV', episodes: 12, year: 2021, mappedSeason: 1, mappedEpisode: 12, absoluteEpisode: 12,
    titles: ['Example Tensei: Isekai Ittara Part 2'], rawSearchTitles: ['Example Tensei: Isekai Ittara Part 2'],
    episodeAirDate: `${day(1)}T15:00:00.000Z`, followingAirDate: `${day(2)}T15:00:00.000Z`, weeklyRelease: weeklyReleaseFacts({ episodes: rows }, 1),
    relatedTitles: [{ id: 21, relationType: 'PREQUEL', format: 'TV', episodes: 11, year: 2021, premiered: 20210111, titles: ['Example Tensei: Isekai Ittara'] },
      { id: 22, relationType: 'SEQUEL', format: 'TV', episodes: 13, year: 2023, premiered: 20230703, titles: ['Example Tensei: Isekai Ittara Season 2'] }] })
  assert.equal(await resolve(part2, '[Grp] Example Tensei - 12 [1080p].mkv', `${day(1)}T18:00:00.000Z`), true)
  assert.equal(await resolve(part2, '[Grp] Example Tensei - 12 [1080p].mkv', `${day(12)}T18:00:00.000Z`), false, 'in its own episode 12\'s week')
  // `Persona 4 - 01` of `Persona 4 the Animation`: the number is the title's, unless a related series opening its title so was out.
  const p4 = tgt({ nextEpisode: 1, latestAired: 25, seasonHint: 1, format: 'TV', episodes: 25, year: 2011, titles: ['Persaga 4 the Animation'], rawSearchTitles: ['Persaga 4 the Animation'],
    episodeAirDate: '2011-10-06T15:00:00.000Z', followingAirDate: '2011-10-13T15:00:00.000Z',
    relatedTitles: [{ id: 23, relationType: 'ALTERNATIVE', format: 'TV', episodes: 12, year: 2014, premiered: 20140711, titles: ['Persaga 4 the Golden Animation'] }] })
  const p4week = '2011-10-07T18:00:00.000Z'
  assert.equal(await resolve(p4, '[Grp] Persaga 4 - 01 [720p].mkv', p4week), true)
  assert.equal(await resolve({ ...p4, relatedTitles: [{ ...p4.relatedTitles[0], year: 2011, premiered: 20111001 }] }, '[Grp] Persaga 4 - 01 [720p].mkv', p4week), false,
    'a related series opening its title so, out by then')
  // Key 4, absolute 4: `- 07` is no count of it (one short of twice the absolute).
  const p4k4 = { ...p4, nextEpisode: 4, absoluteEpisode: 4, episodeAirDate: '2011-10-27T15:00:00.000Z', followingAirDate: '2011-11-03T15:00:00.000Z' }
  assert.equal(await resolve(p4k4, '[Grp] Persaga 4 - 04 [720p].mkv', '2011-10-28T18:00:00.000Z'), true)
  assert.equal(await resolve(p4k4, '[Grp] Persaga 4 - 07 [720p].mkv', '2011-10-28T18:00:00.000Z'), false, 'twice the absolute less one')
})

await okAsync('review round 33 pass 2: S1 + 2 packs, completed-series noise, a counted catalog name, an underscored film count', async () => {
  assert.deepEqual(releaseSeasonSpan('Lantern S1 + 2[Uncensored][Complete][DVD]'), { lo: 1, hi: 2 })
  assert.equal(releaseSeasonSpan('Lantern S1/02 - Title.mkv'), null, 'a folder and its file')
  assert.equal(stripTrailingMatchNoise('Lantern The Completed Series').trim(), 'Lantern')
  const resolve = async (target, title) => (await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })).ok
  // `LANTERN 2` after its one serial prequel `LANTERN` is the second season by its catalog name alone.
  const second = tgt({ anilistId: 740, titles: ['LANTERN 2', 'Lantern 2nd Stage'], rawSearchTitles: ['LANTERN 2'], format: 'TV', episodes: 13, latestAired: 13,
    nextEpisode: 1, chainEpisodes: 13, absoluteEpisode: 14, relatedTitles: [{ id: 741, relationType: 'PREQUEL', format: 'TV', episodes: 13, year: 2004, titles: ['LANTERN'] }] })
  assert.equal(await resolve(second, '[Grp] Lantern Season 2 [English Dub][720x576]'), true, 'the catalog-named season')
  assert.equal(await resolve(second, '[Grp] Lantern Season 3 [English Dub][720x576]'), false, 'another season')
  // `Lantern_Movie_08` states the film count as `Lantern Movie 08` does.
  const film = tgt({ anilistId: 742, titles: ['Lantern Movie 8: Sand Princess', 'Lantern Movie 08'], format: 'MOVIE', episodes: 1, latestAired: 1, nextEpisode: 1,
    absoluteEpisode: 8, chainEpisodes: 7 })
  assert.equal(await resolve(film, '[Grp]_Lantern_Movie_08_[9DB3BA85].mp4'), true, 'its count')
  assert.equal(await resolve(film, '[Grp]_Lantern_Movie_07_[9DB3BA85].mp4'), false, "another film's count")
})

await okAsync('review round 33 pass 3: a run the title states, not a count before a padded episode', async () => {
  const resolve = async (target, title) => (await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title })).ok
  const show = tgt({ anilistId: 750, titles: ['Lantern Road'], rawSearchTitles: ['Lantern Road'], format: 'TV', episodes: 12, latestAired: 12, nextEpisode: 3 })
  assert.equal(await resolve(show, '[Grp] Lantern Road - 01 ~ 04 [1080p][Multiple Subtitle]'), true, 'key 3 inside the run')
  assert.equal(await resolve(show, '[Grp] Lantern Road - 01 - 07 [1080p][HEVC][AAC]'), true, 'a dashed run')
  assert.equal(await resolve(show, '[Grp] Lantern Road - 05 ~ 08 [1080p][Multiple Subtitle]'), false, 'a run past the key')
  assert.equal(await resolve(show, '[Grp] Lantern Road - 2 - 03 [1080p].mkv'), false, 'a count before the padded episode')
})

await okAsync('round 35 pass 2: a title qualifier past every separator, own pairs and copy, another kind of work', async () => {
  const resolve = async (target, title) => (await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title }))
  const tv = tgt({ anilistId: 760, titles: ['Lantern Tail (2014)', 'Lantern Tail'], rawSearchTitles: ['Lantern Tail (2014)', 'Lantern Tail'], format: 'TV', episodes: 51,
    latestAired: 51, nextEpisode: 3 })
  assert.ok(await unreadRefused('[Grp] Lantern Tail (2014) - 100-nen Quest - 03 [1080p]', tv), 'a subtitle past the parenthetical')
  assert.ok(await unreadRefused('[Grp] Lantern Tail (2014) - Episode of Sparks - 03 [1080p]', tv), 'an episode label naming no number')
  assert.ok(await unreadRefused('[Grp] Lantern Tail (2014) - OVA - 03 [1080p]', tv), 'another kind of work')
  assert.equal((await resolve(tv, '[Grp] Lantern Tail (2014) - 03 [1080p]')).ok, true, 'the plain line')
  const c3 = tgt({ anilistId: 761, titles: ['L3'], rawSearchTitles: ['L3'], format: 'TV', episodes: 12, latestAired: 12, nextEpisode: 3 })
  assert.ok(await unreadRefused('[Grp] L3 - Special - 03 [1080p]', c3), 'a head an own title closes on a number')
  assert.equal((await resolve(c3, '[Grp] L3 - 03 [1080p]')).ok, true)
  // A bilingual pair and a packaging bracket before an own count are own names; an ONA's qualifier after its own parenthetical is not.
  const pair = tgt({ anilistId: 762, titles: ['Lantern Dalu', 'Soul Lamp', 'Lantern Dalu: Moon Pact'], rawSearchTitles: ['Lantern Dalu', 'Soul Lamp', 'Lantern Dalu: Moon Pact'],
    format: 'TV', episodes: 52, latestAired: 52, nextEpisode: 9 })
  assert.equal((await resolve(pair, '[Grp] Lantern Dalu - Soul Lamp - Episode 9 Eng Sub [1080p]')).ok, true, 'a bilingual pair')
  assert.equal((await resolve(pair, '[Grp] Lantern Dalu: Moon Pact (English Dub) - 09 [1080p]')).ok, true, 'a packaging bracket')
  assert.equal((await resolve(pair, '[Grp] Lantern Dalu: Moon Pact (BD) 1 - 09 [1080p]')).ok, true, "a disc's count after a packaging bracket")
  const ona = tgt({ anilistId: 764, titles: ['Lantern Dalu (ONA)', 'Lantern Dalu'], rawSearchTitles: ['Lantern Dalu (ONA)'], format: 'ONA', episodes: 12, latestAired: 12, nextEpisode: 9 })
  assert.equal((await resolve(ona, '[Grp] Lantern Dalu (ONA) - 0 Meeting Time - 09 [1080p]')).ok, false, 'a number opening words')
  assert.equal((await resolve(ona, '[Grp] Lantern Dalu (ONA) - 09 [1080p]')).ok, true)
  const ova = tgt({ anilistId: 763, titles: ['Lantern Patrol: NEW OVA', 'Lantern Patrol'], rawSearchTitles: ['Lantern Patrol: NEW OVA'], format: 'OVA', episodes: 16, latestAired: 16, nextEpisode: 1 })
  assert.equal((await resolve(ova, '[Grp] Lantern Patrol: NEW OVA + Specials - 01 [1080p].mkv')).ok, true, 'an added bundle')
  // A spaced run closes on copy, a closing bracket or (a tilde run) any bracket; title text after a dashed one is the episode's title.
  assert.deepEqual(releaseEpisodeSpan('[Grp] Lantern Road - (Season 1) [BD] (Complete Episode 1 - 25) - Title {Batch}'), { lo: 1, hi: 25 })
  assert.deepEqual(releaseEpisodeSpan('[Grp] Lantern Road - 01 ~ 04 (GP Version) [720p]'), { lo: 1, hi: 4 })
  for (const line of ['[Grp] Lantern Road - 05 - 12 (Days Later) [720p]', '[Grp] Lantern Road - 05 - 12 DAYS LATER [720p]', '[Grp] Lantern Road - 05 - 12月の雪 [720p]',
    "[Grp] Lantern Road - 05 - 12's Song [720p]", '[Grp] Lantern Road Season 1 + 2 - 03 [1080p]']) assert.equal(releaseEpisodeSpan(line), null, line)
  assert.deepEqual(releaseEpisodeSpan('[Grp] Lantern Road - 01 - 12 END [720p]'), { lo: 1, hi: 12 })
})

await okAsync('round 35 finish: an NZB is delivered on a verified listing only; a torrent keeps its walk', async () => {
  const { screenNzbDelivery } = await import('./verifiedSelection.js')
  const usenet = settings({ allowUntrustedDownloads: true, usenet: { enabled: true, aninzb: true, clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'key' } })
  const target = tgt({ anilistId: 766, nextEpisode: 1, latestAired: 12, episodes: 12, format: 'TV', titles: ['Lantern Gate'], rawSearchTitles: ['Lantern Gate'] })
  const nzb = (/** @type {string} */ title, /** @type {number} */ n) => ({ title, kind: 'nzb', seeders: 0, nzbUrl: `https://aninzb.example/nzb/${n}`, host: 'aninzb', trusted: true })
  const verified = nzb('[Grp] Lantern Gate - 01 [1080p]', 1)
  // The listing verifier only doubts a volume (no episode stated) and contradicts a season-zero slot; the resolver admits both.
  const doubted = nzb('[Grp] Lantern Gate Volume 01 [BD 1080p]', 2)
  const contradicted = nzb('[Grp] Lantern Gate S00E01 [1080p]', 3)
  assert.equal(listingRefusal(verified, target), null)
  assert.equal(listingRefusal(doubted, target), UNREAD_DELIVERY_UNVERIFIED)
  assert.equal(listingRefusal(contradicted, target), 'season_zero_for_non_extra')
  // A torrent's doubt is its delivery walk's to settle by the files: the picker still ranks it.
  assert.equal(listingRefusal({ ...doubted, kind: 'torrent' }, target), null)
  // Without the catalog's literal titles nothing is proven, so no NZB is delivered.
  assert.equal(listingRefusal(verified, { ...target, rawSearchTitles: undefined }), UNREAD_DELIVERY_UNVERIFIED)
  for (const row of [doubted, contradicted]) {
    assert.equal((await pickAcceptableRelease([row], target, usenet, {})).ok, false, row.title)
    assert.equal(await hasAcceptableRelease([row], target, usenet, {}), false, row.title)
  }
  assert.equal((await pickAcceptableRelease([doubted, verified], target, usenet, {})).item?.title, verified.title)
  // Delivery screens every NZB pick with the same check, before nyaa is asked about it.
  /** @type {string[]} */
  const asked = []
  const confirmExists = async (/** @type {any} */ item) => { asked.push(item.title); return null }
  const noRepick = async () => ({ ok: false, reason: 'no_acceptable_release' })
  for (const [row, reason] of /** @type {Array<[any, string]>} */ ([[doubted, UNREAD_DELIVERY_UNVERIFIED], [contradicted, 'season_zero_for_non_extra']])) {
    const screened = await screenNzbDelivery({ items: [row], target, settings: usenet, initialResult: { ok: true, item: row }, confirmExists, picker: noRepick })
    assert.equal(screened.ok, false, row.title)
    assert.equal(screened.attempts[0].reason, reason)
  }
  assert.deepEqual(asked, [])
  const delivered = await screenNzbDelivery({ items: [verified], target, settings: usenet, initialResult: { ok: true, item: verified }, confirmExists, picker: noRepick })
  assert.equal(delivered.ok, true)
  assert.equal(delivered.result.item, verified)
  assert.deepEqual(asked, [verified.title])
})

await okAsync('round 36: an NZB is proven by the Anime Tosho file list of the torrent it posts', async () => {
  const { screenNzbDelivery } = await import('./verifiedSelection.js')
  const usenet = settings({ allowUntrustedDownloads: true, usenet: { enabled: true, aninzb: true, clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'key' } })
  const target = tgt({ anilistId: 766, nextEpisode: 3, latestAired: 12, episodes: 12, format: 'TV', titles: ['Lantern Gate'], rawSearchTitles: ['Lantern Gate'] })
  const hash = 'd'.repeat(40)
  const listed = (/** @type {string[]} */ names) => ({ infoHash: hash, name: '[Grp] Lantern Gate [BD 1080p]', files: names.map((path) => ({ path, length: 500_000_000 })) })
  const pack = { title: '[Grp] Lantern Gate [BD 1080p]', kind: 'nzb', seeders: 0, nzbUrl: 'https://aninzb.example/nzb/9', host: 'aninzb', trusted: true, infoHash: hash, size: String(12 * 500_000_000) }
  const episodes = listed(Array.from({ length: 12 }, (_, i) => `[Grp] Lantern Gate - ${String(i + 1).padStart(2, '0')} [BD 1080p].mkv`))
  // The list decides once the row carries it: the target's file proves it, an unsafe file or no target file does not.
  assert.equal(listingRefusal({ ...pack, listedFiles: episodes }, target), null)
  assert.equal(listingRefusal({ ...pack, listedFiles: { ...episodes, files: [...episodes.files, { path: 'index.url', length: 100 }] } }, target), UNREAD_DELIVERY_UNVERIFIED)
  assert.equal(listingRefusal({ ...pack, listedFiles: listed(['[Grp] Lantern Gate - 01 [BD 1080p].mkv', '[Grp] Lantern Gate - 02 [BD 1080p].mkv']) }, target), UNREAD_DELIVERY_UNVERIFIED)
  // A list bound to another hash proves nothing.
  assert.equal(listingRefusal({ ...pack, listedFiles: { ...episodes, infoHash: 'e'.repeat(40) } }, target), UNREAD_DELIVERY_UNVERIFIED)
  // Without a list the picker ranks the row only when the screen will read one; the ladder never stops on it.
  assert.equal((await pickAcceptableRelease([pack], target, usenet, {})).ok, false)
  assert.equal((await pickAcceptableRelease([pack], target, usenet, { nzbFilesPending: true })).ok, true)
  assert.equal(await hasAcceptableRelease([pack], target, usenet, { nzbFilesPending: true }), false)
  const exists = async () => ({ verdict: 'exists' })
  const noRepick = async () => ({ ok: false, reason: 'no_acceptable_release' })
  const screen = (/** @type {any} */ fetchListedFiles) => screenNzbDelivery({ items: [pack], target, settings: usenet, initialResult: { ok: true, item: pack },
    ledger: { nzbFilesPending: true }, confirmExists: exists, fetchListedFiles, picker: noRepick })
  const proven = await screen(async () => episodes)
  assert.equal(proven.ok, true)
  assert.equal(proven.result.item.listedFiles, episodes)
  for (const fetch of [async () => null, async () => { throw new Error('offline') }, null]) {
    const refused = await screen(fetch)
    assert.equal(refused.ok, false)
    assert.equal(refused.reason, UNREAD_DELIVERY_UNVERIFIED)
  }
})

await okAsync('round 36 finish: with no file list an NZB is delivered on a single episode\'s listing only', async () => {
  const target = tgt({ anilistId: 766, nextEpisode: 3, latestAired: 12, episodes: 12, format: 'TV', titles: ['Lantern Gate'], rawSearchTitles: ['Lantern Gate'] })
  const nzb = (/** @type {string} */ title) => ({ title, kind: 'nzb', seeders: 0, nzbUrl: 'https://aninzb.example/nzb/1', host: 'aninzb', trusted: true, infoHash: 'f'.repeat(40) })
  for (const title of ['[Grp] Lantern Gate - 03 [1080p]', 'Lantern.Gate.S01E03.1080p.WEB.H264-GRP', '[Grp] Lantern Gate Episode 3 [1080p]']) assert.equal(listingRefusal(nzb(title), target), null, title)
  // A run, a pack and a bare count closing the name (`Show 03 [BD]`, an installment as often) name no one file: the listing verifies
  // them for the torrent walk, which reads its files, never for an unread delivery.
  for (const title of ['[Grp] Lantern Gate - 01-04 [1080p]', '[Grp] Lantern Gate S01E03-E04 [1080p]', '[Grp] Lantern Gate 03 [BD 1080p]', 'Lantern Gate 3']) {
    assert.equal(listingRefusal(nzb(title), target), UNREAD_DELIVERY_UNVERIFIED, title)
    assert.equal(listingRefusal({ ...nzb(title), kind: 'torrent' }, target), null, title)
  }
  assert.equal(listingVerified(nzb('[Grp] Lantern Gate - 01-04 [1080p]'), target), true, 'verified as a listing')
  assert.equal(listingRefusal(nzb('[Grp] Lantern Gate - Ep03 [BD 1080p].ass'), target), UNREAD_DELIVERY_UNVERIFIED, 'a subtitle file')
  // The picker ranks a hashed row the screen will read a list for; without one the screen refuses it.
  assert.equal(listingRefusal(nzb('[Grp] Lantern Gate - 01-04 [1080p]'), target, { filesPending: true }), null)
})

await okAsync("round 37: a listing naming a file names a video; a lone number closing one video file's name is its episode; Anime Tosho's list proves an NZB of its size", async () => {
  const target = tgt({ anilistId: 766, nextEpisode: 3, latestAired: 12, episodes: 12, format: 'TV', titles: ['Lantern Gate'], rawSearchTitles: ['Lantern Gate'] })
  const nzb = (/** @type {string} */ title, extra = {}) => ({ title, kind: 'nzb', seeders: 0, nzbUrl: 'https://aninzb.example/nzb/1', host: 'aninzb', trusted: true, infoHash: 'f'.repeat(40), ...extra })
  for (const title of ['[Grp] Lantern Gate 03 [720p][FF68D3E7].mkv', '[Grp] Lantern Gate - 03 [1080p].mkv', 'Lantern.Gate.S01E03.1080p.WEB.x264']) assert.equal(listingRefusal(nzb(title), target), null, title)
  // An audio track, a subtitle, an archive, a file of two episodes, a season pack, a number on no file; another episode's file.
  for (const title of ['[Grp] Lantern Gate - 03 [1080p].mka', '[Grp] Lantern Gate - 03 [1080p].m4a', '[Grp] Lantern Gate - 03 [1080p].flac', '[Grp] Lantern Gate - 03 [1080p].7z',
    'Lantern Gate S01E03E04 1080p WEB-DL', '[Grp] Lantern Gate - 03 (Season Pack)', '[Grp] Lantern Gate 03 [BD 1080p]']) {
    assert.equal(listingRefusal(nzb(title), target), UNREAD_DELIVERY_UNVERIFIED, title)
  }
  assert.equal(listingRefusal(nzb('[Grp] Lantern Gate 04 [720p][FF68D3E7].mkv'), target), 'wrong_episode')
  // Anime Tosho's list of the hash proves an NZB posting those bytes, not one an indexer matched to the hash that is far smaller;
  // a list in one subfolder (`Season 1/`) sits under the torrent's own name.
  const hash = 'f'.repeat(40)
  const files = Array.from({ length: 12 }, (_, i) => ({ path: `Season 1/[Grp] Lantern Gate - ${String(i + 1).padStart(2, '0')} [BD 1080p].mkv`, length: 500_000_000 }))
  const listedFiles = { infoHash: hash, name: '[Grp] Lantern Gate [BD 1080p]', files }
  assert.equal(listingRefusal(nzb('[Grp] Lantern Gate [BD 1080p]', { size: '6000000000', listedFiles }), target), null)
  assert.equal(listingRefusal(nzb('[Grp] Lantern Gate [BD 1080p]', { size: '3300000000', listedFiles }), target), UNREAD_DELIVERY_UNVERIFIED)
  assert.equal(listingRefusal(nzb('[Grp] Lantern Gate [BD 1080p]', { listedFiles }), target), UNREAD_DELIVERY_UNVERIFIED, 'no size, no proof')
})

await okAsync('round 36: a tilde subtitle, a bracketed year and a related work named whole qualify the name', async () => {
  const resolve = async (/** @type {any} */ target, /** @type {string} */ title) => (await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title }))
  const gate = tgt({ anilistId: 768, titles: ['Lantern Gate', 'Lantern Gate ~Night Watch~'], rawSearchTitles: ['Lantern Gate', 'Lantern Gate ~Night Watch~'], format: 'TV', episodes: 12, latestAired: 12,
    nextEpisode: 3, year: 2015, relatedTitles: [{ id: 769, relationType: 'SIDE_STORY', format: 'MOVIE', episodes: 1, year: 2016, titles: ['Lantern Gate: Fortuna', 'Lantern Gate the Movie'] }] })
  assert.ok(await unreadRefused('[Grp] Lantern Gate ~ The Harbour Lights ~ - 03 [1080p]', gate))
  assert.ok(await unreadRefused('[Grp] Lantern Gate [2015] - The Harbour Lights - 03 [1080p]', gate))
  assert.ok(await unreadRefused('[Grp] Lantern Gate [2015] - Fortuna - 03 [1080p]', gate))
  // An own tilde subtitle is the name.
  assert.equal((await resolve(gate, '[Grp] Lantern Gate ~Night Watch~ - 03 [1080p]')).ok, true)
  assert.equal((await resolve(gate, '[Grp] Lantern Gate [2015] - 03 [1080p]')).ok, true)
})

await okAsync('round 35 finish: a one-letter own title is a head a qualifier follows', async () => {
  const resolve = async (/** @type {any} */ target, /** @type {string} */ title) => (await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title }))
  const q = tgt({ anilistId: 767, titles: ['Q'], rawSearchTitles: ['Q'], format: 'TV', episodes: 13, latestAired: 13, nextEpisode: 1 })
  assert.ok(await unreadRefused('[Grp] Q - Return of Lanterns - 01 [720p].mkv', q))
  assert.equal((await resolve(q, '[Grp] Q - 01 [720p].mkv')).ok, true)
})

await okAsync('round 37 pass 2: an own subtitle respelled after a tilde, a related name with the season it states, a versioned bare number', async () => {
  const resolve = async (/** @type {any} */ target, /** @type {string} */ title) => (await resolveReleaseToTarget(await parseReleaseTitle(title), target, { host: 'nyaa', releaseTitle: title }))
  const sym = tgt({ anilistId: 771, titles: ['Lantern Symphony: The color of lights', 'Lantern Symphony'], rawSearchTitles: ['Lantern Symphony: The color of lights', 'Lantern Symphony'],
    format: 'TV', episodes: 12, latestAired: 12, nextEpisode: 5 })
  assert.equal((await resolve(sym, '[Grp] Lantern Symphony ~The Colour of Lights~ - 05v2 [BD 720p].mkv')).ok, true)
  assert.equal((await resolve(sym, '[Grp] Lantern Symphony ~The Harbour Watch~ - 05 [BD 720p].mkv')).ok, false)
  const re2 = tgt({ anilistId: 772, titles: ['Lantern Ghoul:re 2'], rawSearchTitles: ['Lantern Ghoul:re 2'], format: 'TV', episodes: 12, latestAired: 12, nextEpisode: 1,
    relatedTitles: [{ id: 773, relationType: 'PREQUEL', format: 'TV', episodes: 12, titles: ['Lantern Ghoul:re'] }] })
  assert.equal((await resolve(re2, '[Grp] Lantern Ghoul - re 2nd Season - 01 [720p].mkv')).ok, true)
  assert.equal((await resolve(re2, '[Grp] Lantern Ghoul - re 3rd Season - 01 [720p].mkv')).ok, false)
  const robot = tgt({ anilistId: 775, titles: ['Lantern Robot Kalion'], rawSearchTitles: ['Lantern Robot Kalion'], format: 'TV', episodes: 76, latestAired: 76, nextEpisode: 34 })
  assert.equal((await resolve(robot, '[Grp] Lantern Robot Kalion 34v351 [E17449A2].mkv')).ok, true)
  assert.equal((await resolve(robot, '[Grp] Lantern Robot Kalion 35v2 [E17449A2].mkv')).ok, false)
})

console.log(`\n${passed} assertions passed`)
