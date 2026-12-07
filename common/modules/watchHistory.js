/**
 * Persistent Watch History recorder for Shiru.
 * Stores up to 500 recent watched episodes in `caches.HISTORY` so the History & Stats
 * screen works cleanly across desktop, Android, and Android TV.
 */
import { writable } from 'simple-store-svelte'
import { cache, caches } from '@/modules/cache.js'
export { groupWatchHistoryByDate, computeViewingStats } from './watchHistoryStats.js'

const HISTORY_KEY = 'watchHistory'
const MAX_ENTRIES = 500
const DEDUPE_WINDOW_MS = 30 * 60 * 1000

export const watchHistory = writable([])

let hydrated = false
function hydrateOnce () {
  if (hydrated) return
  hydrated = true
  try {
    const raw = cache.getEntry(caches.HISTORY, HISTORY_KEY)
    if (Array.isArray(raw) && raw.length) {
      watchHistory.set(raw)
    }
  } catch {}
  try {
    cache?.history?.subscribe?.((hist) => {
      const next = hist?.[HISTORY_KEY]
      if (!Array.isArray(next) || !next.length) {
        if (watchHistory.value?.length) watchHistory.set([])
      }
    })
  } catch {}
}

Promise.resolve(cache?.isReady).then(hydrateOnce).catch(() => {})

function persist (list) {
  watchHistory.set(list)
  try {
    cache.setEntry(caches.HISTORY, HISTORY_KEY, list)
  } catch {}
}

/**
 * Record an episode watch event (deduped within 30 minutes for the same show + episode).
 * @param {{ media?: any, episode?: number | null, episodeTitle?: string, durationSec?: number, completed?: boolean }} input
 */
export function recordWatchHistoryEntry ({ media, episode = null, episodeTitle = '', durationSec = 0, completed = false } = {}) {
  const mediaObj = media?.media || media || null
  const mediaId = Number(mediaObj?.id) || null
  const title = mediaObj?.title?.userPreferred || mediaObj?.title?.romaji || mediaObj?.title?.english || media?.title || ''
  if (!mediaId && !title) return null
  const epNum = episode != null && Number.isFinite(Number(episode)) ? Number(episode) : null
  const now = Date.now()
  const current = Array.isArray(watchHistory.value) ? [...watchHistory.value] : []

  const existingIdx = current.findIndex((item) => {
    if (mediaId && item.mediaId !== mediaId) return false
    if (!mediaId && item.title !== title) return false
    if (item.episode !== epNum) return false
    return (now - (Number(item.watchedAt) || 0)) < DEDUPE_WINDOW_MS
  })

  const entry = {
    id: existingIdx >= 0 ? current[existingIdx].id : `${mediaId || 'local'}-${epNum ?? 'x'}-${now}`,
    mediaId,
    title: title || `Anime #${mediaId}`,
    coverImage: mediaObj?.coverImage?.medium || mediaObj?.coverImage?.large || '',
    episode: epNum,
    episodeTitle: String(episodeTitle || '').slice(0, 140),
    durationSec: Math.max(0, Math.round(Number(durationSec) || ((Number(mediaObj?.duration) || 24) * 60))),
    completed: Boolean(completed) || (existingIdx >= 0 && Boolean(current[existingIdx].completed)),
    genres: Array.isArray(mediaObj?.genres) ? mediaObj.genres.slice(0, 6) : [],
    watchedAt: now
  }

  if (existingIdx >= 0) current.splice(existingIdx, 1)
  current.unshift(entry)
  if (current.length > MAX_ENTRIES) current.length = MAX_ENTRIES
  persist(current)
  return entry
}

export function removeWatchHistoryEntry (entryId) {
  if (!entryId) return
  const next = (watchHistory.value || []).filter((item) => item.id !== entryId)
  persist(next)
}

export function clearWatchHistory () {
  persist([])
}
