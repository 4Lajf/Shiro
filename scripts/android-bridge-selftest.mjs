// The page's set-up against ANDROID's bridge (half-built audit 2026-11-12, HB09): the app's real Android bridge file
// (capacitor/src/preload/preload.js) is loaded here, with stand-ins only for the phone's own libraries, and the page's real
// download module (common/modules/torrent.js) is set up on what it exposes. Before this the Android bridge had no
// `onSeasonalFileMappings`: the page's set-up threw there, the error was swallowed, and every listener after it (a download
// loaded, removed, staged, seeding, finished, the engine's notices) was never registered.
//
// What this cannot show: anything on a phone. The engine itself, its messages over the phone's own wire, files and
// permissions are not run here; only that the page registers everything on the surface Android really exposes.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/android-bridge-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
// The phone's libraries: anything asked of them answers with more of the same (nothing here depends on what they do).
const any = `const any = new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : any), apply: () => any, construct: () => any })`
const phone = stub(`${any}
export const App = any, Toast = any, Browser = any, IntentUri = any, Filesystem = any, SystemBars = any, SystemBarsStyle = any, SystemBarType = any
export const ForegroundService = any, Importance = any, ServiceType = any, ExtensionApprovals = any, FileManager = any, MediaSession = any, QrScanner = any, TvChannels = any, MpvPlayer = any, indexedDB = any, keyboardVisible = any
export const development = false
export const RemoteDiscovery = new Proxy({ extensionFetch: async (request) => { globalThis.__android.fetched.push(request); return { status: 404, headers: {} } } }, { get: (t, k) => t[k] ?? any })
export const loadingClient = { promise: Promise.resolve() }
export default any`)
// The phone's wire to the engine (capacitor/src/main/ipc.js `ipcWire`): the engine's port is handed over on request; what the
// page sends through it is kept, and the test can deliver a message as the engine would.
const wire = stub(`${any}
const port = { postMessage: (message) => { globalThis.__android.sent.push(message) }, onmessage: (deliver) => { globalThis.__android.deliver = (type, data) => deliver({ data: { type, data } }) } }
export const ipcWire = { invoke: async (channel) => { globalThis.__android.asked.push(channel); return channel === 'torrent:portRequest' ? port : undefined }, on: () => {}, once: () => {}, send: (...message) => { globalThis.__android.told.push(message) }, emit: () => {}, removeListener: () => {} }`)
// The app's stored data: empty lists, and nothing remembered.
const stored = stub(`const store = new Map()
export const cache = { getEntry: (c, k) => store.get(c + ':' + k) ?? (/Torrents$/.test(String(k)) ? [] : k === 'settings' ? {} : undefined), setEntry: (c, k, v) => { store.set(c + ':' + k, v) }, getMedia: () => null, requestMedia: async () => null, cachedEntry: () => null, isReady: Promise.resolve() }
export const caches = new Proxy({}, { get: (t, k) => String(k) })
export const mediaCache = { value: {} }`)
register(stub(`const phone = ${JSON.stringify(phone)}, wire = ${JSON.stringify(wire)}, stored = ${JSON.stringify(stored)}
const libraries = ['@capacitor/app', '@capacitor/toast', '@capacitor/browser', 'capacitor-intent-uri', '@capacitor/filesystem', '@capacitor/core', '@capawesome-team/capacitor-android-foreground-service', 'fake-indexeddb']
export async function resolve (specifier, context, next) {
  if (libraries.includes(specifier)) return { shortCircuit: true, url: phone }
  const fromBridge = String(context.parentURL || '').endsWith('/capacitor/src/preload/preload.js')
  if (fromBridge && specifier === '../main/ipc.js') return { shortCircuit: true, url: wire }
  const fromLinks = String(context.parentURL || '').endsWith('/capacitor/src/main/protocol.js')
  if (fromLinks && specifier === './ipc.js') return { shortCircuit: true, url: wire }
  if (fromLinks && specifier === './util.js') return { shortCircuit: true, url: phone }
  if (fromBridge && (specifier === '../main/util.js' || specifier === '../main/plugin.js')) return { shortCircuit: true, url: phone }
  const resolved = await next(specifier, context)
  return resolved.url.endsWith('/common/modules/cache.js') ? { shortCircuit: true, url: stored } : resolved
}`))

