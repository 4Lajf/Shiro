import { writable, derived } from 'simple-store-svelte'
import { cache, caches } from '@/modules/cache.js'
import { isValidNumber } from '@/modules/util.js'

// Maximum number of entries to keep in the cache: the newest by updatedAt stay. The list is rewritten whole every 10 s of playback,
// so an uncapped one grew forever along with every save and every progress store's scan.
const maxEntries = 10000

// The cache is structured as an array of objects with the following properties:
// mediaId, episode, currentTime, safeduration, createdAt, updatedAt
function read () {
  return cache.getEntry(caches.HISTORY, 'animeEpisodeProgress') || []
}

// Secondary O(1) indexes over `animeProgressStore` so 100+ mounted cards and playback ticks
// never linearly scan up to 10,000 history records on every 10s progress save.
let indexedSource = null
/** @type {Map<any, Map<any, any>>} */
let byMediaIndex = new Map()
/** @type {Map<string, any>} */
let byNameIndex = new Map()

function rebuildIndex (data) {
  byMediaIndex = new Map()
  byNameIndex = new Map()
  if (Array.isArray(data)) {
    for (let i = 0; i < data.length; i++) {
      const item = data[i]
      if (!item) continue
      if (item.mediaId != null) {
        let epMap = byMediaIndex.get(item.mediaId)
        if (!epMap) {
          epMap = new Map()
          byMediaIndex.set(item.mediaId, epMap)
        }
        if (!epMap.has(item.episode)) epMap.set(item.episode, item)
      }
      if (item.name && !byNameIndex.has(item.name)) {
        byNameIndex.set(item.name, item)
      }
    }
  }
  indexedSource = data
}

function ensureIndex (data) {
  if (data !== indexedSource) rebuildIndex(data)
}

function write (data, rebuild = true) {
  if (rebuild) rebuildIndex(data)
  else indexedSource = data
  animeProgressStore.set(data)
  cache.setEntry(caches.HISTORY, 'animeEpisodeProgress', data)
}

const animeProgressStore = writable(read())

export function refreshAnimeProgress () {
  const next = read()
  rebuildIndex(next)
  animeProgressStore.set(next)
}

function bindHistoryStore () {
  if (!cache?.history?.subscribe) return
  cache.history.subscribe((hist) => {
    const next = Array.isArray(hist?.animeEpisodeProgress) ? hist.animeEpisodeProgress : []
    if (next !== animeProgressStore.value) {
      rebuildIndex(next)
      animeProgressStore.set(next)
    }
  })
}
if (cache?.history?.subscribe) bindHistoryStore()
else cache?.isReady?.then?.(bindHistoryStore).catch(() => {})

// Return an object with the progress of each episode in percent (0-100), keyed by episode number
export function liveAnimeProgress (mediaId) {
  return derived(animeProgressStore, (data) => {
    if (!mediaId) return {}
    ensureIndex(data)
    const epMap = byMediaIndex.get(mediaId)
    if (!epMap || !epMap.size) return {}
    // Return an object with the episode as the key and the progress as the value
    const out = {}
    for (const [ep, result] of epMap.entries()) {
      out[ep] = Math.ceil(result.currentTime / result.safeduration * 100)
    }
    return out
  })
}

// Return an individual episode's progress in percent (0-100)
export function liveAnimeEpisodeProgress (mediaId, episode, completed) {
  if (completed) return null
  return derived(animeProgressStore, (data) => {
    if (!mediaId || !isValidNumber(episode)) return 0
    ensureIndex(data)
    const result = byMediaIndex.get(mediaId)?.get(episode)
    if (!result) return 0
    return Math.ceil(result.currentTime / result.safeduration * 100)
  })
}

// Return an individual episode's record { name, mediaId, episode, currentTime, safeduration, createdAt, updatedAt }
export function getAnimeProgress ({ name, mediaId, episode }) {
  const data = read()
  ensureIndex(data)
  const dataName = name ? byNameIndex.get(name) : undefined
  const dataId = mediaId != null ? byMediaIndex.get(mediaId)?.get(episode) : undefined
  if (dataName && dataId && (dataName.updatedAt > dataId.updatedAt)) return dataName
  return dataId || dataName
}

const saveListeners = new Set()
const mergeListeners = new Set()

/**
 * Register a listener called whenever local episode playback progress is saved.
 * Used by cross-device resume timestamp sync (`common/modules/remoteServer/client.js` & `hostBridge.js`).
 * @param {(entry: { name: string, mediaId: any, episode: any, currentTime: number, safeduration: number, updatedAt: number }) => void} fn
 */
export function onAnimeProgressSaved (fn) {
  if (typeof fn !== 'function') return () => {}
  saveListeners.add(fn)
  return () => saveListeners.delete(fn)
}

/**
 * Register a listener called whenever remote progress entries are merged locally.
 * @param {(changedCount: number) => void} fn
 */
export function onAnimeProgressMerged (fn) {
  if (typeof fn !== 'function') return () => {}
  mergeListeners.add(fn)
  return () => mergeListeners.delete(fn)
}

