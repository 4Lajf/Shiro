/**
 * The app's own checks before AutoGrab downloads the server's precomputed answer (`servedDeliveryFor` `take`).
 *
 * Owner 2026-11-02: "The app still checks seeders live before AutoGrab downloads". The served answer was judged when the server
 * last walked the episode; its swarm may have died since. So the app scrapes the release's trackers itself first (the torrent
 * worker's scrape, under the tracker breaker, trackerHealth.js) and does not take a release that measures 0 seeders: the episode
 * is recorded and asked again on the next check, as a /rank pick with no seeders is.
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
 * Whether AutoGrab may take the served release now.
 * @param {{ item: any, scrape?: ((id: string, hashes: string[]) => Promise<any>) | null, deadlineMs?: number }} o
 * @returns {Promise<{ take: true, seeders: number | null } | { take: false, reason: string, detail: Record<string, any> }>}
 */
export async function servedPreflight ({ item, scrape, deadlineMs }) {
  // A Usenet post has no swarm to count.
  if (item?.kind === 'nzb') return { take: true, seeders: null }
  const hash = String(item?.infoHash || '').toLowerCase()
  const seeders = await liveSeedersOf(hash, { scrape, deadlineMs })
  if (seeders === 0) return { take: false, reason: 'release_no_seeders', detail: { cause: 'served_live_scrape_zero', hash, seeders: 0, transient: true, served: true } }
  return { take: true, seeders }
}
