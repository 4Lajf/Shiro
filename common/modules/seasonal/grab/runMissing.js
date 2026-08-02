/**
 * Sequencing for a multi-episode download.
 *
 * Kept free of imports so the plain-Node selftest can cover it — `client.js`, where it is
 * used, reaches Svelte components and cannot be loaded outside the app. Same split as
 * `library/actions.js`.
 */

/**
 * Aired episodes the user does not have yet, oldest first.
 *
 * @param {number} progress last watched episode
 * @param {number} latestAired newest episode that has aired
 * @param {number} [max] ceiling, so a long back catalogue cannot queue hundreds of searches
 * @returns {number[]}
 */
export function missingEpisodeList (progress, latestAired, max = 8) {
  const start = Math.max(1, Number(progress) + 1)
  const end = Math.max(start, Number(latestAired) || start)
  const cap = Math.max(0, Number(max) || 0)
  /** @type {number[]} */
  const eps = []
  for (let ep = start; ep <= end && eps.length < cap; ep++) eps.push(ep)
  return eps
}

/**
 * Grab a run of episodes, holding them to one release group.
 *
 * Downloading a season one episode at a time picks each independently, so a run can end up
 * a patchwork of groups with mismatched subtitle styling, naming and timing — the exact
 * thing a user avoids by asking for the whole set at once. The first episode is chosen on
 * merit; whatever group it settles on is then preferred for the rest.
 *
 * The lock is a *preference*, not a filter. It is handed to the ranking, which still falls
 * through to other groups when the locked one never released a given episode — a hole in
 * the middle of a season would be worse than a mismatched episode.
 *
 * Episodes run in sequence rather than in parallel, because the lock is only knowable once
 * the first has finished.
 *
 * @param {number[]} episodes
 * @param {(episode: number, ctx: { preferredGroup: string, index: number }) => Promise<{ group?: string } | null>} grabOne
 * @returns {Promise<{ results: any[], group: string }>}
 */
export async function runMissingSequence (episodes, grabOne) {
  /** @type {any[]} */
  const results = []
  let group = ''
  const list = Array.isArray(episodes) ? episodes : []
  for (let index = 0; index < list.length; index++) {
    const res = await grabOne(list[index], { preferredGroup: group, index })
    results.push(res)
    // Only the first success sets the lock. Letting a later episode re-set it would let one
    // episode the preferred group happened to skip redirect the whole rest of the run.
    if (!group && res?.group) group = String(res.group)
  }
  return { results, group }
}
