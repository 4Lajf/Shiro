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
import { pendingDecisions, pruneDismissed, decisionKey } from './pendingDecisions.js'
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

/**
 * When the episode this row is about aired.
 *
 * Three sources, in the order they are trustworthy — and the fallbacks are about *media*
 * rather than about the ledger, which is why they live here and not in the rule:
 *
 * 1. **The AniList schedule node** for that episode. The real answer when there is one.
 * 2. **The epoch, for a show that is not airing.** A 2011 back-catalogue episode has an
 *    airing time years in the past, so its first miss is a decision immediately. That falls
 *    out of using one clock rather than two, and it is the behaviour we want: nothing is
 *    going to release later for a show that finished fifteen years ago.
 * 3. **The ledger row's own timestamp**, when the show is still airing but the schedule is
 *    not in cache. The lean bulk list query carries no `airingSchedule`, so this is common
 *    rather than exotic — and waiting a day from the attempt is the safe direction to be
 *    wrong in. The alternative, firing at once, asks the user to intervene before the sweep
 *    that would have succeeded has run twice.
 *
 * @param {import('./types.js').GrabEvent} ev
 * @param {Record<string, any>} media
 */
function airedAtFor (ev, media) {
  const show = media?.[ev.anilistId]
  for (const node of show?.airingSchedule?.nodes || []) {
    if (Number(node?.episode) !== Number(ev.episode)) continue
    const at = Number(node?.airingAt) * 1000
    if (Number.isFinite(at) && at > 0) return at
  }
  const status = String(show?.status || '')
  if (status && status !== 'RELEASING' && status !== 'NOT_YET_RELEASED') return 0
  return Number(ev.updatedAt) || 0
}

function recompute () {
  const queue = grabQueue.value || []
  const media = mediaCache?.value || {}
  decisionQueue.value = pendingDecisions(queue, {
    now: Date.now(),
    airedAt: (ev) => airedAtFor(ev, media),
    dismissed: dismissedDecisions.value
  })
}

/**
 * Wave one decision away. It comes back only if the episode misses again after being grabbed
 * or dropped — see `pruneDismissed`, which is what stops a dismissal outliving its row.
 * @param {number} anilistId
 * @param {number} episode
 */
export function dismissDecision (anilistId, episode) {
  const key = decisionKey(anilistId, episode)
  const next = Array.from(new Set([...dismissedDecisions.value, key]))
  dismissedDecisions.value = next
  writeDismissed(next)
  recompute()
}

/** Forget every dismissal — the "show them all again" escape hatch. */
export function restoreDismissed () {
  dismissedDecisions.value = []
  writeDismissed([])
  recompute()
}

let unsubs = []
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
  unsubs = [
    grabQueue.subscribe(($queue) => {
      // A dismissal is only meaningful while its row is still a miss. Once the episode is
      // grabbed or drops out of the ledger, keeping the key would silence a *future* miss of
      // the same episode — the one case where the user would genuinely want asking again.
      const current = dismissedDecisions.value
      if (current.length) {
        const kept = pruneDismissed(current, $queue)
        if (kept.length !== current.length) {
          debug(`pruned ${current.length - kept.length} stale dismissals`)
          dismissedDecisions.value = kept
          writeDismissed(kept)
        }
      }
      recompute()
    })
  ]
  if (mediaCache?.subscribe) unsubs.push(mediaCache.subscribe(recompute))
  const tick = setInterval(recompute, CLOCK_TICK_MS)
  tick.unref?.()
  unsubs.push(() => clearInterval(tick))
  recompute()
}

export function stopDecisionQueue () {
  for (const u of unsubs) {
    try { u() } catch (_) {}
  }
  unsubs = []
  started = false
}
