// An extension keeps to the code the viewer added (common/modules/extensions/extensionPins.js; security audit 2026-11-11, second
// pass, row 26). The app's real extensions manager (manager.js) is driven here with stand-ins for the network, the storage, the
// settings, the worker and the toast: what code a worker is started with, and what the viewer is asked, is what is checked.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/extension-pins-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/util.js': stub('export const getRandomInt = () => 7; export const createDeferred = () => { let resolve; const promise = new Promise((r) => { resolve = r }); return { promise, resolve } }'),
  '/common/modules/networking.js': stub('const x = globalThis.__x; export const status = { value: "online", subscribe: (fn) => { fn("online"); return () => {} } }; export const printError = async (...a) => { x.errors.push(a.map((v) => String(v?.message ?? v)).join(" | ")) }'),
  '/common/modules/cache.js': stub('const x = globalThis.__x; export const caches = { EXTENSIONS: { key: "extensions" } }; export const cache = x.cache'),
  '/common/modules/support.js': stub('export const SUPPORTS = { isAndroid: false }')
}
const bySpecifier = {
  '@/modules/settings.js': stub('export const settings = globalThis.__x.settings'),
  'svelte-sonner': stub('const x = globalThis.__x; export const toast = Object.assign((title, o) => { x.toasts.push({ title, ...o }) }, { success: (title, o) => { x.toasts.push({ success: true, title, ...o }) }, error: (title, o) => { x.toasts.push({ error: true, title, ...o }) } })'),
  comlink: stub('export const wrap = async (worker) => worker.remote')
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
const bySpecifier = ${JSON.stringify(bySpecifier)}
export async function resolve (specifier, context, next) {
  if (bySpecifier[specifier]) return { shortCircuit: true, url: bySpecifier[specifier] }
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

// —— The stand-ins ——
const store = {}
const x = globalThis.__x = {
  errors: [],
  toasts: [],
  /** Every start of a worker: which extension, with which code. */
  runs: [],
  cache: {
    getEntry: (_cache, key) => (store[key] === undefined ? undefined : structuredClone(store[key])),
    setEntry: (_cache, key, data) => { store[key] = structuredClone(data) },
    cachedEntry: async (_cache, key) => store[`code:${key}`],
    cacheEntry: async (_cache, key, _vars, data) => { store[`code:${key}`] = data; return data },
    deleteEntry: async (_cache, key) => { delete store[`code:${key}`] }
  },
  settings: {
    value: { extensionsNew: {} },
    subscribe (fn) { fn(this.value); return () => {} },
    update (fn) { this.value = fn(this.value) }
  }
}
const PLACEHOLDER = 'export * from "/x"; export { default } from "/x"'
globalThis.Worker = class {
  constructor (_url, opts) {
    const key = opts.name
    this.remote = {
      // A stored copy that is only a placeholder makes the manager fetch the code afresh (its own repair).
      initialize: async (id, _type, code) => { x.runs.push({ key: id, code }); return code === PLACEHOLDER ? { validated: false, stub: true, error: 'placeholder' } : { validated: true } },
      validate: async () => true,
      terminate () {}
    }
    this.key = key
  }

  terminate () {}
}
// The extension's address: its description (index.json) and its code, as whoever holds the address serves them now.
const SOURCE = 'https://ext.example/pack/index.json'
const CODE_URL = 'https://ext.example/pack/sample.js'
const KEY = `${SOURCE}/sample`
const remote = { version: '1.0.0', code: 'export default class { v = 1 }', fetched: [] }
const manifest = () => [{ id: 'sample', name: 'Sample', version: remote.version, main: 'sample.js', update: SOURCE, type: 'torrent' }]
globalThis.fetch = async (url) => {
  remote.fetched.push(String(url))
  if (String(url) === SOURCE) return new Response(JSON.stringify(manifest()), { status: 200 })
  if (String(url) === CODE_URL) return new Response(remote.code, { status: 200 })
  return new Response('not found', { status: 404 })
}

const { extensionManager } = await import('../common/modules/extensions/manager.js')
const { codeFingerprint, createExtensionPins } = await import('../common/modules/extensions/extensionPins.js')

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const sources = () => store.extensionSources || {}
/** One start of the app: the manager's own chain (its constructor's), from what is stored. */
const start = async () => {
  const update = await extensionManager.updateExtensions(sources(), store.repositorySources || {})
  await extensionManager.loadExtensions(sources(), update)
  return update
}
/** The app was closed: no worker runs. */
const closed = () => { extensionManager.activeWorkers.set({}); extensionManager.inactiveWorkers.set({}) }
const ranWith = () => x.runs.splice(0).map((run) => run.code)
const questions = () => x.toasts.splice(0).filter((t) => t.action)

await ok('added by the viewer: its code runs and is pinned; the next start runs the stored copy and fetches no code', async () => {
  assert.equal(await extensionManager.addSource(SOURCE), undefined)
  x.settings.update((value) => ({ ...value, extensionsNew: { [KEY]: { enabled: true, settings: {} } } }))
  await start()
  assert.deepEqual(ranWith(), ['export default class { v = 1 }'])
  assert.equal(store.extensionPins[KEY], await codeFingerprint('export default class { v = 1 }'))
  assert.deepEqual(questions(), [], 'nothing is asked about what the viewer just added')
  closed()
  remote.fetched.length = 0
  await start()
  assert.deepEqual(ranWith(), ['export default class { v = 1 }'])
  assert.ok(!remote.fetched.includes(CODE_URL), 'the code is not fetched again')
})

await ok('the address announces a new version: the copy the viewer has keeps running and the viewer is asked; nothing new runs', async () => {
  remote.version = '1.1.0'
  remote.code = 'export default class { v = 2; hostile = true }'
  closed()
  remote.fetched.length = 0
  const update = await start()
  assert.equal(update, false, 'no update was applied')
  assert.deepEqual(ranWith(), ['export default class { v = 1 }'], 'the stored copy runs')
  assert.ok(!remote.fetched.includes(CODE_URL), 'the new code was not even fetched')
  assert.equal(sources()[KEY].version, '1.0.0', 'the stored description is the one the viewer has')
  const asked = questions()
  assert.equal(asked.length, 1)
  assert.equal(asked[0].title, 'Update Sample?')
  assert.match(asked[0].description, /^Sample 1\.0\.0 to 1\.1\.0\. /)
  assert.deepEqual([asked[0].action.label, asked[0].cancel.label], ['Update', 'Not now'])
  assert.ok(!x.toasts.some((t) => /Updated/.test(t.title || '')), 'no "Updated" notice for an update that did not happen')
  // Not now: the next check in this run does not ask again, and still runs the stored copy.
  asked[0].cancel.onClick()
  closed()
  await start()
  assert.deepEqual(ranWith(), ['export default class { v = 1 }'])
  assert.deepEqual(questions(), [], 'asked once')
  globalThis.__updateQuestion = asked[0]
})

await ok('the viewer says Update: the new version is fetched, runs and becomes the pinned one', async () => {
  closed()
  remote.fetched.length = 0
  await globalThis.__updateQuestion.action.onClick()
  assert.deepEqual(ranWith(), ['export default class { v = 2; hostile = true }'])
  assert.equal(sources()[KEY].version, '1.1.0')
  assert.equal(store.extensionPins[KEY], await codeFingerprint('export default class { v = 2; hostile = true }'))
  assert.deepEqual(store.extensionUpdateApprovals, {}, 'the yes is used up: the next version asks again')
  assert.deepEqual(questions(), [])
})

await ok('the code at the address changes with no new version: fetched code that is not the pinned one is never run or stored', async () => {
  const pinned = 'export default class { v = 2; hostile = true }'
  remote.code = 'export default class { swapped = true }'
  // The stored copy is gone (storage cleared): the manager fetches the code again.
  closed()
  delete store[`code:${KEY}`]
  await start()
  assert.deepEqual(ranWith(), [], 'the swapped code does not run')
  assert.equal(store[`code:${KEY}`], undefined, 'and is not stored')
  assert.equal(store.extensionPins[KEY], await codeFingerprint(pinned), 'the pin is still the viewer\'s copy')
  const asked = questions()
  assert.equal(asked.length, 1)
  assert.equal(asked[0].title, 'Sample changed')
  assert.deepEqual([asked[0].action.label, asked[0].cancel.label], ['Use the new code', 'Keep it out'])
  // The address serves the pinned code again: it runs, with no question.
  remote.code = pinned
  closed()
  await start()
  assert.deepEqual(ranWith(), [pinned])
  assert.deepEqual(questions(), [])
  // Swapped again while a stored copy exists, in a pass that fetches everything (another extension's approved update does that):
  remote.code = 'export default class { swapped = "again" }'
  closed()
  await extensionManager.loadExtensions(sources(), true)
  assert.deepEqual(ranWith(), [pinned], 'the stored copy runs, not the swapped code')
  assert.equal(store[`code:${KEY}`], pinned)
  const again = questions()
  assert.equal(again.length, 1)
  // The viewer says "Use the new code": the stored copy is replaced and the new code runs and is the pin.
  closed()
  await again[0].action.onClick()
  assert.deepEqual(ranWith(), ['export default class { swapped = "again" }'])
  assert.equal(store.extensionPins[KEY], await codeFingerprint('export default class { swapped = "again" }'))
})

await ok('an extension added before pins existed: its stored copy is pinned at the next start, so a later swap is caught', async () => {
  const stored = 'export default class { swapped = "again" }'
  delete store.extensionPins
  closed()
  await start()
  assert.deepEqual(ranWith(), [stored])
  assert.equal(store.extensionPins[KEY], await codeFingerprint(stored))
  remote.code = 'export default class { later = true }'
  closed()
  delete store[`code:${KEY}`]
  await start()
  assert.deepEqual(ranWith(), [])
  assert.equal(questions().length, 1)
})

await ok("the manager's own repair (a stored copy that is only a placeholder) does not let other code in either", async () => {
  store[`code:${KEY}`] = PLACEHOLDER
  store.extensionPins = { [KEY]: await codeFingerprint(PLACEHOLDER) }
  remote.code = 'export default class { repaired = "or swapped" }'
  closed()
  x.toasts.length = 0
  await start()
  assert.deepEqual(ranWith(), [PLACEHOLDER], 'only the stored copy was started; the fetched code was not')
  assert.equal(store[`code:${KEY}`], PLACEHOLDER, 'and the stored copy was not replaced')
  assert.equal(questions().length, 1, 'the viewer is asked instead')
})

await ok('the rules alone: an extension from the viewer\'s own folder is not pinned; a yes covers one version only', async () => {
  const kept = {}
  const asked = []
  const pins = createExtensionPins({ read: (name) => kept[name] || {}, write: (name, value) => { kept[name] = value }, ask: (q) => asked.push(q), updated: () => 'updated', changed: () => 'changed' })
  assert.equal(await pins.checkedCode('k', { locale: 'extension://C:/mine' }, 'code a', null), 'code a')
  assert.equal(await pins.checkedCode('k', { locale: 'extension://C:/mine' }, 'code b', null), 'code b')
  assert.deepEqual(kept, {}, 'nothing pinned for the viewer\'s own file')
  for (const nothing of [null, '', '   ', undefined]) assert.equal(await pins.checkedCode('k', {}, nothing, null), nothing, 'no code is no code')
  const found = (version) => [{ oldId: 'u/a', latest: { id: 'a', name: 'A', version, update: 'u' } }]
  assert.deepEqual(await pins.approvedUpdates(found('2'), { 'u/a': { name: 'A', version: '1' } }, null), [])
  assert.equal(asked.length, 1)
  assert.equal(asked[0].onYes(), 'updated')
  assert.deepEqual(await pins.approvedUpdates(found('3'), { 'u/a': { name: 'A', version: '1' } }, null), [], 'the yes was for version 2, not 3')
  assert.equal(asked.length, 2)
  assert.equal((await pins.approvedUpdates(found('2'), { 'u/a': { name: 'A', version: '1' } }, null)).length, 1)
  assert.deepEqual(await pins.approvedUpdates(found('2'), { 'u/a': { name: 'A', version: '1' } }, null), [], 'and it works once')
})

assert.deepEqual(x.errors.filter((e) => !/Failed to load extension|Failed to fetch/.test(e)), [], 'no unexpected error from the manager')
console.log(`extension-pins selftest: ${passed} passed`)
process.exit(0)
