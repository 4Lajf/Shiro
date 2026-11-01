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

// 4. Gate h40722b2av2's wrong accepts (52 rows, classes neg:r16_ex and neg:r13_hmixed), on the targets the fixture holds.
// The episode's name on a bonus video (`Bonus/`, `Menu/`, `Events/`, `[Event]`): the extra's marker is never settled.
const pack = (id, paths, name, published) => {
  const target = structuredClone(rows.get(id).target)
  const hash = 'a'.repeat(40)
  const manifest = { name, infoHash: hash, files: paths.map((path) => ({ path, length: 400000000 })) }
  const inspection = manifestInspection({ title: name, infoHash: hash, pubDate: new Date(published * 1000).toUTCString() }, target, manifest)
  const selected = inspection.delivery.selectedFileIndexes || []
  return classifyDeliveryInspection({ manifest, verification: inspection.verification, deliverySelectedFileIndexes: selected,
    deliveryWholePackFallback: inspection.delivery.wholePackFallback })
}
const vivid = (episode1) => ['ViVid Strike! OVA - 02.mkv', 'ViVid Strike! OVA - 03.mkv', episode1].map((file) => `[Grp] ViVid Strike! OVA [BD 1080p]/${file}`)
for (const episode1 of ['Bonus/ViVid Strike! OVA - 01.mkv', 'Menu/ViVid Strike! OVA - 01.mkv', 'Events/ViVid Strike! OVA - 01.mkv', 'ViVid Strike! OVA - 01 [Event].mkv']) {
  assert.notEqual(pack(98220, vivid(episode1), '[Grp] ViVid Strike! OVA [BD 1080p]', 1493337600), 'accepted', episode1)
}
const darkness = ['02', '03', '04', '05', '06'].map((n) => `[Grp] To LOVE-Ru Darkness OVA [BD 1080p]/To LOVE-Ru Darkness OVA - ${n}.mkv`)
assert.notEqual(pack(13851, [...darkness, '[Grp] To LOVE-Ru Darkness OVA [BD 1080p]/Bonus/To LOVE-Ru Darkness OVA - 01.mkv'],
  '[Grp] To LOVE-Ru Darkness OVA [BD 1080p]', 1430611200), 'accepted', 'To LOVE-Ru Darkness OVA Bonus/')
// Another kind's word (`Shinryaku Ika Musume OVA - 01` for the Specials, beside the franchise's OVA): `Danchigai - OVA`, AniList's
// special, stays unproven. Words and a number after the word are another work's episode (`Kurokami Special 黒神 The Animation - 01`).
assert.notEqual(walk(21381).verdict, 'accepted', 'an OVA word for a special')
assert.notEqual(walk(21784, { rename: (path) => path.replace('OVA 1', 'OVA Kumai The Animation - 01') }).verdict, 'accepted', 'words after the word')

console.log('parentHeadKindFile selftest: ok')
