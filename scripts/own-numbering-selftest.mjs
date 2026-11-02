// Real AutoGrab attempts the refusal audit of full-9a17c728 judged wrong refusals, read in the numbering the release itself
// states, beside the audit's right refusals of the same shape. Each case is replayed through the synchronous inspection AutoGrab
// and the benchmark probe run (`manifestInspection`), from fixtures/ownNumbering.corpus.mjs.
import assert from 'node:assert/strict'
import { manifestInspection } from '../common/modules/seasonal/grab/candidateInspection.js'
import { ownTitleSeasonNamed, verifyBenchmarkCandidate } from '../common/modules/seasonal/grab/benchmarkVerifier.js'
import corpus from '../common/modules/seasonal/grab/fixtures/ownNumbering.corpus.mjs'

const inspect = (key, edit = (c) => c) => {
  const c = edit(structuredClone(corpus[key]))
  assert.ok(c, `fixture ${key}`)
  const result = manifestInspection(c.item, c.target, c.manifest, { catalogReference: c.catalogReference })
  const leaves = result.delivery.selectedFileIndexes.map((index) => c.manifest.files[index].path.split('/').pop())
  return { verdict: result.verification.verdict, leaves, result }
}
const verifies = (key, leaf, label, edit) => {
  const { verdict, leaves, result } = inspect(key, edit)
  assert.deepEqual(leaves, [leaf], `${label}: selected ${JSON.stringify(leaves)}`)
  assert.equal(verdict, 'verified', `${label}: ${JSON.stringify([result.verification.conflicts, result.verification.uncertainties])}`)
}
const refused = (key, label, edit) => {
  const { verdict, leaves } = inspect(key, edit)
  assert.notEqual(verdict, 'verified', `${label}: ${JSON.stringify(leaves)}`)
}

// Tokyo Ghoul:re 2 (TVDB S03E13-E24 after the 12 of `Tokyo Ghoul:re`; ani.zip's absolute counts the whole franchise, 37). A line
// naming the prequel numbers the target on from the prequel's run (`Tokyo Ghoul re - 13`), as TVDB does: key 1 is its 13.
verifies('102351:5', 'Tokyo Ghoul re - 13 (1920x1080 HEVC2 AAC).mkv', 'Tokyo Ghoul re - 13 (single)')
verifies('102351:4', 'Tokyo Ghoul re - 13 (1920x1080 HEVC2 AAC).mkv', 'Tokyo Ghoul re 13-24 (Batch)')
// Guards: with no TVDB count corroborating the prequel's run, the prequel's name proves nothing; nor a line out before the key aired
// (a bonus 13th of the prequel); nor for an extra, whose TVDB number is a season-0 slot.
refused('102351:5', 'Tokyo Ghoul re - 13 without TVDB numbering', (c) => ({ ...c, target: { ...c.target, mappedEpisode: null, mappedSeason: null } }))
refused('102351:5', 'Tokyo Ghoul re - 13 out before the key aired', (c) => ({ ...c, item: { ...c.item, pubDate: '2018-06-20T00:00:00.000Z' } }))
refused('102351:5', 'Tokyo Ghoul re - 13 for an OVA', (c) => ({ ...c, target: { ...c.target, format: 'OVA' } }))
// The prequel's own episode stays the prequel's.
refused('102351:5', 'Tokyo Ghoul re - 01', (c) => {
  const rename = (s) => s.replace(' - 13 ', ' - 01 ')
  return { ...c, item: { ...c.item, title: rename(c.item.title) }, manifest: { ...c.manifest, name: rename(c.manifest.name),
    files: c.manifest.files.map((file) => ({ ...file, path: rename(file.path) })) } }
})
console.log('PASS own numbering: a prequel-named line numbered on as TVDB numbers the key')

