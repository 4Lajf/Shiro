/**
 * TVmaze's episode titles for an AniList entry (the app's own fetch, no index needed). Measured on 601 episodes
 * (.local/episode-title-sources-2026-11-04.md): 471 titled, 322 exact, 2 with another episode's title; the fastest source for airing
 * shows (15 of the 20 most popular airing shows' latest episode titled, ani.zip 12). TVmaze data is CC BY-SA 4.0: a surface that
 * shows one of its titles names it (`TVMAZE_CREDIT`).
 *
 * Two requests per show, cached: the show by ani.zip's TVDB id (else its IMDb id), then its episode list. Never one per episode.
 * Same mapping as the index's port (anime-release-index src/live/episode-titles.mjs `mapTvmazeEpisodes`).
 */
export const TVMAZE_API = 'https://api.tvmaze.com'
export const TVMAZE_CREDIT = 'Episode titles from TVmaze (tvmaze.com), CC BY-SA 4.0'

const PLACEHOLDER = /^(?:episode|ep\.?)\s*\d+$/i

/**
 * TVmaze's titles on ani.zip's episode keys: the TVmaze episode at the TVDB season and number ani.zip gives the key, else, when
 * TVmaze lists one season only, that season's episode numbered as the key. A pair whose air dates are both known and lie more than
 * `maxDays` apart is dropped (a show TVmaze numbers differently from TVDB). Placeholder names (`Episode 3`) are no title.
 * @param {{ episodes?: Record<string, any> } | null | undefined} anizip ani.zip `/mappings` response
 * @param {any[] | null | undefined} tvmazeEpisodes TVmaze `/shows/{id}/episodes`
 * @returns {Record<string, string>}
 */
export function mapTvmazeEpisodes (anizip, tvmazeEpisodes, { maxDays = 2 } = {}) {
  const bySlot = new Map()
  const seasons = new Set()
  for (const ep of tvmazeEpisodes || []) {
    if (ep?.season == null || ep.number == null) continue
    bySlot.set(`${ep.season}x${ep.number}`, ep)
    seasons.add(ep.season)
  }
  const only = seasons.size === 1 ? [...seasons][0] : null
  /** @type {Record<string, string>} */
  const out = {}
  for (const [key, ep] of Object.entries(anizip?.episodes || {})) {
    if (!/^\d+$/.test(key)) continue
    let tv = ep?.seasonNumber != null && ep?.episodeNumber != null ? bySlot.get(`${ep.seasonNumber}x${ep.episodeNumber}`) : null
    if (!tv && only != null) tv = bySlot.get(`${only}x${Number(key)}`)
    const name = String(tv?.name || '').trim()
    if (!name || PLACEHOLDER.test(name)) continue
    const a = Date.parse(ep?.airDate || ep?.airdate || '')
    const b = Date.parse(tv.airdate || '')
    if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) > maxDays * 86400000) continue
    out[key] = name
  }
  return out
}

/** ani.zip `episodes` with TVmaze's titles on their rows, per episodes object and titles object. */
const merged = new WeakMap()

/**
 * ani.zip's `episodes` with each row carrying TVmaze's title as `tvmazeTitle` (`mapTvmazeEpisodes` keys), so the title follows its
 * row wherever a surface renumbers the rows (a prologue special, an episode 0, a match by air date). The same object comes back for
 * the same inputs; the input is returned as it is when there are no titles.
 * @param {Record<string, any> | null | undefined} episodes ani.zip `episodes`
 * @param {Record<string, string> | null | undefined} titles TVmaze titles by ani.zip key
 * @returns {Record<string, any> | null | undefined}
 */
export function withTvmazeTitles (episodes, titles) {
  if (!episodes || typeof episodes !== 'object' || !titles || !Object.keys(titles).length) return episodes
  const byTitles = merged.get(episodes)
  if (byTitles?.titles === titles) return byTitles.out
  /** @type {Record<string, any>} */
  const out = {}
  for (const [key, row] of Object.entries(episodes)) out[key] = titles[key] && row && typeof row === 'object' ? { ...row, tvmazeTitle: titles[key] } : row
  merged.set(episodes, { titles, out })
  return out
}

/**
 * The TVmaze show id for ani.zip's mappings, or null when TVmaze has none (404) or ani.zip names neither id.
 * @param {(url: string) => Promise<Response>} fetch
 * @param {any} anizip
 */
export async function lookupTvmazeShow (fetch, anizip) {
  for (const [kind, id] of [['thetvdb', anizip?.mappings?.thetvdb_id], ['imdb', anizip?.mappings?.imdb_id]]) {
    if (!id) continue
    const res = await fetch(`${TVMAZE_API}/lookup/shows?${kind}=${encodeURIComponent(id)}`)
    if (res.status === 404) continue
    if (!res.ok) throw new Error(`TVmaze lookup HTTP ${res.status}`)
    const show = (await res.json())?.id
    if (show) return show
  }
  return null
}

/**
 * TVmaze's titles for the entry: `{ show, titles }` (`titles` on ani.zip's keys). `show` is reused when known (one request).
 * @param {{ fetch: (url: string) => Promise<Response>, anizip: any, show?: number | null }} opts
 * @returns {Promise<{ show: number | null, titles: Record<string, string> }>}
 */
export async function fetchTvmazeTitles ({ fetch, anizip, show = null }) {
  if (!anizip?.episodes) return { show: null, titles: {} }
  const id = show || await lookupTvmazeShow(fetch, anizip)
  if (!id) return { show: null, titles: {} }
  const res = await fetch(`${TVMAZE_API}/shows/${id}/episodes`)
  if (!res.ok) throw new Error(`TVmaze episodes HTTP ${res.status}`)
  return { show: id, titles: mapTvmazeEpisodes(anizip, await res.json()) }
}
