/**
 * Keeps which shows are known to have an episode 0 (anime/nextEpisode.js) across restarts, and moves what was recorded of such a show
 * by AniList's count to the show's own numbers (oldNumbers.js), once, at the moment it becomes known.
 *
 * The lists kept in the page are moved at once, before whoever learned it goes on. The main process's record and the files' proofs follow:
 * `numbersSettled` says when, and whoever picks or judges an episode waits for it.
 */
import { cache, caches, mediaCache } from '@/modules/cache.js'
import { SEASONAL } from '@/modules/bridgeShiro.js'
import { settings as appSettings } from '@/modules/settings.js'
import { shiroSourceEnabled } from '@/modules/extensions/shiroSource.js'
import { episodeZeroVersion, hasEpisodeZero, learnEpisodeZero, noteEpisodeZero } from '@/modules/anime/nextEpisode.js'
import { getSeasonalSettings, updateSeasonalSettings } from '../settings.js'
import { normalizeWaiting } from './waitingEpisodes.js'
import { normalizeBacklogState } from './behindBacklog.js'
import { askedFrom } from './whenAvailableCore.js'
import { movedAsked, movedFiles, movedFloors, movedJobs, movedKeys, movedMap, movedProofs, movedWaiting } from './oldNumbers.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:numbers')

/** GENERAL entry: show -> when it was last found to have an episode 0. A show in it has this account's records in its own numbers. */
const ENTRY = 'episodeZeroShows'
/**
 * The same for the lists that lie outside the accounts (localStorage), which every account on this device shares: with the account's
 * entry alone each of them moved these lists again. `lists`: a move that was decided and may not be written yet.
 */
const SHARED_ENTRY = 'shiro.ownNumbers'
/** @type {Record<string, (value: any, ids: Set<number>, served: boolean) => any>} */
const SHARED_LISTS = {
  'shiro.bulkDownloadQueue': (value, ids) => Array.isArray(value) ? movedJobs(value, ids) : value,
  'shiro.notThisPost': movedMap
}
/** So long it is taken as known at a start; after it the show is looked up again like any other. */
const KNOWN_MS = 30 * 24 * 60 * 60_000

const load = () => cache.getEntry(caches.GENERAL, ENTRY) || {}

/** @type {Promise<any>} */
let settling = Promise.resolve()
/** When what is being moved has been moved. */
export const numbersSettled = () => settling

/** Finds out how these shows are numbered, and waits until their records are in those numbers. @param {any[]} medias @param {{ waitMs?: number }} [o] */
export async function knowNumbers (medias, o) {
  startOwnNumbers()
  await learnEpisodeZero(medias, o)
  await settling
}

/** @returns {{ shows: Record<string, number>, lists?: Record<string, { from: string, to: string }> } | null} */
function loadShared () {
  try { return JSON.parse(globalThis.localStorage?.getItem(SHARED_ENTRY) || 'null') } catch { return null }
}

/** @param {Record<string, number>} shows @param {Record<string, { from: string, to: string }>} [lists] */
function writeShared (shows, lists = {}) {
  const storage = globalThis.localStorage
  for (const [key, { from, to }] of Object.entries(lists)) if (storage.getItem(key) === from) storage.setItem(key, to) // else it was written, and has gone on since
  storage.setItem(SHARED_ENTRY, JSON.stringify({ shows }))
}

/**
 * Moves the shared lists. What they become is written down together with the shows first, so a move that the app's end cuts short is
 * finished at the next start and never begun again.
 * @param {Set<number>} known @param {Record<string, number>} marked the account's own entry: what stands for the shared one until there is one
 * @param {boolean} served
 */
function moveShared (known, marked, served) {
  try {
    const storage = globalThis.localStorage
    if (!storage) return
    const held = loadShared()
    if (Object.keys(held?.lists || {}).length) writeShared(held.shows, held.lists)
    const before = held?.shows || marked
    const now = Date.now()
    const isDue = (/** @type {number} */ id) => !before[id] || now - before[id] > KNOWN_MS
    if (![...known].some(isDue)) return
    const shows = { ...before, ...Object.fromEntries([...known].filter(isDue).map((id) => [id, now])) }
    const ids = new Set([...known].filter((id) => !before[id]))
    /** @type {Record<string, { from: string, to: string }>} */
    const lists = {}
    for (const [key, move] of Object.entries(SHARED_LISTS)) {
      const from = ids.size ? storage.getItem(key) : null
      if (!from) continue
      try {
        const to = JSON.stringify(move(JSON.parse(from), ids, served))
        if (to !== from) lists[key] = { from, to }
      } catch (e) { debug('a stored list cannot be read', key, e) }
    }
    if (Object.keys(lists).length) storage.setItem(SHARED_ENTRY, JSON.stringify({ shows, lists }))
    writeShared(shows, lists)
  } catch (e) { debug('moving the shared lists failed', e) }
}

