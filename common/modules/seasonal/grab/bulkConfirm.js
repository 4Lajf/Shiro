/**
 * Bulk & entire-anime download confirmation gate + pure size/storage estimation helpers.
 *
 * Keeps the original `confirmBulkGrab` contract intact (returning `Promise<BulkGrabTarget[]>`) while
 * providing `confirmDownloadPlan` for rich single-show ("Download entire anime", "Download missing"),
 * multi-show (Home "Download missing episodes"), and large full-pack download confirmations with real
 * disk-space checks, runtime-scaled size estimates, and live size-band overrides.
 *
 * When no UI dialog is mounted (e.g. headless Node selftests), prompts approve immediately so automated
 * tests never hang.
 */
import { writable } from 'simple-store-svelte'

export const BULK_CONFIRM_THRESHOLD = 5
export const MISSING_CONFIRM_THRESHOLD = 2
export const MISSING_CONFIRM_BYTES = 2 * 1024 * 1024 * 1024 // 2 GB
export const PACK_CONFIRM_BYTES = 5 * 1024 * 1024 * 1024 // 5 GB
export const LOW_SPACE_MIN_BYTES = 5 * 1024 * 1024 * 1024 // 5 GB safety floor
export const LOW_SPACE_RATIO = 0.10 // 10% of drive capacity

const MB = 1024 * 1024

/**
 * Realistic per-episode size ranges (in bytes) for a standard 24-minute TV episode, matching
 * Shiru's 4 size bands in `ReleasesTab.svelte` / `releaseFacts.js`.
 * Scaled proportionally by episode runtime (`clamp(duration, 1, 240) / 24`).
 */
export const SIZE_BAND_ESTIMATES = Object.freeze({
  tiny: { minMb: 120, maxMb: 300, label: 'Tiny (under 300 MB/ep)' },
  mini: { minMb: 250, maxMb: 500, label: 'Small (under 500 MB/ep)' },
  standard: { minMb: 600, maxMb: 1500, label: 'Standard (up to 1.5 GB/ep)' },
  huge: { minMb: 1800, maxMb: 4500, label: 'Highest quality (1.5 GB+/ep)' },
  '': { minMb: 700, maxMb: 2500, label: 'No size preference' }
})

export const SIZE_BAND_CHOICES = Object.freeze([
  { value: 'tiny', label: 'Tiny' },
  { value: 'mini', label: 'Small' },
  { value: 'standard', label: 'Standard' },
  { value: 'huge', label: 'Highest quality' }
])

/**
 * @typedef {{
 *   anilistId: number,
 *   nextEpisode: number,
 *   displayTitle?: string,
 *   cover?: string,
 *   airedAt?: number | null,
 *   duration?: number | null,
 *   exactBytes?: number | null,
 *   onDisk?: boolean,
 *   queued?: boolean
 * }} BulkGrabTarget
 */

/**
 * @typedef {{
 *   mode: 'multi' | 'show' | 'pack',
 *   title?: string,
 *   subtitle?: string,
 *   targets: BulkGrabTarget[],
 *   overflowCount: number,
 *   source: 'auto' | 'manual',
 *   sizeBand: string,
 *   resolution?: string,
 *   allowSizeOverride: boolean,
 *   allowRangeSelect: boolean,
 *   packSizeBytes?: number | null,
 *   packName?: string,
 *   targetFolder?: string,
 *   diskSpace?: { drive: string, path: string, free: number, total: number, isTemp: boolean } | null,
 *   queuedBytes?: number,
 *   hasReleaseSource?: boolean,
 *   resolve: (decision: { confirmed: boolean, targets: BulkGrabTarget[], sizeOverride: string | null }) => void
 * }} BulkGrabPrompt
 */

/** @type {import('simple-store-svelte').Writable<BulkGrabPrompt | null>} */
export const bulkGrabPrompt = writable(null)

let uiMountCount = 0

/**
 * Called by `BulkGrabConfirmDialog.svelte` when mounted so confirmation calls know a user can answer.
 * @returns {() => void} unregister callback
 */
export function registerBulkConfirmUi () {
  uiMountCount++
  return () => {
    uiMountCount = Math.max(0, uiMountCount - 1)
  }
}

