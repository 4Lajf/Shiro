/**
 * Smart storage auto-cleanup planner & executor for Shiro PC.
 *
 * Safety invariants:
 * - NEVER deletes active downloads, currently playing files, or pinned/favorited shows (when `keepFavorites` is true).
 * - NEVER deletes a file whose show and episode are only a guess (`unsure`).
 * - NEVER deletes a file that is no longer the one the Library listed (its size or date is another), or that came to this disk after
 *   the episode was watched: it was not the file that was watched.
 * - Every file path is verified against `isAllowedPath` (`libraryFs.isAllowedDeletePathReal`) before unlinking.
 * - Supports `dryRun: true` previews so users can see exactly what would be freed before confirming.
 */
import fs from 'node:fs/promises'
import path from 'node:path'

const DAY_MS = 86_400_000
const RECENT_MTIME_GRACE_MS = 10 * 60_000
/** How much later than the watching a file may have arrived: the clocks of the player and the disk are not read at once. */
const ARRIVAL_SLACK_MS = 60_000
const STAT_CONCURRENCY = 16
const GIB = 1024 * 1024 * 1024

function normComparePath (p) {
  const s = String(p || '').trim()
  if (!s) return ''
  const resolved = path.resolve(s)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/**
 * Pure deterministic cleanup planner.
 * @param {{
 *   episodes: Array<{ path: string, mediaId?: number | null, episode?: number | null, name?: string, size: number, mtime: number, watched?: boolean, watchedAt?: number, unsure?: boolean }>,
 *   activePaths?: Iterable<string>,
 *   pinnedMediaIds?: Iterable<number>,
 *   maxGb?: number,
 *   deleteWatchedDays?: number,
 *   keepFavorites?: boolean,
 *   nowMs?: number
 * }} opts
 */
export function planStorageCleanup (opts = {}) {
  const episodes = Array.isArray(opts.episodes) ? opts.episodes : []
  const activeSet = new Set([...(opts.activePaths || [])].map(normComparePath).filter(Boolean))
  const pinnedSet = new Set([...(opts.pinnedMediaIds || [])].map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0))
  const maxGb = Math.max(0, Number(opts.maxGb) || 0)
  const deleteWatchedDays = Math.max(0, Number(opts.deleteWatchedDays) || 0)
  const keepFavorites = opts.keepFavorites !== false
  const nowMs = Number(opts.nowMs) || Date.now()

  const totalBytesBefore = episodes.reduce((acc, e) => acc + Math.max(0, Number(e?.size) || 0), 0)
  const eligible = episodes.filter((e) => {
    if (!e?.path) return false
    if (e.unsure) return false // which episode it is, is a guess
    if (activeSet.has(normComparePath(e.path))) return false
    const mtime = Number(e.mtime) || 0
    if (mtime > 0 && (nowMs - mtime) < RECENT_MTIME_GRACE_MS) return false
    if (keepFavorites && e.mediaId != null && pinnedSet.has(Number(e.mediaId))) return false
    return true
  })

  const chosen = new Map()
  let remainingBytes = totalBytesBefore

  // Pass 1: watched episodes older than `deleteWatchedDays`
  // Always use `Math.max(watchedAt, mtime)` so a freshly re-downloaded rewatch file cannot be deleted using an old list date.
  if (deleteWatchedDays > 0) {
    const cutoff = nowMs - deleteWatchedDays * DAY_MS
    const watchedOld = eligible
      .filter((e) => {
        if (!e.watched || (Number(e.mtime) || 0) <= 0) return false
        const ageAt = Math.max(Number(e.watchedAt) || 0, Number(e.mtime) || 0)
        return ageAt > 0 && ageAt < cutoff
      })
      .sort((a, b) => Math.max(Number(a.watchedAt) || 0, Number(a.mtime) || 0) - Math.max(Number(b.watchedAt) || 0, Number(b.mtime) || 0))
    for (const e of watchedOld) {
      chosen.set(e.path, { ...e, reason: 'watched-age' })
      remainingBytes -= Math.max(0, Number(e.size) || 0)
    }
  }

  // Pass 2: enforce `maxGb` cap - trim oldest watched episodes only (never silently delete unwatched user files: R9).
  // Files with unknown age (`mtime <= 0`, such as freshly saved downloads not yet re-scanned) are skipped so
  // they never sort ahead of genuinely old files.
  const maxBytes = maxGb > 0 ? maxGb * GIB : 0
  if (maxBytes > 0 && remainingBytes > maxBytes) {
    const ordered = eligible
      .filter((e) => e.watched && !chosen.has(e.path) && (Number(e.mtime) || 0) > 0)
      .sort((a, b) => Math.max(Number(a.watchedAt) || 0, Number(a.mtime) || 0) - Math.max(Number(b.watchedAt) || 0, Number(b.mtime) || 0))
    for (const e of ordered) {
      if (remainingBytes <= maxBytes) break
      chosen.set(e.path, { ...e, reason: 'size-cap-watched' })
      remainingBytes -= Math.max(0, Number(e.size) || 0)
    }
  }

  const plan = [...chosen.values()]
  const freedBytes = plan.reduce((acc, e) => acc + Math.max(0, Number(e.size) || 0), 0)
  return {
    plan,
    freedBytes,
    totalBytesBefore,
    totalBytesAfter: Math.max(0, totalBytesBefore - freedBytes)
  }
}

