// A pack's one video named as the target settles the doubts of the pack's own name (`loneNamedFile` in candidateInspection.js).
//
// Real attempts of the full-9a17c728 run on packs the pack review found holding the target (fixtures: the probe's target, the attempt's
// candidate, its manifest and catalog reference). Each ended over_size_band or delivery_unproven at 5cc4f3c1: the reviewer's file proves
// the target read alone, the pack's name left a doubt of which work it means. The guard is a pack the review found NOT holding the
// target, whose one video read as the target is another season's.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { manifestInspection, classifyDeliveryInspection } from './candidateInspection.js'

const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/loneNamedFile.fixtures.json', import.meta.url), 'utf8'))
const leaf = (path) => String(path).split('/').at(-1)
const inspect = (name) => {
  const { target, candidate, manifest, catalogReference } = fixtures[name]
  const inspection = manifestInspection(candidate, target, manifest, { catalogReference })
  return { inspection, manifest, verdict: classifyDeliveryInspection({ manifest, verification: inspection.verification,
    deliverySelectedFileIndexes: inspection.delivery.selectedFileIndexes, deliveryWholePackFallback: inspection.delivery.wholePackFallback }) }
}

// 1. The reviewer's file, selected alone and proven.
for (const name of ['promareGalo']) {
  const { inspection, manifest, verdict } = inspect(name)
  assert.equal(verdict, 'accepted', `${name}: ${JSON.stringify(inspection.verification.uncertainties)}`)
  assert.equal(inspection.verification.loneNamedFile, true, name)
  assert.deepEqual(inspection.delivery.selectedFileIndexes.map((index) => leaf(manifest.files[index].path)), [leaf(fixtures[name].reviewer.file)], name)
  assert.ok(inspection.delivery.deliveryPlan, `${name}: the delivery plan is kept`)
}

// An episode of a work of several is never settled so: one file of a run always reads as the wanted episode (`[HH] Boku no Yayoi-san -
// 01`, `Dirty_Pair_Flash_Ep01v2`, though each is the reviewer's file).
for (const name of ['bokuNoYayoi', 'dirtyPairFlash']) {
  assert.notEqual(inspect(name).inspection.verification.loneNamedFile, true, name)
}

// 2. A qualifier the pack's name states stays a doubt (`Rinkan Club - (りんかん倶楽 部) Ep.01-04`: the listing's own words), though its
// one video named as the target is the reviewer's file.
const rinkan = inspect('rinkanClub')
assert.notEqual(rinkan.verdict, 'accepted')
assert.ok(rinkan.inspection.verification.uncertainties.some((doubt) => doubt.endsWith('unproven_title_qualifier')))

// 3. The pack's one video read as `Gintama.` is `Gintama S04E01` of a Gintama° (2015) pack: its pack numbering doubt stays.
const gintama = inspect('guardGintama')
assert.equal(fixtures.guardGintama.reviewer.verdict, 'NOT IN')
assert.notEqual(gintama.verdict, 'accepted')
assert.ok(gintama.inspection.verification.uncertainties.includes('selected_file_unproven_pack_numbering'))

// 4. Two videos read as the target: neither is settled by the rule (the Promare box with its other side named as the target too).
const { target, candidate, manifest } = fixtures.promareGalo
const galo = manifest.files.find((file) => /Side Galo/.test(file.path))
const twice = { ...manifest, files: [...manifest.files, { ...galo, path: galo.path.replace('[011CE485]', '[v2]') }] }
const doubled = manifestInspection(candidate, target, twice, {})
assert.notEqual(doubled.verification.loneNamedFile, true)
assert.notEqual(doubled.verification.verdict, 'verified')

// 5. A video its name marks as the credits is never the target's file, whatever number it states (the full replay's
// `[a-s]_dragon_ball_gt_-_65_-_textless_ending` for the GT special TVDB numbers 65).
for (const mark of ['textless_ending', 'NCED', 'Clean Opening']) {
  const credits = { ...manifest, files: manifest.files.map((file) => file === galo ? { ...file, path: galo.path.replace('Side Galo', `Side Galo - ${mark}`) } : file) }
  assert.notEqual(manifestInspection(candidate, target, credits, {}).verification.loneNamedFile, true, mark)
}

// 6. A head cut from the target's title, the parent's name too, is no own name: the full replay's `[HorribleSubs] Kateikyoushi Hitman
// Reborn! - 01` in the parent's 124-episode batch, for the special `Kateikyoushi Hitman REBORN!: Mr. Rebokku no Ciao Ciao Interview`.
const reborn = inspect('guardRebornSpecial')
assert.notEqual(reborn.verdict, 'accepted')
assert.notEqual(reborn.inspection.verification.loneNamedFile, true)

