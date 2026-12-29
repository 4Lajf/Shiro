/**
 * What Home says after "Download missing episodes" was pressed (pure). Before 2026-11-12 the press said nothing, and looked only
 * at shows airing today (half-built audit HB06): pressed on a Monday for a show that aired on Saturday, nothing happened and
 * nothing was said.
 *
 * @param {{ ok?: boolean, reason?: string, error?: string, enqueued?: number, matched?: number, searched?: number, skipped?: number } | null | undefined} result
 *   what the check returned (client.js `checkMissingNow`)
 * @param {{ limit?: number }} [o] `limit`: how many downloads one press may start (client.js MAX_ENQUEUES_PER_SWEEP)
 * @returns {{ kind: 'success' | 'message' | 'error', text: string }}
 */
export function missingCheckWords (result, { limit = 8 } = {}) {
  if (!result || result.ok !== true) {
    if (result?.reason === 'unauthorized') return { kind: 'message', text: 'Sign in to your list first: Shiro reads from it which episodes you have not watched.' }
    return { kind: 'error', text: 'Shiro could not check for missing episodes. Try again in a moment.' }
  }
  if (result.cancelled) return { kind: 'message', text: 'No downloads started.' }
  const started = Number(result.enqueued) || 0
  if (started > 0) {
    const count = `${started} episode${started === 1 ? '' : 's'}`
    // One press starts at most `limit` downloads: say that there may be more.
    return { kind: 'success', text: started >= limit ? `Downloading ${count}. Press again for more.` : `Downloading ${count}.` }
  }
  const checked = (Number(result.searched) || 0) + (Number(result.matched) || 0) + (Number(result.skipped) || 0)
  if (!checked) return { kind: 'message', text: 'No show on your list has an episode waiting.' }
  // Checked and nothing started: each show's card carries its own reason (not out yet, already downloading, nothing found).
  return { kind: 'message', text: "Nothing new to download right now. Each show's card says why." }
}
