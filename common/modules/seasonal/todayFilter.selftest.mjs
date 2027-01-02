import assert from 'node:assert/strict'
import {
  filterVisibleTodayCards,
  filterUpcomingAiringCards,
  isTodayCardWatched
} from './todayFilter.js'

const now = 1_700_000_000_000

const cardWatched = {
  media: { id: 1, mediaListEntry: { progress: 13 } },
  onList: true,
  progress: 13,
  latestAired: 13,
  dayEpisode: 13,
  nextEpisode: 13,
  airsAtMs: now - 3 * 3600_000
}
const cardUnwatched = {
  media: { id: 2, mediaListEntry: { progress: 11 } },
  onList: true,
  progress: 11,
  latestAired: 12,
  dayEpisode: 12,
  nextEpisode: 12,
  airsAtMs: now - 2 * 3600_000
}
const cardLaterToday = {
  media: { id: 3, mediaListEntry: { progress: 10 } },
  onList: true,
  progress: 10,
  latestAired: 10,
  dayEpisode: 11,
  nextEpisode: null,
  upcomingEpisode: 11,
  airsAtMs: now + 2 * 3600_000
}

// Hide anime where today's newest episode is already watched; keep unwatched past & later-today episodes
assert.equal(isTodayCardWatched(cardWatched), true)
assert.equal(isTodayCardWatched(cardUnwatched), false)
assert.equal(isTodayCardWatched(cardLaterToday), false)

const filtered = filterVisibleTodayCards([cardWatched, cardUnwatched, cardLaterToday])
assert.deepEqual(filtered.map((c) => c.media.id), [2, 3])

// Live mediaCache progress bump immediately hides the card before full rebuild
const bumped = filterVisibleTodayCards([cardUnwatched], {
  mediaById: { 2: { mediaListEntry: { progress: 12 } } }
})
assert.deepEqual(bumped, [])

// Public (signed-out, onList: false) cards stay visible even if >1h old (no 1h cutoff),
// and hide as soon as localList records the episode as watched
const publicOldUnwatched = { media: { id: 11 }, onList: false, progress: 5, latestAired: 5, dayEpisode: 5, airsAtMs: now - 4 * 3600_000 }
const publicWatchedInLocal = { media: { id: 12 }, onList: false, progress: 5, latestAired: 5, dayEpisode: 5, airsAtMs: now - 10 * 60_000 }
const localProgress = new Map([[12, 5]])
const unifiedPublic = filterVisibleTodayCards([publicOldUnwatched, publicWatchedInLocal], {
  localProgressById: (id) => localProgress.get(id)
})
assert.deepEqual(unifiedPublic.map((c) => c.media.id), [11])

// Upcoming ("Airing next"): stale already-watched past episode does not leak after divider, while next week's Ep 14 stays
const staleWatched = { media: { id: 1, mediaListEntry: { progress: 13 } }, onList: true, progress: 13, upcomingEpisode: 13, airsAtMs: now - 5 * 60_000 }
const nextWeekEp14 = { media: { id: 1, mediaListEntry: { progress: 13 } }, onList: true, progress: 13, upcomingEpisode: 14, airsAtMs: now + 6 * 24 * 3600_000 }
const upcoming = filterUpcomingAiringCards([staleWatched, nextWeekEp14], {
  todayIdSet: new Set([2, 3]),
  nowMs: now
})
assert.deepEqual(upcoming.map((c) => c.upcomingEpisode), [14])

