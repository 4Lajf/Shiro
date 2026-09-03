/**
 * Lightweight anime-relations (erengy) helpers for episode remapping.
 * Ported ideas from MoeDownloader — not the full SQLite manager.
 */
import Debug from 'debug'

const debug = Debug('ui:seasonal:relations')
const RELATIONS_URL = 'https://raw.githubusercontent.com/erengy/anime-relations/master/anime-relations.txt'
const CACHE_KEY = 'seasonalAnimeRelations'
const CACHE_TTL_MS = 12 * 60 * 60 * 1000

/** JSON wire shape version for an offline, deterministic relations replay. */
export const RELATIONS_REPLAY_SNAPSHOT_VERSION = 1
const MAX_REPLAY_RULE_SOURCES = 100_000
const MAX_REPLAY_RULES_PER_SOURCE = 4_096
const MAX_REPLAY_RULES = 250_000
const MAX_REPLAY_TITLES = 100_000
const MAX_REPLAY_TITLE_LENGTH = 2_048

/** @type {{ rules: Record<string, Array<{ source: any, destination: any }>>, titles: Record<string, string>, fetchedAt: number } | null} */
let cache = null
let fetchPromise = null
// A saved replay must remain self-contained even when its original fetchedAt is old. This
// is set only through the explicit installer below; ordinary production cache expiry keeps
// its existing twelve-hour refresh behavior.
let replayCacheInstalled = false
let cacheRevision = 0

/**
 * Clear process-local anime-relations state for a deterministic audit/test invocation.
 *
 * Callers that need a truly cold lookup must also temporarily remove `CACHE_KEY` from
 * localStorage; that storage belongs to the caller and is intentionally not destroyed by
 * this small module seam.
 */
export function resetRelationsCacheForTest () {
  cacheRevision++
  cache = null
  fetchPromise = null
  replayCacheInstalled = false
}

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

/** @param {unknown} value */
function isRecord (value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** @param {unknown} value */
function nonNegativeSafeInteger (value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : null
}

/**
 * Relation map keys are canonical decimal AniList ids. Restricting these to numeric own keys
 * also keeps a saved JSON object from smuggling prototype-shaped property names into cache.
 * @param {unknown} value
 */
function canonicalRelationKey (value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d*)$/.test(value)) return null
  const id = nonNegativeSafeInteger(Number(value))
  return id != null && String(id) === value ? value : null
}

/**
 * JSON has no representation for `Infinity`, which the parsed runtime cache uses for open
 * ranges. Snapshots spell that losslessly as `{ end: null, isOpenEnded: true }`.
 * @param {unknown} value
 */
function canonicalReplayEpisodes (value) {
  if (!isRecord(value)) return null
  const start = nonNegativeSafeInteger(value.start)
  if (start == null || typeof value.isOpenEnded !== 'boolean') return null
  if (value.isOpenEnded) {
    if (value.end !== null && value.end !== Infinity) return null
    return { start, end: null, isOpenEnded: true }
  }
  const end = nonNegativeSafeInteger(value.end)
  if (end == null || end < start) return null
  return { start, end, isOpenEnded: false }
}

/** @param {unknown} value @param {boolean} destination */
function canonicalReplayEndpoint (value, destination) {
  if (!isRecord(value)) return null
  const malId = nonNegativeSafeInteger(value.malId)
  const anilistId = nonNegativeSafeInteger(value.anilistId)
  const kitsuId = nonNegativeSafeInteger(value.kitsuId)
  const episodes = canonicalReplayEpisodes(value.episodes)
  if (malId == null || anilistId == null || kitsuId == null || !episodes) return null
  if (destination && typeof value.replace !== 'boolean') return null
  return {
    malId,
    anilistId,
    kitsuId,
    episodes,
    ...(destination ? { replace: value.replace } : {})
  }
}

/**
 * Validate and copy a replay snapshot into a deterministic JSON-only shape. The first
 * applicable relation wins at runtime, so rule-array order is intentionally preserved.
 * @param {unknown} value
 */
function canonicalRelationsReplaySnapshot (value) {
  if (!isRecord(value) || value.version !== RELATIONS_REPLAY_SNAPSHOT_VERSION ||
    !isRecord(value.rules) || !isRecord(value.titles)) return null

  const ruleKeys = Object.keys(value.rules)
  if (ruleKeys.length > MAX_REPLAY_RULE_SOURCES) return null
  const rules = {}
  let ruleCount = 0
  for (const rawKey of ruleKeys.sort((a, b) => Number(a) - Number(b))) {
    const key = canonicalRelationKey(rawKey)
    const list = value.rules[rawKey]
    if (!key || !Array.isArray(list) || list.length > MAX_REPLAY_RULES_PER_SOURCE) return null
    const copied = []
    for (const rawRule of list) {
      if (!isRecord(rawRule)) return null
      const source = canonicalReplayEndpoint(rawRule.source, false)
      const destination = canonicalReplayEndpoint(rawRule.destination, true)
      // A map key that does not repeat the source identity could replay a relationship on a
      // different show. Treat the whole snapshot as corrupt rather than quietly re-keying it.
      if (!source || !destination || String(source.anilistId) !== key) return null
      ruleCount++
      if (ruleCount > MAX_REPLAY_RULES) return null
      copied.push({ source, destination })
    }
    rules[key] = copied
  }

  const titleKeys = Object.keys(value.titles)
  if (titleKeys.length > MAX_REPLAY_TITLES) return null
  const titles = {}
  for (const rawKey of titleKeys.sort((a, b) => Number(a) - Number(b))) {
    const key = canonicalRelationKey(rawKey)
    const rawTitle = value.titles[rawKey]
    if (!key || typeof rawTitle !== 'string') return null
    const title = rawTitle.trim()
    if (!title || title.length > MAX_REPLAY_TITLE_LENGTH) return null
    titles[key] = title
  }
  return { version: RELATIONS_REPLAY_SNAPSHOT_VERSION, rules, titles }
}

