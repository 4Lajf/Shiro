/**
 * Default WebSocket signaling trackers for Watch Together (`p2pt`).
 *
 * Primary: first-party `wss://signal.anithing.moe` (signal-worker) for instant, reliable
 * peer discovery across Shiru desktop and Android.
 * Fallbacks: public WebTorrent WSS trackers (retired `tracker.btorrent.xyz` and `tracker.files.fm` removed).
 */
export const PRIMARY_W2G_SIGNAL_URL = 'wss://signal.anithing.moe'

export const FALLBACK_W2G_TRACKERS = [
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.novage.com.ua',
  'wss://tracker.webtorrent.dev'
]

/** @param {string | null | undefined} [customSignalUrl] */
export function defaultW2GTrackers (customSignalUrl = '') {
  const primary = typeof customSignalUrl === 'string' && customSignalUrl.trim()
    ? customSignalUrl.trim()
    : PRIMARY_W2G_SIGNAL_URL
  return [...new Set([primary, ...FALLBACK_W2G_TRACKERS].filter(Boolean))]
}

export const DEFAULT_W2G_TRACKERS = defaultW2GTrackers()
