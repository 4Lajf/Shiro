// node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/parentSpecialSlot.selftest.mjs
// An extra's file in its parent's pack, filed in the extra's place among the parent's TVDB specials (`parentSpecialSlot`,
// `parentSlotFileIndex`, `parentPackSlot`). Shapes from the MAL top-10k benchmark's reviewer packs (full-9a17c728, 2026-10-31).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import zlib from 'node:zlib'
import { parentSpecialSlot } from './episodeMapping.js'
import { parentSlotFileIndex } from './benchmarkVerifier.js'
import { manifestInspection, classifyDeliveryInspection } from './candidateInspection.js'
import { setReleaseIndexProofSource } from './releaseIndexProof.js'

const date = (s) => { const [year, month, day] = s.split('-').map(Number); return { year, month, day } }
const media = ({ id = 1, format = 'SPECIAL', romaji, start, duration, episodes = 1, parentId }) => ({
  id, format, title: { romaji, english: null }, synonyms: [], startDate: date(start), duration, episodes,
  relations: { edges: [{ relationType: 'PARENT', node: { id: parentId, type: 'ANIME', format: 'TV', title: { romaji: 'True Tears', english: 'True Tears' } } }] }
})
const tvdbRow = (title, n, { airdate = '', length = 1, jat } = {}) => ({ title: { en: title, ...(jat ? { 'x-jat': jat } : {}) }, airdate, length,
  seasonNumber: 0, episodeNumber: n })

// --- parentSpecialSlot: the place TVDB gives the extra among the parent's specials.
// An extra ani.zip maps to no AniDB work: its parent's AniDB special (title, date, length) and TVDB's number for it.
const trueTearsRecord = {
  mappings: { anilist_id: 2129, anidb_id: 5617, thetvdb_id: 81187 },
  episodes: {
    1: { title: { en: 'I Don`t Have... Anything I Want to Do' }, airdate: '2008-01-06', length: 25, seasonNumber: 1, episodeNumber: 1 },
    S2: tvdbRow('DVD1 Special', 1, { airdate: '2008-03-25' }),
    S3: tvdbRow('DVD2 Special', 2, { airdate: '2008-04-25' }),
    S13: tvdbRow('Epilogue', 8, { airdate: '2011-03-26', length: 3 }),
    S9: tvdbRow('The Story of Raigomaru and Jibeta', 9, { length: 9, jat: 'Raigomaru to Jibeta no Monogatari' }),
    S10: { title: { en: 'Interview with the cast' }, length: 25 }
  }
}
const raigomaru = media({ id: 9002, romaji: 'True Tears: Raigomaru to Jibeta no Monogatari', start: '2010-03-26', duration: 8, parentId: 2129 })
const slot = parentSpecialSlot(raigomaru, { mappings: { anilist_id: 9002, anidb_id: null }, episodes: {} }, trueTearsRecord, 1)
assert.deepEqual(slot && { slot: slot.slot, known: slot.known }, { slot: 9, known: [1, 2, 8, 9] }, 'the parent special TVDB files at S00E09')
assert.equal(parentSpecialSlot(raigomaru, null, trueTearsRecord, 2), null, 'a later key has no special of its own')
assert.equal(parentSpecialSlot({ ...raigomaru, format: 'TV' }, null, trueTearsRecord, 1), null, 'no extra')
assert.equal(parentSpecialSlot(raigomaru, null, { ...trueTearsRecord, mappings: { ...trueTearsRecord.mappings, anilist_id: 1 } }, 1), null,
  "another work's record")

// An extra with an AniDB work of its own: its own row in season 0 of the parent's TVDB series; another series' season 0 is no slot.
const ownRecord = (tvdb) => ({ mappings: { anilist_id: 8197, anidb_id: 7451, thetvdb_id: tvdb }, episodes: { 1: tvdbRow('Drinking Party Fortress Battle', 1) } })
const soraParent = { mappings: { anilist_id: 6802, anidb_id: 6941, thetvdb_id: 114701 }, episodes: { S1: tvdbRow('Preview', 2) } }
const soraOva = { ...media({ id: 8197, format: 'OVA', romaji: 'So Ra No Wo To OVA', start: '2010-07-23', duration: 25, parentId: 6802 }) }
assert.deepEqual(parentSpecialSlot(soraOva, ownRecord(114701), soraParent, 1)?.known, [1, 2], 'the own row and the parent\'s specials')
assert.equal(parentSpecialSlot(soraOva, ownRecord(99999), soraParent, 1), null, "another TVDB series' season 0")

