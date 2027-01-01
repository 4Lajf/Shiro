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
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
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
  '/common/modules/util.js': stub('export const getRandomInt = () => 7; export const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); export const isValidNumber = Number.isFinite; export const createDeferred = () => { let resolve; const promise = new Promise((r) => { resolve = r }); return { promise, resolve } }'),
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
  // What the extension results' handler (handler.js) reaches beside the manager.
  '/common/modules/bridge.js': stub('export const TORRENT = {}'),
  '/common/modules/providers/anilist/anilist.js': stub('export const anilistClient = {}'),
  '/common/modules/anime/anime.js': stub('export const getMediaMaxEp = () => 0'),
  '/common/modules/anime/aniIds.js': stub('export const resolveAniMappings = async () => null'),
  '/common/modules/extensions/extensionResults.js': stub('export const parseExtensionResults = async (rows) => rows'),
  '/common/modules/extensions/extensionList.js': stub('export const isStructuredListPayload = () => false; export const hashesMissingSeeders = () => []; export const hashesWithOldCounts = () => []'),
  '/common/modules/support.js': stub('export const SUPPORTS = { isAndroid: false }')
}
const bySpecifier = {
  '@/modules/settings.js': stub('export const settings = globalThis.__x.settings'),
  '@/modules/remoteServer/client.js': stub('export const remoteHostIndexUrl = { value: "" }'),
  'svelte-sonner': stub('const x = globalThis.__x; export const toast = Object.assign((title, o) => { x.toasts.push({ title, ...o }) }, { success: (title, o) => { x.toasts.push({ success: true, title, ...o }) }, error: (title, o) => { x.toasts.push({ error: true, title, ...o }) } })'),
  '@/components/MediaHandler.svelte': stub('export const checkForZero = async () => false'),
  comlink: stub('export const proxy = (fn) => fn; export const wrap = async (worker) => worker.remote')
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
      initialize: async (_key, _type, _code, { settings }) => { this.given = settings; return x.accepts && !x.accepts(settings) ? { error: 'no answer' } : { validated: true } },
      validate: async () => (x.accepts ? x.accepts(this.given) : true),
      updateSettings: async (given) => { this.given = given },
      hasBadModule: async () => false,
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

await ok('an extension whose code does not come is not said to be enabled, and can be tried again', async () => {
  extensionManager.disableExtension(EXT_KEY)
  resetState()
  const answering = globalThis.fetch
  globalThis.fetch = async (url) => { if (String(url).includes('release-index.js')) throw new TypeError('Failed to fetch'); return answering(url) }
  try {
    const res = await extensionManager.installDefaultExtension({ enable: true })
    assert.equal(res.ok, false)
    assert.ok(res.error)
    assert.deepEqual([x.errors, x.toasts], [[], []], 'the window that asked says it, nothing else does')
    assert.ok(extensionManager.inactiveWorkers.value[EXT_KEY], 'it counts as failed, not as loading')
  } finally { globalThis.fetch = answering }
  await extensionManager.validateExtension(EXT_KEY)
  assert.ok(extensionManager.activeWorkers.value[EXT_KEY], 'Retry loads it')
  assert.equal(extensionManager.inactiveWorkers.value[EXT_KEY], undefined)
})

await ok('a source that does not answer is not called a wrong address, and is said once', async () => {
  resetState()
  const answering = globalThis.fetch
  const sayOf = async (answer) => { globalThis.fetch = answer; return extensionManager.addSource('https://source.example/index.json') }
  try {
    for (const answer of [async () => new Response('', { status: 503 }), async () => { throw new TypeError('Failed to fetch') }, async () => { throw new DOMException('signal timed out', 'TimeoutError') }]) {
      assert.match(await sayOf(answer), /did not answer/)
    }
    for (const answer of [async () => new Response('', { status: 404 }), async () => new Response('<html>'), async () => new Response('{}')]) {
      assert.match(await sayOf(answer), /has no extensions/)
    }
    assert.deepEqual([x.errors, x.toasts], [[], []])
  } finally { globalThis.fetch = answering }
})

await ok('an extension that failed its check is retried with the setting the viewer corrected', async () => {
  resetState()
  x.accepts = (given) => given?.indexUrl === 'https://right.example'
  try {
    await extensionManager.installDefaultExtension({ enable: true })
    extensionManager.disableExtension(EXT_KEY)
    await extensionManager.enableExtension(EXT_KEY)
    assert.ok(extensionManager.inactiveWorkers.value[EXT_KEY], 'its check failed')
    const entry = x.settings.value.extensionsNew[EXT_KEY]
    x.settings.value = { ...x.settings.value, extensionsNew: { [EXT_KEY]: { ...entry, settings: { ...entry.settings, indexUrl: 'https://right.example' } } } }
    await extensionManager.updateExtensionSettings(EXT_KEY)
    await extensionManager.validateExtension(EXT_KEY)
    assert.ok(extensionManager.activeWorkers.value[EXT_KEY], 'Retry finds it working')
  } finally {
    delete x.accepts
  }
})

await ok('a setting corrected while its extension is still loading is used by Retry when that load fails', async () => {
  resetState()
  x.accepts = (given) => given?.indexUrl === 'https://right.example'
  try {
    await extensionManager.installDefaultExtension({ enable: true })
    extensionManager.disableExtension(EXT_KEY)
    const accepts = x.accepts
    let corrected = false
    x.accepts = (given) => {
      if (!corrected) {
        corrected = true
        const entry = x.settings.value.extensionsNew[EXT_KEY]
        x.settings.value = { ...x.settings.value, extensionsNew: { [EXT_KEY]: { ...entry, settings: { ...entry.settings, indexUrl: 'https://right.example' } } } }
        extensionManager.updateExtensionSettings(EXT_KEY)
      }
      return accepts(given)
    }
    await extensionManager.enableExtension(EXT_KEY)
    assert.ok(corrected && extensionManager.inactiveWorkers.value[EXT_KEY], 'the load that began with the old setting failed')
    await extensionManager.validateExtension(EXT_KEY)
    assert.ok(extensionManager.activeWorkers.value[EXT_KEY], 'Retry finds it working')
  } finally {
    delete x.accepts
  }
})

await ok('an extension cannot reach past the worker\'s guarded fetch to the browser\'s own', () => {
  // A worker keeps fetch on its prototype; a process of its own stands in for one, since worker.js locks down whatever it runs in.
  const code = `
    const sent = []
    const scope = Object.create(Object.prototype, { fetch: { configurable: true, writable: true, value: async (url) => { sent.push(String(url)); return new Response('') } } })
    delete globalThis.fetch
    Object.setPrototypeOf(globalThis, scope)
    Object.assign(globalThis, { self: globalThis, addEventListener () {}, removeEventListener () {}, postMessage () {} })
    const own = scope.fetch
    await import(${JSON.stringify(new URL('../common/modules/extensions/worker.js', import.meta.url).href)})
    for (let i = 0; i < 400 && globalThis.fetch === own; i++) await new Promise((resolve) => setTimeout(resolve, 10))
    const ask = (url) => scope.fetch.call(globalThis, url, { mode: 'no-cors' }).then(() => 'sent', () => 'refused')
    console.log(JSON.stringify([await ask('http://192.168.1.1/'), await ask('http://127.0.0.1:8787/'), await ask('https://site.example/'), sent.filter((url) => url.startsWith('http'))]))
    process.exit(0)`
  const run = spawnSync(process.execPath, ['--import', './scripts/shiro-node-hooks.mjs', '--experimental-default-type=module', '--input-type=module', '-e', code],
    { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', timeout: 30_000 })
  assert.equal(run.stdout.trim().split('\n').at(-1), JSON.stringify(['refused', 'refused', 'sent', ['https://site.example/']]), run.stderr)
})

await ok('extension results: a seeder count nobody could measure does not take away the one a source states', async () => {
  const { updatePeerCounts } = await import('../common/modules/extensions/handler.js')
  const { TORRENT } = await import('../common/modules/bridge.js')
  const hash = 'c'.repeat(40)
  TORRENT.scrape = async () => []
  const unknown = { hash, seeders: null, leechers: null, downloads: null }
  await updatePeerCounts([unknown])
  assert.equal(unknown.seeders, null, 'the tracker did not say')
  const [stated] = await updatePeerCounts([{ hash, seeders: 50, leechers: 2, downloads: 9 }], true)
  assert.deepEqual([stated.seeders, stated.leechers, stated.downloads], [50, 2, 9])
})

await ok('extension results: a count found for a release reaches its row, also when the source writes the hash in capitals', async () => {
  const { updatePeerCounts } = await import('../common/modules/extensions/handler.js')
  const { TORRENT } = await import('../common/modules/bridge.js')
  TORRENT.scrape = async (_, hashes) => hashes.map((hash) => ({ hash: hash.toLowerCase(), complete: 7, incomplete: 1, downloaded: 30 }))
  const row = { hash: 'AB'.repeat(20), seeders: null, leechers: null, downloads: null }
  await updatePeerCounts([row])
  assert.deepEqual([row.seeders, row.leechers, row.downloads], [7, 1, 30])
  const [later] = await updatePeerCounts([{ hash: 'ab'.repeat(20), seeders: null, leechers: null, downloads: null }], true)
  assert.equal(later.seeders, 7, 'and is known for it from then on')
})

await ok('episode by air date: an episode with no date does not stand for every other one', async () => {
  const { episodeByAirDate } = await import('../common/modules/extensions/handler.js')
  const episodes = { 1: { episodeNumber: 1 }, 2: { episodeNumber: 2, airdate: '2026-01-08' }, 3: { episodeNumber: 3, airdate: '2026-01-15' } }
  assert.equal(episodeByAirDate(new Date('2026-01-15'), episodes, 3).episodeNumber, 3)
  assert.equal(episodeByAirDate(new Date('2026-01-15'), { 1: { episodeNumber: 1 }, 2: { episodeNumber: 2 } }, 2).episodeNumber, 2, 'no dates at all: by number')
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