// How often the page loads the automatic-download client's code (counted where modules are resolved).
const clientLoads = new Int32Array(new SharedArrayBuffer(4))
register(stub(`let counter = null
export function initialize (data) { counter = new Int32Array(data.buffer) }
export async function resolve (specifier, context, next) {
  const resolved = await next(specifier, context)
  if (resolved.url.endsWith('/common/modules/seasonal/grab/client.js')) Atomics.add(counter, 0, 1)
  return resolved
}`), { data: { buffer: clientLoads.buffer } })

globalThis.__android = { sent: [], asked: [], fetched: [], told: [], deliver: null }
globalThis.window = globalThis
globalThis.addEventListener ??= () => {}
globalThis.removeEventListener ??= () => {}
globalThis.document ??= { addEventListener () {}, removeEventListener () {}, querySelector: () => null }
globalThis.PictureInPicture ??= { enter () {} }

// ---------- Android's real bridge ----------
await import('../capacitor/src/preload/preload.js')
const bridge = globalThis.torrent
assert.equal(typeof bridge?.stage, 'function', 'the Android bridge file exposed its download calls')
// The three members the desktop bridge had and Android's did not.
assert.equal(typeof bridge.onSeasonalFileMappings, 'function', 'Android takes the engine\'s word on which file is which episode')
assert.equal(typeof bridge.onSeasonalDiskProof, 'function', 'Android receives disk proof replies from the engine')
assert.equal(typeof bridge.proveOnDisk, 'function', 'Android can ask the engine to verify a finished file on disk')
assert.equal(typeof bridge.isPortReady, 'function')
assert.equal(typeof bridge.whenPortReady, 'function')
assert.equal(bridge.isPortReady(), false, 'not connected before the page asked')
await assert.rejects(() => bridge.whenPortReady(30), 'and waiting for it ends when it is not')

// What the page registers, in order, on that surface.
const registered = []
for (const [name, call] of Object.entries(bridge)) if (/^on[A-Z]/.test(name)) bridge[name] = (...args) => { registered.push(name); return call(...args) }

// ---------- the page's real set-up on it ----------
await import('../common/modules/torrent.js')
for (let waited = 0; waited < 5000 && !registered.includes('onNotify'); waited += 20) await new Promise((resolve) => setTimeout(resolve, 20))
assert.deepEqual(globalThis.__android.asked, ['torrent:portRequest'], 'the page asked the phone for the engine once')
assert.deepEqual(registered, ['onCrash', 'onRequest', 'onStats', 'onFiles', 'onSeasonalFileMappings', 'onSeasonalDiskProof', 'onLoaded', 'onAway', 'onRefused', 'onUntrack', 'onUntrackMany', 'onStage', 'onSeed', 'onComplete', 'onCompletedStats', 'onNotify'],
  'every listener of the page\'s set-up is registered, the ones after the file-to-episode one too')
assert.equal(bridge.isPortReady(), true)
assert.equal(await bridge.whenPortReady(30), true)

// A message the engine sends reaches the page through what was registered: a finished download is in the page's list.
const { completedTorrents } = await import('../common/modules/torrent.js')
const HASH = 'c'.repeat(40)
globalThis.__android.deliver('completed', { infoHash: HASH, name: 'Show - 03.mkv' })
assert.deepEqual(completedTorrents.value.map((torrent) => torrent.infoHash), [HASH], 'a download the engine reports finished is listed (it was not, on Android)')
// And the hand-over to the engine goes out with what the desktop sends (common/modules/stageMessage.js).
bridge.stage('magnet:?xt=urn:btih:' + HASH, HASH, undefined, [3], { targetMediaId: 7, targetEpisode: 3, fileIndexHints: [{ index: 2, path: 'Show - 03.mkv', source: 'index' }] })
await new Promise((resolve) => setTimeout(resolve, 20))
assert.deepEqual(globalThis.__android.sent.findLast((message) => message.type === 'stage')?.data,
  { id: 'magnet:?xt=urn:btih:' + HASH, hash: HASH, path: undefined, episodes: [3], targetMediaId: 7, targetEpisode: 3, fileIndexHints: [{ index: 2, path: 'Show - 03.mkv', source: 'index' }] })
