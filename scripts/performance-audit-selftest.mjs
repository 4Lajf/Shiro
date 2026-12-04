// node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/performance-audit-selftest.mjs
// Verifies the CPU & RAM performance audit optimizations across cache.js, animeprogress.js,
// util.js (ResizeObserver pool & shared clocks), anitomyParse.js (LRU cache), libraryFs.js,
// localIndex/server.js, Menubar.svelte, ShowContextMenu.svelte, SmartImage.svelte, PlayerPage.svelte,
// subtitles.js, thumbnails.js, webtorrent.js, hoverTip.js, worker.js, SearchPage.svelte, and CSS.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { indexedDB } from 'fake-indexeddb'

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// Minimal browser globals for importing renderer modules under Node.
globalThis.indexedDB = indexedDB
globalThis.localStorage ??= {
  _map: new Map(),
  getItem (k) { return this._map.has(k) ? this._map.get(k) : null },
  setItem (k, v) { this._map.set(k, String(v)) },
  removeItem (k) { this._map.delete(k) }
}
globalThis.window = {
  ...(globalThis.window || {}),
  addEventListener () {},
  removeEventListener () {},
  matchMedia: () => ({ matches: false, addEventListener () {}, removeEventListener () {} }),
  innerWidth: 1280,
  innerHeight: 720
}
globalThis.document = {
  ...(globalThis.document || {}),
  documentElement: { style: {}, classList: { contains: () => false } },
  fullscreenElement: null,
  addEventListener () {},
  removeEventListener () {}
}

// 1. util.js: shared ResizeObserver pool collapses N elements into 1 observer + lazy shared clocks.
let createdObservers = 0
let lastObserverInstance = null
let activeObserved = new Set()
globalThis.ResizeObserver = class MockResizeObserver {
  constructor (cb) {
    createdObservers++
    this.cb = cb
    lastObserverInstance = this
  }
  observe (el) { activeObserved.add(el) }
  unobserve (el) { activeObserved.delete(el) }
  disconnect () { activeObserved.clear() }
}
const rafQueue = []
globalThis.requestAnimationFrame = (fn) => {
  rafQueue.push(fn)
  return rafQueue.length
}
globalThis.cancelAnimationFrame = (id) => {
  if (id > 0 && id <= rafQueue.length) rafQueue[id - 1] = null
}
globalThis.getComputedStyle = () => ({ fontSize: '16px' })

const { resizeObserver, minuteClock, secondClock } = await import('../common/modules/util.js')
{
  const before = createdObservers
  const el1 = { getBoundingClientRect: () => ({ width: 100, height: 100 }) }
  const el2 = { getBoundingClientRect: () => ({ width: 200, height: 200 }) }
  const el3 = { getBoundingClientRect: () => ({ width: 300, height: 300 }) }
  const a1 = resizeObserver(() => {})(el1)
  const a2 = resizeObserver(() => {})(el2)
  const a3 = resizeObserver(() => {})(el3)
  assert.equal(createdObservers - before, 1, 'multiple resizeObserver actions share a single native ResizeObserver')
  assert.ok(activeObserved.has(el1) && activeObserved.has(el2) && activeObserved.has(el3), 'all three elements observed')

  // Joining an already-observed node with the same callback keeps independent lifecycles and schedules an initial measure.
  let sharedHits = 0
  let measuredRect = null
  const sharedCb = (_node, entry) => { sharedHits++; measuredRect = entry?.contentRect }
  const elSame = { clientWidth: 180, clientHeight: 90, getBoundingClientRect: () => ({ width: 220, height: 110 }) }
  const s1 = resizeObserver(sharedCb)(elSame)
  const s2 = resizeObserver(sharedCb)(elSame)
  while (rafQueue.length) rafQueue.shift()?.()
  assert.equal(sharedHits, 1, 'second action joining already-observed node receives initial rAF measurement')
  assert.deepEqual(measuredRect, { width: 180, height: 90 }, 'synthetic initial measure uses content box (clientWidth/Height) rather than transformed bounding rect')
  s1.destroy()
  assert.ok(activeObserved.has(elSame), 'destroying first of two identical callbacks keeps element observed for the second')
  lastObserverInstance.cb([{ target: elSame, contentRect: { width: 160, height: 160 } }])
  assert.equal(sharedHits, 2, 'remaining identical callback still fires on resize')
  s2.destroy()
  assert.equal(activeObserved.has(elSame), false, 'destroying second callback unobserves node')

  // Destroying a sibling action during a pooled ResizeObserver batch prevents the destroyed sibling from firing.
  const elSibling = { clientWidth: 100, clientHeight: 100, getBoundingClientRect: () => ({ width: 100, height: 100 }) }
  let siblingCalls = 0
  let sib2 = null
  const sib1 = resizeObserver(() => { sib2?.destroy() })(elSibling)
  sib2 = resizeObserver(() => { siblingCalls++ })(elSibling)
  rafQueue.length = 0
  lastObserverInstance.cb([{ target: elSibling, contentRect: { width: 110, height: 110 } }])
  assert.equal(siblingCalls, 0, 'sibling action destroyed during resize batch does not fire')
  sib1.destroy()

  a1.destroy()
  a2.destroy()
  a3.destroy()
  assert.equal(activeObserved.has(el1) || activeObserved.has(el2) || activeObserved.has(el3), false, 'unobserved cleanly on destroy')

  let tickVal = null
  const u1 = minuteClock.subscribe((v) => { tickVal = v })
  assert.equal(typeof tickVal, 'number', 'minuteClock emits numeric timestamp')
  u1()
  const u2 = secondClock.subscribe((v) => { tickVal = v })
  assert.equal(typeof tickVal, 'number', 'secondClock emits numeric timestamp')
  u2()
}

