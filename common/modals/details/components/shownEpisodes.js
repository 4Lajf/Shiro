/**
 * Which rows of a show page's episode column are shown, and what is known of each: a show still coming out lists what is out and the next
 * one, never pages of episodes to come. Pure. Selftest: common/modules/anime/episodeRowAnswers.selftest.mjs.
 */

const timeOf = (date) => (date ? new Date(date).getTime() : NaN)

/** How many episodes AniList says are out, by the next one's air time: what is stored can be from before it aired. Null: it names no next one. */
export function outByNext (media, now = Date.now()) {
  const next = media?.nextAiringEpisode
  if (!(Number(next?.episode) > 0)) return null
  return Number(next.airingAt) * 1000 <= now ? Number(next.episode) : Number(next.episode) - 1
}

/**
 * The page of the column that holds the episode after the `progress` the viewer's list counts, which has an episode 0 as its first
 * (anime/nextEpisode.js). The first page when no row is that episode.
 * @param {{ episode: number, zeroEpisode?: any }[]} rows in the order shown @param {number} progress @param {number} size rows on a page
 */
export const pageOfNext = (rows, progress, size) =>
  Math.floor(Math.max(0, rows.findIndex(({ episode, zeroEpisode }) => episode + (zeroEpisode ? 1 : 0) === progress + 1)) / size)

/**
 * A row without a date says nothing by itself. It is out when a later one is, when the viewer watched it, or when AniList's next episode
 * comes after it. With none of these it is 'unknown' and can still be picked: dropped for want of a date, it was nowhere to be found.
 * @template {{ airdate?: any }} T
 * @param {any} media @param {T[]} episodes oldest first @param {{ progress?: number, now?: number }} [o] `progress`: how many the viewer's list counts
 * @returns {{ rows: T[], stateOf: (row: T) => 'out' | 'ahead' | 'unknown' }}
 */
export function shownEpisodes (media, episodes, { progress = 0, now = Date.now() } = {}) {
  const all = episodes || []
  if (media?.status === 'FINISHED') return { rows: all, stateOf: () => 'out' }
  const isToCome = media?.status === 'NOT_YET_RELEASED'
  const byNext = outByNext(media, now)
  let out = Math.max(all.reduce((count, row, i) => (timeOf(row.airdate) <= now ? i + 1 : count), 0), Number(progress) || 0, byNext || 0)
  if (!isToCome && !out && !(timeOf(all[0]?.airdate) > now)) out = 1 // it is airing: its first episode is out
  const isDated = byNext != null || all.some((row) => row.airdate)
  let end = isToCome || isDated ? out + 1 : all.length
  // Episodes that come out together are shown together.
  while (!isToCome && end < all.length && all[end].airdate && all[end].airdate === all[end - 1].airdate) end++
  const states = new Map(all.map((row, i) => [row, timeOf(row.airdate) > now ? 'ahead' : i < out ? 'out' : isToCome || byNext != null ? 'ahead' : 'unknown']))
  return { rows: all.slice(0, end), stateOf: (row) => states.get(row) || 'unknown' }
}
