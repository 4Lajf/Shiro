// The delivery selector finds the target's file in a pack by the identity the file oracle proves (`seasonalManifestIntentFileSelection`
// in deliveryPlan.js), and never chooses another work's file.
//
// Real attempts (fixtures: the probe's target, the attempt's candidate, its manifest and catalog reference). The GATE Part 2 packs of
// the failonly-309abe55 run selected no file (`delivery_selected_no_files`) though the single files `GATE 13` and `GATE S2 - 01` were
// verified; the other four are refused attempts of full-9a17c728 PASS shows whose selector chose a file a person reads as another one
// (the pass-refusal audit).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { manifestInspection, classifyDeliveryInspection } from './candidateInspection.js'
import { episodesFromFileName } from '../../anime/episodeFromName.js'

const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/packFileSelection.fixtures.json', import.meta.url), 'utf8'))
const leaf = (path) => String(path).split('/').at(-1)
const inspect = (name, edit = (manifest) => manifest) => {
  const { target, candidate, catalogReference, groupListing } = fixtures[name]
  const manifest = edit(structuredClone(fixtures[name].manifest))
  const item = Array.isArray(groupListing) ? { ...candidate, groupListing } : candidate
  const inspection = manifestInspection(item, target, manifest, { catalogReference })
  const verdict = classifyDeliveryInspection({ manifest, verification: inspection.verification,
    deliverySelectedFileIndexes: inspection.delivery.selectedFileIndexes, deliveryWholePackFallback: inspection.delivery.wholePackFallback })
  return { inspection, manifest, verdict, selected: inspection.delivery.selectedFileIndexes.map((index) => leaf(manifest.files[index].path)) }
}
const accepts = (name, file) => {
  const { inspection, verdict, selected } = inspect(name)
  assert.equal(verdict, 'accepted', `${name}: ${JSON.stringify(inspection.verification.uncertainties)} ${JSON.stringify(inspection.verification.conflicts)}`)
  assert.deepEqual(selected, [file], name)
}

// 1. GATE Part 2 key 1 (TVDB season 1, numbered on to 13): the file a pack of the second cour numbers 13 under a `2nd Season` folder,
// which the selector's season veto set aside, and the `S2 - 01` file of a pack stating the target's own part as a season.
accepts('gateCleo', '[Cleo]GATE_-_13_(10bit_1080p).mkv')
accepts('gateJacob', '[JacobSwaggedUp] Gate - Jieitai Kanochi nite, Kaku Tatakaeri 2nd Season - 13 (BD 1280x720).mp4')
accepts('gateGxs', '[project-gxs] Gate Jieitai Kanochi nite, Kaku Tatakaeri S2 - 01 [10bit BD 720p] [DA6066D4].mkv')

// A pack of the first cour (`GATE - 01..12`, no season stated) holds no file of Part 2: its one file reading 1 is the first season's.
const firstCour = inspect('gateCleo', (manifest) => ({ ...manifest, name: 'Gate Jieitai Kanochi nite, Kaku Tatakaeri',
  files: manifest.files.map((file, i) => ({ ...file, path: `Gate Jieitai Kanochi nite, Kaku Tatakaeri/[Cleo]GATE_-_${String(i + 1).padStart(2, '0')}_(10bit_1080p).mkv` })) }))
// (The plain reading still names `- 01` its unproven choice; the oracle refuses it, and nothing is proven alone in its place.)
assert.notEqual(firstCour.verdict, 'accepted')
assert.notEqual(firstCour.inspection.delivery.provenAlone, true)
// Nor does a sequel's own season folder (`Season 3/`) of the same numbers.
const thirdSeason = inspect('gateCleo', (manifest) => ({ ...manifest,
  files: manifest.files.map((file) => ({ ...file, path: file.path.replace(/^[^/]+/, 'Gate Season 3') })) }))
assert.notEqual(thirdSeason.verdict, 'accepted')

