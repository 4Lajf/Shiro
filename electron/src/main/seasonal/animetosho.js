/**
 * Anime Tosho NEW (feed.animetosho.net): JSON API by AniDB id / title, Torznab by MAL id.
 */
import Debug from 'debug'
import { fetchText, createTtlCache } from './http.js'
import { animetoshoRows, mapAnimetoshoRow, withNzbVariants, dominantAid } from './animetoshoParse.js'
import { animetoshoTorznabUrl, parseAnimetoshoTorznab } from './torznabParse.js'
import { createHostCircuitBreaker, hostBreakerOpenError } from './providerHealth.js'
import { ANIMETOSHO_FEED } from '../../../../common/modules/seasonal/grab/animetoshoHosts.js'
import { ANIMETOSHO_FEED_BREAKER_KEY, ANIMETOSHO_HOST_BREAKER, ANIMETOSHO_FEED_TIMEOUT_MS, ANIMETOSHO_TORZNAB_TIMEOUT_MS } from '../../../../common/modules/seasonal/grab/nyaaCache.js'

const debug = Debug('ui:seasonal:animetosho')
const cache = createTtlCache(5 * 60 * 1000)
/** Three consecutive feed failures skip feed.animetosho.net for ten minutes. */
const feedBreaker = createHostCircuitBreaker(ANIMETOSHO_HOST_BREAKER)

/**
 * Every search request to the feed host, behind its circuit breaker. While the breaker is
 * open the request fails at once with `host_breaker_open`, which the cascade treats like any
 * other failed route: it moves on to the next route and the other hosts.
 *
 * Only searches are breakered. The exact-hash metadata lookup (`fetchAnimetoshoByHash`, and
 * the eid enrichment it triggers) passes `breaker: false`: it neither consults nor feeds the
 * search breaker, exactly like the benchmark harness's post-cascade lookup, so a run of
 * failed searches cannot silently shut the delivery metadata route in the app alone.
 *
 * Searches carry their own request timeout (`ANIMETOSHO_FEED_TIMEOUT_MS`, or the Torznab
 * route's single `ANIMETOSHO_TORZNAB_TIMEOUT_MS` attempt), well under the cascade's host
 * budget, so a stalled host fails as a timeout the breaker counts instead of always losing
 * to the caller's deadline first. Metadata lookups keep the plain fetch defaults.
 *
 * `parse` runs inside the breaker: the host counts as healthy only once its body parsed. A
 * 200 that is a maintenance or challenge page (malformed JSON / Torznab) is a failure like a
 * timeout, so three of them in a row open the breaker too.
 * @template T
 * @param {string} url
 * @param {number | undefined} deadlineAt
 * @param {(text: string) => T} parse
 * @param {{ breaker?: boolean, timeoutMs?: number, retries?: number }} [opts]
 * @returns {Promise<T>}
 */
async function fetchFeed (url, deadlineAt, parse, { breaker = true, timeoutMs, retries } = {}) {
  if (breaker && !feedBreaker.allow(ANIMETOSHO_FEED_BREAKER_KEY)) throw hostBreakerOpenError(ANIMETOSHO_FEED_BREAKER_KEY)
  debug(`fetch ${url}`)
  try {
    const text = await fetchText(url, {
      deadlineAt,
      ...(timeoutMs != null ? { timeoutMs } : breaker ? { timeoutMs: ANIMETOSHO_FEED_TIMEOUT_MS } : {}),
      ...(retries != null ? { retries } : {})
    })
    const parsed = parse(text)
    if (breaker) feedBreaker.success(ANIMETOSHO_FEED_BREAKER_KEY)
    return parsed
  } catch (error) {
    if (breaker) feedBreaker.failure(ANIMETOSHO_FEED_BREAKER_KEY, error)
    throw error
  }
}

/**
 * @param {string} url
 * @param {number} [deadlineAt]
 * @returns {Promise<import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]>}
 */
