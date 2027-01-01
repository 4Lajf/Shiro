/**
 * The player's episode list and the rating after the last episode, for a show with an episode 0 (modules/anime/nextEpisode.js): the
 * list shows the show's own numbers (0 first), AniList counts episode 0 as its first.
 */

/** An episode as AniList counts it. @param {unknown} episode the show's own number @param {unknown} hasZero the show has an episode 0 */
export const countedEpisode = (episode, hasZero) => (Number(episode) || 0) + (hasZero ? 1 : 0)

/**
 * The numbers the episode list shows, in order.
 * @param {{ hasZero?: unknown, counts?: unknown[], own?: unknown[], most?: number }} o `counts`: how many episodes AniList says there
 *   are; `own`: episodes known by the show's own number (saved, playing)
 * @returns {number[]}
 */
export function drawerNumbers ({ hasZero = false, counts = [], own = [], most = 2000 } = {}) {
  const zero = hasZero ? 1 : 0
  const last = Math.min(Math.max(0, ...counts.map((count) => (Number(count) || 0) - zero), ...own.map((episode) => Number(episode) || 0)), most)
  const first = zero ? 0 : 1
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i)
}
