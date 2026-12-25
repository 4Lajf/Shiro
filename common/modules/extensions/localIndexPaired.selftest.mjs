// A device paired to a Shiru PC that also has a private index server set: the PC coming and going, a reload of the extension and a restart
// never cost it that server's address or its own index, and it asks its own index all along. The page's module with a stand-in for the bridge.
//
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/extensions/localIndexPaired.selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const PRIVATE = 'https://index.example.org/private-path'
const PC = 'http://192.168.1.5:8789/remote/v1/index/0f1e2d3c4b5a69788796a5b4c3d2e1f0'
const OWN = 'http://127.0.0.1:8787'

const source = (code) => `data:text/javascript,${encodeURIComponent(code)}`
const store = 'const make = (value) => { const fns = new Set(); return { get value () { return value }, set (next) { value = next; for (const fn of fns) fn(value) }, update (fn) { this.set(fn(value)) }, subscribe (fn) { fns.add(fn); fn(value); return () => fns.delete(fn) } } };'
const stubs = {
  '@/modules/bridge.js': source('export const LOCAL_INDEX = globalThis.__paired.bridge'),
  '@/modules/support.js': source('export const SUPPORTS = { isAndroid: true }'),
  '@/modules/settings.js': source(`${store} export const settings = globalThis.__paired.settings = make(globalThis.__paired.start)`),
  '@/modules/cache.js': source('export const caches = { EXTENSIONS: 1 }; export const cache = globalThis.__paired.cache'),
  '@/modules/extensions/manager.js': source(`${store} export const extensionManager = globalThis.__paired.manager = { activeWorkers: make({}), updateExtensionSettings: async () => {} }`),
  '@/modules/networking.js': source(`${store} export const status = globalThis.__paired.network = make('online')`),
  '@/modules/cellularGuard.js': source('export const isMeteredCellularAsync = async () => !!globalThis.__paired.isMetered'),
  '@/modules/remoteServer/client.js': source(`${store} export const remoteHostIndexUrl = globalThis.__paired.pc = make('')`),
  '@/modules/remoteServer/protocol.js': source('export const isShiruCompanionMode = () => true; export const remoteServerConfigured = () => true'),
  comlink: source('export const proxy = (fn) => fn')
}
register(source(`const stubs = ${JSON.stringify(stubs)}; export async function resolve (name, context, next) { return stubs[name] ? { shortCircuit: true, url: stubs[name] } : next(name, context) }`))

const config = { enabled: true, extensionKey: 'ext', indexSetting: 'indexUrl', port: 8787, exposeMode: 'local', sourcesUrl: 'https://files.example/sources.json', remoteIndexUrl: PRIVATE }
const purged = []
let syncs = 0
let forced = null
const status = () => ({ config: { ...config }, running: config.enabled, port: 8787, localUrl: OWN, seedReady: true, seedImporting: false })
const extension = { id: 'ext', version: '1', settings: [{ key: 'indexUrl', type: 'text' }, { key: 'sourcesUrl', type: 'text', default: config.sourcesUrl }], setup: { localIndex: { indexSetting: 'indexUrl', sourcesSetting: 'sourcesUrl', defaultPort: 8787 } } }
globalThis.__paired = {
  start: { remoteServer: { url: 'http://192.168.1.5:8789', mode: 'shiru', useRemoteIndex: true }, extensionsNew: { ext: { enabled: true, setupDone: true, settings: { indexUrl: OWN } } } },
  bridge: {
    supported: true,
    getStatus: async () => status(),
    onStatus () {},
    onProgress () {},
    onBuildRequest () {},
    syncExtension: async () => true,
    stop: async () => status(),
    syncDelta: async ({ force }) => { syncs++; forced = force; return { synced: 0 } },
    configure: async (next) => { if (next.purgeSeed) purged.push(next); Object.assign(config, { enabled: next.enabled, remoteIndexUrl: next.remoteIndexUrl }); return status() }
  },
  cache: { getEntry: () => ({ ext: extension }), cachedEntry: async () => 'code' }
}

