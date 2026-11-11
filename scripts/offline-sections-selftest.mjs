// Home's release rows (common/modules/sections.js updateSections) when the app goes offline while a schedule feed is being read:
// nothing may go uncaught. Seen 2026-11-10 in the app check: one uncaught "AbortedOffline: Failed to fetch: client is offline" in
// the window. When the schedule's manifest cannot be read (offline) on a profile with no stored manifest, the schedule asks for
// every release feed (animeschedule.js checkManifestAndFeeds: force); a feed read the app aborts on going offline makes
// feedChanged reject, and updateSections handed that rejection to a `.then` with no `.catch` (its try/catch only sees what is
// thrown at once). This loads the real sections.js with the schedule module replaced by one whose feed read fails that way.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/offline-sections-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const schedule = 'data:text/javascript,' + encodeURIComponent(`
export const feedOrNull = async () => null
// A store as simple-store-svelte's writable reads (a data: module cannot import a package by name).
const list = () => { let v = Promise.resolve(null); const subs = new Set(); return { get value () { return v }, set value (n) { v = n; for (const f of subs) f(v) }, subscribe (f) { subs.add(f); f(v); return () => subs.delete(f) } } }
export const animeSchedule = {
  asked: [],
  async feedChanged (type) { this.asked.push(type); throw new DOMException('Failed to fetch: client is offline', 'AbortedOffline') },
  subAiringLists: list(), dubAiringLists: list(), hentaiAiringLists: list(),
  subAiredLists: list(), dubAiredLists: list(), hentaiAiredLists: list()
}`)
// cache.js needs IndexedDB: an in-memory stand-in with nothing stored (a fresh profile, where the failure showed).
const cacheStub = 'data:text/javascript,' + encodeURIComponent(`
export const caches = new Proxy({}, { get: (_, key) => ({ key: String(key).toLowerCase() }) })
const store = new Map()
const id = (c, k) => (c?.key ?? c) + ':' + k
export const cache = new Proxy({
  getEntry: (c, k) => store.get(id(c, k)),
  setEntry: (c, k, v) => { store.set(id(c, k), typeof v === 'function' ? v(store.get(id(c, k))) : v) },
  peekEntry: () => null,
  cachedEntry: async () => null,
  cacheEntry: async () => {},
  getMedia: () => null,
  requestMedia: async () => null
}, { get: (target, key) => key in target ? target[key] : () => undefined })
const box = (value) => { let v = value; const subs = new Set(); return { get value () { return v }, set value (n) { v = n; for (const f of subs) f(v) }, subscribe (f) { subs.add(f); f(v); return () => subs.delete(f) }, set (n) { this.value = n }, update (f) { this.value = f(v) } } }
export const mediaCache = box({})
export const cacheReady = Promise.resolve()
export const migrationStatus = box(null)
export const mapStatus = (s) => s
export const fromCache = () => null
export default cache`)
register('data:text/javascript,' + encodeURIComponent(`export async function resolve (specifier, context, next) {
  if (specifier === '@/modules/anime/animeschedule.js') return { shortCircuit: true, url: ${JSON.stringify(schedule)} }
  if (specifier === '@/modules/cache.js') return { shortCircuit: true, url: ${JSON.stringify(cacheStub)} }
  return next(specifier, context)
}`))
globalThis.addEventListener ??= () => {}

const uncaught = []
process.on('unhandledRejection', (error) => { uncaught.push(error) })

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }

try {
  // The test hooks' settings stand-in (scripts/settings-stub.mjs) with the app's own defaults: Home's rows come from them.
  const { defaults } = await import('../common/modules/util.js')
  const { settings } = await import('@/modules/settings.js')
  // homeSections is not among util.js defaults; settings.js builds it at start. The two release rows are what this test needs.
  settings.value = {
    ...structuredClone(defaults),
    ...settings.value,
    rssFeedsNew: [],
    customSections: [],
    homeSections: [['Subbed Releases', 'N/A', ['TV', 'MOVIE', 'OVA', 'ONA']], ['Dubbed Releases', 'N/A', ['TV', 'MOVIE', 'OVA', 'ONA']]]
  }
  const { updateSections, manager } = await import('../common/modules/sections.js')
  const { animeSchedule } = await import('@/modules/anime/animeschedule.js')

  await ok('a release feed that fails because the app went offline leaves nothing uncaught', async () => {
    const releaseRows = manager.sections.filter((section) => section.isSchedule)
    assert.ok(releaseRows.length >= 2, `Home has its release rows (${manager.sections.map((s) => s.title).join(', ')})`)
    updateSections(['Subbed Releases', 'Dubbed Releases'], { force: true, changed: true })
    // Every rejection of the feed reads has settled by the end of these turns.
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(animeSchedule.asked.sort(), ['Dub', 'Sub'], 'both release rows asked for their feed')
    assert.deepEqual(uncaught.map((error) => `${error?.name}: ${error?.message}`), [], 'nothing uncaught')
  })

  console.log(`offline-sections selftest: ${passed} passed`)
  process.exit(0)
} catch (error) {
  console.error(error)
  process.exit(1)
}