/** @returns {boolean} */
export function isBulkConfirmUiMounted () {
  return uiMountCount > 0
}

/**
 * Pure check for whether a batch of eligible targets should ask for confirmation.
 * @param {BulkGrabTarget[]} targets
 * @param {{ threshold?: number }} [opts]
 */
export function needsBulkConfirm (targets, { threshold = BULK_CONFIRM_THRESHOLD } = {}) {
  return Array.isArray(targets) && targets.length >= threshold
}

/**
 * Estimate total bytes for a list of episode targets (or a known full pack) using runtime-scaled size bands.
 * When targets carry `exactBytes` (e.g. from Group Episodes or a full-pack torrent), returns exact totals.
 *
 * @param {BulkGrabTarget[]} targets
 * @param {{ sizeBand?: string, defaultMinutes?: number, packSizeBytes?: number | null }} [opts]
 * @returns {{ minBytes: number, maxBytes: number, exactBytes: number | null, isExact: boolean, count: number, band: string, bandLabel: string }}
 */
export function estimateBulkDownloadBytes (targets, { sizeBand = 'standard', defaultMinutes = 24, packSizeBytes = null } = {}) {
  const list = Array.isArray(targets) ? targets : []
  const bandKey = Object.prototype.hasOwnProperty.call(SIZE_BAND_ESTIMATES, sizeBand) ? sizeBand : 'standard'
  const spec = SIZE_BAND_ESTIMATES[bandKey]
  if (Number(packSizeBytes) > 0) {
    const exact = Math.round(Number(packSizeBytes))
    return {
      minBytes: exact,
      maxBytes: exact,
      exactBytes: exact,
      isExact: true,
      count: Math.max(1, list.length),
      band: bandKey,
      bandLabel: spec.label
    }
  }
  if (!list.length) {
    return { minBytes: 0, maxBytes: 0, exactBytes: 0, isExact: true, count: 0, band: bandKey, bandLabel: spec.label }
  }
  let allExact = true
  let exactSum = 0
  let minBytes = 0
  let maxBytes = 0
  for (const t of list) {
    const ex = Number(t?.exactBytes)
    if (Number.isFinite(ex) && ex > 0) {
      exactSum += ex
      minBytes += ex
      maxBytes += ex
    } else {
      allExact = false
      const rawMins = Number(t?.duration)
      const mins = Number.isFinite(rawMins) && rawMins > 0 ? Math.min(240, Math.max(1, rawMins)) : defaultMinutes
      const scale = mins / 24
      minBytes += Math.round(spec.minMb * MB * scale)
      maxBytes += Math.round(spec.maxMb * MB * scale)
    }
  }
  return {
    minBytes,
    maxBytes,
    exactBytes: allExact ? Math.round(exactSum) : null,
    isExact: allExact,
    count: list.length,
    band: bandKey,
    bandLabel: spec.label
  }
}

/**
 * Compare estimated/exact download size against real drive free space and already-queued bytes on that drive.
 *
 * @param {{ minBytes: number, maxBytes: number, exactBytes?: number | null, isExact?: boolean, freeBytes: number | null, totalBytes?: number | null, queuedBytes?: number }} o
 * @returns {{
 *   known: boolean,
 *   availableBytes: number | null,
 *   freeAfterMin: number | null,
 *   freeAfterMax: number | null,
 *   lowThresholdBytes: number,
 *   severity: 'unknown' | 'ok' | 'low' | 'insufficient'
 * }}
 */
