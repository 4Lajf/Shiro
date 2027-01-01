// New-show announcements (common/modules/anime/animeschedule.js findNewNotifications) check dubs, then subs, then hentai. When
// the dub schedule had nothing new, the check stopped there and new subbed shows were never announced; the original app's
// 6af60103 ("missed series announcements") turned that stop into "go on with the next kind". This loads the real module with
// its neighbours replaced: no new dub show, one new sub show; the sub show must be announced.
// Also the feeds behind it: a start without a connection leaves no feed broken once it is back, and a feed is read once per version.
// And the notices of new episodes: they come whichever row Home shows, once each, and an update tells no old ones.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/announce-each-type-selftest.mjs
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
  getMedia: () => null, requestMedia: async (id) => ({ id, relations: { edges: globalThis.__related || [] } })
}, { get: (target, key) => key in target ? target[key] : () => undefined })
export default cache`),
  '@/modules/providers/anilist/anilist.js': mod(`export const anilistClient = { searchAllIDS: async () => ({}), title: (m) => m?.title?.romaji || 'show' }`),
  '@/modules/anime/animedubs.js': mod(`export const malDubs = {}`),
  '@/modules/anime/anime.js': mod(`export const handlePlay = () => {}; export const getEpisodeMetadataForMedia = async () => null; export const isSubbedProgress = () => false; export const dueDateOf = () => null`),
  '@/modules/notification/manager.js': mod(`export const queued = []; export const queueNotification = (n) => { queued.push(n) }`),
  '@/modules/sections.js': mod(`export const hasNextPage = { value: false }; export const updateSections = (...args) => globalThis.__updateSections?.(...args)`),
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

  // "Only my list" with a MyAnimeList list: the related shows are compared by their MyAnimeList ids.
  const { default: Helper } = await import('@/modules/providers/helper.js')
  Object.assign(Helper, { isAniAuth: () => false, hasList: () => true, requireUserListBuckets: () => [{ node: { id: 500, my_list_status: { status: 'COMPLETED' } } }] })
  settings.value = { ...settings.value, dubAnnounce: 'none', subAnnounce: 'following' }
  for (const [id, related, told] of [[31, { id: 7, idMal: 500 }, [31]], [32, { id: 500, idMal: 8 }, []]]) {
    queued.length = 0
    globalThis.__related = [{ node: related }]
    animeSchedule.dubAiringLists = list([])
    animeSchedule.subAiringLists = list([show(id)])
    await animeSchedule.findNewNotifications()
    assert.deepEqual(queued.map((n) => n.id), told)
  }
  console.log('  ok announcements: each kind is checked even when the one before had nothing new')

  // New episodes, with no row of Home drawn at all.
  {
    const { cache, caches } = await import('@/modules/cache.js')
    const { malDubs } = await import('@/modules/anime/animedubs.js')
    const { anilistClient } = await import('@/modules/providers/anilist/anilist.js')
    const { SUPPORTS } = await import('@/modules/support.js')
    const start = Math.floor(Date.now() / 1000)
    const note = (key, value) => cache.setEntry(caches.NOTIFICATIONS, key, value)
    const held = (key) => cache.getEntry(caches.NOTIFICATIONS, key)
    const row = (id, aired, hoursAgo) => { const at = new Date((start - hoursAgo * 3600) * 1000).toISOString(); return { id, idMal: id, format: 'TV', episode: { aired, airedAt: at, addedAt: at } } }
    const asked = []
    let answers = true
    anilistClient.searchAllIDS = async ({ id }) => { asked.push(...id); return answers ? { data: { Page: { media: id.map((one) => ({ id: one, idMal: one, format: 'TV', status: 'RELEASING', title: { romaji: `show ${one}` }, mediaListEntry: { status: 'CURRENT' } })) } } } : { data: { Page: { media: [] } }, errors: [{}] } }
    malDubs.isDubMedia = async ({ idMal }) => idMal >= 100
    malDubs.dubLists = { value: Promise.resolve({ dubbed: [], incomplete: [] }) }
    const begin = (o, marks = {}) => {
      settings.value = { ...settings.value, subAnnounce: 'none', dubAnnounce: 'none', releasesNotify: ['CURRENT'], preferDubs: false, homeSections: [['Subbed Releases', 'N/A', []], ['Dubbed Releases', 'N/A', []]], ...o }
      for (const type of ['Sub', 'Dub']) { note(`last${type}`, marks[type] ?? 0); note(`told${type}`, null); note(`checked${type}`, undefined) }
    }
    const check = async (sub, dub = []) => {
      animeSchedule.subAiredLists = list(sub)
      animeSchedule.dubAiredLists = list(dub)
      queued.length = asked.length = 0
      await animeSchedule.checkReleases()
      return queued.map((n) => `${n.id}:${n.episode}${n.dub ? ' dub' : ''}`).sort()
    }

    // A viewer who prefers dubs: a show without one is told from the sub feed, which Home does not show then. Its mark is months old.
    begin({ preferDubs: true }, { Sub: start - 90 * 86400, Dub: start - 90 * 86400 })
    const old = [row(50, 1, 24 * 9), row(51, 1, 24 * 2)]
    assert.deepEqual(await check([row(52, 3, 2), row(150, 3, 2), ...old], [row(150, 2, 3)]), ['150:2 dub', '52:3'], 'the last day only, and the dubbed show as a dub')
    assert.deepEqual(await check([row(52, 3, 2), row(150, 3, 2), ...old], [row(150, 2, 3)]), [], 'told once')
    assert.deepEqual(asked, [])
    assert.deepEqual(await check([row(53, 1, 0), row(52, 3, 2), ...old]), ['53:1'])
    // AniList does not answer: the episode stays new.
    answers = false
    assert.deepEqual(await check([row(54, 1, 0), row(53, 1, 0)]), [])
    answers = true
    assert.deepEqual(await check([row(54, 1, 0), row(53, 1, 0)]), ['54:1'])
    // Nor is anything settled while it is not known which shows have a dub.
    malDubs.dubLists.value = Promise.resolve([])
    assert.deepEqual(await check([row(55, 1, 0)]), [])
    malDubs.dubLists.value = Promise.resolve({ dubbed: [], incomplete: [] })
    assert.deepEqual(await check([row(55, 1, 0)]), ['55:1'])

    // A phone or TV nobody looks at asks for nothing, and tells it later.
    globalThis.document = Object.assign(globalThis.document || {}, { hidden: true })
    const { isAndroid } = SUPPORTS
    SUPPORTS.isAndroid = true
    assert.deepEqual([await check([row(56, 1, 0)]), asked.length], [[], 0])
    globalThis.document.hidden = false
    assert.deepEqual(await check([row(56, 1, 0)]), ['56:1'])
    SUPPORTS.isAndroid = isAndroid

    // A viewer who does not prefer dubs: the first look tells nothing, a dub's new episodes never, but announcements of dubs come.
    begin({ dubAnnounce: 'all' })
    note('untoldDubs', [60, 61])
    assert.deepEqual([await check([row(70, 1, 1)], [row(170, 1, 1)]), asked.length], [[], 0])
    assert.deepEqual(held('untoldDubs'), [], 'not every dub announced before, at once')
    assert.deepEqual([await check([row(70, 1, 1)], [row(171, 1, 0)]), asked.length], [[], 0])
    queued.length = 0
    animeSchedule.subAiringLists = list([])
    animeSchedule.dubAiringLists = list([show(62)])
    await animeSchedule.findNewNotifications()
    assert.deepEqual(queued.map((n) => n.id), [62])

    // A long-unseen feed tells only its last day, also the one Home's choice is on; who was away for a week gets all of it.
    const week = [row(90, 1, 2), row(91, 1, 24 * 3), row(92, 1, 24 * 6)]
    begin({}, { Sub: start - 90 * 86400 })
    assert.deepEqual(await check(week), ['90:1'])
    assert.deepEqual(await check(week), [])
    begin({}, { Sub: start - 7 * 86400 })
    assert.deepEqual(await check(week), ['90:1', '91:1', '92:1'])

    // A row that is drawn goes by the same rule as the check without one.
    const draw = async (type, feed) => {
      animeSchedule[`${type.toLowerCase()}AiredLists`] = list(feed)
      animeSchedule[`${type.toLowerCase()}AiredListsCache`] = { value: {} }
      queued.length = 0
      await animeSchedule._getMediaForRSS(1, 50, type, true)
      return queued.map((n) => `${n.id}:${n.episode}${n.dub ? ' dub' : ''}`).sort()
    }
    begin({}, { Sub: start - 90 * 86400, Dub: start - 7 * 86400 })
    assert.deepEqual([await draw('Sub', week), await draw('Dub', [row(190, 1, 2)])], [['90:1'], []])
    begin({ preferDubs: true }, { Dub: start - 7 * 86400 })
    assert.deepEqual(await draw('Dub', [row(190, 1, 2)]), ['190:1 dub'])
    begin({ homeSections: [['Dubbed Releases', 'N/A', []]] }, { Dub: start - 7 * 86400 })
    assert.deepEqual(await check([], [row(190, 1, 2), row(191, 1, 24 * 6)]), ['190:1 dub', '191:1 dub'], 'only the row of dubs on Home')

    // A delayed dub is told whichever audio is chosen.
    begin({}, { Dub: start - 86400 })
    note('delayedDubs', [])
    queued.length = 0
    const inDays = (days) => new Date((start + days * 86400) * 1000).toISOString()
    cache.getMedia = (id) => ({ id })
    const { requestMedia } = cache
    cache.requestMedia = async (id) => ({ id, mediaListEntry: { status: 'CURRENT' } })
    animeSchedule.dubAiringLists = list([{ episodeNumber: 4, delayedFrom: inDays(-1), delayedUntil: inDays(6), media: { media: { id: 195, format: 'TV', title: { romaji: 'show 195' } } } }])
    await animeSchedule.findNewDelayedEpisodes()
    assert.deepEqual(queued.map((n) => [n.id, n.episode, n.delayed]), [[195, 4, true]])
    Object.assign(cache, { requestMedia, getMedia: () => null })

    // No such notices wanted: nothing is asked for, and turning them on later tells no old ones.
    begin({ releasesNotify: [] }, { Sub: start - 90 * 86400 })
    assert.deepEqual([await check([row(80, 1, 1)]), asked.length], [[], 0])
    settings.value = { ...settings.value, releasesNotify: ['CURRENT'] }
    assert.deepEqual(await check([row(80, 1, 1)]), [])
    assert.deepEqual(await check([row(81, 1, 0), row(80, 1, 1)]), ['81:1'])
    settings.value = { ...settings.value, releasesNotify: [] }
    console.log('  ok new episodes: told once whichever row Home shows, no old ones, and nothing asked for without need')
  }

  // The app starts with no connection and nothing stored: all four lists fail. Each check after that is the app's own timer, run by hand.
  const realNow = Date.now
  let skew = 0
  Date.now = () => realNow() + skew
  const realTimeout = globalThis.setTimeout
  let check = null
  globalThis.setTimeout = (fn, ...rest) => {
    if (fn?.name === 'checkManifestAndFeeds') { check = fn; return { unref () {} } }
    return realTimeout(fn, ...rest)
  }
  const site = { up: false, refuses: null, asked: [], files: {} }
  const stamp = (v) => ({ schedule: v, episodes: v })
  const publish = (v, content = v) => {
    site.files['last-updated'] = { subbed: stamp(v), dubbed: stamp(v), hentai: stamp('h1') }
    for (const kind of ['sub', 'dub']) {
      site.files[`${kind}-schedule`] = [{ id: 1, v: content, kind }]
      site.files[`${kind}-episode-feed`] = [{ id: 2, v: content, kind }]
    }
  }
  globalThis.fetch = async (url) => {
    const name = String(url).split('/').pop().replace('.json', '')
    if (!site.up) throw new Error('offline')
    site.asked.push(name)
    return name === site.refuses ? { ok: false, status: 503 } : { ok: true, status: 200, json: async () => structuredClone(site.files[name]) }
  }
  const { animeSchedule: schedule, feedOrNull } = await import('../common/modules/anime/animeschedule.js?start=offline')
  // As sections.js does for its two feed rows.
  const updateRows = async (titles, manifest) => {
    for (const [title, type] of [['Subbed Releases', 'Sub'], ['Dubbed Releases', 'Dub']]) if (titles.includes(title)) await schedule.feedChanged(type, false, true, manifest).catch(() => {})
  }
  let rows = [] // the check does not wait for its rows; the test does
  globalThis.__updateSections = (...args) => { rows.push(updateRows(...args)) }
  const names = ['subAiringLists', 'dubAiringLists', 'subAiredLists', 'dubAiredLists']
  const held = async () => Promise.all(names.map(async (name) => (await feedOrNull(schedule[name]))?.[0]?.v ?? null))
  const nextCheck = async () => {
    skew += 5 * 60_000
    site.asked.length = 0
    await check()
    await Promise.all(rows.splice(0))
    return site.asked.filter((name) => name !== 'last-updated').sort()
  }
  assert.deepEqual(await held(), [null, null, null, null])
  publish('v1')
  site.up = true
  site.refuses = 'dub-schedule'
  await nextCheck()
  assert.deepEqual(await held(), ['v1', null, 'v1', 'v1'], 'every feed that answers takes the place of the failed one')
  site.refuses = null
  assert.deepEqual(await nextCheck(), ['dub-schedule'], 'only the one still missing is asked for again')
  assert.deepEqual(await held(), ['v1', 'v1', 'v1', 'v1'])
  assert.deepEqual(await nextCheck(), [], 'nothing new: nothing is downloaded')
  assert.equal((await schedule.lastUpdated.value).hentai, undefined, 'a feed that was not read is not noted as seen')
  publish('v2')
  assert.equal((await nextCheck()).length, 4)
  assert.deepEqual(await held(), ['v2', 'v2', 'v2', 'v2'])
  assert.deepEqual(await nextCheck(), [])
  publish('v3', 'v2')
  await nextCheck()
  assert.deepEqual(await nextCheck(), [], 'a new version with the same content is read once too')
  Date.now = realNow
  globalThis.setTimeout = realTimeout
  console.log('  ok feeds: one that failed at the start comes back at the next check, and each version is read once')
  console.log('announce-each-type selftest: 3 passed')
  clearTimeout(watchdog)
  process.exit(0)
} catch (error) {
  console.error(error)
  process.exit(1)
}
