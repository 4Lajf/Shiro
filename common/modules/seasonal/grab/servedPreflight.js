/**
 * Before AutoGrab downloads the server's pick: is the release still listed on Nyaa? A deleted upload can be harmful and is never
 * taken (not even its Usenet copy).
 *
 * The server checked the listing when it judged the episode and says so on the episode's own rows (`existence`); that answer is
 * used as it is, with no request. Only a pick those rows say nothing about (a /rank pick outside the episode's rows) is asked about
 * (`GET /releases/{btih}/existence`). Only a confirmed deletion refuses: unknown, stale or unreachable downloads anyway (owner
 * 2026-11-05: "Yes, download anyway").
 *
 * Seeders are not counted here. The server counted them when it picked, and a download that moves no bytes is given up for the next
 * release by the stuck-download watchdog (statusBridge.js, hashRematch.js).
 */
import { HEX40 } from '../../lib/hash.js'

/**
 * What the episode's rows say about a release's Nyaa listing: 'present', 'deleted', 'unknown' (the server checked and could not
 * confirm either), or null when no row of that hash states a check.
 * @param {string} hash @param {Array<{ btih?: string, existence?: { status?: string | null } | null }>} rows `releaseIndexClient` `rows(target)`
 * @returns {'present' | 'deleted' | 'unknown' | null}
 */
export function listedExistenceOf (hash, rows) {
  const h = String(hash || '').toLowerCase()
  let stated = null
  for (const row of Array.isArray(rows) ? rows : []) {
    if (String(row?.btih || '').toLowerCase() !== h || !row.existence || typeof row.existence !== 'object') continue
    const status = row.existence.status
    if (status === 'present' || status === 'deleted') return status
    stated = 'unknown'
  }
  return stated
}

/**
 * The server's word on a release's Nyaa listing, asked now: 'present', 'deleted', or null when unknown (not served, unreachable,
 * stale, malformed). Never rejects.
 * @param {string} hash @param {{ existence?: ((btih: string) => Promise<any>) | null }} o
 * @returns {Promise<'present' | 'deleted' | null>}
 */
export async function servedExistenceOf (hash, { existence }) {
  const h = String(hash || '').toLowerCase()
  if (!HEX40.test(h) || typeof existence !== 'function') return null
  try {
    const got = await existence(h)
    if (got?.stale) return null
    return got?.status === 'deleted' || got?.status === 'present' ? got.status : null
  } catch {
    return null
  }
}

/**
 * Whether AutoGrab may take the release. A Usenet post is judged by its source torrent (`infoHash`); one that names none is taken.
 * @param {{ item: any, rows?: any[], existence?: ((btih: string) => Promise<any>) | null }} o `rows`: the episode's rows
 *   (`releaseIndexClient` `rows(target)`); `existence`: the server's check, asked only when the rows say nothing about the release
 * @returns {Promise<{ take: true } | { take: false, reason: 'nyaa_deleted', detail: Record<string, any> }>}
 */
export async function servedPreflight ({ item, rows = [], existence = null }) {
  const hash = String(item?.infoHash || '').toLowerCase()
  if (!HEX40.test(hash)) return { take: true }
  const listed = listedExistenceOf(hash, rows) ?? await servedExistenceOf(hash, { existence })
  if (listed !== 'deleted') return { take: true }
  return { take: false, reason: 'nyaa_deleted', detail: { cause: item?.kind === 'nzb' ? 'served_nzb_source_gone' : 'served_existence_gone', hash, transient: true, served: true } }
}
