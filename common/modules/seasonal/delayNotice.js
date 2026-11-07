/**
 * Delay notices for seasonal posters.
 *
 * Data sources: Shiru’s AnimeSchedule feeds (`animeSchedule.dubAiring` / `subAiring`, from RockinChaos/AniSchedule) for dub delays, the
 * AniList entry's air times for broadcast breaks, Syoboi Calendar (syoboi.js) for the breaks AniList missed, and the release index's
 * history of the show's recent episodes (lateSubs.js) for subs later than usual. Only the English-dub schedule carries delay fields
 * (`delayedFrom`, `delayedUntil`, `delayedIndefinitely`, from AnimeSchedule.net). The decision is in delayNoticeCore.js: a broadcast
 * break shows to everyone, late subs to a sub viewer, a dub delay to a viewer who prefers dubs.
 */
import { animeSchedule } from '@/modules/anime/animeschedule.js'
import { delayNoticeFrom, usualSubWaitFrom } from './delayNoticeCore.js'
import { syoboiByMedia } from './syoboi.js'
import { arrivalsByMedia } from './lateSubs.js'
import { lastGroupFor } from './grab/groupAffinity.js'

/** @typedef {import('./delayNoticeCore.js').DelayNotice} DelayNotice */

/** The release group the viewer follows for the show (AutoGrab's group line), or null. */
function groupOf (mediaId) {
  try { return mediaId != null ? lastGroupFor(mediaId)?.group || null : null } catch { return null }
}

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
  const group = groupOf(mediaId)
  return delayNoticeFrom({
    dubLists: Array.isArray(dubLists) ? dubLists : [],
    subLists: Array.isArray(subLists) ? subLists : [],
    mediaId,
    episode,
    airingAtInfo,
    dub,
    media,
    syoboi: mediaId != null ? syoboiByMedia.value?.[mediaId] ?? null : null,
    arrivals: mediaId != null ? arrivalsByMedia.value?.[mediaId] ?? null : null,
    group
  })
}

/**
 * The countdown line's "subs usually 2 days after airing" for a sub viewer: the show's (or the viewer's group's) usual wait when it is
 * 12 hours or more and the newest aired episode has no release yet (usualSubWaitFrom), else null.
 * @param {number} mediaId
 * @param {{ dub?: boolean }} [o]
 */
export function resolveSubWait (mediaId, { dub = false } = {}) {
  if (dub || mediaId == null) return null
  const arrivals = arrivalsByMedia.value?.[mediaId]
  if (!Array.isArray(arrivals) || !arrivals.length) return null
  return usualSubWaitFrom({ episodes: arrivals, group: groupOf(mediaId) })
}
