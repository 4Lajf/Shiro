import { writable, derived } from 'simple-store-svelte'
import { cache, caches } from '@/modules/cache.js'
import { isValidNumber } from '@/modules/util.js'

// Maximum number of entries to keep in the cache: the newest by updatedAt stay. The list is rewritten whole every 10 s of playback,
// so an uncapped one grew forever along with every save and every progress store's scan.
const maxEntries = 10000

// The cache is structured as an array of objects with the following properties:
// mediaId, episode, currentTime, safeduration, createdAt, updatedAt
function read () {
  if (!cache?.history) return []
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

// Whether a record found by its name can be this episode's: one saved for another show or episode is not, whatever its name.
const canBe = (item, mediaId, episode) => (item?.mediaId == null || mediaId == null || String(item.mediaId) === String(mediaId)) &&
  (item?.episode == null || episode == null || String(item.episode) === String(episode))

// Return an individual episode's record { name, mediaId, episode, currentTime, safeduration, createdAt, updatedAt }
export function getAnimeProgress ({ name, mediaId, episode }) {
  const data = read()
  ensureIndex(data)
  const named = name ? byNameIndex.get(name) : undefined
  const dataName = canBe(named, mediaId, episode) ? named : undefined
  const dataId = mediaId != null ? byMediaIndex.get(mediaId)?.get(episode) : undefined
  if (dataName && dataId && (dataName.updatedAt > dataId.updatedAt)) return dataName
  return dataId || dataName
}

const saveListeners = new Set()
const mergeListeners = new Set()
const resetListeners = new Set()
const MAX_RESET_ENTRIES = 2000

function readResets () {
  const raw = cache.getEntry(caches.HISTORY, 'animeEpisodeProgressResets')
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
}

function writeResets (map) {
  const entries = Object.entries(map || {})
    .filter(([k, v]) => Number.isSafeInteger(Number(k)) && Number(k) > 0 && Number.isFinite(Number(v)) && Number(v) > 0)
    .sort((a, b) => Number(b[1]) - Number(a[1]))
    .slice(0, MAX_RESET_ENTRIES)
  const clean = Object.fromEntries(entries.map(([k, v]) => [String(Number(k)), Math.floor(Number(v))]))
  cache.setEntry(caches.HISTORY, 'animeEpisodeProgressResets', clean)
  return clean
}

/** Return a shallow copy of per-show progress reset timestamps (`{ [mediaId]: resetAtMs }`). */
export function getAnimeProgressResets () {
  return { ...readResets() }
}

/**
 * Register a listener called whenever local episode progress for a show is reset (e.g. starting a rewatch).
 * @param {(info: { mediaId: number, resetAt: number }) => void} fn
 */
export function onAnimeProgressReset (fn) {
  if (typeof fn !== 'function') return () => {}
  resetListeners.add(fn)
  return () => resetListeners.delete(fn)
}

/**
 * Merge remote progress reset timestamps (`{ [mediaId]: resetAtMs }`) and prune local progress
 * entries older than the reset timestamp without re-firing `onAnimeProgressReset`.
 * @param {Record<string, number> | null | undefined} remoteResets
 * @returns {number} count of shows updated/pruned
 */
export function mergeRemoteAnimeProgressResets (remoteResets = {}) {
  if (!remoteResets || typeof remoteResets !== 'object' || Array.isArray(remoteResets)) return 0
  const resets = { ...readResets() }
  let resetsChanged = false
  const applied = new Map()
  for (const [k, v] of Object.entries(remoteResets)) {
    const id = Number(k)
    const ts = Math.floor(Number(v) || 0)
    if (!Number.isSafeInteger(id) || id <= 0 || ts <= 0) continue
    const key = String(id)
    if (ts > (Number(resets[key]) || 0)) {
      resets[key] = ts
      resetsChanged = true
      applied.set(id, ts)
    }
  }
  if (!resetsChanged) return 0
  writeResets(resets)
  const data = read()
  let removed = 0
  const filtered = data.filter((item) => {
    const resetAt = item?.mediaId != null ? applied.get(Number(item.mediaId)) : null
    if (resetAt && (Number(item.updatedAt) || 0) <= resetAt) {
      removed++
      return false
    }
    return true
  })
  if (removed > 0) {
    write(filtered, true)
    for (const fn of mergeListeners) {
      try { fn(removed) } catch {}
    }
  }
  return applied.size
}

/**
 * Register a listener called whenever local episode playback progress is saved.
 * Used by cross-device resume timestamp sync (`common/modules/remoteServer/client.js`, `hostBridge.js`, `lanSync/client.js`).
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
  const resets = readResets()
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
    if (mediaId != null && (Number(resets[String(mediaId)]) || 0) >= updatedAt) {
      continue
    }
    const named = name ? byNameIndex.get(name) : undefined
    const existing = (mediaId != null && episode != null ? byMediaIndex.get(mediaId)?.get(episode) : undefined) || (canBe(named, mediaId, episode) ? named : undefined)
    const isEstimated = raw.estimatedDuration === true
    const isUnauthLan = raw.unauthenticatedLan === true
    if (existing) {
      if (updatedAt <= (Number(existing.updatedAt) || 0)) continue
      if (Math.abs((Number(existing.currentTime) || 0) - currentTime) < 0.5 && existing.safeduration === safeduration && Boolean(existing.estimatedDuration) === isEstimated && Boolean(existing.unauthenticatedLan) === isUnauthLan) {
        existing.updatedAt = updatedAt
        continue
      }
      existing.currentTime = currentTime
      existing.safeduration = safeduration
      existing.updatedAt = updatedAt
      if (isEstimated) existing.estimatedDuration = true
      else delete existing.estimatedDuration
      if (isUnauthLan) existing.unauthenticatedLan = true
      else delete existing.unauthenticatedLan
      if (name && !existing.name) existing.name = name
      if (mediaId != null && existing.mediaId == null) existing.mediaId = mediaId
      if (episode != null && existing.episode == null) existing.episode = episode
      changed++
    } else {
      const entry = {
        name,
        mediaId,
        episode,
        currentTime,
        safeduration,
        createdAt: updatedAt,
        updatedAt,
        ...(isEstimated ? { estimatedDuration: true } : {}),
        ...(isUnauthLan ? { unauthenticatedLan: true } : {})
      }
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
export function setAnimeProgress ({ name, mediaId, episode, episodeRange, currentTime, safeduration }) {
  if ((!name && !mediaId) || (!name && !isValidNumber(episode)) || (!currentTime && currentTime !== 0) || !safeduration) return
  const data = read()
  ensureIndex(data)
  const now = Date.now()
  let savedEntry
  const validRange = episodeRange && isValidNumber(episodeRange.first) && isValidNumber(episodeRange.last) && Number(episodeRange.last) > Number(episodeRange.first)
    ? { first: Number(episodeRange.first), last: Number(episodeRange.last) }
    : null
  // Update the existing entry or create a new one in O(1)
  const existing = mediaId ? byMediaIndex.get(mediaId)?.get(episode) : byNameIndex.get(name)
  if (existing) {
    if (Math.abs(existing.currentTime - currentTime) < 0.5 && existing.safeduration === safeduration) return
    existing.currentTime = currentTime
    existing.safeduration = safeduration
    existing.updatedAt = now
    delete existing.estimatedDuration
    delete existing.unauthenticatedLan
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
    try { fn({ ...savedEntry, ...(validRange ? { episodeRange: validRange } : {}) }) } catch {}
  }
}

// reset progress
export function resetAnimeProgress (mediaId) {
  const id = Number(mediaId)
  if (!Number.isSafeInteger(id) || id <= 0) return
  const now = Date.now()
  const resets = { ...readResets(), [String(id)]: now }
  writeResets(resets)
  const data = read()
  write(data.filter(item => Number(item.mediaId) !== id), true)
  for (const fn of resetListeners) {
    try { fn({ mediaId: id, resetAt: now }) } catch {}
  }
}