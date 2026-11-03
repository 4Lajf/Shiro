// AutoGrab's standing order after the pick-change replay of d637756a (coordinator gate 2026-11-03): line coverage above the
// group standing, a film's own release above a pack of several works, and a known group inside the size order, not over it.
// Rows and sizes are the replay's own cases (fastloop/runs/rank-changed-d637756a.txt).
import assert from 'node:assert/strict'
import { recordLineEpisodes, markLineRuns, lineTier, lineCoverageApplies, lineCoversEntry } from './lineCoverage.js'
import { compareSortPrelude, compareSizeOrder, spanExceedsTarget, spanHoldsOtherWork } from './sortEngine.js'
import { statedGroup, groupStandingRank } from './knownGroup.js'

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok  ${name}`) }
const GIB = 1024 ** 3
const MIB = 1024 ** 2

/** Search rows → line map → accepted rows marked, as the picker does. */
function pool (target, searchRows, accepted) {
  const map = new Map()
  for (const r of searchRows) recordLineEpisodes(map, { releaseGroup: r.group, episodeNumber: r.episode })
  return markLineRuns(accepted, map, target)
}
const row = (group, title, size, extra = {}) => ({
  title, size, seeders: 20, parsed: { releaseGroup: group }, parseObject: { release_group: group }, ...extra
})
const order = (rows, opts) => [...rows].sort((a, b) => compareSortPrelude(a, b, { standingOrder: true, preferredSizeBand: 'standard', ...opts }))

ok('Meitantei Conan: a 123-episode pack carries the show; a lone S01E01 does not, known or not', () => {
  const target = { format: 'TV', episodes: null, nextEpisode: 1 }
  const erai = row('Erai-raws', '[Erai-raws] Detective Conan - 001 ~ 123 [1080p]', 184.2 * GIB, { episodesCovered: 123 })
  const varyg = row('VARYG', 'Detective Conan S01E01 1080p AMZN WEB-DL-VARYG', 1.4 * GIB, { releaseEpisode: 1 })
  pool(target, [
    { group: 'Erai-raws', episode: '001-123' }, { group: 'VARYG', episode: '1' },
    ...[1212, 1213, 1214, 1215, 1216, 1217].map((e) => ({ group: 'VARYG', episode: String(e) }))
  ], [erai, varyg])
  assert.equal(erai.lineRun, 123)
  assert.equal(varyg.lineRun, 1)
  assert.equal(order([varyg, erai], { target })[0], erai)
})

ok('Kimengumi and Magi Lumiere S2: a group with episodes 1..N beats one with episode 1 and a gap', () => {
  const target = { format: 'TV', episodes: 86, nextEpisode: 1 }
  const bird = row('Bird', '[Bird] High School! Kimengumi - 01 (1080p)', 425 * MIB, { releaseEpisode: 1 })
  const varyg = row('VARYG', 'High School Kimengumi S01E01 1080p AMZN WEB-DL-VARYG', 928 * MIB, { releaseEpisode: 1 })
  pool(target, [
    ...Array.from({ length: 17 }, (_, i) => ({ group: 'Bird', episode: String(i + 1) })), { group: 'Bird', episode: '18-24' },
    { group: 'VARYG', episode: '1' }, ...[3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((e) => ({ group: 'VARYG', episode: String(e) }))
  ], [bird, varyg])
  assert.deepEqual([bird.lineRun, varyg.lineRun], [24, 1])
  assert.equal(order([varyg, bird], { target })[0], bird)
})

ok('a no-name single has no line; a weekly group with every episode ties with a batch and the standing decides', () => {
  const target = { format: 'TV', episodes: 12, nextEpisode: 1 }
  const anon = row('', 'Binan Koukou Chikyuu Bouei-bu Haikara! - 01 (1080p AMZN WEB-DL)', 1.0 * GIB, { releaseEpisode: 1 })
  const loli = row('LoliHouse', '[LoliHouse] Binan Koukou Chikyuu Bouei-bu Haikara! [01-12][WebRip 1080p HEVC-10bit AAC]', 6.5 * GIB, { episodesCovered: 12 })
  const sp = row('SubsPlease', '[SubsPlease] Show - 01 (1080p)', 1.4 * GIB, { releaseEpisode: 1 })
  pool(target, [{ group: 'LoliHouse', episode: '01-12' }, ...Array.from({ length: 12 }, (_, i) => ({ group: 'SubsPlease', episode: String(i + 1) }))], [anon, loli, sp])
  assert.deepEqual([lineTier(anon), lineTier(loli), lineTier(sp)], [0, 1, 1])
  assert.equal(order([anon, loli], { target })[0], loli)
})

ok('a no-name season pack that states no range still carries the show (Aggressive Retsuko S02)', () => {
  const target = { format: 'ONA', episodes: 10, nextEpisode: 1 }
  const pack = row('', 'Aggressive Retsuko (Aggretsuko) S02 [1080p HEVC 10bit] [Dual-Audio] [Multi-Subs]', 2.5 * GIB, { item: { isBatch: true } })
  const lone = row('', 'Aggressive Retsuko S02E01 [1080p]', 0.3 * GIB, { releaseEpisode: 1 })
  pool(target, [], [pack, lone])
  assert.deepEqual([lineTier(pack), lineTier(lone)], [1, 0])
})

ok('a film or one-episode entry has no line: the rule is inert', () => {
  assert.equal(lineCoverageApplies({ format: 'MOVIE' }), false)
  assert.equal(lineCoverageApplies({ format: 'OVA', episodes: 1 }), false)
  const r = row('X', 'x', 1, { lineRun: 5 })
  markLineRuns([r], new Map(), { format: 'MOVIE' })
  assert.equal(r.lineRun, undefined)
})

ok('Dragon Ball Z film: a known group\'s 387 GiB series pack that names the films is not set back for its size or span', () => {
  // Owner 2026-11-03: "it could and should have done that becuase we are picking only one file from the pack".
  const target = { format: 'MOVIE', episodes: 1, duration: 41 }
  const pack = row('Anime Time', '[Anime Time] Dragon Ball Z Complete Series (Season 01 to 09+Movies+Specials+OVAs) [BD] [Dual Audio] [1080p]', 387.1 * GIB)
  const film = row('', 'Dragon Ball Z Ora no Gohan wo Kaese!! (1989) [BD 1080p]', 7.4 * GIB)
  const named = row('AnimeRG', '[AnimeRG] Dragon Ball Z Movie 01 Return My Gohan [1080p]', 3.0 * GIB)
  assert.ok(spanExceedsTarget(pack, target) && !spanHoldsOtherWork(pack, target))
  assert.equal(order([named, pack], { target })[0], pack)
  assert.equal(order([film, pack], { target })[0], pack)
  // A replay of v94 or v96 (`spanBySize`) ranks as they did: the film's own release first.
  assert.equal(order([pack, named], { target, spanBySize: true })[0], named)
})

ok('a span holding another work stays behind a film\'s own release: a TV season, a TV episode', () => {
  const target = { format: 'MOVIE', episodes: 1, duration: 103 }
  const coj = row('DragsterPS', '[DragsterPS] Cyborg 009 - Call of Justice S01 [1080p] [Multi-Audio] [Multi-Subs]', 16.7 * GIB)
  const conan = row('VARYG', 'Detective Conan S01E1141 1080p AMZN WEB-DL DDP2.0 H 264-VARYG (Meitantei Conan Movie 14: Tenkuu no Lost Ship)', 1.4 * GIB)
  const film = row('Quillrip', '[Quillrip] 009 Re:Cyborg (2012) (BD 1080p)', 6.0 * GIB)
  assert.ok(spanHoldsOtherWork(coj, target) && spanHoldsOtherWork(conan, target) && !spanHoldsOtherWork(film, target))
  assert.equal(order([coj, film], { target })[0], film)
  assert.equal(order([conan, film], { target })[0], film)
})

ok('a pack stating its episode range is sized per episode; one stating none is judged by the files it delivers', () => {
  const target = { format: 'TV', episodes: 12, nextEpisode: 1 }
  // 24 episodes in 31.8 GiB: 1.3 GiB an episode, a size class like any other.
  const ranged = row('Quillrip', '[Quillrip] Show - 01 ~ 24 [1080p]', 31.8 * GIB, { episodesCovered: 24 })
  const tooBig = row('Quillrip', '[Quillrip] Show - 01 ~ 24 [BD Remux]', 240 * GIB, { episodesCovered: 24 })
  const inBand = row('Someone', '[Someone] Show - 01 ~ 12 [1080p]', 14 * GIB, { episodesCovered: 12 })
  assert.equal(compareSizeOrder(tooBig, inBand, { target, preferredSizeBand: 'standard', packHoldsTarget: true }) > 0, true)
  assert.equal(compareSizeOrder(ranged, inBand, { target, preferredSizeBand: 'standard', packHoldsTarget: true }), 0)
  // Sora no Otoshimono Forte: 50.5 GiB of both seasons, the OVA and the films, divided by Forte's 12 episodes only as a guess.
  const franchise = row('KH', '[KH] Sora no Otoshimono S1+S2+OVA+Movies [BD 1080p]', 50.5 * GIB, { episodesCovered: 12 })
  const sav = row('Sav1or', '[Sav1or] Sora no Otoshimono Forte [BD][1080p][AV1]', 10.7 * GIB, { episodesCovered: 12 })
  assert.equal(compareSizeOrder(franchise, sav, { target, preferredSizeBand: 'standard', packHoldsTarget: true }), 0)
  assert.equal(compareSizeOrder(franchise, sav, { target, preferredSizeBand: 'standard' }) > 0, true, 'v94/v96: the whole pack')
  // A season with a few specials added keeps its size per episode: 88.7 GiB of Toradora! + Specials is no franchise pack.
  const specials = row('AOmundson', '[AOmundson] Toradora! + Specials (2008) [BD 1080p FLAC][Dual-Audio]', 88.7 * GIB, { episodesCovered: 25 })
  const cleo = row('Cleo', '[Cleo] Toradora! [Dual Audio 10bit BD1080p][HEVC-x265]', 6.1 * GIB, { episodesCovered: 25 })
  assert.equal(compareSizeOrder(specials, cleo, { target: { format: 'TV', episodes: 25 }, preferredSizeBand: 'standard', packHoldsTarget: true }) > 0, true)
  // For an OVA the added OVAs are the target: `School Days + OVAs` is judged by the files it delivers, not by 12.3 GiB.
  const ovaTarget = { format: 'OVA', episodes: 1, nextEpisode: 1 }
  const withOvas = row('RH', '[RH] School Days + OVAs [BDRip] [1080p] [h.264] [2.0Ch FLAC]', 12.3 * GIB, { episodesCovered: 1 })
  const tvOnly = row('Cleo', '[Cleo] School Days [N][10bit BD1080p][HEVC-x265]', 2.7 * GIB, { episodesCovered: 1 })
  assert.equal(compareSizeOrder(withOvas, tvOnly, { target: ovaTarget, preferredSizeBand: 'standard', packHoldsTarget: true }) <= 0, true)
  // A remux of the season alone keeps its size per episode.
  const remux = row('TTGA', '[TTGA] Shigurui (BD Remux 1080p)', 57.9 * GIB, { episodesCovered: 12 })
  assert.equal(compareSizeOrder(remux, sav, { target, preferredSizeBand: 'standard', packHoldsTarget: true }) > 0, true)
})

ok('a phrase the parser took for the group names nobody; a bracketed, leading or scene-style group does', () => {
  const g = (title, group) => groupStandingRank({ title, parseObject: { release_group: group } })
  assert.equal(g('Fullmetal Alchemist + OVA (High Quality)(Tri Audio) MKV [1080p] Blu-Ray Rip (Debanded Version)', 'Debanded Version'), 0)
  assert.equal(g('Shakugan no Shana Complete series+movie (No extras) 1080p x265 8bit HEVC', 'No extras'), 0)
  assert.ok(g('Yu Yu Hakusho TV + OVAs (BDRip 1440x1080p x265 HEVC FLACx2 2.0+5.1)(Dual Audio)[sxales]', 'sxales') > 0)
  assert.equal(g('(CBB) Pet - Season 1 (BD 1080p)(HEVC-10bit-x265)(Multi-Subs)', 'CBB'), 2)
  assert.equal(g('Magilumiere Magical Girls Inc S02E01 1080p AMZN WEB-DL MULTi DDP2.0 H 264-VARYG (Kabushikigaisha Magi-Lumiere 2nd Season)', 'VARYG'), 2)
  assert.equal(g('Hetalia World Stars - OVA01 - ENG 1080p WEB H.264 -NanDesuKa (FUNi).mkv', 'NanDesuKa'), 2)
  assert.ok(g('Pokemon the Movie - I Choose You (Nostalgia Mix) [Puto][Dual Audio 1080p][B3DD621F].mkv', 'Puto') > 0)
  assert.ok(g('My_Neighbors_the_Yamadas_(1999)_[1080p,BluRay,flac,x264]_-_THORA', 'THORA') > 0, 'underscored scene suffix')
  // The parser read the parenthesis; the last bracket states the group.
  assert.ok(g('Death Note [2006] Omega Edition COMPLETE (Series+Movies+Manga+OSTs+Extras) 1080p MULTi BDRip x265 DTS-HD_MA 2.0 Kira [SEV]', 'Series+Movies+Manga+OSTs+Extras') > 0)
  assert.equal(g('Initial D - Legend 1(1080p) - (Central Anime)[9BA56D9A].mkv', 'Central Anime'), 0, 'a CRC is not a group')
  assert.equal(g('Some Show + OVA (Debanded Version) [1080p]', 'Debanded Version'), 0, 'a resolution is not a group')
  // A v94 or v96 replay (`spanBySize`) reads the parser's group as it did.
  assert.equal(groupStandingRank({ title: 'Fullmetal Alchemist + OVA (Debanded Version)', parseObject: { release_group: 'Debanded Version' }, spanBySize: true }), 1)
})

ok('009 RE:CYBORG: a TV season pack (`Call of Justice S01`) goes behind the film\'s own release', () => {
  const target = { format: 'MOVIE', episodes: 1, duration: 103 }
  const coj = row('DragsterPS', '[DragsterPS] Cyborg 009 - Call of Justice S01 [1080p] [Multi-Audio] [Multi-Subs]', 16.7 * GIB)
  const film = row('kmplx', '[kmplx] 009 Re:Cyborg (2012) (BD 1080p x265 10-Bit FLAC) [Dual-Audio]', 6.0 * GIB)
  assert.equal(order([coj, film], { target })[0], film)
})

ok('Strike the Blood IV: a 24-episode TV batch holds another work for a 12-episode entry and carries no line for it', () => {
  const target = { format: 'OVA', episodes: 12, nextEpisode: 1 }
  const tv = row('Erai-raws', '[Erai-raws] Strike the Blood - 01 ~ 24 [1080p]', 31.8 * GIB, { episodesCovered: 24 })
  const own = row('S-Sub', '[S-Sub] Strike the Blood IV - 01 [BD 1080p x265+FLAC].mkv', 368 * MIB, { releaseEpisode: 1 })
  pool(target, [{ group: 'Erai-raws', episode: '01-24' }, { group: 'S-Sub', episode: '1' }], [tv, own])
  assert.ok(spanExceedsTarget(tv, target) && !spanExceedsTarget(own, target))
  assert.equal(order([tv, own], { target })[0], own)
  // A continued numbering of the entry's own length fits: count, not the last number.
  assert.ok(!spanExceedsTarget(row('X', '[X] Show S2 - 13 ~ 24', 1, { episodesCovered: 12 }), target))
})

ok('a known group sits inside the size order: an oversized known pack goes behind an in-band named one', () => {
  const target = { format: 'TV', episodes: 12, nextEpisode: 1 }
  const ttga = row('TTGA', '[TTGA] Shigurui (BD Remux 1080p)', 57.9 * GIB, { episodesCovered: 12 })
  const rg = row('Quillrip', '[Quillrip] Shigurui (BD 1080p)', 3.3 * GIB, { episodesCovered: 12 })
  pool(target, [{ group: 'TTGA', episode: '1-12' }, { group: 'Quillrip', episode: '1-12' }], [ttga, rg])
  assert.equal(order([ttga, rg], { target })[0], rg)
  // Same size class: the known group still leads.
  const known = row('Erai-raws', '[Erai-raws] Shigurui - 01 ~ 12 [1080p]', 14 * GIB, { episodesCovered: 12 })
  pool(target, [{ group: 'Erai-raws', episode: '1-12' }, { group: 'Quillrip', episode: '1-12' }], [known, rg])
  assert.equal(order([rg, known], { target })[0], known)
})

ok('without a size preference, a no-name release never leads a named one for being smaller', () => {
  const target = { format: 'TV', episodes: 12, nextEpisode: 1 }
  const anon = row('', 'Show - 01 [1080p]', 280 * MIB, { releaseEpisode: 1 })
  const named = row('Quillrip', '[Quillrip] Show - 01 [1080p]', 1.4 * GIB, { releaseEpisode: 1 })
  pool(target, [], [anon, named])
  assert.equal(order([anon, named], { target, preferredSizeBand: undefined })[0], named)
})

// The walk's hold (`standingBelowPending`) ranks by the picker's order: nothing is held behind a release the picker ranks lower.
const { standingBelowPending, standingRow, standingOptions } = await import('./verifiedSelection.js')
ok('the hold agrees with the picker: no in-band or line-carrying release waits on one the picker ranks lower', () => {
  const target = { format: 'TV', episodes: 12, nextEpisode: 1, anilistId: 1 }
  const opts = { ...standingOptions(target, { autoGrabSize: 'standard' }), target }
  const result = (group, title, size, extra = {}) => ({ item: { title, size, seeders: 20, releaseGroup: group }, parsed: { releaseGroup: group, episodeNumber: extra.episode }, ...extra })
  // An oversized known pack pending does not hold an in-band named pack.
  const knownBig = standingRow(result('TTGA', '[TTGA] Shigurui (BD Remux 1080p) [01-12]', 57.9 * GIB, { episode: '01-12', lineRun: 12 }), target)
  const namedSmall = standingRow(result('AnimeRG', '[AnimeRG] Shigurui (BD 1080p) [01-12]', 3.3 * GIB, { episode: '01-12', lineRun: 12 }), target)
  assert.equal(standingBelowPending([knownBig], namedSmall, opts), false)
  assert.equal(standingBelowPending([namedSmall], knownBig, opts), true)
  // A lone known single pending does not hold a named pack that carries the show.
  const lone = standingRow(result('VARYG', 'Show S01E01 1080p WEB-DL-VARYG', 1.4 * GIB, { episode: '1', lineRun: 1 }), target)
  const pack = standingRow(result('Bird', '[Bird] Show 01-12 (1080p) [Batch]', 12 * GIB, { episode: '01-12', lineRun: 12 }), target)
  assert.equal(standingBelowPending([lone], pack, opts), false)
})

ok('Binan Koukou Haikara: a group carrying all 12 episodes beats a known group carrying episodes 1-4', () => {
  const target = { format: 'TV', episodes: 12, nextEpisode: 1 }
  const loli = row('LoliHouse', '[LoliHouse] Binan Koukou Chikyuu Bouei-bu Haikara! [01-12][WebRip 1080p HEVC-10bit AAC]', 6.5 * GIB, { episodesCovered: 12 })
  const th = row('ToonsHub', '[ToonsHub] Binan Koukou Chikyuu Bouei-bu Haikara S01E01 1080p AMZN WEB-DL DDP2.0 H.264', 1.0 * GIB, { releaseEpisode: 1 })
  pool(target, [{ group: 'LoliHouse', episode: '01-12' }, ...[1, 2, 3, 4].map((e) => ({ group: 'ToonsHub', episode: String(e) }))], [loli, th])
  assert.deepEqual([lineTier(loli), lineTier(th)], [1, 1])
  assert.deepEqual([lineCoversEntry(loli, target), lineCoversEntry(th, target)], [true, false])
  assert.equal(order([th, loli], { target })[0], loli)
  // An airing show with no known count: no release covers the entry, so both stand on their line alone (LoliHouse is known
  // by its record too, so the standing no longer separates them).
  const airing = { format: 'TV', episodes: null, nextEpisode: 1 }
  assert.equal(lineCoversEntry(loli, airing), false)
})

ok('Uma Musume: Cinderella Gray: the whole entry decides within a size class, never over it (137 GiB remux vs in-band BD episodes)', () => {
  const target = { format: 'TV', episodes: 13, nextEpisode: 1, duration: 24 }
  const remux = row('SRT', '[SRT] Uma Musume Cinderella Gray - Season 1 Cour 1 (BD Remux 1080p AVC DTS-HD FLAC)', 137.2 * GIB, { episodesCovered: 13 })
  const bd = row('KawaSubs', '[KawaSubs] Uma Musume Cinderella Gray - S01E01v2 [BD 1080p AVC FLAC] [Eng-Sub]', 1.6 * GIB, { releaseEpisode: 1 })
  pool(target, [{ group: 'SRT', episode: '01-13' }, ...[1, 2, 3, 4, 5, 6].map((e) => ({ group: 'KawaSubs', episode: String(e) }))], [remux, bd])
  assert.ok(lineCoversEntry(remux, target) && !lineCoversEntry(bd, target))
  assert.equal(order([remux, bd], { target })[0], bd)
})

ok('a release tag read as the group names nobody: a named multi-film pack stays ahead (Digimon tri., DBZ Bardock)', () => {
  const target = { format: 'MOVIE', episodes: 1, duration: 100 }
  const tagged = row('Eng-Sub', 'Digimon Adventure tri. 1 Saikai (2015) [BDRip][1080p 10bit][Eng-Sub][Dual-Audio] FLAC', 4 * GIB)
  const pack = row('Judas', '[Judas] Digimon Tri - Movies 1-6 [BD 1080p][HEVC x265 10bit][Dual-Audio][Multi-Subs]', 30 * GIB, { episodesCovered: 6 })
  assert.equal(order([tagged, pack], { target })[0], pack)
  for (const tag of ['High Quality', 'Multiple Subtitles', 'Dual.Audio', 'WEB-DL', 'AMZN', 'HiDive', '1080p']) {
    assert.equal(order([row(tag, `Film (${tag})`, 4 * GIB), pack], { target })[0], pack, tag)
  }
  // A real group with a tag-like word inside its name keeps its name.
  assert.equal(order([row('DragonTeam', '[DragonTeam] Film', 4 * GIB), pack], { target })[0].parsed.releaseGroup, 'DragonTeam')
})

ok('a tag read as the group gives way to the name in the next bracket (TEXHNOLYZE [dual-audio][kuchikirukia])', () => {
  const tex = 'Texhnolyze - 01-22 [480p Hi10p AAC AC3 R2JRip][dual-audio][kuchikirukia]'
  assert.equal(statedGroup('dual-audio', tex), 'kuchikirukia')
  assert.equal(groupStandingRank({ title: tex, parsed: { releaseGroup: 'dual-audio' } }) > 0, true)
  // A tag followed by another tag, a CRC or a technical bracket stays no name.
  assert.equal(statedGroup('Eng-Sub', 'Digimon Adventure tri. 1 Saikai (2015) [BDRip][1080p 10bit][Eng-Sub][Dual-Audio] FLAC'), 'Eng-Sub')
  assert.equal(statedGroup('High Quality', 'Dragon Ball Z - SP1 - Bardock (High Quality)(Multi Audio) [1080p] Blu-Ray Rip'), 'High Quality')
  assert.equal(statedGroup('CR', 'Ai Mai Mi Mousou Catastrophe - 01 [720p][CR].mkv'), 'CR')
  assert.equal(statedGroup('Dual-Audio', 'Show [Dual-Audio][A1B2C3D4]'), 'Dual-Audio')
  assert.equal(statedGroup('Dual-Audio', 'Show [Dual-Audio][BD 1080p x265]'), 'Dual-Audio')
  // A bracket naming the show is an alias, not a group (Uma Musume: Cinderella Gray, replay of ba45c828).
  assert.equal(statedGroup('Multi-Subs', 'Uma Musume Cinderella Gray S01 1080p BDRip DDP5.1 x264 (Vol 1-4) (Multi-Subs) (Umamusume: Cinderella Gray)'), 'Multi-Subs')
  assert.equal(statedGroup('Dual-Audio', 'Mushishi [Dual-Audio] (Mushishi)'), 'Dual-Audio')
  assert.equal(statedGroup('Dual-Audio', 'Show [Dual-Audio] (Shingeki no Kyojin Season)'), 'Dual-Audio')
  // A real group is never touched.
  assert.equal(statedGroup('Judas', '[Judas] Show [Dual-Audio][Other]'), 'Judas')
})

ok('a TV episode past 999 holds another work for a film (Meitantei Conan: Tenkuu no Lost Ship, S01E1141)', () => {
  const target = { format: 'MOVIE', episodes: 1, duration: 100 }
  const tv = row('VARYG', 'Detective Conan S01E1141 The Mori Family House Sits 1080p CR WEB-DL AAC2.0 H 264-VARYG (Meitantei Conan Movie 14: Tenkuu no Lost Ship)', 1.4 * GIB)
  const own = row('denisplay', '[denisplay] Detective Conan Movie 14 - The Lost Ship in the Sky (2010) [20th] [1080p] [AV1]', 1.5 * GIB)
  assert.ok(spanExceedsTarget(tv, target) && !spanExceedsTarget(own, target))
  assert.equal(order([tv, own], { target })[0], own)
})

// The walk's set-aside rules (v20 `setAsideOutranks`, v21's held return) weigh standing with line coverage below SeaDex and the pin.
const { setAsideOutranks, healthView } = await import('./verifiedSelection.js')
ok('a set-aside lone single never outranks a delivery that carries the show on group standing; SeaDex still does', () => {
  const target = { format: 'TV', episodes: 12, nextEpisode: 1, anilistId: 1 }
  const opts = { ...standingOptions(target, { autoGrabSize: 'standard' }), target }
  const live = (seeders) => ({ status: 'measured_live', seeders })
  const pick = (group, title, size, lineRun, item = {}) => ({ item: { title, size, seeders: 20, releaseGroup: group, ...item }, parsed: { releaseGroup: group }, lineRun })
  const knownLone = healthView(pick('Erai-raws', '[Erai-raws] Show - 01 [1080p]', 1.4 * GIB, 1), live(20))
  const namedLine = healthView(pick('Quillrip', '[Quillrip] Show - 01 [1080p]', 1.2 * GIB, 12), live(20))
  assert.equal(setAsideOutranks(knownLone, namedLine, opts), null)
  assert.equal(setAsideOutranks(namedLine, knownLone, opts), 'standing')
  const seadexLone = healthView(pick('Quillrip', '[Quillrip] Show - 01 [BD 1080p]', 1.4 * GIB, 1, { seadex: true }), live(20))
  assert.equal(setAsideOutranks(seadexLone, namedLine, opts), 'standing')
  // A 24-episode span for a 12-episode entry holds another work: no line of this one.
  const otherWork = healthView(pick('Quillrip', '[Quillrip] Show - 01 ~ 24 [1080p]', 30 * GIB, 24), live(20))
  assert.equal(setAsideOutranks(otherWork, knownLone, opts), null)
})

// v86's held return (`bestHeldRelease`, walk v21): the proven release the walk delivers when it would end empty, by the picker's order.
const { bestHeldRelease, rankRow, rankOptions } = await import('./verifiedSelection.js')
ok('the held return delivers the release that carries the show, not a known group\'s lone single (v86)', () => {
  const target = { format: 'TV', episodes: 12, nextEpisode: 1, anilistId: 1 }
  const settings = { autoGrabSize: 'standard' }
  const live = { status: 'measured_live', seeders: 20 }
  const pick = (group, title, size, lineRun) => ({ item: { title, size, seeders: 20, releaseGroup: group }, parsed: { releaseGroup: group, episodeNumber: '1' }, lineRun })
  const held = (index, result) => ({ index, bytes: result.item.size, view: healthView(result, live), row: rankRow(result, target) })
  const knownLone = pick('Erai-raws', '[Erai-raws] Show - 01 [1080p]', 1.4 * GIB, 1)
  const namedLine = pick('Quillrip', '[Quillrip] Show - 01 [1080p]', 1.2 * GIB, 12)
  const best = bestHeldRelease([held(0, knownLone), held(1, namedLine)], rankOptions(target, settings), { ...standingOptions(target, settings), target })
  assert.equal(best.index, 1)
})

// Benchmark profile v94 (`continuityOrder`): a replay of an older profile (`legacyStanding`) ranks and holds as it ran.
const { standingBelowPending: below, standingOptions: standingOpts } = await import('./verifiedSelection.js')
ok('a replay of a profile before v94 keeps the order and the group rules it ran (legacyStanding)', () => {
  const target = { format: 'TV', episodes: 12, nextEpisode: 1, anilistId: 1 }
  const legacy = (r) => ({ ...r, legacyStanding: true })
  // The continuity order puts the named release carrying the show first; v86 put the known group first.
  const knownLone = row('Erai-raws', '[Erai-raws] Show - 01 [1080p]', 1.4 * GIB, { lineRun: 1 })
  const namedLine = row('Quillrip', '[Quillrip] Show - 01 [1080p]', 1.2 * GIB, { lineRun: 12 })
  assert.equal(order([knownLone, namedLine], { target })[0], namedLine)
  assert.equal(order([legacy(namedLine), legacy(knownLone)], { target, legacyStanding: true })[0].parsed.releaseGroup, 'Erai-raws')
  // Group rules: a tag read as the group is no name now, a named group before v94; an owner-named group is known now only.
  const tagged = { title: 'Show (2015) [BDRip][Eng-Sub][Dual-Audio]', parsed: { releaseGroup: 'Eng-Sub' } }
  assert.deepEqual([groupStandingRank(tagged), groupStandingRank(legacy(tagged))], [0, 1])
  const owner = { title: '[Kametsu] Show - 01', parsed: { releaseGroup: 'Kametsu' } }
  assert.equal(groupStandingRank(owner), 2)
  const tex = { title: 'Texhnolyze - 01-22 [480p][dual-audio][kuchikirukia]', parsed: { releaseGroup: 'dual-audio' } }
  assert.equal(groupStandingRank(legacy(tex)), 1)
  // The hold: before v94 it compared standing alone (known first); now the continuity order.
  const opts = { ...standingOpts(target, { autoGrabSize: 'standard' }), target }
  assert.equal(below([knownLone], namedLine, opts), false)
  assert.equal(below([legacy(knownLone)], legacy(namedLine), { ...opts, legacyStanding: true }), true)
})

console.log(`line coverage selftest: ${passed} passed`)
