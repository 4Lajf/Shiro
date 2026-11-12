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
console.log('folderWatch selftest: ok')
