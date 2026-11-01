/**
 * The media AutoGrab builds a target from while AniList is out (owner 2026-11-01, E7: "It can run on like mal or anidb data right").
 * In order:
 *   1. the cached AniList record: list media without the fallback marker is AniList's own (cached list payload, or a fallback
 *      record merged into a cached AniList one, `mergeMedia`), used as is;
 *   2. MyAnimeList, through its official API only (api.myanimelist.net v2, the app's registered client; MAL's terms forbid scraping
 *      its pages), layered over what the fallback held (`mergeMedia`: MAL's fields win, the held record fills gaps);
 *   3. AniDB, offline only (the app has no registered AniDB HTTP client): the ani.zip mapping and the catalog aliases (AniDB title
 *      dump, manami offline database) every target already reads (`workQueue.js`, `addCatalogAliases`).
 * A source that cannot answer is noted and counts as nothing: AutoGrab never waits on it. A field no source states stays unknown.
 * The target still says its data is not AniList's (`metadataSource`), and `judgeRelease` admits its rows on id-bound proof only.
 *
 * Kept clear of the renderer: the caller hands in `fetch` and the MAL client id.
 */
import { FALLBACK_SOURCE_KEY, mergeMedia } from '../../providers/fallback/normalize.js'

const MAL_API = 'https://api.myanimelist.net/v2'
const MAL_FIELDS = 'id,title,alternative_titles,start_date,end_date,media_type,status,num_episodes,average_episode_duration,rating,genres,related_anime'
/** How long one MAL lookup may take before AutoGrab goes on without it. */
const MAL_TIMEOUT_MS = 8000
/** A MAL answer (or its failure) is reused within one outage for this long. */
const MAL_REUSE_MS = 6 * 60 * 60 * 1000

const MAL_FORMAT = Object.freeze({ tv: 'TV', ova: 'OVA', movie: 'MOVIE', special: 'SPECIAL', tv_special: 'SPECIAL', ona: 'ONA', music: 'MUSIC', cm: 'SPECIAL', pv: 'SPECIAL' })
const MAL_STATUS = Object.freeze({ finished_airing: 'FINISHED', currently_airing: 'RELEASING', not_yet_aired: 'NOT_YET_RELEASED' })
const MAL_RELATION = Object.freeze({
  prequel: 'PREQUEL',
  sequel: 'SEQUEL',
  parent_story: 'PARENT',
  side_story: 'SIDE_STORY',
  alternative_version: 'ALTERNATIVE',
  alternative_setting: 'ALTERNATIVE',
  spin_off: 'SPIN_OFF',
  summary: 'SUMMARY',
  full_story: 'SOURCE',
  character: 'CHARACTER',
  other: 'OTHER'
})

/** @param {string | undefined} value `2023-09-29`, `2023-09` or `2023` */
function malDate (value) {
  const m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/.exec(String(value || ''))
  return m ? { year: Number(m[1]), month: m[2] ? Number(m[2]) : undefined, day: m[3] ? Number(m[3]) : undefined } : undefined
}

/**
 * MAL API v2 anime -> AniList media shape, marked as fallback data (`metaSource: 'mal'`). Only what MAL states: no number is
 * filled in where MAL gives none (`num_episodes: 0` is MAL's "unknown").
 * @param {any} json the `anime/{id}` answer
 * @param {number} anilistId
 */
export function fromMalApi (json, anilistId) {
  if (!json?.id || !anilistId) return null
  const alt = json.alternative_titles || {}
  const seconds = Number(json.average_episode_duration)
  const genres = (json.genres || []).map((genre) => String(genre?.name || '')).filter(Boolean)
  // MAL's id only: the AniList id and the format of a related work are not in its answer, and stay unknown.
  const relatedNode = (node) => ({ idMal: Number(node?.id) || undefined, type: 'ANIME', title: { romaji: node?.title || undefined } })
  const edges = (json.related_anime || []).map((related) => ({ relationType: MAL_RELATION[related?.relation_type] || 'OTHER', node: relatedNode(related?.node) }))
    .filter((edge) => edge.node.idMal || edge.node.title.romaji)
  return {
    id: Number(anilistId),
    idMal: Number(json.id),
    title: { romaji: json.title || undefined, english: alt.en || undefined, native: alt.ja || undefined, userPreferred: json.title || undefined },
    synonyms: (alt.synonyms || []).filter(Boolean),
    format: MAL_FORMAT[json.media_type] || undefined,
    status: MAL_STATUS[json.status] || undefined,
    episodes: Number(json.num_episodes) > 0 ? Number(json.num_episodes) : undefined,
    duration: seconds > 0 ? Math.round(seconds / 60) : undefined,
    startDate: malDate(json.start_date),
    endDate: malDate(json.end_date),
    isAdult: json.rating === 'rx' || genres.includes('Hentai'),
    genres,
    type: 'ANIME',
    relations: { edges },
    [FALLBACK_SOURCE_KEY]: 'mal'
  }
}

/** @type {Map<number, { at: number, json: any }>} */
const malAnswers = new Map()

/** Forget every MAL answer (selftests; a new outage). */
export function resetOutageMetadataForTest () {
  malAnswers.clear()
}

/**
 * MAL's record of the work through the official API, or null when MAL cannot answer in time (noted, never waited on).
 * @param {number} malId
 * @param {{ fetch: typeof fetch, malClientId: string, now?: number, note?: (message: string) => void }} deps
 */
async function malRecord (malId, { fetch: fetchFn, malClientId, now = Date.now(), note = () => {} }) {
  const cached = malAnswers.get(malId)
  if (cached && now - cached.at < MAL_REUSE_MS) return cached.json
  let json = null
  try {
    const res = await fetchFn(`${MAL_API}/anime/${malId}?fields=${MAL_FIELDS}`, {
      headers: { 'X-MAL-CLIENT-ID': malClientId, Accept: 'application/json' },
      signal: AbortSignal.timeout(MAL_TIMEOUT_MS)
    })
    if (res?.ok) json = await res.json()
    else note(`MAL answered HTTP ${res?.status ?? 'none'} for ${malId}; going on without it`)
  } catch (error) {
    note(`MAL unreachable for ${malId} (${error?.name || 'error'}); going on without it`)
  }
  malAnswers.set(malId, { at: now, json })
  return json
}

/**
 * The media to build AutoGrab's target from (see the module comment). AniList's own record comes back untouched.
 * @param {any} media a list entry's media
 * @param {{ fetch?: typeof fetch, malClientId?: string, mappings?: any, now?: number, note?: (message: string) => void }} [deps]
 *   `mappings`: the entry's ani.zip mapping (its `mappings.mal_id` names the MAL id when the held record does not).
 */
export async function outageMedia (media, deps = {}) {
  if (!media?.[FALLBACK_SOURCE_KEY]) return media
  const malId = Number(media.idMal) || Number(deps.mappings?.mappings?.mal_id) || null
  if (!malId || typeof deps.fetch !== 'function' || !deps.malClientId) {
    deps.note?.(`no MAL lookup for ${media.id} (${!malId ? 'no MAL id' : 'no client'}); the held ${media[FALLBACK_SOURCE_KEY]} record stands`)
    return media
  }
  const mal = fromMalApi(await malRecord(malId, { fetch: deps.fetch, malClientId: deps.malClientId, now: deps.now, note: deps.note }), Number(media.id))
  return mal ? mergeMedia(media, mal) : media
}
