// Owner 2026-11-10 (R111): "the user should be asked about the download directory use the default only as fallback and clearly
// inform the user of the temp directory and that is only temporary and to set their own". A download the app starts by itself
// (AutoGrab) was never held by that question: with no folder chosen it went into the temporary folder and nothing was said.
// Now, through the real common/modules/torrent.js stage() and common/modules/downloadFolder.js (scripts/stage-stand.mjs):
// - an install that holds no download yet: the app's own download waits and the question is raised (never over the player);
// - an install that already downloads: it goes on, and the viewer is asked all the same;
// - a folder chosen, the question answered, or AutoGrab's own folder set: nothing is asked;
// - a question closed without an answer is not raised again in this run.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/folder-ask-automatic-selftest.mjs
import assert from 'node:assert/strict'
import { torrent, folder, sent, settle, MAGNET, search, setSettings, page, watchdog } from './stage-stand.mjs'

const own = { unattended: true, targetMediaId: 7, targetEpisode: 3 }
const byItself = (n, downloadPath, opts = own) => torrent.stage(MAGNET(n), search, undefined, downloadPath, [3], opts)
const questionUp = () => !!folder.folderQuestion.value
let answers = 0
folder.onFolderAnswer(() => { answers++ })

// 1. A new install (no folder, never asked, no download), an episode being watched: the app's own download waits, and the
//    question is held until the player is left.
setSettings({})
page.value = page.PLAYER
assert.equal(folder.automaticDownloadMay({ holdsDownloads: false }), 'wait')
assert.deepEqual(await byItself(1), { waiting: 'download_folder' })
await settle()
assert.equal(sent.length, 0, 'nothing is handed to the engine: nothing is written to the temporary folder unasked')
assert.equal(questionUp(), false, 'the question does not cover the player')
page.value = 'home'
await settle()
assert.equal(questionUp(), true, 'it comes once the player is left')
console.log('  ok a new install: the app\'s own download waits, and the question comes when the player is left')

// 2. The viewer chooses a folder: the waiting downloads are looked at again, and the next one goes.
globalThis.__pick = async () => ({ path: 'D:/Anime' })
assert.equal(await folder.pickDownloadFolder(), true)
folder.folderQuestion.value.done()
await settle()
assert.equal(answers, 1, 'whoever waited is told the question was answered')
assert.deepEqual(await byItself(2), { queued: true })
await settle()
assert.equal(sent.length, 1, 'with a folder chosen the download is handed over')
assert.equal(questionUp(), false)
console.log('  ok after "Choose folder…" the download goes, and nothing more is asked')

// 3. AutoGrab's own folder is set: that download has its place, nothing is asked. (Going back to no folder is a cleared folder,
//    which asks again at once (case 8); that question is closed here first.)
setSettings({})
await settle()
folder.folderQuestion.value?.done()
await byItself(3, 'E:/AutoGrab')
await settle()
assert.equal(sent.length, 2)
assert.equal(sent[1][2], 'E:/AutoGrab')
assert.equal(questionUp(), false, 'no question for a download with a folder of its own')
console.log('  ok a download with AutoGrab\'s own folder asks nothing')

// 4. An install that already holds a download and never answered: it keeps downloading where it does, and is asked.
torrent.completedTorrents.value = [{ infoHash: 'c'.repeat(40), name: 'Earlier' }]
assert.equal(folder.automaticDownloadMay({ holdsDownloads: torrent.holdsADownload() }), 'go-and-ask')
await byItself(4)
await settle()
assert.equal(sent.length, 3, 'not blocked: an app nobody is sitting at keeps getting its episodes')
assert.equal(questionUp(), true, 'and the viewer is asked')
// "Use the temporary folder for now" is an answer.
folder.keepTemporaryFolder()
folder.folderQuestion.value.done()
await settle()
assert.equal(answers, 2)
torrent.completedTorrents.value = []
await byItself(5)
await settle()
assert.equal(sent.length, 4, 'after "temporary for now" the app\'s own downloads go there by the viewer\'s word')
assert.equal(questionUp(), false)
console.log('  ok an install that already downloads is asked, not blocked; "temporary for now" is an answer')

// 5. The hand-over already found a download in AutoGrab's own record (grab/enqueue.js passes it on): the same.
setSettings({})
await byItself(6, undefined, { ...own, holdsDownloads: true })
await settle()
assert.equal(sent.length, 5)
assert.ok(!('holdsDownloads' in (sent[4][4] || {})), 'that note is not passed on to the engine')
assert.equal(questionUp(), true)

// 6. Closed without an answer: not an answer. A new install's own download still waits, and the question is not raised again
//    in this run (it comes at the next start).
folder.dismissFolderQuestion()
folder.folderQuestion.value.done()
await settle()
assert.equal(answers, 2, 'closing is no answer')
assert.deepEqual(await byItself(7), { waiting: 'download_folder' })
await settle()
assert.equal(sent.length, 5, 'still nothing written unasked')
assert.equal(questionUp(), false, 'not raised a second time in this run')
console.log('  ok a question closed without an answer is no answer, and is not raised again in this run')

// 7. An ask repeated after the engine came back is not looked at again; a download by hand is unchanged (after a close it goes).
await byItself(8, undefined, { ...own, askedAgain: true })
await torrent.stage(MAGNET(9), search, undefined, undefined, [3], undefined)
await settle()
assert.equal(sent.length, 7)

// 8. The chosen folder is cleared in Settings (open work 5.31): asked again at once, as on a first start, also after a question
//    closed earlier in this run; the earlier answer no longer stands. Never over the player.
setSettings({ torrentPathNew: 'D:/Anime', downloadFolderAsked: true })
await settle()
assert.equal(questionUp(), false)
page.value = page.PLAYER
globalThis.__settings.value = { ...globalThis.__settings.value, torrentPathNew: '' }
await settle()
assert.equal(globalThis.__settings.value.downloadFolderAsked, false, 'the answer about the folder now gone no longer stands')
assert.equal(questionUp(), false, 'not over the player')
page.value = 'home'
await settle()
assert.equal(questionUp(), true, 'asked again once the player is left')
assert.equal(folder.automaticDownloadMay({ holdsDownloads: false }), 'wait', "the app's own download waits again, as on a first start")
folder.folderQuestion.value.done()
// The Settings page clears it in the settings object itself (its tabs are bound to it) and sets that same object again: asked
// again all the same (the train's look of 17 Nov 17:50 found nothing asked).
setSettings({ torrentPathNew: 'D:/Anime', downloadFolderAsked: true })
await settle()
const same = globalThis.__settings.value
same.torrentPathNew = undefined
globalThis.__settings.value = same
await settle()
assert.equal(globalThis.__settings.value.downloadFolderAsked, false, 'cleared in place: the earlier answer no longer stands')
assert.equal(questionUp(), true, 'cleared in place: asked again')
folder.folderQuestion.value.done()
// A folder chosen or changed (not cleared) asks nothing.
setSettings({ torrentPathNew: 'D:/Anime', downloadFolderAsked: true })
await settle()
globalThis.__settings.value = { ...globalThis.__settings.value, torrentPathNew: 'E:/Other' }
await settle()
assert.equal(questionUp(), false)
assert.equal(globalThis.__settings.value.downloadFolderAsked, true)
console.log('  ok clearing the chosen folder asks again, as on a first start (never over the player)')

clearTimeout(watchdog)
console.log('folder-ask-automatic-selftest: ok')
process.exit(0)
