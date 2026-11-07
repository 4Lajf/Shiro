/**
 * Delay notices for seasonal posters.
 *
 * Data sources: Shiru’s AnimeSchedule feeds (`animeSchedule.dubAiring` / `subAiring`, from RockinChaos/AniSchedule) for dub delays, the
 * AniList entry's air times for broadcast breaks, and Syoboi Calendar (syoboi.js) for the breaks AniList missed. Only the English-dub
 * schedule carries delay fields (`delayedFrom`, `delayedUntil`, `delayedIndefinitely`, from AnimeSchedule.net). The decision is in
 * delayNoticeCore.js: a broadcast break shows to everyone, a dub delay only to a viewer who prefers dubs.
 */
import { animeSchedule } from '@/modules/anime/animeschedule.js'
import { delayNoticeFrom } from './delayNoticeCore.js'
import { syoboiByMedia } from './syoboi.js'

/** @typedef {import('./delayNoticeCore.js').DelayNotice} DelayNotice */

/**
 * @param {number} mediaId
 * @param {number} [episode]
 * @param {{ delayedIndefinitely?: boolean } | null} [airingAtInfo]
 * @param {{ dub?: boolean, media?: any }} [o] `dub`: the viewer prefers dubs (`settings.preferDubs`); `media`: the AniList entry
 * @returns {DelayNotice | null}
 */
export function resolveDelayNotice (mediaId, episode, airingAtInfo = null, { dub = false, media = null } = {}) {
  const dubLists = animeSchedule.dubAiring?.value
  const subLists = animeSchedule.subAiring?.value
  return delayNoticeFrom({
    dubLists: Array.isArray(dubLists) ? dubLists : [],
    subLists: Array.isArray(subLists) ? subLists : [],
    mediaId,
    episode,
    airingAtInfo,
    dub,
    media,
    syoboi: mediaId != null ? syoboiByMedia.value?.[mediaId] ?? null : null
  })
}
