// Two owner rules on AutoGrab's delivery selector (`seasonalManifestIntentFileSelection` in deliveryPlan.js), run through the
// inspection AutoGrab and the benchmark probe share (`manifestInspection`).
//
// D1/D5, episode 0: a target asking for its episode 0 is the file numbered 0, proven by the same oracle as any episode; the plan never
// drops it (an empty plan stages no intent and the worker takes the whole torrent), and a pack holding no 0 is refused, never taken whole.
//
// B12, extras by release order (owner: "use anilist data or something to see which ova released first and infer based on that and
// assumption that ovas are in order"): a one-episode extra's place among its parent's specials by air date names its file in the parent's
// extras folder numbered by place alone. The order is AniDB's specials list (ani.zip), not AniList's relations: AniList lists CLANNAD's
// extras as Tomoyo-hen and After Story's Kyou-hen, so its first is `S01OVA01`, which is the Summer Vacation episode (session
// extras-by-date, reviewer A). Strict only: the folder in the parent's own season, as many numbered extras as the parent has specials, no
// file naming another work. Real packs: `[Judas] Clannad (Seasons 1-2 + OVAs)` (probe 4059 of full-9a17c728) and the UCCUSS
// `Haiyore! Nyaruko-san` pack (probe 18713); CLANNAD's ani.zip record from the extras-by-date session.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { manifestInspection, classifyDeliveryInspection } from './candidateInspection.js'
import { parentSpecialPlaceFile, seasonalDeliveryPlan } from './deliveryPlan.js'
import { allowedSearchEpisodes, parentSpecialEpisodeTitles, parentSpecialPlace, zeroEpisodeTarget } from './episodeMapping.js'
import { verifyBenchmarkCandidate } from './benchmarkVerifier.js'

const leaf = (path) => String(path).split('/').at(-1)
const inspect = (item, target, manifest) => {
  const inspection = manifestInspection(item, target, manifest)
  const verdict = classifyDeliveryInspection({ manifest, verification: inspection.verification,
    deliverySelectedFileIndexes: inspection.delivery.selectedFileIndexes, deliveryWholePackFallback: inspection.delivery.wholePackFallback })
  return { inspection, verdict, selected: inspection.delivery.selectedFileIndexes.map((index) => leaf(manifest.files[index].path)) }
}
const why = ({ inspection }) => JSON.stringify([inspection.verification.conflicts, inspection.verification.uncertainties])

// ---- Episode 0 ----------------------------------------------------------------------------------------------------------------------
const show = {
  anilistId: 9999901, title: 'Kanojo ga Flag wo Oraretara', english: 'If Her Flag Breaks', displayTitle: 'Kanojo ga Flag wo Oraretara',
  titles: ['Kanojo ga Flag wo Oraretara', 'If Her Flag Breaks'], rawSearchTitles: ['Kanojo ga Flag wo Oraretara', 'If Her Flag Breaks'],
  format: 'TV', episodes: 12, latestAired: 12, startAirDate: '2014-04-06', enabled: true
}
const pack = (name, numbers) => ({ name, infoHash: 'a'.repeat(40),
  files: numbers.map((n, i) => ({ path: `${name}/[Grp] Kanojo ga Flag wo Oraretara - ${n} [BD 1080p].mkv`, length: 1e9 + i })) })
const packItem = (manifest) => ({ title: manifest.name, infoHash: manifest.infoHash, pubDate: '2015-01-01T00:00:00Z' })

// Only a stated 0 is episode 0: `Number(null)` is 0 too.
assert.equal(zeroEpisodeTarget({ nextEpisode: 0 }), true)
assert.equal(zeroEpisodeTarget({ nextEpisode: '0' }), true)
for (const missing of [null, undefined, '', ' ', false]) assert.equal(zeroEpisodeTarget({ nextEpisode: missing }), false, String(missing))
assert.deepEqual(allowedSearchEpisodes({ ...show, nextEpisode: 0 }), [0])
assert.deepEqual(allowedSearchEpisodes({ ...show, nextEpisode: null }), [])
assert.deepEqual(seasonalDeliveryPlan({ ...show, nextEpisode: 0 }, '[Grp] Kanojo ga Flag wo Oraretara (00-12)').wantedEpisodes, [0])
assert.deepEqual(seasonalDeliveryPlan({ ...show, nextEpisode: null }, '[Grp] Kanojo ga Flag wo Oraretara (00-12)').wantedEpisodes, [])
assert.deepEqual(seasonalDeliveryPlan({ ...show, nextEpisode: 1 }, '[Grp] Kanojo ga Flag wo Oraretara (00-12)').wantedEpisodes, [1])