/** Waits for what comes of something by way of a module that is loaded first: that takes as long as it takes. */
const until = async (isSo) => { for (const end = Date.now() + 10_000; !isSo() && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 5)) }
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)) }
const { initLocalIndexBridge, ensureAutoLocalIndex, usesPairedIndex, localIndexStatus } = await import('./localIndex.js')
await initLocalIndexBridge()
await settle()
const { settings, manager, pc, network } = globalThis.__paired
const asks = () => settings.value.extensionsNew.ext.settings.indexUrl
const check = (when) => {
  assert.equal(config.remoteIndexUrl, PRIVATE, `${when}: the private address is still there`)
  assert.deepEqual(purged, [], `${when}: its index was not deleted`)
  assert.equal(asks(), OWN, `${when}: it asks its own index`)
  assert.equal(usesPairedIndex(settings.value, localIndexStatus.value), false, when)
}
check('start')
for (const [when, act] of [
  ['the PC comes online', () => pc.set(PC)],
  ['the extension reloads', () => manager.activeWorkers.set({ ext: 1 })],
  ['the PC goes away', () => pc.set('')],
  ['the PC is back at another address', () => pc.set(PC.replace('1.5', '1.6'))],
  ['the extension is looked at again', () => ensureAutoLocalIndex('ext', extension)]
]) { await act(); await settle(); check(when) }

// An earlier version may have written the PC's address over it already: that is put right.
settings.update((value) => ({ ...value, extensionsNew: { ext: { ...value.extensionsNew.ext, autoIndexUrl: PC, settings: { indexUrl: PC } } } }))
await ensureAutoLocalIndex('ext', extension)
for (let i = 0; i < 100 && asks() !== OWN; i++) await new Promise((resolve) => setTimeout(resolve, 20))
check('after an earlier version')

// Back from a time without a network the private server is asked at once.
network.set('offline')
const before = syncs
network.set('online')
await until(() => syncs > before)
assert.deepEqual([syncs - before, forced], [1, true])
// On mobile data only when that was not done today.
globalThis.__paired.isMetered = true
network.set('offline')
network.set('online')
await until(() => syncs > before + 1)
assert.deepEqual([syncs - before, forced], [2, false])
globalThis.__paired.isMetered = false

// Without a private server the PC's index is used, as chosen.
config.remoteIndexUrl = ''
localIndexStatus.set(status())
pc.set(PC)
await settle()
assert.equal(asks(), PC)
// An address typed for a server that cannot be asked is not lost without a word: not in the setup window, nor when the index starts by itself.
{
  const { applyExtensionSetup } = await import('./localIndex.js')
  const setup = (indexUrl) => applyExtensionSetup({ key: 'ext', extension, action: 'save', fieldValues: { indexUrl }, enableLocalIndex: true, useRemoteIndex: false })
  const before = [config.remoteIndexUrl, asks()]
  const all = JSON.stringify(settings.value)
  for (const refused of ['http://a.example/key', 'https://a.example/k?key=abc']) {
    const result = await setup(refused)
    assert.equal(result.ok, false)
    assert.match(result.error, /cannot be used/)
    assert.deepEqual([config.remoteIndexUrl, asks()], before, `${refused}: nothing was changed`)
    assert.equal(JSON.stringify(settings.value), all, `${refused}: nor whose index is used`)
  }
  assert.equal((await setup('http://nas.local:8787')).ok, true)
  assert.deepEqual([config.remoteIndexUrl, asks()], ['http://nas.local:8787', OWN])
  config.remoteIndexUrl = ''
  const typed = 'http://a.example/key'
  settings.update((value) => ({ ...value, extensionsNew: { ext: { ...value.extensionsNew.ext, settings: { indexUrl: typed } } } }))
  await ensureAutoLocalIndex('ext', extension)
  assert.deepEqual([asks(), config.remoteIndexUrl], [typed, ''], 'it stays with the extension as it was typed')
}

// The viewer goes over to the PC's index right while the own one is being started: it does not stay on.
{
  await new Promise((resolve) => setTimeout(resolve, 1600)) // until the look the app takes shortly after its start is over, which would put it right here
  const { configure } = globalThis.__paired.bridge
  const choose = (useRemoteIndex, indexUrl = asks()) => settings.update((value) => ({ ...value, remoteServer: { ...value.remoteServer, useRemoteIndex }, extensionsNew: { ext: { ...value.extensionsNew.ext, settings: { indexUrl } } } }))
  Object.assign(config, { enabled: false, remoteIndexUrl: '' })
  pc.set(PC)
  let changed = false
  globalThis.__paired.bridge.configure = async (next) => {
    if (next.enabled && !changed) { changed = true; choose(true) }
    return configure(next)
  }
  choose(false, '')
  await ensureAutoLocalIndex('ext', extension)
  await until(() => changed && !config.enabled && asks() === PC)
  assert.deepEqual([changed, config.enabled, asks()], [true, false, PC])
  globalThis.__paired.bridge.configure = configure
}

console.log('localIndexPaired selftest passed')
process.exit(0)
