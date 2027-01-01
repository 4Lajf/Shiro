/**
 * Shared helpers for ordering, sizing, and visually encoding
 * followed AniList users on a show's details page.
 *
 * Pure JS (no Svelte/DOM imports) so Following.svelte, FollowingActivity.svelte,
 * User.svelte, and Node selftests all share the exact same rules.
 */

export const FOLLOWING_STATUS_ORDER = {
  COMPLETED: 0,
  REPEATING: 1,
  CURRENT: 2,
  PAUSED: 3,
  PLANNING: 4,
  DROPPED: 5
}

const UNKNOWN_STATUS_RANK = 99

/** @param {string | null | undefined} status */
export function followingStatusRank (status) {
  if (status && Object.prototype.hasOwnProperty.call(FOLLOWING_STATUS_ORDER, status)) {
    return FOLLOWING_STATUS_ORDER[status]
  }
  return UNKNOWN_STATUS_RANK
}

/**
 * Whether a time lies in what is known of a date (a year, a year and month, or a day): then it is the better answer to when.
 * @param {{ year?: number | null, month?: number | null, day?: number | null }} c @param {Date} at
 */
const liesIn = (c, at) => at.getFullYear() === Number(c.year) &&
  (!(Number(c.month) > 0) || (at.getMonth() === Number(c.month) - 1 && (!(Number(c.day) > 0) || at.getDate() === Number(c.day))))

/**
 * Comparable timestamp (ms) for when a COMPLETED entry was finished.
 * Prefers AniList's `completedAt` fuzzy date; falls back to `updatedAt` when unset.
 * Entries with no date return -Infinity so they sort last in descending (newest-first) order.
 * @param {{ completedAt?: { year?: number | null, month?: number | null, day?: number | null }, updatedAt?: number } | null | undefined} entry
 */
export function completedTimestamp (entry) {
  const c = entry?.completedAt
  const updated = Number(entry?.updatedAt)
  if (c && Number(c.year) > 0) {
    const isWhole = Number(c.month) > 0 && Number(c.day) > 0
    const year = Number(c.year)
    const month = Number(c.month) > 0 ? Number(c.month) - 1 : 0
    const day = Number(c.day) > 0 ? Number(c.day) : 1
    if (isWhole || !(updated > 0) || !liesIn(c, new Date(updated * 1_000))) return Date.UTC(year, month, day)
  }
  if (updated > 0) return updated * 1_000
  return Number.NEGATIVE_INFINITY
}

/**
 * Sort followed entries by watch status (furthest along first):
 * - COMPLETED entries sort by completed date descending (most recently finished first).
 * - Other statuses sort by episodes watched descending, then repeat count, most recent update, and username.
 * @param {any} a
 * @param {any} b
 */
export function compareFollowing (a, b) {
  const rankDiff = followingStatusRank(a?.status) - followingStatusRank(b?.status)
  if (rankDiff !== 0) return rankDiff

  if (a?.status === 'COMPLETED') {
    const completedDiff = completedTimestamp(b) - completedTimestamp(a)
    if (completedDiff !== 0) return completedDiff

    const updatedDiff = (Number(b?.updatedAt) || 0) - (Number(a?.updatedAt) || 0)
    if (updatedDiff !== 0) return updatedDiff

    const repeatDiff = (Number(b?.repeat) || 0) - (Number(a?.repeat) || 0)
    if (repeatDiff !== 0) return repeatDiff

    return String(a?.user?.name || '').localeCompare(String(b?.user?.name || ''), undefined, { sensitivity: 'base' })
  }

  const progDiff = (Number(b?.progress) || 0) - (Number(a?.progress) || 0)
  if (progDiff !== 0) return progDiff

  const repeatDiff = (Number(b?.repeat) || 0) - (Number(a?.repeat) || 0)
  if (repeatDiff !== 0) return repeatDiff

  const updatedDiff = (Number(b?.updatedAt) || 0) - (Number(a?.updatedAt) || 0)
  if (updatedDiff !== 0) return updatedDiff

  return String(a?.user?.name || '').localeCompare(String(b?.user?.name || ''), undefined, { sensitivity: 'base' })
}

/**
 * Filter out the viewer, deduplicate one entry per user, and sort by status and progress/completion date.
 * @param {any[] | null | undefined} mediaList
 * @param {number | null | undefined} [viewerId]
 */
export function dedupeAndSortFollowing (mediaList, viewerId = null) {
  if (!Array.isArray(mediaList) || !mediaList.length) return []
  /** @type {Map<string | number, any>} */
  const map = new Map()
  for (const item of mediaList) {
    if (!item?.user) continue
    if (viewerId != null && item.user.id === viewerId) continue
    const key = item.user.id ?? item.user.name
    if (key == null) continue
    map.set(key, item)
  }
  return [...map.values()].sort(compareFollowing)
}

/**
 * Compute how many equal-width avatar slots fit in one horizontal row of `containerWidth` px.
 * @param {number} containerWidth
 * @param {number} itemWidth
 * @param {number} gapWidth
 * @param {number} [fallback=8]
 */
export function computeRowCapacity (containerWidth, itemWidth, gapWidth, fallback = 8) {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0 || !Number.isFinite(itemWidth) || itemWidth <= 0) {
    return Math.max(1, Math.floor(Number(fallback) || 8))
  }
  const safeGap = Math.max(0, Number.isFinite(gapWidth) ? gapWidth : 0)
  return Math.max(1, Math.floor((containerWidth + safeGap) / (itemWidth + safeGap)))
}

/**
 * Compute how many avatars fit in a single horizontal row of `containerWidth` px.
 * Shows every person when all fit; otherwise reserves one slot for the "+N" circle.
 * @param {number} totalPeople
 * @param {number} containerWidth
 * @param {number} itemWidth
 * @param {number} gapWidth
 * @param {number} [fallback=8]
 */