// 2. cache.js: parallel load, shallow shadow, dirty-key hints, O(1) MAL index, fast fromCache, batched deletes.
const cacheMod = await import('../common/modules/cache.js')
const { cache, caches, fromCache } = cacheMod
await cache.isReady
const { mediaCache } = cacheMod
{
  // Seed 200 media entries and verify updateMedia + O(1) MAL lookup + user_lists sync.
  const seed = Array.from({ length: 200 }, (_, i) => ({
    id: 1000 + i,
    idMal: 5000 + i,
    status: 'FINISHED',
    title: { romaji: `Show ${i}` }
  }))
  cache.updateMedia(seed)
  assert.equal(mediaCache.value[1042].idMal, 5042, 'mediaCache updated via updateMedia')

  const foundByMal = await cache.requestMedia(5042, true)
  assert.equal(foundByMal?.id, 1042, 'requestMedia(malId, true) resolves via O(1) MAL index')

  // External mediaCache.update changing only isFavourite updates user_lists['entries'].
  mediaCache.update((cur) => ({ ...cur, 1042: { ...cur[1042], isFavourite: true } }))
  assert.deepEqual(cache.user_lists.value.entries['1042'], { isFavourite: true }, 'external mediaCache favourite update synced to user_lists')

  // fromCache converges to the canonical cache reference even when deep-equal so later checks hit O(1) identity.
  const copy = { ...mediaCache.value[1042], title: { ...mediaCache.value[1042].title } }
  assert.equal(fromCache(mediaCache.value, copy), mediaCache.value[1042], 'fromCache converges to canonical cache reference on equal clone')
  assert.equal(fromCache(mediaCache.value, mediaCache.value[1042]), mediaCache.value[1042], 'fromCache hits O(1) identity path on canonical reference')
  const mutated = { ...copy, title: { romaji: 'Changed' } }
  assert.equal(fromCache(mediaCache.value, mutated), mediaCache.value[1042], 'fromCache returns updated cache entry on diff')

  // Stage 2 A1 + Stage 3 A7: replacing an entry via mediaCache.update (as anilist.favourite now does)
  // triggers a nested hinted user_lists.update from inside mediaCache's subscriber; verify it persists to IDB.
  mediaCache.update((cur) => ({ ...cur, 1043: { ...cur[1043], isFavourite: true } }))
  assert.deepEqual(cache.user_lists.value.entries['1043'], { isFavourite: true }, 'A1: favourite update syncs to user_lists')
  await cache.flush()
  const persistedEntries = await cache.read(caches.USER_LISTS, 'entries')
  assert.deepEqual(persistedEntries?.['1043'], { isFavourite: true }, 'A7: nested hinted user_lists update persists to IndexedDB')
  mediaCache.update((cur) => ({ ...cur, 1043: { ...cur[1043], isFavourite: false } }))
  assert.equal(cache.user_lists.value.entries['1043'], undefined, 'A1: favourite rollback clears user_lists entry')

  // Council R1: MAL fillEntries clears mediaListEntry when a show is removed from the list, and airing expiry is 12-24h (not days).
  const beforeAiring = Date.now()
  cache.updateMedia(
    [{ id: 1099, idMal: 5099, status: 'RELEASING', title: { romaji: 'Airing Show' } }],
    { data: { MediaList: [{ node: { id: 5099, my_list_status: { status: 'watching', num_episodes_watched: 3, score: 8 } } }] } }
  )
  assert.equal(mediaCache.value[1099]?.mediaListEntry?.progress, 3, 'MAL fillEntries attaches active list status')
  assert.ok(cache.user_lists.value.entries['1099']?.mediaListEntry, 'MAL list entry synced to user_lists')
  const airingExpiryMs = mediaCache.value[1099].expiry - beforeAiring
  assert.ok(airingExpiryMs >= 11 * 3600_000 && airingExpiryMs <= 25 * 3600_000, 'non-finished media expiry is 12-24 hours, not days')
  // Council R2/R3 M1: a failed MAL list fetch (`{ errors: [...] }`) must NOT wipe cached mediaListEntry
  // even when AniList's unauthenticated query explicitly includes `mediaListEntry: null`.
  cache.updateMedia(
    [{ id: 1099, idMal: 5099, status: 'RELEASING', mediaListEntry: null, title: { romaji: 'Airing Show' } }],
    { errors: [{ message: 'LIST_NOT_LOADED' }] }
  )
  assert.equal(mediaCache.value[1099]?.mediaListEntry?.progress, 3, 'R3 M1: failed MAL list read preserves cached mediaListEntry despite incoming null')
  assert.ok(cache.user_lists.value.entries['1099']?.mediaListEntry, 'R3 M1: failed MAL list read preserves user_lists entry')
  // A valid empty MAL list (`{ data: { MediaList: [] } }`) clears removed entries cleanly.
  cache.updateMedia(
    [{ id: 1099, idMal: 5099, status: 'RELEASING', mediaListEntry: null, title: { romaji: 'Airing Show' } }],
    { data: { MediaList: [] } }
  )
  assert.equal(mediaCache.value[1099]?.mediaListEntry, null, 'MAL fillEntries clears stale mediaListEntry when show is removed from list')
  assert.equal(cache.user_lists.value.entries['1099'], undefined, 'removed MAL list entry cleared from user_lists')

  // deleteEntry removes from mediaCache cleanly and cleans up #malIdIndex.
  await cache.deleteEntry(caches.MEDIA_CACHE, '1042')
  assert.equal(mediaCache.value[1042], undefined, 'deleteEntry removes media entry')
  await cache.flush()
}

