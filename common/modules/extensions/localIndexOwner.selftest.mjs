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
  '@/modules/support.js': source('export const SUPPORTS = {}'),
  '@/modules/settings.js': source(`${store} export const settings = globalThis.__paired.settings = make(globalThis.__paired.start)`),
  '@/modules/cache.js': source('export const caches = { EXTENSIONS: 1 }; export const cache = globalThis.__paired.cache'),
  '@/modules/extensions/manager.js': source(`${store} export const extensionManager = globalThis.__paired.manager = { activeWorkers: make({}), updateExtensionSettings: async () => {} }`),
  '@/modules/networking.js': source(`${store} export const status = globalThis.__paired.network = make('online')`),
  '@/modules/remoteServer/client.js': source(`${store} export const remoteHostIndexUrl = globalThis.__paired.pc = make('')`),
  '@/modules/remoteServer/protocol.js': source('export const isShiruCompanionMode = () => false; export const remoteServerConfigured = () => false'),
  comlink: source('export const proxy = (fn) => fn')
}
register(source(`const stubs = ${JSON.stringify(stubs)}; export async function resolve (name, context, next) { return stubs[name] ? { shortCircuit: true, url: stubs[name] } : next(name, context) }`))

const make = (id) => ({ id, version: '1', settings: [{ key: 'indexUrl', type: 'text' }], setup: { localIndex: { indexSetting: 'indexUrl', defaultPort: 8787 } } })
const extensions = { a: make('a'), 'new/a': make('a'), b: make('b'), c: { ...make('c'), settings: [{ key: 'releaseIndexUrl', type: 'text' }], setup: { localIndex: { indexSetting: 'releaseIndexUrl', defaultPort: 8787 } } } }
const config = { enabled: false, extensionKey: 'gone', indexSetting: 'indexUrl', port: 8787, exposeMode: 'local', sourcesUrl: '', remoteIndexUrl: PRIVATE } // as an earlier version left it
let isPortTaken = false
const status = () => ({ config: { ...config }, running: config.enabled && !isPortTaken, portInUse: config.enabled && isPortTaken, port: 8787, localUrl: OWN, seedReady: true, seedImporting: false })
globalThis.__paired = {
  start: { remoteServer: {}, extensionsNew: { b: { enabled: true, setupDone: true, settings: { indexUrl: OWN } } } },
  bridge: {
    supported: true,
    getStatus: async () => { calls++; return status() },
    onStatus (fn) { tell ||= fn },
    onProgress () {},
    onBuildRequest () {},
    syncExtension: async () => true,
    syncDelta: async () => ({ synced: 0 }),
    configure: async (next) => { calls++; for (const key of ['enabled', 'remoteIndexUrl', 'extensionKey']) if (next[key] !== undefined) config[key] = next[key]; return status() }
  },
  cache: { getEntry: () => extensions, cachedEntry: async () => 'code' }
}

/** Until nothing has changed and nothing was asked for a while. (On a PC: on a phone a module is loaded in between, and that takes as long as it likes.) */
const settle = async () => {
  for (let same = 0, last = ''; same < 5;) {
    await new Promise((resolve) => setTimeout(resolve, 1))
    const now = JSON.stringify([config, settings.value, calls])
    same = now === last ? same + 1 : 0
    last = now
  }
}
let calls = 0
/** What the index says of itself. */
let tell = null
const { initLocalIndexBridge, ensureAutoLocalIndex, applyExtensionSetup, indexAddressFor, localIndexStatus, retryLocalIndexDownload } = await import('./localIndex.js')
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