// `[DB] Tokyo Ghoul:re 2nd Season`: the target's own title states season 2 (`Tokyo Ghoul:re 2`), TVDB files it under season 3. The
// folder `Tokyo Ghoul re 2nd Season/` (`Tokyo Ghoul Re Season 2/`) names the target by that title and season, no other one.
assert.equal(ownTitleSeasonNamed('Tokyo Ghoul re 2nd Season', corpus['102351:0'].target), 2)
assert.equal(ownTitleSeasonNamed('[DB] Tokyo Ghoul:re 2nd Season [Dual Audio 10bit BD1080p][HEVC-x265]', corpus['102351:0'].target), 2)
assert.equal(ownTitleSeasonNamed('Tokyo Ghoul 2nd Season', corpus['102351:0'].target), null, 'the franchise head\'s season 2 is Root A')
assert.equal(ownTitleSeasonNamed('Tokyo Ghoul re 3rd Season', corpus['102351:0'].target), null, 'no own title states season 3 of :re')
verifies('102351:0', '[DB]Tokyo Ghoul re 2nd Season_-_01_(Dual Audio_10bit_BD1080p_x265).mkv', '[DB] Tokyo Ghoul:re 2nd Season BD')
verifies('102351:2', '[DB]Tokyo Ghoul re 2nd Season_-_01_(Dual Audio_10bit_WEB720p_x265).mkv', '[DB] Tokyo Ghoul:re 2nd Season 720p')
// Guards: a folder of the franchise head's season 2 (`Tokyo Ghoul 2nd Season/`, Root A) still vetoes its files; so does the own
// title's season for a target with no title stating it.
const headFolder = (c) => {
  const rename = (s) => s.replace(/Tokyo Ghoul re 2nd Season(?=\/)/g, 'Tokyo Ghoul 2nd Season').replace(/Tokyo Ghoul re 2nd Season_-_/g, 'Tokyo Ghoul 2nd Season_-_')
  return { ...c, item: { ...c.item, title: '[DB] Tokyo Ghoul 2nd Season [Dual Audio 10bit BD1080p][HEVC-x265]' },
    manifest: { ...c.manifest, name: 'Tokyo Ghoul 2nd Season', files: c.manifest.files.map((file) => ({ ...file, path: rename(file.path) })) } }
}
refused('102351:0', 'Tokyo Ghoul 2nd Season (Root A) for :re 2', headFolder)
refused('102351:0', ':re 2nd Season for a target no title of which states season 2', (c) => ({ ...c, target: { ...c.target,
  title: 'Tokyo Ghoul:re', english: 'Tokyo Ghoul:re', displayTitle: 'Tokyo Ghoul:re', rawSearchTitles: ['Tokyo Ghoul:re'],
  titles: c.target.titles.filter((title) => !/re\s*(?:2|vol)/i.test(title)) } }))
console.log('PASS own numbering: a folder naming the target by its own title\'s season')

// The audit's right refusals of the same detector stay refused: the AT catalog files them under other works.
refused('102351:1', '[HorribleSubs] Tokyo Ghoul re - 13 (AT files it under :re; the catalog referee\'s)')
refused('893:6', 'Super Dragon Ball Heroes - Meteor Mission (Batch) for Dragon Ball: Saikyou e no Michi')
refused('2459:2', 'Maison Ikkoku (BDRip) for Maison Ikkoku: Bangai-hen')
console.log('PASS own numbering: right refusals of the same shape')