export function assessDiskFit ({ minBytes = 0, maxBytes = 0, freeBytes = null, totalBytes = null, queuedBytes = 0 } = {}) {
  const free = freeBytes == null || freeBytes === '' ? NaN : Number(freeBytes)
  if (!Number.isFinite(free) || free < 0) {
    return {
      known: false,
      availableBytes: null,
      freeAfterMin: null,
      freeAfterMax: null,
      lowThresholdBytes: LOW_SPACE_MIN_BYTES,
      severity: 'unknown'
    }
  }
  const queued = Math.max(0, Number(queuedBytes) || 0)
  const availableBytes = Math.max(0, free - queued)
  const total = totalBytes == null || totalBytes === '' ? NaN : Number(totalBytes)
  const lowThresholdBytes = Number.isFinite(total) && total > 0
    ? Math.max(LOW_SPACE_MIN_BYTES, Math.round(total * LOW_SPACE_RATIO))
    : LOW_SPACE_MIN_BYTES
  const freeAfterMin = availableBytes - Math.max(0, Number(minBytes) || 0)
  const freeAfterMax = availableBytes - Math.max(0, Number(maxBytes) || 0)

  let severity = 'ok'
  if (minBytes > 0 && minBytes > availableBytes) {
    severity = 'insufficient'
  } else if (maxBytes > 0 && (freeAfterMax < lowThresholdBytes || freeAfterMax < 0)) {
    severity = 'low'
  }

  return {
    known: true,
    availableBytes,
    freeAfterMin,
    freeAfterMax,
    lowThresholdBytes,
    severity
  }
}

/**
 * Whether a single-show missing/remaining grab should open the confirmation dialog.
 * Triggers at >= 2 episodes, OR >= 2 GB estimated, OR whenever disk space would become low/insufficient.
 * @param {BulkGrabTarget[]} targets
 * @param {{ sizeBand?: string, freeBytes?: number | null, totalBytes?: number | null, queuedBytes?: number }} [opts]
 */
export function needsMissingConfirm (targets, opts = {}) {
  if (!Array.isArray(targets) || !targets.length) return false
  if (targets.length >= MISSING_CONFIRM_THRESHOLD) return true
  const est = estimateBulkDownloadBytes(targets, { sizeBand: opts.sizeBand })
  if (est.maxBytes >= MISSING_CONFIRM_BYTES) return true
  const fit = assessDiskFit({ ...est, freeBytes: opts.freeBytes, totalBytes: opts.totalBytes, queuedBytes: opts.queuedBytes })
  return fit.severity === 'low' || fit.severity === 'insufficient'
}

/**
 * Whether a single full-pack torrent download (when Streamed Download is off or downloading whole pack)
 * should ask confirmation first (>= 5 GB or threatening free disk space).
 * @param {number} packSizeBytes
 * @param {{ freeBytes?: number | null, totalBytes?: number | null, queuedBytes?: number }} [opts]
 */
export function needsPackConfirm (packSizeBytes, opts = {}) {
  const bytes = Number(packSizeBytes)
  if (!Number.isFinite(bytes) || bytes <= 0) return false
  if (bytes >= PACK_CONFIRM_BYTES) return true
  const fit = assessDiskFit({ minBytes: bytes, maxBytes: bytes, freeBytes: opts.freeBytes, totalBytes: opts.totalBytes, queuedBytes: opts.queuedBytes })
  return fit.severity === 'low' || fit.severity === 'insufficient'
}

/**
 * Open the unified storage-aware confirmation modal for entire anime, missing episodes, multi-show sweeps, or packs.
 * Returns `{ confirmed, targets, sizeOverride }`.
 *
 * @param {{
 *   mode?: 'multi' | 'show' | 'pack',
 *   title?: string,
 *   subtitle?: string,
 *   targets: BulkGrabTarget[],
 *   overflowCount?: number,
 *   source?: 'auto' | 'manual',
 *   sizeBand?: string,
 *   resolution?: string,
 *   allowSizeOverride?: boolean,
 *   allowRangeSelect?: boolean,
 *   packSizeBytes?: number | null,
 *   packName?: string,
 *   targetFolder?: string,
 *   diskSpace?: { drive: string, path: string, free: number, total: number, isTemp: boolean } | null,
 *   queuedBytes?: number,
 *   hasReleaseSource?: boolean,
 *   forcePrompt?: boolean
 * }} plan
 * @returns {Promise<{ confirmed: boolean, targets: BulkGrabTarget[], sizeOverride: string | null }>}
 */