assert.deepEqual([indexAddressFor('b', '', config), indexAddressFor('b', OWN, config), indexAddressFor('b', 'https://typed.example/x', config)], ['', '', 'https://typed.example/x'], 'nor does the window for setting it up show it')
assert.equal(indexAddressFor('a', at('a'), config), PRIVATE)
await applyExtensionSetup({ key: 'b', extension: extensions.b, fieldValues: { indexUrl: indexAddressFor('b', at('b'), config) }, enableLocalIndex: true })
has(PRIVATE, 'a', 'set up without a change, it leaves the index to the one it is there for')
assert.equal(JSON.stringify(settings.value.extensionsNew.b).includes('example.org'), false)
// One that was there first and asked the index does not go on asking it with that server behind it.
await set({ ...settings.value.extensionsNew, b: { enabled: true, setupDone: true, settings: { indexUrl: OWN } }, c: { enabled: true, setupDone: true, settings: { releaseIndexUrl: OWN } } })
await ensureAutoLocalIndex('a', extensions.a)
assert.deepEqual([at('a'), at('b'), settings.value.extensionsNew.c.settings.releaseIndexUrl], [OWN, '', ''], 'whatever it calls the setting')
const { c, ...withoutC } = settings.value.extensionsNew
await set(withoutC)

// An update gives it another key.
const { a, ...rest } = settings.value.extensionsNew
await set({ ...rest, 'new/a': a })
await ensureAutoLocalIndex('new/a', extensions['new/a'])
has(PRIVATE, 'new/a', 'it is still the same extension')
assert.equal(at('new/a'), OWN)

// Switched off it has its address itself, and on again it stands behind the index.
await set({ ...settings.value.extensionsNew, 'new/a': { ...settings.value.extensionsNew['new/a'], enabled: false } })
assert.equal(at('new/a'), PRIVATE)
has('', 'b', 'the other one has the index now')
assert.deepEqual([at('b'), config.enabled], [OWN, true])
await set({ ...settings.value.extensionsNew, 'new/a': { ...settings.value.extensionsNew['new/a'], enabled: true } })
await ensureAutoLocalIndex('new/a', extensions['new/a'])
has(PRIVATE, 'new/a')

// Switched off while the index cannot run, for another program has its port: it does not come up by itself at the next start.
isPortTaken = true
await set({ ...settings.value.extensionsNew, b: { ...settings.value.extensionsNew.b, enabled: false } })
localIndexStatus.set(status())
await set({ ...settings.value.extensionsNew, 'new/a': { ...settings.value.extensionsNew['new/a'], enabled: false } })
assert.deepEqual([at('new/a'), config.remoteIndexUrl, config.enabled], [PRIVATE, '', false])
isPortTaken = false
await set({ ...settings.value.extensionsNew, 'new/a': { ...settings.value.extensionsNew['new/a'], enabled: true }, b: { ...settings.value.extensionsNew.b, enabled: true } })
await ensureAutoLocalIndex('new/a', extensions['new/a'])
has(PRIVATE, 'new/a')

// The viewer sets up the other one with a server as well: only one can stand behind the index, the first keeps its address.
await applyExtensionSetup({ key: 'b', extension: extensions.b, fieldValues: { indexUrl: 'https://other.example/key' }, enableLocalIndex: true })
has('https://other.example/key', 'b')
assert.equal(at('new/a'), PRIVATE)

// Removed, nothing of it is left, and the first has the index again.
const { b, ...left } = settings.value.extensionsNew
await set(left)
has(PRIVATE, 'new/a')
assert.equal(at('new/a'), OWN)
assert.equal(JSON.stringify([config, localIndexStatus.value]).includes('other.example'), false)

await set({})
assert.deepEqual([config.remoteIndexUrl, config.enabled], ['', false], 'nor of that one, when it goes as well')
// Removed while another program has the port, one without a private server: it is off as well.
await set({ b: { enabled: true, setupDone: true, settings: {} } })
await ensureAutoLocalIndex('b', extensions.b)
isPortTaken = true
localIndexStatus.set(status())
assert.equal(config.enabled, true)
await set({})
assert.equal(config.enabled, false)

isPortTaken = false

// Removed while another one still has the address of the index in its settings, switched off or on: that one is no heir.
for (const enabled of [false, true]) {
  await set({ a: { enabled: true, setupDone: true, settings: { indexUrl: PRIVATE } } })
  await ensureAutoLocalIndex('a', extensions.a)
  has(PRIVATE, 'a')
  const other = enabled ? 'new/a' : 'b' // of the same name even, from another source
  await set({ ...settings.value.extensionsNew, [other]: { enabled, setupDone: true, settings: { indexUrl: OWN } } })
  const { a: gone, ...stay } = settings.value.extensionsNew
  assert.equal(indexAddressFor(other, OWN, { ...config }), '')
  await set({ ...stay, [other]: { ...stay[other], settings: { indexUrl: OWN } } })
  assert.deepEqual([config.remoteIndexUrl, config.enabled, indexAddressFor(other, OWN, { ...config, extensionKey: 'a', remoteIndexUrl: PRIVATE })], ['', enabled, ''])
  await set({})
}

