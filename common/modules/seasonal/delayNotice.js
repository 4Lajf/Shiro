/**
 * Delay notices for seasonal posters.
 *
 * Data sources: Shiro's AnimeSchedule feeds (`animeSchedule.dubAiring` / `subAiring`) for dub delays and the
 * AniList entry's air times for broadcast breaks. The decision is in `delayNoticeCore.js`: a broadcast
 * break shows to everyone, a dub delay to a viewer who prefers dubs.
 */
import { animeSchedule } from '@/modules/anime/animeschedule.js'
import { delayNoticeFrom } from './delayNoticeCore.js'
import { writable } from 'simple-store-svelte'

/** @typedef {import('./delayNoticeCore.js').DelayNotice} DelayNotice */

/** Local reactive store for per-show delay overrides (populated by UI Kit showcase scenes). @type {import('simple-store-svelte').Writable<Record<number, any[]>>} */
export const scheduleDelaysByMedia = writable({})

/**
 * The shows whose banner comes from AnimeSchedule.net right now: the Seasonal page credits it while any does (its API terms ask for a
 * visible credit). @type {import('simple-store-svelte').Writable<Record<number, true>>}
 */
export const scheduleCredited = writable({})
function noteCredit (mediaId, notice) {
  if (mediaId == null) return
  const has = !!scheduleCredited.value[mediaId]
  const wants = notice?.via === 'animeschedule'
  if (has === wants) return
  const next = { ...scheduleCredited.value }
  if (wants) next[mediaId] = true
  else delete next[mediaId]
  scheduleCredited.value = next
}

export function resolveDelayNotice (mediaId, episode, airingAtInfo = null, { dub = false, media = null } = {}) {
  const dubLists = animeSchedule.dubAiring?.value
  const subLists = animeSchedule.subAiring?.value
  const notice = delayNoticeFrom({
    dubLists: Array.isArray(dubLists) ? dubLists : [],
    subLists: Array.isArray(subLists) ? subLists : [],
    mediaId,
    episode,
    airingAtInfo,
    dub,
    media,
    scheduled: mediaId != null ? scheduleDelaysByMedia.value?.[mediaId] ?? null : null
  })
  noteCredit(mediaId, notice)
  return notice
}
