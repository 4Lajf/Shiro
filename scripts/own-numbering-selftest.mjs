// Real AutoGrab attempts the refusal audit of full-9a17c728 judged wrong refusals, read in the numbering the release itself
// states, beside the audit's right refusals of the same shape. Each case is replayed through the synchronous inspection AutoGrab
// and the benchmark probe run (`manifestInspection`), from fixtures/ownNumbering.corpus.mjs.
import assert from 'node:assert/strict'
import { manifestInspection } from '../common/modules/seasonal/grab/candidateInspection.js'
import { ownTitleSeasonNamed } from '../common/modules/seasonal/grab/benchmarkVerifier.js'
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
