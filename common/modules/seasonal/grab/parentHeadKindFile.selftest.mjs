// An extra's file named by its one serial parent's whole title and an extra's kind word (`parentHeadKindFile` in benchmarkVerifier.js),
// the parent relating no other extra out by the torrent. Cases: the pack review's real targets and torrents
// (fixtures/reviewerPacks.fixtures.jsonl.gz), some renamed or given a rival to show what the rule leaves alone.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import zlib from 'node:zlib'
import { manifestInspection, classifyDeliveryInspection } from './candidateInspection.js'

const rows = new Map(zlib.gunzipSync(fs.readFileSync(new URL('./fixtures/reviewerPacks.fixtures.jsonl.gz', import.meta.url)))
  .toString('utf8').split('\n').filter(Boolean).slice(1).map((line) => JSON.parse(line)).map((row) => [row.id, row]))
// The walk's reading of a fixture torrent: its delivery verdict and the files it selects. `edit` changes the target, `rename` the file names.
const walk = (id, { edit = (target) => target, rename = (path) => path } = {}) => {
  const row = rows.get(id)
  const { candidate, manifest } = row.attempts[0]
  const files = manifest.files.map((file) => ({ ...file, path: rename(file.path) }))
  const renamed = { ...manifest, files, name: files.length === 1 ? files[0].path : manifest.name }
  const item = files.length === 1 ? { ...candidate, title: files[0].path } : candidate
  const target = edit(structuredClone(row.target))
  const inspection = manifestInspection(item, target, renamed)
  const selected = inspection.delivery.selectedFileIndexes || []
  return { verdict: classifyDeliveryInspection({ manifest: renamed, verification: inspection.verification, deliverySelectedFileIndexes: selected,
    deliveryWholePackFallback: inspection.delivery.wholePackFallback }), selected: selected.map((index) => files[index].path.split('/').at(-1)) }
}
const withExtras = (extras) => (target) => ({ ...target, relatedTitles: target.relatedTitles.map((relation) =>
  ['PARENT', 'PREQUEL'].includes(relation.relationType) ? { ...relation, extras } : relation) })

// 1. The parent's name and the extra's kind word, the parent relating no other extra: the extra's own file, at its own number.
assert.deepEqual(walk(21789), { verdict: 'accepted', selected: ['[H&D-HAS] Sansha Sanyou - SP01 [BD 720p AAC][48AD73B8].mkv'] }, 'Sansha Sanyou SP01')
assert.equal(walk(21784).verdict, 'accepted', 'Kuma Miko - OVA 1')
assert.equal(walk(21381).verdict, 'accepted', 'Danchigai - OVA, a one-episode extra with no number')
// A rival extra premiered only after the torrent went out competes for nothing.
assert.equal(walk(21784, { edit: withExtras([{ id: 1, year: 2099, premiered: 20990101 }]) }).verdict, 'accepted', 'a later rival')

// 2. Another extra of the parent out by then, or the parent's extras unknown: which extra the word means stays open.
assert.notEqual(walk(21784, { edit: withExtras([{ id: 1, year: 2016, premiered: 20160101 }]) }).verdict, 'accepted', 'an earlier rival')
assert.notEqual(walk(21784, { edit: withExtras(undefined) }).verdict, 'accepted', 'extras unknown')
// High School DxD BorN's SP01 beside its earlier OVA (`Yomigaeranai Fushichou`), in the parent's own pack.
assert.notEqual(walk(21279).verdict, 'accepted', 'DxD BorN SP01 with a rival OVA')

// 3. Never a head cut from the parent's title, another number than the key, or another video of it.
assert.notEqual(walk(21784, { rename: (path) => path.replace('Kuma Miko - OVA 1', 'Kuma - OVA 1') }).verdict, 'accepted', 'a head of the name')
assert.notEqual(walk(21784, { rename: (path) => path.replace('OVA 1', 'OVA 2') }).verdict, 'accepted', 'the second OVA for key 1')
assert.notEqual(walk(21784, { rename: (path) => path.replace('OVA 1', 'OVA 1 Preview') }).verdict, 'accepted', 'a preview')
assert.notEqual(walk(21784, { rename: (path) => path.replace('OVA 1', 'OVA 1 Digest') }).verdict, 'accepted', 'a digest')

console.log('parentHeadKindFile selftest: ok')
