// The app's real updater (electron/src/main/updater.js) with Shiro's own update check (updateCheck.js) in it.
// With no key in the app an update goes exactly the way it went before the check existed. With keys, an installer is offered
// and installed only with a true note beside it; anything else is deleted, never offered, never installed, and the viewer is
// told once.
// Stand-ins: Electron, the update library (the test fires its events and counts what the updater asks of it) and the place
// notes come from. Keys are throwaways made here.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/update-check-selftest.mjs
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const x = globalThis.__update = { auto: null, ipc: new EventEmitter(), opened: [] }
const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const bySpecifier = {
  electron: stub('const x = globalThis.__update; export const app = { getVersion: () => "6.4.0" }; export const ipcMain = x.ipc; export const shell = { openExternal: (url) => { x.opened.push(url) } }'),
  'electron-updater': stub('export const autoUpdater = globalThis.__update.auto'),
  './util.js': stub('export const development = false'),
  // Android's updater (capacitor/src/main/updater.js).
  'cordova-plugin-apkupdater': stub('export default globalThis.__update.apk'),
  '@capacitor/browser': stub('export const Browser = {}'),
  '@capacitor/app': stub('export const App = { getInfo: async () => ({ version: "6.4.0", build: "1060400" }), addListener: async () => ({ remove () {} }) }'),
  './plugin.js': stub('export const FileManager = { hashDownloadedUpdate: async () => globalThis.__update.onDisk }'),
  '../../../electron/src/main/updateKeys.js': stub('export const UPDATE_KEYS = globalThis.__update.keys')
}
register(stub(`
const bySpecifier = ${JSON.stringify(bySpecifier)}
export async function resolve (specifier, context, next) {
  if (specifier === './util.js' && !/updater\\.js$/.test(context.parentURL || '')) return next(specifier, context)
  return specifier in bySpecifier ? { url: bySpecifier[specifier], shortCircuit: true } : next(specifier, context)
}`))

/** The update library as the updater sees it: its events are fired by the test, its calls are counted. */
function library () {
  const auto = new EventEmitter()
  auto.calls = []
  for (const name of ['checkForUpdates', 'downloadUpdate', 'quitAndInstall']) auto[name] = (...args) => { auto.calls.push(name) }
  return auto
}
x.auto = library()
const { default: Updater } = await import('../electron/src/main/updater.js')
const { makeUpdateGate, noteAddress, noteLines, UPDATE_LATER, UPDATE_NEWER, UPDATE_REFUSED } = await import('../electron/src/main/updateCheck.js')
const { UPDATE_KEYS } = await import('../electron/src/main/updateKeys.js')

let passed = 0
async function ok (name, fn) {
  try {
    await fn()
    passed++
    console.log(`  ok  ${name}`)
  } catch (error) {
    console.error(`  FAIL ${name}`)
    throw error
  }
}

