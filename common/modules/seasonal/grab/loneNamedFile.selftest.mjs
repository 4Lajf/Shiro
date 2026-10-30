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
for (const name of ['promareGalo', 'dirtyPairFlash']) {
  const { inspection, manifest, verdict } = inspect(name)
  assert.equal(verdict, 'accepted', `${name}: ${JSON.stringify(inspection.verification.uncertainties)}`)
  assert.equal(inspection.verification.loneNamedFile, true, name)
  assert.deepEqual(inspection.delivery.selectedFileIndexes.map((index) => leaf(manifest.files[index].path)), [leaf(fixtures[name].reviewer.file)], name)
  assert.ok(inspection.delivery.deliveryPlan, `${name}: the delivery plan is kept`)
}

// An episode of a work of several: only the doubt of which extra the name means is settled. `[HH] Boku no Yayoi-san - 01` in a pack
// whose folder names another listing keeps its work-context doubt (one file of a run always reads as the wanted episode).
const yayoi = inspect('bokuNoYayoi')
assert.notEqual(yayoi.verdict, 'accepted')
assert.notEqual(yayoi.inspection.verification.loneNamedFile, true)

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

console.log('loneNamedFile selftest: ok')
