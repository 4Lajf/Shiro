/**
 * Trackers that no longer exist, by host. Older settings and torrents already on disk still name them, and every announce to one
 * fails. Checked from this PC 2026-11-09: open.acgnxtracker.com and tracker.acgnx.se have no address, anidex.moe:6969 and
 * tracker.btorrent.xyz refuse the connection, tracker.files.fm answers 503 to the tracker socket.
 *
 * That was one check from one PC on one day (for one host a temporary error), and it stood until a new build said otherwise
 * (owner 2026-11-11: "doing anything as final is scary maybe we should likmit those cases to minimum, across the whole app?").
 * So each host carries the day it was checked, and the check stands for `RETIRED_STANDS_MS`: after that a release's own
 * tracker list is announced to in full again (a tracker that is still gone costs a failed announce, as before 2026-11-09).
 * A later check renews a host by giving it a new day here.
 */
const CHECKED_2026_11_09 = Date.UTC(2026, 10, 9)
/** host -> when it was last found gone */
const RETIRED_HOSTS = new Map([
  ['open.acgnxtracker.com', CHECKED_2026_11_09], ['tracker.acgnx.se', CHECKED_2026_11_09], ['anidex.moe', CHECKED_2026_11_09],
  ['tracker.btorrent.xyz', CHECKED_2026_11_09], ['tracker.files.fm', CHECKED_2026_11_09]
])
/** How long a "gone" check stands. */
export const RETIRED_STANDS_MS = 180 * 24 * 60 * 60 * 1000

/** @param {unknown} url @param {number} [now] */
export function isRetiredTracker (url, now = Date.now()) {
  try {
    const checkedAt = RETIRED_HOSTS.get(new URL(String(url)).hostname.toLowerCase())
    return checkedAt != null && now - checkedAt < RETIRED_STANDS_MS
  } catch {
    return false
  }
}

/**
 * @param {unknown} urls a tracker list
 * @param {number} [now]
 * @returns {string[]} the list without retired trackers; anything that isn't a list stays an empty one
 */
export function withoutRetiredTrackers (urls, now = Date.now()) {
  return Array.isArray(urls) ? urls.filter((url) => !isRetiredTracker(url, now)) : []
}
