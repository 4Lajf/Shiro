/**
 * Continue Watching wall sorting helpers.
 * @typedef {'recent' | 'behind' | 'title' | 'watched'} ContinueWatchSortMode
 */

/**
 * @param {import('../types.js').MissedCard} card
 * @param {import('./types.js').GrabEvent[] | null | undefined} grabQueue
 * @param {Record<string, boolean>} [diskMap]
 * @returns {boolean}
 */
export function isNextEpisodeReady (card, grabQueue, diskMap) {
  if (!card?.media?.id || card.nextEpisode == null) return false
  const id = card.media.id
  const ep = Number(card.nextEpisode)
  if (diskMap && diskMap[`${id}:${ep}`]) return true
  return (grabQueue || []).some(
    (ev) => ev?.anilistId === id && Number(ev.episode) === ep && ev.status === 'ready'
  )
}

/**
 * @param {import('../types.js').MissedCard} card
 */
function titleKey (card) {
  return card?.media?.title?.userPreferred
    || card?.media?.title?.romaji
    || card?.media?.title?.english
    || ''
}

/**
 * @param {import('../types.js').MissedCard} card
 */
function activityMs (card) {
  return Number(card?.lastActivityMs) || 0
}

/**
 * Sort Continue Watching cards.
 * Default `recent`: on-disk next episode first, then last watch / list update.
 * @param {import('../types.js').MissedCard[]} cards
 * @param {{ mode?: ContinueWatchSortMode, grabQueue?: import('./types.js').GrabEvent[], diskMap?: Record<string, boolean> }} [opts]
 * @returns {import('../types.js').MissedCard[]}
 */
export function sortCatchUpCards (cards, opts = {}) {
  const mode = opts.mode || 'recent'
  const queue = opts.grabQueue || []
  const diskMap = opts.diskMap || {}
  const list = [...(cards || [])]

  const byMode = (a, b) => {
    if (mode === 'title') {
      return titleKey(a).localeCompare(titleKey(b), undefined, { sensitivity: 'base' })
    }
    if (mode === 'watched') {
      if (a.progress !== b.progress) return b.progress - a.progress
      return titleKey(a).localeCompare(titleKey(b), undefined, { sensitivity: 'base' })
    }
    if (mode === 'behind') {
      if (b.behind !== a.behind) return b.behind - a.behind
      return titleKey(a).localeCompare(titleKey(b), undefined, { sensitivity: 'base' })
    }
    // recent (default): last activity, then title
    const aT = activityMs(a)
    const bT = activityMs(b)
    if (aT !== bT) return bT - aT
    return titleKey(a).localeCompare(titleKey(b), undefined, { sensitivity: 'base' })
  }

  list.sort((a, b) => {
    // Default (and only for recent): pin shows with next ep on disk
    if (mode === 'recent') {
      const aReady = isNextEpisodeReady(a, queue, diskMap) ? 1 : 0
      const bReady = isNextEpisodeReady(b, queue, diskMap) ? 1 : 0
      if (aReady !== bReady) return bReady - aReady
    }
    return byMode(a, b)
  })

  return list
}

/** @deprecated use sortCatchUpCards — kept for older imports */
export const sortContinueWatchingCards = sortCatchUpCards
