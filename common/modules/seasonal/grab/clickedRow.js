/**
 * What the engine is handed for a release the viewer clicks in the release window (Play or Download), with the same safety check
 * a download the app starts by itself has always had (torrentPayload.js): a link is only a place, so what it answers with is kept
 * only when it is the clicked release's own .torrent (its info hash is the row's); otherwise the row's own magnet is used, never
 * the link. Owner rule: the safety checks always run. (2026-11-11: a row whose link named another listing would have played that
 * other release, or failed on a missing page.)
 *
 * A row with no hash (an extension's row that names none) cannot be checked and goes as listed, as before.
 */
import { resolveVerifiedTorrentStagePayload, normalizeTorrentInfoHash, expectedInfoHashMagnet } from './torrentPayload.js'
import { directTorrentMetadataUrls } from './torrentId.js'

/** A click is waited on by a person: one try per link, a short wait for an answer, then the magnet. */
const CLICK_TRIES = 1
const CLICK_TIMEOUT_MS = 6_000

/**
 * @param {{ link?: string, hash?: string, infoHash?: string, title?: string, toshoUrl?: string, nyaaUrl?: string, guid?: string, mirrors?: Array<{ url?: string }> }} row
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number, tries?: number, sleepImpl?: (ms: number) => any, trackers?: unknown[] }} [deps] for tests
 * @returns {Promise<{ id: Uint8Array | string, kind: 'torrent_bytes' | 'magnet' | 'as_listed' | 'rejected', error?: string, mismatch?: { link: string, got: string | null, expected: string } }>}
 *   `id`: the release's verified .torrent bytes, a magnet for its hash, the row's link as listed (no hash to check), or '' when
 *   nothing may be started (`kind: 'rejected'`: the row's own magnet names another release). `mismatch`: one of the row's links
 *   answered with another release's .torrent (linkMismatch.js says so to the viewer)
 */
export async function clickedRowPayload (row, deps = {}) {
  const link = String(row?.link || '').trim()
  const hash = normalizeTorrentInfoHash(row?.hash || row?.infoHash)
  if (!hash) return { id: link, kind: 'as_listed' }
  // A local copy's row may name the release by its hash alone: the engine opens that from what it already holds.
  if (normalizeTorrentInfoHash(link) === hash) return { id: link, kind: 'as_listed' }
  const resolved = await resolveVerifiedTorrentStagePayload(link || expectedInfoHashMagnet(hash, { title: row?.title }), hash, {
    directUrls: directTorrentMetadataUrls(row),
    title: row?.title,
    tries: CLICK_TRIES,
    timeoutMs: CLICK_TIMEOUT_MS,
    ...deps
  })
  if (!resolved.payload) return { id: '', kind: 'rejected', error: resolved.error }
  const wrong = resolved.mismatches?.[0]
  return { id: resolved.payload, kind: resolved.kind, ...(wrong ? { mismatch: { link: wrong.url, got: wrong.got, expected: hash } } : {}) }
}

/** .torrent bytes as the text a play hands the engine (`add(..., base64 = true)`). @param {Uint8Array} bytes */
export function bytesToBase64 (bytes) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}
