/**
 * Heavy-backlog protection for unattended automatic downloads.
 *
 * When a viewer is heavily behind on airing shows (e.g. away for weeks, or turns automatic downloads on with
 * many unwatched episodes across their Watching list), AutoGrab must not try to download the whole backlog at
 * once. Instead it pauses automatic downloads, sets each behind show's automatic floor so only the latest
 * episode (and future episodes) will be downloaded automatically, and notifies the viewer that older episodes
 * can be downloaded manually.
 *
 * Pure, so plain-Node selftests cover it directly. Episodes, floors and the watched one are the show's own numbers (anime/nextEpisode.js).
 */
import { fileEpisode, firstEpisode } from '../../anime/nextEpisode.js'

/** The last watched episode of a list entry. */
const watchedTo = (entry) => fileEpisode(Math.max(0, Math.floor(Number(entry?.progress) || 0)), entry?.media?.id)

/** A single airing show with at least this many missing aired episodes counts as heavily behind. */
export const SHOW_BEHIND_LIMIT = 3

/** Total missing aired episodes across eligible airing shows at or above this counts as heavily behind. */
export const TOTAL_BEHIND_LIMIT = 6

/**
 * @typedef {{
 *   paused: boolean,
 *   pausedAt: number,
 *   missingCount: number,
 *   showCount: number,
 *   floors: Record<string, number>,
 *   acknowledgedFloors: Record<string, number>
 * }} BacklogState
 */

/**
 * Normalize persisted backlog state.
 * @param {any} raw
 * @returns {BacklogState}
 */
export function normalizeBacklogState (raw) {
  const v = raw && typeof raw === 'object' ? raw : {}
  /** @param {any} map */
  const cleanMap = (map) => {
    /** @type {Record<string, number>} */
    const out = {}
    if (!map || typeof map !== 'object') return out
    for (const [k, val] of Object.entries(map)) {
      const id = Number(k)
      const ep = Math.floor(Number(val))
      if (Number.isSafeInteger(id) && id > 0 && Number.isFinite(ep) && ep > 0) out[String(id)] = ep
    }
    return out
  }
  return {
    paused: v.paused === true,
    pausedAt: Number.isFinite(Number(v.pausedAt)) && Number(v.pausedAt) > 0 ? Number(v.pausedAt) : 0,
    missingCount: Math.max(0, Math.floor(Number(v.missingCount) || 0)),
    showCount: Math.max(0, Math.floor(Number(v.showCount) || 0)),
    floors: cleanMap(v.floors),
    acknowledgedFloors: cleanMap(v.acknowledgedFloors)
  }
}

/**
 * Automatic-download floor for a show: episodes `<= floor` are skipped by unattended checks (manual grabs ignore it).
 * @param {BacklogState | null | undefined} state
 * @param {number} anilistId
 * @returns {number}
 */
