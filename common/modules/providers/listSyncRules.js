/**
 * Episode progress & list-sync rules ported from lycoris.cafe v2
 * (`src/lib/server/providers/sync.ts` & `src/lib/shared/player/progress.ts`).
 *
 * Pure and import-free so plain Node selftests cover every transition deterministically.
 *
 * Invariants:
 * - Progress only ever increases; an episode already at or behind the list's progress never triggers a write.
 * - `COMPLETED` entries are NEVER downgraded or overwritten by ordinary playback (only an explicit `REPEATING`
 *   rewatch advances/re-completes them).
 * - `PAUSED` and `DROPPED` statuses are NEVER overwritten to `CURRENT`; only progress moves up if higher.
 * - `totalEpisodes` is the show's own count, never the newest episode out: a show with no count is never completed by playback,
 *   while the last episode of one with a count completes it, also on the day it airs.
 * - `REPEATING` stays `REPEATING` until reaching `totalEpisodes`, then becomes `COMPLETED` with `repeat + 1`.
 * - Short accidental opens (< 60s on normal episodes, < 15% on shorts, 10s floor on tiny clips) do not count
 *   as meaningful watch progress for Continue Watching.
 */

export const WATCH_COMMIT_MIN_SECONDS = 60
export const WATCH_COMMIT_MIN_RATIO = 0.15
export const WATCH_COMMIT_SHORT_FLOOR_SECONDS = 10
export const COMPLETION_DEFAULT_RATIO = 0.85

const KEEP_STATUS = new Set(['PAUSED', 'DROPPED', 'REPEATING', 'COMPLETED'])

/**
 * Real playback seconds required before a newly opened episode counts as genuine watch progress
 * rather than a quick preview/accidental click.
 * @param {number | null | undefined} durationSec
 * @returns {number}
 */
export function watchCommitThresholdSeconds (durationSec) {
  const dur = Number(durationSec)
  if (!Number.isFinite(dur) || dur <= 0) return WATCH_COMMIT_MIN_SECONDS
  const shortFloor = Math.min(WATCH_COMMIT_SHORT_FLOOR_SECONDS, dur * 0.5)
  return Math.min(WATCH_COMMIT_MIN_SECONDS, Math.max(shortFloor, dur * WATCH_COMMIT_MIN_RATIO))
}

/**
 * True when `positionSec` is deep enough to count as genuine watch progress.
 * @param {number | null | undefined} positionSec
 * @param {number | null | undefined} durationSec
 * @returns {boolean}
 */
export function isMeaningfulWatchPosition (positionSec, durationSec) {
  const pos = Number(positionSec)
  if (!Number.isFinite(pos) || pos <= 0) return false
  return pos >= watchCommitThresholdSeconds(durationSec)
}

/**
 * Compute the next list update that brings `current` up to `target.progress`, or `null` when
 * the list should not be touched.
 *
 * @param {{ status?: string | null, progress?: number | null, repeat?: number | null } | null | undefined} current
 * @param {{ progress: number, totalEpisodes?: number | null, mediaStatus?: string | null }} target
 * @returns {{ status?: string, progress: number, repeat?: number } | null}
 */
export function nextListState (current, target) {
  const rawProgress = Math.floor(Number(target?.progress))
  if (!Number.isFinite(rawProgress) || rawProgress <= 0) return null

  const totalEpisodes = Number(target?.totalEpisodes) > 0 ? Math.floor(Number(target.totalEpisodes)) : null
  const progress = totalEpisodes ? Math.min(rawProgress, totalEpisodes) : rawProgress
  if (progress <= 0) return null

  const curStatus = current?.status ? String(current.status).toUpperCase() : null
  const curProgress = Number.isFinite(Number(current?.progress)) ? Math.max(0, Math.floor(Number(current.progress))) : 0
  const curRepeat = Number.isFinite(Number(current?.repeat)) ? Math.max(0, Math.floor(Number(current.repeat))) : 0
  const mediaStatus = String(target?.mediaStatus || '').toUpperCase()

  // Never touch an already-completed anime (watching an old episode or movie again must never
  // move it back to Watching or pollute Continue Watching; explicit rewatches use REPEATING).
  if (curStatus === 'COMPLETED') return null

  // Monotonic guard: progress never moves backwards or repeats an already-recorded episode.
  // Exception: when REPEATING finishes the final episode (progress === totalEpisodes) and
  // curProgress was already equal to totalEpisodes (rare edge), or single-ep rewatch.
  const reachesEnd = Boolean(totalEpisodes && progress >= totalEpisodes && mediaStatus !== 'NOT_YET_RELEASED')
  if (current && curProgress >= progress) {
    if (curStatus === 'REPEATING' && reachesEnd) {
      return { status: 'COMPLETED', progress, repeat: curRepeat + 1 }
    }
    return null
  }

  if (curStatus === 'REPEATING') {
    if (reachesEnd) {
      return { status: 'COMPLETED', progress, repeat: curRepeat + 1 }
    }
    return { status: 'REPEATING', progress, repeat: curRepeat }
  }

  // PAUSED and DROPPED keep their existing status; only progress moves forward.
  if (curStatus && KEEP_STATUS.has(curStatus)) {
    return { status: curStatus, progress, repeat: curRepeat }
  }

  // New entry, PLANNING, or CURRENT -> advance to CURRENT (or COMPLETED on the final episode).
  return {
    status: reachesEnd ? 'COMPLETED' : 'CURRENT',
    progress,
    repeat: curRepeat
  }
}

/**
 * Whether a list site could not be reached or was failing, which says nothing about the change: it is worth sending again. Any other
 * answer (not signed in, not allowed) is the site's own.
 * @param {any} failure what a request failed with: the error or the response it threw, or the answer with its `errors`
 * @returns {boolean}
 */
