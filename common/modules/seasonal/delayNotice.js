/**
 * Delay notices for seasonal posters.
 *
 * Data source: Shiru’s AnimeSchedule feeds (`animeSchedule.dubAiring` / `subAiring`, from RockinChaos/AniSchedule). Only the
 * English-dub schedule carries delay fields (`delayedFrom`, `delayedUntil`, `delayedIndefinitely`, from AnimeSchedule.net); the sub
 * schedule is AniList's, which has none (a delayed sub just moves `airingAt`). The decision is in delayNoticeCore.js: a dub delay is
 * shown only to a viewer who prefers dubs.
 */
import { animeSchedule } from '@/modules/anime/animeschedule.js'
import { delayNoticeFrom } from './delayNoticeCore.js'

/** @typedef {import('./delayNoticeCore.js').DelayNotice} DelayNotice */

/**
 * @param {number} mediaId
 * @param {number} [episode]
 * @param {{ delayedIndefinitely?: boolean } | null} [airingAtInfo]
 * @param {{ dub?: boolean }} [o] `dub`: the viewer prefers dubs (`settings.preferDubs`)
 * @returns {DelayNotice | null}
 */
export function resolveDelayNotice (mediaId, episode, airingAtInfo = null, { dub = false } = {}) {
  const dubLists = animeSchedule.dubAiring?.value
  const subLists = animeSchedule.subAiring?.value
  return delayNoticeFrom({
    dubLists: Array.isArray(dubLists) ? dubLists : [],
    subLists: Array.isArray(subLists) ? subLists : [],
    mediaId,
    episode,
    airingAtInfo,
    dub
  })
}
