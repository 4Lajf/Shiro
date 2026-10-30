// Files whose own name states a one-work target by its own title's subtitle (`ownSubtitleNamed`).
//
// Real attempts of the full-9a17c728 run (fixtures: the probe's target, the attempt's candidate, its manifest and AnimeTosho
// receipt). Each positive is a release the pack review found holding the target, refused `delivery_unproven` because no whole
// alias of the target matched the name. The guards are the refusal audit's right refusals of the same class: single files and
// packs sharing only a franchise head or a plain subtitle (`Picture Drama`, `Mini Anime`, `Special Edition`) with the target.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { ownSubtitleNamed } from './benchmarkVerifier.js'
import { manifestInspection } from './candidateInspection.js'
import { isVideoFilePath } from '../../anime/videoFiles.js'

const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/fileNameProof.fixtures.json', import.meta.url), 'utf8'))
const inspect = (name) => {
  const { target, candidate, manifest, catalogReference } = fixtures[name]
  return manifestInspection(candidate, target, manifest, { catalogReference })
}
const leaf = (path) => String(path).split('/').at(-1)

// 1. The torrent delivers the file its name states, proven.
const delivered = {
  karaNoKyoukai8: '[JacobSwaggedUp] Kara no Kyoukai 8 - Shuushou (BD 1280x720).mp4',
  lupinFujiko: "Lupin III Fujiko's Unlucky Days (1999) (BDRip 1440x1080p x265 HEVC FLAC, AAC 2.0x2)(Dual Audio)[sxales].mkv",
  doraemon32: '[ZG] Doraemon Movie 32 - Nobita and the Island of Miracles - Animal Adventure (2012).mkv',
  maidDragonValentine: '[BakedFish] Kobayashi-san Chi no Maid Dragon: Valentine, Soshite Onsen! - Amari Kitai Shinaide Kudasai - Special [720p][AAC].mp4',
  // A box of the six films: each film's own file, not a component of one film (`selectedMovieComponentOnly`).
  digimonTri1: '[Judas] Digimon Adventure Tri - 01 - Reunion.mkv',
  digimonTri2: '[Judas] Digimon Adventure Tri - 02 - Determination.mkv',
  // The head from the romaji title, the subtitle from the English one.
  chuunibyouRikka: '[Kantai] Chuunibyou demo Koi ga Shitai! Ren - The Rikka Wars (BD 1920x1080 FLAC) [F3075E98].mkv',
  // The subtitle's words in another order (`The Mirror Kingdom's Miraculous Adventure!`).
  yesPrecure5Movie: '[W-M] Yes! Pretty Cure 5 - Miraculous Adventure in the Mirror Kingdom! [BD 720p] [3465AB4A].mkv'
}
for (const [name, file] of Object.entries(delivered)) {
  const { manifest, target, recorded } = fixtures[name]
  assert.equal(recorded.reason, 'delivery_unproven', name)
  const inspection = inspect(name)
  assert.equal(inspection.verification.verdict, 'verified', `${name}: ${JSON.stringify(inspection.verification.uncertainties)}`)
  assert.deepEqual(inspection.delivery.selectedFileIndexes.map((index) => leaf(manifest.files[index].path)), [file], name)
  assert.ok(ownSubtitleNamed(manifest.files[inspection.delivery.selectedFileIndexes[0]].path, target), name)
}

// 2. In the box, every other film's file names another film.
for (const name of ['digimonTri1', 'digimonTri2']) {
  const { manifest, target } = fixtures[name]
  const named = manifest.files.filter((file) => ownSubtitleNamed(file.path, target)).map((file) => leaf(file.path))
  assert.deepEqual(named, [delivered[name]], name)
}

// 3. What the name states beyond the target's own titles, or short of its subtitle, proves nothing.
const kara = fixtures.karaNoKyoukai8.target
assert.ok(ownSubtitleNamed('Kara no Kyoukai 8 - Shuushou.mkv', kara))
assert.ok(!ownSubtitleNamed('Kara no Kyoukai 7 - Shuushou.mkv', kara), 'a number no own title states')
assert.ok(!ownSubtitleNamed('Kara no Kyoukai 8 - Shuushou (2005).mkv', kara), 'another year')
assert.ok(!ownSubtitleNamed('Kara no Kyoukai 8 - Shuushou Recut.mkv', kara), 'a word of no own title')
assert.ok(!ownSubtitleNamed('Shuushou.mkv', kara), 'the subtitle without a head')
assert.ok(!ownSubtitleNamed('Kara no Kyoukai 8 - The Final Chapter.mkv', kara), 'a subtitle of plain words')
assert.ok(!ownSubtitleNamed('Kara no Kyoukai 8 - Shuushou OVA.mkv', { ...kara, format: 'MOVIE' }), 'another kind of work')
// A word naming a release made from another one, which no own title states (the gate's `Gintama Jump Festa 2005 Recap Special` for
// `Gintama: Jump Festa 2005 Special`): the recap, omake or bonus of the work, not the work.
for (const kind of ['Recap', 'Omake', 'Extras', 'Bonus']) {
  assert.ok(!ownSubtitleNamed(`Kara no Kyoukai 8 - Shuushou ${kind}.mkv`, kara), `a ${kind} of no own title`)
  assert.ok(!ownSubtitleNamed(`Kara no Kyoukai ${kind} 8 - Shuushou.mkv`, kara), `a ${kind} of no own title, before the subtitle`)
}
assert.ok(ownSubtitleNamed('Bible Black - New Testament Recap.mkv', fixtures.guardBibleBlackRecap.target), 'a recap its own title names')
// The form a special takes is no other release (the full replay's `[NoobSubs] IS Infinite Stratos 2 OVA` pack).
const wedding = { anilistId: 98860, format: 'SPECIAL', episodes: 1, nextEpisode: 1, title: 'IS: Infinite Stratos 2 - Infinite Wedding',
  titles: ['IS: Infinite Stratos 2 - Infinite Wedding'] }
