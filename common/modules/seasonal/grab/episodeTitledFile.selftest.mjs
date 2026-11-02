// An extra's file in its franchise's package, named by the extra's own episode title or (a film) its own subtitle after its place among
// the franchise's films (`episodeTitledFile` and `subtitleNamedFile` in candidateInspection.js, `soleOwnSubtitleVideo` in
// benchmarkVerifier.js; profile v80).
//
// Real attempts of the final run (full-3828646d / rest-1f1fca45, fixtures: the probe's target without its evidence record, the attempt's
// candidate and manifest). Each ended delivery_unproven at 5a572371: the package's name says the franchise, the one file's own name says
// which extra. The guards are the wrong files the measurement's first cut accepted, and a series episode sharing a special's title.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { manifestInspection, classifyDeliveryInspection } from './candidateInspection.js'

const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/episodeTitledFile.fixtures.json', import.meta.url), 'utf8'))
const leaf = (path) => String(path).split('/').at(-1)
const inspect = (name, manifest = fixtures[name].manifest) => {
  const { target, candidate } = fixtures[name]
  const inspection = manifestInspection(candidate, target, manifest, {})
  return { inspection, files: inspection.delivery.selectedFileIndexes.map((index) => leaf(manifest.files[index].path)),
    verdict: classifyDeliveryInspection({ manifest, verification: inspection.verification,
      deliverySelectedFileIndexes: inspection.delivery.selectedFileIndexes, deliveryWholePackFallback: inspection.delivery.wholePackFallback }) }
}

// 1. The one file stating the wanted key's own AniDB/TVDB title, selected alone and proven: Angel Beats! Specials 1 is `Stairway to
// Heaven` (TVDB S00E01; AniDB S2), the Hunter x Hunter OVA's 1 `Spider x Corpses x Fake`, Vinland Saga's ONA `Drowning in the Shadow`.
for (const [name, file] of [['angelBeatsCerberus', 'Angel Beats! Special 1 Stairway to Heaven.mkv'], ['angelBeatsKmplx', 'OVA 01 - Stairway to Heaven.mkv'],
  ['hunterXHunterOva', 'Hunter x Hunter Original Video Animation - 1 - Spider x Corpses x Fake [WIP] [94DCB069].mkv'],
  ['vinlandDrowning', '[DB]Vinland Saga Season 2 Drowning in the Shadow_-_ONA6.5_(10bit_BD1080p_x265).mkv']]) {
  const { inspection, files, verdict } = inspect(name)
  assert.equal(verdict, 'accepted', `${name}: ${JSON.stringify(inspection.verification.uncertainties)}`)
  assert.deepEqual(files, [file], name)
  assert.ok(inspection.delivery.deliveryPlan, `${name}: the delivery plan is kept`)
}
// kmplx's pack also holds `Special/Special 01 - Another Epilogue.mkv`, the delivery plan's own pick before (another special).
assert.ok(fixtures.angelBeatsKmplx.manifest.files.some((file) => leaf(file.path) === 'Special 01 - Another Epilogue.mkv'))

// 2. A film's file in its franchise's box, its own subtitle after its place among the films (`Attack on Titan Movie 01 - Guren no
// Yumiya` for `Shingeki no Kyojin Zenpen: Guren no Yumiya`, `Movie 02 - Jiyuu no Tsubasa` for `... Kouhen: Jiyuu no Tsubasa`), in the
// 131-video Anime Time complete collection.
for (const [name, file] of [['aotMovie1', '[Anime Time] Attack on Titan Movie  01 - Guren no Yumiya.mkv'], ['aotMovie2', '[Anime Time] Attack on Titan Movie  02 - Jiyuu no Tsubasa.mkv']]) {
  const { inspection, files, verdict } = inspect(name)
  assert.equal(verdict, 'accepted', `${name}: ${JSON.stringify(inspection.verification.uncertainties)} ${JSON.stringify(inspection.verification.conflicts)}`)
  assert.deepEqual(files, [file], name)
}

// 3. Guards.
// `Other Worlds` (Tooi Sekai's only episode) inside another work's name: the release names no Tooi Sekai.
assert.notEqual(inspect('tooiSekaiOtherWorlds').verdict, 'accepted')
// Baka Test's Specials 1 is AniDB's `Mission: Impossible Baka` (the preview): `EX03 - Mission Impossible Baka 01` opens with it too.
const baka = inspect('bakaTestMission')
assert.notEqual(baka.verdict, 'accepted')
assert.ok(!baka.files.some((file) => /Mission Impossible Baka 01/.test(file)))
// The 1988 Ginga Eiyuu Densetsu OVA's 1 is `In the Eternal Night`, and so is the 2018 remake's (an ALTERNATIVE relation): Sav1or's
// `Die Neue These - S01E01 - In the Eternal Night` is the remake's (the replay of the first cut delivered it).
const logh = inspect('loghDieNeueThese')
assert.notEqual(logh.verdict, 'accepted')
assert.notEqual(logh.inspection.verification.episodeTitledFile, true)
// Fullmetal Alchemist: Reflections bears the series' episode 47 title: `Fullmetal Alchemist - 047 - Sealing the Homunculus` is that episode.
assert.notEqual(inspect('fmaReflectionsEp47').verdict, 'accepted')
// `Picture Drama 10` names no one work: Girls und Panzer's drama is not Itsuka Tenma no Kuro Usagi's.
assert.notEqual(inspect('kuroUsagiPictureDrama').verdict, 'accepted')

// 4. Two videos stating the title: neither is settled (a copy of Angel Beats' special beside it).
{
  const { manifest } = fixtures.angelBeatsCerberus
  const special = manifest.files.find((file) => leaf(file.path) === 'Angel Beats! Special 1 Stairway to Heaven.mkv')
  const twice = { ...manifest, files: [...manifest.files, { ...special, path: special.path.replace('.mkv', ' (v2).mkv') }] }
  assert.notEqual(inspect('angelBeatsCerberus', twice).verdict, 'accepted')
}

// 5. A film's subtitle file whose place is not a film's (`Episode 02 - Guren no Yumiya`): the number stays an episode's.
{
  const { manifest } = fixtures.aotMovie1
  const renamed = { ...manifest, files: manifest.files.map((file) => /Movie {2}01 - Guren/.test(file.path)
    ? { ...file, path: file.path.replace('Movie  01 - Guren', 'Episode 02 - Guren') } : file) }
  assert.notEqual(inspect('aotMovie1', renamed).verdict, 'accepted')
}

console.log('episodeTitledFile selftest: ok')
