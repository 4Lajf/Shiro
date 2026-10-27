import assert from 'node:assert/strict'
import { classifyDeliveryInspection, inspectCandidateManifest, inspectedCandidate, manifestInspection } from '../common/modules/seasonal/grab/candidateInspection.js'
import { seasonalWantedFileSelection } from '../common/modules/seasonal/grab/deliveryPlan.js'
import { seasonalTargetIsExtra } from '../common/modules/seasonal/grab/benchmarkVerifier.js'
import { prologueFirstKey } from '../common/modules/seasonal/grab/episodeMapping.js'
import { ANIMETOSHO_CATALOG_REFERENCE_VERSION, BASE_SERIES_MAPPING_VERSION, readPrequelBaseMapping } from '../common/modules/seasonal/grab/catalogReference.js'
import verifierClass from '../common/modules/seasonal/grab/fixtures/verifierClass.corpus.mjs'

const hash = 'a'.repeat(40)
const target = { anilistId: 1, titles: ['Example Show'], rawSearchTitles: ['Example Show'],
  format: 'TV', nextEpisode: 1, allowedEpisodes: [1], seasonHint: 1, episodes: 12 }
const item = { title: 'Example Show S01-S02 01-24', infoHash: hash }
const file = path => ({ path, length: 1000 })
const inspect = (files, extra = {}) => inspectCandidateManifest(item, target,
  { infoHash: hash, name: item.title, files: files.map(file), ...extra },
  { fetchImpl: () => { throw new Error('Literal file identity must not need a catalog request') } })

const pack = await inspect(['Example Show S01/Example Show S01E01.mkv',
  'Example Show S02/Example Show S02E01.mkv', 'Example Show S01/Example Show S01E02.mkv'])
assert.equal(pack.verification.verdict, 'verified')
assert.deepEqual(pack.deliverySelectedFileIndexes, [0])
assert.equal(pack.deliveryWholePackFallback, false)

for (const files of [
  ['Example Show S02/Example Show S02E01.mkv'],
  ['Example Show S01/Example Show S01E02.mkv'],
  ['Unrelated Work S01/Unrelated Work S01E01.mkv'],
  ['OVA/Example Show OVA 01.mkv']
]) {
  const result = await inspect(files)
  assert.notEqual(result.verification.verdict, 'verified', files.join(', '))
}
const unsafe = await inspect(['Example Show S01/Example Show S01E01.mkv', 'install.bat'])
assert.equal(unsafe.verification.torrentSafety.verdict, 'rejected')
const swapped = await inspect(['Example Show S01/Example Show S01E01.mkv'], { infoHash: 'b'.repeat(40) })
assert.equal(swapped.verification.verdict, 'contradicted')
console.log('PASS shared candidate inspection: season pack subset, missing episode, other work, OVA, unsafe files, swapped hash')

const ordinalTarget = { ...target, titles: ['Example Show 2nd Season'], rawSearchTitles: ['Example Show 2nd Season'], seasonHint: 2, anidbAid: 239 }
const ordinalItem = { title: 'Example Show Second Season [BD1080p]', infoHash: hash }
const ordinalReference = { version: ANIMETOSHO_CATALOG_REFERENCE_VERSION,
  url: `https://feed.animetosho.net/json?show=torrent&hash=${hash}`, status: 'fetched',
  json: JSON.stringify({ info_hash: hash, anidb_aid: 239, deleted: false }) }
const ordinalFiles = [
  'Example Show Second Season/Extras/Example Show NCOP01.mkv',
  'Example Show Second Season/Example Show Second Season_-_01_(BD1080p).mkv',
  'Example Show Second Season/Example Show Second Season_-_02_(BD1080p).mkv'
]
const ordinalInspection = await inspectCandidateManifest(ordinalItem, ordinalTarget,
  { infoHash: hash, name: ordinalItem.title, files: ordinalFiles.map(file) },
  { catalogReference: ordinalReference, fetchImpl: () => { throw new Error('Saved reference only') } })
