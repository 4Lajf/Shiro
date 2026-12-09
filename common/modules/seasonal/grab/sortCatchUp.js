/**
 * Continue Watching wall sorting helpers.
 * @typedef {'recent' | 'ready' | 'behind' | 'title' | 'watched'} ContinueWatchSortMode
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

function hasAnyEpisodeOnDisk (card, grabQueue, diskMap, offlineMediaIds) {
  if (isNextEpisodeReady(card, grabQueue, diskMap)) return true
  const id = card?.media?.id
  if (id == null) return false
  if (offlineMediaIds && offlineMediaIds.has(Number(id))) return true
  if (!diskMap) return false
  const prefix = `${id}:`
  for (const key in diskMap) {
    if (diskMap[key] && key.startsWith(prefix)) return true
  }
  return false
}

/**
 * Sort Continue Watching cards.
 * Default `recent`: latest list update / watch activity first (newest first).
 * When `pinDownloaded` is true (non-TV, matching Library and R255), downloaded and
 * offline-saved shows are pinned before non-downloaded shows in every sort mode.
 * Explicit `pinDownloaded: false` (e.g. TV R528) always disables pinning, even for legacy `'ready'`.
 * @param {import('../types.js').MissedCard[]} cards
 * @param {{ mode?: ContinueWatchSortMode, pinDownloaded?: boolean, grabQueue?: import('./types.js').GrabEvent[], diskMap?: Record<string, boolean>, offlineMediaIds?: Set<number> | null }} [opts]
 * @returns {import('../types.js').MissedCard[]}
 */
export function sortCatchUpCards (cards, opts = {}) {
  const mode = opts.mode || 'recent'
  const pinDownloaded = opts.pinDownloaded !== undefined ? !!opts.pinDownloaded : mode === 'ready'
  const queue = opts.grabQueue || []
  const diskMap = opts.diskMap || {}
  const offlineMediaIds = opts.offlineMediaIds || null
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
      const aT = activityMs(a)
      const bT = activityMs(b)
      if (aT !== bT) return bT - aT
      return titleKey(a).localeCompare(titleKey(b), undefined, { sensitivity: 'base' })
    }
    const aT = activityMs(a)
    const bT = activityMs(b)
    if (aT !== bT) return bT - aT
    return titleKey(a).localeCompare(titleKey(b), undefined, { sensitivity: 'base' })
  }

  list.sort((a, b) => {
    if (pinDownloaded) {
      const aReady = hasAnyEpisodeOnDisk(a, queue, diskMap, offlineMediaIds) ? 1 : 0
      const bReady = hasAnyEpisodeOnDisk(b, queue, diskMap, offlineMediaIds) ? 1 : 0
      if (aReady !== bReady) return bReady - aReady
    }
    return byMode(a, b)
  })

  return list
}