// A pack numbering 00 to 12 (named for its run, or not): episode 0's file is `- 00`, episode 1's `- 01`.
for (const name of ['[Grp] Kanojo ga Flag wo Oraretara (00-12) [BD 1080p]', '[Grp] Kanojo ga Flag wo Oraretara [BD 1080p]']) {
  const manifest = pack(name, ['00', '01', '02', '03'])
  const zero = inspect(packItem(manifest), { ...show, nextEpisode: 0 }, manifest)
  assert.equal(zero.verdict, 'accepted', `${name} episode 0: ${why(zero)}`)
  assert.deepEqual(zero.selected, ['[Grp] Kanojo ga Flag wo Oraretara - 00 [BD 1080p].mkv'])
  const one = inspect(packItem(manifest), { ...show, nextEpisode: 1 }, manifest)
  assert.equal(one.verdict, 'accepted', `${name} episode 1: ${why(one)}`)
  assert.deepEqual(one.selected, ['[Grp] Kanojo ga Flag wo Oraretara - 01 [BD 1080p].mkv'])
}
// A pack holding no episode 0: refused, and never taken whole.
{
  const manifest = pack('[Grp] Kanojo ga Flag wo Oraretara (01-12) [BD 1080p]', ['01', '02', '03'])
  const zero = inspect(packItem(manifest), { ...show, nextEpisode: 0 }, manifest)
  assert.notEqual(zero.verdict, 'accepted')
  assert.deepEqual(zero.selected, [])
  assert.equal(zero.inspection.delivery.wholePackFallback, false)
}
// A single release: `- 00` is episode 0, `- 01` is not.
assert.equal(verifyBenchmarkCandidate({ title: '[Grp] Kanojo ga Flag wo Oraretara - 00 [1080p].mkv', pubDate: '2015-01-01T00:00:00Z' }, { ...show, nextEpisode: 0 }).verdict, 'verified')
assert.notEqual(verifyBenchmarkCandidate({ title: '[Grp] Kanojo ga Flag wo Oraretara - 01 [1080p].mkv', pubDate: '2015-01-01T00:00:00Z' }, { ...show, nextEpisode: 0 }).verdict, 'verified')
console.log('PASS episode 0: its own file, proven; no 0 in the pack is a refusal, never the whole pack')

// ---- Extras by their parent's special order --------------------------------------------------------------------------------------
const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/parentSpecialPlace.fixtures.json', import.meta.url), 'utf8'))
/** The fixture's target with its episode titles built as every target builder now builds them. */
const placedTarget = (fixture, media = fixture.media) =>
  ({ ...fixture.target, episodeTitles: parentSpecialEpisodeTitles(media, fixture.mappings, fixture.parentMappings, 1) ?? undefined })
const files = (manifest, keep) => ({ ...manifest, files: manifest.files.filter((file) => keep(file.path)) })
const rename = (manifest, from, to) => ({ ...manifest, files: manifest.files.map((file) => ({ ...file, path: file.path.replace(from, to) })) })