// A kind word as one item of a package's list is what the package holds, left to its files: the listing verifier doubts it, never
// refuses it (`listedItem`). Its first item too (`(Special + S1-S2 + OVA)`), a film word in `S1+S2+S3+Movies+OVAs`, and `TV Series` in
// `Complete Movie, OVA, TV Series`.
const pooled = (show, prefix) => {
  const key = Object.keys(corpus).find((k) => k.startsWith(`${show}:pool:${prefix}`))
  assert.ok(key, `fixture ${show}:pool:${prefix}`)
  return corpus[key]
}
const listing = (c, title = c.item.title) => verifyBenchmarkCandidate({ ...c.item, title }, structuredClone(c.target))
const listedOnly = (c, label) => {
  const v = listing(c)
  assert.equal(v.verdict, 'ambiguous', `${label}: ${JSON.stringify([v.conflicts, v.uncertainties])}`)
}
const refusedFor = (c, conflict, label, title) => {
  const v = listing(c, title)
  assert.ok(v.conflicts.includes(conflict), `${label}: ${JSON.stringify([v.conflicts, v.uncertainties])}`)
}
const ubw = pooled(19603, '[AkihitoSubs]')
listedOnly(ubw, 'UBW (Special + S1-S2 + OVA)')
listedOnly(pooled(87486, '[Tenrai-Sensei]'), 'My Hero Academia S1+S2+S3+Movies+OVAs for an OVA')
listedOnly(pooled(1796, 'CRUSHER JOE'), 'Complete Movie, OVA, TV Series for Dirty Pair (Movie)')
// Guards: `TV Series` that is no list item still names the series for a film (the audit's right refusals), and a kind word standing
// on its own still names the work.
refusedFor(pooled(892, 'Dragon Ball GT'), 'tv_for_non_tv_target', 'Dragon Ball GT (TV Series 1996-1997) for the 1986 film')
refusedFor(pooled(155, 'X 1999'), 'tv_for_non_tv_target', 'X 1999 - TV Series for the film')
refusedFor(pooled(155017, '[Anime Time]'), 'tv_for_non_tv_target', 'Black Clover (TV) - Full Series for a special')
refusedFor(ubw, 'work_kind_for_series', 'UBW (Special) alone', '[AkihitoSubs] Fate Stay Night: Unlimited Blade Works (Special) [BDRip 1920x1080 x265 10Bit AC3]')
refusedFor(ubw, 'work_kind_for_series', 'UBW Special, 1080p', 'Fate Stay Night: Unlimited Blade Works Special, 1080p')
refusedFor(pooled(87486, '[Tenrai-Sensei]'), 'movie_for_extra_target', 'My Hero Academia Movie alone for an OVA',
  '[Tenrai-Sensei] My Hero Academia (Boku no Hero Academia) Movies [BD][1080p][HEVC 10bit x265][Dual Audio]V2')
console.log('PASS own numbering: a kind word listed among a package\'s contents')

// Fate/stay night: Unlimited Blade Works: AniList's key 1 is the #00 Prologue, TVDB's S00E01 before its S01E01 (`prologueFirstKey`).
// The number asked for reads `1x01` / `Ep01` (TVDB's S01E01, the key after it), which prove nothing: the file in the prologue's slot
// does (`1x00`, `Ep00`).
verifies('19603:2', 'Fate Stay Night Unlimited Blade Works 1x00.mkv', '[Cerberus] UBW S1 + S2 + Special')
verifies('19603:14', '[Exiled-Destiny]_Fate_Stay_Night_Unlimited_Blade_Works_Ep00_(64178239).mkv', '[Exiled-Destiny] UBW')
// Guards: the prologue's slot is no key for a target TVDB numbers from its S01E01 (no scene slot); TVDB's season-0 file stays a
// special's (`S00E01 - Prologue`: season_zero_for_non_extra is not relaxed); a pack numbering the prologue as `EP01` proves nothing;
// a `- 00` of a work AniList catalogues apart (Zenonzard's Episode 0) is not the key.
assert.ok(!inspect('19603:2', (c) => ({ ...c, target: { ...c.target, sceneNumbering: null } })).leaves.includes('Fate Stay Night Unlimited Blade Works 1x00.mkv'),
  '[Cerberus] UBW 1x00 without a scene slot')
refused('19603:0', '[Tenrai-Sensei] UBW S00E01 - Prologue')
refused('19603:10', '[Animedb.io] UBW EP01')
// Zenonzard's mapping keys that Episode 0 before the ONA's own nine (keys to 10, `prologueOutsideCount`): its `- 01` is key 1.
verifies('112033:1', 'Zenonzard The Animation - 01.mkv', 'Zenonzard The Animation - 01 beside its own Episode 0 entry, not its - 00')
console.log('PASS own numbering: a prologue key in its slot numbered 00')

