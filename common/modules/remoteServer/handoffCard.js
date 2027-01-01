/**
 * Pure helpers for rendering an active cross-device playback handoff as the
 * highlighted leading item inside Home's "Continue Watching" row instead of
 * mixing it into the PC-offline / Wake-on-LAN status banner.
 *
 * Pure and import-free so plain-Node selftests cover it directly.
 */

export const HANDOFF_EXPIRY_MS = 30 * 60_000

/** Whether a place is the end of the episode: the player starts such an episode over. @param {unknown} time @param {unknown} duration in seconds */
export function isPlayedOut (time, duration) {
  const at = Number(time) || 0
  const length = Number(duration) || 0
  return length > 60 && (length - at <= 15 || at / length >= 0.98)
}

/** Whether so little is left that the episode is not offered to be continued: its end, or its ending where nothing else tells. @param {unknown} time @param {unknown} duration */
export function isAsGoodAsOver (time, duration) {
  return isPlayedOut(time, duration) || (Number(duration) > 60 && Number(time) / Number(duration) >= 0.94)
}

/**
 * Determine whether a remote playback handoff should currently be surfaced.
 * @param {any} handoff
 * @param {{ configured?: boolean, dismissedAt?: number, now?: number }} [opts]
 */
export function isHandoffActive (handoff, { configured = true, dismissedAt = 0, now = Date.now() } = {}) {
  if (!configured || !handoff) return false
  const mediaId = Number(handoff.mediaId)
  if (!Number.isSafeInteger(mediaId) || mediaId <= 0) return false
  if (isAsGoodAsOver(handoff.currentTime, handoff.duration)) return false // an older version sends these too
  const updatedAt = Number(handoff.updatedAt) || 0
  if (dismissedAt && updatedAt === dismissedAt) return false
  return (now - updatedAt) < HANDOFF_EXPIRY_MS
}

/**
 * Format playback position as `m:ss` (or `h:mm:ss` when >= 1 hour).
 * @param {number} sec
 */
export function formatHandoffTime (sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
  return `${m}:${String(r).padStart(2, '0')}`
}

/**
 * Concise friendly label for the device where playback happened.
 * @param {any} handoff
 */
export function formatHandoffDevice (handoff) {
  const raw = String(handoff?.deviceName || '').trim()
  if (raw) return raw
  const kind = String(handoff?.deviceKind || '').trim().toLowerCase()
  if (kind === 'tv') return 'TV'
  if (kind === 'phone' || kind === 'mobile') return 'Phone'
  if (kind === 'desktop' || kind === 'pc') return 'PC'
  return 'Other device'
}

/**
 * Fraction [0, 1] of the current episode watched on the other device, or null if duration is unknown.
 * @param {any} handoff
 */
export function handoffEpisodeProgress (handoff) {
  const cur = Math.max(0, Number(handoff?.currentTime) || 0)
  const dur = Math.max(0, Number(handoff?.duration) || 0)
  if (!(dur > 0) || !(cur > 0)) return null
  return Math.min(1, Math.max(0.03, cur / dur))
}

/**
 * Beside which of the PC's episodes a subtitle sent to a TV is saved: the one that TV plays from there. `''` for none, also when
 * the TV plays something the PC does not have. Only when nothing is known of any TV it is the one open here.
 * @param {{ deviceId?: string, remoteEpisodeId?: string } | null} handoff what a TV plays
 * @param {string} tvId the TV the subtitle goes to
 * @param {string} openHereId
 * @returns {string}
 */
export function subtitleSaveEpisodeId (handoff, tvId, openHereId) {
  if (!handoff) return openHereId || ''
  return handoff.deviceId === tvId ? handoff.remoteEpisodeId || '' : ''
}

/**
 * Build a MissedCard-compatible object carrying `card.handoff` so MissedPosterCard
 * renders it natively inside Continue Watching (even when the show isn't in catchUpCards).
 * @param {any} handoff
 * @param {any} [existingCard]
 * @param {any} [cachedMedia]
 */
export function buildHandoffCard (handoff, existingCard = null, cachedMedia = null) {
  if (!handoff) return null
  const mediaId = Number(handoff.mediaId)
  if (!Number.isSafeInteger(mediaId) || mediaId <= 0) return null
  const rawEp = Number(handoff.episode)
  const ep = Number.isFinite(rawEp) && rawEp >= 0 && handoff.episode !== '' && handoff.episode != null ? Math.floor(rawEp) : 1
  const titleText = String(handoff.title || '').trim() || `Anime #${mediaId}`
  const media = cachedMedia || existingCard?.media || {
    id: mediaId,
    title: { userPreferred: titleText, romaji: titleText, english: titleText },
    coverImage: {},
    format: 'TV',
    episodes: null,
    status: 'FINISHED'
  }
  const normalizedHandoff = {
    mediaId,
    episode: ep,
    ...(handoff.remoteEpisodeId ? { remoteEpisodeId: String(handoff.remoteEpisodeId) } : {}),
    currentTime: Math.max(0, Number(handoff.currentTime) || 0),
    duration: Math.max(0, Number(handoff.duration) || 0),
    paused: Boolean(handoff.paused),
    deviceId: String(handoff.deviceId || ''),
    deviceName: formatHandoffDevice(handoff),
    deviceKind: String(handoff.deviceKind || 'desktop').toLowerCase(),
    title: titleText,
    updatedAt: Number(handoff.updatedAt) || 0
  }
  if (existingCard) {
    return {
      ...existingCard,
      media: cachedMedia || existingCard.media,
      nextEpisode: ep,
      handoff: normalizedHandoff
    }
  }
  return {
    media,
    progress: Math.max(0, ep - 1),
    latestAired: Math.max(ep, Number(media?.episodes) || ep),
    behind: 1,
    nextEpisode: ep,
    upcomingEpisode: null,
    airingAtInfo: null,
    airsAtMs: null,
    handoff: normalizedHandoff
  }
}

/**
 * Pin the active handoff card at index 0 of Continue Watching and deduplicate any
 * lower copy of the same show.
 * @param {any[]} catchUpCards
 * @param {any} handoffCard
 */
export function mergeHandoffIntoCatchUp (catchUpCards, handoffCard) {
  const base = Array.isArray(catchUpCards) ? catchUpCards : []
  if (!handoffCard?.media?.id) return base
  const targetId = Number(handoffCard.media.id)
  return [handoffCard, ...base.filter((c) => Number(c?.media?.id) !== targetId)]
}
