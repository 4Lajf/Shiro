/**
 * Episodes AutoGrab could not take, that are now the user's decision to make.
 *
 * AutoGrab never falls back: if the ladder yields nothing it may take, it takes nothing rather
 * than quietly downloading something the user did not ask for. The cost of that rule is that
 * pending decisions **accumulate** — a week away from the app on four airing shows is up to 28
 * of them — and a design that raises one notice per episode is unusable at that number. So the
 * queue is derived, counted, and shown once.
 *
 * This module is only the derivation. It takes the ledger and answers which rows are decisions
 * a person should be asked about *now*; the store around it supplies the clock inputs and the
 * dismissal set, and the banner renders the count.
 */

import { isWaitingForGroup } from './grabBadge.js'
import { fileEpisode, firstEpisode, listEpisode } from '../../anime/nextEpisode.js'

/** A miss becomes a decision 24 hours after the episode aired. */
export const DECISION_DELAY_MS = 24 * 60 * 60 * 1000

/**
 * Statuses that can be a pending decision.
 *
 * `skipped` is AutoGrab declining; `failed` is an attempt that did not land and stays
 * retriable. Everything else is in flight, finished, or a candidate — none of them are
 * waiting on a person.
 */
const DECIDABLE = new Set(['skipped', 'failed'])

/**
 * Stable identity for one decision, so dismissal is per episode rather than per show, and per problem: a notice waved away
 * for one reason does not hide a later, different problem with the same episode (owner 2026-11-11: nothing final in silence).
 * Without a reason it is the episode alone: the form dismissals were stored in before, which still stand for their row.
 * @param {number | string} anilistId
 * @param {number | string} episode
 * @param {string | null} [reason]
 */
export function decisionKey (anilistId, episode, reason = null) {
  return reason ? `${anilistId}:${episode}:${reason}` : `${anilistId}:${episode}`
}

/** The reason a row's notice is about. @param {any} ev */
const reasonOf = (ev) => String(ev?.reason || 'no_match')

/**
 * Whether this row is a hold that has not run out yet.
 *
 * `groupLadder` deliberately parks an episode while it waits for a group higher on the ladder,
 * and it already reports what it is waiting for and when the next rung opens. The banner is
 * for "this group is not coming", not "this group is late": firing during the wait would ask
 * the user to decide something the app is still working on, every poll, for every show.
 *
 * A hold with no stated end is not held forever. `heldForGroupDetail` states an end whenever the episode
 * has an airing clock; without one, the decision clock (`decisionClock`) decides.
 *
 * @param {import('./types.js').GrabEvent} ev
 * @param {number} now
 */
function stillHeld (ev, now) {
  // The same test the poster uses (grabBadge.js), so the banner and the poster agree on when a wait is over.
  return isWaitingForGroup(ev, now)
}

/**
 * When the clock for this row's decision started, in ms.
 *
 * The episode's AniList airing time when there is one: the schedule node for that episode,
 * else the airing time the sweep recorded on the row (`airedAt`, from the target it searched
 * with — the lean bulk list query carries no `airingSchedule`, so the cached media often has no
 * node). A show that is no longer airing is back-catalogue: its episodes aired long ago, so the
 * clock is the first attempt, giving the sweeps a day before the user is asked. The same holds
 * when no airing time is known at all.
 *
 * @param {import('./types.js').GrabEvent & { airedAt?: number, firstAttemptAt?: number }} ev
 * @param {{ status?: string, airingSchedule?: { nodes?: Array<{ episode?: number, airingAt?: number }> } } | null | undefined} show
 * @returns {number}
 */
export function decisionClock (ev, show) {
  const firstAttempt = Number(ev?.firstAttemptAt) || Number(ev?.updatedAt) || 0
  const status = String(show?.status || '')
  if (status && status !== 'RELEASING' && status !== 'NOT_YET_RELEASED') return firstAttempt
  for (const node of show?.airingSchedule?.nodes || []) {
    if (Number(node?.episode) !== listEpisode(ev?.episode, ev?.anilistId)) continue
    const at = Number(node?.airingAt) * 1000
    if (Number.isFinite(at) && at > 0) return at
  }
  const recorded = Number(ev?.airedAt)
  if (Number.isFinite(recorded) && recorded > 0) return recorded
  return firstAttempt
}

/** A miss nobody retried for this long is history, not a decision: AutoGrab rewrites the row of an episode it is still trying. */
export const DECISION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Whether a missed episode no longer needs the user: they watched it, they have it (a download in the app, `hasLocal`), or nothing
 * touched the row for `DECISION_MAX_AGE_MS`. Owner 2026-11-09 asked whether the poster's error "still applies": it showed episode
 * 2's miss from Nov 3 while that episode was seeding, and the banner counted misses from July.
 * @param {import('./types.js').GrabEvent & { updatedAt?: number }} ev
 * @param {{ mediaListEntry?: { progress?: number | null } | null } | null | undefined} show
 * @param {{ now?: number, hasLocal?: (anilistId: number, episode: number) => boolean }} [o]
 */
