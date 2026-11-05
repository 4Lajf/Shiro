/**
 * What the release search's Mirrors dialog lists for a row (TorrentResults.svelte `openMirrors`). The row's own links come first; a
 * row with none asks the index (`GET /releases/{btih}/mirrors`, releaseIndexClient `mirrors`), which looks the release up on Anime
 * Tosho, in place of the lookup the app did itself before its own search was removed. Only while the Shiru source is on: off, the
 * app asks the server nothing (owner 2026-11-04 15:45).
 *
 * - links found: they are listed (label and address), with the release's Anime Tosho page (`viewPage`) when the index names one.
 * - Nyaa removed the upload (410): `removed`, no links: the dialog says so plainly.
 * - anything else (not served, its checks failed, unreachable): the row's own list, as the dialog showed before.
 */
import { releaseIndexClient } from './releaseIndexClient.js'
import { shiruSourceEnabled } from '@/modules/extensions/shiruSource.js'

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
  if (answer?.status === 'deleted') return { mirrors: [], removed: true, viewPage: null }
  if (answer?.status === 'ok' && Array.isArray(answer.mirrors)) {
    return { mirrors: rowMirrors(answer), removed: false, viewPage: typeof answer.viewPage === 'string' ? answer.viewPage : null }
  }
  return { mirrors: own, removed: false, viewPage: null }
}
