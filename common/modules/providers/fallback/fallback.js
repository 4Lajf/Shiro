/**
 * Backup metadata provider, used when AniList itself is unreachable.
 *
 * AniList going down used to leave the app with nothing but `mediaCache`, so anything the user
 * had not already opened simply did not exist: empty home sections, empty search, unresolvable
 * files. This client refills that gap from sources that are independent of AniList:
 *
 *   - **Kitsu** — primary. A single `include=mappings,categories` request returns full metadata
 *     *and* the AniList id, so a whole page resolves without extra lookups.
 *   - **Jikan / MyAnimeList** — secondary, for MAL-id lookups and when Kitsu comes up short.
 *   - **ani.zip** — the id bridge (mal/kitsu -> anilist) plus artwork and episode air dates.
 *
 * Everything it produces is normalised to the AniList `Media` shape and written straight into
 * `mediaCache`, which is what the rest of the app reads. That keeps the integration surface tiny:
 * callers ask this client to hydrate the cache, then run their normal cache-backed logic.
 *
 * The app's id space stays AniList's throughout — media that cannot be mapped to an AniList id
 * are dropped rather than given a synthetic id, because every other subsystem (progress, lists,
 * mappings, torrent resolution) keys on it.
 */

import Bottleneck from 'bottleneck'
import { writable } from 'simple-store-svelte'

import { settings } from '@/modules/settings.js'
import { status } from '@/modules/networking.js'
import { cache, caches, mediaCache } from '@/modules/cache.js'
import { getRandomInt, isValidNumber, normalizeASCII } from '@/modules/util.js'
import { fromKitsu, fromJikan, applyAniZip, mergeMedia, KITSU_CATEGORY_SLUGS, FALLBACK_SOURCE_KEY } from '@/modules/providers/fallback/normalize.js'
import Debug from 'debug'
const debug = Debug('ui:fallback')
const trace = Debug('net:fallback')

const KITSU_API = 'https://kitsu.app/api/edge'
const JIKAN_API = 'https://api.jikan.moe/v4'
const ANIZIP_API = 'https://api.ani.zip'

/** Kitsu's JSON:API caps a page at 20 regardless of what you ask for. */
const KITSU_PAGE_MAX = 20

/** Kitsu enforces the JSON:API media type — `application/json` comes back 406. */
const KITSU_ACCEPT = 'application/vnd.api+json'

/** How long to stop asking ani.zip about an id it has no mapping for. */
const UNMAPPED_COOLDOWN = 30 * 60 * 1_000

/** Which source last answered, surfaced in the outage banner so the user knows data is second-hand. */
export const fallbackSource = writable(null)

const ANILIST_TO_KITSU_SUBTYPE = { TV: 'TV', TV_SHORT: 'TV', MOVIE: 'movie', OVA: 'OVA', ONA: 'ONA', SPECIAL: 'special', MUSIC: 'music' }
const ANILIST_TO_KITSU_STATUS = { FINISHED: 'finished', RELEASING: 'current', NOT_YET_RELEASED: 'upcoming' }
const ANILIST_TO_KITSU_SORT = {
  TRENDING_DESC: '-userCount',
  POPULARITY_DESC: '-userCount',
  SCORE_DESC: '-averageRating',
  START_DATE_DESC: '-startDate',
  START_DATE: 'startDate',
  TITLE_ROMAJI: 'titles.canonical',
  UPDATED_AT_DESC: '-updatedAt'
}

/** @param {any} value @returns {number[]} */
const toIdList = (value) => (Array.isArray(value) ? value : [value]).map(Number).filter(id => isValidNumber(id))

/** @param {number[]} list @param {number} size @returns {number[][]} */
function chunk(list, size) {
  const chunks = []
  for (let i = 0; i < list.length; i += size) chunks.push(list.slice(i, i + size))
  return chunks
}

class FallbackClient {
  /** Kitsu publishes no hard rate limit; stay polite but keep search snappy. */
  #kitsu = new Bottleneck({ maxConcurrent: 6, minTime: 120 })

