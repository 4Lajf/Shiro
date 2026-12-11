/**
 * The downloads whose release its site has removed, as the Downloads list reads them: each such row carries one plain line.
 *
 * A removed release is most often a fake that was taken down (security audit 2026-11-11). A download of it that is running is
 * stopped and the viewer told (removedRelease.js); one that already sits finished is told about and marked here: nothing of it
 * is deleted or stopped, but its row says what happened, so it does not play like any other (security audit 2026-11-12).
 * Kept in the app's own storage; a release found again on its site loses its mark.
 */
import { writable } from 'simple-store-svelte'

import { HEX40 } from '../../lib/hash.js'

const KEY = 'removedReleasesMarked'

/** What a marked row says. */
export const REMOVED_ROW_LINE = 'Its site removed this download.'

/** @returns {Record<string, string>} hash -> site */
function read () {
  try {
    const kept = JSON.parse(globalThis.localStorage?.getItem(KEY) || '{}')
    return kept && typeof kept === 'object' && !Array.isArray(kept) ? Object.fromEntries(Object.entries(kept).filter(([hash, site]) => HEX40.test(hash) && typeof site === 'string').slice(-500)) : {}
  } catch {
    return {}
  }
}

/** hash -> the site that removed it ('nyaa' | 'sukebei'). */
export const removedMarks = writable(read())

function keep (next) {
  removedMarks.value = next
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(next).slice(-500)))) } catch { /* storage full or absent: kept for this run only */ }
}

/**
 * Whether a download's row carries the line: its release is marked removed. The row passes its download's fingerprint as it is
 * now (the row of the download being played is reused for the next one), in any case.
 * @param {Record<string, string>} marks `$removedMarks` @param {unknown} hash
 */
export const rowMarkedRemoved = (marks, hash) => {
  const h = String(hash || '').toLowerCase()
  return HEX40.test(h) && Object.hasOwn(marks || {}, h)
}

/** What removedRelease.js's watch takes as `marks`. */
export const storedMarks = Object.freeze({
  /** @param {string} hash @param {string} site */
  add (hash, site) {
    const h = String(hash || '').toLowerCase()
    if (!HEX40.test(h) || removedMarks.value[h] === site) return
    keep({ ...removedMarks.value, [h]: site === 'sukebei' ? 'sukebei' : 'nyaa' })
  },
  /** @param {string} hash */
  delete (hash) {
    const h = String(hash || '').toLowerCase()
    if (!(h in removedMarks.value)) return
    const { [h]: _gone, ...rest } = removedMarks.value
    keep(rest)
  }
})
