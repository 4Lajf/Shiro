/**
 * Persisted index of local sidecar audio tracks (e.g. external `.pol.m4a` dub/voiceover tracks)
 * discovered inside Library folders, mapped to `(mediaId, episode)` so Shiro can:
 * - Surface local dub/audio availability on the Releases tab
 * - Auto-attach matching local external audio tracks when playing a local video OR streaming a release.
 */
import { writable } from 'simple-store-svelte'
import { cache, caches } from '@/modules/cache.js'
import { episodeNumber } from '@/modules/anime/joinedFile.js'

const AUDIO_MAP_CACHE_KEY = 'libraryAudioMap'

/**
 * @typedef {{
 *   mediaId: number,
 *   episode: number,
 *   mtime?: number,
 *   size?: number,
 *   language?: string,
 *   languageLabel?: string,
 *   group?: string,
 *   label?: string,
 *   name?: string,
 *   span?: { first: number, last: number }
 * }} SidecarAudioEntry
 */

/** @type {import('simple-store-svelte').Writable<Record<string, SidecarAudioEntry>>} */
export const libraryAudioMap = writable({})

/**
 * Optional one-shot hint when the viewer launches a release asking Shiro to auto-select
 * a specific local external audio track once playback loads.
 * @type {import('simple-store-svelte').Writable<{ mediaId: number, episode: number, path?: string, autoSelect?: boolean } | null>}
 */
export const pendingAudioSelection = writable(null)

/** Load persisted sidecar audio map from GENERAL cache. */
export function loadAudioMap () {
  const raw = cache.getEntry(caches.GENERAL, AUDIO_MAP_CACHE_KEY)
  libraryAudioMap.value = raw && typeof raw === 'object' ? raw : {}
}

/** Persist current sidecar audio map to GENERAL cache. */
export function persistAudioMap () {
  cache.setEntry(caches.GENERAL, AUDIO_MAP_CACHE_KEY, libraryAudioMap.value)
}

/**
 * Upsert scanned sidecar audio entries into `libraryAudioMap`.
 * @param {Array<SidecarAudioEntry & { path: string }>} entries
 */
export function upsertAudioEntries (entries = []) {
  if (!Array.isArray(entries) || !entries.length) return
  const next = { ...libraryAudioMap.value }
  let changed = false
  for (const item of entries) {
    const filePath = String(item?.path || '').trim()
    const mediaId = Number(item?.mediaId)
    const episode = episodeNumber(item?.episode)
    if (!filePath || !Number.isSafeInteger(mediaId) || mediaId <= 0 || episode == null) continue
    const prev = next[filePath]
    const record = {
      mediaId,
      episode,
      mtime: Number(item.mtime) || 0,
      size: Number(item.size) || 0,
      language: String(item.language || ''),
      languageLabel: String(item.languageLabel || ''),
      group: String(item.group || ''),
      label: String(item.label || ''),
      name: String(item.name || filePath.split(/[\\/]/).pop() || ''),
      ...(item.span ? { span: item.span } : {}),
      ...(item.unsure ? { unsure: true } : {})
    }
    if (!prev || JSON.stringify(prev) !== JSON.stringify(record)) {
      next[filePath] = record
      changed = true
    }
  }
  if (changed) {
    libraryAudioMap.value = next
    persistAudioMap()
  }
}

/**
 * Remove stale sidecar audio entries by path.
 * @param {string[]} paths
 */
export function removeAudioPaths (paths = []) {
  if (!Array.isArray(paths) || !paths.length) return
  const next = { ...libraryAudioMap.value }
  let changed = false
  for (const p of paths) {
    if (p in next) {
      delete next[p]
      changed = true
    }
  }
  if (changed) {
    libraryAudioMap.value = next
    persistAudioMap()
  }
}

/**
 * Return all indexed local sidecar audio tracks matching `(mediaId, episode)`.
 * @param {number} mediaId
 * @param {number} episode
 * @param {Record<string, SidecarAudioEntry>} [map]
 * @returns {Array<SidecarAudioEntry & { path: string }>}
 */
export function audioTracksForEpisode (mediaId, episode, map = libraryAudioMap.value) {
  const id = Number(mediaId)
  const ep = Number(episode)
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(ep) || ep < 0) return []
  const out = []
  for (const [filePath, entry] of Object.entries(map || {})) {
    if (!entry || Number(entry.mediaId) !== id) continue
    const exact = Number(entry.episode) === ep
    const first = Number(entry.span?.first)
    const last = Number(entry.span?.last)
    const inSpan = Number.isFinite(first) && Number.isFinite(last) && ep >= first && ep <= last
    if (!exact && !inSpan) continue
    out.push({ path: filePath, ...entry })
  }
  out.sort((a, b) => String(a.name || a.path).localeCompare(String(b.name || b.path)))
  return out
}

/**
 * Verify tracked sidecar audio paths against disk and prune missing ones.
 * @param {(path: string) => Promise<boolean>} existsFn
 * @returns {Promise<{ removed: string[] }>}
 */
export async function verifyAudioMap (existsFn) {
  const map = libraryAudioMap.value || {}
  const paths = Object.keys(map)
  if (!paths.length) return { removed: [] }
  const removed = []
  const CONCURRENCY = 32
  for (let i = 0; i < paths.length; i += CONCURRENCY) {
    const chunk = paths.slice(i, i + CONCURRENCY)
    const res = await Promise.all(chunk.map((p) => existsFn(p)))
    for (let j = 0; j < chunk.length; j++) {
      if (!res[j]) removed.push(chunk[j])
    }
  }
  if (removed.length) removeAudioPaths(removed)
  return { removed }
}
