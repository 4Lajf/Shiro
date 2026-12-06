/**
 * Pure aggregation helpers for Shiru's Watch History & Viewing Stats page.
 * Import-free so plain-Node selftests verify every calculation directly.
 */

/**
 * Group chronological watch history entries into Today / Yesterday / This Week / Earlier buckets.
 * @param {Array<any>} history
 * @param {number} [nowMs]
 */
export function groupWatchHistoryByDate (history = [], nowMs = Date.now()) {
  const list = Array.isArray(history) ? history : []
  const now = new Date(nowMs)
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startOfYesterday = startOfToday - 86_400_000
  const startOfWeek = startOfToday - 6 * 86_400_000

  const buckets = {
    today: [],
    yesterday: [],
    week: [],
    earlier: []
  }

  for (const item of list) {
    const at = Number(item?.watchedAt) || 0
    if (at >= startOfToday) buckets.today.push(item)
    else if (at >= startOfYesterday) buckets.yesterday.push(item)
    else if (at >= startOfWeek) buckets.week.push(item)
    else buckets.earlier.push(item)
  }

  return [
    { key: 'today', label: 'Today', items: buckets.today },
    { key: 'yesterday', label: 'Yesterday', items: buckets.yesterday },
    { key: 'week', label: 'This Week', items: buckets.week },
    { key: 'earlier', label: 'Earlier', items: buckets.earlier }
  ].filter((g) => g.items.length > 0)
}

/**
 * Compute aggregate viewing statistics from Watch History, list entries, and library disk maps.
 * @param {{
 *   history?: Array<any>,
 *   listEntries?: Array<any>,
 *   diskMap?: Record<string, any>,
 *   remoteEpisodes?: Array<any>,
 *   mediaLookup?: Record<string | number, any>
 * }} input
 */
export function computeViewingStats ({
  history = [],
  listEntries = [],
  diskMap = {},
  remoteEpisodes = [],
  mediaLookup = {}
} = {}) {
  const hist = Array.isArray(history) ? history : []
  const entries = Array.isArray(listEntries) ? listEntries : []

  let historySeconds = 0
  for (const h of hist) {
    const dur = Number(h?.durationSec) || 0
    historySeconds += dur > 60 ? dur : 24 * 60
  }

  let listEpisodes = 0
  let listSeconds = 0
  let completedSeries = 0
  let scoreSum = 0
  let scoreCount = 0
  const scoreBuckets = Array.from({ length: 10 }, (_, idx) => ({ score: idx + 1, count: 0 }))
  const genreCounts = new Map()

  for (const e of entries) {
    const media = e?.media || mediaLookup?.[e?.mediaId] || null
    const progress = Math.max(0, Math.floor(Number(e?.progress) || 0))
    const repeat = Math.max(0, Math.floor(Number(e?.repeat) || 0))
    const totalEpForRepeat = Number(media?.episodes) || progress
    const epCount = progress + (repeat * totalEpForRepeat)
    listEpisodes += epCount
    const epMins = Number(media?.duration) || 24
    listSeconds += epCount * epMins * 60
    if (e?.status === 'COMPLETED') completedSeries += 1
    const rawScore = Number(e?.score) || 0
    const score10 = rawScore > 10 ? Math.round(rawScore / 10) : Math.round(rawScore)
    if (score10 >= 1 && score10 <= 10) {
      scoreSum += score10
      scoreCount += 1
      scoreBuckets[score10 - 1].count += 1
    }
    const genres = Array.isArray(media?.genres) ? media.genres : []
    for (const g of genres) {
      if (typeof g === 'string' && g.trim()) {
        genreCounts.set(g, (genreCounts.get(g) || 0) + 1)
      }
    }
  }

  // Fallback genres from history when user has no synced list entries yet.
  if (genreCounts.size === 0) {
    const seenShow = new Set()
    for (const h of hist) {
      const id = h?.mediaId
      if (!id || seenShow.has(id)) continue
      seenShow.add(id)
      const genres = Array.isArray(h?.genres) ? h.genres : (Array.isArray(mediaLookup?.[id]?.genres) ? mediaLookup[id].genres : [])
      for (const g of genres) {
        if (typeof g === 'string' && g.trim()) {
          genreCounts.set(g, (genreCounts.get(g) || 0) + 1)
        }
      }
    }
  }

  const topGenres = [...genreCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([genre, count]) => ({ genre, count }))

  // Disk space per show (combines local diskMap or remote PC library if diskMap is empty)
  const diskByShowMap = new Map()
  let totalDiskBytes = 0
  const localValues = diskMap && typeof diskMap === 'object' ? Object.values(diskMap) : []
  const fileSource = localValues.length > 0 ? localValues : (Array.isArray(remoteEpisodes) ? remoteEpisodes : [])
  for (const f of fileSource) {
    const size = Math.max(0, Number(f?.size) || 0)
    if (!size) continue
    totalDiskBytes += size
    const id = Number(f?.mediaId || f?.anilistId) || 0
    if (!id) continue
    const prev = diskByShowMap.get(id) || { mediaId: id, bytes: 0, episodes: 0 }
    prev.bytes += size
    prev.episodes += 1
    diskByShowMap.set(id, prev)
  }
  const diskByShow = [...diskByShowMap.values()]
    .map((row) => {
      const media = mediaLookup?.[row.mediaId] || null
      return {
        ...row,
        title: media?.title?.userPreferred || media?.title?.romaji || `Anime #${row.mediaId}`,
        cover: media?.coverImage?.medium || media?.coverImage?.large || ''
      }
    })
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 12)

  return {
    totalSeconds: Math.max(listSeconds, historySeconds),
    totalEpisodes: Math.max(listEpisodes, hist.length),
    historyCount: hist.length,
    completedSeries,
    meanScore: scoreCount > 0 ? Number((scoreSum / scoreCount).toFixed(1)) : 0,
    scoredCount: scoreCount,
    scoreBuckets,
    topGenres,
    totalDiskBytes,
    diskByShow
  }
}
