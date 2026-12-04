/**
 * Pure filtering helpers for the fullscreen Continue Watching page.
 */
import { isNextEpisodeReady } from './sortCatchUp.js'

/**
 * @typedef {'all' | 'ready' | 'downloading' | 'missing'} AvailabilityFilter
 * @typedef {{
 *   query?: string,
 *   availability?: AvailabilityFilter,
 *   format?: string,
 *   genre?: string,
 *   year?: string | number
 * }} CatchUpFilters
 */

/**
 * Whether the show's next unwatched episode is actively queued or downloading.
 * @param {import('../types.js').MissedCard} card
 * @param {import('./types.js').GrabEvent[] | null | undefined} grabQueue
 */
export function isNextEpisodeDownloading (card, grabQueue) {
  if (!card?.media?.id || card.nextEpisode == null) return false
  const id = card.media.id
  const ep = Number(card.nextEpisode)
  return (grabQueue || []).some(
    (ev) => ev?.anilistId === id && Number(ev.episode) === ep && (ev.status === 'downloading' || ev.status === 'queued')
  )
}

/**
 * Extract all title variants for case-insensitive matching.
 * @param {any} media
 */
function mediaSearchText (media) {
  if (!media) return ''
  const parts = [
    media.title?.userPreferred,
    media.title?.english,
    media.title?.romaji,
    media.title?.native,
    ...(Array.isArray(media.synonyms) ? media.synonyms : [])
  ]
  return parts.filter(Boolean).join(' ').toLowerCase()
}

/**
 * Collect distinct sorted filter options from the Continue Watching cards.
 * @param {import('../types.js').MissedCard[]} cards
 */
export function catchUpFilterOptions (cards) {
  const formats = new Set()
  const genres = new Set()
  const years = new Set()
  for (const card of cards || []) {
    const m = card?.media
    if (!m) continue
    if (m.format) formats.add(m.format)
    if (Array.isArray(m.genres)) {
      for (const g of m.genres) if (g) genres.add(g)
    }
    const y = m.seasonYear || m.startDate?.year
    if (y) years.add(Number(y))
  }
  return {
    formats: [...formats].sort(),
    genres: [...genres].sort((a, b) => a.localeCompare(b)),
    years: [...years].sort((a, b) => b - a)
  }
}

/**
 * Filter Continue Watching cards by search query, availability, format, genre, and year.
 * @param {import('../types.js').MissedCard[]} cards
 * @param {CatchUpFilters} filters
 * @param {{ grabQueue?: import('./types.js').GrabEvent[], diskMap?: Record<string, boolean> }} [ctx]
 */
export function filterCatchUpCards (cards, filters = {}, ctx = {}) {
  const query = String(filters.query || '').trim().toLowerCase()
  const availability = filters.availability || 'all'
  const format = filters.format || ''
  const genre = filters.genre || ''
  const year = filters.year ? Number(filters.year) : 0
  const queue = ctx.grabQueue || []
  const diskMap = ctx.diskMap || {}

  return (cards || []).filter((card) => {
    const m = card?.media
    if (!m) return false
    if (query && !mediaSearchText(m).includes(query)) return false
    if (format && m.format !== format) return false
    if (genre && !(Array.isArray(m.genres) && m.genres.includes(genre))) return false
    if (year && Number(m.seasonYear || m.startDate?.year || 0) !== year) return false

    if (availability !== 'all') {
      const ready = isNextEpisodeReady(card, queue, diskMap)
      if (availability === 'ready' && !ready) return false
      if (availability === 'downloading' && (ready || !isNextEpisodeDownloading(card, queue))) return false
      if (availability === 'missing' && ready) return false
    }
    return true
  })
}
