// A bit depth (`10-bit`, `10bit`, `8 bit`) after the tags is no episode number: `[mal lu zen] ODDTAXI - 01 v2 [720p] 10-bit.mkv` read as
// episode 10, because episodesFromFileName's bare scan takes the last free number. The app narrows a pack's files with this reading
// (torrentDelivery.js, nzbManifest.js), so a hand-queued or modal release named like that selected episode 10's file. The cases are
// ported from the release index's test/bit-depth-episode.test.mjs.
// Run: node --experimental-default-type=module common/modules/anime/episodeFromName.selftest.mjs
import assert from 'node:assert/strict'
import { episodesFromFileName, wantedEpisodeFileIndexes } from './episodeFromName.js'

const cases = [
  ['[mal lu zen] ODDTAXI - 01 v2 [720p] 10-bit.mkv', [1]],
  ['[mal lu zen] ODDTAXI - 12 v2 [720p] 10bit.mkv', [12]],
  ['Show - 03 v2 8 bit.mkv', [3]],
  ['Show - 05 v3 12-bits.mp4', [5]],
  ['Show - 01 [720p] 10-bit.mkv', [1]],
  ['Bleach 001 1080p HEVC 10 bit FLAC.mkv', [1]],
  // A number that is the episode stays one.
  ['Show - 10.mkv', [10]],
  ['Show - 10 v2.mkv', [10]],
  ['Show - 12 [1080p].mkv', [12]],
  // A codec's number is no episode, but episodes 264 and 265 of a long series are.
  ['Show 1080p H.264.mkv', []],
  ['Show 1080p x 265.mkv', []],
  ['Show - 05 (BD 1080p H.265).mkv', [5]],
  // A dashed number with a unit is no range of episodes; a real range stays one.
  ['Show - S01E05-10bit-x265.mkv', [5]],
  ['Show.S01E01-4K.mkv', [1]],
  ['Show.S01E01-2nd Chance.mkv', [1]],
  ['Show.S01E05-06v2.mkv', [5, 6]],
  ['Show.S01E01-12END.mkv', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]],
  ['Show.S01E02-E03.mkv', [2, 3]],
  ['Mushoku Tensei S02E00.mkv', [0]],
  ['Kaiju 8 S01E00 [1080p].mkv', [0]],
  ['One Piece 264.mkv', [264]],
  ['Detective Conan - 265 [720p].mkv', [265]],
  ['[Koten_Gars] One Piece - 0783 [FUNi-DL][h.264][1080p][AAC] [4114DB39].mkv', [783]],
  // Episodes past 999, never a year, a picture height or a number of the show's name.
  ['[SubsPlease] One Piece - 1122 (1080p) [AB12CD34].mkv', [1122]],
  ['One.Piece.S21E1071.1080p.WEB.H264-VARYG.mkv', [1071]],
  ['One.Piece.S21E1071-1080p.mkv', [1071]],
  ['One.Piece.1071.1080p.WEB.x264.mkv', [1071]],
  ['One Piece - 1071 - Title - 2.mkv', [1071]],
  ['One Piece - 1071-1072 [1080p].mkv', [1071, 1072]],
  ['One Piece - 21x1071 - Title.mkv', [1071]],
  ['One Piece - 1080 [1080p].mkv', [1080]],
  ['[Group][One Piece][1071][1080P].mp4', [1071]],
  ['海贼王 第1071集 [1080P].mp4', [1071]],
  ['Show - 1080.mkv', []],
  ['Show - 2024 [1080p].mkv', []],
  ['Show 1998 [1080p].mkv', []],
  ['Show S2024E05.mkv', []],
  ['[Group][Show][2024][1080].mkv', []],
  ['Meiji Gekken - 1874 - 01 [1080p].mkv', [1]],
  // A half episode is its own, never the whole one beside it.
  ['[G] Show - 07.5 [1080p].mkv', [7.5]],
  ['Show S01E07.5 1080p.mkv', [7.5]],
  ['Show.07.5.1080p.mkv', [7.5]],
  ['Show - 07.5 - Recap 2.mkv', [7.5]],
  ['Show.S01E07.5.Centimeters.per.Second.1080p.mkv', [7]],
  ['2.5 Jigen no Ririsa 05.mkv', [5]],
  ['Show.05.DDP5.1.mkv', [5]],
  // An everyday word in an episode's title does not make an extra of it; the word alone does.
  ['Show S01E05 - A Special Day [1080p].mkv', [5]],
  ['Show.S01E05.A.Special.Day.1080p.WEB-DL.mkv', [5]],
  ['Show - 12 - The Menu of Truth [1080p].mkv', [12]],
  ['Show.S01E12.Preview.of.Hell.mkv', [12]],
  ['Show - 05 - Special.mkv', []],
  ['Show - 05 - Next Episode Preview.mkv', []],
  ['Show - 05 - Disc Menu.mkv', []],
  ['Show.S01E05.Special.MULTi.1080p.mkv', []],
  ['Show Specials - 01 - A Nice Day.mkv', []],
  ['Show/Specials/Show - 01 - A Special Day.mkv', []],
  ['Show - 01 - NCOP.mkv', []],
  // The prologue, with a title or without a dash; the 00 of Gundam 00 is its name.
  ['Fate stay night UBW - 00 - Prologue.mkv', [0]],
  ['Show - 00 - Prologue 2.mkv', [0]],
  ['Show 00.mkv', [0]],
  ['[G][Show][00][1080P].mp4', [0]],
  ['Mobile Suit Gundam 00 [BD 1080p].mkv', []],
  ['[G]_Mobile_Suit_Gundam_00_[05].avi', [5]]
]
for (const [name, want] of cases) assert.deepEqual(episodesFromFileName(name), want, name)
console.log(`episodeFromName selftest: ok (${cases.length} names)`)
assert.deepEqual(wantedEpisodeFileIndexes(['Show S02E00.mkv', 'Show S02E01.mkv', 'Show S02E02.mkv'], [0], { seasonHint: 2 }), [0], 'the prologue of a pack, not the whole pack')
// What a pack asked for one episode downloads.
const taken = (names, episode, opts) => wantedEpisodeFileIndexes(names, [episode], opts).map((i) => names[i])
assert.deepEqual(taken(['P/One Piece - 1100 [x].mkv', 'P/One Piece - 1101 [x].mkv'], 1101), ['P/One Piece - 1101 [x].mkv'])
assert.deepEqual(taken(['P/Show - 05 [x].mkv', 'P/Show - 07 [x].mkv', 'P/Show - 07.5 [x].mkv'], 5), ['P/Show - 05 [x].mkv'])
assert.deepEqual(taken(['P/Show S01E07.mkv', 'P/Show S01E07.5.mkv'], 7), ['P/Show S01E07.mkv'])
assert.deepEqual(taken(['P/Show S01E04 - Rain.mkv', 'P/Show S01E05 - A Special Day.mkv', 'P/Show S01E06 - Sun.mkv'], 5), ['P/Show S01E05 - A Special Day.mkv'])
assert.deepEqual(taken(['P/Show - 00 - Prologue.mkv', 'P/Show - 01 - Start.mkv'], 0), ['P/Show - 00 - Prologue.mkv'])
assert.deepEqual(taken(['P/Show S01E05 - A Special Day.mkv', 'P/Show OVA - 01.mkv'], 1, { extrasTarget: true }), ['P/Show OVA - 01.mkv'], 'an OVA is not looked for among the episodes')
