// A stand for tests that go through the real common/modules/torrent.js stage() and common/modules/downloadFolder.js: the
// engine, the settings store and the rest of the app around them are stood in for. Not a test itself; used by
// scripts/stage-asked-by-selftest.mjs and scripts/folder-ask-automatic-selftest.mjs.
import assert from 'node:assert/strict'
import { register } from 'node:module'

const watchdog = setTimeout(() => { console.error('stage-stand: the test hung'); process.exit(3) }, 60_000)
const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const store = 'const store = (initial) => { let value = initial; const subs = new Set(); return { get value () { return value }, set value (next) { value = next; for (const fn of subs) fn(value) }, set (next) { this.value = next }, update (fn) { this.value = fn(value) }, subscribe (fn) { subs.add(fn); fn(value); return () => subs.delete(fn) } } }\n'
const stubs = {
  '/common/components/MediaHandler.svelte': stub(store + 'export const files = store([]); export const nowPlaying = store({})'),
  '/common/modules/navigation.js': stub('export const page = globalThis.__page'),
  '/common/modules/settings.js': stub('export const settings = globalThis.__settings; export const debugStore = { subscribe (fn) { fn(""); return () => {} } }'),
  '/common/modules/cache.js': stub('export const cache = {}; export const caches = {}'),
  '/common/modules/support.js': stub('export const SUPPORTS = { isAndroid: false }'),
  '/common/modules/networking.js': stub(store + "export const status = store('online')"),
  '/common/modules/linkDownload.js': stub('export const askLinkDownload = async () => {}; export const ownDownload = () => false; export const linkedMagnet = (t) => { const m = typeof t === "string" ? t.match(/xt=urn:btih:([a-f0-9]{40})/i) : null; return m ? { magnet: t.trim(), hash: m[1].toLowerCase(), name: "" } : null }'),
  '/common/modules/linkQuestion.js': stub('export const showLinkQuestion = async () => {}'),
  '/common/modules/errorDetails.js': stub('export const errorDetailsOn = () => false'),
  '/common/modules/lib/clipboard.js': stub('export default { addEventListener () {} }'),
  '/common/modules/anime/animehash.js': stub('export const clearSeasonalRuntimeProofs = () => {}, replaceSeasonalFileMappings = () => {}, setHash = () => {}, provenFileHash = (...a) => globalThis.__provenFile?.(...a) ?? null'),
  '/common/modules/bridge.js': stub('export const TORRENT = globalThis.__engine; export const ELECTRON = {}; export const ANDROID = {}; export const COMMON = { defaultDownloadFolder: async () => "T:/tmp/webtorrent", pickFolder: async () => globalThis.__pick() }'),
  '/common/modules/servedChoice.js': stub('export const servedChoiceOf = async () => null; export const withServed = (search) => search')
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
const sonner = ${JSON.stringify(stub('export const toast = Object.assign(() => {}, { error () {}, warning () {}, info () {}, success () {}, dismiss () {} })'))}
export async function resolve (specifier, context, next) {
  if (specifier === 'svelte-sonner') return { shortCircuit: true, url: sonner }
  // The app's own alias first: the shared test hooks stand some of these modules in themselves.
  if (specifier.startsWith('@/') && stubs['/common/' + specifier.slice(2)]) return { shortCircuit: true, url: stubs['/common/' + specifier.slice(2)] }
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

// The app's settings, as a store. A fresh install: no folder chosen, the question never answered.
const makeStore = (initial) => {
  let value = initial
  const subs = new Set()
  return { get value () { return value }, set value (next) { value = next; for (const fn of subs) fn(value) }, subscribe (fn) { subs.add(fn); fn(value); return () => subs.delete(fn) } }
}
const fresh = { torrentPathNew: '', downloadFolderAsked: false, toasts: [], seasonal: {} }
globalThis.__settings = makeStore({ ...fresh })
// The app's page: a test moves it (the player, another screen).
const page = globalThis.__page = Object.assign(makeStore('home'), { PLAYER: 'player', WATCH_TOGETHER: 'watchtogether', navigateTo (to) { this.value = to } })
// The engine: every download handed to it is noted.
const sent = []
const noop = () => {}
globalThis.__engine = new Proxy({ portRequest: async () => {}, stage: (...args) => { sent.push(args) } }, { get: (target, name) => target[name] || noop })
globalThis.__pick = async () => ({ path: 'D:/Anime' })

const torrent = await import('../common/modules/torrent.js')
const folder = await import('../common/modules/downloadFolder.js')
const settle = () => new Promise((resolve) => setTimeout(resolve, 30))
for (let i = 0; i < 200 && !torrent.torrentPortReady.value; i++) await settle()
assert.equal(torrent.torrentPortReady.value, true, 'the stood-in engine is connected')

const MAGNET = (n) => `magnet:?xt=urn:btih:${String(n).repeat(40).slice(0, 40)}`
const search = { media: { id: 7 }, episode: 3 }

/** Replace the app's settings (a fresh install's, plus what is given). */
const setSettings = (changes = {}) => { globalThis.__settings.value = { ...fresh, ...changes } }

export { torrent, folder, sent, settle, MAGNET, search, fresh, setSettings, page, watchdog }
