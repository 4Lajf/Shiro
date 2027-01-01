/**
 * Local-file awareness: which list episodes are already on disk / in Shiro torrents.
 * Used by the poster progress bar (yellow = on disk unwatched), not permanent badges.
 */
import { writable } from 'simple-store-svelte'
import { getHash } from '@/modules/anime/animehash.js'
import { libraryDiskMap, libraryHasEpisode } from '@/modules/library/diskMap.js'
import { fileEpisode, firstEpisode } from '@/modules/anime/nextEpisode.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:localDisk')

/** Cap how many missing eps we probe per show (progress+1 …). */
const MAX_BEHIND_SCAN = 24

/** @type {import('simple-store-svelte').Writable<Record<string, boolean>>} */
export const localDiskMap = writable({})

let scanTimer = null
let scanning = false
/** @type {Array<{ media?: { id?: number }, nextEpisode?: number, progress?: number, latestAired?: number, behind?: number }>} */
let lastCards = []
let torrentWatchStarted = false

/**
 * @param {number} anilistId
 * @param {number} episode
 */
export function localDiskKey (anilistId, episode) {
  return `${anilistId}:${episode}`
}

/**
 * @param {number} anilistId
 * @param {number} episode
 * @param {Record<string, boolean>} [map]
 */
export function isOnDisk (anilistId, episode, map = localDiskMap.value) {
  if (anilistId == null || episode == null) return false
  return !!map?.[localDiskKey(anilistId, episode)]
}

/**
 * Whether the app has this episode in any of its downloads, wherever it came from (AutoGrab, the release search, a hand-added
 * torrent). Looser than `isAlreadyLocal`, which AutoGrab uses to skip a grab and counts only files its own check proved.
 * @param {number} anilistId
 * @param {number} episode
 */
export function hasEpisodeLocally (anilistId, episode) {
  if (anilistId == null || episode == null) return false
  if (isOnDisk(anilistId, episode)) return true
  const found = getHash(anilistId, { episode: Number(episode), client: true, fileOnly: true }, false, true, true)
  // Or as a file the torrent engine does not hold: in a Library folder, or saved by the built-in Usenet downloader.
  return (Array.isArray(found) && found.length > 0) || libraryHasEpisode(anilistId, episode)
}

/**
 * Count all episodes known on disk for a media id (any progress state).
 * @param {number} anilistId
 * @param {Record<string, boolean>} [map]
 */
export function countOnDiskEpisodes (anilistId, map = localDiskMap.value) {
  if (anilistId == null) return 0
  const prefix = `${anilistId}:`
  let n = 0
  for (const [k, ok] of Object.entries(map || {})) {
    if (ok && k.startsWith(prefix)) n++
  }
  return n
}

/**
 * Count unwatched aired episodes that are on disk vs missing.
 * @param {{ media?: { id?: number }, progress?: number, latestAired?: number, behind?: number }} card
 * @param {Record<string, boolean>} [map]
 * @returns {{ ready: number, missing: number, behind: number }}
 */
export function countBehindDisk (card, map = localDiskMap.value) {
  const id = card?.media?.id
  const progress = Math.max(0, Number(card?.progress) || 0)
  const aired = Math.max(0, Number(card?.latestAired) || 0)
  const behind = Math.max(0, Number(card?.behind) || Math.max(0, aired - progress))
  if (id == null || behind <= 0) return { ready: 0, missing: 0, behind: 0 }

  let ready = 0
  const end = fileEpisode(Math.min(aired, progress + behind), id)
  for (let ep = fileEpisode(progress, id) + 1; ep <= end; ep++) {
    if (isOnDisk(id, ep, map)) ready++
  }
  return { ready, missing: Math.max(0, behind - ready), behind }
}

/**
 * Queue a scan of cards' missing episodes against local torrents.
 * @param {Array<{ media?: { id?: number }, nextEpisode?: number, progress?: number, latestAired?: number, behind?: number }>} [cards]
 */
