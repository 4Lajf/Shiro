/**
 * What the release search's Mirrors dialog lists for a row (ReleaseSearch.svelte `openMirrors`). The row's own links come first; a
 * row with none asks the index (`GET /releases/{btih}/mirrors`, releaseIndexClient `mirrors`), which looks the release up on Anime
 * Tosho. Only while the Shiru source is on: off, the app asks the server nothing (owner 2026-11-04 15:45).
 *
 * - links found: they are listed (label and address), with the release's Anime Tosho page (`viewPage`) when the index names one.
 * - Nyaa removed the upload (410): `removed`, no links: the dialog says so plainly.
 * - a lookup that failed: the row's own list, and `failed` names why, so the dialog says it instead of "No website links found."
 *   (R458: the words are a chat's, listed for the owner to correct; `MIRROR_FAILURE_LINES`).
 */
import { writable } from 'simple-store-svelte'
import { releaseIndexClient } from './releaseIndexClient.js'
import { shiruSourceEnabled } from '@/modules/extensions/shiruSource.js'

/** Why no direct download links came, in the dialog's words (releaseIndexClient `mirrors` `why`). */
export const MIRROR_FAILURE_LINES = Object.freeze({
  'used-up': 'Shiru has looked up as many direct downloads as it may today. Try again tomorrow.',
  busy: 'Too many direct downloads were looked up just now. Try again in a minute.',
  tosho: 'Anime Tosho, where Shiru looks up direct downloads, did not answer. Try again in a few minutes.',
  'still-asking': 'Anime Tosho has not answered yet. Open Direct download again in a minute.',
  'not-served': "Shiru's search service does not list this upload, so it cannot look up its direct downloads.",
  unreachable: 'Shiru could not connect to its search service, so no direct downloads were looked up. Check your internet connection and try again.'
})

/** What a lookup this session found, by info hash: how many mirrors (0 when none). The Mirrors button reads it. */
export const lookedUpMirrors = writable(/** @type {Record<string, number>} */ ({}))

/**
 * How long a "taken down" answer hides a row's Mirrors button. The answer is the server's stored mark, and such marks have been
 * wrong (2 of 2,237 asked on 2026-11-11); it used to hide the button until the app was restarted. After this the server's own
 * count shows again, and a click asks anew (owner 2026-11-11: "doing anything as final is scary").
 */
export const REMOVED_HIDES_MS = 10 * 60_000
/** When a lookup last heard "taken down", by info hash. @type {Map<string, number>} */
const removedAt = new Map()

/**
 * How many mirrors a row is known to have: its own links, the server's count (`mirrorCount`, a number, or absent / "unknown"), or
 * what a lookup found; null when nobody knows. The Mirrors button shows only above 0 (owner 2026-11-09: "Display only Mirrors
 * button when there are mirrors").
 * @param {any} result
 * @param {Record<string, number>} [looked]
 * @param {number} [now]
 * @returns {number | null}
 */
export function knownMirrorCount (result, looked = lookedUpMirrors.value, now = Date.now()) {
  const own = rowMirrors(result).length
  if (own) return own
  const hash = torrentHash(result)
  if (hash && removedAt.has(hash) && now - Number(removedAt.get(hash)) < REMOVED_HIDES_MS) return 0
  if (hash && Number.isFinite(looked?.[hash])) return looked[hash]
  const served = Number(result?.mirrorCount)
  return result?.mirrorCount != null && result.mirrorCount !== 'unknown' && Number.isFinite(served) ? served : null
}

/** The row's own http(s) mirror links. @param {any} result */
export function rowMirrors (result) {
  return Array.isArray(result?.mirrors) ? result.mirrors.filter((m) => /^https?:\/\//i.test(String(m?.url || ''))) : []
}

/** The row's info hash when it is a torrent, else ''. @param {any} result */
function torrentHash (result) {
  if (result?.kind === 'nzb') return ''
  const h = String(result?.hash || result?.infoHash || '').toLowerCase()
  return /^[0-9a-f]{40}$/.test(h) ? h : ''
}

/**
 * @param {any} result the modal row
 * @param {{ client?: { mirrors: (btih: string) => Promise<any> } | null, sourceOn?: boolean, now?: number }} [o]
 * @returns {Promise<{ mirrors: Array<{ label: string, url: string, host?: string }>, removed: boolean, viewPage: string | null,
 *   failed: string | null }>} never rejects; `failed`: the line saying why the lookup brought nothing, or null
 */
export async function mirrorsFor (result, { client = releaseIndexClient(), sourceOn = shiruSourceEnabled(), now = Date.now() } = {}) {
  const own = rowMirrors(result)
  const hash = torrentHash(result)
  if (own.length || !sourceOn || !client?.mirrors || !hash) return { mirrors: own, removed: false, viewPage: null, failed: null }
  let answer = null
  try { answer = await client.mirrors(hash) } catch { answer = { status: 'failed', why: 'unreachable' } }
  if (answer?.status === 'deleted') {
    // Remembered with its time, not as a count of 0: a count stands for the session (the store tells the button to look again).
    removedAt.set(hash, now)
    const { [hash]: _, ...rest } = lookedUpMirrors.value
    lookedUpMirrors.value = rest
    return { mirrors: [], removed: true, viewPage: null, failed: null }
  }
  if (answer?.status === 'ok' && Array.isArray(answer.mirrors)) {
    removedAt.delete(hash)
    const mirrors = rowMirrors(answer)
    lookedUpMirrors.value = { ...lookedUpMirrors.value, [hash]: mirrors.length }
    return { mirrors, removed: false, viewPage: typeof answer.viewPage === 'string' ? answer.viewPage : null, failed: null }
  }
  const failed = answer?.status === 'failed' ? (MIRROR_FAILURE_LINES[answer.why] || MIRROR_FAILURE_LINES.unreachable) : null
  return { mirrors: own, removed: false, viewPage: null, failed }
}
