/**
 * What the release search's Mirrors dialog lists for a row (TorrentResults.svelte `openMirrors`). The row's own links come first; a
 * row with none asks the index (`GET /releases/{btih}/mirrors`, releaseIndexClient `mirrors`), which looks the release up on Anime
 * Tosho. Only while the Shiru source is on: off, the app asks the server nothing (owner 2026-11-04 15:45).
 *
 * - links found: they are listed (label and address), with the release's Anime Tosho page (`viewPage`) when the index names one.
 * - Nyaa removed the upload (410): `removed`, no links: the dialog says so plainly.
 * - anything else (not served, its checks failed, unreachable): the row's own list.
 */
import { writable } from 'simple-store-svelte'
import { releaseIndexClient } from './releaseIndexClient.js'
import { shiruSourceEnabled } from '@/modules/extensions/shiruSource.js'

/** What a lookup this session found, by info hash: how many mirrors (0 when none). The Mirrors button reads it. */
export const lookedUpMirrors = writable(/** @type {Record<string, number>} */ ({}))

/**
 * How many mirrors a row is known to have: its own links, the server's count (`mirrorCount`, a number, or absent / "unknown"), or
 * what a lookup found; null when nobody knows. The Mirrors button shows only above 0 (owner 2026-11-09: "Display only Mirrors
 * button when there are mirrors").
 * @param {any} result
 * @param {Record<string, number>} [looked]
 * @returns {number | null}
 */
export function knownMirrorCount (result, looked = lookedUpMirrors.value) {
  const own = rowMirrors(result).length
  if (own) return own
  const hash = torrentHash(result)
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
 * @param {{ client?: { mirrors: (btih: string) => Promise<any> } | null, sourceOn?: boolean }} [o]
 * @returns {Promise<{ mirrors: Array<{ label: string, url: string, host?: string }>, removed: boolean, viewPage: string | null }>}
 *   never rejects
 */
export async function mirrorsFor (result, { client = releaseIndexClient(), sourceOn = shiruSourceEnabled() } = {}) {
  const own = rowMirrors(result)
  const hash = torrentHash(result)
  if (own.length || !sourceOn || !client?.mirrors || !hash) return { mirrors: own, removed: false, viewPage: null }
  let answer = null
  try { answer = await client.mirrors(hash) } catch { answer = null }
  if (answer?.status === 'deleted') {
    lookedUpMirrors.value = { ...lookedUpMirrors.value, [hash]: 0 }
    return { mirrors: [], removed: true, viewPage: null }
  }
  if (answer?.status === 'ok' && Array.isArray(answer.mirrors)) {
    const mirrors = rowMirrors(answer)
    lookedUpMirrors.value = { ...lookedUpMirrors.value, [hash]: mirrors.length }
    return { mirrors, removed: false, viewPage: typeof answer.viewPage === 'string' ? answer.viewPage : null }
  }
  return { mirrors: own, removed: false, viewPage: null }
}
