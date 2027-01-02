/**
 * Syncs Shiro's recent Continue Watching episodes to the Android TV / Google TV home screen
 * "Watch Next" row (`TvChannels.syncWatchNext`). Safe no-op on desktop and phones.
 */
import { SUPPORTS } from '@/modules/support.js'
import { ANDROID } from '@/modules/bridge.js'
import { mediaCache } from '@/modules/cache.js'
import { settings } from '@/modules/settings.js'
import { isHiddenByAdult } from '@/modules/anime/adultContent.js'
import { getAllAnimeProgress, onAnimeProgressSaved, onAnimeProgressMerged } from '@/modules/anime/animeprogress.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { remoteLibraryEpisodes } from './client.js'

const PREVIEW_CHANNEL_STORAGE_KEY = 'shiro:tvHadPreviewChannelPrograms'
let initialized = false
let syncTimer = null
let hadPreviewChannelPrograms = (() => {
  try { return typeof localStorage !== 'undefined' && localStorage.getItem(PREVIEW_CHANNEL_STORAGE_KEY) === '1' } catch { return false }
})()

function setHadPreviewChannelPrograms (val) {
  hadPreviewChannelPrograms = !!val
  try {
    if (typeof localStorage !== 'undefined') {
      if (hadPreviewChannelPrograms) localStorage.setItem(PREVIEW_CHANNEL_STORAGE_KEY, '1')
      else localStorage.removeItem(PREVIEW_CHANNEL_STORAGE_KEY)
    }
  } catch {}
}

/** A show's title in the viewer's language. @param {any} media */
const titleOf = (media) => media && (anilistClient.title(media) || media.title?.userPreferred || media.title?.english || media.title?.romaji)

export function buildWatchNextPrograms (entries = [], cachedMedias = {}, adult = settings.value.adult) {
  const seenShow = new Set()
  const sorted = [...(entries || [])]
    .filter((e) => e && Number(e.mediaId) > 0 && Number(e.safeduration) > 0)
    .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
  const out = []
  for (const e of sorted) {
    const mediaId = Number(e.mediaId)
    if (seenShow.has(mediaId)) continue
    seenShow.add(mediaId)
    const dur = Number(e.safeduration) || 0
    const cur = Number(e.currentTime) || 0
    // Skip episodes that are essentially finished (>= 94% watched); because the most recent
    // entry for this show is already finished, do not resurface an older unfinished episode.
    if (dur > 0 && cur / dur >= 0.94) continue
    const media = cachedMedias?.[mediaId] || null
    const title = titleOf(media) || e.name || ''
    if (!title || isHiddenByAdult(media, adult)) continue
    const epNum = Number(e.episode)
    out.push({
      mediaId,
      episode: Number.isFinite(epNum) ? epNum : 1,
      title,
      posterUrl: media?.coverImage?.extraLarge || media?.coverImage?.large || media?.bannerImage || '',
      currentTimeMs: Math.round(cur * 1000),
      durationMs: Math.round(dur * 1000),
      updatedAt: Number(e.updatedAt) || Date.now()
    })
    if (out.length >= 10) break
  }
  return out
}

export function buildPreviewChannelPrograms (remoteEpisodes = [], watchNextPrograms = [], cachedMedias = {}, adult = settings.value.adult) {
  const seen = new Set()
  const out = []
  const sortedRemote = [...(remoteEpisodes || [])]
    .filter((e) => e && Number(e.anilistId) > 0)
    .sort((a, b) => (Number(b.mtime) || 0) - (Number(a.mtime) || 0))
  for (const ep of sortedRemote) {
    const mediaId = Number(ep.anilistId)
    if (seen.has(mediaId)) continue
    const media = cachedMedias?.[mediaId] || null
    const title = titleOf(media) || ep.name || ''
    if (!title || isHiddenByAdult(media, adult)) continue
    seen.add(mediaId)
    const epNum = Number(ep.episode)
    out.push({
      mediaId,
      episode: Number.isFinite(epNum) ? epNum : 1,
      title,
      posterUrl: media?.coverImage?.extraLarge || media?.coverImage?.large || media?.bannerImage || ''
    })
    if (out.length >= 15) break
  }
  for (const item of watchNextPrograms || []) {
    if (out.length >= 15) break
    if (seen.has(item.mediaId)) continue
    seen.add(item.mediaId)
    out.push({
      mediaId: item.mediaId,
      episode: item.episode,
      title: item.title,
      posterUrl: item.posterUrl || ''
    })
  }
  return out
}

export function scheduleTvWatchNextSync () {
  if (!SUPPORTS.isTV) return
  if (syncTimer) clearTimeout(syncTimer)
  syncTimer = setTimeout(() => {
    syncTimer = null
    const cached = mediaCache.value || {}
    const programs = buildWatchNextPrograms(getAllAnimeProgress(), cached)
    if (typeof ANDROID.syncTvWatchNext === 'function') {
      ANDROID.syncTvWatchNext(programs).catch(() => {})
    }
    if (typeof ANDROID.syncTvPreviewChannel === 'function') {
      const channelPrograms = buildPreviewChannelPrograms(remoteLibraryEpisodes.value || [], programs, cached)
      if (channelPrograms.length) {
        setHadPreviewChannelPrograms(true)
        ANDROID.syncTvPreviewChannel(channelPrograms, 'Shiro: Library & Airing').catch(() => {})
      } else if (hadPreviewChannelPrograms) {
        setHadPreviewChannelPrograms(false)
        ANDROID.syncTvPreviewChannel([], 'Shiro: Library & Airing').catch(() => {})
      }
    }
  }, 2000)
  syncTimer.unref?.()
}

export function initTvWatchNext () {
  if (initialized || !SUPPORTS.isTV) return
  initialized = true
  onAnimeProgressSaved(() => scheduleTvWatchNextSync())
  onAnimeProgressMerged(() => scheduleTvWatchNextSync())
  remoteLibraryEpisodes.subscribe(() => scheduleTvWatchNextSync())
  let adult = settings.value.adult
  settings.subscribe((value) => {
    if (value.adult === adult) return
    adult = value.adult
    scheduleTvWatchNextSync()
  })
  scheduleTvWatchNextSync()
}
