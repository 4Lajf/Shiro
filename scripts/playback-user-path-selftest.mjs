// Real user-path playback & release-chooser identification selftest.
// Covers the exact real-world release where fansub spacing ("Daiseijo") differs from AniList's ("Dai Seijo"),
// plus single-file / multi-file Release Chooser binding via `askedMedia` so "Couldn't identify this file" never pops.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/playback-user-path-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { readFileSync } from 'node:fs'
import { applyAskedMediaFallback, normalizeTitleCompact, titleMatchesMediaCompact, titleMatchesMediaCompactExact } from '../common/modules/anime/askedMediaFallback.js'
import { inferTrailingSceneGroup } from '../common/modules/anime/anitomyGroup.js'
import { playerSource } from './sourceOf.mjs'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const mpvCalls = []
globalThis.__shiroTestMpvCalls = mpvCalls
const stubs = {
  '/common/modules/cache.js': stub('export const caches = { GENERAL: "general" }; export const cache = { getMedia: () => null }; export const mediaCache = { value: {} }'),
  '/common/modules/providers/anilist/anilist.js': stub('export const anilistClient = { alSearchCompound: async () => [], searchIDSingle: async () => ({ data: { Media: null } }) }; export const getDistanceFromTitle = () => ({})'),
  '/common/modules/anime/anime.js': stub('export const anitomyscript = async () => []; export const hasZeroEpisode = async () => false'),
  '/common/modules/networking.js': stub('export const status = { value: "online" }'),
  '/common/modules/settings.js': stub('export const settings = { value: { playerChapterSkip: "embedded" } }'),
  '/common/modules/bridge.js': stub('export const MPV = { setProperty: async (k, v) => { globalThis.__shiroTestMpvCalls.push([k, v]) }, command: async (...args) => { globalThis.__shiroTestMpvCalls.push(args) }, load: async () => { globalThis.__shiroTestMpvCalls.push(["load"]); return { ok: true } } }; export const ANDROID = {}; export const ELECTRON = {}')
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

ok('A pack of three seasons keeps each season its own show, whichever one was picked (AniList links only neighbours)', () => {
  const linked = (id, title, ...edges) => ({ id, format: 'TV', title: { romaji: title }, relations: { edges: edges.map(([relationType, to]) => ({ relationType, node: { id: to } })) } })
  const S1 = linked(1, 'Kage no Tani', ['SEQUEL', 2])
  const S2 = linked(2, 'Kage no Tani 2nd Season', ['PREQUEL', 1], ['SEQUEL', 3])
  const S3 = linked(3, 'Kage no Tani: Yoake-hen', ['PREQUEL', 2])
  const file = (season, media) => ({ name: `Kage no Tani S0${season}E01.mkv`, media: { media, episode: 1, season, failed: false, parseObject: { anime_title: 'Kage no Tani', anime_season: `0${season}`, episode_number: '01' } } })
  for (const seasons of [[S1, S2, S3], [S1, null, S3]]) {
    for (const asked of [S1, S3]) {
      const files = seasons.map((media, i) => media && file(i + 1, media)).filter(Boolean)
      const written = []
      applyAskedMediaFallback(files, asked, { episode: 1 }, { onPersist: (f) => written.push(f.name) })
      assert.deepEqual(files.map((f) => f.media.media.id), seasons.filter(Boolean).map((media) => media.id), `asked ${asked.id}`)
      assert.deepEqual(written, [])
    }
  }
  // The picked season under another show's match, and a stranger with a season in its name, are still the picked show's.
  const wrong = [file(2, S3), file(2, { id: 99, title: { romaji: 'Something Else' } })]
  applyAskedMediaFallback(wrong, S2, { episode: 1 })
  assert.equal(wrong[1].media.media.id, 2)
  const stranger = [file(1, S1), file(3, { id: 99, title: { romaji: 'Something Else' } })]
  applyAskedMediaFallback(stranger, S1, { episode: 1 })
  assert.equal(stranger[1].media.media.id, 1)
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

// A stream that stops part-way and a video that reached its end both report the end of the file.
const seekOnReplay = async (stoppedAt) => {
  const player = new MpvAdapterBase()
  player._loadedUrl = 'http://127.0.0.1/ep.mkv'
  player._handleMpvEvent({ type: 'file-loaded', duration: 1440 })
  player._handleMpvEvent({ type: 'property-change', name: 'time-pos', value: stoppedAt })
  player._handleMpvEvent({ type: 'property-change', name: 'eof-reached', value: true })
  mpvCalls.length = 0
  await player.play()
  return Number(mpvCalls.find(([name]) => name === 'seek')?.[1])
}
const cutOffSeek = await seekOnReplay(720)
const finishedSeek = await seekOnReplay(1439)
ok('Play goes on where a cut-off stream stopped, and starts a finished video again', () => {
  assert.equal(cutOffSeek, 720)
  assert.equal(finishedSeek, 0)
})

const { createDriftRateTracker } = await import('../common/modules/syncplay/syncGuard.js')
const ratePlayer = new MpvAdapterBase()
const driftRates = createDriftRateTracker()
let chosenRate = 1
ratePlayer.addEventListener('ratechange', () => {
  if (!driftRates.isOwn(ratePlayer.playbackRate)) chosenRate = ratePlayer.playbackRate
})
const playerSetsRate = async (rate) => {
  await ratePlayer.setRate(rate)
  ratePlayer._handleMpvEvent({ type: 'property-change', name: 'speed', value: rate })
}
driftRates.note(1.06)
await playerSetsRate(1.06)
const rateWhileNudged = chosenRate
await playerSetsRate(chosenRate)
const rateAfterNudge = ratePlayer.playbackRate
driftRates.forget()
await playerSetsRate(1.5)
const ratePicked = chosenRate
driftRates.note(1.41)
await playerSetsRate(1.41)
ok('Closing drift never becomes the chosen speed, a speed the viewer picks does', () => {
  assert.equal(rateWhileNudged, 1)
  assert.equal(rateAfterNudge, 1)
  assert.equal(ratePicked, 1.5)
  assert.equal(chosenRate, 1.5)
})

// Loading clears the A-B loop in the player; the page sets it again in the time of the stream it now has.
mpvCalls.length = 0
await ratePlayer.restoreAbLoop({ a: 12.5, b: 20 })
const loopInStream = Object.fromEntries(mpvCalls.splice(0))
await ratePlayer.restoreAbLoop({ a: -30, b: 5 })
const loopBeforeStream = Object.fromEntries(mpvCalls.splice(0))
ok('A-B loop is set again after a reload, and not where the stream starts past its beginning', () => {
  assert.deepEqual(loopInStream, { 'ab-loop-a': '12.500', 'ab-loop-b': '20.000' })
  assert.deepEqual(loopBeforeStream, { 'ab-loop-a': 'no', 'ab-loop-b': 'no' })
  assert.deepEqual(ratePlayer.abLoop, { a: -30, b: 5 })
})

// The player's own code for a file several episodes long, run with its helpers stood in.
const handlerSource = readFileSync(new URL('../common/components/MediaHandler.svelte', import.meta.url), 'utf8').match(/<script context='module'>([\s\S]*?)<\/script>/)[1]
const handlerNames = [...handlerSource.matchAll(/^\s*import (.+?) from /gm)].flatMap(([, what]) => what.replace(/[{}]/g, '').split(',').map((name) => name.trim().split(' as ').pop()))
const { writable } = await import('simple-store-svelte')
const { rangeWithinShow } = await import('../common/modules/anime/guessedRange.js')
const { isAbout, heldSpan, isUnplacedSpecial, ownEpisode, playedEpisode } = await import('../common/modules/player/playedFile.js')
const { lastEpisodePlaying } = await import('../common/modules/anime/joinedFile.js')
const stoodIn = {
  writable, rangeWithinShow, heldSpan, isUnplacedSpecial, ownEpisode, playedEpisode, agedAnswers: () => ({ get: async () => false }), Debug: () => () => {}, getAniMappings: async () => null, malEpisode: async () => null,
  withTvmazeTitles: () => null, episodeTitle: () => 'Title', anilistClient: { title: () => 'Show' }, settings: { value: {} }, _files: writable([])
}
const player = new Function(...handlerNames, `${handlerSource.replace(/^\s*import .*$/gm, '').replace(/^(\s*)export /gm, '$1')}; return { handleRanged, handleMedia, nowPlaying }`)(...handlerNames.map((name) => stoodIn[name] ?? (() => {})))
const playsLongFile = async (failed) => {
  const guessed = { media: { id: 7, episodes: 12, duration: 24 }, episode: 2, parseObject: { file_name: 'x' }, failed }
  await player.handleMedia(guessed)
  await player.handleRanged({ detail: { current: { infoHash: 'a', media: guessed }, duration: 2 * 24 * 60 } })
  return player.nowPlaying.value
}
const unsure = await playsLongFile(true)
const sure = await playsLongFile(false)
ok('A file of several episodes whose show is only a guess stays a guess: its progress is not written to the list', () => {
  assert.deepEqual(unsure.episodeRange, { first: 3, last: 4 })
  assert.equal(unsure.failed, true)
  assert.deepEqual(sure.episodeRange, { first: 3, last: 4 })
  assert.ok(!sure.failed)
})

// A pasted pack of two shows: what plays by its name is not what was asked for, so the other show keeps its files.
const { pickPlaybackFile, openFileOf } = await import('../common/modules/playbackPick.js')
const { cleanFileName } = await import('../common/modules/anime/cleanFileName.js')
const openHandler = (shows, { beforeNames = async () => {}, onOpen = () => {}, ...others } = {}) => {
  const saved = new Map()
  const opened = []
  const standIns = {
    ...stoodIn, applyAskedMediaFallback, pickPlaybackFile, openFileOf, tick: async () => {}, videoRx: /\.mkv$/i, settings: { value: { rssAutofile: true } }, isValidNumber: Number.isFinite,
    mediaCache: { value: Object.fromEntries(Object.values(shows).map((show) => [show.id, show])) },
    getId: (hash, { fileHash }) => saved.get(fileHash), setHash: (hash, record) => saved.set(record.fileHash, record),
    AnimeResolver: {
      cleanFileName: (name) => cleanFileName(name),
      resolveFileAnime: async (names) => (await beforeNames(names), [names].flat()).map((name) => {
        const file_name = cleanFileName(name)
        const [, title, episode] = file_name.match(/^(.*?)(?: - (\d+))?$/)
        return { media: shows[title], episode: Number(episode) || 1, failed: !shows[title], parseObject: { file_name, anime_title: title, episode_number: episode } }
      }),
      findAndCacheTitle: async (names) => names.map((name) => ({ file_name: cleanFileName(name) }))
    },
    ...others
  }
  const handler = new Function(...handlerNames, `${handlerSource.replace(/^\s*import .*$/gm, '').replace(/^(\s*)export /gm, '$1')}; playFile = __opened; return { handleFiles, handleCurrent, findInCurrent, nowPlaying }`)
  globalThis.__opened = (file) => { opened.push(file?.name); onOpen(file) }
  return { saved, opened, ...handler(...handlerNames.map((name) => standIns[name] ?? (() => {}))) }
}
const settleFiles = () => new Promise((resolve) => setTimeout(resolve, 20))
const filesNamed = (...names) => names.map((name) => ({ name, infoHash: 'h', fileHash: name }))
const films = { 'Film A': { id: 1, format: 'MOVIE', title: { romaji: 'Film A' } }, 'Other B': { id: 2, format: 'MOVIE', title: { romaji: 'Other B' } } }

const pasted = openHandler(films)
pasted.nowPlaying.set({ torrent: true })
await pasted.handleFiles(filesNamed('Film A.mkv', 'Other B.mkv'))
await pasted.handleFiles(filesNamed('Film A.mkv', 'Other B.mkv')) // the engine tells its files again
const afterSecondList = [...pasted.saved.values()].map((record) => record.mediaId)
pasted.findInCurrent({ media: films['Other B'], episode: 1 })
await settleFiles()
ok('Two shows in a pasted pack stay two shows when the list comes again and when the other one is picked', () => {
  assert.deepEqual(afterSecondList, [1, 2])
  assert.deepEqual([...pasted.saved.values()].map((record) => record.mediaId), [1, 2])
  assert.deepEqual(pasted.opened, ['Film A.mkv', 'Film A.mkv', 'Other B.mkv'])
  assert.equal(pasted.nowPlaying.value.media.id, 2)
})

const asked = openHandler({})
asked.nowPlaying.set({ media: { id: 5, title: { romaji: 'Wanted Show' } }, episode: 3, torrent: true })
await asked.handleFiles(filesNamed('03.mkv'))
ok('A file nobody could name still becomes the show it was played for', () => {
  assert.equal(asked.saved.get('03.mkv').mediaId, 5)
  assert.equal(asked.nowPlaying.value.media.id, 5)
  assert.equal(asked.nowPlaying.value.episode, 3)
})

// A file from the disk: what the Library knows of it goes before its name.
const { libraryMatch, playerMedia } = await import('../common/modules/library/playerMatch.js')
const { withFolderSeason, seasonFolderNumbers } = await import('../common/modules/library/folderSeason.js')
const playsFromDisk = async (path, entry, asked, { proof = null, known = true } = {}) => {
  const tale = { id: 31, format: 'TV', episodes: 30, title: { romaji: 'Tale' } }
  const other = { id: 32, format: 'TV', episodes: 12, title: { romaji: 'Other Tale' } }
  let looked = 0
  const opens = openHandler({ Tale: tale, ...(known ? { 'Other Tale': other } : {}) }, {
    libraryMatch, playerMedia, withFolderSeason, seasonFolderNumbers, provenFileAtPath: () => proof, beforeNames: async () => { looked++ },
    libraryDiskMap: { value: entry ? { [path]: { mtime: 1, size: 5, ...entry } } : {} }
  })
  opens.nowPlaying.set({ localFile: true, libraryPath: path, ...(asked ? { media: asked.id === 31 ? tale : other, episode: asked.episode } : {}) })
  await opens.handleFiles([{ name: path.split('\\').pop(), path: `E:\\real\\${path.split('\\').pop()}`, size: 5, localFile: true }])
  const { media, episode, episodeRange } = opens.nowPlaying.value
  return { show: media?.id, episode, ...(episodeRange ? { episodeRange } : {}), looked }
}
const onDisk = {
  corrected: await playsFromDisk('D:\\Anime\\Tale - 03.mkv', { mediaId: 31, episode: 4, byViewer: true }, { id: 31, episode: 4 }),
  moved: await playsFromDisk('D:\\Anime\\Tale - 09.mkv', { mediaId: 32, episode: 1, byViewer: true }, { id: 32, episode: 1 }, { known: false }),
  dropped: await playsFromDisk('D:\\Anime\\Tale - 03.mkv', { mediaId: 32, episode: 0, byViewer: true }, null),
  joined: await playsFromDisk('D:\\Anime\\Tale - 02.mkv', { mediaId: 31, episode: 6, span: { first: 6, last: 10 } }, { id: 31, episode: 7 }),
  proven: await playsFromDisk('D:\\Anime\\Tale - 02.mkv', null, { id: 31, episode: 7 }, { proof: { mediaId: 31, episode: 6, span: { first: 6, last: 10 } } }),
  replaced: await playsFromDisk('D:\\Anime\\Tale - 03.mkv', { mediaId: 32, episode: 4, byViewer: true, size: 900 }, null),
  guessed: await playsFromDisk('D:\\Anime\\Tale - 03.mkv', { mediaId: 32, episode: 4, unsure: true }, null)
}
ok('A file from the disk plays as what the viewer said it is, or what it was proved to hold, without a look-up', () => {
  assert.deepEqual(onDisk.corrected, { show: 31, episode: 4, looked: 0 })
  assert.deepEqual(onDisk.moved, { show: 32, episode: 1, looked: 0 })
  assert.deepEqual(onDisk.dropped, { show: 32, episode: 0, looked: 0 })
  assert.deepEqual(onDisk.joined, { show: 31, episode: 6, episodeRange: { first: 6, last: 10 }, looked: 0 })
  assert.deepEqual(onDisk.proven, onDisk.joined)
  assert.deepEqual(onDisk.replaced, { show: 31, episode: 3, looked: 1 }, 'another file in its place is read by its name')
  assert.deepEqual(onDisk.guessed, { show: 31, episode: 3, looked: 1 }, 'a guess is asked about again')
})

const secondTale = { id: 42, format: 'TV', episodes: 2, relations: { edges: [{ relationType: 'PREQUEL', node: { id: 41, format: 'TV' } }] }, title: { romaji: 'Tale 2' } }
// A download's file the viewer placed in the Library: the one named 03 is episode 4.
const placed = openHandler({ Tale: { id: 31, format: 'TV', episodes: 30, title: { romaji: 'Tale' } } }, { libraryMatch, playerMedia, withFolderSeason, seasonFolderNumbers, libraryDiskMap: { value: { 'D:\\Anime\\Tale - 03.mkv': { mediaId: 31, episode: 4, mtime: 1, size: 5, byViewer: true } } } })
placed.nowPlaying.set({ media: { id: 31, title: { romaji: 'Tale' } }, episode: 4, torrent: true })
await placed.handleFiles(filesNamed('Tale - 04.mkv', 'Tale - 03.mkv').map((file) => ({ ...file, size: 5, localPath: `D:\\Anime\\${file.name}` })))
ok('The viewer\'s own word on a downloaded file goes before the numbers in its pack', () => assert.deepEqual(placed.opened, ['Tale - 03.mkv']))

const seasonPack = openHandler({ Tale: { id: 41, format: 'TV', episodes: 2, relations: { edges: [] }, title: { romaji: 'Tale' } }, 'Tale S02': secondTale }, { withFolderSeason, seasonFolderNumbers })
seasonPack.nowPlaying.set({ media: secondTale, episode: 1, torrent: true })
const packFiles = ['S1/Tale - 01.mkv', 'S1/Tale - 02.mkv', 'S2/Tale - 01.mkv', 'S2/Tale - 02.mkv', 'Specials/Tale - 01.mkv'].map((path) => ({ name: path.split('/')[1], path: `Pack/${path}`, infoHash: 'h', fileHash: path }))
await seasonPack.handleFiles(packFiles)
ok('In a pack whose folders say the season, the same file name is another season\'s episode in each', () => {
  assert.deepEqual(packFiles.map((file) => `${file.media.media?.id}:${file.media.episode}:${!!file.media.failed}`), ['41:1:false', '41:2:false', '42:1:false', '42:2:false', 'undefined:undefined:true'])
})

// A special nobody placed is none of the episodes, also where the show's name holds a number.
const numberedShow = openHandler({ 'Mob 100': { id: 51, format: 'TV', episodes: 12, relations: { edges: [] }, title: { romaji: 'Mob 100' } } }, { withFolderSeason, seasonFolderNumbers })
const specialFiles = ['Season 00/Mob 100 - 01.mkv', 'Season 01/Mob 100 - 09.mkv', 'Season 01/Mob 100 - 10.mkv'].map((path) => ({ name: path.split('/')[1], path: `Pack/${path}`, infoHash: 'h', fileHash: path }))
numberedShow.nowPlaying.set({ media: { id: 51, title: { romaji: 'Mob 100' } }, episode: 10, torrent: true })
await numberedShow.handleFiles(specialFiles)
ok('Episode 10 of a show with a 100 in its name is not a special of it', () => {
  assert.deepEqual(numberedShow.opened, ['Mob 100 - 10.mkv'])
  assert.deepEqual([specialFiles[0].media.episode, specialFiles[0].media.parseObject.anime_title], [undefined, 'Mob 100'])
})

const { filmFiles, filmTitles, isFilm } = await import('../common/modules/anime/filmFile.js')
const { wantedEpisodeFileIndexes } = await import('../common/modules/anime/episodeFromName.js')
const opensFilm = async (shows, sizes, then = async () => {}) => {
  const handler = openHandler({ 'Film A': films['Film A'], ...shows }, { filmFiles, filmTitles, isFilm, wantedEpisodeFileIndexes })
  const files = Object.entries(sizes).map(([name, size]) => ({ name, path: name, size, infoHash: 'h', fileHash: name }))
  handler.nowPlaying.set({ media: films['Film A'], episode: 1, torrent: true })
  await handler.handleFiles(files)
  await then(handler, files)
  await handler.handleFiles(files) // the engine tells its files again
  return handler.opened
}
const besideInterview = { 'Interview - 01.mkv': 300, 'Film A.mkv': 9000 }
const filmOpened = await opensFilm({ Interview: films['Film A'] }, besideInterview)
const extraOpened = await opensFilm({ Interview: films['Film A'] }, besideInterview, async (handler, files) => handler.handleCurrent({ detail: files.find((file) => file.name.startsWith('Interview')) }))
const smallerFilmOpened = await opensFilm({ 'Other B': films['Other B'] }, { 'Other B.mkv': 9000, 'Film A.mkv': 2000 })
// Its name was taken for another show's, and another file's for this film: what plays is what was downloaded.
const takenForAnother = await opensFilm({ 'Film A': films['Other B'], 'Third C': films['Film A'] }, { 'Film A.mkv': 2000, 'Third C.mkv': 9000 })
ok('A film starts itself and not an extra with a number in its name, until the viewer opens the extra; a bigger film of another name is not it', () => {
  assert.deepEqual(filmOpened, ['Film A.mkv', 'Film A.mkv'])
  assert.equal(extraOpened[0], 'Film A.mkv')
  assert.notEqual(extraOpened[1], 'Film A.mkv')
  assert.deepEqual(smallerFilmOpened, ['Film A.mkv', 'Film A.mkv'])
  assert.equal(takenForAnother[0], 'Film A.mkv')
})
// Play on an episode whose file is in a Library folder.
const playButton = readFileSync(new URL('../common/modals/torrent/TorrentModal.svelte', import.meta.url), 'utf8').match(/export (function playAnime[\s\S]*?\r?\n  })\r?\n/)[1]
const pressPlay = async ({ isListed = true, opens = true, isOn = true, args = [] } = {}) => {
  const did = []
  const parts = {
    SUPPORTS: {}, tvCastBrowseMode: {}, onlineTvDevices: {}, nowPlaying: { value: null }, currentFiles: {}, findInCurrent: () => false, tryPlayRemoteEpisode: () => false,
    page: {}, modal: { open: () => did.push('releases') }, settings: { value: { rssAutofile: isOn } },
    libraryHasEpisode: () => isListed, playSavedEpisode: async ({ episode }) => { did.push(`file of ${episode}`); return opens }
  }
  new Function(...Object.keys(parts), `${playButton}; return playAnime`)(...Object.values(parts))({ id: 7 }, 3, ...args)
  await settleFiles()
  return did
}
const pressed = [await pressPlay(), await pressPlay({ opens: false }), await pressPlay({ isListed: false }), await pressPlay({ isOn: false }), await pressPlay({ args: [true] }), await pressPlay({ args: [false, { choose: true }] })]
ok('Play starts the saved file of an episode, and opens the releases without one, when it is gone, or when the viewer came to choose', () => {
  assert.deepEqual(pressed, [['file of 3'], ['file of 3', 'releases'], ['releases'], ['releases'], ['releases'], ['releases']])
})
const playerPage = readFileSync(new URL('../common/routes/player/PlayerPage.svelte', import.meta.url), 'utf8')
const beside = new Function('videos', 'isUnplacedSpecial', `${playerPage.match(/function fileBeside \([\s\S]*?\r?\n  }/)[0]}; return fileBeside`)
const unplaced = { media: { isSpecial: true } }
const [one, two] = [{ media: {} }, { media: {} }]
ok('The next and the last episode pass over specials nobody has placed', () => {
  const next = beside([unplaced, one, unplaced, two, unplaced], isUnplacedSpecial)
  assert.deepEqual([next(one, 1) === two, next(two, 1), next(two, -1) === one, next(one, -1)], [true, undefined, true, undefined])
  // A pack of specials alone: the viewer's own Next goes through them, the app's does not.
  const specials = [1, 2].map(() => ({ media: { isSpecial: true } }))
  const among = beside(specials, isUnplacedSpecial)
  assert.deepEqual([among(specials[0], 1) === specials[1], among(specials[1], -1) === specials[0], among(specials[1], 1), among(specials[0], 1, true)], [true, true, undefined, undefined])
})

// A download's file the viewer set in the File Manager and in the Library: the newer word stands.
const setTwice = async ({ lockedAt, libraryAt, givenBack = 0, locked = true }) => {
  const path = 'D:\\Anime\\Tale - 03.mkv'
  const opens = openHandler({ Tale: { id: 31, title: { romaji: 'Tale' } }, B: { id: 32, title: { romaji: 'B' } }, C: { id: 33, title: { romaji: 'C' } } }, {
    libraryMatch, playerMedia, withFolderSeason, seasonFolderNumbers, givenBackAt: () => givenBack, forgetFile: (_, fileHash) => opens.saved.delete(fileHash),
    libraryDiskMap: { value: { [path]: { mediaId: 33, episode: 7, mtime: 1, size: 5, ...(libraryAt ? { byViewer: true, at: libraryAt } : {}) } } }
  })
  opens.saved.set('Tale - 03.mkv', { mediaId: 32, episode: 1, locked, updatedAt: lockedAt, parseObject: {} })
  opens.nowPlaying.set({ torrent: true })
  await opens.handleFiles(filesNamed('Tale - 03.mkv').map((file) => ({ ...file, size: 5, localPath: path })))
  return `${opens.nowPlaying.value.media?.id}:${opens.nowPlaying.value.episode}, kept ${opens.saved.get('Tale - 03.mkv')?.mediaId}`
}
const wordInLibrary = await setTwice({ lockedAt: 10, libraryAt: 20 })
const wordInPlayer = await setTwice({ lockedAt: 30, libraryAt: 20 })
const wordTakenBack = await setTwice({ lockedAt: 10, givenBack: 20 })
const wordOverAName = await setTwice({ lockedAt: 30, libraryAt: 20, locked: false })
const wordAfterwards = await setTwice({ lockedAt: 30, givenBack: 20 })
ok('The viewer\'s newest word on a file stands wherever it was given, and "Match automatically again" takes an older one back', () => {
  assert.deepEqual([wordInLibrary, wordInPlayer, wordTakenBack, wordAfterwards], ['33:7, kept 33', '32:1, kept 32', '31:3, kept 31', '32:1, kept 32'])
  assert.equal(wordOverAName, '33:7, kept 33', 'the Library\'s word is the download\'s too, where only its name was read')
})

const plainNumbers = openHandler({ 'Show Name': { id: 9, title: { romaji: 'Show Name' } } })
plainNumbers.saved.set('Show Name - 11.mkv', { mediaId: 9, episode: 11, parseObject: {} })
plainNumbers.nowPlaying.set({ torrent: true })
const numbered = filesNamed('Show Name - 1.mkv', 'Show Name - 2.mkv', 'Show Name - 10.mkv', 'Show Name - 11.mkv', 'Show Name - 12.mkv')
await plainNumbers.handleFiles(numbered)
ok('Episodes 10 to 12 of a pack without leading zeros are not episode 1', () => {
  assert.deepEqual(Object.fromEntries(numbered.map((file) => [file.name, file.media.episode])), {
    'Show Name - 1.mkv': 1, 'Show Name - 2.mkv': 2, 'Show Name - 10.mkv': 10, 'Show Name - 11.mkv': 11, 'Show Name - 12.mkv': 12
  })
})

// What the files of an open release were found to be earlier is kept with them.
const openKnown = async (show, known, episode) => {
  const release = openHandler({ [show.title.romaji]: show })
  for (const [name, episode, episode_number] of known) release.saved.set(name, { mediaId: show.id, episode, parseObject: { file_name: name, episode_number } })
  release.nowPlaying.set({ media: show, episode, torrent: true })
  await release.handleFiles(filesNamed(...known.map(([name]) => name)))
  await settleFiles()
  return release
}
const partTwo = { id: 142838, episodes: 13, title: { romaji: 'Spy Part 2' } }
const continued = await openKnown(partTwo, Array.from({ length: 13 }, (_, i) => [`Spy - ${i + 13}.mkv`, i + 1, String(i + 13)]), 1)
continued.findInCurrent({ media: partTwo, episode: 13 })
await settleFiles()
ok('A later season numbered on from the first: episode 13 is the file named 25, not the one named 13', () => {
  assert.deepEqual(continued.opened, ['Spy - 13.mkv', 'Spy - 25.mkv'])
})

const paired = { id: 77, episodes: 6, duration: 24, title: { romaji: 'Pairs' } }
const pairs = await openKnown(paired, [['Pairs - 05-06.mkv', '5 ~ 6', ['05', '06']], ['Pairs - 01-02.mkv', '1 ~ 2', ['01', '02']], ['Pairs - 03-04.mkv', '3 ~ 4', ['03', '04']]], 4)
const pairPlaying = pairs.nowPlaying.value
pairs.findInCurrent({ media: paired, episode: 6 })
await settleFiles()
ok('A file named for two episodes is both: it counts to the second, and Next goes past it', () => {
  assert.deepEqual(pairs.opened, ['Pairs - 03-04.mkv', 'Pairs - 05-06.mkv'])
  assert.equal(pairPlaying.episode, 3)
  assert.deepEqual(pairPlaying.episodeRange, { first: 3, last: 4 })
  assert.equal(lastEpisodePlaying(pairPlaying) + 1, 5)
  assert.equal(isAbout(pairPlaying, { media: { media: paired, episode: '3 ~ 4' } }), true)
  assert.equal(lastEpisodePlaying(sure), 2, 'a range only guessed from the length is no such file')
})

// Another show is started while the files of the one before are still being named.
const startsAnotherMeanwhile = async (first, name) => {
  let goOn
  const waits = new Promise((resolve) => { goOn = resolve })
  const both = openHandler(films, { beforeNames: async (names) => { if (names[0] === name) await waits } })
  both.nowPlaying.set(first)
  const late = both.handleFiles(filesNamed(name))
  both.nowPlaying.set({ media: films['Other B'], episode: 1, torrent: true })
  await both.handleFiles(filesNamed('Other B.mkv'))
  goOn()
  await late
  return both
}
const namedLate = await startsAnotherMeanwhile({ media: films['Film A'], episode: 1, torrent: true }, 'Film A.mkv')
const unnamedLate = await startsAnotherMeanwhile({ media: films['Film A'], episode: 1, torrent: true }, '01.mkv')
const pastedLate = await startsAnotherMeanwhile({ torrent: true }, '01.mkv')
ok('Files named only after another show was started are never kept as that other show', () => {
  assert.equal(namedLate.saved.get('Film A.mkv').mediaId, 1)
  assert.equal(unnamedLate.saved.get('01.mkv').mediaId, 1, 'it was played for Film A, and stays that')
  assert.notEqual(pastedLate.saved.get('01.mkv')?.mediaId, 2)
  for (const one of [namedLate, unnamedLate, pastedLate]) {
    assert.equal(one.saved.get('Other B.mkv').mediaId, 2)
    assert.deepEqual(one.opened, ['Other B.mkv'])
    assert.equal(one.nowPlaying.value.media.id, 2)
  }
})

// An external player is told of the file while it is being opened, the built-in one only once it has loaded it.
const titled = { malEpisode: async () => ({ title: 'The Looked-Up Title' }), episodeTitle: ({ mal }) => mal?.title || null }
const alpha = { 'Show Alpha': { id: 4, idMal: 40, title: { romaji: 'Show Alpha' } } }
for (const later of [false, true]) {
  const player = openHandler(alpha, { ...titled, onOpen: (file) => later ? setTimeout(() => player.handleCurrent({ detail: file })) : player.handleCurrent({ detail: file }) })
  player.nowPlaying.set({ torrent: true })
  await player.handleFiles(filesNamed('Show Alpha - 2.mkv'))
  await settleFiles()
  ok(`The episode's title is looked up for the file that opens first (${later ? 'built-in' : 'external'} player)`, () => {
    assert.equal(player.nowPlaying.value.episode, 2)
    assert.equal(player.nowPlaying.value.episodeTitle, 'The Looked-Up Title')
  })
}
delete globalThis.__opened

// The length of a file is told while the title of the one before it is still shown.
await player.handleMedia({ media: { id: 7, episodes: 12, duration: 24 }, episode: 1, parseObject: { file_name: 'x' } })
const nextFile = { infoHash: 'a', media: { media: { id: 7, episodes: 12, duration: 24 }, episode: 2, parseObject: { file_name: 'y' } } }
await player.handleRanged({ detail: { current: nextFile, duration: 2 * 24 * 60 } })
ok('A long file is never taken for the episodes of the file before it', () => assert.equal(nextFile.media.episodeRange, undefined))

const { chapterJumpIndex } = await import('../common/modules/player/chapters.js')
ok('A jump to the next chapter never goes back: in the last one there is none', () => {
  const starts = [0, 90, 600, 1300]
  assert.deepEqual([[0, 1], [95, 1], [1300, 1], [1390, 1], [1390, -1], [1301, -1], [1, -1], [300, -1]].map(([now, by]) => chapterJumpIndex(starts, now, by)), [1, 2, -1, -1, 3, 2, 0, 1])
})

mpvCalls.length = 0
await new MpvAdapterBase().load({ url: 'http://127.0.0.1/next.mkv' })
ok('The second subtitle of one video is not shown in the next: mpv keeps it unless told', () => {
  const calls = mpvCalls.map((call) => call.join(' '))
  assert.ok(calls.includes('secondary-sid no') && calls.indexOf('secondary-sid no') < calls.indexOf('load'), calls.join(', '))
})

const { settings } = await import('@/modules/settings.js')
const realFetch = globalThis.fetch
globalThis.fetch = async () => ({ ok: true, json: async () => ({ results: [{ skipType: 'op', episodeLength: 1400, interval: { startTime: 100, endTime: 190 } }] }) })
const openingFrom = async (source) => {
  settings.value.playerChapterSkip = source
  const ch = new Chapters()
  ch.setEmbedded([{ start: 0, end: 60_000, text: 'Intro' }, { start: 60_000, end: 150_000, text: 'Opening' }, { start: 150_000, end: 1_300_000, text: 'Part A' }, { start: 1_300_000, end: 1_400_000, text: 'Ending' }])
  await ch.load({ media: { media: { idMal: 1 }, episode: 1 } }, 1400)
  const at = (sec) => { const chapter = ch.findChapter(sec); return chapter && ch.isChapterSkippable(chapter) }
  return [at(70), at(170), at(1350)]
}
const fromFile = await openingFrom('embedded')
const fromAniSkip = await openingFrom('aniskip')
settings.value.playerChapterSkip = 'embedded'
globalThis.fetch = realFetch
ok('"Chapter source" decides whose opening is skipped; what that one lacks comes from the other', () => {
  assert.deepEqual(fromFile, ['Opening', null, 'Ending'])
  assert.deepEqual(fromAniSkip, [null, 'Opening', 'Ending'])
})

// Several episodes in one file, and a service that does not answer.
const skipTimes = (episodeLength, startTime, skipType = 'op') => ({ skipType, episodeLength, interval: { startTime, endTime: startTime + 20 } })
const answers = async (ask, media, duration, opts) => {
  globalThis.fetch = async (url) => { const results = ask(Number(url.split('/').at(-2))); return results ? { ok: true, status: 200, json: async () => ({ results }) } : { ok: false, status: 503 } }
  const ch = new Chapters(opts)
  let shown = []
  ch.subscribe((list) => { shown = list })
  await ch.load({ media }, duration)
  return { ch, openings: () => shown.filter(({ text }) => text === 'OP').map(({ start }) => start / 1000) }
}
const short = (idMal, episode, more = {}) => ({ media: { idMal }, episode, ...more })
const unknownFile = await answers(() => [skipTimes(300, 5)], short(501, 6), 1500)
const longerCut = await answers(() => [skipTimes(1400, 100)], short(502, 1), 1410)
const joinedFive = await answers((n) => [skipTimes(300, n)], short(503, 7, { seasonalRuntimeVerified: true, episodeRange: { first: 6, last: 10 } }), 1500)
const namedTwo = await answers(() => [skipTimes(1400, 100)], short(504, '3 ~ 4'), 2801)
const unequal = await answers(() => [skipTimes(1400, 100)], short(505, '3 ~ 4'), 2900)
const oneMissing = await answers((n) => n === 4 ? [] : [skipTimes(1400, 100)], short(506, '3 ~ 4'), 2800)
ok('Skip times in a file of several episodes are each at its own episode, or not there', () => {
  assert.deepEqual(unknownFile.openings(), [])
  assert.deepEqual(longerCut.openings(), [110])
  assert.deepEqual(joinedFive.openings(), [6, 307, 608, 909, 1210])
  assert.deepEqual(namedTwo.openings(), [100, 1500])
  assert.deepEqual(unequal.openings(), [])
  assert.deepEqual(oneMissing.openings(), [])
})
let asks = 0
const dropsFirst = (times) => () => ++asks > times ? [skipTimes(1400, 100), skipTimes(1400, 1300, 'ed'), skipTimes(1400, 0, 'recap')] : null
const waits = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const shortDrop = await answers(dropsFirst(2), short(601, 1), 1400, { retryPauses: [5, 5] })
const atFirst = shortDrop.openings()
await waits(60)
const afterDrop = shortDrop.openings()
asks = 0
const online = new EventTarget()
globalThis.addEventListener = online.addEventListener.bind(online)
globalThis.removeEventListener = online.removeEventListener.bind(online)
const longDrop = await answers(dropsFirst(2), short(602, 1), 1400, { retryPauses: [5] })
await waits(60)
const stillAway = [asks, longDrop.openings()]
online.dispatchEvent(new Event('online'))
await waits(20)
const backAgain = longDrop.openings()
asks = 0
const closed = await answers(dropsFirst(99), short(603, 1), 1400, { retryPauses: [5, 5] })
closed.ch.destroy()
await waits(40)
online.dispatchEvent(new Event('online'))
await waits(20)
delete globalThis.addEventListener
delete globalThis.removeEventListener
globalThis.fetch = realFetch
ok('Skip times are asked for again after a drop and when the connection is back, never for a file that was closed', () => {
  assert.deepEqual([atFirst, afterDrop], [[], [100]])
  assert.deepEqual(stillAway, [2, []])
  assert.deepEqual(backAgain, [100])
  assert.equal(asks, 1)
})

// The page's own code for "Start Sequel", run with its helpers stood in.
const pageSource = playerSource()
const sequelCode = pageSource.match(/ {2}async function startNextSequel \(\) \{[\s\S]*?\n {2}\}/)[0]
const startsSequel = async (meanwhile) => {
  const played = []
  const at = { current: { name: 'last.mkv' }, media: { media: { id: 1 }, episode: 12 }, $page: 'player', ratingClosed: false, modal: { length: 0 } }
  const names = ['nextSequelMedia', 'seriesRateStars', 'seriesRateSaving', 'sequelStarting', 'Helper', 'page', '$mediaCache', 'anilistClient', 'tryPlayRemoteEpisode', 'playAnime', 'saveSeriesRating', 'close']
  const run = new Function('at', ...names, `with (at) { return (${sequelCode.trim()})() }`)
  await run(at, { id: 2 }, 8, false, false, { keepsList: () => true }, { PLAYER: 'player' }, { 2: { id: 2 } }, {}, () => false, (show) => played.push(show.id), async () => meanwhile(at), () => {})
  return played
}
const sequelRuns = []
for (const meanwhile of [() => {}, (at) => { at.current = { name: 'other.mkv' } }, (at) => { at.media = { media: { id: 9 }, episode: 1 } }, (at) => { at.$page = 'home' }, (at) => { at.modal.length = 1 }, (at) => { at.ratingClosed = true }]) sequelRuns.push(await startsSequel(meanwhile))
ok('"Start Sequel" gives way to what was opened while the rating was being saved', () => assert.deepEqual(sequelRuns, [[2], [], [], [], [], []]))

// A lobby made while its host is paused mid-episode: where that is, is told once, and not before it can be.
const announceCode = ['tellLobbyRate', 'lobbyAnnounceFile'].map((name) => pageSource.match(new RegExp(` {2}function ${name} \\(\\) \\{[\\s\\S]*?\\n {2}\\}`))[0]).join('\n')
const lobbyTold = (isHost) => {
  const told = []
  const client = { isHost, setLocalFile () {}, playerStateChanged: ({ time, paused }) => told.push([time, paused]) }
  const current = { infoHash: 'a', name: 'e.mkv' }
  const at = { boundLobbyClient: client, lobbyPlaceTold: null, lobbyState: { value: client }, current, metadataLoadedFor: current, src: 'x', engine: { ready: true, duration: 1400 }, paused: true, playbackRate: 1, isSeeking: true, loadedTorrent: {}, media: {}, tellLobbyFile () {}, lobbyFile () {}, getEffectiveTime: () => 312.4, hasPendingLocalSeek: () => at.isSeeking }
  const announce = new Function('at', `with (at) { ${announceCode}; return lobbyAnnounceFile }`)(at)
  announce()
  const early = told.length
  at.isSeeking = false
  announce()
  announce()
  return [early, told]
}
ok('A new lobby is told where its paused host is', () => {
  assert.deepEqual(lobbyTold(true), [0, [[312.4, true]]])
  assert.deepEqual(lobbyTold(false), [0, []])
})

// An episode watched in an outside player: the next one follows, whether or not episodes are marked watched by themselves.
const completionCode = pageSource.match(/ {2}function checkCompletionByTime \(currentTime, safeduration\) \{[\s\S]*?\n {2}\}/)[0]
const watchedOutside = (playerAutocomplete, externalPlayback, times) => {
  const done = []
  const at = { media: { media: { id: 1 }, episode: 3 }, current: {}, completed: false, externalDone: false, externalPlayerReady: true, offlineThresholdHandled: true, externalPlayback, $settings: { playerAutocomplete }, engine: { ready: true } }
  const names = ['completionThreshold', 'isAbout', 'isValidNumber', 'debug', 'Helper', 'tryPlayNext']
  const run = new Function('at', ...names, `with (at) { return ${completionCode.trim()} }`)(at, () => 0.7, () => true, Number.isFinite, () => {}, { updateEntry: () => done.push('marked') }, () => done.push('next'))
  for (const time of times) run(time, 100)
  return done
}
ok('After an outside player the next episode follows once, also with "Auto-complete episodes" off', () => {
  assert.deepEqual(watchedOutside(true, true, [90, 95]), ['marked', 'next'])
  assert.deepEqual(watchedOutside(false, true, [90, 95]), ['next'])
  assert.deepEqual(watchedOutside(false, true, [20]), [])
  assert.deepEqual(watchedOutside(true, false, [90, 95]), ['marked'])
})

// The page's own ways to the next episode, with the real chapters: [watched, moved on, told to other devices as paused].
const { isPlayedOut, isAsGoodAsOver } = await import('../common/modules/remoteServer/handoffCard.js')
const nextCode = ['skip \\(isAuto = false\\)', 'markWatchedInEnding \\(\\)', 'playNext \\(fromAutoSkip = false, byItself = false\\)', 'triggerUpNext \\(seconds = 10[^\\n]*\\)', 'clearUpNext \\(\\)', 'cancelUpNext \\(\\)', 'selectDrawerEpisode \\(item\\)', 'isOverForOthers \\(\\)', 'emitPlaybackHandoff \\(isPaused[^\\n]*\\)'].map((head) => pageSource.match(new RegExp(` {2}function ${head} \\{[\\s\\S]*?\\r?\\n {2}\\}`))[0]).join('\n')
const inEpisode = (time, { length = 1420, ending = length - 90, upNextDismissed = false } = {}) => {
  const seen = { marked: 0, next: 0, told: null, tick: null }
  const chapters = new Chapters()
  chapters.setEmbedded(ending ? [{ start: 0, end: ending * 1000, text: 'Episode' }, { start: ending * 1000, end: length * 1000, text: 'Ending' }] : [])
  const current = {}
  const settings = { value: { playerAutoplay: true } }
  const media = { media: { id: 1 }, episode: 3 }
  const at = { chapters, current, settings, $settings: settings.value, media, safeduration: length, currentTime: time, upNextDismissed, stayedFrom: null, upNextVisible: false, upNextManual: false, upNextTimer: null, upNextShownAt: 0, upNextCountdown: 10, upNextTotal: 10, upNextSeekGuardUntil: 0, sleepTimerMode: 'off', hasNext: true, goesOnByItself: true, syncplayActive: false, lobbyActive: false, lobbyState: {}, externalPlayback: false, paused: false, currentSkippable: 'Ending', SUPPORTS: {}, engine: {}, lastHandoffPublishSig: '', lastHandoffPublishAt: 0 }
  const names = { isPlayedOut, isAsGoodAsOver, isAbout: () => true, getEffectiveTime: () => at.currentTime, lastEpisodePlaying, fileBeside: () => undefined, seekTo: (to) => { at.currentTime = to }, checkCompletionByTime: () => { seen.marked++ }, playAnime: () => { seen.next++ }, tryPlayRemoteEpisode: () => false, pickFile () {}, closeEpisodeDrawer () {}, publishPlaybackHandoff: async ({ mediaId }) => { seen.told = mediaId }, setInterval: (run) => { seen.tick = run; return {} }, clearInterval: () => { seen.tick = null }, takePlayTurn () {}, getMediaMaxEp: () => 12 }
  const page = new Function('at', ...Object.keys(names), `with (at) { ${nextCode}; return { skip, playNext, cancelUpNext, selectDrawerEpisode, emitPlaybackHandoff } }`)(at, ...Object.values(names))
  return { page, seen, back: (to) => { at.currentTime = to }, wait: (seconds) => { for (let i = 0; i < seconds; i++) { at.currentTime++; seen.tick?.() } } }
}
ok('Going on to the next episode in the ending marks this one watched, in the middle it does not', () => {
  const after = (time, act, o) => { const one = inEpisode(time, o); act(one); return [one.seen.marked > 0, one.seen.next] }
  const skipAndWait = ({ page, wait }) => { page.skip(); wait(5) }
  assert.deepEqual(after(1331, skipAndWait), [true, 1], '"Skip Ending", then its countdown')
  assert.deepEqual(after(241, skipAndWait, { length: 300, ending: 240 }), [true, 1], 'a short episode')
  assert.deepEqual(after(1331, ({ page }) => { page.skip(); page.playNext() }), [true, 1], '"Play Now"')
  assert.deepEqual(after(1340, ({ page }) => page.playNext(false)), [true, 1], 'the Next button')
  assert.deepEqual(after(1340, ({ page }) => page.selectDrawerEpisode({ ep: 4 })), [true, 1], 'the episode list')
  assert.deepEqual(after(1340, ({ page }) => page.selectDrawerEpisode({ ep: 7 })), [false, 1], 'another episode')
  assert.deepEqual(after(1410, ({ page }) => page.playNext(false), { ending: 0 }), [true, 1], 'no chapters: its last seconds')
  assert.deepEqual(after(700, ({ page }) => page.playNext(false)), [false, 1])
  assert.deepEqual(after(1300, ({ page }) => page.playNext(false)), [false, 1], 'just before the ending')
  assert.deepEqual(after(1331, ({ page, wait }) => { page.skip(); page.cancelUpNext(); wait(20) }), [false, 0], '"Stay"')
  assert.deepEqual(after(1331, ({ page, wait }) => { page.skip(); page.cancelUpNext(); wait(2); page.playNext(false) }), [true, 1], '"Stay", and on to the next one later')
  assert.deepEqual(after(1331, ({ page, back }) => { page.skip(); page.cancelUpNext(); back(600); page.playNext(false) }), [false, 1], '"Stay", and far back into the episode')
})
ok('An episode at its end or stopped in its ending is taken back from the other devices', () => {
  const told = (time, isPaused, o) => { const one = inEpisode(time, o); one.page.emitPlaybackHandoff(isPaused); return one.seen.told }
  assert.deepEqual([told(1420, true), told(1325, true, { ending: 1320 }), told(700, true), told(1325, false, { ending: 1320 })], [0, 0, 1, 1])
})
ok('Only the ending is left: also with a preview after it, not with a scene after it', () => {
  const left = (time, ...more) => {
    const chapters = new Chapters()
    chapters.setEmbedded([{ start: 0, end: 1200_000, text: 'Episode' }, { start: 1200_000, end: 1290_000, text: 'Ending' }, ...more])
    return chapters.isOnlyEndingLeft(time, 1420)
  }
  assert.equal(left(1210, { start: 1290_000, end: 1420_000, text: 'Preview' }), true)
  assert.equal(left(1210, { start: 1290_000, end: 1420_000, text: 'Part C' }), false)
  assert.equal(left(1100, { start: 1290_000, end: 1420_000, text: 'Preview' }), false)
})

ok('A position counts only for the episode of the file it is in, while the next one is still looked up too', () => {
  const show = { id: 1 }
  const first = { media: { media: show, episode: 4 } }
  const second = { media: { media: { id: 1 }, parseObject: { episode_number: '05' } } }
  const shown = { media: show, episode: 4, zeroEpisode: false }
  assert.equal(isAbout(shown, first), true)
  assert.equal(isAbout(shown, second), false, 'the next file runs, the last one is still shown')
  assert.equal(isAbout({ ...shown, episode: 5 }, second), true)
  assert.equal(isAbout({ ...shown, episode: 5 }, first), false, 'the next one is shown already, the last file still runs')
  assert.equal(isAbout(shown, { media: { media: { id: 2 }, episode: 4 } }), false)
  assert.equal(isAbout(shown, { name: 'unknown.mkv' }), false)
  assert.equal(isAbout({ media: show, episode: null }, { media: { media: show } }), true, 'a film without a number')
  assert.deepEqual([playedEpisode({ parseObject: {} }, true), playedEpisode({ episode: 3 }, true), playedEpisode({ parseObject: { episode_number: 0 } })], [0, 3, 0])
})

const { seriesRatingChange } = await import('../common/modules/player/seriesRating.js')
ok('The rating at the end of a series sends only what it changes', () => {
  const media = { id: 7, idMal: 70 }
  const entry = { status: 'COMPLETED', repeat: 2, score: 8, startedAt: { year: 2020, month: 1, day: 2 }, completedAt: { year: 2020, month: 3, day: 4 } }
  const change = (basis, score) => seriesRatingChange({ media, finalEpisode: 12, basis: { known: true, entry: null, dates: {}, ...basis }, score })
  const base = { id: 7, idMal: 70, status: 'COMPLETED', episode: 12 }
  assert.deepEqual(change({ entry }, 90), { ...base, score: 90 })
  assert.deepEqual(change({ entry }, null), base, 'no rating given: the list keeps its own')
  assert.deepEqual(change({ entry: { ...entry, status: 'REPEATING' } }, null), { ...base, repeat: 3 })
  assert.deepEqual(change({ known: false, entry: { ...entry, status: 'REPEATING' } }, null), base, 'a held count can be older than the account\'s')
  const completedAt = { year: 2027, month: 1, day: 1 }
  assert.deepEqual(change({ dates: { completedAt } }, null), { ...base, completedAt })
})

console.log(`playback-user-path selftest: ${passed} passed`)