async function fetchAnimetoshoItems (url, deadlineAt, { breaker = true } = {}) {
  return fetchFeed(url, deadlineAt, text => animetoshoRows(JSON.parse(text)).map(mapAnimetoshoRow).filter(Boolean), { breaker })
}

/**
 * Anime Tosho NEW's Torznab route, by MyAnimeList id — asked first, in parallel with the
 * AniDB id routes. `t=tvsearch&malid=&ep=` for episodic formats, `t=movie&malid=` for films.
 * Rows carry seeders as a hint only (`seedersHint`) and name their nyaa source (`nyaaUrl`).
 * One attempt, `ANIMETOSHO_TORZNAB_TIMEOUT_MS`: the cascade asks it alongside eid/aid, and a
 * stalled `/api` must not hold the host until its deadline.
 *
 * @param {{ malId?: number, episode?: number, movie?: boolean, deadlineAt?: number }} opts
 * @returns {Promise<import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]>}
 */
export async function searchAnimetoshoTorznab (opts = {}) {
  const url = animetoshoTorznabUrl(opts)
  if (!url) return []
  const cached = cache.get(`torznab|${url}`)
  if (cached) return cached
  try {
    // NZB enclosures become NZB rows exactly as on the JSON routes.
    const items = await fetchFeed(url, opts.deadlineAt, text => withNzbVariants(parseAnimetoshoTorznab(text)),
      { timeoutMs: ANIMETOSHO_TORZNAB_TIMEOUT_MS, retries: 0 })
    cache.set(`torznab|${url}`, items)
    return items
  } catch (e) {
    debug('torznab search failed', e?.message || e)
    throw e
  }
}

/**
 * @param {number} eid
 * @param {{ deadlineAt?: number, breaker?: boolean }} [opts]
 * @returns {Promise<import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]>}
 */
export async function searchAnimetoshoByEid (eid, opts = {}) {
  const id = Number(eid)
  if (!Number.isFinite(id) || id <= 0) return []
  const cacheKey = `eid|${id}`
  const cached = cache.get(cacheKey)
  if (cached) return cached

  try {
    // Also emit NZB peers when nzb_url present.
    const rows = await fetchAnimetoshoItems(`${ANIMETOSHO_FEED}/json/v1/episodes/${id}`, opts.deadlineAt,
      { breaker: opts.breaker !== false })
    // Every row here is filtered to one AniDB episode by the endpoint itself, so the
    // resolver may tolerate numbering drift on it. That is a property of *this request*,
    // not of the host: the same host answers `?aid=` with the entire series, where the
    // same tolerance would let one episode stand in for another.
    const out = withNzbVariants(rows.map((it) => ({ ...it, episodeAddressed: true })))
    cache.set(cacheKey, out)
    return out
  } catch (e) {
    debug('eid search failed', e?.message || e)
    throw e
  }
}

/**
 * Every release AnimeTosho holds for one AniDB anime.
 *
 * This is the other half of the episode lookup, not a fallback for it. The two endpoints
 * return disjoint sets by construction: `/json/v1/episodes/<eid>` lists only releases tied
 * to a single episode and **never** batches (measured: One Piece ep1171 returns 24 rows,
 * none of them batches), while `?aid=` returns the whole series and is mostly batches
 * (Death Note: 94 of 100). A finished show therefore has an eid that resolves to zero rows
 * — Death Note episode 12 maps to eid 65386, which returns nothing at all — while its aid
 * returns a full shelf of Blu-ray batches. Asking only the episode endpoint means
 * AnimeTosho contributes nothing to any completed series.
 *
 * Newest-first, and `limit`/`offset` work while `page` is silently ignored. One call at
 * limit=100 is deep enough for a season's batch set; for a long-runner it reaches only
 * recent releases, which is harmless because old episodes there are served by their eid.
 *
 * @param {number} aid AniDB anime id
 * @param {{ limit?: number, deadlineAt?: number }} [opts]
 * @returns {Promise<import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[]>}
 */
