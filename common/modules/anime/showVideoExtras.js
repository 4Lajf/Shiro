/**
 * What a show's videos need beyond the copy of the show a page already holds, loaded once per show and shared by everything on
 * the show's page that lists its videos (the player on the page and the larger player the Videos button opens): MyAnimeList's
 * trailers (one read of MAL's video page; the main process keeps it 6 hours) and, when the page's copy lacks its trailer, links or
 * the related music entries' trailers, the whole show through the app's AniList client (its limiter, sign-in, cache and outage
 * fallback). The list itself is made by `showVideoSources` (showVideos.js), which stays free of the app's clients.
 */
import { writable } from 'simple-store-svelte'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { COMMON } from '@/modules/bridge.js'
import { settings } from '@/modules/settings.js'
import { isHiddenByAdult } from '@/modules/anime/adultContent.js'
import { showVideoSources } from '@/modules/anime/showVideos.js'
import { fetchAnimeThemesGraphQL } from '@/modules/anime/animeThemes.js'

/** How many shows' extras are kept: the page open now and the few opened before it. */
const KEPT = 8
/** @type {Map<number, { store: import('simple-store-svelte').Writable<{ malTrailers: Array<{ id: string, title: string }>, animeThemes: Array<any>, full: any, loadingVideos: boolean, loadingThemes: boolean, failedVideos: boolean, failedThemes: boolean }>, failedFull: boolean, failedMal: boolean, askedFull: boolean, fullRetryAt: number, askedMal: boolean, askedThemes: boolean, pendingFull: boolean, pendingMal: boolean, pendingThemes: boolean }>} */
const kept = new Map()
const FULL_RETRY_COOLDOWN_MS = 60_000
/** `failedVideos`, `failedThemes`: a site did not answer, so none found does not mean there are none. */
const nothingYet = () => ({ malTrailers: [], animeThemes: [], full: null, loadingVideos: false, loadingThemes: false, failedVideos: false, failedThemes: false })
const NONE = writable(nothingYet())

/** Whether the copy's related MUSIC entries were read with their trailers (a lean copy's relations have no `trailer` key). @param {any} media */
export function musicTrailersRead (media) {
  return (media?.relations?.edges || []).every((edge) => edge?.node?.format !== 'MUSIC' || edge.node.trailer !== undefined)
}

/**
 * The show's extras as a store: empty at first, filled as MyAnimeList, AnimeThemes and AniList answer. Asking again for the
 * same show returns the same store and asks nothing twice.
 * @param {any} media the page's copy of the show
 */
