// The original app's per-show name rules (c44d11e2), taken only for the shows our general naming finds no show for.
// Real release names (nyaa, read 18 Nov 13:15), each measured that day against AniList with the app's own resolver:
// the rewritten names found no show before the rule and the right show with it; the untouched ones were already found.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/show-name-rules-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/cache.js': stub('export const caches = {}; export const cache = { getEntry: () => undefined, setEntry: () => {}, getMedia: () => ({}) }; export const mediaCache = globalThis.__medias'),
  '/common/modules/networking.js': stub('export const status = globalThis.__status; export const printError = () => {}'),
  '/common/modules/providers/anilist/anilist.js': stub('export const anilistClient = { alSearchCompound: (titles) => globalThis.__search(titles), search: async () => ({ data: { Page: { media: [] } } }), searchIDSingle: async ({ id }) => ({ data: { Media: globalThis.__byId?.[id] } }) }; export const getDistanceFromTitle = (media) => ({ ...media, lavenshtein: 1 })'),
  '/common/modules/anime/anime.js': stub('export const anitomyscript = async (name) => [{ file_name: name, anime_title: "Some Long Show Name", episode_number: globalThis.__episode || "05" }]; export const hasZeroEpisode = async () => null; export const getMediaMaxEp = () => 0')
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  if (specifier.startsWith('@/') && stubs['/common/' + specifier.slice(2)]) return { shortCircuit: true, url: stubs['/common/' + specifier.slice(2)] }
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))
globalThis.__medias = { value: {} }
globalThis.__status = { value: 'online' }
const { default: AnimeResolver, showNameRules } = await import('../common/modules/anime/animeresolver.js')
const { cleanFileName } = await import('../common/modules/anime/cleanFileName.js')

// [real name, the title the resolver now searches under (a part of its cleaned name)]: found no show before, the right one now.
const rewritten = [
  ['[SubsPlease] Toukutsu Ou (01-12) (1080p) [Batch]', 'Tomb Raider King (01-12)'],
  ['[ASW] Toukutsu Ou - 12 [1080p HEVC x265 10Bit][AAC]', 'Tomb Raider King - 12'],
  ['[Judas] Yoroi Shin Den Samurai Troopers (Season 01 pt.2) [1080p][HEVC x265 10bit][Multi-Subs] (Batch)', 'Yoroi-Shinden Samurai Troopers (Season 01'],
  ['[SubsPlease] Yoroi Shin Den Samurai Troopers (13-24) (1080p) [Batch]', 'Yoroi-Shinden Samurai Troopers (13-24)'],
  ['[ASW] Yoroi Shin Den Samurai Troopers - 24 [1080p HEVC x265 10Bit][AAC]', 'Yoroi-Shinden Samurai Troopers - 24'],
  ['[SubsPlease] Tai-Ari deshita. Ojousama wa Kakutou Game nante Shinai (01-12) (1080p) [Batch]', "Young Ladies Don't Play Fighting Games (01-12)"],
  ['[ASW] Tai-Ari deshita. Ojousama wa Kakutou Game nante Shinai - 12 [1080p HEVC x265 10Bit][AAC]', "Young Ladies Don't Play Fighting Games - 12"],
  ['[Chihiro] Tai-Ari deshita. Ojousama wa Kakutou Game nante Shinai - 05 [1080p HEVC AAC][5213A460].mkv', "Young Ladies Don't Play Fighting Games - 05"],
  ['[SubsPlease] Suterare Seijo no Isekai Gohan Tabi (01-12) (1080p) [Batch]', 'Suterare Seijo no Isekai Gohantabi (01-12)'],
  ['[DKB] Suterare Seijo no Isekai Gohan Tabi: Kakure Skill de Camping Car wo Shoukan shimashita - S01E12 [1080p][END][HEVC x265 10bit][Multi-Subs][weekly]', 'Suterare Seijo no Isekai Gohantabi: Kakure Skill'],
  ['[ASW] Suterare Seijo no Isekai Gohan Tabi - 12 [1080p HEVC x265 10Bit][AAC]', 'Suterare Seijo no Isekai Gohantabi - 12'],
  ['[Erai-raws] Suterare Seijo no Isekai Gohan Tabi: Kakure Skill de Camping Car wo Shoukan shimashita - 12 [480p HIDIVE WEB-DL AVC AAC][6B0DF04F]', 'Suterare Seijo no Isekai Gohantabi: Kakure Skill'],
  ['[SubsPlease] Futsutsuka na Akujo dewa Gozaimasu ga (01-11) (1080p) [Batch]', 'Futsutsuka na Akujo de wa Gozaimasu ga (01-11)'],
  ['[Chihiro] Futsutsuka na Akujo dewa Gozaimasu ga- Suuguu Chouso Torikae Den - 11 [1080p HEVC AAC][E52DF113].mkv', 'Futsutsuka na Akujo de wa Gozaimasu ga- Suuguu'],
  ['[DKB] Futsutsuka na Akujo dewa Gozaimasu ga: Suuguu Chouso Torikae Den - S01E11 [1080p][END][HEVC x265 10bit][Multi-Subs][weekly]', 'Futsutsuka na Akujo de wa Gozaimasu ga: Suuguu'],
  ['[Erai-raws] Futsutsuka na Akujo dewa Gozaimasu ga - 11 [1080p CR WEBRip HEVC AAC][MultiSub][58B05733]', 'Futsutsuka na Akujo de wa Gozaimasu ga - 11'],
  ['[ASW] Futsutsuka na Akujo dewa Gozaimasu ga - 11 [1080p HEVC x265 10Bit][AAC]', 'Futsutsuka na Akujo de wa Gozaimasu ga - 11'],
  ['[SubsPlease] Hanaori-san wa Tensei shitemo Kenka ga Shitai (01-12) (1080p) [Batch]', 'Hanaori-san Still Wants to Fight in the Next Life (01-12)'],
  ['[ASW] Hanaori-san wa Tensei shitemo Kenka ga Shitai - 12v2 [1080p HEVC x265 10Bit][AAC]', 'Hanaori-san Still Wants to Fight in the Next Life - 12v2'],
  ['[DKB] Hanaori-san wa Tensei shitemo Kenka ga Shitai - S01E12 [1080p][END][HEVC x265 10bit][Multi-Subs][weekly]', 'Hanaori-san Still Wants to Fight in the Next Life - S01E12']
]

