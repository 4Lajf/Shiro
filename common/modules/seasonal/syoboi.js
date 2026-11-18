/**
 * Syoboi Calendar programmes for the airing Japanese shows on the seasonal page (delayNoticeCore.js `breakNoticeFrom`: the broadcast
 * breaks AniList missed), read from the release index's one file (`/syoboi.json`; owner R431, 2026-11-14: "the TV listing is read by
 * the server once and served to every app"). The app no longer asks cal.syoboi.jp or the AniList-to-Syoboi list itself; the server
 * maps the shows. syoboiCore.js has the rules; nothing is read while the server is not connected.
 */
import { writable } from 'simple-store-svelte'
import { releaseIndexConnectedBase } from '@/modules/seasonal/grab/releaseIndexClient.js'
import { createServedSyoboi } from './syoboiCore.js'
import Debug from 'debug'
const debug = Debug('ui:syoboi')

/** @type {import('simple-store-svelte').Writable<Record<number, Array<{ tid: number, chId: number, st: number, count: number | null, comment: string }>>>} */
export const syoboiByMedia = writable({})

const served = createServedSyoboi({
  base: releaseIndexConnectedBase,
  fetchFile: (base) => fetch(`${base}/syoboi.json`, { headers: { accept: 'application/json' } }),
  // Shows set by another screen (a showcase's made-up case) stay.
  publish: (byMedia) => { syoboiByMedia.value = { ...syoboiByMedia.value, ...byMedia } },
  onError: (error) => debug('listing unavailable', error)
})

/** Ask for a show's programmes (one read of the server's file for every poster shown). */
export function requestSyoboi (media) {
  served.request(media)
}
