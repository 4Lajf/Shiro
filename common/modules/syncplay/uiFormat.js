/**
 * Shared formatting helpers and constants for Syncplay UI surfaces
 * (`SyncplayPage.svelte` and `SyncplayOverlay.svelte`).
 */

export const SYNCPLAY_LOG_FILTERS = Object.freeze(['all', 'chat', 'log'])
export const SYNCPLAY_DROP_VIDEO_RX = /\.(mkv|mp4|webm|avi|mov|m4v|ts|m2ts|wmv|flv)$/i

/**
 * Format a Syncplay playback position in seconds as `M:SS` or `H:MM:SS`.
 * @param {number} sec
 * @param {{ emptyWhenZero?: boolean }} [opts]
 */
export function formatSyncplayClock (sec, { emptyWhenZero = false } = {}) {
  const total = Math.max(0, Math.floor(Number(sec) || 0))
  if (emptyWhenZero && !total) return ''
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`
}

/**
 * Format a media file size in binary units (`B`, `KB`, `MB`, `GB`), or `''` when <= 0.
 * @param {number} bytes
 */
export function formatSyncplaySize (bytes) {
  const n = Number(bytes) || 0
  if (n <= 0) return ''
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
  if (n >= 1024 * 1024) return `${Math.round(n / (1024 * 1024))} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${n} B`
}

/**
 * Format a log entry timestamp consistently (`HH:MM` or `HH:MM:SS`).
 * @param {number} ts
 * @param {{ seconds?: boolean }} [opts]
 */
export function formatSyncplayLogTime (ts, { seconds = false } = {}) {
  const d = new Date(ts || Date.now())
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  if (!seconds) return `${hh}:${mm}`
  return `${hh}:${mm}:${String(d.getSeconds()).padStart(2, '0')}`
}

/**
 * Format a Syncplay server host, omitting the default port `8997`.
 * @param {string} host
 * @param {number | string} [port]
 */
export function formatServerHost (host, port) {
  if (!host) return ''
  return Number(port) && Number(port) !== 8997 ? `${host}:${port}` : host
}

/**
 * Filter and sort room peers from `$syncplayState`, keeping self first then alphabetical.
 * @param {any} syncplayState
 */
export function roomUsersFromState (syncplayState) {
  const room = syncplayState?.room
  const selfName = syncplayState?.username
  return Object.entries(syncplayState?.users || {})
    .filter(([, info]) => {
      const userRoom = typeof info?.room === 'string' ? info.room : info?.room?.name
      return !userRoom || userRoom === room
    })
    .map(([name, info]) => ({
      name,
      file: info?.file?.name || '',
      duration: Number(info?.file?.duration) || 0,
      size: Number(info?.file?.size) || 0,
      isReady: typeof info?.isReady === 'boolean' ? info.isReady : null,
      controller: !!info?.controller
    }))
    .sort((a, b) => (b.name === selfName) - (a.name === selfName) || a.name.localeCompare(b.name))
}

/**
 * Filter Syncplay room logs by `'all' | 'chat' | 'log'`.
 * @param {any[]} logs
 * @param {string} logFilter
 */
export function filterSyncplayLogs (logs, logFilter) {
  if (!Array.isArray(logs)) return []
  if (logFilter === 'all') return logs
  if (logFilter === 'chat') return logs.filter((entry) => entry.kind === 'chat')
  return logs.filter((entry) => entry.kind !== 'chat')
}

/**
 * Compute next tab index for Syncplay log filter keyboard navigation, or -1 if key is unrelated.
 * @param {string} key
 * @param {number} index
 */
export function nextLogFilterIndex (key, index) {
  const len = SYNCPLAY_LOG_FILTERS.length
  if (key === 'ArrowRight') return (index + 1) % len
  if (key === 'ArrowLeft') return (index - 1 + len) % len
  if (key === 'Home') return 0
  if (key === 'End') return len - 1
  return -1
}

/** Whether a DragEvent carries filesystem files. */
export function hasDraggedFiles (e) {
  return Array.from(e?.dataTransfer?.types || []).includes('Files')
}

/** Extract dropped video File objects matching `SYNCPLAY_DROP_VIDEO_RX`. */
export function droppedVideoFiles (e) {
  return Array.from(e?.dataTransfer?.files || []).filter((f) => SYNCPLAY_DROP_VIDEO_RX.test(f?.name || ''))
}
