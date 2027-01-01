/**
 * MyAnimeList ids to AniList media, for a viewer signed in with MyAnimeList.
 *
 * A MAL list row's `node.id` is a MyAnimeList id. Everything downstream of the list (AutoGrab's work queue, the release index's
 * `{ anilistId, episode }` requests, the torrent modal's POST /rank, the disk map, the grab ledger) is keyed by the AniList id, and the
 * two are different number spaces (Frieren is MAL 52991, AniList 154587; asked for 52991, the index answers for whatever AniList
 * show has that id). So a MAL row is used only through the AniList
 * entry whose `idMal` is that id, looked up with the app's AniList client (`searchIDS` with `idMal_in`, 50 ids per request, its
 * QUERY_SEARCH_IDS cache, and mediaCache while AniList is down). A MAL id with no AniList entry, or with more than one, has no
 * mapping: the caller never uses the MAL id in the AniList id's place. AutoGrab skips that row; the library shows it with a note
 * (library/lists.js `unlinkedMalMedia`, owner: "Show it, with a note"), and `misses` says which of the two it was.
 */
import Debug from 'debug'

const debug = Debug('ui:mal-anilist-ids')

/** MAL ids per AniList request (`idMal_in`), the page size AniList answers. */
export const MAL_ID_BATCH = 50
const MAX_PAGES = 5

/**
 * @param {Iterable<number | string>} malIds
 * @param {{ client?: { searchIDS: (variables: any) => any }, misses?: Map<number, 'none' | 'several' | 'unanswered'> }} [o] `client`: the AniList client
 *   (tests pass their own); `misses`: filled with each unmapped MAL id and why ('none': no AniList entry, or hidden by the adult
 *   setting; 'several': more than one AniList entry has that idMal; 'unanswered': AniList did not answer, so nothing is known)
 * @returns {Promise<Map<number, any>>} MAL id -> its one AniList media; ids with no (or an ambiguous) AniList entry are absent
 */
export async function aniListMediaByMalId (malIds, { client, misses } = {}) {
  const ids = [...new Set([...malIds].map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))].sort((a, b) => a - b)
  /** @type {Map<number, any>} */
  const out = new Map()
  if (!ids.length) return out
  const al = client || (await import('@/modules/providers/anilist/anilist.js')).anilistClient
  /** @type {Map<number, Map<number, any>>} MAL id -> AniList id -> media */
  const found = new Map()
  /** @type {Set<number>} MAL ids AniList was asked about without an answer (down, busy, or only the app's own stand-in for one) */
  const unanswered = new Set()
  for (let i = 0; i < ids.length; i += MAL_ID_BATCH) {
    const chunk = ids.slice(i, i + MAL_ID_BATCH)
    const wanted = new Set(chunk)
    for (let page = 1; page <= MAX_PAGES; page++) {
      let res
      try {
        res = await al.searchIDS({ idMal: chunk, page, perPage: MAL_ID_BATCH })
      } catch (e) {
        debug(`idMal_in lookup failed for ${chunk.length} MAL ids`, e)
      }
      if (!Array.isArray(res?.data?.Page?.media) || res.fromFallback || res.errors?.length) for (const id of chunk) unanswered.add(id)
      for (const media of res?.data?.Page?.media || []) {
        const malId = Number(media?.idMal)
        const id = Number(media?.id)
        if (!wanted.has(malId) || !Number.isSafeInteger(id) || id <= 0) continue
        if (!found.has(malId)) found.set(malId, new Map())
        found.get(malId).set(id, media)
      }
      if (!res?.data?.Page?.pageInfo?.hasNextPage) break
    }
  }
  const unmapped = []
  for (const malId of ids) {
    const hits = found.get(malId)
    if (hits?.size === 1) out.set(malId, [...hits.values()][0])
    else if (hits?.size > 1) {
      misses?.set(malId, 'several')
      debug(`MAL ${malId} matches ${hits.size} AniList entries (${[...hits.keys()].join(', ')}): left unmapped`)
    } else if (unanswered.has(malId)) misses?.set(malId, 'unanswered')
    else {
      misses?.set(malId, 'none')
      unmapped.push(malId)
    }
  }
  if (unmapped.length) debug(`${unmapped.length} MAL id(s) with no AniList entry (or hidden by the adult setting): ${unmapped.join(', ')}`)
  return out
}
