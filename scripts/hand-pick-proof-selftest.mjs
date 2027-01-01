// A release queued by hand from an episode's release window. When its row carries the server's own proven file for that
// window's show and episode, the download is handed to the engine as that episode's (with a proof run), so the file is recorded
// as what the server proved it to be when it is done, like an automatic download's (coordinator's ruling 2026-11-12: "it is the
// server's statement, not the viewer's claim"). A row with no proven file is handed over as before: nothing is named.
// Through the real common/modules/torrent.js stage() and torrentDelivery.js rowDeliveryStage(); the engine is stood in for.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/hand-pick-proof-selftest.mjs
import assert from 'node:assert/strict'
import { torrent, sent, settle, MAGNET, setSettings, watchdog } from './stage-stand.mjs'
import { rowDeliveryStage } from '../common/modules/torrentDelivery.js'

// A folder is chosen: the "where should downloads go" question plays no part here.
setSettings({ torrentPathNew: 'D:/Anime', downloadFolderAsked: true })

const HASH = 'a'.repeat(40)
const media = { id: 21804 }
// What the release window does on "queue" (ReleaseSearch.svelte): the row's delivery with the window's show and episode.
const queue = async (row, window_, hash = HASH) => {
  const served = rowDeliveryStage(row.delivery, { mediaId: window_.media?.id, episode: window_.episode })
  await torrent.stage(MAGNET(sent.length + 1), { media: window_.media, episode: window_.episode }, hash, undefined, served?.episodes, served?.opts)
  await settle()
  return sent.at(-1)
}

// 1. The row carries the server's proven file, one that holds five episodes (catalogue episode 7 is the second in it).
const proven = { delivery: { wantedEpisodes: [7], selectedFiles: [{ index: 1, path: 'Saiki/Saiki - 02.mkv', joined: { lo: 6, hi: 10, episode: 7, place: 2, episodes: 5 } }] } }
let [, hash, , wanted, opts] = await queue(proven, { media, episode: 7 })
assert.equal(hash, HASH)
assert.deepEqual(wanted, [7])
assert.equal(opts.targetMediaId, 21804, 'the download is handed over as this show\'s')
assert.equal(opts.targetEpisode, 7, 'and this episode\'s')
assert.ok(opts.seasonalProofSessionId && opts.seasonalProofRunId, 'with a proof run: the engine may record the file when it is done')
assert.deepEqual(opts.fileIndexHints, [{ index: 1, path: 'Saiki/Saiki - 02.mkv', source: 'index', span: { first: 6, last: 10 } }], 'the proven file, with what it holds')
assert.ok(!('unattended' in opts), 'it is still a download the viewer started')

// 2. A row with no proven file: handed over as before, nothing named, no proof run.
;[, hash, , wanted, opts] = await queue({ delivery: null }, { media, episode: 7 }, 'b'.repeat(40))
assert.deepEqual(wanted, [7])
assert.equal(opts, undefined, 'no proven file: no claim')
;[, , , , opts] = await queue({ delivery: { wantedEpisodes: [7], selectedFiles: [] } }, { media, episode: 7 }, 'c'.repeat(40))
assert.equal(opts, undefined)

// 3. A proven file, but the window names no episode (a whole show's window): the files are taken as proven, nothing is named.
;[, , , , opts] = await queue(proven, { media, episode: undefined }, 'd'.repeat(40))
assert.ok(opts && !('targetMediaId' in opts) && !('seasonalProofRunId' in opts), 'no episode: no claim')
assert.deepEqual(opts.fileIndexHints, [{ index: 1, path: 'Saiki/Saiki - 02.mkv', source: 'index' }], 'and no span is made without the episode asked')

// 4. A film is handed over as one, by hand, by the app and played; one that is listed in several episodes is not.
const film = { id: 21519, format: 'MOVIE', episodes: 1 }
;[, , , wanted, opts] = await queue({ delivery: null }, { media: film, episode: 1 }, 'e'.repeat(40))
assert.deepEqual([wanted, opts], [[1], { isFilm: true }])
;[, , , , opts] = await queue(proven, { media: film, episode: 1 }, 'f'.repeat(40))
assert.deepEqual([opts.isFilm, opts.fileIndexHints.length], [true, 1])
await torrent.stage(MAGNET(7), { media: film, episode: 1 }, '7'.repeat(40), 'D:/Anime', [1], { unattended: true, targetMediaId: film.id, targetEpisode: 1 })
assert.equal(sent.at(-1)[4].isFilm, true)
;[, , , , opts] = await queue({ delivery: null }, { media: { ...film, episodes: 3 }, episode: 1 }, '8'.repeat(40))
assert.deepEqual(opts, { isFilm: false }, 'said, as the film and the first episode of one pack are both asked for as 1')
;[, , , , opts] = await queue({ delivery: null }, { media: { id: 5 }, episode: 1 }, '6'.repeat(40))
assert.equal(opts, undefined, 'a show nothing is known of')
;[, , , , opts] = await queue({ delivery: null }, { media: { ...film, title: { romaji: 'Film', english: 'The Film' }, synonyms: Array.from({ length: 40 }, (_, i) => `${i} `.repeat(200)) }, episode: 1 }, '5'.repeat(40))
assert.deepEqual(opts.filmTitles.slice(0, 2), ['Film', 'The Film'])
assert.ok(JSON.stringify(opts.filmTitles).length < 2_000, 'they are stored with the request')
const played = []
globalThis.__engine.stream = (...args) => { played.push(args) }
for (const show of [film, { id: 1, format: 'TV', episodes: 12 }]) {
  await torrent.add(MAGNET(9), { media: show, episode: 1, listed: true }, '9'.repeat(40))
  await settle()
}
assert.deepEqual(played.map((args) => args[4]), [{ isFilm: true, episodes: [1] }, { isFilm: false, episodes: [1] }])

clearTimeout(watchdog)
console.log('hand-pick-proof-selftest: ok (a hand-queued release with the server\'s proven file is handed over as that episode\'s; one without is not)')
process.exit(0)
