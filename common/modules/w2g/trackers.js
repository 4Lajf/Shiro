/**
 * Default endpoints for Watch Together lobbies.
 *
 * Primary: first-party WebSocket room relay `wss://watch.anithing.moe` (watch-worker) so desktop,
 * Android, TV, and web clients sync reliably even across strict NAT and 5G CGNAT.
 * Fallback (peer-to-peer only when `watch.anithing.moe` is unreachable): `p2pt` WebRTC DataChannels
 * discovered via first-party `wss://signal.anithing.moe` (signal-worker) and public WebTorrent WSS trackers.
 */
export const PRIMARY_W2G_RELAY_URL = 'wss://watch.anithing.moe'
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
