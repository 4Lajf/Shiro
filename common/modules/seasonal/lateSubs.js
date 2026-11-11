/**
 * The release history of an airing show's recent episodes, for the poster's "later than usual" banner (delayNoticeCore.js
 * `lateSubNoticeFrom`): each episode's `arrivals` (when its releases first appeared, per group, and when the server judged it).
 * Read from the server's one file for all airing shows (`/airing-arrivals.json`), at most every 30 minutes, kept across app
 * starts; a show that file does not hold, or a server without the file, is read from the show's own episode files
 * (`/anime/anilist/{id}/{ep}.json`, `answer.arrivals`) as before. lateSubsCore.js has the rules; nothing is read while the
 * server is not connected.
 */
import { writable } from 'simple-store-svelte'
import { cache, caches } from '@/modules/cache.js'
import { releaseIndexConnectedBase } from '@/modules/seasonal/grab/releaseIndexClient.js'
import { createLateSubs } from './lateSubsCore.js'
import Debug from 'debug'
const debug = Debug('ui:lateSubs')

export { episodesToRead } from './lateSubsCore.js'

/** @type {import('simple-store-svelte').Writable<Record<number, Array<{ episode: number, airedAt: number, arrivals: any }>>>} */
export const arrivalsByMedia = writable({})

const json = { headers: { accept: 'application/json' } }
const lateSubs = createLateSubs({
  base: releaseIndexConnectedBase,
  fetchFile: (base) => fetch(`${base}/airing-arrivals.json`, json),
  fetchEpisode: (base, id, episode) => fetch(`${base}/anime/anilist/${id}/${episode}.json`, json),
  load: (name) => cache.getEntry(caches.GENERAL, name),
  save: (name, value) => cache.setEntry(caches.GENERAL, name, value),
  // Shows set by another screen (the showcase's made-up case) stay.
  publish: (byMedia) => { arrivalsByMedia.value = { ...arrivalsByMedia.value, ...byMedia } },
  onError: (what, error) => debug('unavailable:', what, error)
})

/** Ask for a show's release history (an airing show with AniList air times; the server connected). */
export function requestArrivals (media) {
  lateSubs.request(media)
}
