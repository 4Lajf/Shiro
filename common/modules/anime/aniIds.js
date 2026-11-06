/**
 * Shared AniList → AniDB / ani.zip id resolution for extensions + AutoGrab.
 */
import { getAniMappings } from '@/modules/anime/anime.js'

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
