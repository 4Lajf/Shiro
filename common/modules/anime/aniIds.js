/**
 * Shared AniList → AniDB / ani.zip id resolution for extensions + AutoGrab.
 */
import { getAniMappings } from '@/modules/anime/anime.js'
import Debug from 'debug'

const debug = Debug('ui:anime:aniIds')

/**
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @returns {Promise<any | null | undefined>}
 */
export async function resolveAniMappings (media) {
  const json = await getAniMappings(media?.id) || {}
  if (json.mappings?.anidb_id) return json

  const parentID = getParentForSpecial(media)
  if (!parentID) return json.mappings ? json : null

  return getAniMappings(parentID)
}

/** @param {import('@/modules/providers/anilist/al.d.ts').Media} media */
function getParentForSpecial (media) {
  if (!media || !['SPECIAL', 'OVA', 'ONA'].some((format) => media.format === format)) return false
  const edges = media.relations?.edges || []
  const animeRelations = edges.filter(({ node }) => node?.type === 'ANIME')
  return getRelation(animeRelations, 'PARENT') || getRelation(animeRelations, 'PREQUEL') || getRelation(animeRelations, 'SEQUEL')
}

function getRelation (list, type) {
  return list.find(({ relationType }) => relationType === type)?.node?.id
}

/**
 * Best-effort AniDB episode id from ani.zip episode map (no AL airdate matching).
 * @param {any} mappings
 * @param {number} episode
 * @returns {number | null}
 */
export function anidbEidFromMappings (mappings, episode) {
  const ep = Number(episode)
  if (!Number.isFinite(ep) || !mappings?.episodes) return null
  const row = mappings.episodes[ep] || mappings.episodes[String(ep)]
  const eid = row?.anidbEid ?? row?.anidb_eid
  return eid != null ? Number(eid) : null
}

/**
 * @typedef {Object} ResolvedAniIds
 * @property {number | null} anidbAid
 * @property {number | null} anidbEid
 * @property {number | null} tvdbId
 * @property {any} [mappings]
 */

/**
 * Resolve AniDB aid/eid (+ tvdb) for a media + episode.
 * @param {import('@/modules/providers/anilist/al.d.ts').Media | { id: number }} media
 * @param {number} [episode]
 * @returns {Promise<ResolvedAniIds>}
 */
export async function resolveAniIds (media, episode) {
  let mappings = null
  try {
    mappings = await resolveAniMappings(media)
  } catch (e) {
    debug('resolveAniMappings failed', media?.id, e)
  }
  const anidbAid = mappings?.mappings?.anidb_id != null ? Number(mappings.mappings.anidb_id) : null
  const tvdbId = mappings?.mappings?.thetvdb_id != null ? Number(mappings.mappings.thetvdb_id) : null
  const anidbEid = episode != null ? anidbEidFromMappings(mappings, episode) : null
  debug(`ids al=${media?.id} aid=${anidbAid} eid=${anidbEid} ep=${episode}`)
  return {
    anidbAid: Number.isFinite(anidbAid) ? anidbAid : null,
    anidbEid: Number.isFinite(anidbEid) ? anidbEid : null,
    tvdbId: Number.isFinite(tvdbId) ? tvdbId : null,
    mappings
  }
}
