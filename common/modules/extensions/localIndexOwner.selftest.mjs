// Two extensions and one index on this device: the private server of one is never asked for the other, and its address stays with the
// extension it belongs to, through switching off, an update that gives it another key, and until it is removed.
//
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/extensions/localIndexOwner.selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const PRIVATE = 'https://index.example.org/private-path'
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
  '@/modules/remoteServer/protocol.js': source('export const isShiruCompanionMode = () => false; export const remoteServerConfigured = () => false'),
  comlink: source('export const proxy = (fn) => fn')
}
register(source(`const stubs = ${JSON.stringify(stubs)}; export async function resolve (name, context, next) { return stubs[name] ? { shortCircuit: true, url: stubs[name] } : next(name, context) }`))

const make = (id) => ({ id, version: '1', settings: [{ key: 'indexUrl', type: 'text' }], setup: { localIndex: { indexSetting: 'indexUrl', defaultPort: 8787 } } })
const extensions = { a: make('a'), a2: make('a'), b: make('b') }
const config = { enabled: false, extensionKey: 'gone', indexSetting: 'indexUrl', port: 8787, exposeMode: 'local', sourcesUrl: '', remoteIndexUrl: PRIVATE } // as an earlier version left it
const status = () => ({ config: { ...config }, running: config.enabled, port: 8787, localUrl: OWN, seedReady: true, seedImporting: false })
globalThis.__paired = {
  start: { remoteServer: {}, extensionsNew: { b: { enabled: true, setupDone: true, settings: {} } } },
  bridge: {
    supported: true,
    getStatus: async () => status(),
    onStatus () {},
    onProgress () {},
    onBuildRequest () {},
    syncExtension: async () => true,
    syncDelta: async () => ({ synced: 0 }),
    configure: async (next) => { for (const key of ['enabled', 'remoteIndexUrl', 'extensionKey']) if (next[key] !== undefined) config[key] = next[key]; return status() }
  },
  cache: { getEntry: () => extensions, cachedEntry: async () => 'code' }
}

const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((resolve) => setTimeout(resolve, 1)) }
const { initLocalIndexBridge, ensureAutoLocalIndex, applyExtensionSetup, localIndexStatus } = await import('./localIndex.js')
const { settings } = globalThis.__paired
const at = (key) => settings.value.extensionsNew[key]?.settings.indexUrl
const set = async (extensionsNew) => { settings.update((value) => ({ ...value, extensionsNew })); await settle() }
const has = (remoteIndexUrl, extensionKey, why) => assert.deepEqual([config.remoteIndexUrl, config.extensionKey], [remoteIndexUrl, extensionKey], why)

await initLocalIndexBridge()
await settle()
assert.equal(config.remoteIndexUrl, '', 'that of an extension long gone is forgotten')
await ensureAutoLocalIndex('b', extensions.b)
has('', 'b', 'and the next extension does not get it')

// One with a private server of its own.
await set({ a: { enabled: true, setupDone: true, settings: { indexUrl: PRIVATE } } })
await ensureAutoLocalIndex('a', extensions.a)
has(PRIVATE, 'a')
assert.equal(at('a'), OWN)
await set({ ...settings.value.extensionsNew, b: { enabled: true, setupDone: true, settings: {} } })
await ensureAutoLocalIndex('b', extensions.b)
has(PRIVATE, 'a', 'another one that is switched on takes nothing from it')

// An update gives it another key.
const { a, ...rest } = settings.value.extensionsNew
await set({ ...rest, a2: a })
await ensureAutoLocalIndex('a2', extensions.a2)
has(PRIVATE, 'a2', 'it is still the same extension')
assert.equal(at('a2'), OWN)

// Switched off it has its address itself, and on again it stands behind the index.
await set({ ...settings.value.extensionsNew, a2: { ...settings.value.extensionsNew.a2, enabled: false } })
assert.deepEqual([at('a2'), config.remoteIndexUrl, config.enabled], [PRIVATE, '', false])
await ensureAutoLocalIndex('b', extensions.b)
has('', 'b')
await set({ ...settings.value.extensionsNew, a2: { ...settings.value.extensionsNew.a2, enabled: true } })
await ensureAutoLocalIndex('a2', extensions.a2)
has(PRIVATE, 'a2')

// The viewer sets up the other one with a server as well: only one can stand behind the index, the first keeps its address.
await applyExtensionSetup({ key: 'b', extension: extensions.b, fieldValues: { indexUrl: 'https://other.example/key' }, enableLocalIndex: true })
has('https://other.example/key', 'b')
assert.equal(at('a2'), PRIVATE)

// Removed, and nothing of it is left.
const { b, ...left } = settings.value.extensionsNew
await set(left)
assert.equal(config.remoteIndexUrl, '')
assert.equal(JSON.stringify([config, localIndexStatus.value]).includes('other.example'), false)

console.log('localIndexOwner selftest passed')
process.exit(0)
