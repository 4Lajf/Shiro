// A link opened outside the app asks before it adds a download, and only a magnet link is accepted (security audit 2026-11-11,
// row 9). Checked at both ends: the main process marks what came from outside (electron/src/main/protocol.js, driven here with a
// stand-in for Electron), and the app asks about exactly those (linkDownload.js).
// Run: node --experimental-default-type=module common/modules/linkDownload.selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { linkedMagnet, askLinkDownload } from './linkDownload.js'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const HASH = 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a'
const MAGNET = `magnet:?xt=urn:btih:${HASH}&dn=%5BGroup%5D+Show+-+05+%281080p%29.mkv&tr=udp%3A%2F%2Ftracker.example%3A1337`

/** A stand-in for the app's toast that records what was shown. */
function display () {
  const shown = []
  const show = (title, options) => { shown.push({ title, ...options }) }
  show.error = (title, options) => { shown.push({ error: true, title, ...options }) }
  return { show, shown }
}

await ok('a magnet link is read: its fingerprint and its name as one line of text', () => {
  assert.deepEqual(linkedMagnet(MAGNET), { magnet: MAGNET, hash: HASH, name: '[Group] Show - 05 (1080p).mkv' })
  assert.equal(linkedMagnet(`magnet:?dn=x&xt=urn:btih:${HASH.toUpperCase()}`).hash, HASH)
  assert.equal(linkedMagnet('magnet:?xt=urn:btih:YEX6DQDLXISUVHOJ6UM3GNNKPQJWPKEK').hash, 'yex6dqdlxisuvhoj6um3gnnkpqjwpkek', 'the 32-letter form')
  assert.equal(linkedMagnet(encodeURIComponent(MAGNET)).hash, HASH, 'percent-encoded, as shiru://torrent/ may carry it')
  assert.equal(linkedMagnet(`magnet:?xt=urn:btih:${HASH}&dn=a%0Ab%09c`).name, 'a b c', 'no line break reaches the question')
  assert.equal(linkedMagnet(`magnet:?xt=urn:btih:${HASH}&dn=${'x'.repeat(500)}`).name.length, 120)
})

await ok('anything that is not a magnet link with a fingerprint is no download', () => {
  for (const text of ['https://evil.example/file.torrent', 'http://192.168.1.1/admin', 'C:\\Users\\me\\secret.torrent', '/etc/passwd', 'file:///C:/x.torrent',
    HASH, 'magnet:?dn=only-a-name', `magnet:?xt=urn:btih:${HASH.slice(0, 39)}`, `magnet:?xt=urn:btih:${HASH}0`, 'magnet:?xt=urn:sha1:abc', '', null, undefined, 42, new Uint8Array(4)]) {
    assert.equal(linkedMagnet(text), null, String(text))
  }
})

await ok('the viewer is asked, and nothing is added until they choose Add', () => {
  const { show, shown } = display()
  const added = []
  assert.equal(askLinkDownload(MAGNET, { add: (magnet) => added.push(magnet), show }), 'asked')
  assert.equal(shown.length, 1)
  assert.equal(shown[0].title, 'Add this download?')
  assert.match(shown[0].description, /^\[Group\] Show - 05 \(1080p\)\.mkv\. /, 'the question names the download')
  assert.deepEqual(added, [], 'asking adds nothing')
  shown[0].cancel.onClick()
  assert.deepEqual(added, [], 'declining adds nothing')
  shown[0].action.onClick()
  assert.deepEqual(added, [MAGNET], 'Add adds that magnet')
})

await ok('a link that is not a magnet is refused and said so; nothing can be added from it', () => {
  const { show, shown } = display()
  const added = []
  assert.equal(askLinkDownload('https://evil.example/file.torrent', { add: (magnet) => added.push(magnet), show }), 'refused')
  assert.equal(shown.length, 1)
  assert.equal(shown[0].error, true)
  assert.equal(shown[0].action, undefined, 'no Add button')
  assert.deepEqual(added, [])
})

// The main process, with a stand-in for Electron: what comes from outside is marked, what the app itself sends is not.
await ok('the main process marks a link from outside (opened by the system, a second start, the command line), not one the app sends', async () => {
  const stub = `
    export const sent = []
    export const ipc = new Map()
    export const appEvents = new Map()
    export const app = { setAsDefaultProtocolClient () {}, on: (name, fn) => { appEvents.set(name, fn) }, getPath: () => '', isPackaged: true, commandLine: { appendSwitch () {} } }
    export const ipcMain = { on: (name, fn) => { ipc.set(name, fn) }, once () {}, emit () {}, handle () {} }
    export const protocol = { handle () {} }
    export const net = {}
    export const shell = { openExternal () {} }
    export default { app, ipcMain, protocol, net, shell }
  `
  const stubUrl = 'data:text/javascript,' + encodeURIComponent(stub)
  const utilUrl = 'data:text/javascript,' + encodeURIComponent('export const development = false')
  register('data:text/javascript,' + encodeURIComponent(`
    export async function resolve (specifier, context, next) {
      if (specifier === 'electron') return { shortCircuit: true, url: ${JSON.stringify(stubUrl)} }
      if (specifier === './util.js' && /main\\/protocol\\.js$/.test(context.parentURL || '')) return { shortCircuit: true, url: ${JSON.stringify(utilUrl)} }
      return next(specifier, context)
    }
  `))
  const electron = await import(stubUrl)
  const { default: Protocol } = await import('../../electron/src/main/protocol.js')
  const requests = []
  const window = { webContents: { send: (channel, data) => { if (channel === 'torrent:onRequest') requests.push(data) } } }
  // eslint-disable-next-line no-new
  new Protocol(window)
  const take = () => requests.splice(0)

  electron.appEvents.get('open-url')({ preventDefault () {} }, MAGNET)
  assert.deepEqual(take(), [{ magnet: MAGNET, outside: true }], 'a magnet link the system opened')
  electron.appEvents.get('open-url')({ preventDefault () {} }, `shiru://torrent/${MAGNET}`)
  assert.deepEqual(take(), [{ magnet: MAGNET, outside: true }], 'a shiru://torrent/ link the system opened')
  electron.appEvents.get('open-url')({ preventDefault () {} }, 'shiru://torrent/https://evil.example/x.torrent')
  assert.deepEqual(take(), [{ magnet: 'https://evil.example/x.torrent', outside: true }], 'whatever it names is marked, so the app refuses it')
  electron.appEvents.get('second-instance')({}, ['shiru.exe', MAGNET])
  assert.deepEqual(take(), [{ magnet: MAGNET, outside: true }], 'a second start with the link')
  // The app's own request (the viewer pasted a magnet): not marked, added as before.
  electron.ipc.get('common:handleProtocol')({}, MAGNET)
  assert.deepEqual(take(), [{ magnet: MAGNET }], 'what the viewer does inside the app is not asked about')
})

console.log(`linkDownload selftest: ${passed} passed`)