// --- parentSlotFileIndex: the pack's file in the slot, the pack's season 0 numbered as TVDB numbers the parent's specials.
const target = (slotNumber, known, extra = {}) => ({ format: 'SPECIAL', episodes: 1, nextEpisode: 1,
  relatedTitles: [{ id: 2129, relationType: 'PARENT', format: 'TV', titles: ['True Tears', 'Symphogear AXZ', 'Example Show'] }],
  parentSpecialSlot: { version: 'parent-special-slot-v1', slot: slotNumber, known }, ...extra })
const tenrai = ['True Tears [BD]/True Tears - S01E01.mkv', 'True Tears [BD]/True Tears - S01E02.mkv',
  ...[1, 2, 3, 4, 5, 6, 7].map((n) => `True Tears [BD]/Specials/True Tears - S00E0${n} - Special ${n}.mkv`),
  'True Tears [BD]/Specials/True Tears - S00E09 - The Story Of Raigomaru And Jibeta.mkv']
assert.equal(parentSlotFileIndex(target(9, [1, 2, 3, 4, 5, 6, 7, 8, 9]), tenrai), tenrai.length - 1,
  "part of the parent's list closing where TVDB's closes (the epilogue, 8, missing)")
assert.equal(parentSlotFileIndex(target(9, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), tenrai), -1, "the pack's list closes before TVDB's")
assert.equal(parentSlotFileIndex(target(2, [2, 3, 4, 5]), tenrai), tenrai.indexOf('True Tears [BD]/Specials/True Tears - S00E02 - Special 2.mkv'),
  "a franchise's season 0 holding every special TVDB gives the parent")
assert.equal(parentSlotFileIndex(target(9, [1, 2, 3, 4, 5, 6, 7, 8, 9], { format: 'TV' }), tenrai), -1, 'no extra')
assert.equal(parentSlotFileIndex(target(9, [1, 2, 3, 4, 5, 6, 7, 8, 9], { episodeTitles: { own: [], other: ['thestoryofraigomaruandjibeta'] } }), tenrai), -1,
  "a name spelling another episode's title")
assert.equal(parentSlotFileIndex(target(9, [1, 2, 3, 4, 5, 6, 7, 8, 9], { relatedTitles: [{ id: 1, relationType: 'PARENT', titles: ['Another Series'] }] }),
  tenrai), -1, "a pack naming neither the parent nor the extra: another series' season 0")
// Kirika numbers the four AXZ shorts S00E07..E10; TVDB has a live digest at 7 and the shorts at 8..11. Its S00E08 is the second short.
const kirika = [7, 8, 9, 10].map((n) => `[Kirika] Symphogear AXZ (2017) [BD]/Specials/[Kirika] Senki Zesshoushinai Symphogear (2017) - S00E${String(n).padStart(2, '0')} [BD 1080p AV1].mkv`)
assert.equal(parentSlotFileIndex(target(8, [7, 8, 9, 10, 11], { episodes: 4 }), kirika), -1, 'a season 0 counted on its own list')
assert.equal(parentSlotFileIndex(target(8, [7, 8, 9, 10], { episodes: 4 }), kirika), 1, 'the same pack against a list it matches')
// Two copies of the slot (`1080p`, `720p`), a span (`S00E01-E02`) and a bonus noted in season 0 name no one file.
const show = (names) => names.map((name) => `Example Show [BD]/${name}`)
assert.equal(parentSlotFileIndex(target(1, [1, 2]), show(['Example Show - S00E01.mkv', 'Example Show - S00E02.mkv'])), 0, 'a second number TVDB shares')
// A lone `S00E03` states no list. Gecko's KONOSUBA S00E03 is Bonus Stage's first episode (TVDB S0E6); the OAD is TVDB's S0E3 (gate
// hf0528bev2, neg:hunt9_far, AnimeTosho 689024: its one file and its listing).
const oad = target(3, [3], { format: 'OVA', relatedTitles: [{ id: 21202, relationType: 'PARENT', titles: ['Kono Subarashii Sekai ni Shukufuku wo!', "KONOSUBA -God's blessing on this wonderful world!", 'Konosuba'] }],
  rawSearchTitles: ['Kono Subarashii Sekai ni Shukufuku wo!: Kono Subarashii Choker ni Shukufuku wo!', 'Konosuba OVA', 'konosuba OAD'],
  titles: ['Konosuba God`s Blessing on This'] })