/**
 * Whether the file on disk now is the one that was watched. Anything not known is a no, and the file stays.
 *
 * Windows keeps the modified date of a file that is copied or moved, so the date alone says nothing of when it came here. The
 * creation time does for a new file; one written over in place keeps that too, and only its change time moves.
 * @param {{ size: number, mtimeMs: number, birthtimeMs: number, ctimeMs: number } | null} now the file on disk
 * @param {{ size?: number, mtime?: number, watchedAt?: number }} listed what the Library knows of it
 */
export function isWatchedFile (now, listed) {
  if (!now || Number(now.size) !== Number(listed?.size) || !(Math.abs(Number(now.mtimeMs) - Number(listed?.mtime)) < 1)) return false
  const arrivedAt = Math.max(Number(now.birthtimeMs), Number(now.ctimeMs))
  return arrivedAt > 0 && arrivedAt <= (Number(listed?.watchedAt) || 0) + ARRIVAL_SLACK_MS
}

/**
 * The files of a plan made before (a dry run), deleted one call at a time so that what is playing is asked again for each: the rules have
 * chosen them, and only what protects a file is looked at again.
 */
const planned = (episodes, activePaths) => {
  const active = new Set([...(activePaths || [])].map(normComparePath))
  return episodes.filter((e) => e?.path && e.watched && !e.unsure && !active.has(normComparePath(e.path)))
}

/** The episodes with `watched` taken off every file that is not surely the watched one, so the plan counts it but never picks it. */
async function withWatchedFilesOnly (episodes, statFile) {
  const out = [...episodes]
  const watched = out.map((e, i) => i).filter((i) => out[i]?.watched && out[i].path)
  const next = async () => {
    for (let i = watched.pop(); i !== undefined; i = watched.pop()) {
      const now = await statFile(out[i].path).catch(() => null)
      if (!isWatchedFile(now, out[i])) out[i] = { ...out[i], watched: false }
    }
  }
  await Promise.all(Array.from({ length: STAT_CONCURRENCY }, next))
  return out
}