/**
 * Convert the JSON-safe open-range encoding back to the parsed cache's runtime form.
 * @param {{ version: number, rules: Record<string, Array<{ source: any, destination: any }>>, titles: Record<string, string> }} snapshot
 */
function relationsCacheFromReplaySnapshot (snapshot) {
  const rules = {}
  for (const [key, list] of Object.entries(snapshot.rules)) {
    rules[key] = list.map((rule) => ({
      source: {
        ...rule.source,
        episodes: {
          ...rule.source.episodes,
          end: rule.source.episodes.isOpenEnded ? Number.POSITIVE_INFINITY : rule.source.episodes.end
        }
      },
      destination: {
        ...rule.destination,
        episodes: {
          ...rule.destination.episodes,
          end: rule.destination.episodes.isOpenEnded ? Number.POSITIVE_INFINITY : rule.destination.episodes.end
        }
      }
    }))
  }
  return { rules, titles: { ...snapshot.titles }, fetchedAt: Date.now() }
}

/**
 * Take a JSON-safe, deterministic copy of the currently active parsed relations cache.
 *
 * This deliberately does not call `ensureRelations()`: replay capture is explicit about
 * whether production data was loaded, and snapshotting itself must not fetch or touch
 * localStorage. `null` means there is no active parsed dataset to save yet.
 */
export function snapshotRelationsForReplay () {
  if (!cache) return null
  return canonicalRelationsReplaySnapshot({
    version: RELATIONS_REPLAY_SNAPSHOT_VERSION,
    rules: cache.rules,
    titles: cache.titles
  })
}

/**
 * Install a previously captured relations snapshot without reading localStorage or the
 * network. The installed data is pinned for this process until reset, so an old saved
 * snapshot cannot expire midway through an offline replay and silently refresh from today.
 *
 * @param {unknown} snapshot
 * @returns {{ ok: true, snapshot: { version: number, rules: Record<string, Array<{ source: any, destination: any }>>, titles: Record<string, string> } } | { ok: false, reason: 'relations_snapshot_invalid' }}
 */
export function installRelationsSnapshotForReplay (snapshot) {
  const canonical = canonicalRelationsReplaySnapshot(snapshot)
  if (!canonical) return { ok: false, reason: 'relations_snapshot_invalid' }
  cacheRevision++
  cache = relationsCacheFromReplaySnapshot(canonical)
  fetchPromise = null
  replayCacheInstalled = true
  // `canonical` and the cache have no shared nested objects, so a caller cannot mutate a
  // live replay after installation through the object it passed in or receives back.
  return { ok: true, snapshot: canonical }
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
  if (cache && (replayCacheInstalled || Date.now() - cache.fetchedAt < CACHE_TTL_MS)) return cache
  const local = loadLocalCache()
  if (local && Date.now() - (local.fetchedAt || 0) < CACHE_TTL_MS) {
    cache = local
    replayCacheInstalled = false
    return cache
  }
  if (fetchPromise) return fetchPromise

  const startedAtRevision = cacheRevision
  fetchPromise = (async () => {
    try {
      const res = await fetch(RELATIONS_URL, { cache: 'no-cache' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const text = await res.text()
      const parsed = parseRelationsText(text)
      const loaded = { ...parsed, fetchedAt: Date.now() }
      // An offline replay may be installed while this request is still in flight. Its saved
      // relation graph is the authority for that run; a late production response must never
      // overwrite it and make two adjacent replay rows see different rules.
      if (startedAtRevision !== cacheRevision) return cache || loaded
      cache = loaded
      replayCacheInstalled = false
      saveLocalCache(cache)
      debug(`relations loaded (${Object.keys(parsed.rules).length} sources)`)
      return cache
    } catch (e) {
      debug('fetch failed', e)
      if (startedAtRevision !== cacheRevision) {
        return cache || { rules: {}, titles: {}, fetchedAt: Date.now() }
      }
      if (local) {
        cache = local
        replayCacheInstalled = false
        return cache
      }
      cache = { rules: {}, titles: {}, fetchedAt: Date.now() }
      replayCacheInstalled = false
      return cache
    } finally {
      // Do not clear a newer request/installed replay's slot from this stale completion.
      if (startedAtRevision === cacheRevision) fetchPromise = null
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
