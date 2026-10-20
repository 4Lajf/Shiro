/**
 * Anime Tosho endpoints, in one place.
 *
 * - `ANIMETOSHO_FEED` is Anime Tosho NEW's API/feed host. Its canonical domain moved from
 *   `.xyz` to `.net` on 2026-09-27; `.xyz` now answers every request with a 308 (kept until
 *   May 2027), which `redirect: 'error'` fetches treat as a failure. It serves the JSON API
 *   (`/json`, `/json/v1/*`) and the Torznab API (`/api`).
 * - `NYAA_CACHE_ORIGIN` is NyaaCacheV2, Anime Tosho's full nyaa.si / sukebei mirror. Same
 *   RSS format and query syntax as nyaa.si, answered in a fraction of the time, but its
 *   seeder counts are stale and it does not mark torrents nyaa deleted. The app never asks it:
 *   a failed nyaa.si search is retried and otherwise waits for the next poll (nyaaRetry.js).
 *   Only the strict benchmark transport still uses it as nyaa.si's error fallback
 *   (nyaaCache.js), until that transport drops it too.
 *
 * The original animetosho.org is a frozen archive whose content Anime Tosho NEW imported in
 * full (the extra `.org`-only rows were AniDB mis-tags), so nothing asks it any more.
 */
export const ANIMETOSHO_FEED = 'https://feed.animetosho.net'
export const ANIMETOSHO_SITE = 'https://animetosho.net'
/** Torznab/Newznab endpoint of Anime Tosho NEW (`t=tvsearch|movie|search`). */
export const ANIMETOSHO_TORZNAB = `${ANIMETOSHO_FEED}/api`
export const NYAA_CACHE_ORIGIN = 'https://cache.animetosho.net'
/** RSS/listing roots of the cache, per tracker. Same `?page=rss&c=&f=&q=` grammar as nyaa. */
export const NYAA_CACHE_ROOTS = Object.freeze({
  nyaa: `${NYAA_CACHE_ORIGIN}/nyaasi/`,
  sukebei: `${NYAA_CACHE_ORIGIN}/nyaasi-sukebei/`
})

const LEGACY_FEED_ORIGINS = ['https://feed.animetosho.xyz']

/**
 * Evidence recorded before the domain move carries `feed.animetosho.xyz` URLs. Compare a
 * recorded URL against the URL we would build today with the legacy origin mapped onto the
 * current one, so retained receipts keep validating. Nothing else is normalised.
 *
 * @param {unknown} recorded
 * @param {unknown} expected
 */
export function sameAnimetoshoFeedUrl (recorded, expected) {
  if (typeof recorded !== 'string' || typeof expected !== 'string') return false
  if (recorded === expected) return true
  for (const legacy of LEGACY_FEED_ORIGINS) {
    if (recorded.startsWith(`${legacy}/`) && `${ANIMETOSHO_FEED}${recorded.slice(legacy.length)}` === expected) return true
  }
  return false
}
