import { heldEpisodes, episodeNumber, namedRun } from '../anime/joinedFile.js'

export { namedRun }

/** @param {any} media */
export function resolveAiredCount (media) {
  if (!media) return 0
  // Prefer nextAiringEpisode — schedule nodes can over-report for unknown totals.
  if (media.nextAiringEpisode?.episode != null) {
    // Match Home (`missed.js`): if the cached "next" episode's air time has already passed, count it as aired.
    const next = Number(media.nextAiringEpisode.episode)
    const at = Number(media.nextAiringEpisode.airingAt)
    return Math.max(0, at && at * 1000 <= Date.now() ? next : next - 1)
  }
  const nodes = media.airingSchedule?.nodes || []
  const past = nodes.filter(n => n?.airingAt && n.airingAt * 1000 <= Date.now())
  let aired = 0
  for (const n of past) if (n.episode > aired) aired = n.episode
  if (media.status === 'FINISHED' && media.episodes) aired = Math.max(aired, Number(media.episodes) || 0)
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

/** How many episodes the Library's episode list shows at once. */
export const EPISODE_RANGE_SIZE = 100

/**
 * The ranges a show's episode list is shown in: at most `size` episodes each, together every episode from 1 to `count`,
 * so a long show's latest episodes can be reached.
 *
 * @param {number} count
 * @param {number} [size]
 * @returns {Array<{ start: number, end: number }>}
 */
export function episodeRanges (count, size = EPISODE_RANGE_SIZE) {
  const n = Math.max(0, Math.floor(Number(count) || 0))
  return Array.from({ length: Math.ceil(n / size) }, (_, i) => ({ start: i * size + 1, end: Math.min(n, (i + 1) * size) }))
}

/**
 * The next episode to watch and which of `episodeRanges` holds it. A show watched to its end starts over at episode 1.
 *
 * @param {number} watched
 * @param {number} count
 * @param {number} [size]
 * @returns {{ episode: number, index: number }}
 */
export function nextEpisodeRange (watched, count, size = EPISODE_RANGE_SIZE) {
  const next = (Number(watched) || 0) + 1
  const episode = next > Math.floor(Number(count) || 0) ? 1 : Math.max(1, next)
  return { episode, index: Math.floor((episode - 1) / size) }
}

/** How many different episodes the files hold; a file of several episodes counts for each (anime/joinedFile.js). */
export function uniqueEpisodeCount (files = []) {
  // A half episode (a recap, 7.5) is none of the show's own episodes.
  return new Set(files.flatMap(heldEpisodes).filter(Number.isInteger)).size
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
 * A file named for several episodes (`S01E03-E04`) is filed under the first, with all of them as its `span`.
 *
 * @param {{ fileMediaId?: number, fileFailed?: boolean, fileEpisode?: number | string | string[], folderMediaId?: number, folderFailed?: boolean }} opts
 * @returns {{ mediaId: number, episode: number, span?: { first: number, last: number } } | null}
 */
export function resolveScanMatch ({ fileMediaId, fileFailed, fileEpisode, folderMediaId, folderFailed } = {}) {
  let mediaId = fileMediaId
  const span = namedRun(fileEpisode)
  const episode = span ? span.first : episodeNumber(Array.isArray(fileEpisode) ? null : fileEpisode)
  if ((!mediaId || fileFailed) && folderMediaId && !folderFailed) mediaId = folderMediaId
  if (!mediaId || episode == null) return null
  return { mediaId, episode, ...(span ? { span } : {}) }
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
 * Each slot reflects that episode's watched / on-disk / aired state independently. Slots are counted from 1, as the list counts;
 * `availableEpisodes` are the show's own numbers, which start at `first` (0 with a prologue).
 *
 * @param {{ watched?: number, availableEpisodes?: Iterable<number>, first?: number, aired?: number, total?: number, assume?: number }} opts
 */
export function episodeBarSlots ({ watched = 0, availableEpisodes = [], first = 1, aired = 0, total = 0, assume = UNKNOWN_EPISODE_TOTAL } = {}) {
  const barTotal = resolveBarTotal({ total, aired, watched, assume })
  const available = new Set(
    [...availableEpisodes]
      .map(n => Number(n) - first + 1)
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
 * The cell strip under the Library progress bar, laid out in whole screen pixels: equal gaps, cells within one pixel of each
 * other (the extra pixels spread evenly), the first cell at the bar's left end and the last at its right end. Cells drawn at
 * fractional pixels blended at their edges, so some looked wider and some gaps narrower (owner 2026-11-09: "In longer series
 * the section are not equeal"; 2026-11-10: "the visual glitch of the secndary progress bar"); measured 22 of 24 edges off the
 * pixel grid and the strip 2.5 px inside the bar.
 *
 * @param {number} count cells
 * @param {number} cssWidth the strip's width in CSS pixels
 * @param {number} [dpr] screen pixels per CSS pixel
 * @param {number} [gapShare] the gap as a share of one cell
 * @returns {{ width: number, cells: Array<{ x: number, w: number }> } | null} in screen pixels; null when it cannot be laid out
 */
const pixelCellsCache = new Map()
const PIXEL_CELLS_CACHE_MAX = 256

export function pixelCells (count, cssWidth, dpr = 1, gapShare = 0.12) {
  const n = Math.floor(Number(count) || 0)
  const width = Math.round((Number(cssWidth) || 0) * (Number(dpr) || 1))
  if (n < 1 || width < n) return null
  const key = `${n}|${width}|${gapShare}`
  const hit = pixelCellsCache.get(key)
  if (hit) return hit
  let gap = n > 1 ? Math.max(1, Math.round((width / n) * gapShare)) : 0
  if (width - gap * (n - 1) < n) gap = 0
  const room = width - gap * (n - 1)
  const base = Math.floor(room / n)
  const extra = room - base * n
  const cells = []
  let x = 0
  for (let i = 0; i < n; i++) {
    const w = base + (Math.floor(((i + 1) * extra) / n) - Math.floor((i * extra) / n))
    cells.push({ x, w })
    x += w + gap
  }
  const res = { width, cells }
  if (pixelCellsCache.size >= PIXEL_CELLS_CACHE_MAX) pixelCellsCache.clear()
  pixelCellsCache.set(key, res)
  return res
}

/**
 * Merged on-disk spans for the thin availability strip under the smooth progress bar.
 * Consecutive available episodes become one run; gaps appear only where episodes are missing. `start` and `end` are the show's own
 * numbers, as `availableEpisodes` are (from `first`, as in `episodeBarSlots`).
 *
 * @param {{ availableEpisodes?: Iterable<number>, first?: number, aired?: number, total?: number, watched?: number, assume?: number }} opts
 * @returns {{ barTotal: number, runs: Array<{ start: number, end: number, left: number, width: number }> }}
 */
export function episodeBarDiskRuns ({ availableEpisodes = [], first = 1, aired = 0, total = 0, watched = 0, assume = UNKNOWN_EPISODE_TOTAL } = {}) {
  const barTotal = resolveBarTotal({ total, aired, watched, assume })
  const eps = [...availableEpisodes]
    .map(n => Number(n))
    .filter(n => Number.isInteger(n) && n >= first && n - first < barTotal)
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
    left: (start - first) / barTotal,
    width: (end - start + 1) / barTotal
  }))

  return { barTotal, runs }
}