// Aa! Megami-sama! (2011), an OVA of 3: `[Tenrai-Sensei] Ah! My Goddess! S1+S2+Movie+OVAs` holds the franchise's twelve specials as
// `Specials/Ah! My Goddess - S00E01..E12`, the 2011 OVA as S00E10-E12 (`specialsRunOutrunsTarget`). Its S00E01 is the 1993 OVA's
// `Moonlight And Cherry Blossoms`: the number counts the franchise's specials, no key of the target. Its key 1 is `S00E10 - Always
// Together`, its own title (`episodeTitleProof`).
const goddess = '9611@failonly-309abe55:1'
verifies(goddess, 'Ah! My Goddess - S00E10 - Always Together.mkv', '[Tenrai-Sensei] Ah! My Goddess! S1+S2+Movie+OVAs for the 2011 OVA')
// Guards: without the own-titled file the pack proves nothing (S00E01 stays unproven); a season 0 holding no more numbers than the
// target has episodes, named as the target, is its own run and still reads by number.
refused(goddess, 'the franchise pack without S00E10', (c) => ({ ...c, manifest: { ...c.manifest, files: c.manifest.files.filter((file) => !/S00E10/.test(file.path)) } }))
{
  const ownRun = (c) => {
    const files = c.manifest.files.filter((file) => /S00E1[0-2]/.test(file.path))
      .map((file) => ({ ...file, path: file.path.replace(/Ah! My Goddess - S00E1(\d) - [^/]*\.mkv$/, (m, d) => `Ah! My Goddess (2011) - S00E0${Number(d) + 1}.mkv`) }))
    return { ...c, manifest: { ...c.manifest, files } }
  }
  verifies(goddess, 'Ah! My Goddess (2011) - S00E01.mkv', 'the 2011 OVA alone as S00E01-E03', ownRun)
}
// Ladies versus Butlers! Specials (6): its pack's season 0 is the six `Special N` and a `Tokuten Disc Music Clip` bonus, no franchise
// run: `S00E01 - Special 1` still reads by number. Girls und Panzer der Film: Alice War!: the franchise pack's `S00E01 - Introductions!`
// is no key of it.
verifies('8302@full-5cc4f3c1:0', 'Ladies Versus Butlers! (2010) - S00E01 - Special 1 [Bluray-1080p][Opus 2.0][AV1]-BlackRabbit.mkv', '[BlackRabbit] Ladies Versus Butlers! (2010) - S00')
refused('21649@full-5cc4f3c1:3', '[Sav1or] Girls und Panzer + OVAs + Movies for Alice War!')
console.log('PASS own numbering: a franchise pack\'s season 0 counts its specials, not one extra\'s keys')

// A line naming the target by an own title stating its season (`ownTitleSeasonNamed`), where TVDB files it under another: the
// sub-series' own numbering, no other season. Monogatari Series: Second Season (TVDB S3), Owarimonogatari (Ge) (`Owarimonogatari
// Second Season`, TVDB S5).
verifies('17074:10', '[OZR] Monogatari Series Second Season - 01 (BD 1080p HEVC FLAC) [DCDF62FD].mkv', '[OZR] Monogatari Series Second Season')
verifies('21745:0', '[OZR] Owarimonogatari Second Season - 01 (BD 1080p HEVC FLAC) [5C552615].mkv', '[OZR] Owarimonogatari Second Season')
// Guards: a bare season token spells no own title and may count TVDB's seasons (`Fairy Tail S2 - 01`, TVDB's S2E01 of the 2009
// series as well as HorribleSubs' name for FAIRY TAIL (2014), `Fairy Tail Season 2`): it stays refused. The same releases for the
// works around them (the 2009 Fairy Tail, the 2018 one; Nisemonogatari and Owarimonogatari, Monogatari's prequel and sequel; the
// first Owarimonogatari) stay refused: no title of theirs states that season.
refused('20626:0', '[HorribleSubs] Fairy Tail S2 (01-102) for FAIRY TAIL (2014)')
const asTarget = (other) => (c) => ({ ...c, target: structuredClone(corpus[other].target) })
for (const [key, other, label] of [['20626:0', '6702:target', 'Fairy Tail S2 for FAIRY TAIL (2009)'], ['20626:0', '99749:target', 'Fairy Tail S2 for FAIRY TAIL (2018)'],
  ['17074:10', '11597:target', 'Monogatari Series Second Season for Nisemonogatari'], ['17074:10', '21262:target', 'Monogatari Series Second Season for Owarimonogatari'],
  ['21745:0', '21262:target', 'Owarimonogatari Second Season for the first Owarimonogatari']]) refused(key, label, asTarget(other))
console.log('PASS own numbering: a line naming the target by its own title\'s season, TVDB filing it under another')

