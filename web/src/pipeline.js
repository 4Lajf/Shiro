/**
 * One episode's release list, as Shiru's release modal lists it: the index server's `POST /rank` answer, asked and mapped by the app's
 * own modules (owner 2026-11-02: "a web version of the same search engine shiru uses - no drift - used from the same codebase";
 * 2026-11-03 "Finder only in the API"). Nothing is judged or ranked in the page:
 *
 *   request  rankPrefsFor   (rankPrefs.js: the viewer's settings as the server's preference keys; the app: the modal's rankList)
 *   answer   rank           (releaseIndexClient.js: POST /rank, never rejects)
 *   list     rankedModalView (rankedModal.js: the server's sections and order as the modal's card objects)
 * all three through `loadRankedModal`, the call TorrentResults.svelte makes. Only AniList's media (`mediaQuery.js`) is asked
 * directly, for the title and the episode count.
 *
 * The web user is never signed in: no history of taken groups, no release last selected, no hand seeder checks.
 * `scripts/web-search-parity-selftest.mjs` holds this page's request and list equal to the app modal's, row by row.
 */
import { settings } from '@/modules/settings.js'
import { queryObjects, mediaTitle } from '@/modules/providers/anilist/mediaQuery.js'
import { connectReleaseIndex, releaseIndexClient, RELEASE_INDEX_DEFAULT_URL } from '@/modules/seasonal/grab/releaseIndexClient.js'
import { loadRankedModal } from '@/modules/seasonal/grab/rankedModal.js'
import { modalResolution } from '@/modules/seasonal/grab/modalView.js'

const ANILIST = 'https://graphql.anilist.co'

/** @param {string} query @param {Record<string, any>} variables */
async function anilist (query, variables) {
  const res = await fetch(ANILIST, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ query, variables })
  })
  if (!res.ok) throw new Error(`AniList HTTP ${res.status}`)
  const body = await res.json()
  if (body?.errors?.length) throw new Error(body.errors[0]?.message || 'AniList error')
  return body.data
}

/** The app's adult setting, as its AniList search applies it (`AnilistClient.search`). */
function adultVariables () {
  const adult = settings.value?.adult || 'none'
  return { ...(adult === 'none' ? { isAdult: false } : {}), ...(adult !== 'hentai' ? { genre_not: ['Hentai'] } : {}) }
}

/**
 * Shows for the picker: AniList's search by name, sorted as AniList ranks a search.
 * @param {string} text
 */
export async function searchShows (text) {
  const q = String(text || '').trim()
  if (!q) return []
  const data = await anilist(`query ($search: String, $isAdult: Boolean, $genre_not: [String]) {
    Page(page: 1, perPage: 12) {
      media(type: ANIME, search: $search, isAdult: $isAdult, genre_not_in: $genre_not, format_not: MUSIC, sort: SEARCH_MATCH) {
        id, title { romaji, english, native, userPreferred }, format, episodes, status, seasonYear,
        coverImage { medium, color }, nextAiringEpisode { episode }
      }
    }
  }`, { search: q, ...adultVariables() })
  return data?.Page?.media || []
}

/** @type {Map<number, Promise<any>>} */
const mediaById = new Map()

/**
 * The media as the app asks AniList for it (`queryObjects`). Kept for the page's life: AniList allows 90 requests a minute.
 * @param {number} id
 */
export function fetchMedia (id) {
  if (!mediaById.has(id)) {
    const job = anilist(`query ($id: Int) { Media(id: $id, type: ANIME) { ${queryObjects} } }`, { id }).then((d) => d?.Media || null)
    job.catch(() => mediaById.delete(id))
    mediaById.set(id, job)
  }
  return /** @type {Promise<any>} */ (mediaById.get(id))
}

/** The display title, as the app names a media for a signed-out user. @param {any} media */
export function displayTitle (media) {
  return mediaTitle(media, { signedIn: false, titleLang: settings.value?.titleLang })
}

/** Connect the release index once, as the app does at start (`connectReleaseIndex`). */
function indexClient () {
  return releaseIndexClient() || connectReleaseIndex({ url: settings.value?.releaseIndexUrl ?? RELEASE_INDEX_DEFAULT_URL })
}

/**
 * The episode's release list, as the modal lists it (TorrentResults.svelte `rankList`, signed out).
 *
 * `status`: 'ok'; 'none' when the server has no grab target for the episode; 'refused', 'busy' or 'unreachable' when it cannot rank
 * now (`message`: the modal's plain words for it).
 * @param {any} media the AniList media (`fetchMedia`)
 * @param {number} episode
 */
export async function episodeReleases (media, episode) {
  const wantRes = modalResolution(settings.value)
  const got = await loadRankedModal({
    client: indexClient(),
    anilistId: media.id,
    episode: Number(episode) || 1,
    resolution: wantRes,
    seasonal: settings.value?.seasonal,
    app: settings.value,
    lastUsed: null,
    lastSelected: null,
    checks: {}
  })
  return got.status === 'ok' ? { status: 'ok', list: got.view, wantRes } : { status: got.status, message: got.message || null, list: null, wantRes }
}