export async function searchAnimetoshoByAid (aid, opts = {}) {
  const id = Number(aid)
  if (!Number.isFinite(id) || id <= 0) return []
  const limit = Math.min(Math.max(Number(opts.limit) || 100, 1), 100)
  const cacheKey = `aid|${id}|${limit}`
  const cached = cache.get(cacheKey)
  if (cached) return cached
  try {
    const out = withNzbVariants(
      await fetchAnimetoshoItems(`${ANIMETOSHO_FEED}/json/v1/anime/${id}?limit=${limit}`, opts.deadlineAt)
    )
    cache.set(cacheKey, out)
    return out
  } catch (e) {
    debug('aid search failed', e?.message || e)
    throw e
  }
}

/**
 * Title fallback, used only when neither an episode id nor an anime id was available.
 *
 * The flat `?q=` endpoint is treated as an address book rather than a source of results.
 * Its rows cannot carry trust — the endpoint has no `ddl_mirrors` field at all, so they cap
 * at trust level 1 and are refused outright by AutoGrab's `not_trusted` gate — and they
 * state no release group, resolution or batch flag either. Ranking them directly means
 * ranking the poorest copy of data that is available in full elsewhere.
 *
 * What they do carry is `anidb_aid`, on every row. So the search is used to *learn the id*
 * and the normal `/json/v1/anime/<aid>` path then answers the query properly. The case that
 * triggers this fallback is precisely "ani.zip has no AniDB mapping for this show", and
 * AnimeTosho turns out to know the mapping ani.zip lacked — so the weakest path resolves
 * into the primary one instead of running alongside it.
 *
 * The flat rows are still returned when no id can be read, since for the search modal a
 * poorly described result beats no result.
 *
 * @param {{ title: string, episode?: number, resolution?: string, deadlineAt?: number }} q
 * @returns {Promise<{ items: import('../../../../common/modules/seasonal/grab/types.js').NyaaItem[], anidbAid: number | null }>}
 */
export async function searchAnimetoshoByTitle (q) {
  const title = String(q?.title || '').trim()
  if (!title) return { items: [], anidbAid: null }
  const ep = q.episode != null ? Number(q.episode) : ''
  const res = q.resolution || ''
  const cacheKey = `title|${title}|${ep}|${res}`
  const cached = cache.get(cacheKey)
  if (cached) return cached
  const params = new URLSearchParams({ q: [title, ep ? String(ep).padStart(2, '0') : '', res].filter(Boolean).join(' ') })
  try {
    const flat = await fetchAnimetoshoItems(`${ANIMETOSHO_FEED}/json?${params}`, q.deadlineAt)
    const anidbAid = dominantAid(flat)
    if (anidbAid) {
      const rich = await searchAnimetoshoByAid(anidbAid, { limit: 100, deadlineAt: q.deadlineAt })
      if (rich.length) {
        const out = { items: rich, anidbAid }
        debug(`title "${title}" resolved to aid ${anidbAid} (${rich.length} rows)`)
        cache.set(cacheKey, out)
        return out
      }
    }
    const out = { items: withNzbVariants(flat), anidbAid }
    cache.set(cacheKey, out)
    return out
  } catch (e) {
    debug('title search failed', e?.message || e)
    throw e
  }
}

/**
 * Mirror links for one AnimeTosho release.
 *
 * These live on the listing page, not in the JSON API, so this is a page fetch per
 * release — far too expensive to do while building a result list. It is called lazily,
 * when the user actually asks to see a release's download options.
 *
 * Every URL returned points at a third party. Nothing here validates them, and the caller
 * is expected to warn before opening one.
 *
 * @param {string} url an `animetosho.net/view/<id>` page
 * @returns {Promise<Array<{ label: string, url: string }>>}
 */