// 3. animeprogress.js: O(1) indexed progress queries & updates across 1,500 entries.
const { setAnimeProgress, getAnimeProgress, liveAnimeProgress, liveAnimeEpisodeProgress, resetAnimeProgress } = await import('../common/modules/anime/animeprogress.js')
{
  for (let i = 1; i <= 500; i++) {
    setAnimeProgress({ mediaId: 9000 + i, episode: 1, currentTime: 300, safeduration: 1200 })
  }
  setAnimeProgress({ mediaId: 9250, episode: 2, currentTime: 600, safeduration: 1200 })
  setAnimeProgress({ name: 'StandaloneFile.mkv', currentTime: 900, safeduration: 1200 })

  const rec = getAnimeProgress({ mediaId: 9250, episode: 2 })
  assert.equal(rec?.currentTime, 600, 'getAnimeProgress finds indexed media/episode')
  assert.equal(getAnimeProgress({ name: 'StandaloneFile.mkv' })?.currentTime, 900, 'getAnimeProgress finds indexed name')

  let liveEp = 0
  const unsubEp = liveAnimeEpisodeProgress(9250, 2, false).subscribe((v) => { liveEp = v })
  assert.equal(liveEp, 50, 'liveAnimeEpisodeProgress computes 50% in O(1)')
  setAnimeProgress({ mediaId: 9250, episode: 2, currentTime: 900, safeduration: 1200 })
  assert.equal(liveEp, 75, 'liveAnimeEpisodeProgress reacts to updates')
  unsubEp()

  let liveAll = {}
  const unsubAll = liveAnimeProgress(9250).subscribe((v) => { liveAll = v })
  assert.deepEqual(liveAll, { 1: 25, 2: 75 }, 'liveAnimeProgress returns all episodes for show')

  // Stage 3 B2: in-place mutated animeEpisodeProgress still flushes directly to IDB via ALWAYS_ENQUEUE_HISTORY_KEYS.
  await cache.flush()
  const persistedProgress = await cache.read(caches.HISTORY, 'animeEpisodeProgress')
  const saved9250Ep2 = persistedProgress?.find((p) => p.mediaId === 9250 && p.episode === 2)
  assert.equal(saved9250Ep2?.currentTime, 900, 'B2: animeEpisodeProgress persists directly to IDB without shadow deep-clone')

  resetAnimeProgress(9250)
  assert.deepEqual(liveAll, {}, 'resetAnimeProgress clears show progress and refreshes index')
  unsubAll()
}

