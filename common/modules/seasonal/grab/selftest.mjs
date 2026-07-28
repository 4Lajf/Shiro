/**
 * Lightweight unit checks for AutoGrab pure helpers.
 * Run from vendor/Shiru:
 *   node --experimental-default-type=module common/modules/seasonal/grab/selftest.mjs
 */
import assert from 'node:assert/strict'
import { acceptCandidate, inQuietHours, resolutionLadder, groupLadder } from './filters.js'
import { buildSearchQueries } from './searchQueries.js'
import {
  createSimpleTitles,
  buildCheapSearchQueries,
  buildExpandSearchQueries
} from './simpleSearchQueries.js'
import {
  expandTitleVariants,
  releaseMatchesTargetTitles,
  foldParticles,
  foldAlnum,
  titlesLooselyMatch,
  isLatinSearchable,
  collectTitleSources,
  foldDiacritics,
  stripTvMarker,
  titlesFromAniMappings,
  stripSeasonWords,
  titleStems,
  distinctiveTitleTails,
  searchSpellingVariants,
  isMetaSearchStem,
  hasYearSearchTag
} from './titleNormalize.js'
import { preferredSearchEpisode } from './episodeMapping.js'
import { countOnDiskEpisodes, countBehindDisk, localDiskKey } from './localDisk.js'
import { scoreReleaseQuality, scoreSeedHealth, matchesPreferredResolution, buildQualityBreakdown, detectReleaseVersion } from './releaseQuality.js'
import { totalReleaseScore, compareReleaseCandidates, seederTier, preferenceRank, aliveRank } from './rankCandidates.js'
import { classifyNsfwMode, hostsFor, needFallback } from './nsfwHosts.js'
import { collectDeadTorrentHashes } from './hashRematch.js'
import { SEARCH_STEM_CORPUS } from './fixtures/searchStems.corpus.mjs'
import {
  META_VS_YEAR_CASES,
  SEASON_SYNONYM_CASES,
  ABSOLUTE_EP_BUDGET_CASES,
  ORDINAL_SEASON_QUERY_CASES,
  SEADEX_SINGLE_FILE_CASES,
  SORT_SCORE_ORDER_CASES
} from './fixtures/regression.corpus.mjs'
import {
  compareWithSortEngine,
  defaultSortEngine,
  enrichResultScores,
  formatScoreBreakdown
} from './sortEngine.js'
import { parseEpisodeField, episodeFieldCoversTarget, seadexAllowsMissingEpisode, allowSingleFileEpisodeFallback } from './episodeField.js'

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
    fn()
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

ok('accepts untrusted when allowUntrustedDownloads is on', () => {
  const item = nyaa({ trusted: false })
  const parsed = { episodeNumber: 4, releaseGroup: 'SubsPlease', videoResolution: '1080' }
  assert.equal(acceptCandidate(item, parsed, tgt(), settings({ allowUntrustedDownloads: true })).ok, true)
})