export function scheduleLocalDiskScan (cards) {
  if (Array.isArray(cards)) lastCards = cards
  if (scanTimer) clearTimeout(scanTimer)
  scanTimer = setTimeout(() => {
    scanTimer = null
    scanLocalDisk(lastCards).catch((e) => debug('scan failed', e))
  }, 400)
  scanTimer.unref?.()
}

/**
 * @param {Array<{ media?: { id?: number }, nextEpisode?: number, progress?: number, latestAired?: number, behind?: number }>} cards
 */
export async function scanLocalDisk (cards = lastCards) {
  if (scanning) {
    scheduleLocalDiskScan(cards)
    return localDiskMap.value
  }
  scanning = true
  try {
    /** @type {Map<string, { id: number, ep: number }>} */
    const targets = new Map()
    for (const card of cards || []) {
      const id = card?.media?.id
      if (id == null) continue
      const progress = Math.max(0, Number(card.progress) || 0)
      const aired = Math.max(0, Number(card.latestAired) || 0)
      const behind = Math.max(0, Number(card.behind) || Math.max(0, aired - progress))
      // Probe recently watched episodes so "On disk" still counts files after catch-up.
      const watchedEnd = fileEpisode(progress, id)
      const watchedStart = Math.max(firstEpisode(id), watchedEnd - MAX_BEHIND_SCAN + 1)
      for (let ep = watchedStart; ep <= watchedEnd; ep++) {
        targets.set(localDiskKey(id, ep), { id, ep })
      }
      if (behind <= 0) {
        // Still check nextEpisode when caught up on aired but next is known
        const next = Number(card.nextEpisode)
        if (Number.isFinite(next) && next > watchedEnd) {
          targets.set(localDiskKey(id, next), { id, ep: next })
        }
        continue
      }
      const start = watchedEnd + 1
      const end = fileEpisode(Math.min(aired || (progress + behind), progress + Math.min(behind, MAX_BEHIND_SCAN)), id)
      for (let ep = start; ep <= end; ep++) {
        targets.set(localDiskKey(id, ep), { id, ep })
      }
    }
    if (!targets.size) {
      if (Object.keys(localDiskMap.value || {}).length) localDiskMap.value = {}
      return localDiskMap.value
    }

    const { isAlreadyLocal } = await import('./enqueue.js')
    const entries = [...targets.values()]
    const results = await Promise.all(
      entries.map(async ({ id, ep }) => {
        const ok = await isAlreadyLocal(id, ep)
        return [localDiskKey(id, ep), ok]
      })
    )
    /** @type {Record<string, boolean>} */
    const next = {}
    for (const [k, ok] of results) {
      if (ok) next[k] = true
    }
    const prev = localDiskMap.value || {}
    const nextKeys = Object.keys(next)
    const prevKeys = Object.keys(prev)
    let changed = nextKeys.length !== prevKeys.length
    if (!changed) {
      for (let i = 0; i < nextKeys.length; i++) {
        if (!prev[nextKeys[i]]) { changed = true; break }
      }
    }
    if (changed) localDiskMap.value = next
    debug(`local disk scan: ${nextKeys.length}/${entries.length} on disk`)
    return changed ? next : prev
  } finally {
    scanning = false
  }
}

/** Watch torrent stores so the progress bar updates when downloads finish. */
export async function startLocalDiskWatch () {
  if (torrentWatchStarted) return
  torrentWatchStarted = true
  try {
    const mod = await import('@/modules/torrent.js')
    const bump = () => scheduleLocalDiskScan()
    mod.stagingTorrents.subscribe(bump)
    mod.seedingTorrents.subscribe(bump)
    mod.completedTorrents.subscribe(bump)
    mod.loadedTorrent.subscribe(bump)
    // And when the Library's own list changes (a folder scanned, a Usenet download saved).
    libraryDiskMap.subscribe(bump)
  } catch (e) {
    torrentWatchStarted = false
    debug('local disk watch failed', e)
  }
}
