/**
 * An episode's display title, one source for every surface that shows one (Seasonal posters, the details episode list,
 * the Library panel, episode cards, the player).
 *
 * First the index server's precomputed display title (`episodes[n].title`: AniList, ANN, Wikipedia, Bangumi; owner 2026-11-04,
 * "all pre-computed so all of the clients wont send hunderds of requests"), then AniList's own streaming episodes
 * (`Episode 5 - Title`, part of the media the app already holds). No title is read from a source the app fetches itself
 * (ani.zip's rows are not shown; coordinator ruling (a), 2026-11-04).
 * English first across the sources, then romanised, then native. A placeholder (`Episode 5`, `TBA`) is no title: the
 * surface shows nothing.
 */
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
 * A source's titles by language: a plain string (English), or `{ en, 'x-jat', ja }`.
 * @param {any} source
 * @returns {{ en?: unknown, romaji?: unknown, native?: unknown }}
 */
function languagesOf (source) {
  if (!source) return {}
  if (typeof source === 'string') return { en: source }
  return { en: source.en, romaji: source['x-jat'], native: source.ja ?? source.jp }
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

/**
 * The episode's display title, or null when no source names it.
 * @param {{ index?: { text?: string | null, ja?: string | null } | null, media?: any, episode?: number | string | null }} sources
 *   `index`: the index server's precomputed display title for the episode (`episodes[n].title`, owner 2026-11-04), shown first;
 *   `media`: the AniList media whose streaming episodes name it otherwise
 * @param {readonly ('en' | 'romaji' | 'native')[]} [languages]
 * @returns {string | null}
 */
export function episodeTitle ({ index, media, episode } = {}, languages = LANGUAGES) {
  const served = index ? { en: index.text, ja: index.ja } : null
  return pickEpisodeTitle([served, episode != null ? streamingEpisodeTitle(media, episode) : null], languages)
}