/** Return a shallow copy of all stored episode progress entries. */
export function getAllAnimeProgress () {
  return read().slice()
}

/**
 * Merge remote episode progress entries using last-write-wins (`updatedAt`).
 * Never overwrites a newer local timestamp and does not fire `onAnimeProgressSaved`.
 * @param {Array<{ name?: string, mediaId?: number | null, episode?: number | null, currentTime: number, safeduration: number, updatedAt: number }>} entries
 * @returns {number} count of entries inserted or updated
 */
export function mergeRemoteAnimeProgress (entries = []) {
  if (!Array.isArray(entries) || !entries.length) return 0
  const data = read()
  ensureIndex(data)
  let changed = 0
  for (const raw of entries) {
    if (!raw || typeof raw !== 'object') continue
    const mediaId = raw.mediaId != null && Number.isSafeInteger(Number(raw.mediaId)) && Number(raw.mediaId) > 0 ? Number(raw.mediaId) : undefined
    const episode = raw.episode != null && isValidNumber(Number(raw.episode)) ? Number(raw.episode) : undefined
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    const currentTime = Number(raw.currentTime)
    const safeduration = Number(raw.safeduration ?? raw.duration)
    const updatedAt = Number(raw.updatedAt) || 0
    if ((!name && (mediaId == null || episode == null)) || !Number.isFinite(currentTime) || currentTime < 0 || !Number.isFinite(safeduration) || safeduration <= 0 || updatedAt <= 0) {
      continue
    }
    const existing = (mediaId != null && episode != null ? byMediaIndex.get(mediaId)?.get(episode) : undefined) || (name ? byNameIndex.get(name) : undefined)
    const isEstimated = raw.estimatedDuration === true
    if (existing) {
      if (updatedAt <= (Number(existing.updatedAt) || 0)) continue
      if (Math.abs((Number(existing.currentTime) || 0) - currentTime) < 0.5 && existing.safeduration === safeduration && Boolean(existing.estimatedDuration) === isEstimated) {
        existing.updatedAt = updatedAt
        continue
      }
      existing.currentTime = currentTime
      existing.safeduration = safeduration
      existing.updatedAt = updatedAt
      if (isEstimated) existing.estimatedDuration = true
      else delete existing.estimatedDuration
      if (name && !existing.name) existing.name = name
      if (mediaId != null && existing.mediaId == null) existing.mediaId = mediaId
      if (episode != null && existing.episode == null) existing.episode = episode
      changed++
    } else {
      const entry = { name, mediaId, episode, currentTime, safeduration, createdAt: updatedAt, updatedAt, ...(isEstimated ? { estimatedDuration: true } : {}) }
      data.push(entry)
      if (mediaId != null) {
        let epMap = byMediaIndex.get(mediaId)
        if (!epMap) {
          epMap = new Map()
          byMediaIndex.set(mediaId, epMap)
        }
        if (!epMap.has(episode)) epMap.set(episode, entry)
      }
      if (name && !byNameIndex.has(name)) byNameIndex.set(name, entry)
      changed++
    }
  }
  if (!changed) return 0
  const next = data.length > maxEntries
    ? [...data].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, maxEntries)
    : data
  write(next, true)
  for (const fn of mergeListeners) {
    try { fn(changed) } catch {}
  }
  return changed
}

// Set an individual episode's progress
export function setAnimeProgress ({ name, mediaId, episode, currentTime, safeduration }) {
  if ((!name && !mediaId) || (!name && !isValidNumber(episode)) || (!currentTime && currentTime !== 0) || !safeduration) return
  const data = read()
  ensureIndex(data)
  const now = Date.now()
  let savedEntry
  // Update the existing entry or create a new one in O(1)
  const existing = mediaId ? byMediaIndex.get(mediaId)?.get(episode) : byNameIndex.get(name)
  if (existing) {
    if (Math.abs(existing.currentTime - currentTime) < 0.5 && existing.safeduration === safeduration) return
    existing.currentTime = currentTime
    existing.safeduration = safeduration
    existing.updatedAt = now
    delete existing.estimatedDuration
    savedEntry = existing
  } else {
    const entry = { name, mediaId, episode, currentTime, safeduration, createdAt: now, updatedAt: now }
    data.push(entry)
    savedEntry = entry
    if (mediaId != null) {
      let epMap = byMediaIndex.get(mediaId)
      if (!epMap) {
        epMap = new Map()
        byMediaIndex.set(mediaId, epMap)
      }
      if (!epMap.has(episode)) epMap.set(episode, entry)
    }
    if (name && !byNameIndex.has(name)) byNameIndex.set(name, entry)
  }
  // Remove the oldest entries if we have too many (one sort, only when over the cap)
  if (data.length > maxEntries) {
    write([...data].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, maxEntries), true)
  } else {
    write(data, false)
  }
  for (const fn of saveListeners) {
    try { fn({ ...savedEntry }) } catch {}
  }
}

// reset progress
export function resetAnimeProgress (mediaId) {
  if (!mediaId) return
  const data = read()
  write(data.filter(item => item.mediaId !== mediaId), true)
}