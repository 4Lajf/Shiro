/**
 * An episode's display title, one source for every surface that shows one (Seasonal posters, the details episode list,
 * the Library panel, episode cards, the player).
 *
 * The app fetches its titles itself (owner 2026-11-04 ~15:45: the app relies on the index server only for episode release search).
 * Sources, in order, picked by the measurement on 601 episodes (.local/episode-title-sources-2026-11-04.md) and request cost:
 *   1. ani.zip's episode row (TVDB / AniDB titles; 541 titled, 387 exact, 0 wrong), keyed as AniList numbers the entry
 *      (`aniListKeyedMappings`); the per-show ani.zip request the app makes anyway (numbering, images, air dates).
 *   2. TVmaze (`tvmazeTitles.js`; 471 / 322 / 2 wrong, the fastest for airing shows), two requests per show, cached.
 *   3. The index server's precomputed display title when the index is on (ANN, Wikipedia, Bangumi: sources too costly for a client).
 *   4. AniList's own streaming episodes (`Episode 5 - Title`; 255 / 164 / 13 wrong), part of the media the app holds.
 *   5. MyAnimeList's row where the filler/recap fetch already holds it (no request of its own).
 * English first across the sources, then romanised, then native. A placeholder (`Episode 5`, `TBA`) is no title: the
 * surface shows nothing.
 */
import { aniListKeyedMappings } from './anizipKeys.js'

/** A catalog title that only numbers the episode (`Episode 5`, `OVA 2`, `Vol. 3`): no title to show. */
export const PLACEHOLDER_TITLE = /^(?:episode|special|sp|ova|oad|ona|recap|part|vol(?:ume)?)\s*[a-z]?\d+$/i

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
  // A dangling separator ("Episode 3 - " once its title is dropped, coordinator ruling 2026-11-04) is never shown.
  const title = text.replace(/\s+/g, ' ').trim().replace(/\s*[-–:|]+$/, '').trim()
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
 * ani.zip's episode rows keyed as AniList numbers the entry (`aniListKeyedMappings`); a moved row keeps its ani.zip key as `anizipKey`.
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
 * @param {{ row?: any, tvmaze?: string | null, index?: { text?: string | null, ja?: string | null } | null, media?: any, episode?: number | string | null, mal?: any }} sources
 *   `row`: its ani.zip row; `tvmaze`: TVmaze's title, else the row's own (`withTvmazeTitles` puts it on the row as `tvmazeTitle`, so
 *   it follows the row through any renumbering); `index`: the index server's precomputed display title (`episodes[n].title`);
 *   `media`: the AniList media whose streaming episodes name it; `mal`: MyAnimeList's episode row ({ title, title_romanji,
 *   title_japanese }) where the filler fetch already holds it
 * @param {readonly ('en' | 'romaji' | 'native')[]} [languages]
 * @returns {string | null}
 */
export function episodeTitle ({ row, tvmaze, index, media, episode, mal } = {}, languages = LANGUAGES) {
  const served = index ? { en: index.text, ja: index.ja } : null
  const tv = tvmaze ?? (typeof row?.tvmazeTitle === 'string' ? row.tvmazeTitle : null)
  return pickEpisodeTitle([row, tv, served, episode != null ? streamingEpisodeTitle(media, episode) : null, mal], languages)
}