export function showVideoExtras (media) {
  const id = media?.id
  if (!id) return NONE
  let entry = kept.get(id)
  if (!entry) {
    entry = {
      store: writable(nothingYet()),
      failedFull: false,
      failedMal: false,
      failedThemes: false,
      askedFull: false,
      fullRetryAt: 0,
      askedMal: false,
      askedThemes: false,
      pendingFull: false,
      pendingMal: false,
      pendingThemes: false
    }
    kept.set(id, entry)
    for (const old of kept.keys()) {
      if (kept.size <= KEPT) break
      kept.delete(old)
    }
  }
  const { store } = entry
  const syncLoading = () => {
    const loadingVideos = entry.pendingFull || entry.pendingMal
    const loadingThemes = entry.pendingThemes
    const failedVideos = !loadingVideos && (entry.failedFull || entry.failedMal)
    const failedThemes = !loadingThemes && entry.failedThemes
    store.update((value) => (value.loadingVideos === loadingVideos && value.loadingThemes === loadingThemes && value.failedVideos === failedVideos && value.failedThemes === failedThemes)
      ? value
      : { ...value, loadingVideos, loadingThemes, failedVideos, failedThemes })
  }
  // The page's copy may come from the fallback provider or from the lean list fetch, which have no trailer, links or music trailers.
  if (!entry.askedFull && Date.now() >= entry.fullRetryAt && (!media.trailer?.id || !media.externalLinks?.length || !musicTrailersRead(media))) {
    entry.askedFull = true
    entry.pendingFull = true
    syncLoading()
    Promise.resolve(anilistClient.searchIDSingle({ id })).then((res) => {
      const full = res?.data?.Media || null
      if (full && !res?.fromFallback) {
        entry.fullRetryAt = 0
        store.update((value) => ({ ...value, full }))
      } else {
        entry.askedFull = false
        entry.fullRetryAt = Date.now() + FULL_RETRY_COOLDOWN_MS
      }
    }).catch(() => {
      entry.askedFull = false
      entry.fullRetryAt = Date.now() + FULL_RETRY_COOLDOWN_MS
    }).finally(() => {
      entry.pendingFull = false
      entry.failedFull = !entry.askedFull
      syncLoading()
    })
  }
  if (!entry.askedMal && media.idMal) {
    entry.askedMal = true
    entry.pendingMal = true
    syncLoading()
    Promise.resolve(COMMON.malTrailers?.(media.idMal)).then((list) => {
      if (list === null) { entry.askedMal = false; return }
      if (Array.isArray(list)) store.update((value) => ({ ...value, malTrailers: list }))
    }).catch(() => { entry.askedMal = false }).finally(() => {
      entry.pendingMal = false
      entry.failedMal = !entry.askedMal
      syncLoading()
    })
  }
  if (!entry.askedThemes && (id || media.idMal)) {
    entry.askedThemes = true
    entry.pendingThemes = true
    syncLoading()
    loadAnimeThemes(id, media.idMal).then((list) => {
      if (list === null) { entry.askedThemes = false; return }
      if (Array.isArray(list) && list.length) store.update((value) => ({ ...value, animeThemes: list }))
    }).catch(() => { entry.askedThemes = false }).finally(() => {
      entry.pendingThemes = false
      entry.failedThemes = !entry.askedThemes
      syncLoading()
    })
  }
  return store
}

/** "Try again" on a show's page: what did not answer is asked again now. @param {any} media the page's copy of the show */
export function retryVideoExtras (media) {
  const entry = kept.get(media?.id)
  if (entry) entry.fullRetryAt = 0
  showVideoExtras(media)
}

/**
 * Load AnimeThemes OP/EDs: uses the desktop main-process IPC when exposed (works on `file://` builds without CORS,
 * returns `null` on cooldown/failure so the caller can retry later without falling through to a blocked renderer fetch),
 * and uses direct GraphQL fetch from the renderer only when no native bridge exists (dev HMR, Android, web).
 * @param {number} id
 * @param {number} [idMal]
 */
async function loadAnimeThemes (id, idMal) {
  const hasNativeBridge = typeof window !== 'undefined' && typeof window.common?.animeThemes === 'function'
  if (hasNativeBridge) {
    try {
      const list = await COMMON.animeThemes(id, idMal)
      return Array.isArray(list) ? list : null
    } catch {
      return null
    }
  }
  return await fetchAnimeThemesGraphQL(id, idMal, { nullOnFailure: true })
}

/**
 * Every video of the show, in the order the page lists them (showVideos.js), from the page's copy and its extras.
 * @param {any} media
 * @param {{ malTrailers?: Array<{ id: string, title: string }>, animeThemes?: Array<any>, full?: any }} [extras]
 */
export function videoSourcesFor (media, extras) {
  const full = extras?.full
  return showVideoSources({
    trailer: media?.trailer?.id ? media.trailer : full?.trailer,
    externalLinks: media?.externalLinks?.length ? media.externalLinks : full?.externalLinks,
    relations: musicTrailersRead(media) || !full?.relations ? media?.relations : full.relations
  }, extras?.malTrailers || [], { titleOf: (node) => anilistClient.title(node), isHidden: (node) => isHiddenByAdult(node, settings.value.adult) }, extras?.animeThemes || [])
}
