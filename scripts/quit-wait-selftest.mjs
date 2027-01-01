// node --experimental-default-type=module scripts/quit-wait-selftest.mjs
// The original app's 3d22aa41, taken in by p5-5-65-quit-wait (R182): quitting waits up to 5 s for the download engine to save its
// data only when that engine ever connected (electron/src/main/app.js `torrentAlive`); one that never connected has nothing to save
// and may never answer. Ported more cautiously than the original: the mark is cleared only when the engine is replaced (a crash),
// not at every new port request, so a reconnect of a live engine still waits. The file is read as text (it needs Electron).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import { EventEmitter } from 'node:events'

const app = readFileSync(new URL('../electron/src/main/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const count = (re) => (app.match(re) || []).length

assert.match(app, /\n {2}torrentAlive = false\n/, 'the App class starts with no engine connected')
// Set once, where the engine's port is handed to both sides.
assert.equal(count(/this\.torrentAlive = true/g), 1, 'one place marks the engine connected')
assert.match(app, /event\.sender\.postMessage\('electron:torrentPort', null, \[port2\]\)\n\s*this\.torrentAlive = true\n\s*resolve\(\)/, 'it is marked connected when its port is handed over')
// Cleared only where the engine is replaced.
assert.equal(count(/this\.torrentAlive = false/g), 1, 'one place clears the mark')
assert.match(app, /this\.webtorrentGeneration \+= 1\n\s*this\.torrentAlive = false/, 'the mark is cleared when the engine is replaced')
// The real way out (App.destroy), everything around it stood in for: whatever fails on it, the engine is told and the app ends. With a
// full disk the window's position could not be saved, and the app stayed behind, closed to the eye and impossible to start again.
const x = globalThis.__quit = { ipc: new EventEmitter(), quits: 0, warned: [] }
const real = ['./exitStep.js', './closingWord.js', './windowShow.js']
const stands = { ipcMain: 'globalThis.__quit.ipc', app: '{ quit: () => { globalThis.__quit.quits++ } }', saveWindowState: '() => { throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" }) }' }
const stubs = { 'electron-log': 'export default { warn: (...args) => globalThis.__quit.warned.push(args.join(" ")) }' }
for (const [, whole, specifier] of app.matchAll(/^import (.+) from '([^']+)'$/gm)) {
  if (/^(?:node:|fs$)/.test(specifier) || real.includes(specifier) || specifier in stubs) continue
  const names = (/\{([^}]*)\}/.exec(whole)?.[1] || '').split(',').map((name) => name.trim().split(/ as /)[0]).filter(Boolean)
  stubs[specifier] = ['export default class {}', ...names.map((name) => `export const ${name} = ${stands[name] || '() => {}'}`)].join('\n')
}
register('data:text/javascript,' + encodeURIComponent(`const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  return /electron\\/src\\/main\\/(?:app|exitStep)\\.js$/.test(context.parentURL || '') && specifier in stubs
    ? { url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]), shortCircuit: true }
    : next(specifier, context)
}`))
const { default: App } = await import('../electron/src/main/app.js')
const boom = () => { throw new Error('boom') }
for (const fails of [false, true]) {
  x.quits = 0
  const told = []
  const contents = (on) => ({ isDestroyed: () => false, closeDevTools: fails ? boom : () => {}, postMessage: on, send: on })
  const quitting = Object.assign(Object.create(App.prototype), {
    destroyed: false,
    torrentAlive: true,
    shown: true,
    timeouts: new Set(),
    updater: { destroy: fails ? boom : () => {} },
    tray: { destroy: fails ? boom : () => {} },
    localIndex: { destroy: fails ? boom : async () => {} },
    remoteHost: { destroy: async () => { if (fails) boom() } },
    mainWindow: { isDestroyed: () => false, hide: fails ? boom : () => {}, webContents: contents((channel) => {
      if (channel === 'electron:onClosing') setImmediate(() => x.ipc.emit('electron:closingDone'))
      if (channel === 'electron:onFlushCache') setImmediate(() => x.ipc.emit('electron:cacheFlushed'))
    }) },
    webtorrentWindow: { isDestroyed: () => false, webContents: contents((channel) => { told.push(channel); setImmediate(() => x.ipc.emit('destroyed')) }) }
  })
  await quitting.destroy()
  assert.deepEqual(told, ['destroy'], 'the engine is told to save')
  assert.equal(x.quits, 1, 'and the app ends')
}
assert.ok(x.warned.some((line) => line.includes('no space left')), 'what failed is in the log')
// An app started minimized: its window stays hidden until it is asked for, and then opens, also when that came before its page.
const { createWindowShow } = await import('../electron/src/main/windowShow.js')
const starting = (minimized) => {
  const seen = []
  return Object.assign(Object.create(App.prototype), {
    destroyed: false,
    ready: false,
    shown: false,
    seen,
    windowShow: createWindowShow(minimized),
    windowState: { bounds: {}, isMaximized: false },
    setTrayMenu () { seen.push('menu') },
    setTrayIcon () {},
    mainWindow: { setBounds () {}, maximize () {}, isMinimized: () => false, isVisible: () => seen.includes('open'), show: () => seen.push('open'), moveTop () {}, focus () {} }
  })
}
const tray = starting(true)
tray.pageDrawn()
assert.deepEqual(tray.seen, ['menu'], 'started minimized: no window, and the tray can show it')
tray.showAndFocus()
assert.deepEqual(tray.seen, ['menu', 'open'], 'asked for, it opens')
// How the viewer left the window is kept only once it was open: one that never was is not maximized, whatever it was before.
for (const opened of [false, true]) {
  x.warned.length = 0
  const window = { isDestroyed: () => false, hide () {}, setBounds () {}, maximize () {}, isMinimized: () => false, isVisible: () => true, moveTop () {}, focus () {} }
  const kept = Object.assign(starting(true), { timeouts: new Set(), updater: { destroy () {} }, mainWindow: window })
  kept.pageDrawn()
  if (opened) kept.showAndFocus()
  await kept.destroy()
  assert.equal(x.warned.some((line) => line.includes('window position')), opened, 'saving it (which fails here) is tried only for a window that was open')
}
const early = starting(true)
early.showAndFocus()
assert.deepEqual(early.seen, [], 'nothing to show yet')
early.pageDrawn()
assert.deepEqual(early.seen, ['menu', 'open'], 'asked for early, it opens with its page')
const usual = starting(false)
usual.pageDrawn()
assert.deepEqual(usual.seen, ['menu', 'open'], 'a usual start opens by itself')
// An engine that never connected is told, and not waited for; one that did is waited for until it answers or is gone.
const { askToSave, exitStep } = await import('../electron/src/main/exitStep.js')
for (const [alive, end] of [[false, null], [true, 'answer'], [true, 'gone']]) {
  const engine = Object.assign(new EventEmitter(), { told: 0, isDestroyed: () => false, closeDevTools () {}, postMessage () { this.told++ } })
  const quits = x.quits
  const closing = Object.assign(Object.create(App.prototype), { destroyed: false, torrentAlive: alive, timeouts: new Set(), updater: { destroy () {} }, webtorrentWindow: { isDestroyed: () => false, webContents: engine } }).destroy()
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.equal(engine.told, 1, 'the engine is told')
  assert.equal(x.quits - quits, alive ? 0 : 1, 'the app waits only for an engine that connected')
  if (end === 'answer') x.ipc.emit('destroyed')
  if (end === 'gone') engine.emit('render-process-gone')
  await closing
  assert.equal(x.quits - quits, 1)
  assert.equal(x.ipc.listenerCount('destroyed') + engine.listenerCount('destroyed') + engine.listenerCount('render-process-gone'), 0, 'nothing is left listening')
}
const silent = new EventEmitter()
await askToSave({ contents: silent, ipc: x.ipc, answer: 'never', ask () {}, ms: 20 })
await askToSave({ contents: silent, ipc: x.ipc, answer: 'never', ask () { throw new Error('the page is gone') } })
// A step that never ends is not waited for.
assert.equal(await exitStep('stuck', () => new Promise(() => {}), 20), undefined)

console.log('quit-wait selftest: ok (quit waits only for an engine that connected; the mark is cleared only when the engine is replaced)')