// A play says whether it was handed to the engine: with the question where downloads go closed it was not.
{
  const { add } = await import('../common/modules/torrent.js')
  const { folderQuestion } = await import('../common/modules/downloadFolder.js')
  const plays = () => globalThis.__android.sent.filter((message) => message.type === 'torrent').length
  const play = async (proceed) => {
    const answer = add('magnet:?xt=urn:btih:' + HASH, null, HASH)
    for (let waited = 0; waited < 5000 && !folderQuestion.value; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20))
    folderQuestion.value.done(proceed)
    const said = await answer
    await new Promise((resolve) => setTimeout(resolve, 20))
    return said
  }
  assert.equal(await play(false), false, 'given up')
  assert.equal(plays(), 0, 'and the engine was not asked')
  assert.equal(await play(true), true, 'handed over')
  assert.equal(plays(), 1)
  assert.equal(await add(''), false, 'nothing to play')
}
// ---------- MyAnimeList's own pages ----------
// Asked for without naming a method, which went to the phone as "UNDEFINED" and was refused before any request.
{
  globalThis.__android.fetched.length = 0
  assert.deepEqual(await globalThis.common.malTrailers(5), [], 'the page was asked for: a show it does not know has no trailers')
  await globalThis.common.malEpisodes(5, 1)
  await globalThis.common.extensionFetch('https://example.com/', { method: 'post', body: 'x' })
  await globalThis.common.extensionFetch('https://example.com/', { method: 'TRACE' })
  assert.deepEqual(globalThis.__android.fetched.map((request) => request.method), ['GET', 'GET', 'POST', 'GET'])
}
// ---------- the links of the TV's home screen and the phone's "Resume" shortcut ----------
{
  const { default: Protocol } = await import('../capacitor/src/main/protocol.js')
  const open = (link) => {
    globalThis.__android.told.length = 0
    Protocol.prototype.handleProtocol.call({ protocolRx: /^$/ }, link)
    return globalThis.__android.told.slice()
  }
  const RealURL = globalThis.URL
  // How WebViews before 130 read a shiro:// link: no host, all of it is the path.
  class OldURL extends RealURL {
    get hostname () { return this.protocol === 'shiro:' ? '' : super.hostname }
    get pathname () { return this.protocol === 'shiro:' ? `//${super.hostname}${super.pathname}` : super.pathname }
  }
  for (const Url of [RealURL, OldURL]) {
    globalThis.URL = Url
    try {
      assert.deepEqual(open('shiro://anime/154587?episode=3'), [['common:onRequestPlay', { id: '154587', episode: 3 }]])
      assert.deepEqual(open('shiro://anime/154587/?episode=0'), [['common:onRequestPlay', { id: '154587', episode: 0 }]])
      assert.deepEqual(open('shiro://anime/154587'), [['common:onRequestModal', 'anime_details', { id: '154587' }]])
      assert.deepEqual(open('shiro://anime/154587?episode='), [['common:onRequestModal', 'anime_details', { id: '154587' }]])
    } finally {
      globalThis.URL = RealURL
    }
  }
}
// ---------- notification ids ----------
// Android replaces a notification still on the screen by a new one with the same id, and ids are 32-bit.
{
  const own = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const kept = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)) } } })
  try {
    const ids = []
    for (const start of ['first', 'second', 'third']) {
      const { nextNotificationId } = await import(`../capacitor/src/main/notificationIds.js?${start}-start`)
      for (let i = 0; i < 50; i++) ids.push(nextNotificationId())
    }
    assert.equal(new Set(ids).size, 150, 'no id comes again after a restart')
    for (const id of ids) assert.ok(Number.isInteger(id) && id >= 800_000_000 && id <= 2_147_483_647, `${id} is an id Android takes, and no calendar reminder's`)
    kept.set([...kept.keys()][0], '2147000000')
    const { nextNotificationId } = await import('../capacitor/src/main/notificationIds.js?at-the-end')
    assert.ok(nextNotificationId() < 2_147_000_000, 'at the end of the range it starts over')
  } finally {
    if (own) Object.defineProperty(globalThis, 'localStorage', own)
    else delete globalThis.localStorage
  }
}
// ---------- the phone's own search index: settings that cannot be read at a start ----------
// A folder in place of the file stands in for a file that is there but cannot be read.
{
  const fs = await import('node:fs')
  const path = await import('node:path')
  const dir = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'shiro-phone-index-test-'))
  const root = path.join(dir, 'local-index')
  const file = path.join(root, 'config.json')
  const cached = path.join(root, 'cache', 'kept.json')
  const handlers = new Map()
  const waiting = new Map()
  const channel = { on: (name, fn) => { handlers.set(name, fn) }, send: (name, msg) => { if (name === 'localIndex:res') waiting.get(msg.reqId)?.(msg) } }
  let asked = 0
  const call = (method, payload) => new Promise((resolve) => {
    const reqId = `r${++asked}`
    waiting.set(reqId, resolve)
    handlers.get('localIndex:req')({ reqId, method, payload })
  })
  fs.mkdirSync(path.dirname(cached), { recursive: true })
  fs.writeFileSync(cached, '{}')
  fs.mkdirSync(file)
  const { attachCapacitorLocalIndex } = await import('../capacitor/src/background/localIndex.js')
  const index = attachCapacitorLocalIndex(channel, () => dir)
  try {
    assert.ok(fs.existsSync(cached), 'not known to be off: its files are not cleaned up')
    await call('configure', { enabled: false, autoCatchup: true, port: 8787, remoteIndexUrl: '' }) // the last two as they are here: no change
    fs.rmdirSync(file)
    fs.writeFileSync(file, JSON.stringify({ enabled: false, extensionKey: 'mine', port: 9123, remoteIndexUrl: 'https://index.example.org/key' }))
    const { result } = await call('getStatus')
    assert.deepEqual([result.config.extensionKey, result.config.port, result.config.autoCatchup], ['mine', 9123, true])
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'))
    assert.deepEqual([onDisk.extensionKey, onDisk.port, onDisk.autoCatchup, onDisk.remoteIndexUrl], ['mine', 9123, true, 'https://index.example.org/key'], 'the stored settings are kept, with the change on top')
  } finally {
    await index.destroy()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
// ---------- a system that exposes less than the app calls ----------
// The page's own view of a bridge (common/modules/bridge.js) holds every member it calls: what the system exposes, and a
// do-nothing stand-in for what it does not. (Loaded again here over a bridge with two members.)
{
  const whole = globalThis.torrent
  const staged = []
  globalThis.torrent = { stage: (...args) => { staged.push(args) }, isPortReady: () => true }
  const partial = await import('../common/modules/bridge.js?a-system-with-two-members')
  globalThis.torrent = whole
  partial.TORRENT.stage('id', 'hash')
  assert.deepEqual(staged, [['id', 'hash']], 'what the system exposes is what is called')
  assert.equal(partial.TORRENT.isPortReady(), true)
  for (const name of ['onSeasonalFileMappings', 'onLoaded', 'onComplete', 'onNotify', 'untrack', 'whenPortReady']) {
    assert.equal(typeof partial.TORRENT[name], 'function', `${name} can be called on a system that does not expose it`)
    assert.doesNotThrow(() => partial.TORRENT[name](() => {}))
  }
  // No bridge at all (the web page): the stand-ins, as before.
  globalThis.torrent = undefined
  const none = await import('../common/modules/bridge.js?no-bridge')
  globalThis.torrent = whole
  assert.equal(typeof none.TORRENT.stage, 'function')
  assert.equal(none.TORRENT.isPortReady(), false)
}
// ---------- automatic downloads on Android (HB09's last part) ----------
// Android's bridge file exposes no keeper of automatic downloads' records (`window.seasonal`; the desktop's main process is one).
// Before, the page's automatic-download client started all the same: with the switch on it asked the server and handed
// torrents to the engine, and their record went to a stand-in that keeps nothing. Now it is not started and reads as off.
{
  assert.equal(globalThis.seasonal, undefined, 'the bridge of Android exposes no record of automatic downloads')
  const { KEEPS_DOWNLOAD_RECORDS, SEASONAL } = await import('../common/modules/bridgeShiro.js')
  assert.equal(KEEPS_DOWNLOAD_RECORDS, false)
  // What the client would do first when started (client.js `startGrabClient`): read the records and listen for changes.
  const askedOfRecords = []
  SEASONAL.getQueue = async () => { askedOfRecords.push('getQueue'); return [] }
  SEASONAL.onQueueUpdated = () => { askedOfRecords.push('onQueueUpdated'); return () => {} }
  // The switch stored "on" (settings carried over from a desktop): it reads as off here, and the stored value is left alone.
  const here = await import('../common/modules/seasonal/settings.js')
  here.updateSeasonalSettings({ autoGrab: true })
  assert.equal(here.storedSeasonalSettings().autoGrab, true, 'the switch is stored on')
  assert.equal(here.getSeasonalSettings().autoGrab, false, 'automatic downloads read as off where no record is kept')
  let seen = null
  here.seasonalSettings.subscribe((value) => { seen = value })()
  assert.equal(seen.autoGrab, false, 'and so for every screen that follows the settings')
  // Another setting changed on this system does not write that reading back over the stored switch.
  here.updateSeasonalSettings({ catchUpSort: 'title' })
  assert.equal(here.storedSeasonalSettings().autoGrab, true, 'the stored switch is left alone when another setting is changed here')
  assert.equal(here.storedSeasonalSettings().catchUpSort, 'title')
  assert.equal(here.hereOnly({ autoGrab: true }, true).autoGrab, true, 'on a system that keeps records the switch reads as stored')
  // The app's start: the client's code is never loaded, nothing is asked of a server, nothing is handed to the engine.
  const asked = []
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url) => { asked.push(String(url)); throw new Error('no network in this test') }
  const stagedBefore = globalThis.__android.sent.filter((message) => message.type === 'stage').length
  const { startAutomaticDownloads } = await import('../common/modules/seasonal/start.js')
  assert.equal(startAutomaticDownloads(), false, 'automatic downloads are not started on Android')
  await new Promise((resolve) => setTimeout(resolve, 400))
  globalThis.fetch = realFetch
  assert.equal(Atomics.load(clientLoads, 0), 0, 'the automatic-download client is not loaded on Android')
  assert.deepEqual(askedOfRecords, [], 'and reads no records')
  assert.deepEqual(asked, [], 'no server is asked')
  assert.equal(globalThis.__android.sent.filter((message) => message.type === 'stage').length, stagedBefore, 'no download is handed to the engine')
}
// ---------- the download folder chosen on a phone (capacitor/src/main/dialog.js) ----------
// A folder is only taken when Shiro may save files and one can really be made there; otherwise nothing is set and the viewer is told.
{
  register(stub(`const fromDialog = {
  './ipc.js': ${JSON.stringify(stub('export const ipcWire = { handle: (channel, answer) => { globalThis.__dialog[channel] = answer } }'))},
  './plugin.js': ${JSON.stringify(stub('export const FileManager = { pickFolder: async () => globalThis.__dialog.picked, canWriteFolder: async (path) => { globalThis.__dialog.tried.push(path); return globalThis.__dialog.writable } }'))},
  'svelte-sonner': ${JSON.stringify(stub('export const toast = { error: (title) => { globalThis.__dialog.told.push(title) } }'))}
}
export async function resolve (specifier, context, next) {
  const url = String(context.parentURL || '').endsWith('/capacitor/src/main/dialog.js') && fromDialog[specifier]
  return url ? { shortCircuit: true, url } : next(specifier, context)
}`))
  const dialog = globalThis.__dialog = { picked: '', tried: [], told: [], writable: true }
  const { default: Dialog } = await import('../capacitor/src/main/dialog.js')
  new Dialog({})
  const realAccess = globalThis.android.requestFileAccess
  const pick = async (picked, { granted = true, writable = true } = {}) => {
    Object.assign(dialog, { picked, writable, tried: [], told: [] })
    globalThis.android.requestFileAccess = async () => ({ granted })
    return (await dialog['common:pickFolder']()).path
  }
  const ofDevice = 'content://com.android.externalstorage.documents/tree/primary%3ADownload%2FAnime'
  const ofCard = 'content://com.android.externalstorage.documents/tree/1A2B-3C4D%3AAnime'
  assert.equal(await pick(ofDevice), '/sdcard/Download/Anime')
  assert.deepEqual([dialog.tried, dialog.told], [['/sdcard/Download/Anime'], []])
  assert.equal(await pick(ofCard, { writable: false }), '', 'a card that takes no files is not set')
  assert.deepEqual([dialog.tried, dialog.told.length], [['/storage/1A2B-3C4D/Anime'], 1])
  assert.equal(await pick(ofDevice, { granted: false }), '', 'without the permission nothing is set')
  assert.deepEqual([dialog.tried, dialog.told.length], [[], 1])
  globalThis.android.requestFileAccess = realAccess
}
console.log(`android-bridge selftest: ok (${registered.length} listeners registered on Android's own bridge; automatic downloads not started there)`)
process.exit(0)