// Loaded again by hand after an update gave it another key.
{
  await set({ a: { enabled: true, setupDone: true, settings: {} } })
  await ensureAutoLocalIndex('a', extensions.a)
  settings.update((value) => ({ ...value, extensionsNew: { 'new/a': value.extensionsNew.a } }))
  const { a } = extensions
  delete extensions.a
  await retryLocalIndexDownload()
  has('', 'new/a')
  extensions.a = a
  await set({})
}

// Another program has the port at the next start: the extension asks its private server itself, until the index runs again.
await set({ a: { enabled: true, setupDone: true, settings: { indexUrl: PRIVATE } } })
await ensureAutoLocalIndex('a', extensions.a)
for (const [isTaken, isSaid] of [[true, false], [false, false], [true, false], [false, true]]) {
  isPortTaken = isTaken
  if (isSaid) tell(status()) // free again, by itself
  else await ensureAutoLocalIndex('a', extensions.a)
  await settle()
  assert.equal(at('a'), isTaken ? PRIVATE : OWN)
  has(PRIVATE, 'a')
}
await set({})

// While another program has the port, no other one is left with the address of the index either.
isPortTaken = true
await set({ a: { enabled: true, setupDone: true, settings: { indexUrl: PRIVATE } }, b: { enabled: false, setupDone: true, settings: { indexUrl: OWN } } })
await ensureAutoLocalIndex('a', extensions.a)
assert.deepEqual([config.remoteIndexUrl, at('b')], [PRIVATE, ''])
await set({})
isPortTaken = false

// Two that ask the same index without a private server: when the one it was started for goes, the other goes on with what is there.
await set({ a: { enabled: true, setupDone: true, settings: {} } })
await ensureAutoLocalIndex('a', extensions.a)
await set({ ...settings.value.extensionsNew, b: { enabled: true, setupDone: true, settings: { indexUrl: OWN } } })
await ensureAutoLocalIndex('a', extensions.a)
has('', 'a')
let purges = 0
const { configure } = globalThis.__paired.bridge
globalThis.__paired.bridge.configure = (next) => { if (next.purgeSeed) purges++; return configure(next) }
const { a: first, ...second } = settings.value.extensionsNew
await set(second)
has('', 'b')
assert.deepEqual([config.enabled, purges, at('b')], [true, 0, OWN], 'its list is not thrown away and fetched again')
await set({})
assert.deepEqual([config.enabled, purges], [false, 1])