  /** Jikan is a documented 3 req/s, 60 req/min. Stay under both. */
  #jikan = new Bottleneck({
    reservoir: 55,
    reservoirRefreshAmount: 55,
    reservoirRefreshInterval: 60 * 1_000,
    maxConcurrent: 2,
    minTime: 360
  })

  #anizip = new Bottleneck({ maxConcurrent: 8, minTime: 60 })

  /** Deduplicates concurrent work for the same key across callers. */
  #inflight = new Map()

  /**
   * Mapping lookups that came back empty, and when to bother asking again.
   * Not every id has an ani.zip entry, and without this every render re-requests the same 404s.
   * In-memory only — a missing mapping is worth retrying next launch.
   *
   * @type {Map<string, number>}
   */
  #unmapped = new Map()

  /**
   * True when the backup provider should be doing work: the user hasn't turned it off, AniList
   * is the thing that's down, and we still have a network to reach the backup sources with.
   *
   * @returns {boolean}
   */
  get active() {
    return settings.value.fallbackMetadata !== false && status.value === 'offline_anilist'
  }

  /**
   * @template T
   * @param {string} key
   * @param {() => Promise<T>} run
   * @returns {Promise<T>}
   */
  #once(key, run) {
    if (this.#inflight.has(key)) return this.#inflight.get(key)
    const promise = run().finally(() => this.#inflight.delete(key))
    this.#inflight.set(key, promise)
    return promise
  }

  /**
   * @param {Bottleneck} limiter
   * @param {string} url
   * @param {string} [accept] Kitsu is a strict JSON:API server and answers 406 to `application/json`.
   * @returns {Promise<any | null>} parsed JSON, or null on any failure — callers fall through to another source.
   */
  async #get(limiter, url, accept = 'application/json') {
    return limiter.schedule(async () => {
      try {
        trace('requesting', url)
        const res = await fetch(url, { headers: { Accept: accept } })
        if (!res?.ok) {
          debug(`Fallback request failed (${res?.status}): ${url}`)
          return null
        }
        return await res.json()
      } catch (error) {
        debug(`Fallback request threw: ${url}`, error)
        return null
      }
    })
  }

  /**
   * ani.zip cross-site mappings, cached alongside the app's other mapping lookups.
   *
   * @param {'anilist_id' | 'mal_id' | 'kitsu_id'} param
   * @param {number} id
   * @returns {Promise<Record<string, any> | null>}
   */
  async mappings(param, id) {
    if (!isValidNumber(Number(id))) return null
    const key = `${param}-${id}`
    const cachedEntry = await cache.cachedEntry(caches.QUERY_MAPPINGS, key, false)
    if (cachedEntry) return cachedEntry
    if ((this.#unmapped.get(key) || 0) > Date.now()) return null
    return this.#once(`mappings:${key}`, async () => {
      // Numbering, air dates and artwork while AniList is down; moves to the index's /anime/mappings once it is served.
      const json = await this.#get(this.#anizip, `${ANIZIP_API}/mappings?${param}=${id}`)  // N7-anizip-until-served
      if (!json?.mappings) {
        this.#unmapped.set(key, Date.now() + UNMAPPED_COOLDOWN)
        return (await cache.cachedEntry(caches.QUERY_MAPPINGS, key, true)) || null
      }
      // `offlineWritable` because ani.zip answering has nothing to do with AniList being down —
      // without it nothing persists during an outage and every render refetches the same mappings.
      return cache.cacheEntry(caches.QUERY_MAPPINGS, key, { mappings: true, offlineWritable: true }, json, Date.now() + getRandomInt(24, 48) * 60 * 60 * 1_000)
    })
  }

  /**
   * Commits normalised media to the shared cache, layering it with anything already there.
   *
   * @param {import('../anilist/al.d.ts').Media[]} medias
   * @param {string} [source]
   * @returns {import('../anilist/al.d.ts').Media[]} the merged records
   */
  #commit(medias, source) {
    const valid = medias.filter(media => media?.id)
    if (!valid.length) return []
    const merged = valid.map(media => mergeMedia(mediaCache.value[media.id], media))
    cache.updateMedia(merged)
    if (source) fallbackSource.value = source
    debug(`Hydrated ${merged.length} media from ${source || 'fallback'}`)
    return merged
  }

  // ---------------------------------------------------------------------------------------------
  // Kitsu
  // ---------------------------------------------------------------------------------------------

  /**
   * Turns a Kitsu JSON:API document into AniList media, pairing every anime with its sideloaded
   * AniList id and category names. The Kitsu id rides along so id lookups can verify that Kitsu
   * answered with the record they actually asked for.
   *
   * @param {Record<string, any> | null} json
   * @returns {{ kitsuId: number, media: import('../anilist/al.d.ts').Media }[]}
   */
  #parseKitsu(json) {
    if (!json?.data) return []
    const nodes = Array.isArray(json.data) ? json.data : [json.data]
    const byId = new Map((json.included || []).map(entry => [`${entry.type}:${entry.id}`, entry]))

    return nodes.map(node => {
      const related = (type) => (node.relationships?.[type]?.data || []).map(ref => byId.get(`${ref.type}:${ref.id}`)).filter(Boolean)
      const externalId = (site) => Number(related('mappings').find(entry => entry.attributes?.externalSite === site)?.attributes?.externalId)
      const anilistId = externalId('anilist/anime')
      if (!isValidNumber(anilistId)) return null
      const malId = externalId('myanimelist/anime')
      const categories = related('categories').map(entry => entry.attributes?.title).filter(Boolean)
      const media = fromKitsu(node, { anilistId, malId: isValidNumber(malId) ? malId : undefined, categories })
      return media && { kitsuId: Number(node.id), media }
    }).filter(Boolean)
  }

  /**
   * @param {Record<string, string | number>} params
   * @returns {Promise<any | null>}
   */
  #kitsuGet(params) {
    const query = new URLSearchParams({ include: 'mappings,categories', ...params })
    return this.#get(this.#kitsu, `${KITSU_API}/anime?${query}`, KITSU_ACCEPT)
  }

  /**
   * Translates AniList search variables into a Kitsu query and walks enough pages to satisfy
   * `perPage` (Kitsu hands back at most 20 per request).
   *
   * @param {Record<string, any>} variables
   * @returns {Promise<import('../anilist/al.d.ts').Media[]>}
   */
  async #kitsuSearch(variables) {
    const params = {}
    if (variables.search) params['filter[text]'] = normalizeASCII(String(variables.search))
    if (variables.season) params['filter[season]'] = String(variables.season).toLowerCase()
    if (variables.year) params['filter[seasonYear]'] = variables.year

    const subtypes = [...new Set((Array.isArray(variables.format) ? variables.format : [variables.format]).map(format => ANILIST_TO_KITSU_SUBTYPE[format]).filter(Boolean))]
    if (subtypes.length) params['filter[subtype]'] = subtypes.join(',')

    const statuses = [...new Set((Array.isArray(variables.status) ? variables.status : [variables.status]).map(state => ANILIST_TO_KITSU_STATUS[state]).filter(Boolean))]
    if (statuses.length) params['filter[status]'] = statuses.join(',')

    const slugs = (Array.isArray(variables.genre) ? variables.genre : [variables.genre]).map(genre => KITSU_CATEGORY_SLUGS[genre]).filter(Boolean)
    if (slugs.length) params['filter[categories]'] = slugs.join(',')

    // Kitsu has no `isAdult` flag; R18 is the equivalent bucket.
    if (variables.isAdult === false) params['filter[ageRating]'] = 'G,PG,R'
    else if (variables.isAdult === true) params['filter[ageRating]'] = 'R18'

    // Text relevance is Kitsu's own ordering — forcing a sort on top of it buries the match.
    if (!variables.search) params.sort = ANILIST_TO_KITSU_SORT[variables.sort] || '-userCount'

    const perPage = Math.min(Number(variables.perPage) || 50, 50)
    const pages = Math.ceil(perPage / KITSU_PAGE_MAX)
    const offsetBase = ((Number(variables.page) || 1) - 1) * perPage

    const results = await Promise.all(Array.from({ length: pages }, (_, index) =>
      this.#kitsuGet({ ...params, 'page[limit]': KITSU_PAGE_MAX, 'page[offset]': offsetBase + index * KITSU_PAGE_MAX })
    ))
    return results.flatMap(json => this.#parseKitsu(json)).map(({ media }) => media)
  }

  /**
   * @param {number[]} kitsuIds
   * @returns {Promise<{ kitsuId: number, media: import('../anilist/al.d.ts').Media }[]>}
   */
  async #kitsuByIds(kitsuIds) {
    if (!kitsuIds.length) return []
    const results = await Promise.all(chunk(kitsuIds, KITSU_PAGE_MAX).map(group =>
      this.#kitsuGet({ 'filter[id]': group.join(','), 'page[limit]': KITSU_PAGE_MAX })
    ))
    return results.flatMap(json => this.#parseKitsu(json))
  }

  // ---------------------------------------------------------------------------------------------
  // Jikan
  // ---------------------------------------------------------------------------------------------

  /**
   * @param {number} malId
   * @param {number} [anilistId] skips the ani.zip round-trip when the caller already knows it
   * @returns {Promise<import('../anilist/al.d.ts').Media | null>}
   */
  async #jikanById(malId, anilistId) {
    const json = await this.#get(this.#jikan, `${JIKAN_API}/anime/${malId}/full`)
    if (!json?.data) return null
    const id = anilistId || Number((await this.mappings('mal_id', malId))?.mappings?.anilist_id)
    if (!isValidNumber(id)) return null
    return fromJikan(json.data, { anilistId: id })
  }

  /**
   * @param {Record<string, any>} variables
   * @returns {Promise<import('../anilist/al.d.ts').Media[]>}
   */
  async #jikanSearch(variables) {
    if (!variables.search) return []
    const query = new URLSearchParams({ q: normalizeASCII(String(variables.search)), limit: String(Math.min(Number(variables.perPage) || 25, 25)) })
    if (variables.isAdult === false) query.set('sfw', 'true')
    const json = await this.#get(this.#jikan, `${JIKAN_API}/anime?${query}`)
    if (!json?.data?.length) return []
    // Each hit needs its AniList id before it's usable; ani.zip answers those in parallel.
    const resolved = await Promise.all(json.data.map(async node => {
      const anilistId = Number((await this.mappings('mal_id', node.mal_id))?.mappings?.anilist_id)
      return isValidNumber(anilistId) ? fromJikan(node, { anilistId }) : null
    }))
    return resolved.filter(Boolean)
  }

  // ---------------------------------------------------------------------------------------------
  // Public surface
  // ---------------------------------------------------------------------------------------------

  /**
   * Resolves AniList ids straight from the backup sources.
   *
   * ani.zip converts each AniList id into a Kitsu id, then Kitsu answers up to 20 of them per
   * request. Anything Kitsu doesn't know falls through to Jikan one at a time.
   *
   * @param {number[]} anilistIds
   * @returns {Promise<import('../anilist/al.d.ts').Media[]>}
   */
  async byAnilistIds(anilistIds) {
    const ids = [...new Set(toIdList(anilistIds))]
    if (!ids.length) return []
    debug(`Resolving ${ids.length} AniList id(s) via backup sources`)

    /** @type {Map<number, Record<string, any> | null>} AniList id -> its ani.zip payload */
    const payloads = new Map(await Promise.all(ids.map(async id => /** @type {[number, any]} */([id, await this.mappings('anilist_id', id)]))))
    /** @type {Map<number, number>} Kitsu id -> the AniList id we asked with */
    const kitsuToAnilist = new Map()
    for (const [id, payload] of payloads) {
      const kitsuId = Number(payload?.mappings?.kitsu_id)
      if (isValidNumber(kitsuId)) kitsuToAnilist.set(kitsuId, id)
    }

    /** @type {Map<number, import('../anilist/al.d.ts').Media>} */
    const found = new Map()
    for (const { kitsuId, media } of await this.#kitsuByIds([...kitsuToAnilist.keys()])) {
      // The id we asked ani.zip with wins over the one Kitsu's own mapping happens to carry.
      const id = kitsuToAnilist.get(kitsuId) ?? media.id
      if (ids.includes(id)) found.set(id, { ...media, id })
    }

    for (const id of ids.filter(id => !found.has(id))) {
      const malId = Number(payloads.get(id)?.mappings?.mal_id)
      if (!isValidNumber(malId)) continue
      const media = await this.#jikanById(malId, id)
      if (media) found.set(id, media)
    }

    // ani.zip already gave us artwork and air dates for these ids — fold them in for free.
    const medias = [...found.entries()].map(([id, media]) => applyAniZip(media, payloads.get(id)))
    return this.#commit(medias, medias.some(media => media[FALLBACK_SOURCE_KEY] === 'kitsu') ? 'Kitsu' : 'MyAnimeList')
  }

  /**
   * @param {number[]} malIds
   * @returns {Promise<import('../anilist/al.d.ts').Media[]>}
   */
  async byMalIds(malIds) {
    const ids = [...new Set(toIdList(malIds))]
    if (!ids.length) return []
    const anilistIds = (await Promise.all(ids.map(async id => Number((await this.mappings('mal_id', id))?.mappings?.anilist_id)))).filter(id => isValidNumber(id))
    return this.byAnilistIds(anilistIds)
  }

  /**
   * @param {Record<string, any>} variables
   * @returns {Promise<import('../anilist/al.d.ts').Media[]>} normalised but not yet cached
   */
  #find(variables) {
    return this.#once(`find:${JSON.stringify(variables)}`, async () => {
      debug('Discovering via backup sources', JSON.stringify(variables))
      const medias = await this.#kitsuSearch(variables)
      // Kitsu's text index misses some titles outright; MAL is a good second opinion.
      if (medias.length >= 5 || !variables.search) return medias
      const seen = new Set(medias.map(media => media.id))
      return [...medias, ...(await this.#jikanSearch(variables)).filter(media => !seen.has(media.id))]
    })
  }

  /**
   * Discovery: text search, seasonal browsing and the home-screen sections.
   *
   * @param {Record<string, any>} variables AniList search variables
   * @returns {Promise<import('../anilist/al.d.ts').Media[]>}
   */
  async discover(variables) {
    const medias = await this.#find(variables)
    if (!medias.length) return []
    return this.#commit(medias, medias.some(media => media[FALLBACK_SOURCE_KEY] === 'kitsu') ? 'Kitsu' : 'MyAnimeList')
  }

  /**
   * Hydrates `mediaCache` with whatever the given AniList query implies, so cache-backed
   * filtering can then answer it. Never throws — a dead backup source just means no new media.
   *
   * @param {Record<string, any>} variables AniList search variables
   * @returns {Promise<import('../anilist/al.d.ts').Media[]>}
   */
  async hydrate(variables = {}) {
    if (!this.active) return []
    try {
      const ids = toIdList(variables.id)
      if (ids.length) return await this.byAnilistIds(ids)
      const malIds = toIdList(variables.idMal)
      if (malIds.length) return await this.byMalIds(malIds)
      return await this.discover(variables)
    } catch (error) {
      debug('Backup metadata lookup failed', error)
      return []
    }
  }

  /**
   * Title -> media resolution for `alSearchCompound`, which maps parsed release names onto media.
   *
   * @param {{ key: string, title: string, year?: string, isAdult?: boolean }[]} flattenedTitles
   * @returns {Promise<[string, import('../anilist/al.d.ts').Media][]>}
   */
  async compound(flattenedTitles) {
    if (!this.active || !flattenedTitles?.length) return []
    const results = []
    const hydrated = []
    // A chunk can carry ~55 titles. Resolve them all, then write to `mediaCache` once — each
    // update fans out to every cache subscriber, so committing per title is needlessly expensive.
    for (const { key, title, year, isAdult } of flattenedTitles) {
      try {
        const medias = await this.#find({ search: title, ...(year ? { year: Number(year) } : {}), ...(isAdult != null ? { isAdult } : {}), perPage: KITSU_PAGE_MAX })
        if (!medias.length) continue
        results.push([key, medias[0]])
        hydrated.push(...medias)
      } catch (error) {
        debug(`Backup compound lookup failed for ${title}`, error)
      }
    }
    const merged = new Map(this.#commit(hydrated, hydrated.some(media => media[FALLBACK_SOURCE_KEY] === 'kitsu') ? 'Kitsu' : 'MyAnimeList').map(media => [media.id, media]))
    // Hand back the cached-and-merged records, so callers see the same object the cache holds.
    return results.map(([key, media]) => [key, merged.get(media.id) || media])
  }
}

export const fallbackClient = new FallbackClient()

// Once AniList answers again the banner is gone and so is the caveat — stop naming a backup source.
status.subscribe(value => {
  if (value === 'online' && fallbackSource.value) fallbackSource.value = null
})