export function decisionResolved (ev, show, { now = Date.now(), hasLocal = () => false } = {}) {
  const episode = Number(ev?.episode)
  const watchedTo = fileEpisode(show?.mediaListEntry?.progress, ev?.anilistId)
  if (Number.isFinite(watchedTo) && Number.isFinite(episode) && episode >= firstEpisode(ev?.anilistId) && watchedTo >= episode) return true
  const touched = Number(ev?.updatedAt) || Number(ev?.firstAttemptAt) || 0
  if (touched > 0 && now - touched > DECISION_MAX_AGE_MS) return true
  try { return !!hasLocal(Number(ev?.anilistId), episode) } catch { return false }
}

/**
 * @typedef {object} PendingDecision
 * @property {string} key
 * @property {number} anilistId
 * @property {number} episode
 * @property {string} reason skip reason code — `reasons.js` turns it into words
 * @property {string} title
 * @property {string} cover
 * @property {number} since when the clock for this decision started (aired-at, in ms)
 * @property {import('./types.js').GrabEvent} event
 */

/**
 * The decisions waiting on the user, oldest first.
 *
 * @param {import('./types.js').GrabEvent[]} queue
 * @param {object} opts
 * @param {number} opts.now
 * @param {(ev: import('./types.js').GrabEvent) => number} opts.airedAt when the decision clock
 *   started, in ms — `decisionClock` with the row's cached media.
 * @param {Set<string> | string[]} [opts.dismissed] keys the user has already waved away
 * @param {(ev: import('./types.js').GrabEvent) => boolean} [opts.resolved] the miss no longer needs the user (`decisionResolved`)
 * @returns {PendingDecision[]}
 */
export function pendingDecisions (queue, opts) {
  const now = Number(opts?.now) || Date.now()
  const airedAt = typeof opts?.airedAt === 'function' ? opts.airedAt : () => 0
  const resolved = typeof opts?.resolved === 'function' ? opts.resolved : () => false
  const dismissed = opts?.dismissed instanceof Set
    ? opts.dismissed
    : new Set(Array.isArray(opts?.dismissed) ? opts.dismissed : [])

  /** @type {PendingDecision[]} */
  const out = []
  for (const ev of Array.isArray(queue) ? queue : []) {
    if (!ev || ev.anilistId == null || ev.episode == null) continue
    if (!DECIDABLE.has(ev.status)) continue
    // A paused download is a decision the user already made; so is turning the Shiro source off (AutoGrab cannot pick without it,
    // and the poster already says so).
    if (ev.reason === 'paused' || ev.reason === 'needs_shiro_source' || ev.reason === 'needs_download_folder') continue
    if (stillHeld(ev, now)) continue
    if (resolved(ev)) continue

    const key = decisionKey(ev.anilistId, ev.episode, reasonOf(ev))
    if (dismissed.has(key) || dismissed.has(decisionKey(ev.anilistId, ev.episode))) continue

    const since = Number(airedAt(ev))
    const clock = Number.isFinite(since) ? since : 0
    if (now - clock < DECISION_DELAY_MS) continue

    out.push({
      key,
      anilistId: Number(ev.anilistId),
      episode: Number(ev.episode),
      reason: reasonOf(ev),
      title: ev.displayTitle || '',
      cover: ev.cover || '',
      since: clock,
      event: ev
    })
  }
  // Oldest first: the episode that has been waiting longest is the one most likely to fall
  // off a tracker, and a list that reshuffles as new misses arrive is one nobody works through.
  out.sort((a, b) => a.since - b.since || a.anilistId - b.anilistId || a.episode - b.episode)
  return out
}

/**
 * Dismissals that no longer refer to anything, so the set does not grow forever.
 *
 * A dismissal is only meaningful while its row is still a miss. Once the episode is grabbed,
 * downloaded or dropped from the ledger, keeping the key would silence a *future* miss of the
 * same episode — the one case where the user would genuinely want asking again.
 *
 * @param {Set<string> | string[]} dismissed
 * @param {import('./types.js').GrabEvent[]} queue
 * @returns {string[]} the keys worth keeping
 */
export function pruneDismissed (dismissed, queue) {
  const live = new Set()
  for (const ev of Array.isArray(queue) ? queue : []) {
    if (!ev || ev.anilistId == null || ev.episode == null) continue
    if (!DECIDABLE.has(ev.status)) continue
    live.add(decisionKey(ev.anilistId, ev.episode))
    live.add(decisionKey(ev.anilistId, ev.episode, reasonOf(ev)))
  }
  const keys = dismissed instanceof Set ? [...dismissed] : (Array.isArray(dismissed) ? dismissed : [])
  return keys.filter((key) => live.has(key))
}