// The home's loads (stores.js), with a stand-in for what builds the cards: the newest one asked for is the one shown.
{
  const { register } = await import('node:module')
  const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
  const stubs = {
    './missed.js': stub('export const buildSeasonalHomeCards = () => globalThis.__build(); export const buildDayCards = (day) => { globalThis.__day = day; return globalThis.__build() }'),
    './weekSchedule.js': stub('export const startOfLocalDay = (d) => new Date(new Date(d).setHours(0, 0, 0, 0)); export const addLocalDays = (d, n) => { const day = startOfLocalDay(d); return new Date(day.getFullYear(), day.getMonth(), day.getDate() + n) }'),
    './grab/localDisk.js': stub('export const scheduleLocalDiskScan = () => {}; export const startLocalDiskWatch = async () => {}'),
    '@/modules/localList/index.js': stub('export const localList = {}'),
    '@/modules/providers/helper.js': stub('export default {}'),
    '@/modules/settings.js': stub('export const settings = globalThis.__settings'),
    '@/modules/anime/adultContent.js': new URL('../anime/adultContent.js', import.meta.url).href
  }
  const listeners = []
  globalThis.__settings = { value: { adult: 'hentai' }, subscribe: (listener) => { listeners.push(listener) } }
  register(stub(`const stubs = ${JSON.stringify(stubs)}
export const resolve = (specifier, context, next) => (stubs[specifier] ? { shortCircuit: true, url: stubs[specifier] } : next(specifier, context))`))
  const { refreshMissedCards, refreshTodayCards, airingCards, catchUpCards, missedStatus, todayStatus, todayCards, todayDayStart, shiftTodayDay, goToToday } = await import('./stores.js')
  const asked = []
  globalThis.__build = () => new Promise((resolve, reject) => asked.push({ resolve, reject }))
  const shown = () => [airingCards.value.map((c) => c.id), catchUpCards.value.map((c) => c.id), missedStatus.value]

  // The first load is still out when the viewer's list changes; its answer, from before the change, comes last.
  const first = refreshMissedCards()
  const second = refreshMissedCards({ force: true, quiet: true })
  asked[1].resolve({ airing: [{ id: 'mine' }], catchUp: [{ id: 'next' }] })
  await second
  asked[0].resolve({ airing: [{ id: 'public' }], catchUp: [] })
  await first
  assert.deepEqual(shown(), [['mine'], ['next'], 'ready'])

  // Adult content is turned off: those shows go at once, before the home is built again.
  const before = airingCards.value
  airingCards.value = [...before, { id: 'adult', media: { isAdult: true } }, { id: 'hentai', media: { genres: ['Hentai'] } }]
  globalThis.__settings.value = { adult: 'none' }
  for (const tell of listeners) tell(globalThis.__settings.value)
  assert.deepEqual(shown()[0], ['mine'])
  for (const { resolve } of asked.slice(2)) resolve({ airing: before, catchUp: catchUpCards.value })
  await new Promise((resolve) => setTimeout(resolve))

  // A Refresh that fails keeps the cards and ends; so does one a rebuild behind it takes over from.
  asked.length = 0
  const failing = refreshMissedCards({ force: true })
  asked[0].reject(new Error('no answer'))
  await failing
  assert.deepEqual(shown(), [['mine'], ['next'], 'ready'])
  asked.length = 0
  const loads = [refreshMissedCards({ force: true }), refreshMissedCards({ force: true, quiet: true }), refreshTodayCards({ force: true }), refreshTodayCards({ force: true, quiet: true })]
  for (const ask of asked) ask.reject(new Error('no answer'))
  await Promise.all(loads)
  assert.deepEqual([...shown(), todayStatus.value], [['mine'], ['next'], 'ready', 'error'])

  // Home left open past midnight: the next load is the new day's. A day picked with the arrows stays the one picked.
  const realNow = Date.now
  const at = (day, hour) => new Date(2027, 0, day, hour).getTime()
  const load = async (ask, cards) => { asked.length = 0; const done = ask(); asked[0].resolve(cards); await done }
  try {
    Date.now = () => at(1, 23)
    await load(goToToday, [{ id: 'first' }])
    Date.now = () => at(2, 1)
    await load(() => refreshTodayCards({ force: true, quiet: true }), [{ id: 'second' }])
    assert.deepEqual([new Date(globalThis.__day).getTime(), todayDayStart.value.getTime(), todayCards.value], [at(2, 0), at(2, 0), [{ id: 'second' }]])
    await load(() => shiftTodayDay(-1), [])
    Date.now = () => at(3, 1)
    await load(() => refreshTodayCards({ force: true }), [])
    assert.equal(todayDayStart.value.getTime(), at(1, 0), 'the picked day stays')
    // The new day cannot be loaded: yesterday's cards are not shown as today's.
    await load(goToToday, [{ id: 'third' }])
    Date.now = () => at(4, 1)
    asked.length = 0
    const failed = refreshTodayCards({ force: true, quiet: true })
    asked[0].reject(new Error('no answer'))
    await failed
    assert.deepEqual([todayCards.value, todayStatus.value], [[], 'error'])
  } finally {
    Date.now = realNow
  }
}

