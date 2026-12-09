// Default anime-index extension repo pre-seeding (disabled by default):
//   - pure helpers in common/modules/extensions/defaultSources.js;
//   - real extensionManager.seedDefaultSources() lifecycle (fresh online, disabled by default, no code fetched/worker started,
//     user removal respected, offline retry on reconnect, R26 built-in source conflict respected, existing install preserved);
//   - ExtensionTab.svelte source-conflict check uses `check.ok` / `check.message` so enabling works.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/default-extension-sources-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import {
  ANIME_INDEX_EXTENSION_REPO,
  DEFAULT_EXTENSION_SOURCES,
  SEEDED_DEFAULT_SOURCES_KEY,
  hasExtensionFromSource,
  pendingDefaultSources
} from '../common/modules/extensions/defaultSources.js'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/util.js': stub('export const getRandomInt = () => 7; export const createDeferred = () => { let resolve; const promise = new Promise((r) => { resolve = r }); return { promise, resolve } }'),
  '/common/modules/networking.js': stub(`
    const x = globalThis.__x
    const subs = new Set()
    export const status = {
      get value () { return x.netStatus },
      set value (v) { x.netStatus = v; for (const fn of subs) fn(v) },
      subscribe (fn) { subs.add(fn); fn(x.netStatus); return () => subs.delete(fn) }
    }
    export const printError = async (...a) => { x.errors.push(a.map((v) => String(v?.message ?? v)).join(' | ')) }
  `),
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

const store = {}
const x = globalThis.__x = {
  netStatus: 'online',
  errors: [],
  toasts: [],
  workersSpawned: 0,
  fetched: [],
  cache: {
    extensions: { get value () { return store } },
    getEntry: (_cache, key) => (store[key] === undefined ? undefined : structuredClone(store[key])),
    setEntry: (_cache, key, data) => { store[key] = structuredClone(data) },
    write: async (_cache, key, data) => { store[key] = structuredClone(data) },
    cachedEntry: async (_cache, key) => store[key]?.data ?? null,
    deleteEntry: async (_cache, key) => { delete store[key] },
    flush: async () => {}
  },
  settings: {
    value: { releaseIndexUrl: '', extensionsNew: {} },
    subs: new Set(),
    subscribe (fn) { this.subs.add(fn); fn(this.value); return () => this.subs.delete(fn) },
    update (fn) { this.value = fn(this.value); for (const fnSub of this.subs) fnSub(this.value) }
  }
}

globalThis.Worker = class {
  constructor () {
    x.workersSpawned++
    this.remote = {
      initialize: async () => ({ validated: true }),
      validate: async () => true,
      terminate () {}
    }
  }

  terminate () {}
}

const RAW_MANIFEST_URL = 'https://raw.githubusercontent.com/AitsukiNakuru67/shiru-extensions/HEAD/index.json'
const SAMPLE_MANIFEST = [{
  id: 'release-index',
  name: 'Release Matcher',
  version: '1.2.54',
  main: 'sources/release-index.js',
  update: ANIME_INDEX_EXTENSION_REPO,
  type: 'torrent',
  settings: [
    { key: 'enableUsenet', label: 'Include Usenet results', type: 'toggle', default: true },
    { key: 'indexUrl', label: 'Custom server URL', type: 'text', default: '' }
  ]
}]

globalThis.fetch = async (url) => {
  const s = String(url)
  x.fetched.push(s)
  if (s === RAW_MANIFEST_URL) return new Response(JSON.stringify(SAMPLE_MANIFEST), { status: 200 })
  return new Response('not found', { status: 404 })
}

const { extensionManager } = await import('../common/modules/extensions/manager.js')
const { status } = await import('../common/modules/networking.js')

const EXT_KEY = `${ANIME_INDEX_EXTENSION_REPO}/release-index`
let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const resetState = () => {
  for (const k of Object.keys(store)) delete store[k]
  x.settings.value = { releaseIndexUrl: '', extensionsNew: {} }
  x.errors.length = 0
  x.toasts.length = 0
  x.fetched.length = 0
  x.workersSpawned = 0
  x.netStatus = 'online'
}

await ok('pure helpers identify anime-index repo, detect already-installed sources, and respect seeded markers', () => {
  assert.equal(ANIME_INDEX_EXTENSION_REPO, 'gh:AitsukiNakuru67/shiru-extensions')
  assert.deepEqual([...DEFAULT_EXTENSION_SOURCES], [ANIME_INDEX_EXTENSION_REPO])

  const fresh = pendingDefaultSources({ extensionSources: {}, seededSources: undefined })
  assert.deepEqual(fresh.toSeed, [ANIME_INDEX_EXTENSION_REPO])
  assert.deepEqual(fresh.alreadyPresent, [])

  const removed = pendingDefaultSources({ extensionSources: {}, seededSources: [ANIME_INDEX_EXTENSION_REPO] })
  assert.deepEqual(removed.toSeed, [])

  const existing = { [EXT_KEY]: { id: 'release-index', update: `${ANIME_INDEX_EXTENSION_REPO}/` } }
  assert.equal(hasExtensionFromSource(existing, ANIME_INDEX_EXTENSION_REPO), true)
  const manual = pendingDefaultSources({ extensionSources: existing, seededSources: undefined })
  assert.deepEqual(manual.toSeed, [])
  assert.deepEqual(manual.alreadyPresent, [ANIME_INDEX_EXTENSION_REPO])
})

