/**
 * Syncs Shiru's recent Continue Watching episodes to the Android TV / Google TV home screen
 * "Watch Next" row (`TvChannels.syncWatchNext`). Safe no-op on desktop and phones.
 */
import { SUPPORTS } from '@/modules/support.js'
import { ANDROID } from '@/modules/bridge.js'
import { mediaCache } from '@/modules/cache.js'
import { getAllAnimeProgress, onAnimeProgressSaved } from '@/modules/anime/animeprogress.js'

let initialized = false
let syncTimer = null

export function buildWatchNextPrograms (entries = [], cachedMedias = {}) {
  const seenShow = new Set()
  const sorted = [...(entries || [])]
    .filter((e) => e && Number(e.mediaId) > 0 && Number(e.safeduration) > 0)
    .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
  const out = []
  for (const e of sorted) {
    const mediaId = Number(e.mediaId)
    if (seenShow.has(mediaId)) continue
    const dur = Number(e.safeduration) || 0
    const cur = Number(e.currentTime) || 0
    // Skip episodes that are essentially finished (>= 94% watched)
    if (dur > 0 && cur / dur >= 0.94) continue
    const media = cachedMedias?.[mediaId] || null
    const title = media?.title?.userPreferred || media?.title?.english || media?.title?.romaji || e.name || ''
    if (!title) continue
    seenShow.add(mediaId)
    out.push({
      mediaId,
      episode: Number(e.episode) || 1,
      title,
      posterUrl: media?.bannerImage || media?.coverImage?.extraLarge || media?.coverImage?.large || '',
      currentTimeMs: Math.round(cur * 1000),
      durationMs: Math.round(dur * 1000),
      updatedAt: Number(e.updatedAt) || Date.now()
    })
    if (out.length >= 10) break
  }
  return out
}

export function scheduleTvWatchNextSync () {
  if (!SUPPORTS.isTV || typeof ANDROID.syncTvWatchNext !== 'function') return
  if (syncTimer) clearTimeout(syncTimer)
  syncTimer = setTimeout(() => {
    syncTimer = null
    const programs = buildWatchNextPrograms(getAllAnimeProgress(), mediaCache.value || {})
    ANDROID.syncTvWatchNext(programs).catch(() => {})
  }, 2000)
  syncTimer.unref?.()
}

export function initTvWatchNext () {
  if (initialized || !SUPPORTS.isTV) return
  initialized = true
  onAnimeProgressSaved(() => scheduleTvWatchNextSync())
  scheduleTvWatchNextSync()
}