export function computeVisibleFaceCount (totalPeople, containerWidth, itemWidth, gapWidth, fallback = 8) {
  const total = Math.max(0, Math.floor(Number(totalPeople) || 0))
  if (total === 0) return 0
  if (!Number.isFinite(containerWidth) || containerWidth <= 0 || !Number.isFinite(itemWidth) || itemWidth <= 0) {
    return Math.min(total, Math.max(1, fallback))
  }
  const capacity = computeRowCapacity(containerWidth, itemWidth, gapWidth, fallback)
  if (total <= capacity) return total
  return Math.max(1, capacity - 1)
}

/**
 * Compute ring progress percentage, subtle dimming, and compact bottom micro-badge
 * for a friend's avatar in the hero strip.
 * @param {{ status?: string, progress?: number, repeat?: number } | null | undefined} user
 * @param {number | null | undefined} [totalEpisodes]
 * @returns {{ status: string, ringPercent: number, ringMuted: boolean, dimmed: boolean, badge: { kind: 'check' | 'repeat' | 'ep' | 'pause' | 'drop', text: string } | null }}
 */
export function followingAvatarVisual (user, totalEpisodes = null) {
  const status = String(user?.status || '')
  const progress = Math.max(0, Math.floor(Number(user?.progress) || 0))
  const total = Number(totalEpisodes) > 0 ? Number(totalEpisodes) : 0
  const hasRatio = progress > 0 && total > 0
  const ratioPct = hasRatio ? Math.min(100, Math.max(8, Math.round((progress / total) * 100))) : 0

  if (status === 'COMPLETED') {
    return {
      status,
      ringPercent: 100,
      ringMuted: false,
      dimmed: false,
      badge: { kind: 'check', text: '' }
    }
  }
  if (status === 'REPEATING') {
    return {
      status,
      ringPercent: hasRatio ? ratioPct : 100,
      ringMuted: progress === 0,
      dimmed: false,
      badge: { kind: 'repeat', text: progress > 0 ? `${progress}` : '' }
    }
  }
  if (status === 'CURRENT') {
    return {
      status,
      ringPercent: hasRatio ? ratioPct : 100,
      ringMuted: progress === 0,
      dimmed: false,
      badge: progress > 0 ? { kind: 'ep', text: progress >= 100 ? `E${progress}` : `Ep ${progress}` } : null
    }
  }
  if (status === 'PAUSED') {
    return {
      status,
      ringPercent: hasRatio ? ratioPct : 100,
      ringMuted: progress === 0,
      dimmed: false,
      badge: { kind: 'pause', text: progress > 0 ? `${progress}` : '' }
    }
  }
  if (status === 'PLANNING') {
    return {
      status,
      ringPercent: 100,
      ringMuted: true,
      dimmed: false,
      badge: null
    }
  }
  if (status === 'DROPPED') {
    return {
      status,
      ringPercent: hasRatio ? ratioPct : 100,
      ringMuted: progress === 0,
      dimmed: true,
      badge: { kind: 'drop', text: progress > 0 ? `${progress}` : '' }
    }
  }
  return {
    status,
    ringPercent: 0,
    ringMuted: true,
    dimmed: false,
    badge: null
  }
}

/**
 * Resolve the most accurate Date for a friend's list status timestamp.
 * For COMPLETED entries with an explicit `completedAt` fuzzy date on a different calendar day
 * than `updatedAt`, uses `completedAt` so score/note edits don't overwrite when they finished. One known only in part (a year, or a
 * year and month) that `updatedAt` falls in says no more than `updatedAt` does.
 * @param {{ status?: string, updatedAt?: number, completedAt?: { year?: number | null, month?: number | null, day?: number | null } } | null | undefined} user
 * @param {number} [nowMs]
 * @returns {Date | null}
 */
export function followingActivityDate (user, nowMs = Date.now()) {
  const updated = Number(user?.updatedAt) > 0 ? new Date(Number(user.updatedAt) * 1_000) : null
  const c = user?.completedAt
  if (user?.status === 'COMPLETED' && c && Number(c.year) > 0) {
    const year = Number(c.year)
    const month = Number(c.month) > 0 ? Number(c.month) - 1 : 0
    const day = Number(c.day) > 0 ? Number(c.day) : 1
    const completed = new Date(year, month, day)
    if (completed.getTime() <= nowMs) {
      if (updated && liesIn(c, updated)) return updated
      return completed
    }
  }
  return updated
}

/**
 * Plain-language activity line for a friend's hover card on this show, matching the Activity feed wording.
 * @param {{ status?: string, progress?: number } | null | undefined} user
 * @param {string | null | undefined} relativeTime e.g. "5 days ago"
 * @returns {string | null}
 */
export function formatFollowingActivityMeta (user, relativeTime) {
  const ago = String(relativeTime || '').trim()
  if (!ago) return null
  const status = String(user?.status || '')
  const progress = Math.max(0, Math.floor(Number(user?.progress) || 0))
  if (status === 'CURRENT') return progress > 0 ? `Watched ep ${progress} · ${ago}` : `Started watching · ${ago}`
  if (status === 'REPEATING') return progress > 0 ? `Rewatched ep ${progress} · ${ago}` : `Started rewatching · ${ago}`
  if (status === 'COMPLETED') return `Finished ${ago}`
  if (status === 'PAUSED') return progress > 0 ? `Paused at ep ${progress} · ${ago}` : `Paused ${ago}`
  if (status === 'PLANNING') return `Added to planning · ${ago}`
  if (status === 'DROPPED') return progress > 0 ? `Dropped at ep ${progress} · ${ago}` : `Dropped ${ago}`
  return `Updated ${ago}`
}
