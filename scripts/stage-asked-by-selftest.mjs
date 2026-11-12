// Who started a download reaches the engine: the real common/modules/torrent.js stage() tells it when the app started the
// download by itself (AutoGrab), and says nothing of the kind for one the viewer started. The engine needs that to lift a
// viewer's dropped file only for a request by hand (scripts/download-engine-selftest.mjs "dropped-file-comes-back-by-hand").
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/stage-asked-by-selftest.mjs
import assert from 'node:assert/strict'
import { torrent, sent, settle, MAGNET, search, setSettings, watchdog } from './stage-stand.mjs'

// A folder is chosen: the "where should downloads go" question plays no part here.
setSettings({ torrentPathNew: 'D:/Anime', downloadFolderAsked: true })

await torrent.stage(MAGNET(1), search, undefined, undefined, [3], { unattended: true, targetMediaId: 7, targetEpisode: 3 })
await settle()
assert.equal(sent.length, 1)
assert.equal(sent[0][4]?.unattended, true, 'a download the app started by itself says so to the engine')
assert.equal(sent[0][4]?.targetMediaId, 7, 'beside what it already said')

await torrent.stage(MAGNET(2), search, undefined, undefined, [3], { targetMediaId: 7, targetEpisode: 3 })
await torrent.stage(MAGNET(3), null, undefined, undefined, undefined, undefined)
await settle()
assert.equal(sent.length, 3)
assert.ok(!('unattended' in (sent[1][4] || {})), 'a download the viewer started does not')
assert.equal(sent[2][4], undefined, 'and one with nothing to say still says nothing')

// The app's own download with nothing else to say still names who started it.
await torrent.stage(MAGNET(4), null, undefined, undefined, undefined, { unattended: true })
await settle()
assert.deepEqual(sent[3][4], { unattended: true })

clearTimeout(watchdog)
console.log('stage-asked-by-selftest: ok (the engine is told when the app started a download by itself)')
process.exit(0)