// 7. A one-work target's file named by its own subtitle, the head left to the folder (`Mushoku Tensei S01P02+SP .../S01E24
// [OVA]-Eris the Goblin Slayer` for `Mushoku Tensei: Jobless Reincarnation Cour 2 - Eris the Goblin Slayer`): its `S01E24` is the
// special's slot past the pack's `S01E12`..`S01E23`, the pack's `(2021-2022)` states the special's year.
{
  const { inspection, manifest: mushoku, verdict } = inspect('mushokuEris')
  assert.equal(verdict, 'accepted', JSON.stringify(inspection.verification.uncertainties))
  assert.equal(inspection.verification.ownSubtitle, true)
  assert.deepEqual(inspection.delivery.selectedFileIndexes.map((index) => leaf(mushoku.files[index].path)), [leaf(fixtures.mushokuEris.reviewer.file)])
  const { target: eris, candidate: ember } = fixtures.mushokuEris
  const withFiles = (rename) => ({ ...mushoku, files: mushoku.files.map((file) => ({ ...file, path: rename(file.path) })) })
  // Numbered inside the run, the file is no extra's slot: refused.
  const inside = withFiles((path) => path.replace('S01E24 [OVA]-Eris', 'S01E13 [OVA]-Eris').replace('S01E13-Missed', 'S01E24-Missed'))
  assert.notEqual(manifestInspection(ember, eris, inside, {}).verification.verdict, 'verified')
  // Its subtitle on two videos: neither is the one.
  const twice = { ...mushoku, files: [...mushoku.files, { ...mushoku.files.find((file) => /Goblin Slayer/.test(file.path)), path: 'Mushoku Tensei S01P02+SP/Remux/Mushoku Tensei - Eris the Goblin Slayer [v2].mkv' }] }
  assert.notEqual(manifestInspection(ember, eris, twice, {}).verification.verdict, 'verified')
}

// 8. A several-episode extra's run in its parent's pack (`parentPackKindTier`): `[sam] Pandora Hearts - Special 01..09` beside the
// parent's 25 episodes, for `Pandora Hearts Specials` (9 episodes): the tier holds the extra's count, the parent no other extra.
{
  const { inspection, manifest: pandora, verdict } = inspect('pandoraSpecials')
  assert.equal(verdict, 'accepted', JSON.stringify(inspection.verification.uncertainties))
  assert.deepEqual(inspection.delivery.selectedFileIndexes.map((index) => leaf(pandora.files[index].path)), [leaf(fixtures.pandoraSpecials.reviewer.file)])
  const { target: specials, candidate: sam } = fixtures.pandoraSpecials
  // Another extra of the parent out by then: which extra the marked run is stays open.
  const rival = { ...specials, relatedTitles: specials.relatedTitles.map((related) => ['PARENT', 'PREQUEL'].includes(related.relationType)
    ? { ...related, extras: [...(related.extras || []), { id: 1, year: 2000, premiered: 20000101 }] } : related) }
  assert.notEqual(manifestInspection(sam, rival, pandora, {}).verification.verdict, 'verified')
  // A marked run of another count than the extra's: not its run.
  assert.notEqual(manifestInspection(sam, { ...specials, episodes: 8 }, pandora, {}).verification.verdict, 'verified')
}

// 9. Anime Tosho's row against a package of several videos is no reason to skip the search (final run, 2026-11-02): `[Anime Time]
// Dragon Ball Z Complete Series (...+Movies...)`, filed under Dragon Ball Z (AniDB 1530), holds `Movies/... Movie 11 - Bio Broly.mkv`
// for the film; proved again with it selected, the row is the film's validated parent's filing. One video keeps its row: `[BlurayDesuYo]
// ISUCA - OVA 1`, its one file `ISUCA - 11` filed under the TV series, stays refused by it.
{
  const { inspection, manifest: dbz, verdict } = inspect('atPackBioBroly')
  assert.equal(verdict, 'accepted', JSON.stringify(inspection.verification))
  assert.equal(inspection.delivery.loneNamedFile, true)
  assert.deepEqual(inspection.delivery.selectedFileIndexes.map((index) => leaf(dbz.files[index].path)), [leaf(fixtures.atPackBioBroly.reviewer.file)])
  assert.equal(inspection.verification.catalogConflict?.reason, 'validated_prequel_catalog_assignment')
  const isuca = inspect('atSingleIsuca')
  assert.equal(isuca.inspection.verification.verdict, 'contradicted')
  assert.deepEqual(isuca.inspection.verification.conflicts, ['catalog_reference_wrong_work'])
}

console.log('loneNamedFile selftest: ok')
