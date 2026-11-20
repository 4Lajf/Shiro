/**
 * How fast a show page's episode column fills (p7-7-15, One Piece: 1181 episodes, signed out).
 *
 * Measured on 20 Nov (looks/p7-7-15-long-show-episodes-fast, timing-app65-instr1/2.json): the list waited about 3 s for MyAnimeList's
 * episode rows (one title wait per row, each up to MAL_WAIT_MS), then the column grew 15 rows every 0.1 s through about 1120 rows
 * that are not shown (a row shows only once the one before it has an air date), about 7 s more, before a shown row came.
 */

/**
 * The row's MyAnimeList answer if it is already in, else null at once: the first build of the list does not wait for it.
 * @template T
 * @param {Promise<T> | T} answer
 * @returns {Promise<T | null>}
 */
export function answerInHand (answer) {
  const now = {}
  return Promise.race([answer, Promise.resolve(now)]).then((value) => (value === now ? null : value), () => null)
}

/**
 * How many rows the column adds while it cannot scroll yet: as many as it shows already (at least `step`), so rows that are not
 * shown are passed in a few steps instead of `step` at a time.
 * @param {number} shown
 * @param {number} step
 */
export function rowsToAdd (shown, step) {
  return Math.max(step, shown)
}