// The Schedule (weekSchedule.js, scheduleStores.js) while AniList does not answer: what was stored is shown and said to be incomplete.
{
  const { register } = await import('node:module')
  const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
  const stubs = {
    '@/modules/anime/anime.js': stub('export const formatAiringClock = () => "", formatAiringWeekday = () => "", roundAiringDate = (d) => d'),
    '@/modules/humanDate.js': stub('export const humanWeekday = () => "", humanMonthDay = () => ""'),
    '@/modules/providers/anilist/anilist.js': stub('export const anilistClient = { title: () => "", searchAllIDS: (v) => globalThis.__ids(v) }'),
    '@/modules/anime/animeschedule.js': stub('export const animeSchedule = { subAiringLists: { value: globalThis.__feed() }, feedFromManifest: () => globalThis.__feed() }'),
    '@/modules/providers/helper.js': stub('export default { hasList: () => false }'),
    '@/modules/navigation.js': stub('export const page = {}'),
    '@/modules/support.js': stub('export const SUPPORTS = {}'),
    '@/modules/settings.js': stub('export const settings = globalThis.__settings'),
    '@/modules/anime/adultContent.js': new URL('../anime/adultContent.js', import.meta.url).href,
    './listTargets.js': stub('export const getSeasonalListEntries = async () => [], listedShows = async () => () => false')
  }
  register(stub(`const stubs = ${JSON.stringify(stubs)}
export const resolve = (specifier, context, next) => {
  if (!/\\/(?:weekSchedule|scheduleStores)\\.js/.test(context.parentURL || '')) return next(specifier, context)
  if (specifier === './weekSchedule.js') return { shortCircuit: true, url: new URL('./weekSchedule.js?real', context.parentURL).href }
  return stubs[specifier] ? { shortCircuit: true, url: stubs[specifier] } : next(specifier, context)
}`))
  const feeds = [() => Promise.reject(new Error('no feed')), () => Promise.resolve([{ id: 7 }])]
  globalThis.__feed = () => { const made = (feeds.length > 1 ? feeds.shift() : feeds[0])(); made.catch(() => {}); return made }
  const { refreshWeekSchedule, weekColumns, weekStatus, weekIncomplete, getAiringLoadedWeekMs, isAiringWeekLoading, weekStart, weekListMode } = await import('./scheduleStores.js')
  const airing = { id: 7, airingSchedule: { nodes: [{ episode: 3, airingAt: Math.floor(new Date(2027, 0, 6, 12).getTime() / 1000) }] } }
  const answers = [
    { fromFallback: true, data: { Page: { media: [] } } },
    { fromFallback: true, data: { Page: { media: [airing] } } },
    { data: { Page: { media: [airing] } } },
    { data: { Page: { media: [] } } }
  ]
  let lookups = 0
  globalThis.__ids = async () => answers[lookups++]
  const week = async () => {
    await refreshWeekSchedule({ force: true, weekAnchor: new Date(2027, 0, 6) })
    return [weekStatus.value, weekIncomplete.value, weekColumns.value.flatMap((c) => c.entries).length, getAiringLoadedWeekMs() != null]
  }
  // The feed of what airs failed at the start: it is asked for again, and the shows are looked up.
  assert.deepEqual(await week(), ['error', false, 0, false], 'nothing came: not a week with nothing in it')
  assert.equal(lookups, 1)
  assert.deepEqual(await week(), ['ready', true, 1, false], 'the stored show, said to be incomplete, asked again at the next visit')
  assert.deepEqual(await week(), ['ready', false, 1, true], 'the real answer')
  assert.deepEqual(await week(), ['ready', false, 0, true], 'a week that really has nothing')

  // The page left while its week loads, and opened again on another week or list: that load is not taken for the one wanted, and
  // its answer neither shows nor moves the page back.
  const shown = weekColumns.value
  const leave = async (move) => {
    let answer
    globalThis.__ids = () => new Promise((resolve) => { answer = resolve })
    const old = refreshWeekSchedule({ force: true, weekAnchor: new Date(2027, 0, 6), listMode: 'all' })
    while (!answer) await new Promise((resolve) => setTimeout(resolve))
    assert.equal(isAiringWeekLoading(), true)
    move()
    assert.equal(isAiringWeekLoading(), false, 'what is wanted now is not being loaded')
    answer({ data: { Page: { media: [airing] } } })
    await old
    assert.deepEqual([weekStatus.value, getAiringLoadedWeekMs(), weekColumns.value], ['idle', null, shown])
  }
  const other = new Date(2027, 0, 18)
  await leave(() => { weekStart.value = other })
  assert.equal(weekStart.value.getTime(), other.getTime(), 'the chosen week stays')
  await leave(() => { weekListMode.value = 'show' })

  // "Not on my list" leaves out every show on the list, whatever its status; a MyAnimeList list goes by its own ids.
  {
    const parts = {
      '@/modules/providers/helper.js': stub('export default globalThis.__listHelper'),
      '@/modules/providers/anilist/anilist.js': stub('export const anilistClient = {}'),
      '@/modules/providers/malAniListIds.js': stub('export const aniListMediaByMalId = async () => { throw new Error("nothing to ask") }'),
      '@/modules/providers/userListAnswer.js': stub('export const LIST_NOT_LOADED = "not loaded"'),
      '@/modules/cache.js': stub('export const mediaCache = { value: {} }'),
      '@/modules/localList/index.js': stub('export const localList = { get: (id) => id === 3 ? { status: "PLANNING" } : null }, buildFallbackMediaFromEntry = () => null'),
      './settings.js': stub('export const getSeasonalSettings = () => ({ listStatuses: ["CURRENT"] })')
    }
    register(stub(`const parts = ${JSON.stringify(parts)}
export const resolve = (specifier, context, next) => /listTargets\\.js\\?real/.test(context.parentURL || '') && parts[specifier] ? { shortCircuit: true, url: parts[specifier] } : next(specifier, context)`))
    let site = 'ani'
    let lists = [{ status: 'CURRENT', entries: [{ media: { id: 1 } }] }, { status: 'PLANNING', entries: [{ media: { id: 2 } }] }]
    globalThis.__listHelper = { hasList: () => true, isAuthorized: () => site !== 'none', isAniAuth: () => site === 'ani', userLists: async () => lists, requireUserListBuckets: (res) => { if (!res) throw new Error('not loaded'); return res } }
    const { listedShows } = await import('./listTargets.js?real')
    const shows = [{ id: 1, idMal: 11 }, { id: 2, idMal: 12 }, { id: 3, idMal: 13 }]
    const left = async () => { const isListed = await listedShows(); return shows.filter((media) => !isListed(media)).map(({ id }) => id) }
    assert.deepEqual(await left(), [3])
    site = 'mal'
    lists = [{ node: { id: 12, my_list_status: { status: 'dropped' } } }]
    assert.deepEqual(await left(), [1, 3])
    lists = null
    await assert.rejects(left(), 'a list that did not load is not an empty one')
    site = 'none'
    assert.deepEqual(await left(), [1, 2])
  }

  // An app left open for days: this week and today move on, a week or a day the viewer picked stays.
  const { selectedScheduleDay, moveScheduleToNow, goToThisWeek, shiftWeek, scheduleView } = await import('./scheduleStores.js')
  const { withToday } = await import('./weekSchedule.js?real')
  const realNow = Date.now
  const at = (day, hour = 12) => { Date.now = () => new Date(2027, 2, day, hour).getTime() }
  const day = (n) => new Date(2027, 2, n).getTime()
  const now = () => [moveScheduleToNow(), weekStart.value.getTime(), selectedScheduleDay.value]
  scheduleView.value = 'calendar'
  try {
    at(26) // a Friday; the clocks change on the 28th in most of Europe
    await goToThisWeek()
    assert.deepEqual(now(), [false, day(22), day(26)])
    at(27, 0)
    assert.deepEqual(now(), [false, day(22), day(27)], 'today moves on at midnight')
    at(29)
    assert.deepEqual(now(), [true, day(29), day(29)], 'and the week on Monday')
    selectedScheduleDay.value = day(31)
    at(30)
    assert.deepEqual(now(), [false, day(29), day(31)], 'a day picked by hand stays')
    at(36)
    assert.deepEqual(now(), [true, day(36), null], 'until its week is over')
    await shiftWeek(1)
    assert.deepEqual(now(), [false, day(43), null], 'a week picked by hand stays')
    at(44)
    assert.deepEqual(now(), [false, day(43), null])
    at(51)
    assert.deepEqual(now(), [false, day(43), null], 'also once it is over')
    await shiftWeek(1)
    at(58)
    assert.deepEqual(now(), [true, day(57), null], 'gone back to this week, it moves on again')
  } finally { Date.now = realNow }
  const columns = [{ dayKey: '2027-03-26', isToday: true, entries: [1] }, { dayKey: '2027-03-27', isToday: false, entries: [2] }]
  assert.equal(withToday(columns, '2027-03-26'), columns, 'nothing is drawn again for nothing')
  assert.deepEqual(withToday(columns, '2027-03-27'), [{ dayKey: '2027-03-26', isToday: false, entries: [1] }, { dayKey: '2027-03-27', isToday: true, entries: [2] }])
}

console.log('todayFilter.selftest.mjs: OK')
