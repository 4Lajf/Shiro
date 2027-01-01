// No link makes the app quit and install an update (security audit 2026-11-11, second pass, row 22): `shiro://update/` did, and
// any web page can carry a link. The two link handlers (desktop and Android) are run here with stand-ins for their platforms.
// Run: node --experimental-default-type=module scripts/update-link-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const data = (code) => 'data:text/javascript,' + encodeURIComponent(code)

const electronUrl = data(`
  export const emitted = []
  export const opened = []
  export const ipc = new Map()
  export const appEvents = new Map()
  export const app = { setAsDefaultProtocolClient () {}, on: (name, fn) => { appEvents.set(name, fn) }, getPath: () => '', isPackaged: true, commandLine: { appendSwitch () {} } }
  export const ipcMain = { on: (name, fn) => { ipc.set(name, fn) }, once () {}, emit: (...args) => { emitted.push(args) }, handle () {} }
  export const protocol = { handle () {} }
  export const net = {}
  export const shell = { openExternal: (url) => { opened.push(url) } }
  export default { app, ipcMain, protocol, net, shell }
`)
const desktopUtilUrl = data('export const development = false')
// Android's side: its plugins, and the in-process message bus recorded.
const androidPluginUrl = data(`
  export const opened = []
  export const appListeners = new Map()
  export const Filesystem = { readFile: async () => ({ data: '' }) }
  export const Browser = { open: ({ url }) => { opened.push(url) } }
  export const App = { getLaunchUrl: async () => null, addListener: (name, fn) => { appListeners.set(name, fn) } }
`)
const androidUtilUrl = data('export const loadingClient = { promise: Promise.resolve() }')
const androidIpcUrl = data(`
  export const sent = []
  export const listeners = new Map()
  export const ipcWire = { send: (...args) => { sent.push(args) }, emit: (...args) => { sent.push(args) }, on: (name, fn) => { listeners.set(name, fn) } }
`)
register(data(`
  export async function resolve (specifier, context, next) {
    const parent = context.parentURL || ''
    if (specifier === 'electron') return { shortCircuit: true, url: ${JSON.stringify(electronUrl)} }
    if (/electron\\/src\\/main\\/protocol\\.js$/.test(parent) && specifier === './util.js') return { shortCircuit: true, url: ${JSON.stringify(desktopUtilUrl)} }
    if (/capacitor\\/src\\/main\\/protocol\\.js$/.test(parent)) {
      if (specifier.startsWith('@capacitor/')) return { shortCircuit: true, url: ${JSON.stringify(androidPluginUrl)} }
      if (specifier === './util.js') return { shortCircuit: true, url: ${JSON.stringify(androidUtilUrl)} }
      if (specifier === './ipc.js') return { shortCircuit: true, url: ${JSON.stringify(androidIpcUrl)} }
    }
    return next(specifier, context)
  }
`))

const UPDATE_LINKS = ['shiro://update/', 'shiro://update/now', 'SHIRO://UPDATE/', 'shiro://update/?x=1']

await ok('desktop: an update link does nothing, however it arrives', async () => {
  const electron = await import(electronUrl)
  const { default: Protocol } = await import('../electron/src/main/protocol.js')
  const sentToWindow = []
  // eslint-disable-next-line no-new
  new Protocol({ webContents: { send: (...args) => sentToWindow.push(args) } })
  for (const link of UPDATE_LINKS) {
    electron.appEvents.get('open-url')({ preventDefault () {} }, link)
    electron.ipc.get('common:handleProtocol')({}, link)
    assert.deepEqual(electron.emitted, [], `${link}, opened by the system or sent by the app, does nothing`)
    // A second start always brings the window forward; the link adds nothing to that.
    electron.appEvents.get('second-instance')({}, ['shiro.exe', link])
    assert.deepEqual(electron.emitted, [['electron:showAndFocus']], `a second start with ${link} only shows the window`)
    electron.emitted.length = 0
  }
  assert.deepEqual(sentToWindow, [], 'nothing is sent to the app\'s window either')
  // The links the app's own update notice carries still work.
  electron.appEvents.get('open-url')({ preventDefault () {} }, 'shiro://show/')
  assert.deepEqual(electron.emitted, [['electron:showAndFocus']], 'the notice\'s "Update Now" brings the app forward')
  electron.appEvents.get('open-url')({ preventDefault () {} }, 'shiro://changelog/')
  assert.equal(electron.opened.length, 1, '"What\'s New" opens the release notes')
  assert.ok(!electron.emitted.some(([channel]) => channel === 'common:quitAndInstall'))
})

await ok('Android: an update link starts no update', async () => {
  globalThis.location = { hash: '' }
  const ipc = await import(androidIpcUrl)
  const { default: Protocol } = await import('../capacitor/src/main/protocol.js')
  const handler = new Protocol()
  await Promise.resolve()
  for (const link of UPDATE_LINKS) {
    handler.handleProtocol(link)
    ipc.listeners.get('common:handleProtocol')({}, link)
  }
  assert.deepEqual(ipc.sent, [], 'no message at all, so no install')
  handler.handleProtocol('shiro://schedule/')
  assert.deepEqual(ipc.sent, [['common:onRequestPage', 'schedule']], 'other links still work')
})

await ok('Android: the link that started the app is opened once, however often the page is reloaded', async () => {
  const ipc = await import(androidIpcUrl)
  const { App } = await import(androidPluginUrl)
  const { default: Protocol } = await import('../capacitor/src/main/protocol.js')
  const turn = () => new Promise((resolve) => setTimeout(resolve, 5))
  App.getLaunchUrl = async () => ({ url: 'shiro://anime/154587?episode=3' })
  globalThis.location = { hash: '' } // kept by a reload, as in the browser
  ipc.sent.length = 0
  for (let load = 0; load < 4; load++) {
    // eslint-disable-next-line no-new
    new Protocol()
    ipc.listeners.get('common:windowReady')()
    await turn()
    assert.deepEqual(ipc.sent, [['common:onRequestPlay', { id: '154587', episode: 3 }]], `page load ${load + 1}`)
  }
})

console.log(`update-link selftest: ${passed} passed`)