// 3b. animehash.js: incremental O(1) index updates, animeHashVersion invalidation, and direct IDB persistence.
const { setHash, getHash, getId, animeHashVersion } = await import('../common/modules/anime/animehash.js')
{
  const v0 = animeHashVersion.value
  setHash('AABBCCDD11223344', { mediaId: 77701, episode: 1, fileHash: 'FILE_HASH_1', parseObject: { anime_title: 'Test' } })
  assert.equal(animeHashVersion.value, v0 + 1, 'A4: setHash increments animeHashVersion')
  assert.equal(getHash(77701, { episode: 1, client: true }, true, true), 'AABBCCDD11223344', 'B2: incremental index finds new entry')
  assert.equal(getId('FILE_HASH_1', { fileHash: 'FILE_HASH_1' }, true)?.mediaId, 77701, 'B2: incremental fileHash index finds child file')

  // Reassigning a file's mediaId updates byMediaIndex incrementally without leaving stale buckets.
  setHash('AABBCCDD11223344', { mediaId: 77702, episode: 1, fileHash: 'FILE_HASH_1', parseObject: { anime_title: 'Test2' } })
  assert.equal(animeHashVersion.value, v0 + 2, 'A4: updating existing hash increments animeHashVersion')
  assert.equal(getHash(77701, { episode: 1, client: true }, true, true), null, 'B2: old mediaId unindexed when no longer referenced')
  assert.equal(getHash(77702, { episode: 1, client: true }, true, true), 'AABBCCDD11223344', 'B2: new mediaId indexed incrementally')

  await cache.flush()
  const persistedHashes = await cache.read(caches.HISTORY, 'animeResolvedHash')
  const savedHash = persistedHashes?.find((h) => h.hash === 'AABBCCDD11223344')
  assert.equal(savedHash?.mediaId, 77702, 'B2: animeResolvedHash persists directly to IDB without shadow deep-clone')
}

// 3c. volume.js: flushVolumeSettings flushes debounced settings save immediately.
const { default: Volume, flushVolumeSettings } = await import('../common/modules/player/volume.js')
const { settings } = await import('@/modules/settings.js')
{
  const vol = new Volume()
  let notified = 0
  const unsub = settings.subscribe(() => { notified++ })
  const before = notified
  vol.adjust(-0.25)
  assert.equal(settings.value.volume, '0.75', 'B11: settings.value.volume updates synchronously')
  assert.equal(notified, before, 'B11: settings subscriber is debounced during volume adjustment')
  flushVolumeSettings()
  assert.equal(notified, before + 1, 'A8: flushVolumeSettings flushes pending volume write immediately')
  flushVolumeSettings()
  assert.equal(notified, before + 1, 'A8: second flushVolumeSettings is a no-op when nothing is pending')
  unsub()
}

// 3d. subtitles.js: dedupe keeps distinct simultaneous lines even with readOrder 0 or '' while dropping exact duplicates.
{
  const Subtitles = (await import('../common/modules/player/subtitles.js')).default
  const createdEvents = []
  const fakeRenderer = { createEvent: (ev) => createdEvents.push(ev), destroy () {} }
  const subs = new Subtitles({ addEventListener () {}, removeEventListener () {} }, [], { name: 'test.mkv' }, () => {})
  subs.renderer = fakeRenderer
  subs.selected = { name: 'test.mkv' }
  subs.handleTracks([{ number: 2, type: 'ass', header: '[Script Info]\n[V4+ Styles]\nFormat: Name\nStyle: Default\n[Events]\n' }])
  subs.current = 2
  subs.handleSubtitle({ trackNumber: 2, subtitle: { time: 1000, duration: 2000, readOrder: '0', layer: 0, style: 'Default', name: '', marginL: 0, marginR: 0, marginV: 0, effect: '', text: 'Sign A' } })
  subs.handleSubtitle({ trackNumber: 2, subtitle: { time: 1000, duration: 2000, readOrder: '0', layer: 0, style: 'Default', name: '', marginL: 0, marginR: 0, marginV: 0, effect: '', text: 'Sign B' } })
  subs.handleSubtitle({ trackNumber: 2, subtitle: { time: 1000, duration: 2000, readOrder: '0', layer: 0, style: 'Default', name: '', marginL: 0, marginR: 0, marginV: 0, effect: '', text: 'Sign B' } })
  subs.handleSubtitle({ trackNumber: 2, subtitle: { time: 1000, duration: 2000, readOrder: '', layer: 0, style: 'Default', name: '', marginL: 0, marginR: 0, marginV: 0, effect: '', text: 'Empty RO 1' } })
  subs.handleSubtitle({ trackNumber: 2, subtitle: { time: 1000, duration: 2000, readOrder: '', layer: 0, style: 'Default', name: '', marginL: 0, marginR: 0, marginV: 0, effect: '', text: 'Empty RO 2' } })
  await subs._renderQueue
  const track2 = subs.embeddedTracks.get(2)
  assert.equal(track2.events.length, 4, 'subtitles dedupe keeps distinct simultaneous cues with duplicate/empty readOrder and drops exact duplicates')
  assert.equal(createdEvents.length, 4, 'renderer receives all 4 distinct subtitle events')
  subs.destroy()
}

