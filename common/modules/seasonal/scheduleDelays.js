/**
 * AnimeSchedule.net's delays, served by the release index as one small list (`/schedule/delays.json`; owner 2026-11-08: "Server serves a
 * list"). Its API needs an application token that must stay out of public code, so the server holds it and the app only reads the
 * list: raw TV, official sub stream and dub delays, each show by its AniList id. Read at most once an hour, only while the index is
 * connected. The poster's banner logic is `scheduledNoticeFrom` in delayNoticeCore.js; the Seasonal page credits AnimeSchedule.net
 * while a banner uses it (their API terms).
 */
import { writable } from 'simple-store-svelte'
import { releaseIndexConnectedBase } from '@/modules/seasonal/grab/releaseIndexClient.js'
import Debug from 'debug'
const debug = Debug('ui:scheduleDelays')

const REFRESH = 60 * 60 * 1000
const RETRY = 15 * 60 * 1000

/** @type {import('simple-store-svelte').Writable<Record<number, any[]>>} the list's delays by AniList id */
export const scheduleDelaysByMedia = writable({})

let askedAt = 0
let inFlight = null

/** Group the served list by AniList id. @param {any} file @returns {Record<number, any[]>} */
export function delaysByMedia (file) {
  /** @type {Record<number, any[]>} */
  const out = {}
  for (const d of Array.isArray(file?.delays) ? file.delays : []) {
    const id = Number(d?.anilistId)
    if (!Number.isFinite(id)) continue
    ;(out[id] ||= []).push(d)
  }
  return out
}

/** Read the list when it is older than an hour (one read shared by every poster). */
export function requestScheduleDelays () {
  const base = releaseIndexConnectedBase()
  if (!base || inFlight || Date.now() - askedAt < REFRESH) return
  askedAt = Date.now()
  inFlight = fetch(`${base}/schedule/delays.json`, { headers: { accept: 'application/json' } })
    .then(async (res) => {
      // 404: the server has no list yet; nothing to show.
      if (!res.ok) { if (res.status !== 404) askedAt = Date.now() - REFRESH + RETRY; return }
      scheduleDelaysByMedia.value = delaysByMedia(await res.json())
    })
    .catch((error) => { debug('delay list unavailable', error); askedAt = Date.now() - REFRESH + RETRY })
    .finally(() => { inFlight = null })
}
