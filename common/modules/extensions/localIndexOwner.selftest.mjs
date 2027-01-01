// Two extensions and one index on this device: the private server of one is never asked for the other, and its address stays with the
// extension it belongs to, through switching off, an update that gives it another key, and until it is removed.
//
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module common/modules/extensions/localIndexOwner.selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const PRIVATE = 'https://index.example.org/private-path'
const OWN = 'http://127.0.0.1:8787'

const source = (code) => `data:text/javascript,${encodeURIComponent(code)}`
const store = 'const make = (value) => { const fns = new Set(); return { get value () { return value }, set (next) { value = next; for (const fn of fns) fn(value) }, update (fn) { this.set(fn(value)) }, subscribe (fn) { fns.add(fn); fn(value); return () => fns.delete(fn) }, clear () { fns.clear() } } };'
const stubs = {
  '@/modules/bridge.js': source('export const LOCAL_INDEX = globalThis.__paired.bridge'),
  '@/modules/support.js': source('export const SUPPORTS = {}'),
  '@/modules/settings.js': source(`${store} export const settings = globalThis.__paired.settings = make(globalThis.__paired.start)`),
  '@/modules/cache.js': source('export const caches = { EXTENSIONS: 1 }; export const cache = globalThis.__paired.cache'),
  '@/modules/extensions/manager.js': source(`${store} export const extensionManager = globalThis.__paired.manager = { activeWorkers: make({}), updateExtensionSettings: async () => {} }`),
  '@/modules/networking.js': source(`${store} export const status = globalThis.__paired.network = make('online')`),
  '@/modules/remoteServer/client.js': source(`${store} export const remoteHostIndexUrl = globalThis.__paired.pc = make('')`),
  '@/modules/remoteServer/protocol.js': source('export const isShiroCompanionMode = () => false; export const remoteServerConfigured = () => false'),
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

// Two accounts on this device. The index is the device's: in an account that never had the extension on it goes on as it is, and the
// private server of the other account is neither shown, used nor written there.
{
  const { configForAccount, configWithoutExtension, portsBefore, shownConfig } = await import('../../../electron/src/main/localIndex/accounts.js')
  const { cache } = globalThis.__paired
  let purged = 0
  let kept = { ...config, enabled: true, extensionKey: 'a', remoteIndexUrl: PRIVATE, account: 'anilist:1' }
  const told = () => ({ ...status(), config: shownConfig(kept), running: kept.enabled, port: kept.port, localUrl: `http://127.0.0.1:${kept.port}` })
  Object.assign(globalThis.__paired.bridge, {
    getStatus: async () => told(),
    configure: async (next) => {
      const before = { ...kept }
      if (next.forgetKey) kept = configWithoutExtension(kept, next.forgetKey)
      if (next.account) kept = configForAccount(kept, next.account, next.isWired, next.isWiredItself)
      for (const key of ['enabled', 'remoteIndexUrl', 'extensionKey', 'indexSetting', 'port']) if (next[key] !== undefined) kept[key] = next[key]
      kept.formerPorts = portsBefore(before, kept)
      if (next.purgeSeed) purged++
      return told()
    }
  })
  let n = 0
  /** The app starts as this account. */
  const startAs = async (id, extensionsNew) => {
    settings.clear() // the start before is over: it does not answer any more
    cache.cacheID = id
    settings.value.extensionsNew = structuredClone(extensionsNew)
    const index = await import(`./localIndex.js?account=${n++}`)
    await index.initLocalIndexBridge()
    await settle()
    return index
  }
  const mine = { a: { enabled: true, setupDone: true, settings: { indexUrl: OWN } } }
  const off = { a: { enabled: false, settings: { indexUrl: '' } } }
  const says = (text) => JSON.stringify(settings.value.extensionsNew).includes(text)
  const other = await startAs('default', off)
  assert.deepEqual([kept.enabled, kept.remoteIndexUrl, purged, says('example.org')], [true, PRIVATE, 0, false], 'never switched on here: nothing is stopped, thrown away or handed over')
  assert.equal(other.indexAddressFor('a', '', told().config), '', 'nor shown')
  // The same with what an earlier version saved, which does not say whose it is.
  kept.account = ''
  const older = await startAs('default', off)
  assert.deepEqual([kept.enabled, kept.remoteIndexUrl, purged, older.indexAddressFor('a', '', told().config)], [true, PRIVATE, 0, ''])
  kept.account = 'anilist:1'

  // Switched on and off there: that account has an index without the server, and the first one has its server again afterwards.
  await startAs('default', off)
  settings.update((value) => ({ ...value, extensionsNew: { a: { ...value.extensionsNew.a, enabled: true } } }))
  await settle()
  assert.deepEqual([kept.account, kept.remoteIndexUrl, kept.enabled, JSON.stringify(told()).includes('example.org')], ['default', '', true, false])
  settings.update((value) => ({ ...value, extensionsNew: { a: { ...value.extensionsNew.a, enabled: false } } }))
  await settle()
  assert.deepEqual([kept.enabled, purged > 0, says('example.org')], [false, true, false], 'switched off by the viewer it is thrown away')
  const first = await startAs('anilist:1', mine)
  await first.ensureAutoLocalIndex('a', extensions.a)
  assert.deepEqual([kept.account, kept.remoteIndexUrl, kept.enabled], ['anilist:1', PRIVATE, true])

  // Signed in from being signed out, the settings come along, and with them the server.
  assert.equal(configForAccount({ account: 'default', remoteIndexUrl: PRIVATE, extensionKey: 'a' }, 'anilist:9', true).remoteIndexUrl, PRIVATE)
  assert.equal(configForAccount({ account: 'default', remoteIndexUrl: PRIVATE, extensionKey: 'a' }, 'anilist:9', false).remoteIndexUrl, '')

  // An earlier version did not say whose the server is: each account that asked the index had it, and keeps it. No other one gets it.
  kept = { ...config, enabled: true, extensionKey: 'a', remoteIndexUrl: PRIVATE, port: 8787 }
  for (const id of ['anilist:1', 'default', 'anilist:1']) {
    await (await startAs(id, mine)).ensureAutoLocalIndex('a', extensions.a)
    assert.deepEqual([kept.account, kept.remoteIndexUrl], [id, PRIVATE])
  }
  const second = await startAs('anilist:2', off)
  settings.update((value) => ({ ...value, extensionsNew: { a: { ...value.extensionsNew.a, enabled: true } } }))
  await settle()
  assert.deepEqual([kept.account, kept.remoteIndexUrl], ['anilist:2', ''])
  const guest = { account: 'default', remoteIndexUrl: '', extensionKey: 'a', setAside: { '': { remoteIndexUrl: PRIVATE, extensionKey: 'a' } } }
  assert.equal(configForAccount(guest, 'anilist:9', true).remoteIndexUrl, '', 'nor one that signs in with the settings of a guest without it')
  assert.equal(JSON.stringify(configWithoutExtension({ ...guest, remoteIndexUrl: PRIVATE, extensionKey: 'new/a' }, 'new/a')).includes('example.org'), false)

  // That account gives the index another port. The first one still has the old one in its settings: that is no server of its own.
  await second.applyExtensionSetup({ key: 'a', extension: extensions.a, fieldValues: { indexUrl: '' }, enableLocalIndex: true, port: 9000 })
  await settle()
  assert.deepEqual([kept.port, at('a')], [9000, 'http://127.0.0.1:9000'])
  const back = await startAs('anilist:1', mine)
  await back.ensureAutoLocalIndex('a', extensions.a)
  await settle()
  assert.deepEqual([kept.remoteIndexUrl, at('a')], [PRIVATE, 'http://127.0.0.1:9000'])
  // A server the viewer runs at that port now is one, also after it was off for a while.
  await back.applyExtensionSetup({ key: 'a', extension: extensions.a, fieldValues: { indexUrl: OWN }, enableLocalIndex: true, port: 9000 })
  assert.equal(kept.remoteIndexUrl, OWN)
  for (const enabled of [false, true]) {
    settings.update((value) => ({ ...value, extensionsNew: { a: { ...value.extensionsNew.a, enabled } } }))
    await settle()
    assert.deepEqual([kept.remoteIndexUrl, at('a')], enabled ? [OWN, 'http://127.0.0.1:9000'] : ['', OWN])
  }
  // Switched on signed out in between, where nobody set a server up: the account that had it gets it back, one that only has the address of
  // the index from being signed out does not.
  for (const [id, whose] of [['anilist:1', () => mine], ['anilist:9', () => structuredClone(settings.value.extensionsNew)]]) {
    kept = { ...config, enabled: true, extensionKey: 'a', remoteIndexUrl: PRIVATE, account: '', setAside: {}, port: 8787 }
    await startAs('default', off)
    settings.update((value) => ({ ...value, extensionsNew: { a: { ...value.extensionsNew.a, enabled: true } } }))
    await settle()
    assert.deepEqual([kept.account, kept.remoteIndexUrl, at('a')], ['default', '', OWN])
    await (await startAs(id, whose())).ensureAutoLocalIndex('a', extensions.a)
    assert.deepEqual([kept.account, kept.remoteIndexUrl], [id, id === 'anilist:1' ? PRIVATE : ''])
  }
  kept = { ...config, enabled: true, extensionKey: 'a', remoteIndexUrl: PRIVATE, account: 'anilist:1', port: 8787 }

  // Removed in the other account it is gone from the device, and its address with it. What could not be read says nothing.
  await startAs('default', off)
  const { a } = extensions
  delete extensions.a
  const a2 = extensions['new/a']
  delete extensions['new/a']
  cache.isUnread = () => true
  purged = 0
  await startAs('default', {})
  assert.deepEqual([purged, kept.remoteIndexUrl], [0, PRIVATE])
  cache.isUnread = () => false
  await startAs('default', {})
  assert.deepEqual([purged > 0, JSON.stringify(kept).includes('example.org')], [true, false])
  Object.assign(extensions, { a, 'new/a': a2 })
}

// The index's settings cannot be read at the start: nothing is set up with the defaults in their place, and it goes on once they can be.
{
  const { bridge, cache } = globalThis.__paired
  const before = { ...bridge }
  const { setTimeout: realTimeout } = globalThis
  delete cache.cacheID
  const asked = []
  const kept = { enabled: true, extensionKey: 'a', indexSetting: 'indexUrl', port: 9000, exposeMode: 'local', sourcesUrl: '', remoteIndexUrl: PRIVATE }
  let isUnread = true
  const told = () => isUnread ? { ...status(), config: { enabled: false, extensionKey: '', port: 8787, exposeMode: 'local', remoteIndexUrl: '' }, running: false, isUnread } : { ...status(), config: { ...kept }, running: true, port: 9000, localUrl: 'http://127.0.0.1:9000', isUnread }
  Object.assign(bridge, { getStatus: async () => told(), configure: async (next) => { asked.push(next); Object.assign(kept, next); return told() } })
  settings.value.extensionsNew = { a: { enabled: true, setupDone: true, settings: { indexUrl: 'http://127.0.0.1:9000' } } }
  let again = null
  globalThis.setTimeout = (fn, ms, ...rest) => { if (ms !== 30_000) return realTimeout(fn, ms, ...rest); again = fn }
  try {
    const index = await import('./localIndex.js?unread')
    await index.initLocalIndexBridge()
    await index.ensureAutoLocalIndex('a', extensions.a)
    const { ok } = await index.applyExtensionSetup({ key: 'a', extension: extensions.a, fieldValues: { indexUrl: '' }, enableLocalIndex: true })
    assert.deepEqual([asked, ok], [[], false])
    // The setup window was filled meanwhile, with the defaults: what the viewer left as it was is not saved from it.
    const spec = { indexSetting: 'indexUrl', defaultPort: 8787 }
    const blank = { address: '', exposeMode: 'lan', port: 1 }
    const filled = { ...index.indexFormFor('a', spec, told().config, blank), isRead: false }
    assert.deepEqual(filled, { address: '', exposeMode: 'local', port: 8787, isRead: false })
    isUnread = false
    again()
    await settle()
    assert.deepEqual([kept.remoteIndexUrl, kept.port, at('a')], [PRIVATE, 9000, 'http://127.0.0.1:9000'])
    assert.equal(index.localIndexStatus.value.isUnread, false)
    assert.deepEqual(index.indexFormFor('a', spec, told().config, { ...filled, port: 9100 }, filled), { address: PRIVATE, exposeMode: 'local', port: 9100, isRead: false })
    const save = (form) => index.applyExtensionSetup({ key: 'a', extension: extensions.a, enableLocalIndex: true, filled, ...form })
    kept.exposeMode = 'tailscale'
    await save({ fieldValues: { indexUrl: '' }, exposeMode: 'local', port: 8787 })
    assert.deepEqual([kept.remoteIndexUrl, kept.exposeMode, kept.port], [PRIVATE, 'tailscale', 9000])
    await save({ fieldValues: { indexUrl: 'https://typed.example/x' }, exposeMode: 'lan', port: 8787 })
    assert.deepEqual([kept.remoteIndexUrl, kept.exposeMode, kept.port], ['https://typed.example/x', 'lan', 9000])
  } finally {
    globalThis.setTimeout = realTimeout
    Object.assign(bridge, before)
  }
}

// "Retry" while another program had the port: an index that is there is not downloaded again.
{
  delete globalThis.__paired.cache.cacheID
  const asked = []
  const { configure } = globalThis.__paired.bridge
  const index = await import('./localIndex.js?retry')
  globalThis.__paired.bridge.configure = async (next) => { asked.push(next); return { ...await configure(next), seedReady } }
  let seedReady = true
  settings.value.extensionsNew = { a: { enabled: true, setupDone: true, settings: { indexUrl: '' } } }
  const at = () => ({ ...status(), running: false, portInUse: true, seedReady })
  globalThis.__paired.bridge.getStatus = async () => at()
  for (seedReady of [true, false]) {
    index.localIndexStatus.set(at())
    await index.retryLocalIndexDownload()
    const { downloadSeed, forceSeed } = asked.at(-1)
    assert.deepEqual([downloadSeed, forceSeed], [!seedReady, !seedReady])
  }
}

console.log('localIndexOwner selftest passed')
process.exit(0)