assert.deepEqual(ordinalInspection.deliverySelectedFileIndexes, [1])
assert.equal(ordinalInspection.verification.verdict, 'verified')
for (const label of ['Second Season', '2nd Season', 'Second_Season', '2nd_Season']) {
  const names = [`Example ${label}/Example ${label}_-_01_(1080p).mkv`]
  assert.deepEqual(seasonalWantedFileSelection(names, [1], { seasonHint: 2 }).selectedFileIndexes, [0], label)
  assert.deepEqual(seasonalWantedFileSelection(names, [1], { seasonHint: 1 }).selectedFileIndexes, [], label)
}
assert.deepEqual(seasonalWantedFileSelection(['Second Wind/Second Wind - 01.mkv'], [1], { seasonHint: 1 }).selectedFileIndexes, [0])
assert.deepEqual(seasonalWantedFileSelection(['Example Second Season/Season 1/Example S01E01.mkv'], [1], { seasonHint: 2 }).selectedFileIndexes, [])
assert.deepEqual(seasonalWantedFileSelection(['Example First Season/Example - 01.mkv', 'Example Second Season/Example - 01.mkv'], [1]).selectedFileIndexes, [])
console.log('PASS ordinal season delivery: full inspection, episode delimiter, wrong season, nested ownership, literal title, ambiguous seasons')

// The strict report replays the inspection over the recorded selection: the probe inspected the
// selection over its exact picker input, so the replay reads the same publication date and hints.
const recorded = { title: item.title, infoHash: hash, guid: '7',
  strictCandidateInput: { title: item.title, infoHash: hash, guid: 'pool', pubDate: '2020-04-01T00:00:00Z', fileIdx: 2 } }
const inspected = inspectedCandidate(recorded)
assert.equal(inspected.pubDate, '2020-04-01T00:00:00Z')
assert.equal(inspected.fileIdx, 2)
assert.equal(inspected.guid, '7')
const packManifest = { infoHash: hash, name: item.title, files: ['Example Show S01/Example Show S01E01.mkv',
  'Example Show S02/Example Show S02E01.mkv', 'Example Show S01/Example Show S01E02.mkv'].map(file) }
const live = await inspectCandidateManifest(inspected, target, packManifest, { fetchImpl: () => { throw new Error('no catalog request') } })
const replayed = manifestInspection(inspected, target, packManifest)
assert.deepEqual(replayed.verification, live.verification)
assert.deepEqual(replayed.delivery.deliveryPlan, live.deliveryPlan)
assert.deepEqual(replayed.delivery.selectedFileIndexes, live.deliverySelectedFileIndexes)
console.log('PASS strict replay: the recorded selection over its picker input inspects exactly as the live inspection did')

// ani.zip filing the prequel under no AniDB work is a genuine receipt that names no base work.
const prequelTarget = { ...ordinalTarget, relatedTitles: [{ relationType: 'PREQUEL', format: 'TV', id: 77, titles: ['Example Show'] }] }
const prequelManifest = { infoHash: hash, name: ordinalItem.title, files: ordinalFiles.map(file) }
const baseMapping = (mappings) => ({ ...ordinalReference, json: JSON.stringify({ info_hash: hash, anidb_aid: 238, deleted: false }),
  baseSeriesMapping: { version: BASE_SERIES_MAPPING_VERSION, url: 'https://api.ani.zip/mappings?anilist_id=77', status: 'fetched',
    json: JSON.stringify({ mappings }) } })
assert.equal(readPrequelBaseMapping(baseMapping({ anilist_id: 77, anidb_id: 238 }), ordinalItem, prequelTarget, prequelManifest)?.status, 'matched')
assert.equal(readPrequelBaseMapping(baseMapping({ anilist_id: 77, anidb_id: null }), ordinalItem, prequelTarget, prequelManifest)?.status, 'unavailable')
assert.equal(readPrequelBaseMapping(baseMapping({ anilist_id: 78, anidb_id: 238 }), ordinalItem, prequelTarget, prequelManifest)?.status, 'invalid')
console.log('PASS prequel base mapping: matched, no AniDB filing (unavailable), another work (invalid)')

// Real attempts of the full-d4dac591 probe (fixtures/verifierClass.corpus.mjs): the inspection AutoGrab and the strict replay run,
// over the recorded candidate, manifest and exact-hash catalog reference, classified as the torrent walk classifies it.
const realTarget = (key) => structuredClone(verifierClass.targets[key.split(':')[0]])
const inspectReal = (key, mutate = (target) => target, alter = (attempt) => attempt) => {
  const { item, manifest, catalogReference } = alter(structuredClone(verifierClass.attempts[key]))
  const { delivery, verification } = manifestInspection(item, mutate(realTarget(key)), manifest, { catalogReference })
  return {
    cls: classifyDeliveryInspection({ manifest, verification, deliverySelectedFileIndexes: delivery.selectedFileIndexes,
      deliveryWholePackFallback: delivery.wholePackFallback }),
    leaves: delivery.selectedFileIndexes.map((index) => manifest.files[index].path.split('/').pop()),
    verification
  }
}
const accepts = (key, leaf, mutate) => {
  const result = inspectReal(key, mutate)
  assert.equal(result.cls, 'accepted', `${key}: ${JSON.stringify(result.verification.uncertainties)} ${JSON.stringify(result.verification.conflicts)}`)
  assert.deepEqual(result.leaves, [leaf], key)
}
const refuses = (key, mutate) => assert.notEqual(inspectReal(key, mutate).cls, 'accepted', key)

