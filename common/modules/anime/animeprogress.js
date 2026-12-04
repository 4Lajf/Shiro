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
  cache.setEntry(caches.HISTORY, 'animeEpisodeProgress', data)
  animeProgressStore.set(data)
}

const animeProgressStore = writable(read())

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

// Set an individual episode's progress
export function setAnimeProgress ({ name, mediaId, episode, currentTime, safeduration }) {
  if ((!name && !mediaId) || (!name && !isValidNumber(episode)) || (!currentTime && currentTime !== 0) || !safeduration) return
  const data = read()
  ensureIndex(data)
  const now = Date.now()
  // Update the existing entry or create a new one in O(1)
  const existing = mediaId ? byMediaIndex.get(mediaId)?.get(episode) : byNameIndex.get(name)
  if (existing) {
    if (Math.abs(existing.currentTime - currentTime) < 0.5 && existing.safeduration === safeduration) return
    existing.currentTime = currentTime
    existing.safeduration = safeduration
    existing.updatedAt = now
  } else {
    const entry = { name, mediaId, episode, currentTime, safeduration, createdAt: now, updatedAt: now }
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
  }
  // Remove the oldest entries if we have too many (one sort, only when over the cap)
  if (data.length > maxEntries) {
    write([...data].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, maxEntries), true)
  } else {
    write(data, false)
  }
}

// reset progress
export function resetAnimeProgress (mediaId) {
  if (!mediaId) return
  const data = read()
  write(data.filter(item => item.mediaId !== mediaId), true)
}