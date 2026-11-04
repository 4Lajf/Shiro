/**
 * An episode's display title, one source for every surface that shows one (Seasonal posters, the details episode list,
 * the Library panel, episode cards, the player).
 *
 * First the index server's precomputed display title (`episodes[n].title`: AniList, ANN, Wikipedia, Bangumi; owner 2026-11-04,
 * "all pre-computed so all of the clients wont send hunderds of requests"). Then the titles the AutoGrab matcher reads
 * (`episodeTitleKeys`): ani.zip's episode rows (TVDB / AniDB titles), keyed as AniList numbers the entry
 * (`aniListKeyedMappings`), then AniList's streaming episodes (`Episode 5 - Title`).
 * English first across the sources, then romanised, then native. A placeholder (`Episode 5`, `TBA`) is no title: the
 * surface shows nothing.
 */
import { aniListKeyedMappings, PLACEHOLDER_TITLE } from '../seasonal/grab/episodeMapping.js'

// A title the catalogues fill in before the real one is known.
const UNKNOWN_TITLE = /^(?:tba|tbd|tbc|n\/?a|untitled|unknown|to be (?:announced|determined|confirmed)|未定)$/i
const STREAMING_TITLE = /^Episode\s+(\d+(?:\.\d+)?)\s*[-–:]\s*(.+)$/i

/**
 * The text as a title, or null for a blank or placeholder one.
 * @param {unknown} text
 * @returns {string | null}
 */
export function usableEpisodeTitle (text) {
  if (typeof text !== 'string') return null
  const title = text.replace(/\s+/g, ' ').trim()
  if (!title || PLACEHOLDER_TITLE.test(title) || UNKNOWN_TITLE.test(title)) return null
  return title
}

/**
 * A source's titles by language: a plain string (English), an ani.zip row or its `title` object (`en`, `x-jat`, `ja`),
 * or a MyAnimeList episode (`title`, `title_romanji`, `title_japanese`).
 * @param {any} source
 * @returns {{ en?: unknown, romaji?: unknown, native?: unknown }}
 */
function languagesOf (source) {
  if (!source) return {}
  if (typeof source === 'string') return { en: source }
  const title = source.title && typeof source.title === 'object' ? source.title : source
  if (typeof title.title === 'string' || 'title_romanji' in title || 'title_japanese' in title) {
    return { en: title.title, romaji: title.title_romanji, native: title.title_japanese }
  }
  return { en: title.en, romaji: title['x-jat'], native: title.ja ?? title.jp }
}

const LANGUAGES = /** @type {const} */ (['en', 'romaji', 'native'])

/**
 * The first usable title of the sources, English across all of them first, then romanised, then native.
 * @param {any[]} sources in order of trust
 * @param {readonly ('en' | 'romaji' | 'native')[]} [languages] the languages to read, in order
 * @returns {string | null}
 */
export function pickEpisodeTitle (sources, languages = LANGUAGES) {
  const langs = sources.map(languagesOf)
  for (const lang of languages) {
    for (const titles of langs) {
      const title = usableEpisodeTitle(titles[lang])
      if (title) return title
    }
  }
  return null
}

/**
 * The title AniList's streaming episodes give the episode (`Episode 5 - Title`), or null. None when the list runs past
 * the entry's count (a two-cour show whose second cour's streams AniList files under the first).
 * @param {any} media AniList media
 * @param {number | string} episode
 * @returns {string | null}
 */
export function streamingEpisodeTitle (media, episode) {
  const nodes = Array.isArray(media?.streamingEpisodes) ? media.streamingEpisodes : []
  const ep = Number(episode)
  if (!nodes.length || !Number.isFinite(ep)) return null
  const parsed = nodes.map((node) => STREAMING_TITLE.exec(String(node?.title || ''))).filter(Boolean)
  if (Number(media?.episodes) > 0 && parsed.some((m) => Number(m[1]) === Number(media.episodes) + 1)) return null
  const match = parsed.find((m) => Number(m[1]) === ep)
  return match ? usableEpisodeTitle(match[2]) : null
}

/** ani.zip rows keyed by AniList's numbering, per rows object and media id. */
const keyedRows = new WeakMap()

/**
 * ani.zip's episode rows keyed as AniList numbers the entry, as the matcher reads them (`aniListKeyedMappings`).
 * @param {any} media AniList media
 * @param {Record<string, any> | null | undefined} episodes ani.zip `episodes`
 * @returns {Record<string, any> | null}
 */
export function aniListEpisodeRows (media, episodes) {
  if (!episodes || typeof episodes !== 'object') return null
  const cached = keyedRows.get(episodes)
  if (cached && cached.id === media?.id) return cached.rows
  let rows = episodes
  try {
    rows = aniListKeyedMappings(media, { episodes })?.episodes || episodes
  } catch {}
  keyedRows.set(episodes, { id: media?.id, rows })
  return rows
}

/**
 * The episode's display title, or null when no source names it.
 * @param {{ index?: { text?: string | null, ja?: string | null } | null, row?: any, media?: any, episode?: number | string | null, mal?: any }} sources
 *   `index`: the index server's precomputed display title for the episode (`episodes[n].title`, owner 2026-11-04), shown first;
 *   `row`: its ani.zip row; `mal`: a MyAnimeList-shaped episode row ({ title, title_romanji, title_japanese })
 * @param {readonly ('en' | 'romaji' | 'native')[]} [languages]
 * @returns {string | null}
 */
export function episodeTitle ({ index, row, media, episode, mal } = {}, languages = LANGUAGES) {
  const served = index ? { en: index.text, ja: index.ja } : null
  return pickEpisodeTitle([served, row, episode != null ? streamingEpisodeTitle(media, episode) : null, mal], languages)
}
