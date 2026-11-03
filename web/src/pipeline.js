/**
 * One episode's release list, as Shiru's release modal builds it, from the app's own modules.
 *
 * Every step is the app's code, imported from `common/` (owner 2026-11-02: "a web version of the same search engine shiru uses -
 * no drift - used from the same codebase"). Only the requests the app makes through its renderer clients are made here directly,
 * with the same fields and URLs: AniList's media (`mediaQuery.js`), ani.zip's mappings, the release index's id file.
 *
 *   target   buildModalTargetWith   (modalTarget.js; the app: buildModalTarget, torrentSearch.js)
 *   rows     the index client, then releaseIndexSearchRows   (releaseIndexClient.js, releaseIndexSearch.js)
 *   judged   judgeModalResults   (modalJudge.js; the app: searchNyaaTorrentResults' buildResults)
 *   parsed   parseSourceResults   (modalList.js; the app: the extension handler's step)
 *   list     sortModalResults   (modalList.js; the app: TorrentResults.svelte's sortResults)
 *
 * The web user is never signed in: no list (the alias ledger is empty, as the app's is signed out), no history of taken groups,
 * no AutoGrab walk records. `scripts/web-search-parity-selftest.mjs` holds this page's list equal to the app's, row by row.
 */
import { settings } from '@/modules/settings.js'
import { getSeasonalSettings } from '@/modules/seasonal/settings.js'
import { queryObjects, mediaTitle } from '@/modules/providers/anilist/mediaQuery.js'
import { setTrustLevel } from '@/modules/seasonal/grab/listedTrust.js'
import { buildModalTargetWith } from '@/modules/seasonal/grab/modalTarget.js'
import { addCatalogAliases } from '@/modules/seasonal/grab/catalogAliases.js'
import { listAliasOwnershipIndex } from '@/modules/seasonal/grab/aliasOwnership.js'
import { connectReleaseIndex, releaseIndexClient, RELEASE_INDEX_DEFAULT_URL } from '@/modules/seasonal/grab/releaseIndexClient.js'
import { releaseIndexSearchRows, releaseIndexStatus } from '@/modules/seasonal/grab/releaseIndexSearch.js'
import { judgeModalResults } from '@/modules/seasonal/grab/modalJudge.js'
import { parseSourceResults, sortModalResults } from '@/modules/seasonal/grab/modalList.js'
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

/** ani.zip's mappings for an AniList id, undefined when the request fails (the app's `getAniMappings`). @param {number} id */
async function aniMappings (id) {
  try {
    const res = await fetch(`https://api.ani.zip/mappings?anilist_id=${id}`)
    if (!res.ok) return undefined
    return await res.json()
  } catch {
    return undefined
  }
}

/** The signed-out list: none (`getListLedgerMedia` answers [] when no account is connected). */
async function signedOutLedger () {
  return { media: [], aliasOwnership: listAliasOwnershipIndex([]) }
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
 * The episode's release list, as the modal shows it under the "Best" sort.
 *
 * `status`: the index's answer for the episode ('ok', 'outage', or 'idle' when it judged nothing yet and the episode was asked for:
 * the index answers a request in about a minute).
 * @param {any} media the AniList media (`fetchMedia`)
 * @param {number} episode
 * @param {{ sort?: string }} [o]
 */
export async function episodeReleases (media, episode, o = {}) {
  const seasonal = getSeasonalSettings()
  setTrustLevel(seasonal.trustLevel)
  const { target, settings: seasonalSettings, perShow } = await buildModalTargetWith(media, episode, {}, {
    settings: seasonal,
    aniMappings,
    listLedger: signedOutLedger,
    displayTitle: displayTitle(media)
  })
  const client = indexClient()
  if (client) await client.prefetch(target)
  const status = releaseIndexStatus(target)
  const items = status === 'ok' ? releaseIndexSearchRows(target) : []
  addCatalogAliases(target)
  const judged = await judgeModalResults(items, target, seasonalSettings, {
    usenetOn: !!seasonalSettings.usenet?.enabled,
    lastPlayedGroup: '',
    lastPlayedLine: null,
    preferredGroup: perShow.preferredGroup || '',
    logContext: { mediaId: media.id, episode },
    unproven: []
  })
  const rows = await parseSourceResults(judged)
  const wantRes = modalResolution(settings.value)
  const list = sortModalResults(rows, o.sort || settings.value?.torrentSort || 'best', settings.value?.seasonal?.trustedFirst !== false, wantRes, media, null, settings.value?.seasonal)
  return { status, target, list, wantRes }
}
