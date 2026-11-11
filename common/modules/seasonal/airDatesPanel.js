/**
 * The "Air dates" window of a show (owner 2026-11-11; the rows are airDates.js's): which show it is open on, and the show's air
 * times.
 *
 * Air times: the show's own data holds the first of them (AniList gives a show's entry 25 at most, the oldest first), so the
 * latest are asked for when the window opens: one request, the newest 50 (next episodes included); "Earlier episodes" asks for
 * the 50 before those. Nothing is asked until the window is opened.
 */
import { writable } from 'simple-store-svelte'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:airDates')

/** The show the window is open on, or null. @type {import('simple-store-svelte').Writable<any>} */
export const airDatesMedia = writable(null)

/** @param {any} media AniList media */
export function openAirDates (media) {
  if (media?.id) airDatesMedia.value = media
}
export function closeAirDates () {
  airDatesMedia.value = null
}

/** Whether the show has air times to list (a film, or an old show AniList has no times for, has none). @param {any} media */
export function hasAirDates (media) {
  return !!(media?.airingSchedule?.nodes?.length || media?.nextAiringEpisode?.airingAt)
}

/** The air times the show's own data carries. @param {any} media @returns {Array<{ episode: number, airingAt: number }>} */
export function ownAirTimes (media) {
  return [...(Array.isArray(media?.airingSchedule?.nodes) ? media.airingSchedule.nodes : []), ...(media?.nextAiringEpisode?.airingAt ? [media.nextAiringEpisode] : [])]
}

const QUERY = /* js */`
  query($id: Int, $page: Int) {
    Page(page: $page, perPage: 50) {
      pageInfo { hasNextPage }
      airingSchedules(mediaId: $id, sort: TIME_DESC) { airingAt, episode }
    }
  }`

/**
 * One page of the show's air times, newest first (page 1: the newest 50). Never rejects: a failed request gives none and says so.
 * @param {number} id AniList id @param {number} page
 * @returns {Promise<{ times: Array<{ episode: number, airingAt: number }>, more: boolean, failed: boolean, error?: unknown }>}
 */
export async function airTimesPage (id, page = 1) {
  try {
    const res = await anilistClient.alRequest(QUERY, { id: Number(id), page })
    const got = res?.data?.Page
    if (!got) return { times: [], more: false, failed: true, error: res?.errors || res }
    return { times: (got.airingSchedules || []).filter((n) => Number.isFinite(Number(n?.episode)) && Number(n?.airingAt) > 0), more: got.pageInfo?.hasNextPage === true, failed: false }
  } catch (error) {
    debug(`air times of ${id}, page ${page}: ${error?.message || error}`)
    return { times: [], more: false, failed: true, error }
  }
}
