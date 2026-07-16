/**
 * Lightweight anime-relations (erengy) helpers for episode remapping.
 * Ported ideas from MoeDownloader — not the full SQLite manager.
 */
import Debug from 'debug'

const debug = Debug('ui:seasonal:relations')
const RELATIONS_URL = 'https://raw.githubusercontent.com/erengy/anime-relations/master/anime-relations.txt'
const CACHE_KEY = 'seasonalAnimeRelations'
const CACHE_TTL_MS = 12 * 60 * 60 * 1000

/** @type {{ rules: Record<string, Array<{ source: any, destination: any }>>, titles: Record<string, string>, fetchedAt: number } | null} */
let cache = null
let fetchPromise = null

/**
 * Parse erengy anime-relations.txt into rule map keyed by source AniList id.
 * @param {string} text
 */
export function parseRelationsText (text) {
  /** @type {Record<string, Array<{ source: any, destination: any }>>} */
  const rules = {}
  /** @type {Record<string, string>} */
  const titles = {}
  let currentTitle = null

  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith('#')) {
      // # Title | ~synonym
      const body = line.replace(/^#\s*/, '')
      const title = body.split('|')[0]?.trim()
      if (title && !title.startsWith('~')) currentTitle = title
      continue
    }
    // Format: mal:anilist:kitsu|ep-start-ep-end -> mal:anilist:kitsu|ep-start-ep-end[!]?
    const m = line.match(
      /^(\d+):(\d+):(\d+)\|(\d+)(?:-(\d+|~|\?))?\s*->\s*(\d+):(\d+):(\d+)\|(\d+)(?:-(\d+|~|\?))?(!)?/
    )
    if (!m) continue

    const source = {
      malId: Number(m[1]),
      anilistId: Number(m[2]),
      kitsuId: Number(m[3]),
      episodes: {
        start: Number(m[4]),
        end: m[5] === '~' || m[5] === '?' || m[5] == null ? Number.POSITIVE_INFINITY : Number(m[5]),
        isOpenEnded: m[5] === '~' || m[5] === '?' || m[5] == null
      }
    }
    const destination = {
      malId: Number(m[6]),
      anilistId: Number(m[7]),
      kitsuId: Number(m[8]),
      episodes: {
        start: Number(m[9]),
        end: m[10] === '~' || m[10] === '?' || m[10] == null ? Number.POSITIVE_INFINITY : Number(m[10]),
        isOpenEnded: m[10] === '~' || m[10] === '?' || m[10] == null
      },
      replace: !!m[11]
    }

    const key = String(source.anilistId)
    if (!rules[key]) rules[key] = []
    rules[key].push({ source, destination })
    if (currentTitle) {
      titles[key] = currentTitle
      titles[String(destination.anilistId)] = titles[String(destination.anilistId)] || currentTitle
    }
  }

  return { rules, titles }
}

function loadLocalCache () {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed?.rules) return null
    return parsed
  } catch {
    return null
  }
}

function saveLocalCache (data) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(data))
  } catch (_) {}
}

/**
 * Ensure relations data is loaded (cached 12h).
 */
export async function ensureRelations () {
  if (cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS) return cache
  const local = loadLocalCache()
  if (local && Date.now() - (local.fetchedAt || 0) < CACHE_TTL_MS) {
    cache = local
    return cache
  }
  if (fetchPromise) return fetchPromise

  fetchPromise = (async () => {
    try {
      const res = await fetch(RELATIONS_URL, { cache: 'no-cache' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const text = await res.text()
      const parsed = parseRelationsText(text)
      cache = { ...parsed, fetchedAt: Date.now() }
      saveLocalCache(cache)
      debug(`relations loaded (${Object.keys(parsed.rules).length} sources)`)
      return cache
    } catch (e) {
      debug('fetch failed', e)
      if (local) {
        cache = local
        return cache
      }
      cache = { rules: {}, titles: {}, fetchedAt: Date.now() }
      return cache
    } finally {
      fetchPromise = null
    }
  })()

  return fetchPromise
}

/**
 * Map an episode through anime-relations if a rule applies.
 * @param {number} anilistId
 * @param {number} episodeNumber
 * @returns {Promise<null | { anilistId: number, episode: number, originalAnilistId: number, originalEpisode: number }>}
 */
export async function mapEpisode (anilistId, episodeNumber) {
  const data = await ensureRelations()
  const rules = data?.rules?.[String(anilistId)]
  if (!rules?.length) return null
  const ep = Number(episodeNumber)
  if (!Number.isFinite(ep)) return null

  for (const rule of rules) {
    const { source, destination } = rule
    if (ep < source.episodes.start || ep > source.episodes.end) continue
    const offset = ep - source.episodes.start
    const mappedEpisode = destination.episodes.start + offset
    return {
      anilistId: destination.anilistId,
      episode: mappedEpisode,
      originalAnilistId: anilistId,
      originalEpisode: ep
    }
  }
  return null
}

/**
 * Find a source rule that maps onto (destAnilistId, destEpisode).
 * Used when Nyaa uses continuous / absolute episode numbers.
 * @param {number} destAnilistId
 * @param {number} destEpisode
 */
export async function findSourceMappingTo (destAnilistId, destEpisode) {
  const data = await ensureRelations()
  const destEp = Number(destEpisode)
  if (!Number.isFinite(destEp)) return null

  for (const [srcId, rules] of Object.entries(data?.rules || {})) {
    for (const rule of rules) {
      const { source, destination } = rule
      if (destination.anilistId !== destAnilistId) continue
      if (destEp < destination.episodes.start || destEp > destination.episodes.end) continue
      const offset = destEp - destination.episodes.start
      const sourceEpisode = source.episodes.start + offset
      if (sourceEpisode > source.episodes.end) continue
      return {
        sourceAnilistId: Number(srcId),
        sourceEpisode,
        destAnilistId,
        destEpisode: destEp
      }
    }
  }
  return null
}