await ok('fresh install seeds anime-index repo disabled by default without fetching code or spawning a worker', async () => {
  resetState()
  const added = await extensionManager.seedDefaultSources()
  assert.equal(added, true)
  assert.ok(store.extensionSources?.[EXT_KEY], 'Release Matcher manifest is stored')
  assert.equal(store.extensionSources[EXT_KEY].update, ANIME_INDEX_EXTENSION_REPO)
  assert.equal(x.settings.value.extensionsNew?.[EXT_KEY]?.enabled, false, 'disabled by default')
  assert.deepEqual(x.settings.value.extensionsNew?.[EXT_KEY]?.settings, { enableUsenet: true, indexUrl: '' })
  assert.deepEqual(store[SEEDED_DEFAULT_SOURCES_KEY], [ANIME_INDEX_EXTENSION_REPO])
  assert.equal(x.workersSpawned, 0, 'no worker spawned while disabled')
  assert.deepEqual(x.fetched, [RAW_MANIFEST_URL], 'only the manifest was fetched, never extension code')
  assert.deepEqual(x.errors, [], 'no error toasts')

  // Second run is a no-op.
  x.fetched.length = 0
  assert.equal(await extensionManager.seedDefaultSources(), false)
  assert.deepEqual(x.fetched, [])
})

await ok('removing the pre-added source is respected on future starts', async () => {
  await extensionManager.removeSource(ANIME_INDEX_EXTENSION_REPO)
  assert.equal(store.extensionSources?.[EXT_KEY], undefined)
  assert.equal(x.settings.value.extensionsNew?.[EXT_KEY], undefined)
  x.fetched.length = 0
  assert.equal(await extensionManager.seedDefaultSources(), false)
  assert.equal(store.extensionSources?.[EXT_KEY], undefined, 'not re-added after user removal')
  assert.deepEqual(x.fetched, [])
})

await ok('offline fresh install stays quiet and seeds automatically once back online', async () => {
  resetState()
  x.netStatus = 'offline'
  assert.equal(await extensionManager.seedDefaultSources(), false)
  assert.equal(store.extensionSources?.[EXT_KEY], undefined)
  assert.equal(store[SEEDED_DEFAULT_SOURCES_KEY], undefined, 'not marked seeded while offline')
  assert.deepEqual(x.errors, [], 'no error toast while offline')

  status.value = 'online'
  const deadline = Date.now() + 2000
  while (!store.extensionSources?.[EXT_KEY] && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.ok(store.extensionSources?.[EXT_KEY], 'seeded automatically after reconnect')
  assert.equal(x.settings.value.extensionsNew?.[EXT_KEY]?.enabled, false, 'still disabled by default')
})

await ok('R26: no network request is made when built-in Shiru source is active', async () => {
  resetState()
  x.settings.value = { releaseIndexUrl: 'https://index.test', extensionsNew: { shiru: { enabled: true } } }
  assert.equal(await extensionManager.seedDefaultSources(), false)
  assert.deepEqual(x.fetched, [])
  assert.equal(store.extensionSources?.[EXT_KEY], undefined)
})

await ok('existing manual install keeps enabled state and custom settings untouched', async () => {
  resetState()
  store.extensionSources = { [EXT_KEY]: structuredClone(SAMPLE_MANIFEST[0]) }
  x.settings.value = {
    releaseIndexUrl: '',
    extensionsNew: { [EXT_KEY]: { enabled: true, settings: { enableUsenet: false, indexUrl: 'http://127.0.0.1:8787' } } }
  }
  assert.equal(await extensionManager.seedDefaultSources(), false)
  assert.equal(x.settings.value.extensionsNew[EXT_KEY].enabled, true)
  assert.deepEqual(x.settings.value.extensionsNew[EXT_KEY].settings, { enableUsenet: false, indexUrl: 'http://127.0.0.1:8787' })
  assert.deepEqual(store[SEEDED_DEFAULT_SOURCES_KEY], [ANIME_INDEX_EXTENSION_REPO])
  assert.deepEqual(x.fetched, [])
})

await ok('wiring: App.svelte seeds defaults, util.js preserves marker on cache clear, ExtensionTab checks check.ok', () => {
  const appSrc = readFileSync(new URL('../common/App.svelte', import.meta.url), 'utf8')
  assert.match(appSrc, /extensionManager\.seedDefaultSources(?:\?\.)?\(\)/)
  const utilSrc = readFileSync(new URL('../common/modules/util.js', import.meta.url), 'utf8')
  assert.match(utilSrc, /seededDefaultSources:\s*undefined/)
  const tabSrc = readFileSync(new URL('../common/routes/settings/tabs/ExtensionTab.svelte', import.meta.url), 'utf8')
  assert.match(tabSrc, /if \(!check\.ok\)/, 'ExtensionTab checks canEnableSource().ok instead of undefined .allowed')
  assert.doesNotMatch(tabSrc, /!check\.allowed/)
})

console.log(`default-extension-sources selftest: ${passed} passed`)
process.exit(0)
