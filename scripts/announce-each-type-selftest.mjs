// New-show announcements (common/modules/anime/animeschedule.js findNewNotifications) check dubs, then subs, then hentai. When
// the dub schedule had nothing new, the check stopped there and new subbed shows were never announced; the original app's
// 6af60103 ("missed series announcements") turned that stop into "go on with the next kind". This loads the real module with
// its neighbours replaced: no new dub show, one new sub show; the sub show must be announced.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/announce-each-type-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const watchdog = setTimeout(() => { console.error('announce-each-type-selftest: hung'); process.exit(3) }, 30_000)

const mod = (src) => 'data:text/javascript,' + encodeURIComponent(src)
const stubs = {
  '@/modules/cache.js': mod(`
export const caches = new Proxy({}, { get: (_, key) => ({ key: String(key).toLowerCase() }) })
const store = new Map([['notifications:lastSub', 1], ['notifications:lastDub', 1]])
const id = (c, k) => (c?.key ?? c) + ':' + k
export const cache = new Proxy({
  getEntry: (c, k) => store.has(id(c, k)) ? store.get(id(c, k)) : [],
  setEntry: (c, k, v) => { store.set(id(c, k), typeof v === 'function' ? v(store.get(id(c, k)) ?? []) : v) },
  getMedia: () => null, requestMedia: async (id) => ({ id, relations: { edges: [] } })
}, { get: (target, key) => key in target ? target[key] : () => undefined })
export default cache`),
  '@/modules/providers/anilist/anilist.js': mod(`export const anilistClient = { searchAllIDS: async () => ({}), title: (m) => m?.title?.romaji || 'show' }`),
  '@/modules/anime/animedubs.js': mod(`export const malDubs = {}`),
  '@/modules/anime/anime.js': mod(`export const handlePlay = () => {}; export const getEpisodeMetadataForMedia = async () => null; export const isSubbedProgress = () => false; export const dueDateOf = () => null`),
  '@/modules/notification/manager.js': mod(`export const queued = []; export const queueNotification = (n) => { queued.push(n) }`),
  '@/modules/sections.js': mod(`export const hasNextPage = { value: false }; export const updateSections = () => {}`),
  '@/modules/networking.js': mod(`export const printError = () => {}`),
  '@/modules/providers/helper.js': mod(`export default { getClient: () => ({ userLists: { value: Promise.resolve(null) } }), isAuthorized: () => false, isAniAuth: () => true, requireUserListBuckets: () => [], statusMap: (s) => s }`)
}
register(mod(`const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  if (stubs[specifier]) return { shortCircuit: true, url: stubs[specifier] }
  return next(specifier, context)
}`))
globalThis.addEventListener ??= () => {}

const list = (v) => ({ value: Promise.resolve(v) })
const show = (id) => ({ id, unaired: true, format: 'TV', genres: [], title: { romaji: `show ${id}` }, airingSchedule: { nodes: [{ airingAt: 2_000_000_000 }] } })

try {
  const { settings } = await import('@/modules/settings.js')
  settings.value = { ...settings.value, adult: 'none', dubAnnounce: 'all', subAnnounce: 'all', hentaiAnnounce: 'none' }
  const { animeSchedule } = await import('../common/modules/anime/animeschedule.js')
  const { queued } = await import('@/modules/notification/manager.js')
  animeSchedule.dubAiringLists = list([])
  animeSchedule.subAiringLists = list([show(11)])
  await animeSchedule.findNewNotifications()
  assert.deepEqual(queued.map((n) => n.id), [11], 'the new subbed show is announced although no dub show was new')

  queued.length = 0
  animeSchedule.dubAiringLists = list([show(21)])
  animeSchedule.subAiringLists = list([show(22)])
  await animeSchedule.findNewNotifications()
  assert.deepEqual(queued.map((n) => n.id).sort(), [21, 22], 'with both new, both are announced (as before)')
  console.log('  ok announcements: each kind is checked even when the one before had nothing new')
  console.log('announce-each-type selftest: 1 passed')
  clearTimeout(watchdog)
  process.exit(0)
} catch (error) {
  console.error(error)
  process.exit(1)
}
