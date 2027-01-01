/**
 * Pure filtering helpers for the Home "Today + Airing next" timeline.
 *
 * Unified across signed-in accounts and signed-out local lists: hide an anime from Today once
 * the viewer has already watched today's newest episode (`progress >= cardEpisode`), and prevent
 * stale already-watched past episodes from leaking into "Airing next".
 */

import { cardEpisode, listEpisode } from '../anime/nextEpisode.js'

/** A card's next episode as the list counts it, to be held against the progress. */
const nextCount = (card) => card?.nextEpisode == null ? null : listEpisode(cardEpisode(card), card.media?.id)

/**
 * Determine which episode number a Today/Airing card represents.
 * @param {any} card
 * @returns {number | null}
 */
export function resolveCardEpisodeNumber (card) {
  const raw = card?.dayEpisode ?? nextCount(card) ?? card?.upcomingEpisode ?? card?.latestAired
  const ep = Number(raw)
  return Number.isFinite(ep) && ep > 0 ? ep : null
}

/**
 * Read the viewer's real watched progress for a card, preferring live cached `mediaListEntry.progress`
 * or `localList` progress. Public schedule cards (`onList === false`) use synthetic `card.progress`
 * only to suppress "behind" badges, so they only count as watched when real list/local progress exists.
 * @param {any} card
 * @param {{ mediaById?: Record<string | number, any> | null, localProgressById?: ((id: number) => number | null | undefined) | null }} [opts]
 * @returns {number}
 */
export function resolveCardWatchedProgress (card, { mediaById = null, localProgressById = null } = {}) {
  const id = card?.media?.id
  const cached = id != null && mediaById ? (mediaById[id] || mediaById[String(id)] || null) : null
  const cachedProg = cached?.mediaListEntry?.progress
  if (cachedProg != null && Number.isFinite(Number(cachedProg))) return Math.max(0, Number(cachedProg))

  if (id != null && typeof localProgressById === 'function') {
    const localProg = localProgressById(Number(id))
    if (localProg != null && Number.isFinite(Number(localProg))) return Math.max(0, Number(localProg))
  }

  const entryProg = card?.media?.mediaListEntry?.progress
  if (entryProg != null && Number.isFinite(Number(entryProg))) return Math.max(0, Number(entryProg))

  if (card?.onList === false) return 0
  const cardProg = Number(card?.progress)
  return Number.isFinite(cardProg) ? Math.max(0, cardProg) : 0
}

/**
 * True when the viewer has already watched the episode represented by this Today card.
 * @param {any} card
 * @param {{ mediaById?: Record<string | number, any> | null, localProgressById?: ((id: number) => number | null | undefined) | null }} [opts]
 * @returns {boolean}
 */
export function isTodayCardWatched (card, { mediaById = null, localProgressById = null } = {}) {
  if (!card) return false
  const ep = resolveCardEpisodeNumber(card)
  if (ep == null) return false
  const progress = resolveCardWatchedProgress(card, { mediaById, localProgressById })
  return progress >= ep
}

/**
 * Filter Today cards for display on Home: hide any show whose newest episode today is already watched.
 * @param {Array<any>} todayCards
 * @param {{ mediaById?: Record<string | number, any> | null, localProgressById?: ((id: number) => number | null | undefined) | null }} [opts]
 * @returns {Array<any>}
 */
export function filterVisibleTodayCards (
  todayCards = [],
  { mediaById = null, localProgressById = null } = {}
) {
  const list = Array.isArray(todayCards) ? todayCards : []
  return list.filter((c) => !isTodayCardWatched(c, { mediaById, localProgressById }))
}

/**
 * Filter "Airing next" upcoming cards so shows already in Today are not duplicated and stale
 * already-watched past episodes do not reappear right after the divider once hidden from Today.
 * @param {Array<any>} airingCards
 * @param {{
 *   todayIdSet?: Set<any>,
 *   nowMs?: number,
 *   mediaById?: Record<string | number, any> | null,
 *   localProgressById?: ((id: number) => number | null | undefined) | null
 * }} [opts]
 * @returns {Array<any>}
 */
export function filterUpcomingAiringCards (
  airingCards = [],
  {
    todayIdSet = new Set(),
    nowMs = Date.now(),
    mediaById = null,
    localProgressById = null
  } = {}
) {
  return (Array.isArray(airingCards) ? airingCards : []).filter((c) => {
    if (todayIdSet.has(c?.media?.id)) return false
    if (Number.isFinite(c?.airsAtMs) && c.airsAtMs <= nowMs) {
      const ep = Number(c?.upcomingEpisode ?? nextCount(c) ?? c?.latestAired)
      if (Number.isFinite(ep) && ep > 0 && resolveCardWatchedProgress(c, { mediaById, localProgressById }) >= ep) {
        return false
      }
    }
    return true
  })
}
