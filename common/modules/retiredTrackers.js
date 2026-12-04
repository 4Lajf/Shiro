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
const CHECKED_2026_11_25 = Date.UTC(2026, 10, 25)
/** host -> when it was last found gone */
const RETIRED_HOSTS = new Map([
  ['open.acgnxtracker.com', CHECKED_2026_11_09], ['tracker.acgnx.se', CHECKED_2026_11_09], ['anidex.moe', CHECKED_2026_11_09],
  ['tracker.btorrent.xyz', CHECKED_2026_11_09], ['tracker.files.fm', CHECKED_2026_11_09],
  ['tracker.beeimg.com', CHECKED_2026_11_25]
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

const hostOf = (url) => { try { return new URL(String(url)).hostname.toLowerCase() } catch { return '' } }

/**
 * @param {unknown} urls a tracker list
 * @param {number} [now]
 * @param {{ keep?: unknown }} [o] `keep`: the viewer's own tracker list from Settings: a host in it is never taken out, here or
 *   from a release's own list (the viewer put it there, or put it back)
 * @returns {string[]} the list without retired trackers; anything that isn't a list stays an empty one
 */
export function withoutRetiredTrackers (urls, now = Date.now(), { keep = [] } = {}) {
  const kept = new Set((Array.isArray(keep) ? keep : []).map(hostOf).filter(Boolean))
  return Array.isArray(urls) ? urls.filter((url) => kept.has(hostOf(url)) || !isRetiredTracker(url, now)) : []
}

/** The key, inside the settings, of the check whose hosts were already taken out of this install's tracker list. */
export const RETIRED_STRIPPED_KEY = 'retiredTrackersStripped'
/** Names the current check: it changes when a host is checked again or added, and the Settings list is then cleaned once more. */
export const RETIRED_CHECK = [...RETIRED_HOSTS].map(([host, at]) => `${host}@${at}`).sort().join(',')

/**
 * The Settings tracker list an install starts with. Hosts found gone are taken out of it ONCE per check (older settings still
 * held them from the defaults of their day); the settings remember that it was done. After that the list is the viewer's own:
 * a host they add back (the owner-rules audit's example: tracker.files.fm) is never taken out again at a later start.
 * @param {Record<string, any>} settings the settings the app is about to start with; the marker is set in place
 * @param {number} [now]
 * @returns {string[]} the tracker list to start with
 */
export function settingsTrackersAtStart (settings, now = Date.now()) {
  const list = Array.isArray(settings?.trackers) ? settings.trackers : []
  if (settings?.[RETIRED_STRIPPED_KEY] === RETIRED_CHECK) return list
  if (settings && typeof settings === 'object') settings[RETIRED_STRIPPED_KEY] = RETIRED_CHECK
  return withoutRetiredTrackers(list, now)
}