// Name and numbering shapes the PASS-row refusal audit judged human-acceptable (pass-refusal-audit/examples.md). Each case names the
// target in full; each guard keeps one fact away and must stay refused.
const renamed = (from, to) => (c) => {
  const rename = (s) => s.split(from).join(to)
  return { ...c, item: { ...c.item, title: rename(c.item.title) }, manifest: { ...c.manifest, name: rename(c.manifest.name || ''),
    files: c.manifest.files.map((file) => ({ ...file, path: rename(file.path) })) } }
}
const retarget = (fields) => (c) => ({ ...c, target: { ...c.target, ...fields } })
const lineRead = (key, title) => verifyBenchmarkCandidate({ title, isPack: false }, structuredClone(corpus[key].target)).verdict

// A scene file's closing tags and group (`...1080p.CR.WEB-DL.DUAL.AAC2.0.H.264.MSubs-ToonsHub.mkv`) are no words of its name: Youjo
// Senki: Sabaku no Pasta Daisakusen, TVDB's S00E17 (`Saga of Tanya the Evil S00E17 Operation Desert Pasta`).
const tanya = '135866:0'
verifies(tanya, 'Saga.of.Tanya.the.Evil.S00E17.Operation.Desert.Pasta.1080p.CR.WEB-DL.DUAL.AAC2.0.H.264.MSubs-ToonsHub.mkv', '[ToonsHub] Saga of Tanya the Evil S00E17 Operation Desert Pasta')
// Guards: another season-0 number than TVDB's of it; words before the tags spelling part of the title, none of it, or more of it;
// the parent's TV episode under the head.
refused(tanya, 'Tanya S00E05 Operation Desert Pasta (TVDB says 17)', renamed('S00E17', 'S00E05'))
for (const line of ['Saga.of.Tanya.the.Evil.S00E17.Operation.Desert.1080p.CR.WEB-DL.H.264-ToonsHub.mkv', 'Saga.of.Tanya.the.Evil.S00E17.1080p.CR.WEB-DL.H.264-ToonsHub.mkv',
  'Saga.of.Tanya.the.Evil.S00E17.Operation.Desert.Pasta.Extended.1080p.CR.WEB-DL.H.264-ToonsHub.mkv', 'Saga.of.Tanya.the.Evil.S01E01.1080p.CR.WEB-DL.H.264-ToonsHub.mkv']) {
  assert.notEqual(lineRead(tanya, line), 'verified', line)
}
console.log('PASS own numbering: a scene name\'s copy tags and group are no words of its name')

// A one-episode extra named whole across its season-0 place (`Toradora! S00E05 - OVA - Bentou Battle` for `Toradora!: Bento Battle`,
// no TVDB number of it): the number is its place among the series' specials, the title says which work it is.
const toradora = '11553:0'
verifies(toradora, '[WOR] Toradora! S00E05 - OVA - Bentou Battle [BD HEVC 1080p FLAC].mkv', '[WOR] Toradora! OAV for Bentou no Gokui')
// Guards: another special's title at that place; the place alone (no title past it); ani.zip's TVDB number of the OVA another; an
// extra of two episodes, whose number says which one.
refused(toradora, 'Toradora! S00E03 - SOS! for Bentou no Gokui', renamed('S00E05 - OVA - Bentou Battle', 'S00E03 - SOS! Kuishinbo Banbanzai'))
refused(toradora, 'Toradora! S00E05 - OVA, no title', renamed('S00E05 - OVA - Bentou Battle', 'S00E05 - OVA'))
refused(toradora, 'Toradora! S00E05 with TVDB\'s S00E03', retarget({ mappedEpisode: 3 }))
refused(toradora, 'Toradora! S00E05 for a two-episode extra', retarget({ episodes: 2 }))
console.log('PASS own numbering: a one-episode extra named whole across its season-0 place')