// 3e. webtorrent.js: applySelection dedupes against WebTorrent 3.x real Selections class and re-selects if cleared.
{
  const { register } = await import('node:module')
  register(new URL('./torrent-worker-node-hook.mjs', import.meta.url))
  const { default: TorrentClient } = await import('../client/core/webtorrent.js')
  const { Selections } = await import('../client/node_modules/webtorrent/lib/selections.js')
  let deselectCalls = 0
  let selectCalls = 0
  const file0 = { name: 'ep01.mkv', length: 1000, done: false, _startPiece: 0, _endPiece: 4, select () { selectCalls++ } }
  const file1 = { name: 'ep02.mkv', length: 1000, done: false, _startPiece: 5, _endPiece: 9, select () { selectCalls++ } }
  const torrent = {
    destroyed: false,
    _downloadReady: true,
    _wantedFileIndexes: new Set([0, 1]),
    _userPaused: false,
    _priorityPaused: false,
    current: false,
    files: [file0, file1],
    pieces: new Array(10),
    _selections: new Selections(),
    deselect () { deselectCalls++ }
  }
  const fakeClient = {
    settings: { torrentStreamedDownload: false },
    bindSeasonalFileMappingEvents () {},
    publishSeasonalFileMappings () {}
  }
  TorrentClient.prototype.applySelection.call(fakeClient, torrent, null)
  assert.equal(deselectCalls, 1, 'R2 M1: initial applySelection runs deselect+select')
  assert.equal(selectCalls, 2, 'R2 M1: initial applySelection selects both wanted files')

  // Real WebTorrent 3.x Selections instance (NOT an Array!) covering both unfinished files.
  torrent._selections.insert({ from: 0, to: 4, priority: 0, isStreamSelection: false })
  torrent._selections.insert({ from: 5, to: 9, priority: 0, isStreamSelection: false })
  assert.equal(Array.isArray(torrent._selections), false, 'R2 M1: WebTorrent Selections is not an Array')
  TorrentClient.prototype.applySelection.call(fakeClient, torrent, null)
  assert.equal(deselectCalls, 1, 'R2 M1: unchanged selection with active WebTorrent Selections skips redundant deselect')
  assert.equal(selectCalls, 2, 'R2 M1: unchanged selection with active WebTorrent Selections skips redundant select')

  // If one of the two unfinished files loses its non-stream selection, applySelection re-selects.
  torrent._selections = new Selections()
  torrent._selections.insert({ from: 0, to: 4, priority: 0, isStreamSelection: false })
  torrent._selections.insert({ from: 5, to: 9, priority: 1, isStreamSelection: true })
  TorrentClient.prototype.applySelection.call(fakeClient, torrent, null)
  assert.equal(deselectCalls, 2, 'R3 L1: missing non-stream coverage for second unfinished file forces re-select')
  assert.equal(selectCalls, 4, 'R3 L1: both files re-selected when one file lost non-stream selection')
}

// 4. anitomyParse.js: bounded LRU cache clones objects so caller mutation never poisons cached entries.
const { anitomyscript } = await import('../common/modules/anime/anitomyParse.js')
{
  const title = '[SubsPlease] Frieren - 01 (1080p) [1234ABCD].mkv'
  const [first] = await anitomyscript(title)
  assert.equal(first.episode_number, '01')
  first.anime_title = 'MUTATED_BY_CALLER'
  if (Array.isArray(first.anime_type)) first.anime_type.push('MUTATED')
  const [second] = await anitomyscript(title)
  assert.notEqual(second.anime_title, 'MUTATED_BY_CALLER', 'cached anitomy parse returns isolated clone')

  // Mixed array of cached + uncached inputs preserves order and values.
  const other = '[Erai-raws] Dungeon Meshi - 05 [1080p].mkv'
  const batch = await anitomyscript([title, other, title])
  assert.equal(batch.length, 3)
  assert.equal(batch[0].episode_number, '01')
  assert.equal(batch[1].episode_number, '05')
  assert.equal(batch[2].episode_number, '01')
  assert.notEqual(batch[0], batch[2], 'duplicate cached inputs return distinct object clones')
}

