/**
 * The Library's space figures (owner 2026-11-10: "the user should have proper tools to manage space on their device"; design in
 * .local/app-audit-2026-11-10/space-tools-spec.md, approved by the coordinator with three changes). Pure, so the plain-Node
 * selftest covers them; the page reads the disk map, the torrent lists and `COMMON.diskSpace()` and passes them in.
 */

/**
 * A size in the units people read, one decimal from GB down (a file manager's own style): "41.2 GB", "820 MB", "0 B".
 * @param {number} bytes
 */
export function formatBytes (bytes) {
  const n = Number(bytes) || 0
  if (n <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = n
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${i >= 3 ? v.toFixed(1) : Math.round(v)} ${units[i]}`
}

/**
 * A show's files on disk, summed. A file in a download shared with another show counts for each show it belongs to.
 * @param {{ files?: Array<{ path?: string, size?: number }> }} card
 */
export function showBytes (card) {
  const disk = (card?.files || []).reduce((sum, f) => sum + (Number(f?.size) || 0), 0)
  return disk > 0 ? disk : (Number(card?.torrentBytes) || 0)
}

/**
 * Everything the Library's shows hold on disk, each file once (a download shared by two shows is not added twice: coordinator's
 * change 1 to the spec). Falls back to tracked torrent sizes on platforms without a local folder scanner (Android Phone).
 * @param {Array<{ files?: Array<{ path?: string, size?: number }>, torrentBytes?: number, torrentHashes?: string[] }>} cards
 */
export function libraryBytes (cards) {
  const seen = new Map()
  let torrentOnlySum = 0
  for (const card of cards || []) {
    const files = card?.files || []
    if (files.length) {
      for (const f of files) {
        if (f?.path && !seen.has(f.path)) seen.set(f.path, Number(f.size) || 0)
      }
    } else if (Number(card?.torrentBytes) > 0) {
      torrentOnlySum += Number(card.torrentBytes)
    }
  }
  let sum = torrentOnlySum
  for (const v of seen.values()) sum += v
  return sum
}

/** What a download's files take on disk, from the rows kept of them (a pack taken for one episode holds that one); 0 with no rows. @param {Array<{ downloaded?: number }> | null | undefined} rows */
export const heldBytes = (rows) => (rows || []).reduce((sum, row) => sum + (Number(row?.downloaded) || 0), 0)

/** What a download takes on disk by its own size, when nothing is known of its files: a pack taken in part counts whole. @param {{ size?: number, downloaded?: number, progress?: number }} t */
export const downloadedBytes = (t) => Number(t?.downloaded) > 0 ? Number(t.downloaded) : (Number(t?.size) || 0) * Math.min(1, Math.max(0, Number(t?.progress) || 0))

/**
 * Downloads no Library show claims (played-only, unfinished, files no show matched): coordinator's change 3, shown as one figure
 * that opens Downloads. A download counts once, by its own size on disk.
 * @param {Array<{ infoHash?: string, size?: number, downloaded?: number, progress?: number }>} torrents every download the client lists
 * @param {Iterable<string>} libraryHashes the downloads the Library's shows claim
 */
export function otherDownloadBytes (torrents, libraryHashes) {
  const claimed = new Set([...(libraryHashes || [])].map((h) => String(h).toLowerCase()))
  const seen = new Set()
  let sum = 0
  for (const t of torrents || []) {
    const hash = String(t?.infoHash || '').toLowerCase()
    if (!hash || claimed.has(hash) || seen.has(hash)) continue
    seen.add(hash)
    sum += downloadedBytes(t)
  }
  return Math.round(sum)
}

/**
 * The shows "Select watched and finished" ticks: the show has finished airing, the viewer watched it to the end (list status
 * Completed, or progress at the last episode), and it has files on disk. It only ticks them; deleting stays the viewer's act.
 * @param {Array<{ media?: any, watched?: number, total?: number, files?: any[] }>} cards
 * @returns {number[]} media ids
 */
export function watchedAndFinished (cards) {
  const out = []
  for (const card of cards || []) {
    const media = card?.media
    const hasLocal = (card?.files || []).length > 0 || (card?.torrentHashes || []).length > 0
    if (!media?.id || !hasLocal) continue
    if (media.status !== 'FINISHED') continue
    const entry = media.mediaListEntry
    const total = Number(card.total) || Number(media.episodes) || 0
    const watchedAll = entry?.status === 'COMPLETED' || (total > 0 && (Number(card.watched) || 0) >= total)
    if (watchedAll) out.push(media.id)
  }
  return out
}

/**
 * The storage line's drives: each drive's free and total, and how much of it the Library's files take (files counted once, by
 * the drive their path is on).
 * @param {Array<{ drive: string, free: number, total: number }>} drives `COMMON.diskSpace()`
 * @param {Array<{ files?: Array<{ path?: string, size?: number }> }>} cards
 */
export function driveUsage (drives, cards) {
  const byDrive = new Map((drives || []).map((d) => [String(d.drive).toLowerCase(), { ...d, library: 0 }]))
  const seen = new Set()
  for (const card of cards || []) {
    for (const f of card?.files || []) {
      if (!f?.path || seen.has(f.path)) continue
      seen.add(f.path)
      const drive = String(f.path).replace(/\//g, '\\').match(/^[a-z]:\\|^\\\\[^\\]+\\[^\\]+\\|^\//i)?.[0]?.toLowerCase()
      const hit = drive && byDrive.get(drive)
      if (hit) hit.library += Number(f.size) || 0
    }
  }
  return [...byDrive.values()]
}
