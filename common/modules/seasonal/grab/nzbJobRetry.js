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
