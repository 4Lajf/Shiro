/**
 * What the row of a download that holds several episodes says about what is downloaded (owner 2026-08-10: "user can think we
 * are downloading the whole batch while we not so we should indicate that somehow in the title and show the size per episode
 * with (~) for estimated episode batch sizes"). In words, in the row itself, beside the size of that one episode.
 *
 * What is true: a download asked for an episode takes only that episode's file (torrentSelection.js `wantedFiles`); a play takes
 * only the file being watched while "Streamed Download" is on (the default), and every episode when it is off.
 * Pure: the caller hands in the episode and that setting.
 */

/**
 * @param {{ episode?: number | string | null, streamed?: boolean }} [o] `episode`: the one the window is open for; `streamed`:
 *   the "Streamed Download" setting
 * @returns {string} no full stop: the row adds what follows (the size)
 */
export function packOnlyLine ({ episode = null, streamed = true } = {}) {
  const n = episode == null || episode === '' ? NaN : Number(episode)
  const which = Number.isFinite(n) && n >= 0 ? `episode ${n}` : 'this episode'
  return streamed ? `Only ${which} is downloaded` : `Download takes only ${which}, Play takes all of them`
}

/** Before the size of a pack whose per-episode size cannot be worked out: the size shown is the whole download's. */
export const PACK_WHOLE_SIZE = 'All episodes together:'