ok('rejects untrusted when allowUntrustedDownloads is off', () => {
  const item = nyaa({ trusted: false })
  const parsed = { episodeNumber: 4, releaseGroup: 'SubsPlease', videoResolution: '1080' }
  assert.deepEqual(
    acceptCandidate(item, parsed, tgt(), settings({ allowUntrustedDownloads: false })),
    { ok: false, reason: 'not_trusted' }
  )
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
  assert.deepEqual(resolutionLadder('1080'), ['1080', '720', '540', '480', ''])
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

ok('prefers bare stem then dashed-ep / SxxExx over bare single-digit episode', () => {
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
  assert.equal(qs[0].role, 'bare_stem')
  assert.equal(qs[0].q, 'yani neko')
  assert.ok(qs.some((q) => q.q === 'yani neko - 04'))
  assert.ok(qs.some((q) => q.q === 'yani neko 04'))
  assert.ok(qs.some((q) => q.q === 'yani neko S01E04'))
  // Bare "4" must not be first — Nyaa matches it inside CRC hashes
  assert.notEqual(qs[0].q, 'yani neko 4')
})

ok('title-decimal shows: S01E02 + romaji dashed within Nyaa maxQueries=4', () => {
  const qs = buildSearchQueries(
    tgt({
      nextEpisode: 2,
      seasonHint: 1,
      titles: ['2.5 Dimensional Seduction', 'nigoriri', '2.5 Jigen no Ririsa'],
      searchQueries: ['2.5 dimensional seduction', 'nigoriri', '2.5 jigen no ririsa'],
      preferredGroup: undefined
    }),
    settings(),
    { maxQueries: 4 }
  )
  assert.equal(qs[0].role, 'bare_stem')
  assert.ok(qs.some((q) => q.q === '2.5 dimensional seduction S01E02'), String(qs.map((q) => q.q)))
  assert.ok(qs.some((q) => /jigen no ririsa - 02/i.test(q.q)), String(qs.map((q) => q.q)))
  assert.ok(!qs.some((q) => /^nigoriri$/i.test(q.q)), 'cryptic nick must not burn a bare slot')
})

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

ok('prefers seasonal episode over absolute for Nyaa queries', () => {
  const target = tgt({
    nextEpisode: 2,
    absoluteEpisode: 14,
    seasonHint: 2,
    titles: ['Gaikotsu Kishi-sama'],
    searchQueries: ['gaikotsu kishi sama S2']
  })
  assert.equal(preferredSearchEpisode(target), 2)
  const qs = buildSearchQueries(target, settings(), { maxQueries: 8 })
  assert.equal(qs[0].role, 'bare_stem')
  assert.equal(qs[0].q, 'gaikotsu kishi sama S2')
  assert.ok(qs.some((q) => q.q === 'gaikotsu kishi sama S2 - 02' && q.episode === 2))
  assert.ok(qs.some((q) => q.episode === 14), 'absolute ep still in budget as fallback')
  assert.ok(qs.some((q) => q.q === 'gaikotsu kishi sama S02E02'), 'SxxExx strips duplicate S2 from stem')
  assert.ok(!qs.some((q) => /S2 S0/i.test(q.q)), 'no double season tag')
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

ok('buildSearchQueries tries Roman alt stem early for season > 1', () => {
  const target = tgt({
    nextEpisode: 3,
    seasonHint: 2,
    titles: ['Gaikotsu Kishi-sama'],
    searchQueries: ['gaikotsu kishi sama S2', 'gaikotsu kishi sama II']
  })
  const qs = buildSearchQueries(target, settings(), { maxQueries: 4 })
  assert.equal(qs[0].role, 'bare_stem')
  assert.ok(qs.some((q) => /S2 - 03/i.test(q.q)))
  assert.ok(qs.some((q) => /II - 03/i.test(q.q) || /II$/i.test(q.q)), String(qs.map((q) => q.q)))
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

ok('modal bareStem includes season-tagged stem without episode', () => {
  const qs = buildSearchQueries(
    tgt({
      nextEpisode: 3,
      seasonHint: 2,
      searchQueries: ['gaikotsu kishi sama S2', 'gaikotsu kishi sama II']
    }),
    settings(),
    { maxQueries: 5, bareStem: true }
  )
  assert.ok(qs.some((q) => q.role === 'bare_stem' && /S2\b/i.test(q.q) && !/- 03/.test(q.q)))
  assert.ok(qs.some((q) => /S02E03/i.test(q.q)), 'SxxExx early for DKB-style')
  // S2/II share a body — Roman II is a deferred bare (not a duplicate dashed slot)
  assert.ok(qs.some((q) => /\bII\b/i.test(q.q)), String(qs.map((q) => q.q)))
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

ok('compareReleaseCandidates prefers better encode; seeders only tiebreak when equal', () => {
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
  // Same WEB-DL source → HEVC codec weight beats AVC even with fewer seeders
  assert.ok(compareReleaseCandidates(hevcLow, avcHigh) < 0, 'HEVC should beat AVC before seed tiebreak')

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
  assert.ok(compareReleaseCandidates(v2, v1) < 0, 'same group: v2 before v1 even if encode/date weaker')
})

ok('version boost beats fresher v1; better encode from another group still wins', () => {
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
  // Cross-group same encode: mild v2 boost (+8) > freshness cap (+5)
  assert.ok(compareReleaseCandidates(oldV2, freshV1) < 0, 'v2 should beat fresher same-quality v1')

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

  const nsfw = hostsFor({ nsfwMode: 'hentai', anilistId: 1, anidbAid: 2, usenetOn: true, amenzbKey: 'k', aninzbOn: true })
  assert.ok(!nsfw.hosts.includes('seadex'))
  assert.ok(!nsfw.hosts.includes('animetosho'))
  assert.ok(!nsfw.hosts.includes('nyaa'))
  assert.ok(nsfw.hosts.includes('sukebei'))
  assert.ok(nsfw.hosts.includes('tsukihime'))
  assert.ok(nsfw.hosts.includes('amenzb'))
})

ok('needFallback only when empty', () => {
  assert.equal(needFallback([], ['nyaa']), true)
  assert.equal(needFallback([{ title: 'x' }], ['nyaa']), false)
  assert.equal(needFallback([], ['seadex']), false)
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

ok('aliveRank: SeaDex 0 seeds is dead; NZB stays alive', () => {
  assert.equal(aliveRank({ seeders: 0, seadex: true }), 0)
  assert.equal(aliveRank({ seeders: 0, seadexBest: true }), 0)
  assert.equal(aliveRank({ seeders: 0, host: 'seadex' }), 0)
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
  // Equal preference + quality → 0 so preferDelivery can run in pick
  assert.equal(compareReleaseCandidates(nzb, torrent), 0)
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

console.log('resolve / SeaDex')
ok('parseEpisodeField handles single and ranges', () => {
  assert.deepEqual(parseEpisodeField('5'), { single: 5, lo: null, hi: null })
  assert.deepEqual(parseEpisodeField('01-12'), { single: null, lo: 1, hi: 12 })
  assert.deepEqual(parseEpisodeField(['3', '8']), { single: null, lo: 3, hi: 8 })
  assert.deepEqual(parseEpisodeField(''), { single: null, lo: null, hi: null })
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
  assert.equal(seadexAllowsMissingEpisode(parseEpisodeField('3'), { seadex: true, seasonEp: 7 }), false)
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
        { maxQueries: 4, bareStem: true }
      )
      assert.ok(
        qs.some((q) => q.episode === row.absoluteEpisode),
        `${row.id}: absolute ${row.absoluteEpisode} missing from ${JSON.stringify(qs.map((q) => q.q))}`
      )
      assert.ok(!qs.some((q) => isMetaSearchStem(q.q)), `${row.id}: meta query slipped in ${JSON.stringify(qs.map((q) => q.q))}`)
    }
  }
})

ok('absolute episode stays inside Nyaa query budget', () => {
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
      { maxQueries: row.maxQueries || 4, bareStem: true }
    )
    assert.ok(qs.length <= (row.maxQueries || 4))
    assert.ok(
      qs.some((q) => q.episode === row.absoluteEpisode),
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
        qs.some((q) => re.test(q.q)),
        `${row.id}: expected ${re} in ${JSON.stringify(qs.map((q) => q.q))}`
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
for (const row of SEARCH_STEM_CORPUS) {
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
    if (row.episode) {
      const qs = buildSearchQueries(
        tgt({
          nextEpisode: row.episode,
          seasonHint: row.seasonHint || undefined,
          absoluteEpisode: row.absoluteEpisode || undefined,
          title: row.inputTitles?.[0],
          english: row.inputTitles?.[1],
          displayTitle: row.inputTitles?.[0],
          titles,
          searchQueries,
          preferredGroup: undefined
        }),
        settings(),
        { maxQueries: row.budgetMaxQueries || 4, bareStem: true }
      )
      assert.equal(
        row.allowSkipBareStem ? true : qs[0]?.role === 'bare_stem',
        true,
        `${row.id}: first query should be bare_stem, got ${qs[0]?.role} ${qs[0]?.q}`
      )
      for (const re of row.budgetMustInclude || []) {
        assert.ok(
          qs.some((q) => re.test(q.q)),
          `${row.id}: budget missing ${re} in ${JSON.stringify(qs.map((q) => q.q))}`
        )
      }
      for (const re of row.budgetMustNotInclude || []) {
        assert.ok(
          !qs.some((q) => re.test(q.q)),
          `${row.id}: budget forbidden ${re} in ${JSON.stringify(qs.map((q) => q.q))}`
        )
      }
      // Skip absolute-ep budget check when the fixture opts into divergent-alt reservation.
      if (!row.budgetMustInclude?.length && row.absoluteEpisode && row.absoluteEpisode !== row.episode) {
        assert.ok(
          qs.some((q) => q.episode === row.absoluteEpisode),
          `${row.id}: absolute ep ${row.absoluteEpisode} missing from ${JSON.stringify(qs.map((q) => q.q))}`
        )
      }
    }
  })
}

ok('simple title bag mirrors baseline createTitles season rewrite', () => {
  const titles = createSimpleTitles(['Foo Season 2', 'Bar 2nd Season', 'x'])
  assert.ok(titles.some((t) => /Foo S2/i.test(t)))
  assert.ok(titles.some((t) => /Bar S2/i.test(t)))
  assert.ok(!titles.includes('x'))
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
  assert.ok(expand.every((q) => !cheap.some((c) => c.q === q.q)))
  assert.ok(expand.some((q) => /kanojo\s+mo\s+kanojo\s+Season\s+2\s+-\s+04/i.test(q.q)))
})

console.log(`\n${passed} assertions passed`)

