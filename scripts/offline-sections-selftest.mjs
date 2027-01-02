// Home's release rows (common/modules/sections.js updateSections) when the app goes offline while a schedule feed is being read:
// nothing may go uncaught. Seen 2026-11-10 in the app check: one uncaught "AbortedOffline: Failed to fetch: client is offline" in
// the window. When the schedule's manifest cannot be read (offline) on a profile with no stored manifest, the schedule asks for
// every release feed (animeschedule.js checkManifestAndFeeds: force); a feed read the app aborts on going offline makes
// feedChanged reject, and updateSections handed that rejection to a `.then` with no `.catch` (its try/catch only sees what is
// thrown at once). This loads the real sections.js with the schedule module replaced by one whose feed read fails that way.
// Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/offline-sections-selftest.mjs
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
  if (specifier === 'svelte-sonner' && String(context.parentURL).endsWith('/openShow.js')) return { shortCircuit: true, url: 'data:text/javascript,export const toast = { error: (title, o) => globalThis.__toldWhy.push(o.description) }' }
  return next(specifier, context)
}`))
globalThis.addEventListener ??= () => {}
// The browser's reader of feeds, as far as a feed is read here: its entries and their fields.
const node = (text) => ({
  textContent: text.replace(/<[^>]*>/g, ''),
  querySelectorAll: (name) => [...text.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'g'))].map((m) => node(m[1])),
  querySelector (name) { return this.querySelectorAll(name)[0] ?? null }
})
globalThis.DOMParser ??= class { parseFromString (text) { return { ...node(text), text, documentElement: { localName: /<([a-z]+)/i.exec(text)?.[1] } } } }
globalThis.XMLSerializer ??= class { serializeToString (content) { return content.text } }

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

  // A row whose answer fails as a whole (AniList refusing, the network gone): the row makes 50 cards and draws about a dozen. Every
  // card fails with the row; the ones nothing draws were each an uncaught failure (seen 2026-11-11: 102 of 153 in one look).
  await ok('a Home row whose answer fails leaves nothing uncaught, and a card that is looked at still sees the failure', async () => {
    const { default: SectionsManager } = await import('../common/modules/sections.js')
    uncaught.length = 0
    const refused = { data: null, errors: [{ message: 'Too Many Requests.', status: 429 }] }
    const answered = SectionsManager.wrapResponse(Promise.resolve(refused), 50)
    const gone = SectionsManager.wrapResponse(Promise.reject(new TypeError('Failed to fetch')), 50)
    assert.equal(answered.length, 50)
    // The row's own line waits on the first card (ErrorCard.svelte); the other 49 are never looked at.
    await assert.rejects(answered[0].data, (e) => e?.message === 'Too Many Requests.')
    await assert.rejects(gone[0].data, /Failed to fetch/)
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(uncaught.map((error) => `${error?.name}: ${error?.message}`), [], 'nothing uncaught from 100 cards of two failed rows')
    // A card looked at later (the row scrolled) still fails, it does not turn into an empty card.
    await assert.rejects(answered[37].data, (e) => e?.message === 'Too Many Requests.')
    // A row that answers is untouched.
    const fine = SectionsManager.wrapResponse(Promise.resolve({ data: { Page: { pageInfo: { hasNextPage: false }, media: [{ id: 1 }, { id: 2 }] } } }), 3)
    assert.deepEqual(await Promise.all(fine.map((c) => c.data)), [{ id: 1 }, { id: 2 }, undefined])
  })

  await ok('a row that failed takes what is loaded anew, and keeps no row after it from being updated', async () => {
    const { updateRSS } = await import('../common/modules/sections.js')
    const { RSSManager } = await import('../common/modules/rss.js')
    const { writable } = await import('simple-store-svelte')
    const rows = manager.sections
    const getMedia = RSSManager.getMediaForRSS
    const cards = (id) => [{ type: 'small', data: Promise.resolve({ id }) }]
    const failed = () => { const data = Promise.reject(new Error('gone')); data.catch(() => {}); return [{ type: 'small', data }] }
    const row = (shown, next, extra) => ({ title: 'Continue Watching', preview: writable(shown), load: () => next, ...extra })
    const settle = async () => { for (let i = 0; i < 40; i++) await new Promise((resolve) => setImmediate(resolve)) }
    const shown = () => Promise.all(manager.sections.map(({ preview }) => preview.value[0].data.then(({ id }) => id, () => 'failed')))
    uncaught.length = 0
    try {
      manager.sections = [row(failed(), cards(1)), row(cards(2), failed()), row(cards(3), cards(4))]
      animeSchedule.dubAiredLists.value = Promise.resolve([{}]) // the schedule changed
      await settle()
      assert.deepEqual(await shown(), [1, 2, 4], 'a load that fails leaves the row as it was')
      // The same when a file was matched by hand and the viewer's feeds are read again.
      const feed = (shown, url) => row(shown, null, { isRSS: true, url })
      manager.sections = [feed(failed(), 'a'), feed(cards(2), 'b'), feed(cards(3), 'c')]
      RSSManager.getMediaForRSS = (_page, _perPage, url) => ({ a: cards(1), b: failed(), c: cards(4) })[url]
      await updateRSS()
      assert.deepEqual(await shown(), [1, 2, 4])
      assert.deepEqual(uncaught.map((error) => error?.message), [])
    } finally {
      manager.sections = rows
      RSSManager.getMediaForRSS = getMedia
    }
  })

  // The Search page scrolls on while its own last page says there is more. That was one flag for the whole app: a short Home row that
  // reloaded in the background (a list entry changed from the results) ended it.
  await ok('whether more cards follow is the answer of the load that made them, whatever a Home row loads meanwhile', async () => {
    const { default: SectionsManager } = await import('../common/modules/sections.js')
    const page = (hasNextPage, media) => Promise.resolve({ data: { Page: { pageInfo: { hasNextPage }, media } } })
    const searched = SectionsManager.wrapResponse(page(true, [{ id: 1 }]), 50)
    const row = SectionsManager.wrapResponse(page(false, [{ id: 2 }]), 50)
    await row[0].data
    assert.equal(await SectionsManager.hasMore(row), false)
    assert.equal(await SectionsManager.hasMore(searched), true)
    assert.equal(await SectionsManager.hasMore(SectionsManager.wrapResponse(Promise.reject(new Error('gone')), 2)), false, 'a failed page ends it, and throws nothing')
    // The schedule's feeds say nothing of their own: a page with something in it may be followed by another, an empty one is the end.
    const plain = (...values) => values.map((value) => ({ data: Promise.resolve(value) }))
    assert.equal(await SectionsManager.hasMore(plain({ id: 1 }, undefined)), true)
    assert.equal(await SectionsManager.hasMore(plain(undefined, undefined)), false)
    assert.equal(await SectionsManager.hasMore([]), false)
  })

  await ok('a renamed feed or section keeps its place, sort and format on Home', async () => {
    const { homeAfterRename, mendedHome, ownTitles } = await import('../common/modules/homeOwnSections.js')
    const now = {
      rssFeedsNew: [['Same', 'https://feeds.example.test/a'], ['Same', 'https://feeds.example.test/b'], ['No address', null]],
      customSections: [['Mine', ['Action'], [], [], []]],
      homeSections: [['Mine', 'SCORE_DESC', ['OVA']], ['Trending Now', 'N/A', ['TV']], ['Same 2', ['N/A'], ['N/A']], ['Same', ['N/A'], ['N/A']]]
    }
    /** The name typed letter by letter, as the field hands it over. */
    const typed = (from, list, index, names) => names.reduce((settings, name) => ({
      ...settings,
      homeSections: homeAfterRename(settings, list, index, name),
      [list]: settings[list].map((row, i) => i === index ? [name, ...row.slice(1)] : row)
    }), from)
    assert.deepEqual(typed(now, 'customSections', 0, ['Min', 'Mi', '', 'B', 'Best']).homeSections[0], ['Best', 'SCORE_DESC', ['OVA']])
    assert.deepEqual(typed(now, 'rssFeedsNew', 0, ['Other']).homeSections.map(([title]) => title), ['Mine', 'Trending Now', 'Same', 'Other'], 'the second "Same" has no number any more')
    const passing = typed(now, 'customSections', 0, ['Trending Now', 'Trending Now!'])
    assert.deepEqual(passing.homeSections.slice(0, 2), [['Trending Now!', 'SCORE_DESC', ['OVA']], ['Trending Now', 'N/A', ['TV']]], 'the app\'s own row of that name is left alone')
    assert.deepEqual(ownTitles(now), { rssFeedsNew: ['Same', 'Same 2', null], customSections: ['Mine'] })
    // An install renamed before this: mended only where the name says it is the same row.
    const old = { rssFeedsNew: [['my feed', 'https://feeds.example.test/a']], customSections: [], homeSections: [['My Feed ', ['N/A'], ['N/A']], ['Trending Now', 'N/A', ['TV']]] }
    assert.deepEqual(mendedHome(old)[0], ['my feed', ['N/A'], ['N/A']])
    assert.equal(mendedHome({ ...old, rssFeedsNew: [['Another', 'https://feeds.example.test/a']] }), null, 'it may have been deleted and another one added')
    assert.equal(mendedHome({ ...old, homeSections: [['My Feed ', 'SCORE_DESC', ['TV']]] }), null, 'the line of a section is not a feed\'s')
    assert.equal(mendedHome(now), null)
  })

  await ok('"Dubbed only" without the list of dubbed shows is no answer, never every show', async () => {
    const { default: SectionsManager } = await import('../common/modules/sections.js')
    const { malDubs } = await import('../common/modules/anime/animedubs.js')
    const { anilistClient } = await import('@/modules/providers/anilist/anilist.js')
    const [search, getDubs, lists] = [anilistClient.search, malDubs.getMALDubs, malDubs.dubLists.value]
    const asked = []
    const find = async () => { const cards = SectionsManager.createFallbackLoad({})(1, 2, { hideSubs: true }); return [await SectionsManager.answerOf(cards), await cards[0].data.then((media) => media?.id, () => 'failed')] }
    uncaught.length = 0
    try {
      anilistClient.search = async (variables) => { asked.push(variables.idMal); return { data: { Page: { pageInfo: { hasNextPage: false }, media: [{ id: 1 }] } } } }
      malDubs.dubLists.value = Promise.resolve([])
      malDubs.getMALDubs = async () => { throw new Error('gone') }
      assert.deepEqual(await find(), ['failed', 'failed'])
      assert.deepEqual(asked, [], 'AniList is not asked for every show')
      // The list is asked for again with the search, not only once an hour.
      malDubs.getMALDubs = async () => ({ dubbed: [5, 6], incomplete: [] })
      assert.deepEqual(await find(), ['real', 1])
      malDubs.getMALDubs = async () => { throw new Error('not asked again') }
      assert.deepEqual(await find(), ['real', 1])
      assert.deepEqual(asked, [[5, 6], [5, 6]])
      assert.deepEqual(uncaught.map((error) => error?.message), [])
    } finally {
      anilistClient.search = search
      malDubs.getMALDubs = getDubs
      malDubs.dubLists.value = lists
    }
  })

  // The viewer's own feeds and sections on Home.
  const feeds = { body: '<rss><pubDate>Fri, 01 Jan 2027 10:00:00 GMT</pubDate></rss>', reads: 0 }
  globalThis.fetch = async () => { feeds.reads++; return new Response(feeds.body) }
  const timers = []
  const realInterval = globalThis.setInterval
  globalThis.setInterval = (fn, ms) => { timers.push(fn); return { ms, unref () {} } }
  /** Settings changed, and the 3 seconds Home waits for more of them. */
  const change = async (next) => { settings.value = { ...settings.value, ...next }; await new Promise((resolve) => setTimeout(resolve, 3_200)) }
  const shown = (title) => manager.sections.find((section) => section.title === title)

  await ok('a feed or a section of the viewer\'s own that was changed is changed on Home, and two of one name are both there', async () => {
    const url = 'https://feeds.example.test/a'
    await change({
      rssFeedsNew: [['New Releases', url], ['New Releases', 'https://feeds.example.test/b']],
      customSections: [['Mine', ['Action'], [], [], []]],
      homeSections: [['New Releases', ['N/A'], ['N/A']], ['New Releases 2', ['N/A'], ['N/A']], ['Mine', 'TRENDING_DESC', ['TV']]]
    })
    assert.deepEqual(manager.sections.map((s) => [s.title, s.url]), [['New Releases', url], ['New Releases 2', 'https://feeds.example.test/b'], ['Mine', undefined]])
    await change({ customSections: [['Mine', ['Comedy'], [], [], []]] })
    assert.deepEqual(shown('Mine').variables.genre, ['Comedy'])
    await change({ rssFeedsNew: [['New Releases', 'https://feeds.example.test/c']] })
    assert.equal(shown('New Releases').url, 'https://feeds.example.test/c')
  })

  await ok('a feed row on Home that did not change is left as it is, and read less and less often', async () => {
    timers.length = 0
    await change({ rssFeedsNew: [['New Releases', 'https://feeds.example.test/d']] })
    const row = shown('New Releases')
    row.preview.value = row.load(1, 50, { ...row.variables, homeRow: true })
    const loaded = row.preview.value
    await loaded[0].data
    const realNow = Date.now
    let later = 0
    Date.now = () => realNow() + later
    try {
      feeds.reads = 0
      for (let i = 0; i < 20; i++) { later += 30_500; await timers.at(-1)(); await new Promise((resolve) => setImmediate(resolve)) }
      assert.equal(row.preview.value, loaded, 'its cards are not made anew')
      assert.ok(feeds.reads >= 2 && feeds.reads <= 6, `${feeds.reads} reads in 10 minutes`)
      feeds.body = '<rss><pubDate>Fri, 01 Jan 2027 11:00:00 GMT</pubDate></rss>'
      for (let i = 0; i < 11; i++) { later += 30_500; await timers.at(-1)() }
      assert.notEqual(row.preview.value, loaded, 'a feed that changed is shown anew')
      assert.equal(row.preview.value.length, 50, 'with as many cards')
    } finally { Date.now = realNow }
  })

  await ok('a feed that is not on screen is read every 5 minutes for its notifications, and not at all without them', async () => {
    timers.length = 0
    await change({ rssNotify: ['CURRENT'], rssFeedsNew: [['New Releases', 'https://feeds.example.test/d'], ['Not on Home', 'https://feeds.example.test/e']] })
    const { RSSManager } = await import('../common/modules/rss.js')
    const told = []
    const find = RSSManager.findNewReleasesAndNotify
    RSSManager.findNewReleasesAndNotify = async (_results, oldDate) => { told.push(oldDate) }
    const realNow = Date.now
    let later = 0
    Date.now = () => realNow() + later
    const tenMinutes = async () => { for (let i = 0; i < 20; i++) { later += 30_500; await timers.at(-1)(); await new Promise((resolve) => setImmediate(resolve)) } }
    try {
      feeds.reads = 0
      feeds.body = '<rss><pubDate>Fri, 01 Jan 2027 12:00:00 GMT</pubDate></rss>'
      await tenMinutes()
      assert.equal(feeds.reads, 2)
      feeds.body = '<rss><pubDate>Fri, 01 Jan 2027 13:00:00 GMT</pubDate></rss>'
      await tenMinutes()
      assert.deepEqual(told, [undefined, Date.parse('2027-01-01T12:00:00Z')], 'what came since is looked at')
      feeds.reads = 0
      settings.value = { ...settings.value, rssNotify: [] }
      await tenMinutes()
      assert.equal(feeds.reads, 0)
    } finally { Date.now = realNow; RSSManager.findNewReleasesAndNotify = find }
  })

  await ok('"Hide my anime" loads its rows again at once, and no other', async () => {
    await change({ homeSections: [['Trending Now', 'N/A', ['TV']], ['Mine', 'TRENDING_DESC', ['TV']], ['Subbed Releases', 'N/A', ['TV']]] })
    const asked = []
    for (const row of manager.sections) { row.preview.value = [row.title]; row.load = (_page, _perPage, variables) => { asked.push([row.title, variables.hideMyAnime]); return ['anew'] } }
    const rows = [...manager.sections]
    settings.value = { ...settings.value, cards: 'full' }
    assert.deepEqual(asked, [], 'another setting changes nothing')
    settings.value = { ...settings.value, hideMyAnime: true }
    assert.deepEqual(asked, [['Trending Now', true], ['Mine', true]])
    assert.deepEqual(shown('Subbed Releases').preview.value, ['Subbed Releases'])
    assert.deepEqual(manager.sections, rows, 'the rows themselves stay')
  })

  await ok('"Adult content" brings and takes its row at once', async () => {
    await change({ homeSections: [['Trending Now', 'N/A', ['TV']], ['Hentai Releases', 'N/A', ['OVA']]] })
    assert.equal(shown('Hentai Releases'), undefined)
    shown('Trending Now').preview.value = ['before']
    settings.value = { ...settings.value, adult: 'hentai' }
    assert.ok(shown('Hentai Releases'))
    assert.equal(shown('Trending Now').preview.value, undefined, 'what was loaded under the other choice is gone')
    settings.value = { ...settings.value, adult: 'none' }
    assert.equal(shown('Hentai Releases'), undefined)
  })

  await ok('signed out, the shows on the list are told by AniList\'s number, also one MyAnimeList does not have', async () => {
    const { default: SectionsManager } = await import('../common/modules/sections.js')
    const { default: Helper } = await import('@/modules/providers/helper.js')
    const { malDubs } = await import('../common/modules/anime/animedubs.js')
    const { anilistClient } = await import('@/modules/providers/anilist/anilist.js')
    const { localList } = await import('../common/modules/localList/index.js')
    const [search, userLists, dubs] = [anilistClient.search, Helper.userLists, malDubs.dubLists.value]
    const row = (id, anilist_id, status = 'CURRENT') => ({ node: { id, anilist_id, my_list_status: { status } } })
    const asked = async (variables) => {
      let given
      anilistClient.search = async (value) => { given = value; return { data: { Page: { media: [] } } } }
      await SectionsManager.answerOf(SectionsManager.createFallbackLoad({})(1, 1, variables))
      return { id: given.id, id_not: given.id_not, idMal: given.idMal, idMal_not: given.idMal_not }
    }
    const none = { id: undefined, id_not: undefined, idMal: undefined, idMal_not: undefined }
    try {
      localList.entry({ id: 5, status: 'CURRENT' })
      Helper.userLists = async () => ({ data: { MediaList: [row(50, 5), row(undefined, 6), row(70, 7, 'PLANNING')] } })
      assert.deepEqual(await asked({ hideMyAnime: true, hideStatus: ['CURRENT'] }), { ...none, id_not: [5, 6] })
      assert.deepEqual(await asked({ showMyAnime: true, showStatus: ['CURRENT'] }), { ...none, id: [5, 6] })
      // The list of dubbed shows has MyAnimeList's numbers, and AniList takes one kind at a time.
      malDubs.dubLists.value = Promise.resolve({ dubbed: [50, 90], incomplete: [] })
      assert.deepEqual(await asked({ hideMyAnime: true, hideStatus: ['CURRENT'], hideSubs: true }), { ...none, idMal: [50, 90], idMal_not: [50] })
    } finally {
      anilistClient.search = search
      Helper.userLists = userLists
      malDubs.dubLists.value = dubs
      localList.clear()
    }
  })

  await ok('the first show on the list brings the rows of the list, the last one taken off ends them, and the other rows stay', async () => {
    const { hasListRows } = await import('../common/modules/sections.js')
    const { localList } = await import('../common/modules/localList/index.js')
    localList.clear()
    await change({ homeSections: [['Trending Now', 'N/A', ['TV']], ['Planning List', 'N/A', []], ['Sequels You Missed', 'N/A', []]] })
    const rows = [...manager.sections]
    const hidden = () => [hasListRows.value, ...manager.sections.map(({ hide }) => !!hide)]
    assert.deepEqual(hidden(), [false, false, true, true])
    localList.entry({ id: 5, status: 'PLANNING' })
    assert.deepEqual(hidden(), [true, false, false, true], 'those that need an account stay away')
    localList.clear()
    assert.deepEqual(hidden(), [false, false, true, true])
    assert.ok(manager.sections.every((section, i) => section === rows[i]))
  })

  await ok('a feed whose address has letters past Latin, and one with no date in it, are read', async () => {
    const { RSSManager } = await import('../common/modules/rss.js')
    assert.equal(await RSSManager.getMediaForRSS(1, 12, 'https://feeds.example.test/?q=葬送のフリーレン', true)[0].data, undefined)
    feeds.body = '<rss></rss>'
    const empty = 'https://feeds.example.test/?q=nothing'
    assert.equal(await RSSManager.getMediaForRSS(1, 12, empty, true)[0].data, undefined)
    assert.equal(await RSSManager.getContentChanged(1, 12, empty), false, 'still empty: not changed')
    feeds.body = '<rss><item><title>Show - 01</title></item></rss>'
    assert.ok(await RSSManager.getContentChanged(1, 12, empty), 'its first entry is a change')
    assert.deepEqual(uncaught.map((error) => error?.message), [])
  })

  await ok('a web page sent in place of a feed is no feed: the saved one stays and is shown', async () => {
    const { RSSManager, getRSSContent } = await import('../common/modules/rss.js')
    const { cache } = await import('@/modules/cache.js')
    const url = 'https://feeds.example.test/maintained'
    const saved = new Map()
    cache.cacheEntry = async (_cache, key, _vars, data) => { saved.set(key, data) }
    cache.cachedEntry = async (_cache, key) => saved.get(key) ?? null
    try {
      feeds.body = '<rss><item><title>Show - 01</title><pubDate>Fri, 01 Jan 2027 10:00:00 GMT</pubDate></item></rss>'
      const good = feeds.body
      assert.ok(await RSSManager.getContentChanged(1, 12, url))
      const key = [...saved.keys()][0]
      assert.equal(saved.get(key), good)
      feeds.body = '<html><body><parsererror>error</parsererror>Back soon</body></html>'
      await assert.rejects(getRSSContent(url), /did not answer with a feed/)
      const { content } = await RSSManager.getContentChanged(1, 12, url, true)
      assert.equal(content.querySelectorAll('item').length, 1, 'the saved feed is shown')
      assert.equal(saved.get(key), good, 'and is not written over')
      // One that an earlier version saved that way, and a feed never read before: an error, never an empty row.
      saved.set(key, feeds.body)
      await assert.rejects(RSSManager.getContentChanged(1, 12, url, true), /did not answer with a feed/)
      await assert.rejects(RSSManager.getContentChanged(1, 12, 'https://feeds.example.test/new'), /did not answer with a feed/)
      for (const body of ['<rss><channel></channel></rss>', '<feed></feed>']) {
        feeds.body = body
        assert.ok(await getRSSContent(url), 'a feed with nothing in it is a feed')
      }
    } finally {
      cache.cacheEntry = async () => {}
      cache.cachedEntry = async () => null
    }
  })

  await ok('a feed page that failed is not kept: asked for again, it is read again', async () => {
    const { RSSManager } = await import('../common/modules/rss.js')
    const { default: SectionsManager } = await import('../common/modules/sections.js')
    const url = 'https://feeds.example.test/unresolved'
    feeds.body = '<rss><item><title>Show - 01</title><pubDate>Fri, 01 Jan 2027 10:00:00 GMT</pubDate></item></rss>'
    const resolve = RSSManager.structureResolveResults
    try {
      RSSManager.structureResolveResults = async () => { throw new Error('gone') }
      const failed = RSSManager.getMediaForRSS(1, 1, url, true)
      failed.forEach(({ data }) => data.catch(() => {}))
      assert.equal(await SectionsManager.answerOf(failed), 'failed')
      RSSManager.structureResolveResults = async () => [Promise.resolve({ episode: 1 })]
      const again = RSSManager.getMediaForRSS(1, 1, url, true)
      again.forEach(({ data }) => data.catch(() => {}))
      assert.equal(await SectionsManager.answerOf(again), 'real')
      assert.deepEqual(await again[0].data, { episode: 1 })
    } finally { RSSManager.structureResolveResults = resolve }
  })

  // The Search page itself, compiled and not drawn: one failed page read as the end of the results, for good.
  await ok('a page of results that fails is asked for again on scrolling and back online, with no loop and nothing twice', async () => {
    const { default: SectionsManager } = await import('../common/modules/sections.js')
    const { readFileSync } = await import('node:fs')
    const { compile } = await import('svelte/compiler')
    const internal = await import('svelte/internal')
    const svelte = await import('svelte')
    const { writable } = await import('simple-store-svelte')
    const { debounce } = await import('../common/modules/util.js')
    const status = writable('online')
    const route = Object.assign(writable('search'), { SEARCH: 'search' })
    const canGoForward = writable(false)
    const module = { ...svelte, page: route, canGoForward, default: class { $$ = { props: {} }; $on () {} }, searchCleanup: (value) => value, debounce, status, writable, phoneLayout: writable(false), settings }
    const given = (from) => from === 'svelte/internal' ? internal : from.endsWith('/sections.js') ? { default: SectionsManager } : module
    const code = compile(readFileSync(new URL('../common/routes/search/SearchPage.svelte', import.meta.url), 'utf8'), { filename: 'SearchPage.svelte', generate: 'dom', css: 'none' }).js.code
      .replace(/^import\s+(\w+) from ["']([^"']+)["'];?$/gm, 'const { default: $1 } = given("$2");')
      .replace(/^import\s+(\w+),\s*\{([^}]*)\} from ["']([^"']+)["'];?$/gm, (_, one, names, from) => `const { default: ${one}, ${names.replace(/ as /g, ': ')}} = given("${from}");`)
      .replace(/^import\s+\{([^}]*)\} from ["']([^"']+)["'];?$/gm, (_, names, from) => `const {${names.replace(/ as /g, ': ')}} = given("${from}");`)
      .replace(/^import ["'][^"']+["'];?$/gm, '')
      .replace('export default', 'return')
    const SearchPage = new Function('given', code)(given)
    const page = (ids, next, extra = {}) => Promise.resolve({ data: { Page: { pageInfo: { hasNextPage: next }, media: ids.map((id) => ({ id })) } }, ...extra })
    const refused = () => Promise.resolve({ data: null, errors: [{ message: 'Too Many Requests.', status: 429 }] })
    const realNow = Date.now
    let later = 0
    Date.now = () => realNow() + later
    const open = async (answers) => {
      const asked = []
      const load = (n) => { asked.push(n); return SectionsManager.wrapResponse(answers[n]?.() ?? refused(), 2) }
      internal.set_current_component({ $$: { root: {}, context: new Map(), on_destroy: [] } })
      const view = new SearchPage({ props: { key: writable({}), search: writable({ load }) } })
      view.$$.fragment = { p () {}, d () {} }
      // A list one screen high, and the viewer at its end: a page more is wanted only when the viewer scrolls.
      const list = { scrollTop: 0, clientHeight: 600, scrollHeight: 5_000 }
      view.$$.ctx.find((value) => typeof value === 'function' && /^div\d*_binding$/.test(value.name))(list)
      internal.flush()
      const settle = async () => { await new Promise((resolve) => setTimeout(resolve, 15)); internal.flush() }
      await settle()
      const scroll = async () => {
        list.scrollTop = 4_400
        const done = view.$$.ctx.find((value) => typeof value === 'function' && value.name === 'handleScroll')({ currentTarget: list })
        for (let i = 0; i < 50; i++) await new Promise((resolve) => setImmediate(resolve))
        list.scrollTop = 0
        await done
        await settle()
      }
      const items = () => view.$$.ctx.find((value) => typeof value?.subscribe === 'function' && Array.isArray(value.value) && value.value.every((card) => 'data' in card)).value
      const shown = async () => (await Promise.all(items().map(({ data }) => data.catch(() => 'failed')))).filter(Boolean).map((media) => media.id ?? media)
      return { asked, scroll, shown, settle, list, close: () => internal.run_all(view.$$.on_destroy) }
    }
    try {
      const answers = { 1: () => page([1, 2], true), 3: () => page([5], false) }
      const site = await open(answers)
      assert.deepEqual(site.asked, [1])
      await site.scroll()
      assert.deepEqual(site.asked, [1, 2], 'a failed page is not asked for over and over')
      assert.deepEqual(await site.shown(), [1, 2], 'and leaves no empty cards')
      await site.scroll()
      assert.deepEqual(site.asked, [1, 2], 'not at once either')
      later += 5_100
      await site.scroll()
      later += 5_100
      await site.scroll()
      assert.deepEqual(site.asked, [1, 2, 2], 'each failure doubles the wait')
      // AniList is out and the shows the app holds stand in: they are counted from their own start, so they would show twice.
      answers[2] = () => page([2, 9], true, { fromFallback: true })
      later += 60_000
      await site.scroll()
      assert.deepEqual(await site.shown(), [1, 2])
      answers[2] = () => page([3, 4], true)
      later += 60_000
      await site.scroll()
      await site.scroll()
      await site.scroll()
      assert.deepEqual(site.asked, [1, 2, 2, 2, 2, 3], 'the same page again, then the next, and the end is the end')
      assert.deepEqual(await site.shown(), [1, 2, 3, 4, 5])
      site.close()

      // Back online: at once, without a scroll.
      const train = await open({ 1: () => page([1, 2], true) })
      status.value = 'offline'
      await train.scroll()
      train.list.scrollTop = 4_400
      status.value = 'online'
      train.list.scrollTop = 0
      await train.settle()
      assert.deepEqual(train.asked, [1, 2, 2])
      train.close()

      // A search that began with the shows the app holds is made anew.
      const first = { 1: () => page([7, 8], true, { fromFallback: true }), 2: () => page([8, 3], true) }
      const held = await open(first)
      await held.scroll()
      assert.deepEqual(await held.shown(), [7, 8, 3], 'a show already there is not shown twice')
      status.value = 'offline_anilist'
      first[1] = () => page([1, 2], true)
      status.value = 'online'
      await held.settle()
      await held.settle()
      assert.deepEqual(await held.shown(), [1, 2])
      held.close()

      // New episodes, left for the player: Back shows it again, and Search opened from the menu begins afresh.
      const episodes = { disableSearch: true, title: 'New episodes', load: () => SectionsManager.wrapResponse(page([1], false), 1) }
      const search = writable(episodes)
      const show = () => {
        internal.set_current_component({ $$: { root: {}, context: new Map(), on_destroy: [] } })
        route.value = 'search'
        return new SearchPage({ props: { key: writable({}), search } })
      }
      const leave = (view, to) => { route.value = to; internal.run_all(view.$$.on_destroy) }
      leave(show(), 'player')
      canGoForward.value = true
      const back = show()
      assert.equal(search.value.title, 'New episodes')
      leave(back, 'home')
      canGoForward.value = false
      const fresh = show()
      assert.equal(search.value.disableSearch, undefined)
      leave(fresh, 'home')
      search.value = { ...episodes } // opened from Home again, which is no way back either
      const again = show()
      assert.equal(search.value.title, 'New episodes')
      leave(again, 'home')
    } finally { Date.now = realNow }
  })

  await ok('what is typed, said or filtered is looked for where the viewer expects it', async () => {
    const { default: SectionsManager, search, searchFor, sections } = await import('../common/modules/sections.js')
    const { anilistClient } = await import('../common/modules/providers/anilist/anilist.js')
    const { default: Helper } = await import('../common/modules/providers/helper.js')
    const { malDubs } = await import('../common/modules/anime/animedubs.js')
    const { traceAnime } = await import('../common/modules/anime/anime.js')
    const real = { search: anilistClient.search, ids: anilistClient.searchIDS, all: anilistClient.searchAllIDS, fetch: globalThis.fetch, auth: Helper.isAuthorized, ani: Helper.isAniAuth, lists: Helper.userLists, dubs: malDubs.dubLists.value, search2: search.value }
    const answer = (media) => ({ data: { Page: { pageInfo: { hasNextPage: false }, media } } })
    const shown = async (cards) => (await Promise.all(cards.map(({ data }) => data))).filter(Boolean).map((one) => (one.media ?? one).id)
    const asked = []
    try {
      anilistClient.search = async (variables) => { asked.push(variables); return answer([{ id: 1 }, { id: 2 }, { id: 3 }]) }
      // A link with the show's name alone.
      globalThis.fetch = async () => { throw new Error('no network') }
      const load = SectionsManager.createFallbackLoad()
      assert.deepEqual(await shown(load(1, 50, { search: 'https://thetvdb.com/series/naruto' })), [1, 2, 3], 'every show it may mean')
      assert.deepEqual([asked[0].search, asked[0].sort], ['naruto', 'SEARCH_MATCH'])

      // By voice or from a phone, over an opened list with a filter.
      search.value = { title: 'Completed List', userList: true, disableSearch: true, year: 1999, genre: ['Drama'], load: () => [] }
      searchFor('Frieren')
      const { search: words, load: kept, disableSearch, title, year, genre } = search.value
      assert.deepEqual([words, kept, disableSearch, title, year, genre], ['Frieren', undefined, undefined, undefined, undefined, []])

      // Sequels You Missed: every filter it offers.
      const media = [[11, 'TV', 'FINISHED'], [12, 'OVA', 'FINISHED'], [13, 'TV', 'RELEASING'], [14, 'TV', 'FINISHED']].map(([id, format, status]) => ({ id, idMal: id, format, status }))
      const byStatus = ({ status }) => answer(media.filter((one) => !status || status.includes(one.status)))
      const orders = []
      anilistClient.searchIDS = async (variables) => { orders.push(variables.sort); return byStatus(variables) }
      anilistClient.searchAllIDS = async (variables) => { orders.push(variables.sort); return byStatus(variables) }
      malDubs.dubLists.value = Promise.resolve({ dubbed: [11, 12], incomplete: [] })
      Helper.isAniAuth = () => true
      Helper.userLists = async () => ({ data: { MediaListCollection: { lists: [{ status: 'COMPLETED', entries: [{ media: { id: 10, relations: { edges: media.map(({ id }) => ({ relationType: 'SEQUEL', node: { id } })) } } }] }] } } })
      const missed = sections.value.find(({ title }) => title === 'Sequels You Missed')
      const left = (filter, page = 1, perPage = 50) => shown(missed.load(page, perPage, filter))
      assert.deepEqual(await left({}), [11, 12, 13, 14])
      assert.deepEqual(await left({ format_not: ['OVA'] }), [11, 13, 14])
      assert.deepEqual(await left({ format_not: ['OVA'] }, 2, 2), [14], 'full pages, to the last')
      assert.deepEqual(await left({ status: ['RELEASING'] }), [13])
      assert.deepEqual(await left({ status_not: ['RELEASING'], hideSubs: true }), [11, 12])
      assert.deepEqual(await left({ status: ['NOT_YET_RELEASED'] }), [])
      assert.deepEqual([...new Set(orders)], ['TRENDING_DESC'], 'the order the menu says')
      orders.length = 0
      await Helper.getPaginatedMediaList(1, 50, {}, media.map((one) => ({ media: { ...one, genres: [], title: {} } })))
      assert.deepEqual(orders, ['TRENDING_DESC'], 'and of the viewer\'s own lists')

      // A picture, and then another show's title.
      globalThis.fetch = async (url) => { if (!String(url).includes('trace.moe')) throw new Error('no network'); return { ok: true, status: 200, json: async () => ({ result: [{ anilist: 11, episode: 1, similarity: 0.9 }, { anilist: 12, episode: 2, similarity: 0.95 }] }) } }
      anilistClient.searchIDS = async ({ id }) => answer(media.filter((one) => id.includes(one.id)))
      await traceAnime('https://example.com/a.png')
      const picture = (filter) => shown(search.value.load(1, 50, { ...search.value, ...filter }))
      assert.deepEqual(await picture({}), [12, 11])
      assert.deepEqual(await picture({ format_not: ['OVA'] }), [11])
      assert.deepEqual(await picture({ search: 'Frieren' }), [1, 2, 3])
    } finally {
      Object.assign(anilistClient, { search: real.search, searchIDS: real.ids, searchAllIDS: real.all })
      Object.assign(Helper, { isAuthorized: real.auth, isAniAuth: real.ani, userLists: real.lists })
      malDubs.dubLists.value = real.dubs
      globalThis.fetch = real.fetch
      search.value = real.search2
    }
  })

  await ok('a link to a show that cannot be opened says why, the same for both sites\' numbers', async () => {
    const { showToOpen } = await import('../common/modules/anime/openShow.js')
    const { anilistClient } = await import('../common/modules/providers/anilist/anilist.js')
    const { mediaCache } = await import('@/modules/cache.js')
    const { status } = await import('@/modules/networking.js')
    const real = { ask: anilistClient.searchIDSingle, adult: settings.value.adult, held: mediaCache.value, status: status.value }
    const told = globalThis.__toldWhy = []
    const open = async (...link) => { told.length = 0; const media = await showToOpen(...link); return media?.id ?? told.slice() }
    try {
      settings.value = { ...settings.value, adult: 'none' }
      const adult = { id: 5, idMal: 50, isAdult: true, genres: [] }
      const site = { 5: adult, 6: { id: 6, idMal: 60, genres: [] } }
      anilistClient.searchIDSingle = async ({ id, idMal }) => {
        const Media = Object.values(site).find((one) => one.id === id || one.idMal === idMal)
        return Media ? { data: { Media } } : { data: { Media: null }, errors: [{ message: 'Not Found.', status: 404 }] }
      }
      assert.deepEqual([await open('6'), await open('60/', true)], [6, 6])
      for (const link of [['5'], ['50', true]]) { const why = await open(...link); assert.equal(why.length, 1); assert.match(why[0], /Adult content/) }
      for (const link of [['7'], ['70', true], ['what']]) { const why = await open(...link); assert.equal(why.length, 1); assert.match(why[0], /could not be found/) }
      mediaCache.value = { 5: { ...adult, mediaListEntry: { status: 'CURRENT' } } }
      assert.match((await open('5'))[0], /Adult content/, 'nor one on the viewer\'s own list')
      anilistClient.searchIDSingle = async () => ({ data: { Media: null }, fromFallback: true })
      assert.match((await open('70', true))[0], /not answering/)
      status.value = 'offline'
      assert.match((await open('7'))[0], /offline/)
      settings.value = { ...settings.value, adult: 'adult' }
      assert.equal(await open('5'), 5)
    } finally {
      anilistClient.searchIDSingle = real.ask
      delete globalThis.__toldWhy
      settings.value = { ...settings.value, adult: real.adult }
      mediaCache.value = real.held
      status.value = real.status
    }
  })

  await ok('rows made anew leave nothing of the old ones behind', async () => {
    let listening = 0
    const subscribe = settings.subscribe
    settings.subscribe = (fn) => { listening++; const stop = subscribe.call(settings, fn); return () => { listening--; stop() } }
    try {
      await change({ customSections: [['One', [], [], [], []]] })
      const first = listening
      await change({ customSections: [['Two', [], [], [], []]] })
      assert.equal(listening, first)
    } finally { settings.subscribe = subscribe }
  })

  await ok('a notification left over from a run that closed too early is shown at the next start', async () => {
    const { cache, caches } = await import('@/modules/cache.js')
    cache.setEntry(caches.NOTIFICATIONS, 'incomingNotifications', [{ id: 7, title: 'Show', episode: 3, timestamp: 1, click_action: 'TORRENT' }])
    const waits = []
    const realTimeout = globalThis.setTimeout
    globalThis.setTimeout = (fn, ms, ...rest) => { if (ms === 15_000) { waits.push(fn); return { unref () {} } } return realTimeout(fn, ms, ...rest) }
    try {
      const { localNotifications } = await import('../common/modules/notification/manager.js?left-over')
      assert.equal(waits.length, 1, 'it is waited for like a new one')
      waits[0]()
      assert.deepEqual(localNotifications.value.map(({ id, episode }) => [id, episode]), [[7, 3]])
      assert.deepEqual(cache.getEntry(caches.NOTIFICATIONS, 'incomingNotifications'), [])
    } finally { globalThis.setTimeout = realTimeout }
  })

  await ok('how long ago: a moment ago has words too', async () => {
    const { since } = await import('../common/modules/util.js')
    assert.equal(since(new Date()), 'just now')
    assert.equal(since(new Date(Date.now() - 125_000)), '2 minutes ago')
    assert.equal(since(new Date(NaN)), '')
  })
  globalThis.setInterval = realInterval

  console.log(`offline-sections selftest: ${passed} passed`)
  process.exit(0)
} catch (error) {
  console.error(error)
  process.exit(1)
}