export function siteIsFailing (failure) {
  if (!failure) return false
  const error = Array.isArray(failure.errors) ? failure.errors[0] : failure
  const status = Number(error?.status) || 0
  if (status) return status < 400 || status === 408 || status === 429 || status >= 500 // below 400: a page in place of an answer
  // No status: no answer at all. A plain Error is the MyAnimeList client's own word that it was refused.
  return Array.isArray(failure.errors) || ['TypeError', 'TimeoutError', 'AbortError'].includes(error?.name)
}

/**
 * A show's entry after a save. The answer names only what the save named (MyAnimeList's) or everything (AniList's): what it leaves
 * out is what the entry already had, never nothing.
 * @param {Record<string, any> | null | undefined} entry the entry before the save
 * @param {Record<string, any>} saved the site's answer
 */
export function mergeSavedEntry (entry, saved) {
  return { ...(entry || {}), ...Object.fromEntries(Object.entries(saved || {}).filter(([, value]) => value !== undefined)) }
}

/**
 * Safe merge rule when pushing a local-list entry to a remote account (AniList/MAL):
 * never downgrade an existing COMPLETED entry or lower an existing remote progress count.
 *
 * @param {{ status?: string | null, progress?: number | null, repeat?: number | null } | null | undefined} remoteEntry
 * @param {{ status?: string | null, progress?: number | null, repeat?: number | null }} localEntry
 * @param {{ totalEpisodes?: number | null, mediaStatus?: string | null }} [meta]
 * @returns {{ status: string, progress: number, repeat: number } | null}
 */
export function mergeLocalEntryForRemote (remoteEntry, localEntry, meta = {}) {
  if (!localEntry) return null
  const remoteStatus = remoteEntry?.status ? String(remoteEntry.status).toUpperCase() : null
  const remoteProgress = Number.isFinite(Number(remoteEntry?.progress)) ? Math.max(0, Math.floor(Number(remoteEntry.progress))) : 0
  const remoteRepeat = Number.isFinite(Number(remoteEntry?.repeat)) ? Math.max(0, Math.floor(Number(remoteEntry.repeat))) : 0
  const localStatus = localEntry.status ? String(localEntry.status).toUpperCase() : 'CURRENT'
  const rawLocalProgress = Number.isFinite(Number(localEntry.progress)) ? Math.max(0, Math.floor(Number(localEntry.progress))) : 0
  const localRepeat = Number.isFinite(Number(localEntry.repeat)) ? Math.max(0, Math.floor(Number(localEntry.repeat))) : 0
  const totalEpisodes = Number(meta?.totalEpisodes) > 0 ? Math.floor(Number(meta.totalEpisodes)) : null
  const mediaStatus = String(meta?.mediaStatus || '').toUpperCase()
  const localProgress = totalEpisodes ? Math.min(rawLocalProgress, totalEpisodes) : rawLocalProgress
  const reachesEnd = Boolean(totalEpisodes && localProgress >= totalEpisodes && mediaStatus !== 'NOT_YET_RELEASED')

  if (remoteStatus === 'COMPLETED') {
    if (localStatus !== 'REPEATING') return null
    if (reachesEnd) {
      return {
        status: 'COMPLETED',
        progress: localProgress,
        repeat: Math.max(remoteRepeat + 1, localRepeat)
      }
    }
    return {
      status: 'REPEATING',
      progress: localProgress,
      repeat: Math.max(remoteRepeat, localRepeat)
    }
  }

  if (remoteEntry) {
    if (localStatus === 'REPEATING') {
      if (remoteStatus === 'REPEATING' && remoteProgress >= localProgress && !reachesEnd) return null
      if (reachesEnd) {
        return {
          status: 'COMPLETED',
          progress: localProgress,
          repeat: Math.max(remoteRepeat + 1, localRepeat)
        }
      }
      return {
        status: 'REPEATING',
        progress: localProgress,
        repeat: Math.max(remoteRepeat, localRepeat)
      }
    }
    if (remoteProgress > localProgress) return null
    if (remoteProgress === localProgress) {
      if (remoteStatus === localStatus) return null
      // Never downgrade an active/watched remote entry back to PLANNING.
      if (localStatus === 'PLANNING') return null
      return {
        status: localStatus,
        progress: localProgress,
        repeat: Math.max(remoteRepeat, localRepeat)
      }
    }
    // localProgress > remoteProgress
    if (localStatus === 'PAUSED' || localStatus === 'DROPPED' || localStatus === 'COMPLETED') {
      return {
        status: localStatus,
        progress: localProgress,
        repeat: Math.max(remoteRepeat, localRepeat)
      }
    }
    const next = nextListState(remoteEntry, {
      progress: localProgress,
      totalEpisodes,
      mediaStatus
    })
    if (!next) return null
    return {
      status: next.status || remoteStatus || localStatus,
      progress: next.progress,
      repeat: Math.max(next.repeat ?? 0, localRepeat)
    }
  }

  if (localProgress > 0) {
    if (localStatus === 'PAUSED' || localStatus === 'DROPPED' || localStatus === 'COMPLETED' || localStatus === 'REPEATING') {
      return {
        status: localStatus === 'REPEATING' && reachesEnd ? 'COMPLETED' : localStatus,
        progress: localProgress,
        repeat: localStatus === 'REPEATING' && reachesEnd ? Math.max(1, localRepeat) : localRepeat
      }
    }
    const next = nextListState(null, {
      progress: localProgress,
      totalEpisodes,
      mediaStatus
    })
    if (!next) return null
    return {
      status: next.status || localStatus,
      progress: next.progress,
      repeat: Math.max(next.repeat ?? 0, localRepeat)
    }
  }

  return {
    status: localStatus,
    progress: 0,
    repeat: localRepeat
  }
}
