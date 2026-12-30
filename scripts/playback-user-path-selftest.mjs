// Real user-path playback & release-chooser identification selftest.
// Covers the exact real-world release where fansub spacing ("Daiseijo") differs from AniList's ("Dai Seijo"),
// plus single-file / multi-file Release Chooser binding via `askedMedia` so "Couldn't identify this file" never pops.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/playback-user-path-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { applyAskedMediaFallback, normalizeTitleCompact, titleMatchesMediaCompact, titleMatchesMediaCompactExact } from '../common/modules/anime/askedMediaFallback.js'
import { inferTrailingSceneGroup } from '../common/modules/anime/anitomyGroup.js'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const mpvCalls = []
globalThis.__shiroTestMpvCalls = mpvCalls
const stubs = {
  '/common/modules/cache.js': stub('export const caches = { GENERAL: "general" }; export const cache = { getMedia: () => null }; export const mediaCache = { value: {} }'),
  '/common/modules/providers/anilist/anilist.js': stub('export const anilistClient = { alSearchCompound: async () => [], searchIDSingle: async () => ({ data: { Media: null } }) }; export const getDistanceFromTitle = () => ({})'),
  '/common/modules/anime/anime.js': stub('export const anitomyscript = async () => []; export const hasZeroEpisode = async () => false'),
  '/common/modules/networking.js': stub('export const status = { value: "online" }'),
  '/common/modules/settings.js': stub('export const settings = { value: { playerChapterSkip: "embedded" } }'),
  '/common/modules/bridge.js': stub('export const MPV = { setProperty: async (k, v) => { globalThis.__shiroTestMpvCalls.push([k, v]) } }; export const ANDROID = {}; export const ELECTRON = {}')
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  if (specifier.startsWith('@/') && stubs['/common/' + specifier.slice(2)]) return { shortCircuit: true, url: stubs['/common/' + specifier.slice(2)] }
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

const { default: AnimeResolver } = await import('../common/modules/anime/animeresolver.js')

const DAI_SEIJO = {
  id: 187712,
  episodes: 13,
  format: 'TV',
  seasonYear: 2026,
  title: {
    userPreferred: 'Tensei shita Dai Seijo wa, Seijo de Aru Koto wo Hitakakusu',
    romaji: 'Tensei shita Dai Seijo wa, Seijo de Aru Koto wo Hitakakusu',
    english: 'A Tale of a Secret Saint',
    native: '転生した大聖女は、聖女であることをひた隠す'
  },
  synonyms: ['The Reincarnated Great Saint Hides That She\'s a Saint']
}

const SUBSPLEASE_FILE = '[SubsPlease] Tensei shita Daiseijo wa, Seijo de Aru Koto wo Hitakakusu - 01 (1080p) [345E53B1].mkv'
const SUBSPLEASE_PARSED = 'Tensei shita Daiseijo wa, Seijo de Aru Koto wo Hitakakusu'

let passed = 0
function ok (label, fn) {
  fn()
  passed++
  console.log(`  ok ${label}`)
}

ok('compact normalization collapses spacing & punctuation ("Daiseijo" === "Dai Seijo")', () => {
  assert.equal(normalizeTitleCompact(SUBSPLEASE_PARSED), normalizeTitleCompact(DAI_SEIJO.title.romaji))
  assert.equal(titleMatchesMediaCompact(SUBSPLEASE_PARSED, DAI_SEIJO), true)
  assert.equal(titleMatchesMediaCompact(SUBSPLEASE_FILE, DAI_SEIJO), true)
  assert.equal(titleMatchesMediaCompact('Completely Different Show Name', DAI_SEIJO), false)
})

ok('AnimeResolver.isVerified accepts real SubsPlease "Daiseijo" filename against AniList "Dai Seijo"', () => {
  const verified = AnimeResolver.isVerified(
    DAI_SEIJO,
    { anime_title: SUBSPLEASE_PARSED, episode_number: '01' },
    ['title.userPreferred', 'title.english', 'title.romaji', 'title.native', 'synonyms'],
    0.2
  )
  assert.equal(verified, true)
})

ok('Release Chooser single-file torrent with failed AnimeResolver binds cleanly to askedMedia (no resolvePrompt)', () => {
  const persisted = []
  const videoFiles = [{
    name: SUBSPLEASE_FILE,
    infoHash: '1234567890abcdef1234567890abcdef12345678',
    fileHash: 'fh-ep01',
    media: {
      episode: 1,
      season: 1,
      parseObject: {
        file_name: SUBSPLEASE_FILE,
        anime_title: SUBSPLEASE_PARSED,
        episode_number: '01',
        release_group: 'SubsPlease',
        video_resolution: '1080p'
      },
      media: undefined,
      failed: true
    }
  }]

  const count = applyAskedMediaFallback(videoFiles, DAI_SEIJO, { episode: 1 }, {
    getTitle: (m) => m.title.userPreferred,
    onPersist: (f) => persisted.push(f)
  })

  assert.equal(count, 1)
  assert.equal(videoFiles[0].media.failed, false)
  assert.equal(videoFiles[0].media.media.id, DAI_SEIJO.id)
  assert.equal(videoFiles[0].media.episode, 1)
  assert.equal(persisted.length, 1)
})

ok('Single-file torrent with completely bare filename binds to askedMedia + askedEpisode', () => {
  const videoFiles = [{
    name: '01.mkv',
    infoHash: 'abcdef1234567890abcdef1234567890abcdef12',
    fileHash: 'fh-bare'
  }]
  const count = applyAskedMediaFallback(videoFiles, DAI_SEIJO, { episode: 4 })
  assert.equal(count, 1)
  assert.equal(videoFiles[0].media.failed, false)
  assert.equal(videoFiles[0].media.media.id, DAI_SEIJO.id)
  assert.equal(videoFiles[0].media.episode, 4)
})

ok('Multi-file batch binds playable episode files to askedMedia regardless of spacing/alias filenames while skipping extras', () => {
  const videoFiles = [
    {
      name: '[SubsPlease] Tensei shita Daiseijo wa, Seijo de Aru Koto wo Hitakakusu - 01 (1080p).mkv',
      media: { failed: true, parseObject: { anime_title: SUBSPLEASE_PARSED, episode_number: '01' } }
    },
    {
      name: '[Judas] Tensei shita - S01E02.mkv',
      media: {
        media: { id: 155783, title: { userPreferred: 'Tensei Shitara Ken Deshita 2nd Season' } },
        episode: 2,
        failed: false,
        parseObject: { anime_title: 'Tensei shita', episode_number: '02' }
      }
    },
    {
      name: '[SubsPlease] Totally Weird Alias - 03 (1080p).mkv',
      media: { failed: true, parseObject: { anime_title: 'Totally Weird Alias', episode_number: '03' } }
    },
    {
      name: '[Group] Tensei shita Daiseijo - NCOP1 (1080p).mkv',
      media: { failed: true, parseObject: { anime_title: SUBSPLEASE_PARSED, anime_type: 'NCOP', episode_number: '01' } }
    },
    {
      name: '[Group] Tensei shita Daiseijo - PV2.mkv',
      media: { failed: true, parseObject: { file_name: '[Group] Tensei shita Daiseijo - PV2.mkv' } }
    }
  ]
  const count = applyAskedMediaFallback(videoFiles, DAI_SEIJO, { episode: 1 })
  assert.equal(count, 3)
  assert.equal(videoFiles[0].media.media.id, DAI_SEIJO.id)
  assert.equal(videoFiles[0].media.episode, 1)
  assert.equal(videoFiles[1].media.media.id, DAI_SEIJO.id)
  assert.equal(videoFiles[1].media.episode, 2)
  assert.equal(videoFiles[2].media.media.id, DAI_SEIJO.id)
  assert.equal(videoFiles[2].media.episode, 3)
  assert.equal(videoFiles[3].media.failed, true, 'NCOP extra stays skipped')
  assert.equal(videoFiles[4].media.failed, true, 'PV extra stays skipped')
})

ok('Single-file picked release always binds to askedMedia (picked media decides, not filename), except manual locks & ad-hoc null askedMedia', () => {
  const WRONG_SHOW = { id: 155783, title: { userPreferred: 'Tensei Shitara Ken Deshita 2nd Season', romaji: 'Tensei Shitara Ken Deshita 2nd Season' } }
  const judasFile = [{
    name: '[Judas] Tensei shita - S01E01.mkv',
    infoHash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    fileHash: 'fh-judas-01',
    media: {
      media: WRONG_SHOW,
      episode: 1,
      failed: false,
      parseObject: { file_name: '[Judas] Tensei shita - S01E01.mkv', anime_title: 'Tensei shita', episode_number: '01' }
    }
  }]
  const count = applyAskedMediaFallback(judasFile, DAI_SEIJO, { episode: 1 })
  assert.equal(count, 1)
  assert.equal(judasFile[0].media.media.id, DAI_SEIJO.id)
  assert.equal(judasFile[0].media.episode, 1)

  // Even if AnimeResolver exact-matched a different show from an alias/weird filename, picked media still decides!
  const aliasSingleFile = [{
    name: '[Group] Completely Different Alias - 05 (1080p).mkv',
    media: {
      media: { id: 1, title: { userPreferred: 'Completely Different Alias' } },
      episode: 99, // wrong show's offset-mapped episode must NOT win over parsed episode_number
      failed: false,
      parseObject: { file_name: '[Group] Completely Different Alias - 05 (1080p).mkv', anime_title: 'Completely Different Alias', episode_number: '05' }
    }
  }]
  const countAlias = applyAskedMediaFallback(aliasSingleFile, DAI_SEIJO, { episode: 1 })
  assert.equal(countAlias, 1, 'picked single-file release always binds to askedMedia')
  assert.equal(aliasSingleFile[0].media.media.id, DAI_SEIJO.id)
  assert.equal(aliasSingleFile[0].media.episode, 5, 'filename supplies episode number')

  // Ad-hoc local file / pasted magnet (`askedMedia == null`) keeps AnimeResolver match unchanged.
  const adhocFile = [{
    name: '[SubsPlease] Cowboy Bebop - 01 (1080p).mkv',
    media: { media: { id: 1, title: { userPreferred: 'Cowboy Bebop' } }, episode: 1, failed: false }
  }]
  assert.equal(applyAskedMediaFallback(adhocFile, null, null), 0)
  assert.equal(adhocFile[0].media.media.id, 1)

  // Manual File Editor lock on single-file release is never overwritten.
  const lockedSingle = [{
    name: '[Judas] Tensei shita - S01E01.mkv',
    fileHash: 'fh-locked-single',
    media: { media: WRONG_SHOW, episode: 1, failed: false }
  }]
  assert.equal(applyAskedMediaFallback(lockedSingle, DAI_SEIJO, { episode: 1 }, { isLocked: (f) => f.fileHash === 'fh-locked-single' }), 0)
  assert.equal(lockedSingle[0].media.media.id, WRONG_SHOW.id)
})

ok('Strict compact equality never substring-matches sequels/spinoffs in pre-search cache lookup', () => {
  const AOT_FINAL = {
    id: 110277,
    format: 'TV',
    title: { romaji: 'Shingeki no Kyojin: The Final Season', userPreferred: 'Shingeki no Kyojin: The Final Season' },
    synonyms: []
  }
  const SLIME_S2 = {
    id: 108511,
    format: 'TV',
    title: { romaji: 'Tensei shitara Slime Datta Ken 2nd Season', userPreferred: 'Tensei shitara Slime Datta Ken 2nd Season' },
    synonyms: []
  }
  assert.equal(titleMatchesMediaCompactExact('Shingeki no Kyojin', AOT_FINAL), false)
  assert.equal(titleMatchesMediaCompactExact('Tensei shita', SLIME_S2), false)
  assert.equal(titleMatchesMediaCompactExact(SUBSPLEASE_PARSED, DAI_SEIJO), true)
  assert.equal(
    AnimeResolver.isVerified(SLIME_S2, { anime_title: 'TenseishitaraSlimeDattaKen', episode_number: '01' }, ['title.userPreferred', 'title.romaji'], 0.15),
    false,
    'compact substring without season suffix must NOT pass isVerified for 2nd Season'
  )
})

ok('Multi-file complete pack preserves related-season matches, OVAs/SPs, seasonalRuntimeVerified, and locked overrides', () => {
  const SLIME_S2 = { id: 108511, format: 'TV', title: { romaji: 'Tensei shitara Slime Datta Ken 2nd Season', userPreferred: 'Tensei shitara Slime Datta Ken 2nd Season' } }
  const SLIME_S1 = {
    id: 101280,
    format: 'TV',
    title: { romaji: 'Tensei shitara Slime Datta Ken', userPreferred: 'Tensei shitara Slime Datta Ken' },
    relations: { edges: [{ relationType: 'SEQUEL', node: { id: SLIME_S2.id } }] }
  }
  const SLIME_OVA = { id: 106509, format: 'OVA', title: { romaji: 'Tensei shitara Slime Datta Ken OVA', userPreferred: 'Tensei shitara Slime Datta Ken OVA' } }
  const files = [
    {
      name: '[Group] Tensei shitara Slime Datta Ken - 30.mkv',
      fileHash: 'fh-s2',
      media: { media: SLIME_S2, episode: 6, failed: false, parseObject: { anime_title: 'Tensei shitara Slime Datta Ken', episode_number: '30' } }
    },
    {
      name: '[Group] Tensei shitara Slime Datta Ken - OVA 01.mkv',
      fileHash: 'fh-ova',
      media: { media: SLIME_OVA, episode: 1, failed: false, parseObject: { anime_title: 'Tensei shitara Slime Datta Ken', anime_type: 'OVA', episode_number: '01' } }
    },
    {
      name: '[Group] Tensei shitara Slime Datta Ken - SP 01.mkv',
      fileHash: 'fh-sp',
      media: { failed: true, parseObject: { anime_title: 'Tensei shitara Slime Datta Ken', anime_type: 'SP', episode_number: '01' } }
    },
    {
      name: '[Group] Runtime Verified - 01.mkv',
      fileHash: 'fh-rv',
      media: { media: SLIME_S2, episode: 1, failed: false, seasonalRuntimeVerified: true, parseObject: { anime_title: 'Runtime Verified', episode_number: '01' } }
    },
    {
      name: '01.mkv',
      fileHash: 'fh-locked',
      media: { failed: true, parseObject: { file_name: '01.mkv' } }
    }
  ]
  const count = applyAskedMediaFallback(files, SLIME_S1, { episode: 1 }, {
    isLocked: (f) => f.fileHash === 'fh-locked'
  })
  assert.equal(count, 0, 'none of related S2, OVA, SP, seasonalRuntimeVerified, or locked file may be rebound to S1')
  assert.equal(files[0].media.media.id, SLIME_S2.id)
  assert.equal(files[1].media.media.id, SLIME_OVA.id)
  assert.equal(files[2].media.failed, true)
  assert.equal(files[3].media.media.id, SLIME_S2.id)
  assert.equal(files[4].media.failed, true)
})

ok('inferTrailingSceneGroup rejects DL-NOGRP and Re-Zero false positives while keeping real scene tags', () => {
  assert.equal(inferTrailingSceneGroup('Re-Zero'), null)
  assert.equal(inferTrailingSceneGroup('Show.1080p.WEB-DL-NOGRP.mkv'), 'NOGRP')
  assert.equal(inferTrailingSceneGroup('Show.1080p.H.264-Tsundere-Raws.mkv'), 'Tsundere-Raws')
})

const { default: Chapters } = await import('../common/modules/player/chapters.js')
ok('Chapters never marks pre-OP cold-open "Intro" as skippable while keeping OP/ED/Recap/Preview', () => {
  const ch = new Chapters()
  assert.equal(ch.isChapterSkippable({ start: 0, end: 60_000, text: 'Intro' }), null)
  assert.equal(ch.isChapterSkippable({ start: 60_000, end: 150_000, text: 'OP' }), 'Opening')
  assert.equal(ch.isChapterSkippable({ start: 60_000, end: 150_000, text: 'Opening' }), 'Opening')
  assert.equal(ch.isChapterSkippable({ start: 1200_000, end: 1290_000, text: 'ED' }), 'Ending')
  assert.equal(ch.isChapterSkippable({ start: 1290_000, end: 1320_000, text: 'Preview' }), 'Preview')
  assert.equal(ch.isChapterSkippable({ start: 0, end: 45_000, text: 'Recap' }), 'Recap')
})

const { MpvAdapterBase } = await import('../common/modules/player/adapters/mpvAdapterBase.js')
const adapter = new MpvAdapterBase()
mpvCalls.length = 0
await adapter.setSubtitleStyle({ scale: 1.5, pos: 84, bgOpacity: 0.85, disableBlur: false, assOverride: 'no' })
ok('setSubtitleStyle upgrades ASS override & border-style so Size/Position/Background Box take effect on ASS tracks', () => {
  const map = Object.fromEntries(mpvCalls)
  assert.equal(map['sub-scale'], 1.5)
  assert.equal(map['sub-pos'], 84)
  assert.equal(map['sub-border-style'], 'background-box')
  assert.equal(map['sub-back-color'], '0/0/0/0.85')
  assert.equal(map['sub-ass-force-margins'], 'yes')
  assert.ok(String(map['sub-ass-style-overrides']).includes('BorderStyle=3'))
  assert.ok(String(map['sub-ass-style-overrides']).includes('BackColour=&H26000000'))
  assert.equal(map['sub-ass-override'], 'yes')
})
mpvCalls.length = 0
await adapter.setSubtitleStyle({ scale: 1, pos: 100, bgOpacity: 0, disableBlur: false, assOverride: 'no' })
ok('setSubtitleStyle restores untouched original ASS mode when all settings are at default', () => {
  const map = Object.fromEntries(mpvCalls)
  assert.equal(map['sub-border-style'], 'outline-and-shadow')
  assert.equal(map['sub-ass-force-margins'], 'no')
  assert.equal(map['sub-ass-style-overrides'], '')
  assert.equal(map['sub-ass-override'], 'no')
})

console.log(`playback-user-path selftest: ${passed} passed`)
