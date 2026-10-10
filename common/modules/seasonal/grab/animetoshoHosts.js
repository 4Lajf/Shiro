/**
 * Anime Tosho endpoints, in one place.
 *
 * - `ANIMETOSHO_FEED` is Anime Tosho NEW's API/feed host. Its canonical domain moved from
 *   `.xyz` to `.net` on 2026-09-27; `.xyz` now answers every request with a 308 (kept until
 *   May 2027), which `redirect: 'error'` fetches treat as a failure.
 * - `ANIMETOSHO_ARCHIVE_FEED` is the frozen original animetosho.org (no ingestion since
 *   2026-05-09). `feed.animetosho.org` no longer resolves; the archive answers on the
 *   website host instead, which is planned to go away in May 2027.
 */
export const ANIMETOSHO_FEED = 'https://feed.animetosho.net'
export const ANIMETOSHO_SITE = 'https://animetosho.net'
export const ANIMETOSHO_ARCHIVE_FEED = 'https://animetosho.org/feed/json'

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