// The year the target's own episode aired (`.hack//Quantum [1080p;H265] (2010)/`: episode 1 out 2010-11-26, AniList's start January
// 2011) is its own year.
const quantum = '9332:0'
verifies(quantum, 'hack⁄ ⁄Quantum - S00E01.mkv', '[GERMini] .hack//Quantum OVA (2010)')
// Guards (the file's own reading; a package closed by its count settles a year doubt by itself): a work answering to its names
// premiered that year; its episode aired in the catalogue's year after all.
{
  const line = 'hack⁄ ⁄Quantum [1080p;H265] (2010)/hack⁄ ⁄Quantum - S00E01.mkv'
  const yearDoubt = (target) => verifyBenchmarkCandidate({ title: line, isPack: false }, target).uncertainties.includes('unproven_title_year')
  const own = structuredClone(corpus[quantum].target)
  assert.equal(yearDoubt(own), false, '.hack//Quantum (2010): the year its episode aired')
  assert.ok(yearDoubt({ ...own, aliasOwners: [...(own.aliasOwners || []), { key: 'hackquantum|1|1', id: 1, episodes: 3, year: 2010, format: 'OVA' }] }), 'beside a 2010 homonym')
  assert.ok(yearDoubt({ ...own, episodeAirDate: '2011-01-27T15:00:00.000Z' }), 'its episode aired in 2011')
}
console.log('PASS own numbering: the year the target\'s own episode aired')

// The franchise head an own title and the prequel's open on, each closing in its own installment word (`My Teen Romantic Comedy SNAFU`
// of `... SNAFU Climax!` and `... SNAFU TOO!`), with TVDB's season of the target (`S03E01`, Oregairu Kan).
const kan = '108489:0'
verifies(kan, '[shiggy] My Teen Romantic Comedy SNAFU - S03E01 (BDRip 1920x1080 HEVC FLAC) [9F627DF0].mkv', '[shiggy] My Teen Romantic Comedy SNAFU Season 3')
// Guards: the prequel's season under the head; the same line for a target TVDB files under season 2.
refused(kan, 'SNAFU S02E01 for Kan', renamed('S03E01', 'S02E01'))
refused(kan, 'SNAFU S03E01 for a season-2 target', retarget({ seasonHint: 2, mappedSeason: 2 }))
console.log('PASS own numbering: a franchise head shared by an own title and the prequel\'s, with TVDB\'s season')

// An OVA run after an OVA run (`Top wo Nerae 2! DIEBUSTER`, `Gunbuster 2`, after the six of `Top wo Nerae! GunBuster`): its season 2
// under the prequel's name (`Gunbuster - S02E01`) is its own.
const diebuster = '1002:0'
verifies(diebuster, '[MiniMTBB] Gunbuster - S02E01 (BD 1080p) [31815DE3].mkv', '[MiniMTBB] Gunbuster S2 for Diebuster')
// Guards: the prequel's own season; the prequel a one-shot; the target a TV series (no OVA run).
refused(diebuster, 'Gunbuster S01E01 for Diebuster', renamed('S02E01', 'S01E01'))
refused(diebuster, 'Gunbuster S02E01 after a one-shot', (c) => ({ ...c, target: { ...c.target,
  relatedTitles: c.target.relatedTitles.map((relation) => relation.relationType === 'PREQUEL' ? { ...relation, episodes: 1 } : relation) } }))
refused(diebuster, 'Gunbuster S02E01 for a TV target', retarget({ format: 'TV' }))
console.log('PASS own numbering: an OVA run\'s season under its OVA-run prequel\'s name')

// A name short of its own title's question mark (`Why the Hell are You Here, Teacher!` for `... Teacher!?`) spells that title, no
// other installment: the season marks repeat one mark (`Maou-sama!!`).
verifies('104325:0', '[NH] Why the Hell are You Here, Teacher! - 01 (BD 1080p x265 10-bit FLAC) [465CAF27].mkv', '[NH] Teacher! - 01 for Nande Koko ni Sensei ga!?')
verifies('113924:0', '[NH] Why the Hell are You Here, Teacher! - 13 (BD 1080p x265 10-bit FLAC) [3DB42227].mkv', '[NH] Teacher! - 13 for the Special')
// Guards: a related work titled with the line's marks; a doubled mark (`Teacher!!`).
refused('104325:0', 'Teacher! beside a related `Teacher!`', (c) => ({ ...c, target: { ...c.target,
  relatedTitles: [...c.target.relatedTitles, { relationType: 'SEQUEL', format: 'TV', year: 2021, episodes: 12, titles: ['Why the Hell are You Here, Teacher!'] }] } }))
refused('104325:0', 'Teacher!! for Teacher!?', renamed('Teacher! - ', 'Teacher!! - '))
console.log('PASS own numbering: a name short of its own title\'s question mark')