export function confirmDownloadPlan (plan) {
  const targets = Array.isArray(plan?.targets) ? plan.targets : []
  const isPack = plan?.mode === 'pack'
  if (!isPack && !targets.length) return Promise.resolve({ confirmed: false, targets: [], sizeOverride: null })
  if (!plan?.forcePrompt && uiMountCount <= 0) {
    return Promise.resolve({ confirmed: true, targets: targets.filter((t) => !t.onDisk && !t.queued), sizeOverride: null })
  }

  // If a dialog is already open, resolve it as cancelled before replacing so no caller hangs forever.
  if (bulkGrabPrompt.value?.resolve) {
    const prev = bulkGrabPrompt.value
    bulkGrabPrompt.value = null
    prev.resolve({ confirmed: false, targets: [], sizeOverride: null })
  }

  return new Promise((resolve) => {
    bulkGrabPrompt.value = {
      mode: plan?.mode || 'multi',
      title: plan?.title || '',
      subtitle: plan?.subtitle || '',
      targets,
      overflowCount: Math.max(0, Number(plan?.overflowCount) || 0),
      source: plan?.source || 'manual',
      sizeBand: plan?.sizeBand ?? 'standard',
      resolution: plan?.resolution || '1080',
      allowSizeOverride: plan?.allowSizeOverride !== false && !isPack,
      allowRangeSelect: !!plan?.allowRangeSelect,
      packSizeBytes: Number(plan?.packSizeBytes) > 0 ? Number(plan.packSizeBytes) : null,
      packName: plan?.packName || '',
      targetFolder: plan?.targetFolder || '',
      diskSpace: plan?.diskSpace || null,
      queuedBytes: Math.max(0, Number(plan?.queuedBytes) || 0),
      hasReleaseSource: plan?.hasReleaseSource !== false,
      resolve
    }
  })
}

/**
 * Backwards-compatible wrapper used by `client.js` multi-show sweeps & existing selftests.
 * Asks the user to confirm downloading `targets` when there are >= BULK_CONFIRM_THRESHOLD of them.
 * Resolves to the subset of `targets` the user chose to download (or `[]` if cancelled).
 *
 * @param {BulkGrabTarget[]} targets
 * @param {{ overflowCount?: number, source?: 'auto' | 'manual', forcePrompt?: boolean, sizeBand?: string, resolution?: string, targetFolder?: string, diskSpace?: any, queuedBytes?: number, hasReleaseSource?: boolean }} [opts]
 * @returns {Promise<BulkGrabTarget[]>}
 */
export function confirmBulkGrab (targets, opts = {}) {
  const { overflowCount = 0, source = 'auto', forcePrompt = false } = opts
  if (!Array.isArray(targets) || !targets.length) return Promise.resolve([])
  if (!forcePrompt && !needsBulkConfirm(targets)) return Promise.resolve(targets)
  if (!forcePrompt && uiMountCount <= 0) return Promise.resolve(targets)
  return confirmDownloadPlan({
    mode: 'multi',
    targets,
    overflowCount,
    source,
    forcePrompt,
    sizeBand: opts.sizeBand ?? 'standard',
    resolution: opts.resolution || '1080',
    targetFolder: opts.targetFolder || '',
    diskSpace: opts.diskSpace || null,
    queuedBytes: opts.queuedBytes || 0,
    hasReleaseSource: opts.hasReleaseSource !== false,
    allowRangeSelect: false
  }).then((res) => {
    if (!res?.confirmed) return []
    const out = Array.isArray(res.targets) ? res.targets : []
    if (res.sizeOverride != null) {
      try { Object.defineProperty(out, 'sizeOverride', { value: res.sizeOverride, enumerable: false }) } catch {}
    }
    return out
  })
}

/**
 * Answer the currently open bulk confirmation prompt.
 * Accepts either the legacy `BulkGrabTarget[]` array or `{ confirmed, targets, sizeOverride }`.
 * @param {BulkGrabTarget[] | { confirmed?: boolean, targets?: BulkGrabTarget[], sizeOverride?: string | null }} decision
 */
export function resolveBulkGrab (decision) {
  const current = bulkGrabPrompt.value
  if (!current) return
  bulkGrabPrompt.value = null
  if (Array.isArray(decision)) {
    current.resolve({ confirmed: decision.length > 0, targets: decision, sizeOverride: null })
    return
  }
  const list = Array.isArray(decision?.targets) ? decision.targets : []
  const confirmed = decision?.confirmed === true && (current.mode === 'pack' || list.length > 0)
  current.resolve({
    confirmed,
    targets: confirmed ? list : [],
    sizeOverride: decision?.sizeOverride ?? null
  })
}
