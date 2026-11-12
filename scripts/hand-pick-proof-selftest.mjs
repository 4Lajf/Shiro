// A release queued by hand from an episode's release window. When its row carries the server's own proven file for that
// window's show and episode, the download is handed to the engine as that episode's (with a proof run), so the file is recorded
// as what the server proved it to be when it is done, like an automatic download's (coordinator's ruling 2026-11-12: "it is the
// server's statement, not the viewer's claim"). A row with no proven file is handed over as before: nothing is named.
// Through the real common/modules/torrent.js stage() and torrentDelivery.js rowDeliveryStage(); the engine is stood in for.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/hand-pick-proof-selftest.mjs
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

clearTimeout(watchdog)
console.log('hand-pick-proof-selftest: ok (a hand-queued release with the server\'s proven file is handed over as that episode\'s; one without is not)')
process.exit(0)
