/**
 * Which episodes of a schedule feed the viewer was already told about. The stored mark was only this device's clock at the last check,
 * and an episode that reached the feed's copy later than it was added (the copy can be minutes old, or the clock ahead) lay before the
 * mark and was never told. So the episodes seen are kept by name, and one that comes up to a day late is still new.
 *
 * Pure: no imports, no app state. Times in unix seconds. Selftest: plainNotice.selftest.mjs.
 */

const DAY = 24 * 60 * 60
/** An entry dated further ahead than this is likely a bad one. */
const AHEAD = 600
/** How far behind the newest episode seen one may still come in. */
const LATE = DAY
/** How long an episode seen is remembered behind the newest one. */
const KEPT = 14 * DAY

/** @typedef {{ stamp: number, from: number, newest: number, items: Record<string, number> }} Told */

/** @param {any} entry a feed's row */
const keyOf = (entry) => `${entry?.id}:${entry?.episode?.aired}`

/** When an episode aired or came into the feed, whichever is later; 0 when neither is known. @param {any} entry @param {number} now */
function timeOf (entry, now) {
  const times = [entry?.episode?.airedAt, entry?.episode?.addedAt].map((at) => Math.floor(new Date(at).getTime() / 1_000))
  return Math.max(0, ...times.filter((at) => at <= now + AHEAD))
}

/**
 * @param {Told | null | undefined} told what was kept, if anything
 * @param {number} stamp the stored mark of the last check; one another version wrote since is not `told`'s own, and counts as it did there
 * @param {number} now
 */
export function toldSoFar (told, stamp, now) {
  const mark = Number(stamp) || 0
  const from = told && told.stamp === mark ? told.from : Math.max(told?.from || 0, mark > now + DAY ? now : mark)
  const newest = told?.newest || 0
  const items = told?.items || {}
  return {
    /** @param {any} entry @returns {boolean} */
    isNew: (entry) => {
      const at = timeOf(entry, now)
      return at > 0 && at >= Math.max(from, newest - LATE) && !Object.hasOwn(items, keyOf(entry))
    },
    /** What to keep once these rows were seen; `now` is then the mark to store. @param {any[]} entries @returns {Told} */
    with: (entries) => {
      const seen = entries.map((entry) => [keyOf(entry), timeOf(entry, now)]).filter(([, at]) => at)
      const last = seen.reduce((max, [, at]) => Math.max(max, at), newest)
      return { stamp: now, from, newest: last, items: Object.fromEntries([...Object.entries(items), ...seen].filter(([, at]) => at >= last - KEPT)) }
    }
  }
}

/**
 * The mark of AniList's own notices: the newest one's time as AniList gives it, never this device's clock. With none yet it is 1, so
 * the first that comes is told.
 * @param {number} mark the stored one @param {{ createdAt: number }[]} notices
 */
export const newestNotice = (mark, notices) => notices.reduce((max, { createdAt }) => Math.max(max, Number(createdAt) || 0), Math.max(1, Number(mark) || 0))
