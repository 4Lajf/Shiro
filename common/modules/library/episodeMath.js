/** @param {any} media */
export function resolveAiredCount (media) {
  if (!media) return 0
  // Prefer nextAiringEpisode — schedule nodes can over-report for unknown totals.
  if (media.nextAiringEpisode?.episode != null) {
    return Math.max(0, Number(media.nextAiringEpisode.episode) - 1)
  }
  const nodes = media.airingSchedule?.nodes || []
  const past = nodes.filter(n => n?.airingAt && n.airingAt * 1000 <= Date.now())
  let aired = 0
  for (const n of past) if (n.episode > aired) aired = n.episode
  if (!aired && media.status === 'FINISHED' && media.episodes) aired = media.episodes
  return aired || 0
}

/** Known episode total from AniList only — 0 when unknown (UI shows `?`). */
export function resolveTotalCount (media) {
  if (!media) return 0
  const n = Number(media.episodes)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** Assumed length when AniList has no episode count (for progress bar blanks / placeholders). */
export const UNKNOWN_EPISODE_TOTAL = 12

/**
 * Denominator for the progress bar: known total, else assume 12 so unreleased stays blank.
 * Never shrinks below aired/watched.
 * @param {{ total?: number, aired?: number, watched?: number, assume?: number }} opts
 */
export function resolveBarTotal ({ total = 0, aired = 0, watched = 0, assume = UNKNOWN_EPISODE_TOTAL } = {}) {
  const t = Math.max(0, Number(total) || 0)
  const a = Math.max(0, Number(aired) || 0)
  const w = Math.max(0, Number(watched) || 0)
  if (t > 0) return Math.max(t, a, w)
  return Math.max(assume, a, w, 1)
}

export function uniqueEpisodeCount (files = []) {
  return new Set(files.map(f => Number(f.episode)).filter(n => Number.isFinite(n) && n > 0)).size
}

/**
 * Decides the mediaId/episode to persist for a scanned library file, given the file-name
 * resolution and (optionally) a Taiga-style parent-folder resolution used only to identify the
 * show when the file name itself didn't resolve to media.
 *
 * The folder probe's synthetic episode (from a fake "- 01" filename used purely to identify the
 * show) is never used to fill in a missing episode — only a real episode parsed from the file
 * name itself counts. So a file whose show got identified via the folder but has no episode
 * number of its own is still unmatched.
 *
 * @param {{ fileMediaId?: number, fileFailed?: boolean, fileEpisode?: number, folderMediaId?: number, folderFailed?: boolean }} opts
 * @returns {{ mediaId: number, episode: number } | null}
 */
export function resolveScanMatch ({ fileMediaId, fileFailed, fileEpisode, folderMediaId, folderFailed } = {}) {
  let mediaId = fileMediaId
  const episode = Number(fileEpisode)
  if ((!mediaId || fileFailed) && folderMediaId && !folderFailed) mediaId = folderMediaId
  if (!mediaId || !Number.isFinite(episode) || episode <= 0) return null
  return { mediaId, episode }
}

export function barWidths ({ watched = 0, onDisk = 0, aired = 0, total = 0 }) {
  const t = Math.max(1, Number(total) || 0)
  const w = Math.min(t, Math.max(0, Number(watched) || 0))
  const d = Math.max(0, Number(onDisk) || 0)
  const a = Math.max(0, Number(aired) || 0)
  return {
    total: 1,
    aired: Math.min(1, a / t),
    onDisk: Math.min(1, d / t),
    watched: Math.min(1, w / t),
    overflowDisk: d > a
  }
}

/**
 * Per-episode slots for the segmented library progress bar.
 * Each slot reflects that episode's watched / on-disk / aired state independently.
 *
 * @param {{ watched?: number, availableEpisodes?: Iterable<number>, aired?: number, total?: number, assume?: number }} opts
 */
export function episodeBarSlots ({ watched = 0, availableEpisodes = [], aired = 0, total = 0, assume = UNKNOWN_EPISODE_TOTAL } = {}) {
  const barTotal = resolveBarTotal({ total, aired, watched, assume })
  const available = new Set(
    [...availableEpisodes]
      .map(n => Number(n))
      .filter(n => Number.isFinite(n) && n > 0)
  )
  const w = Math.max(0, Number(watched) || 0)
  const a = Math.max(0, Number(aired) || 0)
  /** @type {Array<{ episode: number, blank: boolean, watched: boolean, onDisk: boolean, aired: boolean }>} */
  const slots = []
  for (let ep = 1; ep <= barTotal; ep++) {
    const blank = a > 0 && ep > a
    slots.push({
      episode: ep,
      blank,
      watched: !blank && ep <= w,
      onDisk: available.has(ep),
      aired: !blank
    })
  }
  return { barTotal, slots }
}

/**
 * Merged on-disk spans for the thin availability strip under the smooth progress bar.
 * Consecutive available episodes become one run; gaps appear only where episodes are missing.
 *
 * @param {{ availableEpisodes?: Iterable<number>, aired?: number, total?: number, watched?: number, assume?: number }} opts
 * @returns {{ barTotal: number, runs: Array<{ start: number, end: number, left: number, width: number }> }}
 */
export function episodeBarDiskRuns ({ availableEpisodes = [], aired = 0, total = 0, watched = 0, assume = UNKNOWN_EPISODE_TOTAL } = {}) {
  const barTotal = resolveBarTotal({ total, aired, watched, assume })
  const eps = [...availableEpisodes]
    .map(n => Number(n))
    .filter(n => Number.isFinite(n) && n > 0 && n <= barTotal)
    .sort((a, b) => a - b)

  /** @type {Array<{ start: number, end: number }>} */
  const merged = []
  for (const ep of eps) {
    const last = merged[merged.length - 1]
    if (last && ep === last.end + 1) last.end = ep
    else merged.push({ start: ep, end: ep })
  }

  const runs = merged.map(({ start, end }) => ({
    start,
    end,
    left: (start - 1) / barTotal,
    width: (end - start + 1) / barTotal
  }))

  return { barTotal, runs }
}