export async function fetchAnimetoshoMirrors (url) {
  const page = String(url || '')
  if (!/^https:\/\/animetosho\.(?:net|xyz|org)\/view\/\d+/.test(page)) return []
  const cacheKey = `mirrors|${page}`
  const cached = cache.get(cacheKey)
  if (cached) return cached
  try {
    const html = await fetchText(page)
    /** Known mirrors, matched on host so a renamed link label cannot hide one. */
    const HOSTS = [
      ['AkiraBox', /akirabox\.com/i],
      ['GoFile', /gofile\.io/i],
      ['ZeroFS', /zerofs\.\w+/i],
      ['FileDitch', /fileditch\w*\.\w+/i],
      ['MultiUp', /multiup\.\w+/i],
      ['BuzzHeavier', /buzzheavier\.com/i],
      ['KrakenFiles', /krakenfiles\.com/i],
      ['1fichier', /1fichier\.com/i]
    ]
    /** @type {Array<{ label: string, url: string }>} */
    const out = []
    const seen = new Set()
    for (const m of html.matchAll(/href="(https?:\/\/[^"]+)"/gi)) {
      const href = m[1]
      const hit = HOSTS.find(([, re]) => re.test(href))
      // One entry per host: a page lists several files and we cannot tell which is the
      // video without parsing the whole table, so the first is the representative link.
      if (!hit || seen.has(hit[0])) continue
      seen.add(hit[0])
      out.push({ label: hit[0], url: href })
    }
    cache.set(cacheKey, out)
    return out
  } catch (e) {
    debug('mirror fetch failed', e?.message || e)
    return []
  }
}

/**
 * Look one release up on AnimeTosho by info hash.
 *
 * For the top-ranked rows that came from Nyaa and were *not* already in the AnimeTosho
 * result set. Both indexes cap at 75 rows and return different slices, so a release can
 * rank first from Nyaa while AnimeTosho has it too — just not in the 75 it handed back.
 * Merging by hash cannot see that; only asking directly can.
 *
 * One request per release, so callers must bound how many they ask for.
 *
 * @param {string} infoHash
 * @returns {Promise<import('../../../../common/modules/seasonal/grab/types.js').NyaaItem | null>}
 */
export async function fetchAnimetoshoByHash (infoHash) {
  const hash = String(infoHash || '').trim().toLowerCase()
  if (!/^[0-9a-f]{40}$/.test(hash)) return null
  const cacheKey = `hash|${hash}`
  const cached = cache.get(cacheKey)
  if (cached !== undefined) return cached
  try {
    // A metadata lookup, not a search: outside the feed's search breaker (see fetchFeed).
    const text = await fetchFeed(`${ANIMETOSHO_FEED}/json?show=torrent&hash=${hash}`, undefined, text => text, { breaker: false })
    const row = JSON.parse(text)
    // A miss answers with an empty object rather than a 404.
    let mapped = row && row.id ? mapAnimetoshoRow(row) : null
    /**
     * The hash endpoint is the flat API, which is the one place mirrors are never
     * published — and mirrors are the entire reason a caller asks about a single release.
     * The row does carry its own `anidb_eid`, so the same release can be re-read from the
     * episode endpoint, which returns mirrors inline along with the release group,
     * resolution and batch flag the flat row omits.
     *
     * That replaces an HTML page scrape with a cached JSON call: several enriched rows on
     * one episode share a single request, where the scrape cost one page each.
     */
    if (mapped?.anidbEid) {
      const rich = (await searchAnimetoshoByEid(mapped.anidbEid, { breaker: false }))
        .find((r) => r.kind !== 'nzb' && String(r.infoHash || '').toLowerCase() === hash)
      if (rich) {
        // The episode endpoint knows this row is that episode; the flat lookup did not.
        // Trust takes the higher of the two, for the same reason `mergeByHash` does: a
        // field the flat endpoint never sends is unreported, not absent.
        const trustLevel = Math.max(Number(mapped.trustLevel) || 0, Number(rich.trustLevel) || 0)
        mapped = { ...mapped, ...rich, trustLevel, trusted: !!(mapped.trusted || rich.trusted) }
      }
    }
    cache.set(cacheKey, mapped)
    return mapped
  } catch (e) {
    debug('hash lookup failed', e?.message || e)
    return null
  }
}

