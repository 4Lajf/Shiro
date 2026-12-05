// The Library's folder watch from end to end (half-built audit 2026-11-12, HB23): the app's real bridge file
// (electron/src/preload/preload.js) is loaded with a stand-in only for Electron's own wire, the main process's real two calls
// (libraryWatch.js `serveLibraryWatch`) are registered on that wire, and the Library's real side (folderWatch.js) is started on
// what the bridge exposes. Then a video is saved into a real folder on the disk, and the Library must scan.
//
// What this cannot show: the running app. That dialog.js makes the one call at start, and that the Library's start-up starts
// the watch (library/index.js `initLibrary`), is not run here.
// Run: node --experimental-default-type=module scripts/library-folder-watch-selftest.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { register } from 'node:module'
import { setTimeout as sleep } from 'node:timers/promises'

// Electron's wire between the page and the main process: what the page invokes reaches the handler the main process
// registered for that channel, with the page as the sender; what the main process sends to the page reaches the page's
// listeners for that channel. Nothing else of Electron is here.
globalThis.__wire = { handlers: new Map(), listeners: new Map(), exposed: {}, sentToPage: [] }
const electron = 'data:text/javascript,' + encodeURIComponent(`const wire = globalThis.__wire
const page = { isDestroyed: () => false, send: (channel, ...args) => { wire.sentToPage.push([channel, ...args]); for (const listener of wire.listeners.get(channel) || []) listener({}, ...args) } }
export const ipcMain = { handle: (channel, handler) => { wire.handlers.set(channel, handler) }, on: () => {} }
export const ipcRenderer = {
  invoke: async (channel, ...args) => { const handler = wire.handlers.get(channel); if (!handler) throw new Error('No handler registered for ' + channel); return handler({ sender: page }, ...args) },
  on: (channel, listener) => { wire.listeners.set(channel, [...(wire.listeners.get(channel) || []), listener]) },
  once: () => {}, send: () => {}, postMessage: () => {}, removeListener: () => {}, removeAllListeners: () => {}
}
export const contextBridge = { exposeInMainWorld: (name, api) => { wire.exposed[name] = api } }
export const webFrame = {}, webUtils = {}, sharedTexture = { setSharedTextureReceiver () {} }
export default { ipcMain, ipcRenderer, contextBridge }`)
register('data:text/javascript,' + encodeURIComponent(`export async function resolve (specifier, context, next) {
  return specifier === 'electron' ? { shortCircuit: true, url: ${JSON.stringify(electron)} } : next(specifier, context)
}`))
globalThis.window ??= globalThis
globalThis.addEventListener ??= () => {}

await import('../electron/src/preload/preload.js')
const { ipcMain } = await import('electron')
const { serveLibraryWatch, MOST_WATCHED } = await import('../electron/src/main/libraryWatch.js')
const { startLibraryWatch } = await import('../common/modules/library/folderWatch.js')

const bridge = globalThis.__wire.exposed.common
assert.equal(typeof bridge?.listVideoFiles, 'function', 'the app\'s bridge file exposed its calls')
assert.equal(typeof bridge.watchLibraryFolders, 'function', 'the page can name the Library\'s folders')
assert.equal(typeof bridge.onLibraryFoldersChanged, 'function', 'and can be told that something changed there')

const main = serveLibraryWatch(ipcMain, { settleMs: 150, apartMs: 0 })
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-library-wire-'))
const other = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-library-wire-'))
try {
  let folders = [root]
  let settingsChanged = null
  let scans = 0
  startLibraryWatch({ bridge, roots: () => folders, scan: async () => { scans++ }, onSettings: (fn) => { settingsChanged = fn } })
  await sleep(100)
  assert.deepEqual(main.watched(), [path.resolve(root)], 'the main process watches the folder the Library named')

  // The viewer's Usenet program (or the viewer) saves an episode into the folder: the Library scans, once.
  fs.mkdirSync(path.join(root, 'Show'))
  fs.writeFileSync(path.join(root, 'Show', 'Show - 03.mkv'), 'not a real video')
  for (let waited = 0; waited < 10_000 && scans === 0; waited += 50) await sleep(50)
  assert.equal(scans, 1, 'a video saved into a Library folder made the Library scan')
  await sleep(500)
  assert.equal(scans, 1, 'once')

  // The file is deleted outside the app: the Library scans again (and drops it).
  fs.rmSync(path.join(root, 'Show', 'Show - 03.mkv'))
  for (let waited = 0; waited < 10_000 && scans === 1; waited += 50) await sleep(50)
  assert.equal(scans, 2, 'a video that went made the Library scan')

  // The viewer adds a folder in the settings: it is watched from then on, with no restart.
  folders = [root, other]
  settingsChanged()
  await sleep(100)
  assert.deepEqual(main.watched(), [path.resolve(root), path.resolve(other)])
  fs.writeFileSync(path.join(other, 'Other - 01.mp4'), 'not a real video')
  for (let waited = 0; waited < 10_000 && scans === 2; waited += 50) await sleep(50)
  assert.equal(scans, 3, 'a video saved into the folder added later made the Library scan')

  // The viewer removes the first folder: what happens there is no news any more.
  folders = [other]
  settingsChanged()
  await sleep(100)
  assert.deepEqual(main.watched(), [path.resolve(other)])
  fs.writeFileSync(path.join(root, 'Show', 'Show - 04.mkv'), 'not a real video')
  await sleep(900)
  assert.equal(scans, 3, 'a folder no longer in the Library says nothing')

  // What the page is sent carries no file name, and the page cannot make the main process watch more than its limit.
  let sent = null
  bridge.onLibraryFoldersChanged((...args) => { sent = args })
  fs.writeFileSync(path.join(other, 'Other - 02.mkv'), 'not a real video')
  for (let waited = 0; waited < 10_000 && sent === null; waited += 50) await sleep(50)
  assert.deepEqual(sent, [], 'the page is told that something changed, not what')
  assert.ok(globalThis.__wire.sentToPage.length >= 4)
  for (const message of globalThis.__wire.sentToPage) assert.deepEqual(message, ['common:onLibraryFoldersChanged'], 'the main process sends the page no file name and no folder')
  const many = Array.from({ length: MOST_WATCHED + 20 }, (_, i) => { const folder = path.join(other, 'f' + i); fs.mkdirSync(folder); return folder })
  assert.equal(await bridge.watchLibraryFolders(many), MOST_WATCHED)
} finally {
  main.close()
  fs.rmSync(root, { recursive: true, force: true })
  fs.rmSync(other, { recursive: true, force: true })
}
console.log('library folder watch selftest: ok')
