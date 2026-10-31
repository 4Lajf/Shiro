/**
 * The Newznab indexers AutoGrab can ask (ameNZB, aniNZB) and the user's own credentials for each (pure).
 *
 * A key is a secret of one indexer: it is only ever sent to that indexer's own host. An NZB served anywhere else (Anime Tosho's)
 * is fetched without one, and one indexer's key never goes to the other. The keys live in the user's settings
 * (`settings.seasonal.usenet`, one field per indexer), like the download client's and the provider's credentials.
 *
 * Shared by the renderer (which picks the key for a request) and the main process (which refuses to append a key to any other
 * host), so the two cannot disagree on what a key's host is.
 */

export const AMENZB_BASE = 'https://amenzb.moe'
export const ANINZB_BASE = 'https://aninzb.moe'

/** @typedef {'amenzb' | 'aninzb'} UsenetIndexerId */

/** Each indexer's API base and the settings field holding the user's key for it. */
export const USENET_INDEXERS = Object.freeze({
  amenzb: Object.freeze({ base: AMENZB_BASE, keyField: 'amenzbApiKey' }),
  aninzb: Object.freeze({ base: ANINZB_BASE, keyField: 'aninzbApiKey' })
})

/** @type {readonly UsenetIndexerId[]} */
export const USENET_INDEXER_IDS = Object.freeze(/** @type {UsenetIndexerId[]} */ (Object.keys(USENET_INDEXERS)))

/** Whether a row's host is one of the indexers. @param {any} host */
export function isUsenetIndexer (host) {
  return Object.prototype.hasOwnProperty.call(USENET_INDEXERS, String(host || ''))
}

/**
 * The user's key for one indexer, trimmed; '' when none is set.
 * @param {any} usenet `settings.seasonal.usenet`
 * @param {string} indexer
 */
export function indexerApiKey (usenet, indexer) {
  const spec = isUsenetIndexer(indexer) ? USENET_INDEXERS[/** @type {UsenetIndexerId} */ (indexer)] : null
  return spec ? String(usenet?.[spec.keyField] || '').trim() : ''
}

/** @param {string} url */
function hostOf (url) {
  try {
    return new URL(String(url || '')).hostname.toLowerCase()
  } catch {
    return ''
  }
}

/**
 * The indexer serving a URL (its own host or a subdomain of it, over https), or null.
 * @param {any} url
 * @returns {UsenetIndexerId | null}
 */
export function nzbIndexerOf (url) {
  if (!/^https:\/\//i.test(String(url || ''))) return null
  const host = hostOf(url)
  if (!host) return null
  for (const id of USENET_INDEXER_IDS) {
    const own = hostOf(USENET_INDEXERS[id].base)
    if (host === own || host.endsWith(`.${own}`)) return id
  }
  return null
}

/**
 * The key to fetch one NZB URL with: that URL's own indexer's key, '' for any other host.
 * @param {any} url
 * @param {any} usenet `settings.seasonal.usenet`
 */
export function nzbApiKeyFor (url, usenet) {
  const indexer = nzbIndexerOf(url)
  return indexer ? indexerApiKey(usenet, indexer) : ''
}

/**
 * The indexers a dead torrent's NZB may be asked of: the user turned Usenet on and set what each needs (ameNZB: its key; aniNZB:
 * not switched off, its key optional), as `hostsFor` schedules them for search.
 * @param {any} usenet
 * @returns {UsenetIndexerId[]}
 */
export function configuredIndexers (usenet) {
  if (!usenet?.enabled) return []
  /** @type {UsenetIndexerId[]} */
  const out = []
  if (indexerApiKey(usenet, 'amenzb')) out.push('amenzb')
  if (usenet.aninzb !== false) out.push('aninzb')
  return out
}

/**
 * An indexer's rows for one torrent hash (`info_hash=`), as NZB rows of that torrent. Only a row the indexer itself states that
 * hash for is kept (an indexer that ignores the parameter answers its latest posts instead). Trust is the torrent's own, never
 * granted by the indexer: a post of an untrusted listing is as untrusted as the listing.
 * @param {any[]} rows the indexer's mapped rows
 * @param {string} hash
 * @param {UsenetIndexerId} indexer
 * @param {any[]} [pool] the rows the torrent itself came in
 */
export function indexerHashRows (rows, hash, indexer, pool = []) {
  const want = String(hash || '').toLowerCase()
  const torrent = (Array.isArray(pool) ? pool : [])
    .find((row) => row?.kind !== 'nzb' && String(row?.infoHash || '').toLowerCase() === want)
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => (row?.nzbUrl || row?.link) && String(row.infoHash || '').toLowerCase() === want)
    .map((row) => ({ ...row, kind: 'nzb', host: indexer, infoHash: want, nzbUrl: row.nzbUrl || row.link, trusted: !!torrent?.trusted }))
}
