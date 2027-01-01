/**
 * The pending-decision queue, as the app sees it.
 *
 * `pendingDecisions.js` holds the rule; this holds the clock inputs, the dismissal set and the
 * store the banner subscribes to. Split that way because the rule is the part with edge cases
 * worth testing and this is the part that needs a browser.
 */
import { writable } from 'simple-store-svelte'
import { cache, caches, mediaCache } from '@/modules/cache.js'
import { grabQueue } from './client.js'
import { pendingDecisions, pruneDismissed, decisionKey, decisionClock, decisionResolved } from './pendingDecisions.js'
import { hasEpisodeLocally } from './localDisk.js'
import { seedingTorrents, stagingTorrents, completedTorrents, loadedTorrent } from '@/modules/torrent.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:decisions')

const DISMISSED_KEY = 'grabDecisionsDismissed'

/**
 * How often the queue is recomputed with nothing else having changed.
 *
 * The 24-hour threshold is the only input that moves on its own, so without a tick an episode
 * crossing it would not appear until the ledger happened to change — which, for a show whose
 * sweep has already given up on it, could be never.
 */
const CLOCK_TICK_MS = 60_000

/** @type {import('simple-store-svelte').Writable<string[]>} */
export const dismissedDecisions = writable([])

/**
 * Decisions waiting on the user, oldest first.
 * @type {import('simple-store-svelte').Writable<import('./pendingDecisions.js').PendingDecision[]>}
 */
export const decisionQueue = writable([])

function readDismissed () {
  try {
    const stored = cache.getEntry(caches.GENERAL, DISMISSED_KEY)
    return Array.isArray(stored) ? stored.filter((k) => typeof k === 'string') : []
  } catch (e) {
    debug('failed reading dismissals', e)
    return []
  }
}

function writeDismissed (keys) {
  try {
    cache.setEntry(caches.GENERAL, DISMISSED_KEY, keys)
  } catch (e) {
    debug('failed writing dismissals', e)
  }
}

let recomputeScheduled = false

function sameDecisions (a, b) {
  if (a === b) return true
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (x === y) continue
    if (
      !x || !y ||
      x.key !== y.key ||
      x.reason !== y.reason ||
      x.anilistId !== y.anilistId ||
      x.episode !== y.episode ||
      x.title !== y.title ||
      x.cover !== y.cover ||
      x.since !== y.since ||
      x.event !== y.event
    ) return false
  }
  return true
}

function recompute () {
  recomputeScheduled = false
  const queue = grabQueue.value || []
  if (!queue.length) {
    if (decisionQueue.value?.length) decisionQueue.value = []
    return
  }
  const media = mediaCache?.value || {}
  const next = pendingDecisions(queue, {
    now: Date.now(),
    // The AniList airing time, else the first attempt (`decisionClock`). Not the row's `updatedAt`: every sweep rewrites it, so a
    // still-airing show without a cached schedule node would push its own decision a day further out on every poll.
    airedAt: (ev) => decisionClock(ev, media?.[ev.anilistId]),
    dismissed: dismissedDecisions.value,
    resolved: (ev) => decisionResolved(ev, media?.[ev.anilistId], { hasLocal: hasEpisodeLocally })
  })
  if (!sameDecisions(decisionQueue.value, next)) {
    decisionQueue.value = next
  }
}

function scheduleRecompute () {
  if (recomputeScheduled) return
  recomputeScheduled = true
  queueMicrotask(recompute)
}

/**
 * Wave one decision away. It comes back only if the episode misses again after being grabbed
 * or dropped — see `pruneDismissed`, which is what stops a dismissal outliving its row.
 * @param {number} anilistId
 * @param {number} episode
 * @param {string} reason the problem the notice was about (`PendingDecision.reason`): a different one later is shown again
 */
export function dismissDecision (anilistId, episode, reason) {
  const key = decisionKey(anilistId, episode, reason)
  const next = Array.from(new Set([...dismissedDecisions.value, key]))
  dismissedDecisions.value = next
  writeDismissed(next)
  recompute()
}

/**
 * Dismiss every pending decision currently in the queue in a single write.
 */
export function dismissAllDecisions () {
  const current = decisionQueue.value || []
  if (!current.length) return
  const keys = current.map((d) => d.key || decisionKey(d.anilistId, d.episode, d.reason))
  const next = Array.from(new Set([...dismissedDecisions.value, ...keys]))
  dismissedDecisions.value = next
  writeDismissed(next)
  recompute()
}

let started = false

/**
 * Start deriving the queue. Idempotent.
 *
 * Started from the banner rather than at import: `mediaCache` is assigned while the cache
 * database opens, so a module-level derivation would capture it before it exists.
 */
export function startDecisionQueue () {
  if (started) return
  started = true
  dismissedDecisions.value = readDismissed()
  // The record is read after this starts, and one that cannot be read comes as an empty list too: an empty list says nothing of the
  // dismissals until rows were seen. (Before, every start forgot them all.)
  let sawRows = false
  grabQueue.subscribe(($queue) => {
    // A dismissal is only meaningful while its row is still a miss. Once the episode is
    // grabbed or drops out of the ledger, keeping the key would silence a *future* miss of
    // the same episode — the one case where the user would genuinely want asking again.
    const current = dismissedDecisions.value
    if ($queue?.length) sawRows = true
    if (current.length && sawRows) {
      const kept = pruneDismissed(current, $queue)
      if (kept.length !== current.length) {
        debug(`pruned ${current.length - kept.length} stale dismissals`)
        dismissedDecisions.value = kept
        writeDismissed(kept)
      }
    }
    recompute()
  })
  if (mediaCache?.subscribe) mediaCache.subscribe(scheduleRecompute)
  // A download that lands, or one removed, settles or reopens a decision.
  for (const store of [seedingTorrents, stagingTorrents, completedTorrents, loadedTorrent]) store.subscribe(scheduleRecompute)
  const tick = setInterval(recompute, CLOCK_TICK_MS)
  tick.unref?.()
  recompute()
}