// Nyaruko OVA (`Yasashii Teki no Shitome-kata`): its parent's only AniDB special, so `OVA 1` in the parent's folder beside the parent's
// own episodes 01-12. `W OVA 2` and `F OVA 3` sit in `S 2/` under the sequels' names.
{
  const fx = fixtures.nyaruko
  const target = placedTarget(fx)
  assert.deepEqual(target.episodeTitles.parentSpecialPlace, { parentAnilistId: 11785, place: 1, count: 1, season: 1 })
  const ok = inspect(fx.item, target, fx.manifest)
  assert.equal(ok.verdict, 'accepted', why(ok))
  assert.deepEqual(ok.selected, ['[UCCUSS] Haiyore! Nyaruko-san OVA 1 (BD 1920x1080p AVC FLAC).mkv'])
  assert.equal(ok.inspection.delivery.parentSpecialPlace, true)
  // Control: without the place the same pack stays unproven (the doubt is whose `Haiyore! Nyaruko-san OVA 1` it is).
  const bare = inspect(fx.item, { ...target, episodeTitles: { ...target.episodeTitles, parentSpecialPlace: undefined } }, fx.manifest)
  assert.notEqual(bare.verdict, 'accepted')
  // The parent with two specials: one numbered file is not its run.
  assert.notEqual(inspect(fx.item, { ...target, episodeTitles: { ...target.episodeTitles,
    parentSpecialPlace: { ...target.episodeTitles.parentSpecialPlace, count: 2 } } }, fx.manifest).verdict, 'accepted')
  // A second kind-named file in the folder numbers the extras its own way: no file names another work, or nothing is read.
  const titled = { ...fx.manifest, files: [...fx.manifest.files, { path: 'Haiyore! Nyaruko-san/[UCCUSS] Haiyore! Nyaruko-san OVA 2 - Bonus (BD).mkv', length: 5e8 }] }
  assert.equal(parentSpecialPlaceFile(titled.files.map((file) => file.path), target), null)
  // Nor under another head (`Nyaruko-san W OVA 1`), nor in a folder stating another season.
  assert.equal(parentSpecialPlaceFile(rename(fx.manifest, 'Nyaruko-san OVA 1', 'Nyaruko-san W OVA 1').files.map((file) => file.path), target), null)
  assert.equal(parentSpecialPlaceFile(rename(fx.manifest, /^Haiyore! Nyaruko-san\/\[UCCUSS\] Haiyore! Nyaruko-san OVA 1/, 'Haiyore! Nyaruko-san/Season 2/[UCCUSS] Haiyore! Nyaruko-san OVA 1')
    .files.map((file) => file.path), target), null)
}

// CLANNAD Tomoyo-hen: CLANNAD's AniDB specials by air date are S1 `It Happened During Summer Vacation` (2008-03-28) and S2 Tomoyo-hen
// (2008-07-16), so Judas' `Clannad S1/Extras/S01OVA02`. AniList relates the two as ALTERNATIVE; the PARENT link is set here to exercise
// the reading (`extrasParentMedia` follows PARENT only, so the live target reads no place).
{
  const fx = fixtures.clannad
  const media = { ...fx.media, relations: { ...fx.media.relations, edges: fx.media.relations.edges.map((edge) =>
    Number(edge?.node?.id) === 2167 ? { ...edge, relationType: 'PARENT' } : edge) } }
  assert.equal(parentSpecialPlace(fx.media, fx.mappings, fx.parentMappings), null, 'no PARENT, no place')
  const target = placedTarget(fx, media)
  // AniDB's order, not AniList's (which would put Tomoyo-hen first).
  assert.deepEqual(target.episodeTitles.parentSpecialPlace, { parentAnilistId: 2167, place: 2, count: 2, season: 1 })
  const ok = inspect(fx.item, target, fx.manifest)
  assert.equal(ok.verdict, 'accepted', why(ok))
  assert.deepEqual(ok.selected, ['[Judas] Clannad - S01OVA02.mkv'])
  // After Story's extras folder (`S2/Extras/S02OVA02`, Kyou-hen) is never CLANNAD's: with the S1 folder gone it stays refused.
  const s2only = files(fx.manifest, (path) => !path.includes('/[Judas] Clannad S1/Extras/'))
  const s2 = inspect(fx.item, target, s2only)
  assert.notEqual(s2.verdict, 'accepted', `S2 only: ${JSON.stringify(s2.selected)}`)
  assert.ok(!s2.selected.includes('[Judas] Clannad - S02OVA02.mkv'))
  assert.equal(parentSpecialPlaceFile(s2only.files.map((file) => file.path), target), null)
  // A parent whose season is unknown reads no folder that states one.
  assert.equal(parentSpecialPlaceFile(fx.manifest.files.map((file) => file.path),
    { ...target, episodeTitles: { ...target.episodeTitles, parentSpecialPlace: { ...target.episodeTitles.parentSpecialPlace, season: null } } }), null)
  // Three specials against Judas' two numbered extras: no reading.
  assert.equal(parentSpecialPlaceFile(fx.manifest.files.map((file) => file.path),
    { ...target, episodeTitles: { ...target.episodeTitles, parentSpecialPlace: { ...target.episodeTitles.parentSpecialPlace, count: 3 } } }), null)
}
console.log('PASS extras by their parent\'s special order: Nyaruko OVA 1, Clannad S01OVA02; S02OVA02 and every loosened case refused')