// Already found the right show before the rules (or a form no rule of the original covers): their cleaned name is not changed.
const untouched = [
  '[Erai-raws] Yoroi-Shinden Samurai Troopers Part 2 - 12 [1080p CR WEBRip HEVC AAC][MultiSub][880ECED8]',
  'Yoroi Shinden Samurai Troopers S01E24 Gai 1080p CR WEB-DL AAC2.0 H.264-VARYG (Multi-Subs)',
  "[Cattleya] Young Ladies Don't Play Fighting Games - S01E11 - The Beast (CR WEB-DL 1080p AAC x264) [1035EF4F] | Tai-Ari deshita.: Ojou-sama wa Kakutou Game nante Shinai",
  '[ToonsHub] The Forsaken Saintess and Her Foodie Roadtrip in Another World S01E12 1080p HIDIVE WEB-DL DUAL AAC2.0 H.264 (Suterare Seijo no Isekai Gohantabi: Kakure Skill de Camping Car wo Shoukan Shimashita, Dual-Audio, English-Sub)',
  '[Ironclad] Futsutsuka na Akujo de wa Gozaimasu ga - S01 [WEB.1080p.AV1] | Though I Am an Inept Villainess (Multi-Audio, Multi-Subs)',
  '[Erai-raws] Hanaori-san wa Tensei Shite mo Kenka ga Shitai - 12 [1080p CR WEBRip HEVC AAC][MultiSub][9FA23771]',
  // All Works Maid: the original's rule rewrote these two; both were already found, so the rule is not taken.
  '[SubsPlease] All Works Maid (01-12) (1080p) [Batch]',
  '[ASW] All Works Maid - 12 [1080p HEVC x265 10Bit][AAC]',
  '[Erai-raws] Heroine Seijo Iie All Works Maid desu (Hokori) - 12 [1080p CR WEBRip HEVC AAC][MultiSub][C7656265]',
  // Other shows: no rule reaches them.
  '[SubsPlease] Ore dake Level Up na Ken - 12 (1080p) [ABCDEF12].mkv',
  '[SubsPlease] Sousou no Frieren - 28 (1080p) [ABCDEF12].mkv'
]

let failed = 0
const ok = (label, fn) => { try { fn(); console.log('ok', label) } catch (e) { failed++; console.error('FAIL', label, e instanceof Error ? e.message : e) } }

for (const [name, want] of rewritten) {
  ok(name, () => assert.ok(AnimeResolver.cleanFileName(name).includes(want), `cleaned: ${AnimeResolver.cleanFileName(name)}`))
}
for (const name of untouched) {
  ok(name, () => assert.equal(AnimeResolver.cleanFileName(name), cleanFileName(name)))
}
// Ranma 1/2's own name only: an episode ending in 1 before "2160p", or a pack "01-24", used to become a half and lose its episode.
for (const [name, want] of [
  ['[Grp] Some Show - 01 2160p HEVC.mkv', '[Grp] Some Show - 01 2160p HEVC'],
  ['[Grp] Some Show - 11 2160p.mkv', '[Grp] Some Show - 11 2160p'],
  ['[Grp] Some Show (01-24) [1080p]', '[Grp] Some Show (01-24) [1080p]'],
  ['[Grp] Ranma 1-2 (2024) - 05 [1080p].mkv', '[Grp] Ranma 1/2 (2024) - 05 [1080p]'],
  ['Ranma.1.2.2024.S01E06.1080p.WEB-DL.mkv', 'Ranma 1/2 2024 S01E06 1080p WEB-DL'],
  ['[Grp] Ranma 1_2 - 01 2160p.mkv', '[Grp] Ranma 1/2 - 01 2160p'],
  ['[Grp] Ranma ½ - 03.mkv', '[Grp] Ranma 1/2 - 03']
]) ok(name, () => assert.equal(cleanFileName(name), want))
ok('a list of names is cleaned name by name', () => {
  assert.deepEqual(AnimeResolver.cleanFileName([rewritten[0][0], untouched[0]]), [AnimeResolver.cleanFileName(rewritten[0][0]), cleanFileName(untouched[0])])
})
ok('the rule runs once: a rewritten title is left as it is', () => {
  for (const [, want] of rewritten) assert.equal(showNameRules(want), want)
})

