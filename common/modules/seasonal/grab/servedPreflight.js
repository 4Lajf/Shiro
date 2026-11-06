/**
 * The app's own checks before AutoGrab downloads the server's precomputed answer (`servedDeliveryFor` `take`).
 *
 * A session safety check (R57; not an owner rule): the app checks seeders live before AutoGrab downloads. The served answer
 * was judged when the server last walked the episode; its swarm may have died since. So the app scrapes the release's trackers itself first (the torrent
 * worker's scrape, under the tracker breaker, trackerHealth.js) and does not take a release that measures 0 seeders: the episode
 * is recorded and asked again on the next check, as a /rank pick with no seeders is. At the same time it asks the server whether
 * the upload is still on Nyaa (port audit G3, `releaseIndexClient` `existence`): a deleted upload is never taken. An answer that is
 * not a confirmed 'deleted' (stale, unknown, an error) is taken: fail open (owner 2026-11-05, port audit 8 N3: "Yes, download anyway").
 *
 * A Usenet post is checked by its source torrent's Nyaa listing only (port audit 9 G2; no swarm to count).
 *
 * Never a wait (owner 2026-11-01: "dont wait, dont wait on any source"): the scrape ends at the check's deadline, and a count the
 * app could not measure (a failed or timed-out scrape, a tracker the breaker skips, no worker) does not block the download.
 */
import { TRACKER_CHECK_DEADLINE_MS } from './trackerHealth.js'

/**
 * The release's seeders as the trackers answer now, or null when unmeasured.
 * @param {string} hash
 * @param {{ scrape?: ((id: string, hashes: string[]) => Promise<any>) | null, deadlineMs?: number }} o
 * @returns {Promise<number | null>}
 */
export async function liveSeedersOf (hash, { scrape, deadlineMs = TRACKER_CHECK_DEADLINE_MS }) {
  const h = String(hash || '').toLowerCase()
  if (!/^[a-f0-9]{40}$/.test(h) || typeof scrape !== 'function') return null
  let timer = null
  try {
    const rows = await Promise.race([
      Promise.resolve(scrape(`autograb-${h}-${Date.now()}`, [h])),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), deadlineMs) })
    ])
    const row = (Array.isArray(rows) ? rows : []).find((r) => String(r?.hash || '').toLowerCase() === h)
    return Number.isSafeInteger(row?.complete) && row.complete >= 0 ? row.complete : null
  } catch {
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * The server's word on whether the release is still listed on Nyaa (`GET /releases/{btih}/existence`, the server rechecks Nyaa
 * within the request): 'present', 'deleted', or null when unknown (not served, unreachable, stale, malformed). Never rejects.
 * @param {string} hash
 * @param {{ existence?: ((btih: string) => Promise<any>) | null }} o
 * @returns {Promise<'present' | 'deleted' | null>}
 */
export async function servedExistenceOf (hash, { existence }) {
  const h = String(hash || '').toLowerCase()
  if (!/^[a-f0-9]{40}$/.test(h) || typeof existence !== 'function') return null
  try {
    const got = await existence(h)
    if (got?.stale) return null
    return got?.status === 'deleted' || got?.status === 'present' ? got.status : null
  } catch {
    return null
  }
}

/**
 * Whether AutoGrab may take the served release now: its live seeders (above) and, asked at the same time, whether the server
 * says it is still on Nyaa (port audit G3: a deleted upload can be harmful and is never taken). Gone: not taken, asked again on
 * the next check. Unknown or stale: taken (the same never-wait rule; owner 2026-11-05 "Yes, download anyway").
 * @param {{ item: any, scrape?: ((id: string, hashes: string[]) => Promise<any>) | null, existence?: ((btih: string) => Promise<any>) | null,
 *   deadlineMs?: number }} o
 * @returns {Promise<{ take: true, seeders: number | null, existence: 'present' | null } | { take: false, reason: string, detail: Record<string, any> }>}
 */
export async function servedPreflight ({ item, scrape, existence, deadlineMs }) {
  if (item?.kind === 'nzb') {
    // A Usenet post has no swarm to count, but it is a copy of a torrent (its `infoHash`, the source the index served: pipeline.mjs
    // usenetRow `btih`). Owner rule 7 (port audit 9 G2): a release confirmed deleted from Nyaa is never auto-fetched, not even from
    // Usenet; the same server check as a torrent's. Unknown (no source hash, not on Nyaa, stale, unreachable) is taken: "Yes,
    // download anyway" covers only unknown existence.
    const source = String(item?.infoHash || '').toLowerCase()
    const listed = await servedExistenceOf(source, { existence })
    if (listed === 'deleted') return { take: false, reason: 'nyaa_deleted', detail: { cause: 'served_nzb_source_gone', hash: source, transient: true, served: true } }
    return { take: true, seeders: null, existence: listed }
  }
  const hash = String(item?.infoHash || '').toLowerCase()
  const [listed, seeders] = await Promise.all([servedExistenceOf(hash, { existence }), liveSeedersOf(hash, { scrape, deadlineMs })])
  if (listed === 'deleted') return { take: false, reason: 'nyaa_deleted', detail: { cause: 'served_existence_gone', hash, transient: true, served: true } }
  if (seeders === 0) return { take: false, reason: 'release_no_seeders', detail: { cause: 'served_live_scrape_zero', hash, seeders: 0, transient: true, served: true } }
  return { take: true, seeders, existence: listed }
}