// 5. libraryFs.js: concurrent directory walk finds all nested video files.
const { listVideoFiles } = await import('../electron/src/main/libraryFs.js')
{
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'shiru-perf-lib-'))
  try {
    await mkdir(path.join(tmp, 'ShowA', 'Season1'), { recursive: true })
    await mkdir(path.join(tmp, 'ShowB'), { recursive: true })
    await writeFile(path.join(tmp, 'ShowA', 'Season1', 'ep01.mkv'), 'abc')
    await writeFile(path.join(tmp, 'ShowA', 'Season1', 'notes.txt'), 'ignore')
    await writeFile(path.join(tmp, 'ShowB', 'ep02.mp4'), 'abcdef')
    const { files, errors } = await listVideoFiles([tmp])
    assert.equal(errors.length, 0, 'concurrent walk has zero errors')
    assert.equal(files.length, 2, 'concurrent walk discovers all video files across nested folders')
    assert.deepEqual(files.map((f) => path.basename(f.path)).sort(), ['ep01.mkv', 'ep02.mp4'])
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

// 6. Static behavioral contracts for renderer/worker/CSS CPU & RAM fixes.
{
  const menubar = read('common/components/Menubar.svelte')
  assert.match(menubar, /requestAnimationFrame/, 'Menubar coalesces DOM mutations via rAF')
  assert.match(menubar, /NON_SCROLL_TAGS/, 'Menubar skips non-scrollable leaf tags')
  assert.match(menubar, /updates\.push\(\[el, nextVal\]\)/, 'Menubar separates layout reads from style writes')
  assert.match(menubar, /pendingAncestors/, 'A5: Menubar re-checks ancestor containers when inserted children trigger overflow')
  assert.match(menubar, /MAX_PENDING_NODES/, 'R1: Menubar caps pending DOM node references when hidden')
  assert.match(menubar, /needsKnownRecheck/, 'R1: Menubar re-measures known scrollables on removal mutations')

  const menu = read('common/components/ShowContextMenu.svelte')
  assert.doesNotMatch(menu, /<svelte:window on:keydown/, 'ShowContextMenu does not register a global window keydown listener while closed')
  assert.match(menu, /window\.addEventListener\('keydown', onWindowKey\)/, 'ShowContextMenu attaches keydown only while open')

  const smartImg = read('common/components/visual/SmartImage.svelte')
  assert.doesNotMatch(smartImg, /<svelte:window on:online/, 'SmartImage uses shared online retry listener instead of per-image window listeners')
  assert.match(smartImg, /decoding='async'/, 'SmartImage decodes images asynchronously off the main thread')

  const css = read('common/css.css')
  const loadInBlock = css.slice(css.indexOf('.load-in {'), css.indexOf('}', css.indexOf('.load-in {')))
  assert.doesNotMatch(loadInBlock, /will-change:/, '.load-in does not permanently pin every card to its own GPU compositor layer')

  const app = read('common/App.svelte')
  assert.doesNotMatch(app, /will-change:\s*width/, 'App .content-wrapper drops invalid full-viewport will-change: width')

  const smallCard = read('common/components/cards/SmallCard.svelte')
  assert.doesNotMatch(smallCard, /will-change:\s*box-shadow/, 'SmallCard airing pulse uses compositor-only transform/opacity instead of box-shadow animation')
  assert.match(smallCard, /minuteClock\.subscribe/, 'SmallCard uses shared minuteClock instead of per-card setInterval')

  const subtitles = read('common/modules/player/subtitles.js')
  assert.doesNotMatch(subtitles, /libassMemoryLimit:\s*1024/, 'Subtitles caps libassMemoryLimit below 1 GiB')
  assert.doesNotMatch(subtitles, /libassGlyphLimit:\s*80000/, 'Subtitles caps libassGlyphLimit below 80,000')
  assert.match(subtitles, /hashSubtitleText\(text\)/, 'R1: Subtitles hashes cue text into fixed-size dedupe key so duplicate/empty readOrder never drops cues')

  const thumbs = read('common/modules/player/thumbnails.js')
  assert.match(thumbs, /removeAttribute\('src'\)/, 'Thumbnails tears down secondary video decoder immediately')
  assert.match(thumbs, /'image\/jpeg',\s*0\.7/, 'Thumbnails uses compressed 0.7 JPEG quality for 200px previews')
  assert.match(thumbs, /#genToken/, 'A9: Thumbnails guards async restart wait with generation token')
  assert.match(thumbs, /token !== this\.#genToken/, 'R1: Thumbnails guards async capture() toBlob with generation token')

  const player = read('common/routes/player/PlayerPage.svelte')
  assert.match(player, /clearInterval\(progressSaveInterval\)/, 'PlayerPage clears 10s progress interval onDestroy')
  assert.match(player, /Boolean\(src\) && !externalPlayback/, 'PlayerPage only allocates WebGL VideoDeband while a video is loaded')
  assert.doesNotMatch(player, /bind:currentTime\b/, 'B1: PlayerPage does not bind:currentTime at 60-144Hz')
  assert.match(player, /on:timeupdate=\{syncVideoTime\}/, 'B1: PlayerPage syncs currentTime on timeupdate')
  assert.match(player, /on:pause=\{syncVideoTime\}/, 'R1: PlayerPage syncs currentTime on pause before updatew2g')
  assert.match(player, /on:play=\{syncVideoTime\}/, 'R1: PlayerPage syncs currentTime on play before updatew2g')
  assert.match(player, /on:playing=\{syncMediaSessionPosition\}/, 'R2: PlayerPage re-syncs mediaSession position on playing after stalls')
  assert.match(player, /navigator\.mediaSession\.playbackState = paused \? 'paused' : 'playing'/, 'R1: PlayerPage uses playbackState instead of playbackRate 0')
  assert.match(player, /progress=\{seekbarProgress\}/, 'B1: PlayerPage freezes seekbar progress while controls are hidden')
  assert.match(player, /const liveTime = Number\(video\?\.currentTime \?\? currentTime\) \|\| 0/, 'A6: PlayerPage reads live video.currentTime in syncplay and seek')

  const worker = read('common/modules/extensions/worker.js')
  assert.match(worker, /URL\.revokeObjectURL\(blobUrl\)/, 'Extension worker revokes blob URL after dynamic import')
  assert.match(worker, /#setCache\(/, 'A6: Extension worker uses shared bounded cache helper for both query and queryList')

  const wt = read('client/core/webtorrent.js')
  assert.match(wt, /if \(statsKey === lastStatsKey && now - lastStatsSentAt < 5_000\) return/, 'R1: WebTorrent skips identical 200ms stats IPC with a 5s heartbeat for late listeners')
  assert.match(wt, /const idleKey = JSON\.stringify\(shelfRows\)/, 'R1: WebTorrent idle 5s activity dedupe covers full shelf row state')
  assert.match(wt, /if \(idleKey === lastIdleActivityKey && now - lastIdleActivitySentAt < 20_000\) return/, 'R3: WebTorrent idle activity dedupe includes 20s heartbeat matching RESUME_GRACE_MS')
  assert.match(wt, /typeof selections\.get === 'function'/, 'R3: WebTorrent reads WebTorrent 3.x Selections via .get(i) with per-file range coverage')
  assert.match(wt, /if \(selectionKey !== torrent\._lastSelectionKey \|\| missingActiveSelection\)/, 'R1: WebTorrent skips unchanged selection unless active selections were cleared')
  assert.match(wt, /torrent\._lastSelectionKey = null/, 'A1: WebTorrent invalidates selection-key cache on separateFolder')
  assert.match(wt, /removeListener\?\.\('torrent:port'/, 'B5: WebTorrent removes torrent:port IPC listener on destroy')
  assert.match(wt, /super\.destroy\(\(\) => \{\s*\/\/[^\n]*\n\s*cleanupErrorHandlers\(\)/, 'R3: WebTorrent removes uncaughtException listener only after super.destroy completes or throws')
  assert.match(wt, /this\.timeouts\.delete\(timeout\)/, 'B6: WebTorrent removes fired timeouts so removed torrents are not retained')

  const appMain = read('electron/src/main/app.js')
  assert.doesNotMatch(appMain, /setBackgroundThrottling\(isMinimized\)/, 'A3: main window does not enable background throttling (preserves canvas PiP R483 & background timers)')
  const mainJs = read('common/main.js')
  assert.match(mainJs, /window-minimized/, 'A3: renderer toggles body.window-minimized on minimize/restore')
  assert.match(mainJs, /flushVolumeSettings\(\)/, 'A8: onFlushCache flushes debounced volume settings before cache.flush')
  assert.match(css, /body\.window-minimized/, 'A3: CSS pauses compositor animations while window is minimized')

  const epList = read('common/modals/details/components/EpisodeList.svelte')
  assert.match(epList, /isDuplicateEpisodeTitle\(/, 'B4: EpisodeList memoizes duplicate-title checks')
  assert.match(epList, /resolveEpisodeHash\(/, 'B4: EpisodeList memoizes episode hash lookups by torrent membership key')
  assert.match(epList, /\$animeHashVersion/, 'A4: EpisodeList invalidates resolved hash cache on animehash updates')
  assert.match(epList, /\$wrongEpisodeChanged/, 'A4: EpisodeList invalidates resolved hash cache on wrong-episode mark changes')
  assert.match(epList, /use:observeContainer/, 'R2 M1: EpisodeList observes container resize to refill rows if left column grows')
  assert.match(epList, /void episodeOrder/, 'R2 M1: EpisodeList restarts renderTick on episodeOrder toggle')

  const torrentMod = read('common/modules/torrent.js')
  assert.match(torrentMod, /reuseUnchangedRows/, 'B1: torrent.js reuses unchanged row objects and skips equal store emissions on stats ticks')
  assert.match(torrentMod, /const liveCurrent = \(!detail\.current\?\.infoHash \|\| isUntracking\(detail\.current\.infoHash\)\) \? \{\} : \{ \.\.\.detail\.current \}/, 'R1: torrent.js collapses empty detail.current to {} so loadedTorrent stays idle')

  const localDiskMod = read('common/modules/seasonal/grab/localDisk.js')
  assert.match(localDiskMod, /if \(changed\) localDiskMap\.value = next/, 'B1: localDisk skips no-op store writes when disk map keys are unchanged')

  const anilist = read('common/modules/providers/anilist/anilist.js')
  assert.match(anilist, /const setCachedFavourite =/, 'A1: anilist.favourite replaces mediaCache entry immutably')
  assert.match(anilist, /const hasExplicitFav = typeof variables\.isFavourite === 'boolean'/, 'R1: anilist.favourite only applies optimistic cache/rollback when isFavourite is explicit')

  const hoverTip = read('common/modules/lib/hoverTip.js')
  assert.match(hoverTip, /owner = null\n\s*lastMoveTarget = null/, 'R1: hoverTip clears lastMoveTarget in hide() so tips re-arm after dismissal')

  const dq = read('common/modules/seasonal/grab/decisionQueue.js')
  assert.match(dq, /x\.title !== y\.title/, 'A2: decisionQueue compares title/cover/since/event instead of missing updatedAt')

  const miniplayer = read('common/components/Miniplayer.svelte')
  assert.match(miniplayer, /smql\.removeEventListener\('change', check\)/, 'Miniplayer cleans up smql listener instead of mql')

  const mediaHandler = read('common/components/MediaHandler.svelte')
  assert.match(mediaHandler, /const cleanedName = AnimeResolver\.cleanFileName\(file\.name\)/, 'B13: MediaHandler cleans each filename once outside .find')

  const animeHash = read('common/modules/anime/animehash.js')
  assert.match(animeHash, /byMediaIndex\.get\(mediaId\)/, 'B12: animehash indexes records by mediaId and hash for O(1) lookup')
  assert.match(animeHash, /getActiveTorrentHashSets/, 'B4: animehash memoizes active torrent hash sets across getHash calls')

  const volume = read('common/modules/player/volume.js')
  assert.match(volume, /#settingsSyncTimer/, 'B11: Volume debounces global settings.set notifications')

  const discord = read('electron/src/main/discord.js')
  assert.match(discord, /if \(this\.enableRPC === 'disabled' \|\| this\.discord\?\.isConnected\) return/, 'A2: Discord stops login retry loop when disabled or already connected')

  const localIdx = read('electron/src/main/localIndex/server.js')
  assert.match(localIdx, /if \(!existed\) stats\.cachedFiles\+\+/, 'localIndex writeCached updates cachedFiles count incrementally instead of rescanning disk')
}

cache.destroy()
console.log('performance-audit selftest: ok (cache, animeprogress, ResizeObserver pool, shared clocks, anitomy LRU, libraryFs, UI & worker optimizations)')
process.exit(0)
