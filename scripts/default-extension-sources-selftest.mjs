// Optional anime-source extension lifecycle (never shipped or enabled by default):
//   - pure helpers in common/modules/extensions/defaultSources.js (`shouldPromptDefaultExtension`,
//     `noExtensionSearchState`, `hasExtensionFromSource`, `keysForExtensionSource`, `pendingDefaultSources`);
//   - real extensionManager lifecycle: zero background/reconnect auto-seeding, explicit opt-in
//     `installDefaultExtension()` adds and enables the extension, respects offline & R26 conflict;
//   - App.svelte, ExtensionTab.svelte, ReleaseSearch.svelte, ErrorCard.svelte, and handler.js wiring:
//     no auto-seeding, post-login prompt mounted, logged-out search tells user they need an extension
//     without directly pointing them to it.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/default-extension-sources-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { register } from 'node:module'
import {
  ANIME_INDEX_EXTENSION_REPO,
  DEFAULT_EXTENSION_SOURCES,
  SEEDED_DEFAULT_SOURCES_KEY,
  hasExtensionFromSource,
  keysForExtensionSource,
  pendingDefaultSources,
  shouldPromptDefaultExtension,
  noExtensionSearchState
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
  '@/modules/remoteServer/client.js': stub('export const remoteHostIndexUrl = { value: "" }'),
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

const RAW_MANIFEST_URL = 'https://raw.githubusercontent.com/shiro-extensions/shiro-extensions/HEAD/index.json'
const RAW_CODE_URL = 'https://raw.githubusercontent.com/shiro-extensions/shiro-extensions/HEAD/sources/release-index.js'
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
  if (s === RAW_CODE_URL || s.includes('release-index.js')) return new Response('export default class {}', { status: 200 })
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

await ok('pure helpers: source matching and post-login prompt gating', () => {
  assert.equal(ANIME_INDEX_EXTENSION_REPO, 'gh:shiro-extensions/shiro-extensions')
  assert.deepEqual([...DEFAULT_EXTENSION_SOURCES], [ANIME_INDEX_EXTENSION_REPO])

  const existing = { [EXT_KEY]: { id: 'release-index', update: `${ANIME_INDEX_EXTENSION_REPO}/` } }
  assert.equal(hasExtensionFromSource(existing, ANIME_INDEX_EXTENSION_REPO), true)
  assert.deepEqual(keysForExtensionSource(existing, ANIME_INDEX_EXTENSION_REPO), [EXT_KEY])

  // Never shown while logged out.
  assert.equal(shouldPromptDefaultExtension({ isLoggedIn: false, extensionSources: {} }), false)
  // Shown after first login when extension is not yet installed.
  assert.equal(shouldPromptDefaultExtension({ isLoggedIn: true, extensionSources: {} }), true)
  // Suppressed while first-launch setup is open, offline, R26 custom source active, or dismissed this session.
  assert.equal(shouldPromptDefaultExtension({ isLoggedIn: true, extensionSources: {}, firstLaunchOpen: true }), false)
  assert.equal(shouldPromptDefaultExtension({ isLoggedIn: true, extensionSources: {}, offline: true }), false)
  assert.equal(shouldPromptDefaultExtension({ isLoggedIn: true, extensionSources: {}, shiroSourceActive: true }), false)
  assert.equal(shouldPromptDefaultExtension({ isLoggedIn: true, extensionSources: {}, dismissedThisSession: true }), false)
  // Shown again on next session/login if still not installed (dismissedThisSession resets per session).
  assert.equal(shouldPromptDefaultExtension({ isLoggedIn: true, extensionSources: {}, dismissedThisSession: false }), true)
  // Never shown once the extension is installed.
  assert.equal(shouldPromptDefaultExtension({ isLoggedIn: true, extensionSources: existing }), false)

  const fresh = pendingDefaultSources({ extensionSources: {}, seededSources: undefined })
  assert.deepEqual(fresh.toSeed, [ANIME_INDEX_EXTENSION_REPO])
  const removed = pendingDefaultSources({ extensionSources: {}, seededSources: [ANIME_INDEX_EXTENSION_REPO] })
  assert.deepEqual(removed.toSeed, [])
})

await ok('pure helper: logged-out search tells user they need an extension without pointing them to it', () => {
  const loggedOut = noExtensionSearchState({ isLoggedIn: false, hasDefaultInstalled: false, shiroSourceActive: false })
  assert.equal(loggedOut.showActions, false, 'no jump/install action buttons while logged out')
  assert.equal(loggedOut.offerDefaultInstall, false)
  const joinedOut = loggedOut.lines.join(' ')
  assert.match(joinedOut, /extension/i, 'tells user they need an extension')
  assert.doesNotMatch(joinedOut, /Settings|shir[uo]-extensions|Release Matcher|gh:|github/i, 'never points directly to the extension or Settings')

  const loggedInFresh = noExtensionSearchState({ isLoggedIn: true, hasDefaultInstalled: false, shiroSourceActive: false })
  assert.equal(loggedInFresh.showActions, true)
  assert.equal(loggedInFresh.offerDefaultInstall, true)

  const loggedInInstalled = noExtensionSearchState({ isLoggedIn: true, hasDefaultInstalled: true, shiroSourceActive: false })
  assert.equal(loggedInInstalled.showActions, true)
  assert.equal(loggedInInstalled.offerDefaultInstall, false)
})

await ok('no automatic seeding happens on startup or offline->online reconnect', async () => {
  resetState()
  status.value = 'offline'
  status.value = 'online'
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.deepEqual(x.fetched, [], 'no background fetch to default extension repo on reconnect')
  assert.equal(store.extensionSources?.[EXT_KEY], undefined, 'nothing pre-installed')
  assert.equal(x.workersSpawned, 0)
})

await ok('explicit opt-in installDefaultExtension adds and enables the extension when user accepts', async () => {
  resetState()
  const res = await extensionManager.installDefaultExtension({ enable: true })
  assert.equal(res.ok, true)
  assert.deepEqual(res.keys, [EXT_KEY])
  assert.ok(store.extensionSources?.[EXT_KEY], 'manifest stored after explicit opt-in')
  assert.equal(x.settings.value.extensionsNew?.[EXT_KEY]?.enabled, true, 'enabled when opted in')
  assert.deepEqual(x.settings.value.extensionsNew?.[EXT_KEY]?.settings, { enableUsenet: true, indexUrl: '' })
  assert.ok(x.workersSpawned >= 1, 'worker started after user opted in')
})

await ok('installDefaultExtension respects offline and R26 custom-index conflict without network calls', async () => {
  resetState()
  x.netStatus = 'offline'
  const offlineRes = await extensionManager.installDefaultExtension({ enable: true })
  assert.equal(offlineRes.ok, false)
  assert.deepEqual(x.fetched, [])
  assert.equal(store.extensionSources?.[EXT_KEY], undefined)

  resetState()
  x.settings.value = { releaseIndexUrl: 'https://index.test', extensionsNew: { shiro: { enabled: true } } }
  const conflictRes = await extensionManager.installDefaultExtension({ enable: true })
  assert.equal(conflictRes.ok, false)
  assert.deepEqual(x.fetched, [])
  assert.equal(store.extensionSources?.[EXT_KEY], undefined)
})

await ok('wiring: zero auto-seeding, post-login prompt mounted, logged-out search does not leak pointers', () => {
  const appSrc = readFileSync(new URL('../common/App.svelte', import.meta.url), 'utf8')
  assert.doesNotMatch(appSrc, /seedDefaultSources/, 'App.svelte must not auto-seed extensions on startup')
  assert.match(appSrc, /<ExtensionPromptModal\s*\/>/, 'App.svelte mounts post-login ExtensionPromptModal')

  const tabSrc = readFileSync(new URL('../common/routes/settings/tabs/ExtensionTab.svelte', import.meta.url), 'utf8')
  assert.doesNotMatch(tabSrc, /seedDefaultSources/, 'ExtensionTab.svelte must not auto-seed extensions on mount')
  assert.match(tabSrc, /if \(!check\.ok\)/, 'ExtensionTab checks canEnableSource().ok instead of undefined .allowed')
  assert.doesNotMatch(tabSrc, /!check\.allowed/)

  const searchSrc = readFileSync(new URL('../common/modals/torrent/components/ReleaseSearch.svelte', import.meta.url), 'utf8')
  assert.match(searchSrc, /noExtensionSearchState/, 'ReleaseSearch delegates no-extension state to noExtensionSearchState')
  assert.match(searchSrc, /isAuthorized\(\)/, 'ReleaseSearch gates extension pointers on login state')

  const errorCardSrc = readFileSync(new URL('../common/components/cards/ErrorCard.svelte', import.meta.url), 'utf8')
  assert.match(errorCardSrc, /isAuthorized\(\)/)
  assert.doesNotMatch(errorCardSrc, /Settings → Extensions/, 'ErrorCard never hardcodes a direct Settings -> Extensions pointer')

  const handlerSrc = readFileSync(new URL('../common/modules/extensions/handler.js', import.meta.url), 'utf8')
  assert.doesNotMatch(handlerSrc, /Add sources in settings/i, 'handler.js fallback does not directly point to settings')

  const utilSrc = readFileSync(new URL('../common/modules/util.js', import.meta.url), 'utf8')
  assert.match(utilSrc, /seededDefaultSources:\s*undefined/)
})

console.log(`default-extension-sources selftest: ${passed} passed`)
process.exit(0)
