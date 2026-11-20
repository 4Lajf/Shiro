/**
 * How fast a show page's episode column fills (p7-7-15, One Piece: 1181 episodes, signed out).
 *
 * Measured on 20 Nov (looks/p7-7-15-long-show-episodes-fast, timing-app65-instr1/2.json): the list waited about 3 s for MyAnimeList's
 * episode rows (one title wait per row, each up to MAL_WAIT_MS), then the column grew 15 rows every 0.1 s through about 1120 rows
 * that are not shown (a row shows only once the one before it has an air date), about 7 s more, before a shown row came. With the
 * title wait gone (timing-app65-final1/2-3.json) each row still waited for its MyAnimeList mark before it was drawn, so the first
 * build takes the marks already in as well, and is built again once the rest came.
 */

/**
 * Whether an answer is already in, at once: `{ done: true, value }` when it is (a failed one counts as in, with null), else
 * `{ done: false, value: null }`. The first build of the list does not wait for MyAnimeList's rows.
 * @template T
 * @param {Promise<T> | T} answer
 * @returns {Promise<{ done: boolean, value: T | null }>}
 */
export function answerNow (answer) {
  const coming = {}
  return Promise.race([answer, Promise.resolve(coming)]).then(
    (value) => (value === coming ? { done: false, value: null } : { done: true, value }),
    () => ({ done: true, value: null })
  )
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
