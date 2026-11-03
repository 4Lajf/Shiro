// Viewing-factor rows (owner 2026-11-02): detectors, the score rows, weight 0 turns each off, and the cap that keeps them
// below one source step (Blu-ray over WEB) and below the group standing.
import assert from 'node:assert/strict'
import {
  isUncensoredRelease, markUncensoredSources, isHardsubRelease, subtitleLanguages, carriesViewerSubtitles, isDubOnlyRelease,
  mediainfoHasChapters, releaseHasChapters
} from './viewingFactors.js'
import { formatScoreBreakdown, VIEWING_FACTOR_CAP, DEFAULT_ADVANCED_WEIGHTS } from './sortEngine.js'
import { compareModalCandidates } from './modalCompare.js'

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok  ${name}`) }
const row = (group, title, extra = {}) => ({ title, parseObject: { release_group: group }, seeders: 30, ...extra })
const labels = (r, settings = {}, weights = null) =>
  formatScoreBreakdown(r, { settings, ...(weights ? { sortEngine: { mode: 'advanced', weights } } : {}) }).rows.map((x) => x.label)

ok('uncensored: the tag, and a disc release of a show whose pool shows a censored broadcast', () => {
  for (const t of ['[Group] Show - 01 (1080p) [Uncensored]', 'Show S01 1080p UNCEN WEB-DL', '[G] Show 無修正 01']) assert.ok(isUncensoredRelease(t), t)
  for (const t of ['[G] Show - 01 (TV Censored)', '[G] Uncut Gems', '[G] Show - 01']) assert.ok(!isUncensoredRelease(t), t)
  const pool = markUncensoredSources([
    row('A', '[A] Show - 01 (1080p) [Uncensored]'),
    row('B', '[B] Show (BD 1080p x265 10bit)'),
    row('C', '[C] Show - 01 (WEB 1080p)'),
    row('D', '[D] Show (BD 1080p) [Censored]')
  ])
  assert.deepEqual(pool.map((r) => r.uncensoredSource), [false, true, false, false])
  assert.ok(labels(pool[1]).includes('Uncensored'))
  assert.ok(!markUncensoredSources([row('B', '[B] Show (BD 1080p)')])[0].uncensoredSource, 'no censored broadcast in the pool')
})

ok('hardsub: the name, or a source that only ships burnt-in subtitles; B-Global is soft', () => {
  for (const t of ['[G] Show - 01 [HardSub] [1080p]', '[G] Show - 01 (Baha 1920x1080 AVC AAC MP4)', '[G] Show - 01 [Muse Asia][720p]', '[G] Show - 01 [YouTube]', '[G] 番剧 01 [内嵌]']) {
    assert.ok(isHardsubRelease(t), t)
  }
  for (const t of ['[ToonsHub] Show E01 1080p B-Global WEB-DL AAC2.0 H.264', '[G] Show - 01 (Bilibili Global)', '[G] Show - 01 [HardSub + SoftSub]', '[SubsPlease] Show - 01 (1080p)',
    // Archive names the first detector misread (hand-check of 1,879 hits on 645,888 Anime Tosho names, 2026-11-03).
    '[HorribleSubs] Shingeki no Bahamut - Virgin Soul - 22 [480p].mkv', '[Heroine] Saijaku Muhai no Bahamut - 09 [EC5F47BC].mkv',
    '[?] Pop Team Epic - 01 [1080p][HARDCODED][SOFTSUBBED][01B16A55].mkv', '[TakaNishi] Bofuri (Muse Subs) S2 - 02 [2160p][8F4062C9].mkv', '[aharta] Douluo Dalu [without hardsub][1-204][1080P]']) {
    assert.ok(!isHardsubRelease(t), t)
  }
})

ok('subtitle languages: words, scene codes, lists; two-letter codes only inside a language list', () => {
  const langs = (t) => [...subtitleLanguages(t).codes].sort()
  assert.deepEqual(langs('[Erai-raws] Show - 01 [1080p][ENG][POR-BR][SPA-LA][SPA][ARA][FRE][GER][ITA][RUS]'), ['ara', 'eng', 'fre', 'ger', 'ita', 'por', 'rus', 'spa'])
  assert.deepEqual(langs('[zza] Show - S01 [1080p.x265][multisubs:eng,ara,fre,ger,ita,por,rus,spa]'), ['ara', 'eng', 'fre', 'ger', 'ita', 'por', 'rus', 'spa'])
  assert.deepEqual(langs('[G] Show [JP, PT-BR, EN, ES]'), ['eng', 'por', 'spa'])
  assert.deepEqual(langs('[G] Show - 01 [IT]'), [], 'a lone two-letter bracket is not a list')
  assert.deepEqual(langs('[Yameii] Show - 01 [English Dub] [CR WEB-DL 1080p]'), [], 'an English dub is audio, not subtitles')
  assert.ok(subtitleLanguages('[Erai-raws] Show - 01 [1080p CR WEB-DL AVC AAC][MultiSub][ABCD1234]').multi)
})

ok('subtitle row: non-English viewers only; their language, or multi-sub', () => {
  const erai = row('Erai-raws', '[Erai-raws] Show - 01 [1080p CR WEB-DL AVC AAC][MultiSub][ABCD1234]')
  const sp = row('SubsPlease', '[SubsPlease] Show - 01 (1080p) [ABCD1234].mkv')
  assert.ok(carriesViewerSubtitles(erai.title, 'por'))
  assert.ok(!carriesViewerSubtitles(erai.title, 'eng'), 'English viewers: every English release carries it')
  assert.ok(!carriesViewerSubtitles(sp.title, 'por'))
  assert.ok(!carriesViewerSubtitles('[G] Show [Multi-Subs: eng, spa]', 'pol'), 'a multi-sub list that leaves the language out')
  // The detector stays; the score has no Subtitles row (owner 2026-11-03: "nah dont do that").
  assert.ok(!labels(erai, { subtitleLanguage: 'por' }).includes('Subtitles'))
})

ok('dub only: an English dub with no Japanese track, unless the viewer wants dubbed audio', () => {
  const dub = row('Yameii', '[Yameii] Show - 01 [English Dub] [CR WEB-DL 1080p] [ABCD1234]')
  assert.ok(isDubOnlyRelease(dub.title))
  for (const t of ['Assassination Classroom S2 - 02 [English Dubbed] [1080p]', '[Pn8] Show S03E10 [Simuldub] [720p][8bit] [Dub]', '[Golumpa] Show - 03 [CR-Dub 720p x264 AAC]']) {
    assert.ok(isDubOnlyRelease(t), t)
  }
  for (const t of ['[GuodongSubs][The Outcast][Season1][Chinese Dub][English][EP1-12]', '[G] Show [Dual Audio] [BD 1080p]', '[G] Show (English Dub + Japanese) 1080p', '[G] Show [Multi Audio][1080p]', '[SubsPlease] Show - 01 (1080p)']) {
    assert.ok(!isDubOnlyRelease(t), t)
  }
  assert.ok(labels(dub).includes('Dub only'))
  assert.ok(!labels(dub, { audioLanguage: 'eng' }).includes('Dub only'))
})

ok('chapters: a MediaInfo Menu section with timestamps, on a carried file record or a precomputed flag', () => {
  const mi = 'General\nDuration : 23 min 40 s\n\nVideo\nFormat : AVC\n\nMenu\n00:00:00.000 : en:Prologue\n00:01:30.000 : en:Opening\n00:22:10.000 : en:Ending\n'
  assert.ok(mediainfoHasChapters(mi))
  assert.ok(!mediainfoHasChapters('General\nDuration : 23mn 54s\n\nVideo\nFormat : AVC\n'))
  assert.ok(releaseHasChapters({ files: [{ info: { mediainfo: mi } }] }))
  assert.ok(releaseHasChapters({ chapters: true }))
  assert.ok(!releaseHasChapters({ title: 'x' }), 'unknown is no')
})

ok('each row is off at weight 0', () => {
  const r = row('A', '[A] Show - 01 [HardSub] [Uncensored]', { chapters: true })
  for (const [label, key] of [['Uncensored', 'uncensored'], ['Hardsub', 'hardsub'], ['Chapters', 'chapters']]) {
    assert.ok(labels(r, {}, { [key]: key === 'chapters' ? 8 : DEFAULT_ADVANCED_WEIGHTS[key] }).includes(label), label)
    assert.ok(!labels(r, {}, { [key]: 0 }).includes(label), `${key}: 0`)
  }
  // Chapters are off by default (owner 2026-11-03: no reliable source yet); the detector stays for a weight the viewer sets.
  assert.equal(DEFAULT_ADVANCED_WEIGHTS.chapters, 0)
  assert.ok(!labels(r).includes('Chapters'))
  assert.equal(DEFAULT_ADVANCED_WEIGHTS.subtitleLanguage, undefined)
  for (const key of ['uncensored', 'chapters', 'hardsub', 'dubOnly']) {
    assert.ok(Math.abs(DEFAULT_ADVANCED_WEIGHTS[key]) <= 30, `${key} stays under one source step`)
  }
})

ok('subtitle lists are not dubs; no Subtitles row; the bare ENG audio field is a dub', () => {
  // FunArts states its subtitle languages: `[ESP-ENG 1080p]` is two subtitle tracks, not an English dub (owner 2026-11-03).
  assert.ok(!isDubOnlyRelease('[FunArts] Show - 01 [ESP-ENG 1080p]'))
  assert.ok(!isDubOnlyRelease('[FunArts] Show - 01 [ESP-ENG][1080p]'))
  // No Subtitles row at all, however the name says multi-sub.
  const r = row('Erai-raws', '[Erai-raws] Show - 01 [1080p][MultiSub][ENG][POR-BR][SPA-LA][Multi-Subs]')
  assert.equal(labels(r, { subtitleLanguage: 'por' }).filter((l) => l === 'Subtitles').length, 0)
  // NanDesuKa's bare ENG audio field is a dub (owner 2026-11-03 "do it"; Anime Tosho MediaInfo 20 of 20 English-only audio);
  // DUAL and an untagged release carry Japanese.
  assert.ok(isDubOnlyRelease('Shingeki no Kyojin - S04E24 - ENG 1080p WEB H.264 -NanDesuKa (FUNi).mkv'))
  assert.ok(isDubOnlyRelease('Date A Live - S04E05 - ENG UNCUT 1080p WEB H.264 -NanDesuKa (CR).mkv'))
  assert.ok(!isDubOnlyRelease('Date A Live - S04E05 - DUAL 1080p WEB H.264 -NanDesuKa (CR).mkv'))
  assert.ok(!isDubOnlyRelease('Kingdom - S03E26 - 540p WEB H.264 -NanDesuKa (FUNi).mkv'))
})

ok('a replay of a profile before the viewing rows scores without them (`withoutViewingFactors`)', () => {
  const r = row('A', '[A] Show - 01 [HardSub] [Uncensored] [English Dub]')
  assert.ok(labels(r).includes('Uncensored') && labels(r).includes('Hardsub'))
  assert.deepEqual(labels({ ...r, withoutViewingFactors: true }).filter((l) => ['Uncensored', 'Subtitles', 'Chapters', 'Hardsub', 'Dub only'].includes(l)), [])
})

ok('the cap: no stack of viewing rows carries a WEB release over a Blu-ray one', () => {
  const total = (r, settings = {}) => formatScoreBreakdown(r, { settings }).total
  // Everything a viewer could want on WEB, against everything a viewer could not want on a disc.
  const web = row('Commie', '[Commie] Show - 01 [Uncensored] [WEB 1080p AAC 5.1] [MultiSub]', { chapters: true })
  const disc = row('Nobody', '[Nobody] Show - 01 [English Dub] [HardSub] [BD 1080p AAC]')
  const settings = { subtitleLanguage: 'por', resolution: '1080' }
  const viewing = (r) => formatScoreBreakdown(r, { settings }).rows
    .filter((x) => ['Fansub', 'Surround', 'Uncensored', 'Subtitles', 'Chapters', 'Hardsub', 'Dub only', 'Viewing cap'].includes(x.label))
    .reduce((s, x) => s + x.points, 0)
  assert.equal(viewing(web), VIEWING_FACTOR_CAP)
  assert.equal(viewing(disc), -Math.min(VIEWING_FACTOR_CAP, 60))
  assert.ok(total(disc, settings) > total(web, settings), `${total(disc, settings)} vs ${total(web, settings)}`)
})

ok('the standing step still sits above every viewing row', () => {
  const known = row('SubsPlease', '[SubsPlease] Show - 01 (1080p) [ABCD1234].mkv', { size: 1.4 * 1024 ** 3 })
  const named = row('Quillrip', '[Quillrip] Show - 01 [Uncensored] [1080p] [MultiSub]', { size: 1.4 * 1024 ** 3, chapters: true })
  const rank = { settings: { resolution: '1080', healthOverSize: true, subtitleLanguage: 'por' } }
  assert.ok(compareModalCandidates(known, named, rank) < 0)
})

console.log(`viewing factors selftest: ${passed} passed`)
