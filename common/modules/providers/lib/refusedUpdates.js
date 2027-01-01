/**
 * A change made offline that the list site then refuses (owner 2026-11-11: "doing anything as final is scary"; audit row A14;
 * ruled 2026-11-12: "a refused update is kept and tried again for 7 days, then dropped with one line to the viewer naming the
 * show and episode").
 *
 * Changes made offline wait in a queue and are sent when the lists load (mutationqueue.js). The queue took "the send did not
 * throw" for "the site took it", and neither AniList's nor MyAnimeList's refusals throw: a refused change was removed as sent,
 * and episodes watched offline never reached the list. Here is what counts as taken, and what happens to one that was not.
 *
 * Pure: no app state.
 */

import { listStatusName } from '../../listStatusNames.js'

/** How long a refused change is kept and sent again before it is dropped. */
export const REFUSED_KEEP_MS = 7 * 24 * 60 * 60_000

const notFound = (answer) => (Array.isArray(answer?.errors) ? answer.errors : []).some((error) => Number(error?.status) === 404)

/**
 * Whether AniList took a change sent from the queue.
 * @param {'entry' | 'delete' | 'favourite'} type
 * @param {any} answer what the client's `entry` / `delete` returned
 * @param {{ offline?: boolean }} [o] `offline`: the app is offline, so nothing was sent (the client only answers with its own copy)
 */
export function aniListTook (type, answer, { offline = false } = {}) {
  if (offline) return false
  if (type === 'entry') return !!answer?.data?.SaveMediaListEntry
  // Removing an entry that is not there any more is done.
  if (type === 'delete') return answer?.data?.DeleteMediaListEntry?.deleted === true || notFound(answer)
  if (type === 'favourite') return Boolean(answer?.data?.ToggleFavourite)
  return true
}

/**
 * Whether MyAnimeList's answer to a request is a refusal: an error body, or nothing in it (the client's own "no answer").
 * @param {any} answer the request's own answer
 */
export function malRefused (answer) {
  if (answer == null) return true
  if (Array.isArray(answer)) return false
  if (typeof answer !== 'object') return false
  if (answer.error || (Array.isArray(answer.errors) && answer.errors.length)) return true
  return Object.keys(answer).length === 0
}

/**
 * Whether MyAnimeList took a change sent from the queue.
 * @param {'entry' | 'delete' | 'favourite'} type
 * @param {any} answer what the client's `entry` / `delete` returned (`entry` marks a refusal with `refusedBySite`)
 * @param {{ offline?: boolean }} [o]
 */
export function malTook (type, answer, { offline = false } = {}) {
  if (offline) return false
  if (type === 'entry') return !!answer && answer.refusedBySite !== true
  // Removing an entry that is not there any more is done.
  if (type === 'delete') return !malRefused(answer) || answer?.error === 'not_found'
  return true
}

/**
 * What becomes of a queued change the site refused: kept, stamped with when it was first refused, and sent again at the next
 * flush; or dropped once it has been refused for `REFUSED_KEEP_MS`.
 * @template {{ refusedSince?: number }} T
 * @param {T} mutation @param {number} [now]
 * @returns {{ drop: boolean, mutation: T & { refusedSince: number } }}
 */
export function afterRefusal (mutation, now = Date.now()) {
  const refusedSince = Number(mutation?.refusedSince) || now
  return { drop: now - refusedSince >= REFUSED_KEEP_MS, mutation: { ...mutation, refusedSince } }
}

/**
 * The one line the viewer reads when a change is dropped.
 * @param {{ site: 'AniList' | 'MyAnimeList', type: string, show?: string | null, episode?: number | null }} o
 * @returns {{ title: string, message: string }}
 */
export function droppedNotice ({ site, type, show = null, episode = null }) {
  const title = String(show || '').trim() || 'A show on your list'
  const tried = 'Shiro tried for 7 days and stopped.'
  if (type === 'delete') return { title, message: `Removing it from your ${site} list did not go through. ${tried}` }
  if (type === 'entry' && Number.isFinite(Number(episode)) && episode != null) {
    return { title, message: `Episode ${Number(episode)} could not be saved to ${site}. ${tried} Set it again on the show's page.` }
  }
  return { title, message: `A change you made offline could not be saved to ${site}. ${tried}` }
}

/**
 * The line for a status chosen offline that was not sent: the list had moved past the episode it was made at.
 * @param {{ site: 'AniList' | 'MyAnimeList', show?: string | null, status?: string | null }} o
 * @returns {{ title: string, message: string }}
 */
export function outdatedNotice ({ site, show = null, status = null }) {
  const title = String(show || '').trim() || 'A show on your list'
  const change = listStatusName(status) ? `Your change to ${listStatusName(status)}` : 'A change you made offline'
  return { title, message: `${change} was not saved: your ${site} list was already further on. If you still want it, set it again on the show's page.` }
}