/**
 * Execute (or dry-run) a planned cleanup safely against Shiro's library path allowlist.
 * @param {{
 *   episodes: Array<any>,
 *   activePaths?: string[],
 *   pinnedMediaIds?: number[],
 *   maxGb?: number,
 *   deleteWatchedDays?: number,
 *   keepFavorites?: boolean,
 *   dryRun?: boolean,
 *   isPlanned?: boolean,
 *   nowMs?: number,
 *   isAllowedPath: (filePath: string) => Promise<{ allowed: boolean, realPath?: string }>,
 *   statFile?: (filePath: string) => Promise<import('node:fs').Stats>
 * }} opts
 * @returns {Promise<{ ok: true, dryRun: boolean, deleted: any[], failed: number, freedBytes: number, totalBytesBefore: number, totalBytesAfter: number }>}
 *   `isPlanned`: `episodes` are the files a dry run chose (`planned`); `failed`: how many files could not be deleted
 */
export async function executeStorageCleanup (opts) {
  const dryRun = opts?.dryRun === true
  const statFile = typeof opts?.statFile === 'function' ? opts.statFile : (p) => fs.stat(p)
  const episodes = await withWatchedFilesOnly(Array.isArray(opts?.episodes) ? opts.episodes : [], statFile)
  const { plan, totalBytesBefore } = opts?.isPlanned === true
    ? { plan: planned(episodes, opts.activePaths), totalBytesBefore: 0 }
    : planStorageCleanup({ ...opts, episodes })
  const activeRealSet = new Set()
  for (const p of (opts?.activePaths || [])) {
    if (!p) continue
    activeRealSet.add(normComparePath(p))
    try {
      const rp = await fs.realpath(String(p))
      activeRealSet.add(normComparePath(rp))
    } catch {}
  }
  const deleted = []
  let freedBytes = 0
  let failed = 0

  for (const item of plan) {
    const check = await opts.isAllowedPath(item.path).catch(() => ({ allowed: false }))
    if (!check?.allowed || !check.realPath) continue
    if (activeRealSet.has(normComparePath(check.realPath))) continue
    let unlinkTarget = check.realPath
    try {
      const lst = await fs.lstat(item.path)
      if (lst.isSymbolicLink()) {
        // Verify the symlink's own parent directory (resolved via realpath) is inside registered roots before unlinking.
        const resolvedLink = path.resolve(item.path)
        const parentReal = await fs.realpath(path.dirname(resolvedLink))
        const parentCheck = typeof opts.isParentInRoots === 'function'
          ? await opts.isParentInRoots(parentReal).catch(() => ({ allowed: false }))
          : { allowed: false }
        if (!parentCheck?.allowed) continue
        unlinkTarget = resolvedLink
        if ((Date.now() - lst.mtimeMs) < RECENT_MTIME_GRACE_MS) continue
      } else {
        const st = await statFile(check.realPath)
        // Looked at again: it may have been written over since the plan was made.
        if (!isWatchedFile(st, item) || (Date.now() - st.mtimeMs) < RECENT_MTIME_GRACE_MS) continue
      }
    } catch {
      continue
    }
    if (!dryRun) {
      try {
        await fs.unlink(unlinkTarget)
        deleted.push({ path: item.path, name: item.name || '', size: item.size || 0, reason: item.reason })
        freedBytes += Math.max(0, Number(item.size) || 0)
        // Best-effort tidy of an now-empty batch subdirectory (only if its parent is still inside a registered root,
        // never removing a registered root itself).
        try {
          const dir = path.dirname(unlinkTarget)
          const grandParent = path.dirname(dir)
          if (dir && grandParent && dir !== grandParent && typeof opts.isParentInRoots === 'function') {
            const gpCheck = await opts.isParentInRoots(grandParent).catch(() => ({ allowed: false }))
            if (gpCheck?.allowed) await fs.rmdir(dir)
          }
        } catch {}
      } catch {
        failed++
      }
    } else {
      deleted.push({ path: item.path, name: item.name || '', size: item.size || 0, reason: item.reason })
      freedBytes += Math.max(0, Number(item.size) || 0)
    }
  }

  return {
    ok: true,
    dryRun,
    deleted,
    failed,
    freedBytes,
    totalBytesBefore,
    totalBytesAfter: Math.max(0, totalBytesBefore - freedBytes)
  }
}