// 2. Otaku no Video key 1: `- 01`, not `- Music Clip 1`; the clip is never chosen as the episode where `- 01` is missing either.
accepts('otakuNoVideo', 'Otaku No Video - 01 (BDRip 1406x1060p x265 HEVC FLAC, AC3x3 2.0x4)[sxales].mkv')
assert.deepEqual(episodesFromFileName('Otaku No Video - 01 (BDRip 1406x1060p x265 HEVC FLAC, AC3x3 2.0x4)[sxales].mkv', { allowContentExtras: true }), [1])
const noFirst = inspect('otakuNoVideo', (manifest) => ({ ...manifest, files: manifest.files.filter((file) => !/ - 01 /.test(file.path)) }))
assert.notEqual(noFirst.verdict, 'accepted')

// 3. The Twelve Kingdoms key 1: `.01.`, not the 45 files whose `x265.Opus5.1` tail read as episode 1.
accepts('twelveKingdoms', 'The.Twelve.Kingdoms.01.Shadow.of.the.Moon.Sea.of.the.Shadow.Chapter.One.1080p.Bluray.x265.Opus5.1.mkv')
assert.deepEqual(episodesFromFileName('The.Twelve.Kingdoms.08.Shadow.of.the.Moon.Sea.of.the.Shadow.Chapter.Eight.1080p.Bluray.x265.Opus5.1.mkv'), [8])
for (const [name, episode] of [['Show.S01E03.1080p.FLAC2.0.x264.mkv', 3], ['Show.07.1080p.BluRay.DDP5.1.x264.mkv', 7], ['Death Note 01x12.mkv', 12]]) {
  assert.deepEqual(episodesFromFileName(name), [episode], name)
}
const noOne = inspect('twelveKingdoms', (manifest) => ({ ...manifest, files: manifest.files.filter((file) => !/\.01\./.test(file.path)) }))
assert.notEqual(noOne.verdict, 'accepted')
assert.ok(noOne.selected.length <= 1, `${noOne.selected.length} files read as episode 1`)

// 4. Re: Cutie Honey key 1: `Season 1/... S01E01 - Volume Heaven`, not `Specials/... S00E01 - Production Announcement Video`.
accepts('reCutieHoney', 'Re - Cutie Honey - S01E01 - Volume Heaven Bluray-1080p Remux.mkv')

// 5. Bikini Warriors OVA key 1 in the TV series' pack: never the series' `Bikini Warriors - 01` nor its `Hyper Sexy` cut. The pack's
// `OVAs/` run of six (the OVA's six episodes) numbered on from 13 holds it at its first place.
const bikini = inspect('bikiniWarriors')
assert.deepEqual(bikini.selected, ['Bikini Warriors-13.mkv'])
// A kind's run that is not the extra's count says nothing of which file is which: none is chosen, and no plain file either.
const shortRun = inspect('bikiniWarriors', (manifest) => ({ ...manifest, files: manifest.files.filter((file) => !/OVAs\/Bikini Warriors-18/.test(file.path)) }))
assert.deepEqual(shortRun.selected, [])
assert.notEqual(shortRun.verdict, 'accepted')

// 6. The proven-alone fallback never delivers another work's file. Each of these was delivered by a first, wider version of it in the
// full replay: the oracle alone verified them.
// `Rayearth 01-20/Magic.Knight.Rayearth.S01E01` for Rayearth II (TVDB's season 2): a stated other season stays the selector's veto.
const rayearth = inspect('guardRayearth2')
assert.notEqual(rayearth.verdict, 'accepted')
assert.ok(!rayearth.selected.some((file) => /S01E01/.test(file)), JSON.stringify(rayearth.selected))
// `[Exiled-Destiny]_Agent_Aika_Ep04` for the Special (TVDB's slot 4): an extra's numbers are its kind's to read.
assert.notEqual(inspect('guardAikaSpecial').verdict, 'accepted')
// `[Erai-raws] Hetalia - World Stars - 01` of the TV run for the OVA; `S02E01 - Curry Noodles...` of the TV season for the OVA.
assert.notEqual(inspect('guardHetaliaOva').verdict, 'accepted')
const yuru = inspect('guardYuruCampOva')
assert.notEqual(yuru.verdict, 'accepted')
assert.ok(!yuru.selected.some((file) => /S0[23]E01/.test(file)), JSON.stringify(yuru.selected))

console.log('packFileSelection selftest: ok')