/**
 * Anime Tosho's raw exact-hash record, for AutoGrab's deletion check of a torrent that names no
 * nyaa listing of its own (`nyaaExistence.js`). Unlike `fetchAnimetoshoByHash` it keeps a failed
 * request apart from a miss: `{ status: 200, json }` is an answer (`{}` when Anime Tosho has no
 * record of the hash), `{ status: null, error }` is none, and the check then fails closed.
 * Never cached: the answer is read once per AutoGrab run, through the checker's own cache.
 *
 * @param {string} url `nyaaHashLookupUrl` of the row
 * @returns {Promise<{ status: number | null, json?: string, error?: string }>}
 */
export async function fetchAnimetoshoHashRecord (url) {
  const match = /^(.*)\/json\?show=torrent&hash=([0-9a-f]{40})$/.exec(String(url || ''))
  if (!match || match[1] !== ANIMETOSHO_FEED) return { status: null, error: 'not_a_hash_record_url' }
  try {
    // A metadata lookup, not a search: outside the feed's search breaker (see fetchFeed).
    const json = await fetchFeed(url, undefined, text => text, { breaker: false })
    return { status: 200, json }
  } catch (e) {
    debug('hash record lookup failed', e?.message || e)
    return { status: null, error: String(e?.message || e).slice(0, 200) }
  }
}

/**
 * Find one release on AnimeTosho, on demand.
 *
 * Two routes, cheapest first. The hash lookup is exact but only finds releases AnimeTosho
 * ingested from a tracker it mirrors; the episode lookup catches the rest, because
 * `?eid=` is filtered to a single AniDB episode and returns everything AnimeTosho has for
 * it — including the `ddl_mirrors` the flat search omits.
 *
 * Used by the per-row "find links" control, so it runs only when a user asks about one
 * specific release that arrived without a direct download.
 *
 * @param {{ hash?: string, eid?: number, title?: string }} opts
 * @returns {Promise<import('../../../../common/modules/seasonal/grab/types.js').NyaaItem | null>}
 */
export async function findAnimetoshoRelease (opts = {}) {
  const hash = String(opts.hash || '').trim().toLowerCase()
  if (/^[0-9a-f]{40}$/.test(hash)) {
    const direct = await fetchAnimetoshoByHash(hash)
    // The hash endpoint answers from the flat index, which carries no mirrors. When the
    // caller also knows the episode, prefer the richer episode row for the same hash.
    if (direct && (direct.mirrors?.length || !opts.eid)) return direct
    if (direct && !opts.eid) return direct
  }

  const eid = Number(opts.eid)
  if (!Number.isFinite(eid) || eid <= 0) {
    return hash ? fetchAnimetoshoByHash(hash) : null
  }

  const rows = await searchAnimetoshoByEid(eid)
  if (!rows.length) return hash ? fetchAnimetoshoByHash(hash) : null

  // Same torrent, definitively.
  if (hash) {
    const exact = rows.find((r) => String(r.infoHash || '').toLowerCase() === hash)
    if (exact) return exact
  }
  // Otherwise the same release under a different hash — a re-upload of the identical
  // encode. Matched on the normalised title so punctuation and bracket style cannot
  // prevent an obvious match.
  const want = normaliseTitle(opts.title)
  if (want) {
    const named = rows.find((r) => normaliseTitle(r.title) === want)
    if (named) return named
  }
  return hash ? fetchAnimetoshoByHash(hash) : null
}

/** @param {string} [t] */
function normaliseTitle (t) {
  return String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '')
}