assert.ok(ownSubtitleNamed('[NoobSubs] IS Infinite Stratos 2 OVA (1080p Blu-ray Dual Audio 10bit FLAC)/[NoobSubs] IS Infinite Stratos 2 - Wedding Picture Drama (1080p Blu-ray 10bit FLAC)[87C1177E].mkv', wedding))
// A plural kind word names several works: `Bakuretsu Tenshi Infinity Specials` is the specials entry, not the one OVA (the gate's
// synonym case, with no relation to tell them apart).
const infinity = { anilistId: 2205, format: 'OVA', episodes: 1, nextEpisode: 1, title: 'Bakuretsu Tenshi: Infinity',
  titles: ['Bakuretsu Tenshi: Infinity', 'Burst Angel: Infinity', 'Bakuretsu Tenshi OVA', 'Burst Angel OVA'] }
assert.ok(ownSubtitleNamed('[Grp] Bakuretsu Tenshi Infinity - 01 [1080p][ABCDEF01].mkv', infinity), 'the OVA named by its subtitle')
assert.ok(!ownSubtitleNamed('[Grp] Bakuretsu Tenshi Infinity Specials - 01 [1080p][ABCDEF01].mkv', infinity), 'its specials')
assert.ok(ownSubtitleNamed('[Grp] Bakuretsu Tenshi Infinity Specials - 01 [1080p][ABCDEF01].mkv',
  { ...infinity, anilistId: 2212, format: 'SPECIAL', title: 'Bakuretsu Tenshi: Infinity Specials', titles: ['Bakuretsu Tenshi: Infinity Specials'] }),
'the specials entry its own title names')
const lupin = fixtures.lupinFujiko.target
assert.ok(!ownSubtitleNamed("Lupin III Fujiko's Unlucky Days Movie.mkv", lupin), 'a film word for a special')
assert.ok(!ownSubtitleNamed('Lupin III - Ai no Da Capo.mkv', { ...lupin, episodes: 2 }), 'a target of several episodes')
const tri1 = fixtures.digimonTri1.target
assert.ok(!ownSubtitleNamed('[Judas] Digimon Adventure Tri - 02 - Reunion.mkv', tri1), 'another film\'s number')
assert.ok(!ownSubtitleNamed('[Judas] Digimon Adventure Tri - Reunion.mkv', fixtures.digimonTri2.target), 'another film\'s subtitle')

// 4. The refusal audit's right refusals stay refused: no file of theirs states the target's subtitle.
for (const name of Object.keys(fixtures).filter((key) => key.startsWith('guard'))) {
  const { manifest, target } = fixtures[name]
  for (const file of manifest.files.filter((file) => isVideoFilePath(file.path))) {
    assert.ok(!ownSubtitleNamed(file.path, target), `${name}: ${file.path}`)
  }
  assert.notEqual(inspect(name).verification.verdict, 'verified', name)
}

// 5. The wrong deliveries the first form of the rule made in the full replay (their file names as the torrents spell them).
// `ef: a tale of memories. - Recollections` also answers to `ef ~ A Tale of Melodies - Recollections`: the series it recalls is a part
// before its subtitle, and `ef - A Tale of Melodies 01` is that series' first episode.
const ef = fixtures.efRecollectionsTarget.target
assert.ok(!ownSubtitleNamed('[Anime.Awmn] Ef - A Tale of Melodies/[Anime.Awmn] Ef - A Tale of Melodies 01.mkv', ef))
assert.ok(ownSubtitleNamed('[Grp] ef - a tale of memories - Recollections.mkv', ef))
// `Bible Black: New Testament Recap`: the recap states its `Recap`; `Bible Black New Testament 01` is the OVA series' first episode.
const recap = fixtures.guardBibleBlackRecap.target
assert.ok(!ownSubtitleNamed('Bible Black/Bible_Black_New_Testament_01_(h264)_[04995C14].mkv', recap))
// The film `Koutetsujou no Kabaneri: Unato Kessen`, aired in three parts: each part's file states the subtitle, so none is the film.
const unato = fixtures.kabaneriUnatoTarget.target
const parts = ['01', '02', '03'].map((n) => `[Erai-raws] Koutetsujou no Kabaneri - Unato Kessen - 01 ~ 03 [1080p][Multiple Subtitle]/[Erai-raws] Koutetsujou no Kabaneri - Unato Kessen - ${n} [1080p][Multiple Subtitle].mkv`)
assert.ok(ownSubtitleNamed(parts[0], unato))
const partsManifest = { infoHash: 'a'.repeat(40), name: parts[0].split('/')[0], files: parts.map((path) => ({ path, length: 700e6 })) }
const partsCandidate = { title: '[Erai-raws] Koutetsujou no Kabaneri - Unato Kessen - 01 ~ 03 [1080p][Multiple Subtitle]', infoHash: 'a'.repeat(40) }
const partsInspection = manifestInspection(partsCandidate, unato, partsManifest, {})
assert.notEqual(partsInspection.verification.verdict, 'verified', JSON.stringify(partsInspection.delivery.selectedFileIndexes))
// One of them alone, a torrent of its own, is still a part the name states no differently: not the film.
const one = { infoHash: 'b'.repeat(40), name: parts[0].split('/')[1], files: [{ path: parts[0].split('/')[1], length: 700e6 }] }
assert.ok(ownSubtitleNamed(one.files[0].path, unato), 'the name alone cannot tell the part from the film')

console.log('fileNameProof selftest: ok')
