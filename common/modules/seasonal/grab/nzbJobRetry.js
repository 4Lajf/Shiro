/**
 * A Usenet post AutoGrab handed to the viewer's download program (SABnzbd / NZBGet), afterwards (pure).
 *
 * The hand-off keeps the program's job number on the episode's record. Each check asks the program once how that job ended, so
 * the answer is found after a restart too. While the job runs, and once it finished, the episode stays taken and nothing is
 * handed over again. When the program says the job failed, the post is remembered as failed for this viewer and the episode is
 * picked again without it: the server's best torrent, or the wait for another copy (client.js `processTargetBody`).
 */

import { usenetAppSignIn } from './usenetAppSignIn.js'

/** The most failed posts remembered for one episode (the newest are kept). */
export const MAX_FAILED_POSTS = 20

/**
 * A served post's name on the record: `nzb:<site>:<id>`, the `guid` every Usenet row carries (releaseIndexSearch.js,
 * servedDelivery.js `itemOfRankRow`). '' for anything else.
 * @param {{ guid?: string } | null | undefined} item
 */
export function postOf (item) {
  const guid = typeof item?.guid === 'string' ? item.guid : ''
  return guid.startsWith('nzb:') ? guid : ''
}

/**
 * What the episode's record keeps of a hand-off, or null when the program gave no job number back (nothing to ask about later).
 * @param {{ client?: string, id?: string, post?: string }} o
 * @returns {{ client: string, id: string, post: string } | null}
 */
export function nzbJobOf ({ client, id, post } = {}) {
  const job = String(id || '').trim()
  return job ? { client: client || 'sabnzbd', id: job, post: String(post || '') } : null
}

/** The posts that failed for this episode, from its record's flags. @param {{ nzbFailed?: unknown } | null | undefined} flags @returns {string[]} */
export function failedPostsOf (flags) {
  return Array.isArray(flags?.nzbFailed) ? flags.nzbFailed.filter((post) => typeof post === 'string' && post.startsWith('nzb:')) : []
}

/** The list with one more failed post, newest last, without repeats. @param {string[]} list @param {string} post @returns {string[]} */
export function withFailedPost (list, post) {
  const kept = (list || []).filter((p) => p !== post)
  return (post ? [...kept, post] : kept).slice(-MAX_FAILED_POSTS)
}

/** So long a post its site did not give is left out for the episode; then it is asked for again. A retry by hand asks at once. */
export const ASIDE_MS = 6 * 60 * 60_000
/** At so many checks the site must fail to give a post before it is left out; one that the site says is gone is at the first. */
const MOST_SITE_FAILURES = 3
/** Failures closer together than this are one: a list is checked every few minutes, and a site can be down for some. */
const SAME_FAILURE_MS = 30 * 60_000
/** A failure this old says nothing together with a new one. */
const OLD_FAILURE_MS = 48 * 60 * 60_000

/**
 * The record's note of posts their site did not give (`nzbAside`), with one more failure. A site that is down or answers with something
 * else says nothing of the post at first; the same at several checks, and another copy gets its turn.
 * @param {Record<string, { at: number, times: number }> | null | undefined} aside @param {string} post @param {{ isGone?: boolean, now?: number }} [o]
 * @returns {Record<string, { at: number, times: number }>}
 */
export function withPostAside (aside, post, { isGone = false, now = Date.now() } = {}) {
  const kept = Object.fromEntries(Object.entries(aside || {}).filter(([, one]) => now - (Number(one?.at) || 0) < OLD_FAILURE_MS))
  if (!post) return kept
  const { at = 0, times = 0 } = kept[post] || {}
  const isSame = times > 0 && now - at < SAME_FAILURE_MS
  const { [post]: _before, ...others } = kept
  const next = [...Object.entries(others), [post, { at: isSame && !isGone ? at : now, times: isGone ? MOST_SITE_FAILURES : isSame ? times : times + 1 }]]
  return Object.fromEntries(next.slice(-MAX_FAILED_POSTS))
}

/** The posts left out now. @param {{ nzbAside?: any } | null | undefined} flags @param {number} [now] @returns {string[]} */
export const postsAside = (flags, now = Date.now()) => Object.entries(flags?.nzbAside || {})
  .filter(([, one]) => Number(one?.times) >= MOST_SITE_FAILURES && now - (Number(one?.at) || 0) < ASIDE_MS).map(([post]) => post)

/** The most jobs asked about in one check: one request each to the viewer's own Usenet app. The oldest go first. */
export const MOST_JOBS_ASKED = 20

/**
 * The episodes whose job is still with the Usenet app, to ask about at a check: those handed over with a job number and not
 * yet known to have ended, the longest-waiting first, at most `MOST_JOBS_ASKED`. With more than that open, each check takes
 * the next ones: asking moves a record's time forward only when its state changes, so `skip` (the ones a check already
 * asked) keeps one check from asking twice.
 * @param {Array<{ anilistId?: number, episode?: number, status?: string, nzbJob?: { id?: string, ended?: string } | null, updatedAt?: number }>} queue the episodes' records
 * @param {{ most?: number }} [o]
 * @returns {Array<any>}
 */
export function handedOverJobs (queue, { most = MOST_JOBS_ASKED } = {}) {
  return (Array.isArray(queue) ? queue : [])
    .filter((row) => row?.status === 'queued_nzb' && row.anilistId != null && row.episode != null && String(row.nzbJob?.id || '').trim() && row.nzbJob.ended !== 'done')
    .sort((a, b) => (Number(a.updatedAt) || 0) - (Number(b.updatedAt) || 0))
    .slice(0, Math.max(0, most))
}

/**
 * How the job a record holds stands now.
 * - `running`: no answer yet. Also when there is nothing to ask (no job number), when the program does not answer, and when the
 *   viewer has since set up another program than the one that took the job: the episode stays taken, as before.
 * - `done`: the program finished it.
 * - `failed`: the program says it failed (articles missing, a repair or an unpack that did not work).
 * @param {{ job: { client?: string, id?: string, ended?: string } | null | undefined, usenet: any,
 *   ask: (opts: { client: string, url: string, apiKey?: string, username?: string, password?: string, id: string }) => Promise<{ ok: boolean } | null> }} o
 *   `usenet`: `settings.seasonal.usenet`; `ask`: the main process's one history request (`SEASONAL.nzbJobOutcome`)
 * @returns {Promise<'running' | 'done' | 'failed'>}
 */
export async function nzbJobState ({ job, usenet, ask }) {
  if (job?.ended === 'done') return 'done'
  if (!job?.id) return 'running'
  const client = usenet?.client || 'sabnzbd'
  const url = String(usenet?.clientUrl || '').trim()
  if (!url || client !== (job.client || 'sabnzbd')) return 'running'
  let outcome = null
  try {
    outcome = await ask({ ...usenetAppSignIn(usenet), client, url, id: String(job.id) })
  } catch (_) {
    outcome = null
  }
  if (!outcome || typeof outcome !== 'object') return 'running'
  return outcome.ok ? 'done' : 'failed'
}
