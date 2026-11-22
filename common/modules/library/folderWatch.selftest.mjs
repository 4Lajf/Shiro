// The Library's side of the folder watch (folderWatch.js): it names its folders to the main process, again when the settings
// change them, and scans when it is told something changed.
// Run: node --experimental-default-type=module common/modules/library/folderWatch.selftest.mjs
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { startLibraryWatch } from './folderWatch.js'

/** The app's two calls, as the bridge has them; `tell()` is the main process saying a folder changed. */
const bridgeOf = () => { const b = { named: [], watchLibraryFolders: async (roots) => { b.named.push(roots) }, onLibraryFoldersChanged: (callback) => { b.tell = callback } }; return b }

{
  const bridge = bridgeOf()
  let folders = ['D:/Downloads/', 'E:/Anime/']
  let settingsChanged = null
  let scans = 0
  const watch = startLibraryWatch({ bridge, roots: () => folders, scan: async () => { scans++ }, onSettings: (fn) => { settingsChanged = fn } })
  assert.deepEqual(bridge.named, [['D:/Downloads/', 'E:/Anime/']], 'the folders are named at start')
  assert.deepEqual(watch.named(), ['D:/Downloads/', 'E:/Anime/'])
  // The settings change something else: the folders are not named again.
  settingsChanged()
  assert.equal(bridge.named.length, 1)
  // The viewer adds a folder, then removes one: named again each time.
  folders = [...folders, 'F:/More/']
  settingsChanged()
  folders = ['E:/Anime/', 'F:/More/']
  settingsChanged()
  assert.deepEqual(bridge.named.slice(1), [['D:/Downloads/', 'E:/Anime/', 'F:/More/'], ['E:/Anime/', 'F:/More/']])
  // Something appeared in a folder: the Library scans.
  bridge.tell()
  await sleep(5)
  assert.equal(scans, 1)
}
// Changes that come while a scan runs: one more scan after it, not one per change.
{
  const bridge = bridgeOf()
  let scans = 0
  let finish = null
  startLibraryWatch({ bridge, roots: () => ['D:/Downloads/'], scan: () => { scans++; return new Promise((resolve) => { finish = resolve }) } })
  bridge.tell()
  await sleep(5)
  bridge.tell(); bridge.tell(); bridge.tell()
  await sleep(5)
  assert.equal(scans, 1, 'still the first scan')
  finish()
  await sleep(5)
  assert.equal(scans, 2, 'one more for the three changes')
  finish()
  await sleep(5)
  bridge.tell()
  await sleep(5)
  assert.equal(scans, 3, 'and it scans again for a later change')
  finish()
}
// A scan that fails, folders that cannot be read, a system without the two calls (Android, the web page): nothing thrown.
{
  const bridge = bridgeOf()
  let scans = 0
  startLibraryWatch({ bridge, roots: () => ['D:/Downloads/'], scan: async () => { scans++; throw new Error('the disk is gone') } })
  bridge.tell()
  await sleep(5)
  bridge.tell()
  await sleep(5)
  assert.equal(scans, 2, 'a failed scan does not stop the next one')
  assert.deepEqual(startLibraryWatch({ bridge: bridgeOf(), roots: () => { throw new Error('no settings yet') }, scan: async () => {} }).named(), [])
  assert.deepEqual(startLibraryWatch({ bridge: {}, roots: () => ['D:/Downloads/'], scan: async () => {} }).named(), ['D:/Downloads/'])
  const refusing = { watchLibraryFolders: async () => { throw new Error('refused') }, onLibraryFoldersChanged: () => { throw new Error('no such call') } }
  assert.doesNotThrow(() => startLibraryWatch({ bridge: refusing, roots: () => ['D:/Downloads/'], scan: async () => {} }))
  await sleep(5)
}
// A scan that could not find something out (a name look-up got no answer) is made again by itself, after the waits given, and
// no more once a scan knows everything.
{
  const bridge = bridgeOf()
  const answers = [{ ran: true, again: true }, { ran: false, again: true }, { ran: true, again: false }]
  const at = []
  const start = Date.now()
  const watch = startLibraryWatch({ bridge, roots: () => ['D:/Downloads/'], scan: async () => { at.push(Date.now() - start); return answers[at.length - 1] }, againMs: [40, 80, 40, 40] })
  bridge.tell()
  await sleep(15)
  assert.equal(at.length, 1)
  assert.equal(watch.waiting(), true, 'a further scan is due')
  await sleep(300)
  assert.equal(at.length, 3, 'two further scans, then none: the third knew everything')
  assert.ok(at[1] - at[0] >= 35 && at[2] - at[1] >= 75, `the waits were kept: ${at.join(', ')} ms`)
  assert.equal(watch.waiting(), false)
}
// At most as many further scans as there are waits; a new change in the folders starts the count over.
{
  const bridge = bridgeOf()
  let scans = 0
  const watch = startLibraryWatch({ bridge, roots: () => ['D:/Downloads/'], scan: async () => { scans++; return { ran: true, again: true } }, againMs: [20, 20] })
  bridge.tell()
  await sleep(250)
  assert.equal(scans, 3, 'the scan of the change and two of its own, no more')
  assert.equal(watch.waiting(), false)
  bridge.tell()
  await sleep(250)
  assert.equal(scans, 6, 'a new change gets its further scans again')
}
// A scan that knows everything, or says nothing about it, is not made again; a change that comes while a further scan is due
// takes its place (one scan, not two).
{
  const bridge = bridgeOf()
  let scans = 0
  let answer = undefined
  const watch = startLibraryWatch({ bridge, roots: () => ['D:/Downloads/'], scan: async () => { scans++; return answer }, againMs: [60] })
  bridge.tell()
  await sleep(150)
  assert.deepEqual([scans, watch.waiting()], [1, false], 'no answer about it: not made again')
  answer = { ran: true, again: true }
  bridge.tell()
  await sleep(15)
  assert.deepEqual([scans, watch.waiting()], [2, true])
  answer = { ran: true, again: false }
  bridge.tell()
  await sleep(150)
  assert.deepEqual([scans, watch.waiting()], [3, false], 'the change made the scan that was due; none followed')
}
// scheduleAgain({ reset: true }) lets scanLibraryOnOpen / post-download scans queue the 2-minute retry when AniList was holding back (11.26).
{
  const bridge = bridgeOf()
  let scans = 0
  const watch = startLibraryWatch({ bridge, roots: () => ['D:/Downloads/'], scan: async () => { scans++; return { ran: true, again: false } }, againMs: [25, 40] })
  assert.equal(watch.waiting(), false)
  assert.equal(watch.scheduleAgain({ reset: true }), true, 'queues a scheduled retry')
  assert.equal(watch.waiting(), true)
  assert.equal(watch.scheduleAgain({ reset: true }), false, 'does not double-schedule while already waiting')
  await sleep(60)
  assert.equal(scans, 1, 'scheduled retry ran once')
  assert.equal(watch.waiting(), false)
}
console.log('folderWatch selftest: ok')
