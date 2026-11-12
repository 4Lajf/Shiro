/**
 * A release whose link answered with a different file (owner 2026-11-11: "but if that s the caes user or we wont ever know that
 * the fingerprint doesnt match"). The click is still served the right release (clickedRow.js: its own .torrent from another of
 * its links, or its magnet); this file is how the viewer and a bug report get to know it happened:
 *  - one plain line, in a pop-up when it happens and on the release's row while the window lists it again this session;
 *  - the detail (the link, the fingerprint it answered with, the release's own) behind "Show error details" (errorDetails.js);
 *  - `mismatchReport`: what the release server would be told, once it has a place to count these (it has none today: the app's
 *    only posts are /requests and /releases/<fingerprint>/seeders). The release's fingerprint, the other one, the link's host:
 *    nothing about the viewer.
 * Kept for the session only (a list of the app's memory, not stored).
 */
import { writable } from 'svelte/store'

export const LINK_MISMATCH_LINE = "This download's link pointed to a different file. Shiru is getting the right one another way."

/** @typedef {{ link: string, got: string | null, expected: string }} LinkMismatch */

/** The detail for "Show error details" and a bug report. @param {LinkMismatch} m */
export function mismatchDetail (m) {
  return `link ${m.link} answered with the file ${m.got || '(unreadable)'}; this release is ${m.expected}`
}

/** What the release server would be told: fingerprints and the link's host only. @param {LinkMismatch} m */
export function mismatchReport (m) {
  let linkHost = ''
  try { linkHost = new URL(m.link).hostname } catch {}
  return { btih: m.expected, answeredBtih: m.got || null, linkHost }
}

/** By the release's fingerprint. @type {import('svelte/store').Writable<Record<string, LinkMismatch>>} */
export const linkMismatches = writable({})

/** Remember that this release's link answered with another file. @param {LinkMismatch} m */
export function noteLinkMismatch (m) {
  if (!m?.expected || !m.link) return
  linkMismatches.update((all) => ({ ...all, [m.expected]: m }))
}

/**
 * The mismatch seen for this row, while the row still carries the link that was wrong (a list from the server with the link put
 * right shows no line).
 * @param {{ hash?: string, infoHash?: string, link?: string, nyaaUrl?: string, toshoUrl?: string, mirrors?: Array<{ url?: string }> }} row
 * @param {Record<string, LinkMismatch>} all
 * @returns {LinkMismatch | null}
 */
export function mismatchOf (row, all) {
  const m = all?.[String(row?.hash || row?.infoHash || '').toLowerCase()]
  if (!m) return null
  const id = (/\/(?:download|view|torrent)\/(\d+)/.exec(m.link) || [])[1]
  const links = [row?.link, row?.nyaaUrl, row?.toshoUrl, row?.pageUrl, ...(Array.isArray(row?.mirrors) ? row.mirrors.map((x) => x?.url) : [])].filter((x) => typeof x === 'string' && x)
  return links.some((l) => l === m.link || (id && new RegExp(`/(?:download|view|torrent)/${id}(?:\\.torrent)?(?:$|[?#])`).test(l) && hostOf(l) === hostOf(m.link))) ? m : null
}
function hostOf (url) {
  try { return new URL(url).hostname } catch { return '' }
}