// An AniList format tag closing the target's own title (`BASTARD!!: Ankoku no Hakaishin (ONA)`, told from the 1992 OVA so) states the
// format the 24-episode ONA already has: it names no parent, and the series' episode 1 is no extra's.
assert.equal(seasonalTargetIsExtra(realTarget('144677:0')), false, 'BASTARD!! (ONA)')
accepts('144677:0', '[Erai-raws] Bastard Ankoku no Hakaishin (2022) - 01 [1080p][Multiple Subtitle][74F520C4].mkv')
accepts('144677:2', 'BASTARD!! Heavy Metal Dark Fantasy - S01E01 - MULTi 1080p WEB x264 -NanDesuKa (NF).mkv')
// A kind word the title states outside the tag keeps it an extra: `Show ONA` written so, a parent's `Show Mini (ONA)`, another format's
// tag (`Show (OVA)` on an ONA).
const respelled = (spell) => (target) => ({ ...target, titles: target.titles.map((title) => title === 'BASTARD!!: Ankoku no Hakaishin (ONA)' ? spell : title) })
for (const spell of ['BASTARD!!: Ankoku no Hakaishin ONA', 'BASTARD!!: Ankoku no Hakaishin Mini (ONA)', 'BASTARD!!: Ankoku no Hakaishin (OVA)']) {
  assert.equal(seasonalTargetIsExtra(respelled(spell)(realTarget('144677:0'))), true, spell)
}
refuses('144677:0', respelled('BASTARD!!: Ankoku no Hakaishin Mini (ONA)'))
console.log('PASS real attempts: an own format tag names no parent (BASTARD!! (ONA)); kind words outside the tag still do')

// A prologue key a group numbers `00` (`prologueFirstKey`: TVDB's S00E01 before its S01E01, AniList's key 2) is the key itself, read
// beside its folder too (`[FFF] Saenai Heroine no Sodatekata - 00`). Not where AniList catalogues the prologue as a one-episode prequel
// of its own (`Zenonzard: THE ANIMATION - Episode 0`): `[DeadFish] Zenonzard The Animation - 00 - ONA` is that entry's.
assert.equal(prologueFirstKey(realTarget('20657:1')), true, 'Saekano prologue')
assert.equal(prologueFirstKey(realTarget('112033:2')), false, 'Zenonzard prologue catalogued apart')
accepts('20657:1', '[FFF] Saenai Heroine no Sodatekata - 00 [BD][1080p-FLAC][77E75F7F].mkv')
refuses('112033:2')
console.log('PASS real attempts: a prologue key numbered 00 (Saekano); not one AniList catalogues apart (Zenonzard Episode 0)')

// A multi-episode extra numbered as a plain run (the 12-episode OVA `[UTW]_Carnival_Phantasm_-_01`, its specials beside it): when the
// extra's reading proves nothing, the plain numbered file the oracle proves alone. A one-episode special keeps its kind's reading: in
// `[Erai-raws] Tian Guan Ci Fu - 01 ~ 11`, `- 01` is the series' episode 1, never the Special.
accepts('10012:1', '[UTW]_Carnival_Phantasm_-_01_[BD][h264-1080p_FLAC][AD3F6682].mkv')
// In its parent's pack, the special's file is the one the pack marks as an extra's (`- SP`), never the parent's `- 01` (`extraParentPack`).
accepts('126356:0', '[Erai-raws] Tian Guan Ci Fu - SP [720p][Multiple Subtitle][0A4FB1B1].mkv')
for (const episodes of [1, 2]) {
  assert.notDeepEqual(inspectReal('126356:0', (target) => ({ ...target, episodes })).leaves, ['[Erai-raws] Tian Guan Ci Fu - 01 [720p][Multiple Subtitle][D9DEC4E1].mkv'], `Tian Guan Ci Fu - 01 (${episodes})`)
}
console.log('PASS real attempts: a multi-episode extra numbered plainly (Carnival Phantasm); not a special\'s parent\'s `- 01` (Tian Guan Ci Fu)')