const gecko = ["[Gecko] KONOSUBA - God's blessing on this wonderful world! - S00E03 - Red Stream Explosion! [BILI.WEB-DL 1920x1080 AVC 8bit, AAC 2.0, MULTi (EN TH ID ZH-S)][7F7515C1].mkv"]
const geckoListing = "[Gecko] KONOSUBA - God's blessing on this wonderful world! S00E03 | この素晴らしい世界に祝福を！ | Kono Subarashii Sekai ni Shukufuku wo! 3: Bonus Stage (2016) [BILI.WEB-DL 1920x1080 AVC 8bit, AAC 2.0, MULTi (EN TH ID ZH-S/CHS)][7F7515C1]"
assert.equal(parentSlotFileIndex(oad, gecko, [gecko[0], geckoListing]), -1, 'a lone season-0 number under the parent\'s name only')
assert.equal(parentSlotFileIndex(oad, ['[Grp] Konosuba OVA - S00E03.mkv'], ['[Grp] Konosuba OVA - S00E03']), 0, 'a lone video named by an own title')
assert.equal(parentSlotFileIndex(oad, ['[Grp] Konosuba OVA/Konosuba OVA - S00E03.mkv', '[Grp] Konosuba OVA/Konosuba - 01.mkv'], ['[Grp] Konosuba OVA']), -1,
  'an own title over a pack: its season 0 still unanchored')
assert.equal(parentSlotFileIndex(target(1, [1]), show(['Example Show - S00E01 - 1080p.mkv', 'Example Show - S00E01 - 720p.mkv'])), -1, 'two copies')
assert.equal(parentSlotFileIndex(target(1, [1, 2]), show(['Extras/Example.Show.S00E01-E02.1080p.mkv'])), -1, 'a span')
assert.equal(parentSlotFileIndex(target(7, [1, 7]), show(['Example Show - S00E01.mkv', 'Example Show - S00E07 - Tokuten Disc Music Clip.mkv'])), -1,
  'a noted bonus')

// --- End to end on recorded packs (fixtures/parentSpecialSlot.fixtures.jsonl.gz: the probe's target, its parent's slot and titles as the
// commit builds them, each attempt's candidate, manifest and catalog reference). `accept`: the pack is accepted with that file alone;
// otherwise never accepted. True Tears' Raigomaru special (S00E09), Symphogear GX's shorts (S00E03), Shinmai Maou's Maria commentary
// (S00E03); Railgun S's Motto Marutto Railgun in Sav1or's franchise pack (S00E07: TVDB's MMR III, the pack naming its S00E01/E02 MMR
// and MMR II as TVDB does; the pack review had missed the OVA folder); Kirika's Symphogear AXZ season 0, counted on its own list, refused.
// From the probes: DxD BorN's Maximum Titillation in IK's season 3 pack (S00E11; the torrent is named `Season 3 - BorN`, the listing
// `High School DxD BorN`), Shinmai Maou BURST's specials in Tenrai-Sensei's franchise pack (S00E09).
const [, ...cases] = zlib.gunzipSync(fs.readFileSync(new URL('./fixtures/parentSpecialSlot.fixtures.jsonl.gz', import.meta.url)))
  .toString('utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
assert.ok(cases.length >= 4, 'the recorded cases')
try {
  for (const row of cases) {
    setReleaseIndexProofSource(() => [])
    for (const attempt of row.attempts) {
      const inspection = manifestInspection(attempt.candidate, row.target, attempt.manifest, { catalogReference: attempt.catalogReference })
      const selected = inspection.delivery.selectedFileIndexes || []
      const verdict = classifyDeliveryInspection({ manifest: attempt.manifest, verification: inspection.verification, deliverySelectedFileIndexes: selected,
        deliveryWholePackFallback: inspection.delivery.wholePackFallback })
      const files = selected.map((index) => attempt.manifest.files[index].path.split('/').pop())
      if (attempt.expect.accept) {
        assert.equal(verdict, 'accepted', `${row.id} ${attempt.candidate.title}: accepted (${JSON.stringify(inspection.verification.uncertainties)})`)
        assert.deepEqual(files, [attempt.expect.accept], `${row.id}: the slot's file alone`)
      } else {
        assert.notEqual(verdict, 'accepted', `${row.id} ${attempt.candidate.title}: never accepted (${files.join(', ')})`)
      }
    }
  }
} finally {
  setReleaseIndexProofSource(null)
}

console.log(`parentSpecialSlot selftest: ok (${cases.length} recorded cases)`)