// With AniList not answering, a title is guessed from the shows the app holds (here only the second season). The guess serves for the
// moment, counts as no answer (the Library then keeps its match as a guess), and is asked about again once AniList can answer.
try {
  const show = (id, name) => ({ id, title: { userPreferred: name, romaji: name }, synonyms: [], episodes: 12, format: 'TV', status: 'FINISHED' })
  const right = show(1, 'Some Long Show Name')
  const guess = show(2, 'Some Long Show Name 2nd Season')
  let asked = 0
  const look = async () => {
    const before = AnimeResolver.lookupsUnanswered || 0
    const [found] = await AnimeResolver.resolveFileAnime('[Grp] Some Long Show Name - 05 [1080p].mkv')
    return [found.media?.id, found.episode, (AnimeResolver.lookupsUnanswered || 0) > before]
  }
  globalThis.__medias.value = { 2: guess }
  globalThis.__search = async () => { asked++; throw new Error('offline') }
  globalThis.__status.value = 'offline'
  assert.deepEqual(await look(), [2, 5, true], 'guessed')
  assert.deepEqual(await look(), [2, 5, true], 'the guess used again is still no answer')
  assert.equal(asked, 0)
  globalThis.__status.value = 'online'
  globalThis.__search = async () => { asked++; return { errors: [{ message: 'busy' }] } }
  assert.deepEqual(await look(), [2, 5, true], 'asked without an answer: the guess serves on, as a guess')
  assert.equal(asked, 1)
  globalThis.__search = async (titles) => { asked++; return [[titles[0].key, right]] }
  assert.deepEqual(await look(), [1, 5, false], 'answered: the right show, and no guess any more')
  assert.deepEqual(await look(), [1, 5, false])
  assert.equal(asked, 2, 'an answer is not asked for again')
  console.log('ok a guessed title is asked about again')
} catch (e) { failed++; console.error('FAIL a guessed title is asked about again', e instanceof Error ? e.message : e) }

// A file of two episodes numbered on from the first season (`- 13-14` of a show whose first season has 12) is the second season's 1 and 2.
try {
  const show = (id, relations) => ({ id, format: 'TV', episodes: 12, status: 'FINISHED', title: { userPreferred: 'Some Long Show Name', romaji: 'Some Long Show Name' }, relations: { edges: relations } })
  const second = show(902, [{ relationType: 'PREQUEL', node: { id: 901, format: 'TV' } }])
  globalThis.__byId = { 902: second }
  globalThis.__episode = ['13', '14']
  AnimeResolver.animeNameCache = { 'Some Long Show Name': show(901, [{ relationType: 'SEQUEL', node: { id: 902, format: 'TV' } }]) }
  const [res] = await AnimeResolver.resolveFileAnime('[G] Some Long Show Name - 13-14 [1080p].mkv')
  assert.deepEqual([res.media.id, res.episode, res.failed], [902, '1 ~ 2', false])
  // Over the season's end: of 13-14 and 12-15 in a show whose first season has 13, only the second season's own episodes.
  for (const [pair, want] of [[['13', '14'], 1], [['12', '15'], '1 ~ 2'], [['14', '15'], '1 ~ 2']]) {
    globalThis.__episode = pair
    AnimeResolver.animeNameCache = { 'Some Long Show Name': { ...show(901, [{ relationType: 'SEQUEL', node: { id: 902, format: 'TV' } }]), episodes: 13 } }
    const [over] = await AnimeResolver.resolveFileAnime(`[G] Some Long Show Name - ${pair.join('-')} [1080p].mkv`)
    assert.deepEqual([over.media.id, over.episode, over.failed], [902, want, false], pair.join('-'))
  }
  console.log('ok a file of two episodes counted on from the season before')
} catch (e) { failed++; console.error('FAIL a file of two episodes counted on from the season before', e instanceof Error ? e.message : e) }

console.log(failed ? `${failed} FAILED` : 'show-name-rules: all ok')
process.exit(failed ? 1 : 0)
