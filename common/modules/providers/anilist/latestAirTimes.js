/**
 * AniList gives a show's broadcast dates 25 at a time, the oldest first, however many the query asks for (mediaQuery.js and the list
 * query ask page 1). A long-running show with no next date then looks as if its last aired episode were the 25th date of that page:
 * Chiikawa, 382 aired by 29 Sep 2026, looked like 357, so a viewer who watched it all saw 358-382 as "Not aired" (7.14, read live
 * 19 Nov 2026: Chiikawa 333-357 of 500 dates, Nintama Rantarou 2143-2167 while 2242 had aired).
 *
 * For every airing/unfinished show whose dates were cut (AniList says there is a next page) and that has no next date, this asks
 * AniList once for the show's newest 25 dates and puts them in place of the first page, oldest first (cached 1h for RELEASING and
 * 24h otherwise by `withLatestAirTimes`). Finished shows with a known episode count and shows with a next date are left alone: their
 * aired count is already known, and the Air Dates panel / episode list falls back to ani.zip. A failed ask leaves the first page as it was.
 */

/** How many shows one extra request asks about (AniList refuses a query that is too costly). */
export const SHOWS_PER_REQUEST = 10

const RELEASING_TTL_MS = 60 * 60 * 1_000
const OTHER_TTL_MS = 24 * 60 * 60 * 1_000
const LATEST_CACHE_MAX = 200
/** @type {Map<number, { until: number, nodes: Array<{ episode: number, airingAt: number }> }>} */
const sharedLatestCache = new Map()

/** @param {any} res an AniList answer @returns {any[]} every show it carries */
export function mediasOf (res) {
  const data = res?.data
  if (!data) return []
  if (Array.isArray(data.Page?.media)) return data.Page.media.filter(Boolean)
  if (data.Media) return [data.Media]
  if (Array.isArray(data.MediaListCollection?.lists)) return data.MediaListCollection.lists.flatMap(list => (list?.entries || []).map(entry => entry?.media).filter(Boolean))
  return []
}

/** Shows whose broadcast dates were cut at the first page and that have no next date (finished shows with a known total already know every episode aired). @param {any[]} medias */
export function cutSchedules (medias) {
  return medias.filter(media =>
    media?.id &&
    !media.nextAiringEpisode &&
    media.airingSchedule?.pageInfo?.hasNextPage === true &&
    !(media.status === 'FINISHED' && Number(media.episodes) > 0)
  )
}

/** One request for the newest 25 dates of each show. @param {number[]} ids */
export function latestAirTimesQuery (ids) {
  return `query { ${ids.map(id => `m${Number(id)}: Page(page: 1, perPage: 25) { airingSchedules(mediaId: ${Number(id)}, sort: TIME_DESC) { episode, airingAt } }`).join(' ')} }`
}

/**
 * Puts each show's newest dates (from the answer to `latestAirTimesQuery`) in place of its first page, oldest first.
 * @param {any[]} medias @param {any} answer @returns {number} how many shows were changed
 */
export function applyLatestAirTimes (medias, answer) {
  let changed = 0
  for (const media of medias) {
    const got = answer?.data?.[`m${media.id}`]?.airingSchedules
    if (!Array.isArray(got)) continue
    const nodes = got.filter(n => Number.isFinite(Number(n?.episode)) && Number(n?.airingAt) > 0).map(n => ({ episode: Number(n.episode), airingAt: Number(n.airingAt) }))
    if (!nodes.length) continue
    nodes.sort((a, b) => a.airingAt - b.airingAt || a.episode - b.episode)
    media.airingSchedule = { ...media.airingSchedule, nodes }
    changed++
  }
  return changed
}

/**
 * Fills in the newest dates of every cut show in an AniList answer, in place, and gives the answer back. Never rejects.
 * @param {any} res the answer @param {(query: string) => Promise<any>} request sends one query to AniList
 * @param {{ cache?: Map<number, { until: number, nodes: Array<{ episode: number, airingAt: number }> }> | null, now?: () => number }} [opts]
 */
export async function fillLatestAirTimes (res, request, { cache = null, now = Date.now } = {}) {
  try {
    const cut = cutSchedules(mediasOf(res))
    if (!cut.length) return res
    /** @type {Map<number, any[]>} */
    const byId = new Map()
    for (const media of cut) {
      const id = Number(media.id)
      const list = byId.get(id)
      if (list) list.push(media)
      else byId.set(id, [media])
    }
    const missingIds = []
    const t = now()
    for (const [id, list] of byId) {
      const hit = cache?.get(id)
      if (hit && t < hit.until) {
        for (const media of list) media.airingSchedule = { ...media.airingSchedule, nodes: hit.nodes }
      } else {
        if (hit) cache?.delete(id)
        missingIds.push(id)
      }
    }
    for (let i = 0; i < missingIds.length; i += SHOWS_PER_REQUEST) {
      const batchIds = missingIds.slice(i, i + SHOWS_PER_REQUEST)
      const batchMedias = batchIds.flatMap(id => byId.get(id) || [])
      try {
        const answer = await request(latestAirTimesQuery(batchIds))
        applyLatestAirTimes(batchMedias, answer)
        if (cache) {
          const at = now()
          for (const id of batchIds) {
            const first = byId.get(id)?.[0]
            const got = answer?.data?.[`m${id}`]?.airingSchedules
            if (!Array.isArray(got) || !got.some(n => Number.isFinite(Number(n?.episode)) && Number(n?.airingAt) > 0)) continue
            if (!first?.airingSchedule?.nodes?.length) continue
            const ttl = first.status === 'RELEASING' ? RELEASING_TTL_MS : OTHER_TTL_MS
            cache.delete(id)
            cache.set(id, { until: at + ttl, nodes: first.airingSchedule.nodes })
            if (cache.size > LATEST_CACHE_MAX) cache.delete(cache.keys().next().value)
          }
        }
        if (Array.isArray(answer?.errors) && answer.errors.length) break
      } catch {
        break
      }
    }
  } catch {}
  return res
}

/**
 * The AniList client's answer with the newest dates filled in (the one-line seam in anilist.js's searches and list load).
 * @param {{ alRequest: (query: string, variables: Record<string, any>) => Promise<any> }} client @param {any} res
 */
export function withLatestAirTimes (client, res) {
  return fillLatestAirTimes(res, (query) => client.alRequest(query, { sort: 'OMIT' }), { cache: sharedLatestCache })
}
