/**
 * Smart storage auto-cleanup planner & executor for Shiro PC.
 *
 * Safety invariants:
 * - NEVER deletes active downloads, currently playing files, or pinned/favorited shows (when `keepFavorites` is true).
 * - Every file path is verified against `isAllowedPath` (`libraryFs.isAllowedDeletePathReal`) before unlinking.
 * - Supports `dryRun: true` previews so users can see exactly what would be freed before confirming.
 */
import fs from 'node:fs/promises'
import path from 'node:path'

const DAY_MS = 86_400_000
const RECENT_MTIME_GRACE_MS = 10 * 60_000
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
 *   episodes: Array<{ path: string, mediaId?: number | null, episode?: number | null, name?: string, size: number, mtime: number, watched?: boolean, watchedAt?: number }>,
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
    if (activeSet.has(normComparePath(e.path))) return false
    const mtime = Number(e.mtime) || 0
    if (mtime > 0 && (nowMs - mtime) < RECENT_MTIME_GRACE_MS) return false
    if (keepFavorites && e.mediaId != null && pinnedSet.has(Number(e.mediaId))) return false
    return true
  })

  const chosen = new Map()
  let remainingBytes = totalBytesBefore

  // Pass 1: watched episodes older than `deleteWatchedDays`
  if (deleteWatchedDays > 0) {
    const cutoff = nowMs - deleteWatchedDays * DAY_MS
    const watchedOld = eligible
      .filter((e) => e.watched && (Number(e.watchedAt || e.mtime) || 0) > 0 && (Number(e.watchedAt || e.mtime) || 0) < cutoff)
      .sort((a, b) => (Number(a.watchedAt || a.mtime) || 0) - (Number(b.watchedAt || b.mtime) || 0))
    for (const e of watchedOld) {
      chosen.set(e.path, { ...e, reason: 'watched-age' })
      remainingBytes -= Math.max(0, Number(e.size) || 0)
    }
  }

  // Pass 2: enforce `maxGb` cap - trim oldest watched episodes first, then oldest remaining eligible episodes.
  // Files with unknown age (`mtime <= 0`, such as freshly saved downloads not yet re-scanned) are skipped so
  // they never sort ahead of genuinely old files.
  const maxBytes = maxGb > 0 ? maxGb * GIB : 0
  if (maxBytes > 0 && remainingBytes > maxBytes) {
    const ordered = eligible
      .filter((e) => !chosen.has(e.path) && (Number(e.mtime) || 0) > 0)
      .sort((a, b) => {
        if (Boolean(a.watched) !== Boolean(b.watched)) return a.watched ? -1 : 1
        return (Number(a.mtime) || 0) - (Number(b.mtime) || 0)
      })
    for (const e of ordered) {
      if (remainingBytes <= maxBytes) break
      chosen.set(e.path, { ...e, reason: e.watched ? 'size-cap-watched' : 'size-cap' })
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
 * Execute (or dry-run) a planned cleanup safely against Shiro's library path allowlist.
 * @param {{
 *   episodes: Array<any>,
 *   activePaths?: string[],
 *   pinnedMediaIds?: number[],
 *   maxGb?: number,
 *   deleteWatchedDays?: number,
 *   keepFavorites?: boolean,
 *   dryRun?: boolean,
 *   nowMs?: number,
 *   isAllowedPath: (filePath: string) => Promise<{ allowed: boolean, realPath?: string }>
 * }} opts
 */
export async function executeStorageCleanup (opts) {
  const dryRun = opts?.dryRun === true
  const { plan, totalBytesBefore } = planStorageCleanup(opts)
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
        const st = await fs.stat(check.realPath)
        if (!st || (Date.now() - st.mtimeMs) < RECENT_MTIME_GRACE_MS) continue
      }
    } catch {
      continue
    }
    if (!dryRun) {
      try {
        await fs.unlink(unlinkTarget)
        deleted.push({ path: item.path, name: item.name || '', size: item.size || 0, reason: item.reason })
        freedBytes += Math.max(0, Number(item.size) || 0)
      } catch {}
    } else {
      deleted.push({ path: item.path, name: item.name || '', size: item.size || 0, reason: item.reason })
      freedBytes += Math.max(0, Number(item.size) || 0)
    }
  }

  return {
    ok: true,
    dryRun,
    deleted,
    freedBytes,
    totalBytesBefore,
    totalBytesAfter: Math.max(0, totalBytesBefore - freedBytes)
  }
}
