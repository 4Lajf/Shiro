/**
 * Stable sorting for the Downloads drawer.
 *
 * Default order is newest-added first (`added-desc`), tie-broken deterministically by `infoHash`,
 * so rows never jump around on periodic speed/progress ticks or pause/resume changes when no new
 * downloads are added.
 *
 * Pure (no stores).
 */

/** @typedef {'added-desc' | 'added-asc' | 'name-asc' | 'progress-desc' | 'size-desc' | 'speed-desc' | 'priority'} DownloadSortMode */

export const DEFAULT_DOWNLOAD_SORT = /** @type {DownloadSortMode} */ ('added-desc')

/** @type {Array<{ id: DownloadSortMode, label: string }>} */
export const DOWNLOAD_SORT_OPTIONS = [
  { id: 'added-desc', label: 'Date added (newest)' },
  { id: 'added-asc', label: 'Date added (oldest)' },
  { id: 'name-asc', label: 'Name (A–Z)' },
  { id: 'progress-desc', label: 'Progress' },
  { id: 'size-desc', label: 'Size (largest)' },
  { id: 'speed-desc', label: 'Speed' },
  { id: 'priority', label: 'Priority' }
]

const VALID_MODES = new Set(DOWNLOAD_SORT_OPTIONS.map((opt) => opt.id))
const PRIORITY_RANK = { high: 0, normal: 1, low: 2 }

/**
 * Normalize a persisted or requested sort mode into a supported `DownloadSortMode`.
 * Accepts the legacy `'size'` request alias used by the Library's "Other downloads" link.
 * @param {unknown} value
 * @returns {DownloadSortMode}
 */
export function normalizeDownloadSort (value) {
  if (value === 'size') return 'size-desc'
  if (typeof value === 'string' && VALID_MODES.has(/** @type {DownloadSortMode} */ (value))) {
    return /** @type {DownloadSortMode} */ (value)
  }
  return DEFAULT_DOWNLOAD_SORT
}

/**
 * Timestamp (ms) when a download was added. Prefers numeric `addedAt`, falling back to `date`.
 * Returns 0 when neither is available.
 * @param {any} row
 * @returns {number}
 */
export function downloadAddedAt (row) {
  const numeric = Number(row?.addedAt)
  if (Number.isFinite(numeric) && numeric > 0) return numeric
  if (row?.date) {
    const parsed = Date.parse(row.date)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return 0
}

/** @param {any} a @param {any} b */
function compareHash (a, b) {
  return String(a?.infoHash || '').localeCompare(String(b?.infoHash || ''))
}

/**
 * Return a new array of download rows sorted according to `mode`, with a deterministic final
 * tie-breaker (`infoHash`) so periodic stats updates never cause rows to shuffle.
 * @template T
 * @param {T[]} rows
 * @param {unknown} mode
 * @param {{ labelOf?: (row: T) => string }} [opts]
 * @returns {T[]}
 */
export function sortDownloads (rows, mode = DEFAULT_DOWNLOAD_SORT, opts = {}) {
  const list = Array.isArray(rows) ? [...rows] : []
  if (list.length <= 1) return list
  const sortMode = normalizeDownloadSort(mode)
  const labelOf = typeof opts.labelOf === 'function'
    ? opts.labelOf
    : (row) => String(row?.name || '')

  const labels = sortMode === 'name-asc'
    ? new Map(list.map((row) => [row, String(labelOf(row) || '')]))
    : null

  return list.sort((a, b) => {
    let cmp = 0
    if (sortMode === 'added-desc') {
      cmp = downloadAddedAt(b) - downloadAddedAt(a)
    } else if (sortMode === 'added-asc') {
      cmp = downloadAddedAt(a) - downloadAddedAt(b)
    } else if (sortMode === 'name-asc') {
      cmp = (labels.get(a) || '').localeCompare(labels.get(b) || '', undefined, { numeric: true, sensitivity: 'base' })
    } else if (sortMode === 'progress-desc') {
      cmp = (Number(b?.progress) || 0) - (Number(a?.progress) || 0)
      if (cmp === 0) cmp = downloadAddedAt(b) - downloadAddedAt(a)
    } else if (sortMode === 'size-desc') {
      cmp = (Number(b?.size) || 0) - (Number(a?.size) || 0)
      if (cmp === 0) cmp = downloadAddedAt(b) - downloadAddedAt(a)
    } else if (sortMode === 'speed-desc') {
      cmp = (Number(b?.downloadSpeed) || 0) - (Number(a?.downloadSpeed) || 0)
      if (cmp === 0) cmp = (Number(b?.uploadSpeed) || 0) - (Number(a?.uploadSpeed) || 0)
      if (cmp === 0) cmp = downloadAddedAt(b) - downloadAddedAt(a)
    } else if (sortMode === 'priority') {
      const pa = PRIORITY_RANK[a?.priority || 'normal'] ?? 1
      const pb = PRIORITY_RANK[b?.priority || 'normal'] ?? 1
      cmp = pa - pb
      if (cmp === 0) cmp = downloadAddedAt(b) - downloadAddedAt(a)
    }
    return cmp !== 0 ? cmp : compareHash(a, b)
  })
}