/** (Stored in one go with `ENTRY`: cache.js writes what changed in GENERAL together.) @param {Set<number>} ids @param {boolean} served */
function moveLists (ids, served) {
  const move = (key, change) => { const value = cache.getEntry(caches.GENERAL, key); if (value) cache.setEntry(caches.GENERAL, key, change(value)) }
  move('waitingEpisodes', (value) => movedWaiting(normalizeWaiting(value), ids, served))
  move('autoGrabBacklog', (value) => movedFloors(normalizeBacklogState(value), ids))
  move('grabDecisionsDismissed', (value) => Array.isArray(value) ? movedKeys(value, ids, served) : value)
  const { perShow } = getSeasonalSettings()
  if ([...ids].some((id) => perShow?.[id]?.whenAvailable)) updateSeasonalSettings({ perShow: movedAsked(perShow, ids, served) })
}

/** @param {Set<number>} ids @param {boolean} served */
async function moveRecords (ids, served) {
  await SEASONAL.pruneByProgress?.({ fromZero: { ids: [...ids], served } })
  const proofs = movedProofs(cache.getEntry(caches.HISTORY, 'animeResolvedHash'), ids, served)
  const files = movedFiles(cache.getEntry(caches.GENERAL, 'libraryDiskMap'), proofs, ids, served)
  if (proofs.length) {
    const { replaceSeasonalFileMappings, clearSeasonalRuntimeProofs } = await import('@/modules/anime/animehash.js')
    for (const { hash, mappings } of proofs) {
      replaceSeasonalFileMappings(hash, mappings, { merge: true })
      clearSeasonalRuntimeProofs(hash) // only what it is moved: that its file is there is for the engine to say
    }
  }
  if (files.length) {
    const { libraryDiskMap, loadDiskMap, upsertDiskEntries } = await import('@/modules/library/diskMap.js')
    if (!Object.keys(libraryDiskMap.value || {}).length) loadDiskMap()
    upsertDiskEntries(files)
  }
  if (proofs.length) await cache.flush?.() // they are stored later than the note that they were moved
}

function moveKnown () {
  const marked = load()
  const now = Date.now()
  const known = new Set([...Object.keys(mediaCache.value || {}), ...Object.keys(marked), ...Object.keys(loadShared()?.shows || {}), ...Object.keys(getSeasonalSettings().perShow || {}),
    ...(cache.getEntry(caches.GENERAL, 'waitingEpisodes')?.episodes || []).map((e) => e?.anilistId)].map(Number).filter((id) => hasEpisodeZero(id)))
  const served = shiroSourceEnabled(appSettings.value) && !!appSettings.value?.releaseIndexUrl
  moveShared(known, marked, served)
  const ids = new Set([...known].filter((id) => !marked[id]))
  const isStale = [...known].some((id) => marked[id] && now - marked[id] > KNOWN_MS)
  if (!ids.size && !isStale) return
  cache.setEntry(caches.GENERAL, ENTRY, { ...marked, ...Object.fromEntries([...known].filter((id) => !marked[id] || now - marked[id] > KNOWN_MS).map((id) => [id, now])) })
  if (!ids.size) return
  debug('now known to have an episode 0', [...ids])
  moveLists(ids, served)
  settling = settling.then(() => moveRecords(ids, served)).catch((e) => debug('moving the records failed', e))
}

/** Whether a show is waited for or asked for, on a list or not. @param {number} anilistId */
export const hasRecords = (anilistId) => askedFrom(getSeasonalSettings().perShow, anilistId) != null ||
  !!cache.getEntry(caches.GENERAL, 'waitingEpisodes')?.episodes?.some?.((e) => Number(e?.anilistId) === Number(anilistId))

let isStarted = false
/** Once, before anything reads or writes an episode's record. */
export function startOwnNumbers () {
  if (isStarted) return
  let kept
  try { kept = load() } catch { return } // the app's store is not open yet: the next one who asks starts it
  isStarted = true
  const now = Date.now()
  for (const [id, at] of [...Object.entries(kept), ...Object.entries(loadShared()?.shows || {})]) if (now - at <= KNOWN_MS) noteEpisodeZero(id, true)
  episodeZeroVersion.subscribe(moveKnown)
}
