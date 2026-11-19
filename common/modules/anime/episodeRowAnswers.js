/**
 * One promise per episode row of a show page's episode column: the row's title, its MyAnimeList mark, its dub date and the dub
 * date of the row it is compared with (the one before it, or after it in reverse order).
 *
 * The column grows by 15 rows every 0.1 s until it can scroll. Each row's `{#await}` used to make a new `Promise.all` every time it
 * grew, so every row already there went back to its waiting state (15 placeholder cards each) and came back one turn later: for a
 * show of 1181 episodes whose rows are mostly hidden (One Piece, signed out, without ani.zip's air dates) the column grew 79 times
 * and redrew up to 1181 rows each time, and its first rows came after 11-17 s (p7-7-15). Kept per row, the same promise comes back
 * while that row and its neighbour's dub date stay the same, so a row is redrawn only when one of them changes.
 */
export function createRowAnswers () {
  /** @type {WeakMap<object, { neighbourDub: unknown, answers: Promise<unknown[]> }>} */
  const kept = new WeakMap()
  /**
   * @param {{ title?: unknown, filler?: unknown, dubAiring?: unknown }} row
   * @param {{ dubAiring?: unknown } | undefined} neighbour
   */
  return function rowAnswers (row, neighbour) {
    const neighbourDub = neighbour?.dubAiring
    const was = kept.get(row)
    if (was && was.neighbourDub === neighbourDub) return was.answers
    const answers = Promise.all([row.title, row.filler, row.dubAiring, neighbourDub])
    kept.set(row, { neighbourDub, answers })
    return answers
  }
}