const root = mkdtempSync(path.join(tmpdir(), 'shiro-updater-'))
process.on('exit', () => rmSync(root, { recursive: true, force: true }))
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const keys = [publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64')]
const noteOf = (fields) => { const lines = noteLines(fields); return `${lines}---\n${sign(null, Buffer.from(lines), privateKey).toString('base64')}\n` }

let n = 0
/** An updater on a fresh window, a fresh library and an installer "downloaded" by it. `notes`: 'true', 'none', or a text. */
function setUp ({ gateKeys, notes = 'true' } = {}) {
  const auto = x.auto
  auto.removeAllListeners()
  auto.calls.length = 0
  x.ipc.removeAllListeners()
  const sent = []
  const closed = []
  const window = { webContents: { send: (...args) => sent.push(args) }, close: () => closed.push('main') }
  const folder = mkdtempSync(path.join(root, 'pending-'))
  const name = 'win-Shiro-v6.5.0-installer.exe'
  const file = path.join(folder, name)
  const bytes = Buffer.from('installer ' + (++n))
  writeFileSync(file, bytes)
  const asked = []
  const text = notes === 'true' ? noteOf({ version: '6.5.0', file: name, size: bytes.length, sha512: createHash('sha512').update(bytes).digest('hex') }) : notes
  const gate = gateKeys === undefined
    ? undefined
    : makeUpdateGate({ keys: gateKeys, fetchNote: async (address) => { asked.push(address); if (text === 'none') throw Object.assign(new Error('no note (404)'), { answered: true }); return typeof text === 'function' ? text(asked.length) : text } })
  const updater = gate ? new Updater(window, () => ({ close: () => closed.push('engine') }), gate) : new Updater(window, () => ({ close: () => closed.push('engine') }))
  updater.isManualInstall = false // Windows and Linux: the app installs by itself (macOS and Flatpak only open the page)
  return { updater, auto, sent, closed, file, asked, names: () => [...new Set(sent.map(([event]) => event))] }
}
const info = (file, version = '6.5.0') => ({ version, downloadedFile: file })
/** The updater repeats its message to the window once a second until the next step; long enough to see one, or to see none. */
const aWhile = () => sleep(1_300)
/** Waits for what the case checks instead of a fixed time: a loaded machine made fixed waits fail (2026-11-12). */
const until = async (cond, ms = 15_000) => { const end = Date.now() + ms; while (!cond() && Date.now() < end) await sleep(20) }

/** An update that goes through: offered once downloaded, installed when the viewer says so. */
async function goesThrough ({ updater, auto, sent, closed, file, names }) {
  auto.emit('update-available', { version: '6.5.0' })
  assert.deepEqual(auto.calls, ['downloadUpdate'])
  auto.emit('update-downloaded', info(file))
  await until(() => sent.some(([event]) => event === 'common:onUpdateDownloaded'))
  await aWhile()
  assert.ok(sent.some(([event, version]) => event === 'common:onUpdateDownloaded' && version === '6.5.0'), 'the viewer is told it is ready')
  assert.ok(!names().includes('common:onUpdateRefused'))
  assert.equal(updater.hasUpdate, true)
  assert.ok(existsSync(file), 'the installer is kept')
  assert.equal(await updater.readyToInstall(), true)
  assert.equal(updater.install(true), true)
  await until(() => auto.calls.includes('quitAndInstall') && closed.length >= 2)
  assert.deepEqual(auto.calls, ['downloadUpdate', 'quitAndInstall'])
  assert.deepEqual(closed, ['main', 'engine'])
}

console.log('with no key in the app: as before the check existed')
await ok('the app as committed: an update is downloaded, offered and installed, and no note is asked for', async () => {
  // This holds while updateKeys.js is empty; with the owner's keys in it the committed app checks, and the next case stands for
  // "no key".
  if (UPDATE_KEYS.length) return console.log('      (the app holds keys now: see the next case)')
  const made = setUp()
  assert.equal(made.updater.gate.active, false)
  await goesThrough(made)
})

await ok('an updater given no key: the same, and nothing is fetched', async () => {
  const made = setUp({ gateKeys: [], notes: 'none' })
  await goesThrough(made)
  assert.deepEqual(made.asked, [])
})

console.log('with keys in the app')
await ok('an installer with a true note: offered and installed, its note asked for once', async () => {
  const made = setUp({ gateKeys: keys })
  await goesThrough(made)
  assert.deepEqual(made.asked, [noteAddress('6.5.0', 'win-Shiro-v6.5.0-installer.exe')])
})

/** Refused at download: deleted, never offered, never installed, the viewer told once, and not downloaded again. */
async function refusedAtDownload (made, why) {
  const { updater, auto, sent, closed, file, names } = made
  auto.emit('update-available', { version: '6.5.0' })
  await until(() => names().includes('common:onUpdateAvailable'))
  assert.ok(names().includes('common:onUpdateAvailable'), 'while it downloads the window is told an update is on its way')
  auto.emit('update-downloaded', info(file))
  await until(() => sent.some(([event]) => event === 'common:onUpdateRefused') && !existsSync(file))
  await sleep(100)
  const before = sent.length
  await aWhile()
  assert.deepEqual(sent.filter(([event]) => event === 'common:onUpdateRefused'), [['common:onUpdateRefused', UPDATE_REFUSED]], why + ': told once, in the one sentence')
  assert.ok(!names().includes('common:onUpdateDownloaded'), why + ': never offered')
  assert.equal(sent.length, before, why + ': and the window hears nothing more about it')
  assert.ok(!existsSync(file), why + ': the installer is deleted')
  assert.equal(updater.hasUpdate, false)
  assert.equal(updater.install(true), false, why + ': nothing is installed')
  await sleep(50)
  auto.emit('update-available', { version: '6.5.0' })
  assert.deepEqual(auto.calls, ['downloadUpdate'], why + ': not downloaded a second time in this run')
  assert.deepEqual(closed, [])
}

await ok('no note beside the installer: deleted, never offered, never installed', async () => {
  await refusedAtDownload(setUp({ gateKeys: keys, notes: 'none' }), 'no note')
})

await ok('a note that cannot be fetched now: said so, the installer stays, and the next check offers the update', async () => {
  let made = null
  const noteLater = (asked) => {
    if (asked === 1) throw new TypeError('fetch failed')
    return noteOf({ version: '6.5.0', file: path.basename(made.file), size: made.size, sha512: made.sha512 })
  }
  made = setUp({ gateKeys: keys, notes: noteLater })
  const bytes = readFileSync(made.file)
  Object.assign(made, { size: bytes.length, sha512: createHash('sha512').update(bytes).digest('hex') })
  const { updater, auto, sent, file } = made
  auto.emit('update-available', { version: '6.5.0' })
  auto.emit('update-downloaded', info(file))
  await until(() => sent.some(([event]) => event === 'common:onUpdateRefused'))
  assert.deepEqual(sent.filter(([event]) => event === 'common:onUpdateRefused'), [['common:onUpdateRefused', UPDATE_LATER]])
  assert.ok(existsSync(file))
  assert.equal(updater.install(true), false, 'nothing unchecked is installed')
  auto.emit('update-available', { version: '6.5.0' })
  assert.deepEqual(auto.calls, ['downloadUpdate', 'downloadUpdate'], 'the next check takes it up again')
  auto.emit('update-downloaded', info(file))
  await until(() => updater.hasUpdate)
  assert.equal(updater.hasUpdate, true)
  assert.equal(await updater.readyToInstall(), true)
  updater.destroy()
})

await ok('a note that is not ours: the same', async () => {
  const other = generateKeyPairSync('ed25519').privateKey
  const lines = noteLines({ version: '6.5.0', file: 'win-Shiro-v6.5.0-installer.exe', size: 1, sha512: 'ab'.repeat(64) })
  await refusedAtDownload(setUp({ gateKeys: keys, notes: `${lines}---\n${sign(null, Buffer.from(lines), other).toString('base64')}\n` }), 'a stranger\'s note')
})

await ok('a changed installer: the same', async () => {
  const made = setUp({ gateKeys: keys })
  writeFileSync(made.file, 'not what the note describes')
  await refusedAtDownload(made, 'a changed installer')
})

await ok('the installer is swapped after it was offered: the install does not start, and the viewer is told', async () => {
  const { updater, auto, sent, closed, file } = setUp({ gateKeys: keys })
  auto.emit('update-available', { version: '6.5.0' })
  auto.emit('update-downloaded', info(file))
  await until(() => updater.hasUpdate === true)
  await aWhile()
  assert.equal(updater.hasUpdate, true)
  writeFileSync(file, 'swapped while it lay on the disk')
  assert.equal(await updater.readyToInstall(), false)
  assert.deepEqual(sent.filter(([event]) => event === 'common:onUpdateRefused'), [['common:onUpdateRefused', UPDATE_REFUSED]])
  assert.ok(!existsSync(file))
  assert.equal(updater.hasUpdate, false)
  assert.equal(updater.install(true), false)
  await sleep(50)
  assert.ok(!auto.calls.includes('quitAndInstall'))
  assert.deepEqual(closed, [])
})

await ok('"Update now" for a version that a newer one has just replaced: the window gets an answer instead of waiting for ever', async () => {
  const { updater, auto, sent, file } = setUp({ gateKeys: keys })
  auto.emit('update-available', { version: '6.5.0' })
  auto.emit('update-downloaded', info(file))
  await until(() => updater.hasUpdate === true)
  auto.emit('update-available', { version: '6.5.1' })
  assert.equal(updater.hasUpdate, false)
  updater.nothingToInstall()
  assert.deepEqual(sent.filter(([event]) => event === 'common:onUpdateRefused'), [['common:onUpdateRefused', UPDATE_NEWER]])
  updater.destroy()
})

await ok('where the app only opens the release page (macOS, Flatpak) nothing is checked and the page is ours', async () => {
  const { updater, auto, file, asked } = setUp({ gateKeys: keys, notes: 'none' })
  updater.isManualInstall = true
  auto.emit('update-available', { version: '6.5.0' })
  assert.deepEqual(auto.calls, [], 'nothing is downloaded')
  auto.emit('update-downloaded', info(file))
  assert.equal(await updater.readyToInstall(), true)
  x.opened.length = 0
  updater.install(true)
  assert.deepEqual(x.opened, ['https://github.com/4Lajf/Shiro/releases/latest'])
  assert.deepEqual(asked, [])
})

console.log('on Android')
await ok('a later check that fails, or finds the next version, does not change the update being offered or downloaded', async () => {
  const realFetch = globalThis.fetch
  const apk = Buffer.from('apk 6.5.0')
  const name = 'android-Shiro-v6.5.0-universal.apk'
  let newest = '6.5.0'
  let isOnline = true
  let finishDownload = null
  const installed = []
  x.keys = keys
  x.onDisk = { ok: true, size: apk.length, sha512: createHash('sha512').update(apk).digest('hex') }
  x.apk = {
    reset: (done) => done(),
    download: async (url, opts, done) => { finishDownload = done },
    install: () => { installed.push(true) }
  }
  const asked = []
  globalThis.fetch = async (address) => {
    asked.push(String(address))
    if (!isOnline) throw new TypeError('fetch failed')
    if (/latest-android\.yml$/.test(address)) return new Response(`version: ${newest}\n`)
    if (/\/releases\/tags\/v6\.5\.0$/.test(address)) return Response.json({ assets: [{ name, browser_download_url: `https://github.com/4Lajf/Shiro/releases/download/v6.5.0/${name}` }] })
    if (/\.apk\.sig$/.test(address)) return new Response(noteOf({ version: '6.5.0', file: name, size: x.onDisk.size, sha512: x.onDisk.sha512 }))
    return new Response('', { status: 404 })
  }
  const { default: AndroidUpdater } = await import('../capacitor/src/main/updater.js')
  const { ipcWire } = await import('../capacitor/src/main/ipc.js')
  const told = []
  for (const event of ['onUpdateRefused', 'onUpdateAborted']) ipcWire.on(`common:${event}`, () => told.push(event))
  const updater = new AndroidUpdater('4Lajf', 'Shiro')
  try {
    await updater.checkForUpdates('stable')
    assert.equal(updater.updateAvailable, true)
    isOnline = false
    await updater.checkForUpdates('stable')
    assert.equal(updater.latestRelease, '6.5.0', 'still the one on offer')
    isOnline = true
    // It is over only once the download is: the cases below happen while it runs.
    let installing = updater.install(true)
    await until(() => finishDownload)
    assert.deepEqual(told, [])
    isOnline = false
    await updater.checkForUpdates('stable') // while it downloads
    isOnline = true
    newest = '6.6.0'
    await updater.checkForUpdates('stable')
    finishDownload()
    assert.equal(await installing, true)
    assert.deepEqual(told, [], 'a good file is not refused')
    assert.deepEqual(installed, [true])
    assert.equal(updater.latestRelease, '6.6.0', 'the next one is offered after it')

    // A file that is not the one its note describes is still never installed.
    updater.hasUpdate = false
    updater.latestRelease = '6.5.0'
    updater.latestAssetUrl = null
    newest = '6.5.0'
    finishDownload = null
    installing = updater.install(true)
    await until(() => finishDownload)
    x.onDisk = { ...x.onDisk, sha512: '0'.repeat(128) }
    const signed = x.onDisk
    globalThis.fetch = async () => new Response(noteOf({ version: '6.5.0', file: name, size: signed.size, sha512: createHash('sha512').update(apk).digest('hex') }))
    finishDownload()
    await installing
    assert.deepEqual(told, ['onUpdateRefused'])
    assert.deepEqual(installed, [true])
  } finally {
    clearInterval(updater.availableInterval)
    globalThis.fetch = realFetch
  }
})

console.log(`update check in the updater: ${passed} passed`)
process.exit(0)
