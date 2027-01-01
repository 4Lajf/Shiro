/**
 * The orders of a MyAnimeList-shaped list (`[{ node: { num_episodes, my_list_status } }]`) that no site sorts for the app:
 * MyAnimeList has no order by start date, finish date or progress, and the list kept on this device has no site at all.
 * A show with no date or score goes last.
 *
 * Pure: no imports, no app state.
 */

const time = (date) => Date.parse(date) || 0

/** Smaller first: the fewest episodes left, then those of unknown length by episodes watched, then those not started. */
function progressRank ({ node }) {
  const watched = node.my_list_status.num_episodes_watched ?? 0
  if (watched === 0) return Infinity
  if ((node.num_episodes ?? 0) === 0) return -watched
  const distance = node.num_episodes - watched
  return distance <= 0 ? -Infinity : distance + watched / 100_000
}

const ORDERS = {
  list_start_date_nan: (a, b) => time(b.node.my_list_status.start_date) - time(a.node.my_list_status.start_date),
  list_finish_date_nan: (a, b) => time(b.node.my_list_status.finish_date) - time(a.node.my_list_status.finish_date),
  list_progress_nan: (a, b) => {
    const [first, second] = [progressRank(a), progressRank(b)]
    return first === second ? 0 : first - second // two infinities have no difference
  },
  list_score: (a, b) => (b.node.my_list_status.score || 0) - (a.node.my_list_status.score || 0)
}

/** @template {any[]} T @param {T} list @param {string} [sort] an order not known here leaves the list as it is @returns {T} */
export function sortMalList (list, sort) {
  return ORDERS[sort] ? list.sort(ORDERS[sort]) : list
}
