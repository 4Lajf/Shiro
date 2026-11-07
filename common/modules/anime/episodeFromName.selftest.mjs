// A bit depth (`10-bit`, `10bit`, `8 bit`) after the tags is no episode number: `[mal lu zen] ODDTAXI - 01 v2 [720p] 10-bit.mkv` read as
// episode 10, because episodesFromFileName's bare scan takes the last free number. The app narrows a pack's files with this reading
// (torrentDelivery.js, nzbManifest.js), so a hand-queued or modal release named like that selected episode 10's file. Ported from the
// release index's batch-5 copy (anime-release-index 2110482, its test/bit-depth-episode.test.mjs: these cases).
// Run: node --experimental-default-type=module common/modules/anime/episodeFromName.selftest.mjs
import assert from 'node:assert/strict'
import { episodesFromFileName } from './episodeFromName.js'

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
  // A codec's number is no episode, but episodes 264 and 265 of a long series are (the old token list refused every 264/265).
  ['Show 1080p H.264.mkv', []],
  ['Show 1080p x 265.mkv', []],
  ['Show - 05 (BD 1080p H.265).mkv', [5]],
  ['One Piece 264.mkv', [264]],
  ['Detective Conan - 265 [720p].mkv', [265]],
  ['[Koten_Gars] One Piece - 0783 [FUNi-DL][h.264][1080p][AAC] [4114DB39].mkv', [783]]
]
for (const [name, want] of cases) assert.deepEqual(episodesFromFileName(name), want, name)
console.log(`episodeFromName selftest: ok (${cases.length} names)`)