// An exact-hash catalog episode proof for a torrent's sole video, read with no conflict and no doubt, names a release spelling the work
// its own way (Doraemon films by number or English title, `Baby Princess 3D Paradise Love 01v0`, `Omoi no Kakera OVA`, `Black Clover
// OVA`); not a file whose own name is a related work's title (`[Saiko]Kinnikuman Nisei 01`, the prequel's name, at Kinnikuman II Sei:
// ULTIMATE MUSCLE).
for (const [key, leaf] of [
  ['2673:0', "Doraemon Movie 27 - Nobita's New Great Adventure into the Underworld - The Seven Magic Users (2007).mkv"],
  ['87438:0', 'Doraemon Movie 36 - Nobita and the Birth of Japan (2016) [A7ED3DBF].mkv'],
  ['126783:0', '[Anime Land] Doraemon Movie 41 - Nobita no Little Star Wars (BDRip 1080p HEVC EAC3) [E527EF75].mkv'],
  ['10196:0', '[FBI] Baby Princess 3D Paradise Love 01v0 [BD][1080p-AAC][8EABB153].mkv'],
  ['21736:0', 'Omoi no Kakera OVA sub [MovingLines][1080].mkv'],
  ['87528:1', '[UrbanTbc] Black Clover OVA [576P].mkv']
]) accepts(key, leaf)
refuses('5967:1')
// (The prequel's title is what refuses it: without that relation the same proof names the file.)
accepts('5967:1', '[Saiko]Kinnikuman Nisei 01[Dual Subs].mkv', (target) => ({ ...target, relatedTitles: target.relatedTitles.filter((relation) => relation.relationType !== 'PREQUEL') }))
console.log("PASS real attempts: an exact-hash episode proof names a sole video spelled its own way; not one named as a related work")

// A title qualifier only the listing's headline adds (`[SakuraCircle] Saimin Seishidou - 01 (OVA催眠性指導 ＃1 小幡優衣の場合) - English
// Softsubs`) is settled when the torrent's own name verifies and its files are proven; not when the torrent is named by that headline.
for (const [key, leaf] of [
  ['113947:0', '[ero-teca.blogspot.com] Hajimete no Hitozuma - 01 (1280x720).mp4'],
  ['104451:1', '[SakuraCircle] Saimin Seishidou - 01 (DVD 720x480 h264 AAC) [E7214161].mkv'],
  ['142117:1', '[SakuraCircle] Kimi wa Yasashiku Netorareru The Animation - 01 (DVD 720x480 h264 AAC) [6AB4365B].mkv']
]) {
  accepts(key, leaf)
  const headlineNamed = inspectReal(key, undefined, (attempt) => ({ ...attempt, manifest: { ...attempt.manifest, name: attempt.item.title } }))
  assert.notEqual(headlineNamed.cls, 'accepted', `${key} named by its headline`)
  assert.ok(headlineNamed.verification.uncertainties.includes('candidate_unproven_title_qualifier'), `${key} named by its headline`)
}
console.log('PASS real attempts: a listing-only title qualifier settled by the torrent name and proven files; not a torrent named so')

