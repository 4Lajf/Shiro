/**
 * Pure helpers for rendering an active cross-device playback handoff as the
 * highlighted leading item inside Home's "Continue Watching" row instead of
 * mixing it into the PC-offline / Wake-on-LAN status banner.
 *
 * Pure and import-free so plain-Node selftests cover it directly.
 */

export const HANDOFF_EXPIRY_MS = 30 * 60_000

/**
 * Determine whether a remote playback handoff should currently be surfaced.
 * @param {any} handoff
 * @param {{ configured?: boolean, dismissedAt?: number, now?: number }} [opts]
 */
export function isHandoffActive (handoff, { configured = true, dismissedAt = 0, now = Date.now() } = {}) {
  if (!configured || !handoff) return false
  const mediaId = Number(handoff.mediaId)
  if (!Number.isSafeInteger(mediaId) || mediaId <= 0) return false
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
  const ep = Math.max(1, Math.floor(Number(handoff.episode) || 1))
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
