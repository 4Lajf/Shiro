/**
 * Trackers that no longer exist, by host. Older settings and torrents already on disk still name them, and every announce to one
 * fails. Checked from this PC 2026-11-09: open.acgnxtracker.com and tracker.acgnx.se have no address, anidex.moe:6969 and
 * tracker.btorrent.xyz refuse the connection, tracker.files.fm answers 503 to the tracker socket.
 */
const RETIRED_HOSTS = new Set(['open.acgnxtracker.com', 'tracker.acgnx.se', 'anidex.moe', 'tracker.btorrent.xyz', 'tracker.files.fm'])

/** @param {unknown} url */
export function isRetiredTracker (url) {
  try {
    return RETIRED_HOSTS.has(new URL(String(url)).hostname.toLowerCase())
  } catch {
    return false
  }
}

/**
 * @param {unknown} urls a tracker list
 * @returns {string[]} the list without retired trackers; anything that isn't a list stays an empty one
 */
export function withoutRetiredTrackers (urls) {
  return Array.isArray(urls) ? urls.filter((url) => !isRetiredTracker(url)) : []
}