// An extra in its serial parent's pack (`extraParentPack`: more plain numbers than the extra has episodes): never the parent's plain `- 01`,
// but the pack's file marked as an extra's, by its kind (`Kuroshitsuji - OVA`, `Chobits_Special`, `- 25 - (OVA) Chibits Special`, `SP01`),
// a half number (`06.5 (SP)`) or a number counted on past the parent's run (`S01e25` after 24 episodes, `- 26` after 25). The pack's lone
// such file is the one-episode extra's when the parent has no other extra out by the torrent (`parentPackLoneExtra`).
for (const [key, leaf] of [
  ['6793:2', 'Black Butler S01e25-25.mkv'],
  ['6793:4', '[Shinsen-Subs]_Kuroshitsuji_-_OVA_[51FDE428].mkv'],
  ['596:0', '[a4e]Chobits_Special[divx5.1.1].ogm'],
  ['596:1', '[AnimeRG] Chobits - 25 - (OVA) Chibits Special Sumomo And Kotoko Deliver [1080p] [x265] [pseudo].mkv'],
  ['5332:0', '[sam] Toshokan Sensou - 06.5 (SP) [BD 1080p FLAC].mkv'],
  ['5332:2', '[Elysium]Toshokan.Sensou.v3.SP01(BD.720p.AAC).mkv'],
  ['4082:1', '[Cleo]Kaibutsu_Oujo_-_26_(Dual Audio_10bit_DVD480p_x265).mkv'],
  ['4082:2', '[Exiled-Destiny]_Princess_Resurrection_Ep26v2_(33B7BE30).mkv']
]) accepts(key, leaf)
// The parent having another extra out by the torrent leaves the lone marked file open: the kind word (Shinsen's `OVA`) states no which;
// a number counted on right past the run is the first extra's, so only an extra premiering before the target competes for it.
const rival = (premiered) => (target) => ({ ...target, relatedTitles: target.relatedTitles.map((relation) => relation.relationType === 'PARENT'
  ? { ...relation, extras: [...(relation.extras || []), { id: 999999, year: Math.floor(premiered / 10000), premiered }] } : relation) })
for (const key of ['6793:4', '596:0', '5332:0']) refuses(key, rival(20090101))
refuses('6793:4', (target) => ({ ...target, relatedTitles: target.relatedTitles.map(({ extras, ...relation }) => relation) }))
refuses('4082:1', rival(20071201))
accepts('4082:1', '[Cleo]Kaibutsu_Oujo_-_26_(Dual Audio_10bit_DVD480p_x265).mkv', rival(20120101))
// Two files the pack marks alike (`- OVA` beside `- OVA 2`) say no which of them the extra is.
const twinned = (attempt) => {
  const files = attempt.manifest.files
  const ova = files.find((file) => /_-_OVA_/.test(file.path))
  return { ...attempt, manifest: { ...attempt.manifest, files: [...files, { ...ova, path: ova.path.replace('_-_OVA_', '_-_OVA_2_'), length: ova.length + 1 }] } }
}
assert.notEqual(inspectReal('6793:4', undefined, twinned).cls, 'accepted', '6793:4 with a second OVA file')
// The parent's own plain numbers are never the extra's: with the extra's marked file gone, nothing is delivered.
const unmarked = (attempt) => ({ ...attempt, manifest: { ...attempt.manifest, files: attempt.manifest.files.filter((file) => !/S01e25-25/.test(file.path)) } })
assert.deepEqual(inspectReal('6793:2', undefined, unmarked).leaves, [], '6793:2 without its counted-on file')
// A run naming only a head of the parent (`[Kametsu] Sekirei - 01..12` + `Sekirei - OVA` for the special of `Sekirei: Pure Engagement`) is
// another season's pack: its OVA is that season's.
refuses('9355:3')
console.log("PASS real attempts: an extra's lone marked file in its parent's pack (Black Butler, Chobits, Toshokan Sensou, Kaibutsu Oujo); not beside a rival extra, a twin file, or the parent's plain numbers")

// AnimeTosho files a torrent of several works under one of them (`[MC] Trinity Seven + OVA`, filed under the series): for a torrent of
// more than one video the row is unavailable as evidence, neither a conflict nor a doubt, and the file proves the target by its own name
// (`Trinity.Seven.S01E13`, the OVA counted on past the 12 episodes). A lone video filed under another work stays contradicted
// (`[Hall_of_C] ... A Will Eternal S2 - Episode 53`, and the OVA's file alone).
accepts('21064:3', 'Trinity.Seven.S01E13.v2.1080p-Hi10p.BluRay.FLAC2.0.x264-MC [5D9F80D5].mkv')
assert.equal(inspectReal('21064:3').verification.catalogConflict?.reason, 'multi_video_catalog_mismatch')
refuses('137742:1')
assert.ok(inspectReal('137742:1').verification.conflicts.includes('catalog_reference_wrong_work'), '137742:1 lone video')
const loneOva = (attempt) => ({ ...attempt, manifest: { ...attempt.manifest, files: attempt.manifest.files.filter((file) => /S01E13/.test(file.path)) } })
assert.ok(inspectReal('21064:3', undefined, loneOva).verification.conflicts.includes('catalog_reference_wrong_work'), '21064:3 as a lone video')
console.log('PASS real attempts: a multi-video torrent filed under another work leaves it to the files (Trinity Seven + OVA); a lone video so filed stays contradicted')