export function floorFor (state, anilistId) {
  const n = Number(state?.floors?.[String(Number(anilistId))])
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

/** The episode after a floor, the show's first where there is none. @param {number} floor @param {number} anilistId */
export const firstAfterFloor = (floor, anilistId) => floor > 0 ? floor + 1 : firstEpisode(anilistId)

/**
 * First episode an unattended check may consider for a show: `floor + 1` (or its first when no floor is stored).
 * @param {BacklogState | null | undefined} state
 * @param {number} anilistId
 * @returns {number}
 */
export function minAutoEpisodeFor (state, anilistId) {
  return firstAfterFloor(floorFor(state, anilistId), anilistId)
}

/**
 * Prune floors that no longer matter (the user caught up past the floor, or the show is no longer on the watched list
 * or no longer airing). Nothing stays stored forever.
 * @param {BacklogState} state
 * @param {Array<{ media?: any, progress?: number }>} entries
 * @param {{ airing?: (media: any) => boolean }} [opts]
 * @returns {BacklogState}
 */
export function pruneBacklogState (state, entries, { airing = () => true } = {}) {
  const cur = normalizeBacklogState(state)
  if (!Array.isArray(entries) || !entries.length) return cur
  const byId = new Map()
  for (const e of entries) {
    const id = Number(e?.media?.id)
    if (Number.isSafeInteger(id) && id > 0) byId.set(id, e)
  }
  let changed = false
  /** @type {Record<string, number>} */
  const floors = {}
  /** @type {Record<string, number>} */
  const acknowledgedFloors = {}
  for (const [k, floor] of Object.entries(cur.floors)) {
    const entry = byId.get(Number(k))
    const progress = watchedTo(entry)
    if (!entry || !airing(entry.media) || progress >= floor) {
      changed = true
      continue
    }
    floors[k] = floor
  }
  for (const [k, floor] of Object.entries(cur.acknowledgedFloors)) {
    const entry = byId.get(Number(k))
    const progress = watchedTo(entry)
    if (!entry || !airing(entry.media) || progress >= floor) {
      changed = true
      continue
    }
    acknowledgedFloors[k] = floor
  }
  if (!changed) return cur
  return { ...cur, floors, acknowledgedFloors }
}

/**
 * Assess how far behind the user is across eligible airing shows.
 *
 * Counts aired, unwatched, untaken episodes above any existing floor. Also checks whether the remaining
 * episodes are purely the already-acknowledged latest episodes after the user clicked Resume: resuming for
 * latest episodes must not immediately re-pause on those same latest episodes.
 *
 * @param {Array<{ media?: any, progress?: number }>} entries
 * @param {{
 *   latestAired: (media: any) => number,
 *   airing: (media: any) => boolean,
 *   taken?: (anilistId: number, episode: number) => boolean,
 *   perShowDisabled?: (anilistId: number) => boolean,
 *   state?: BacklogState | null,
 *   showLimit?: number,
 *   totalLimit?: number
 * }} opts
 * @returns {{
 *   heavilyBehind: boolean,
 *   totalMissing: number,
 *   showsBehind: number,
 *   behindShows: Array<{ anilistId: number, progress: number, latestAired: number, missing: number, unacknowledged: number }>
 * }}
 */
export function assessBacklog (entries, {
  latestAired,
  airing,
  taken = () => false,
  perShowDisabled = () => false,
  state = null,
  showLimit = SHOW_BEHIND_LIMIT,
  totalLimit = TOTAL_BEHIND_LIMIT
} = {}) {
  const cur = normalizeBacklogState(state)
  /** @type {Array<{ anilistId: number, progress: number, latestAired: number, missing: number, unacknowledged: number }>} */
  const behindShows = []
  let totalMissing = 0
  let totalUnacknowledged = 0
  let anyShowHeavy = false

  for (const entry of Array.isArray(entries) ? entries : []) {
    const media = entry?.media
    const id = Number(media?.id)
    if (!Number.isSafeInteger(id) || id <= 0) continue
    if (media?.format === 'MUSIC') continue
    if (perShowDisabled(id)) continue
    if (!airing(media)) continue

    const progress = watchedTo(entry)
    const aired = fileEpisode(Math.max(0, Math.floor(Number(latestAired(media)) || 0)), id)
    if (aired <= progress) continue

    const floor = floorFor(cur, id)
    const start = Math.max(progress + 1, firstAfterFloor(floor, id))
    if (start > aired) continue

    let missing = 0
    for (let ep = start; ep <= aired; ep++) {
      if (!taken(id, ep)) missing++
    }
    if (!missing) continue

    // If the user already acknowledged this show's backlog at `floor = aired - 1`, the single remaining
    // latest episode (`aired`) does not count toward triggering a fresh heavy-backlog pause.
    const ackFloor = Number(cur.acknowledgedFloors[String(id)]) || 0
    const isOnlyAcknowledgedLatest = missing === 1 && ackFloor >= aired - 1
    const unacknowledged = isOnlyAcknowledgedLatest ? 0 : missing

    behindShows.push({ anilistId: id, progress, latestAired: aired, missing, unacknowledged })
    totalMissing += missing
    totalUnacknowledged += unacknowledged
    if (unacknowledged >= showLimit) anyShowHeavy = true
  }

  const heavilyBehind = anyShowHeavy || totalUnacknowledged >= totalLimit
  return {
    heavilyBehind,
    totalMissing,
    showsBehind: behindShows.length,
    behindShows
  }
}

/**
 * Pause automatic downloads for a heavy backlog and set each behind show's floor to `latestAired - 1`,
 * so once resumed only the latest aired episode (and newer episodes as they air) will download automatically
 * while older backlog episodes remain available for manual download.
 *
 * @param {BacklogState} state
 * @param {ReturnType<typeof assessBacklog>} assessment
 * @param {number} [now]
 * @returns {BacklogState}
 */
export function applyHeavyBacklog (state, assessment, now = Date.now()) {
  const cur = normalizeBacklogState(state)
  const floors = { ...cur.floors }
  let skippedOlder = 0
  for (const show of assessment?.behindShows || []) {
    const nextFloor = Math.max(0, show.latestAired - 1)
    if (nextFloor > (floors[String(show.anilistId)] || 0)) {
      floors[String(show.anilistId)] = nextFloor
    }
    skippedOlder += Math.max(0, show.missing - 1)
  }
  return {
    ...cur,
    paused: true,
    pausedAt: Number(now) || Date.now(),
    missingCount: Math.max(assessment?.totalMissing || 0, skippedOlder),
    showCount: assessment?.showsBehind || 0,
    floors
  }
}

/**
 * Resume automatic downloads in latest-only mode: clears `paused` while keeping the backlog floors so
 * older episodes stay skipped for manual download and only the latest episodes download automatically.
 *
 * @param {BacklogState} state
 * @returns {BacklogState}
 */
export function resumeLatestOnly (state) {
  const cur = normalizeBacklogState(state)
  return {
    ...cur,
    paused: false,
    acknowledgedFloors: { ...cur.acknowledgedFloors, ...cur.floors }
  }
}

/**
 * Plain-English copy for the heavy-backlog notification and compact toolbar indicator.
 * @param {{ missingCount?: number, showCount?: number }} info
 */
export function backlogNoticeWords ({ missingCount = 0, showCount = 0 } = {}) {
  const eps = Math.max(0, Math.floor(Number(missingCount) || 0))
  const shows = Math.max(0, Math.floor(Number(showCount) || 0))
  const behindPart = eps > 0
    ? (shows > 1 ? `${eps} undownloaded across ${shows} shows` : `${eps} undownloaded`)
    : 'Heavy episode backlog'
  const compact = eps > 0
    ? `Latest only · ${eps} older skipped`
    : 'Latest episodes only'
  return {
    title: 'Latest episodes only',
    compact,
    message: `${behindPart}. Older episodes left for manual download.`,
    resumeLabel: 'Download latest'
  }
}