// Both at once, as at the start of the app: in either order the private server stays, behind the index and with its extension.
{
  const { getStatus, configure } = globalThis.__paired.bridge
  const wait = () => new Promise((resolve) => setTimeout(resolve, 3))
  Object.assign(globalThis.__paired.bridge, { getStatus: async () => { const now = await getStatus(); await wait(); return now }, configure: async (next) => { await wait(); const now = await configure(next); await wait(); return now } })
  for (const order of [['a', 'b'], ['b', 'a']]) {
    await set({ a: { enabled: false, setupDone: true, settings: { indexUrl: PRIVATE } }, b: { enabled: false, setupDone: true, settings: {} } })
    const { a, b } = settings.value.extensionsNew
    settings.update((value) => ({ ...value, extensionsNew: { a: { ...a, enabled: true }, b: { ...b, enabled: true } } }))
    await Promise.all(order.map((key) => ensureAutoLocalIndex(key, extensions[key])))
    await settle()
    has(PRIVATE, 'a', order.join())
    assert.deepEqual([at('a'), at('b') || ''], [OWN, ''])
    await set({})
    assert.deepEqual([config.remoteIndexUrl, config.enabled], ['', false])
  }
  // Given another key by an update, and before it is started again switched off, or another one started first.
  for (const isOff of [true, false]) {
    await set({ a: { enabled: true, setupDone: true, settings: { indexUrl: PRIVATE } }, b: { enabled: !isOff, setupDone: true, settings: {} } })
    has(PRIVATE, 'a')
    const { a, b } = settings.value.extensionsNew
    settings.update((value) => ({ ...value, extensionsNew: { b, 'new/a': a } }))
    if (isOff) settings.update((value) => ({ ...value, extensionsNew: { b, 'new/a': { ...a, enabled: false } } }))
    else await ensureAutoLocalIndex('b', extensions.b)
    await settle()
    assert.deepEqual([config.remoteIndexUrl, config.enabled, at('new/a'), at('b') || ''], isOff ? ['', false, PRIVATE, ''] : [PRIVATE, true, OWN, ''])
    await set({})
  }
  // Set up while an update gives it another key, or while it is removed: the answers go to the new one, and the old one does not come back.
  for (const isRemoved of [false, true]) {
    await set({ a: { enabled: true, setupDone: true, settings: {} } })
    const { a } = settings.value.extensionsNew
    const saved = applyExtensionSetup({ key: 'a', extension: extensions.a, fieldValues: { indexUrl: PRIVATE }, enableLocalIndex: true })
    while (config.remoteIndexUrl !== PRIVATE) await new Promise((resolve) => setTimeout(resolve, 1))
    settings.update((value) => ({ ...value, extensionsNew: isRemoved ? {} : { 'new/a': a } }))
    await saved
    await settle()
    assert.deepEqual([Object.keys(settings.value.extensionsNew), at('new/a'), config.remoteIndexUrl, config.enabled], isRemoved ? [[], undefined, '', false] : [['new/a'], OWN, PRIVATE, true])
    await set({})
  }
  // Set up and switched off at once, right after another one was: it is off in the end.
  await set({ a: { enabled: true, setupDone: true, settings: {} }, b: { enabled: true, setupDone: true, settings: {} } })
  {
    const { a, b } = settings.value.extensionsNew
    settings.update((value) => ({ ...value, extensionsNew: { a, b: { ...b, enabled: false } } }))
    const saved = applyExtensionSetup({ key: 'a', extension: extensions.a, fieldValues: { indexUrl: PRIVATE }, enableLocalIndex: true })
    settings.update((value) => ({ ...value, extensionsNew: { ...value.extensionsNew, a: { ...a, enabled: false } } }))
    await saved
    await settle()
    assert.deepEqual([config.enabled, config.remoteIndexUrl, at('a')], [false, '', PRIVATE])
    await set({})
  }
  // Switched off or removed while it is still being started: the index does not stay on for nobody.
  for (const next of [{ a: { enabled: false, setupDone: true, settings: { indexUrl: PRIVATE } } }, {}]) {
    settings.update((value) => ({ ...value, extensionsNew: { a: { enabled: true, setupDone: true, settings: { indexUrl: PRIVATE } } } }))
    const started = ensureAutoLocalIndex('a', extensions.a)
    while (!config.enabled) await new Promise((resolve) => setTimeout(resolve, 1))
    settings.update((value) => ({ ...value, extensionsNew: next }))
    await started
    await settle()
    assert.deepEqual([config.enabled, config.remoteIndexUrl, at('a')], [false, '', next.a && PRIVATE])
    await set({})
  }
}

// At the start of the app the extension of the index can be gone or off, by a backup that was loaded: it does not stay on.
for (const [n, [extensionsNew, remoteIndexUrl]] of [[{}, ''], [{ a: { enabled: false, setupDone: true, settings: { indexUrl: OWN } } }, PRIVATE], [{ b: { enabled: true, setupDone: true, settings: {} } }, '']].entries()) {
  await set(extensionsNew)
  Object.assign(config, { enabled: true, extensionKey: 'a', remoteIndexUrl })
  const { initLocalIndexBridge } = await import(`./localIndex.js?start=${n}`)
  await initLocalIndexBridge()
  await settle()
  assert.deepEqual([config.enabled, config.remoteIndexUrl, config.extensionKey, at('a')], [[false, '', 'a', undefined], [false, '', 'a', PRIVATE], [true, '', 'b', undefined]][n])
}

console.log('localIndexOwner selftest passed')
process.exit(0)
