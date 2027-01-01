/**
 * Which episode airs next, from a show's AniList air times. Pure (no stores), so the plain-Node selftest covers it; anime.js keeps
 * its `nextAiring`, `lastAired` and `episode` exports and calls these.
 *
 * Air times are unix seconds, or milliseconds for the dub schedule (`hideSubs`).
 */

/** @param {any} node @param {boolean} [ms] */
const timeOf = (node, ms) => new Date(ms ? node.airingAt : node.airingAt * 1000)

/**
 * The earliest listed air time still ahead, or undefined.
 * @param {Array<{ episode: number, airingAt: number }> | null | undefined} nodes
 * @param {{ hideSubs?: boolean }} [variables]
 * @param {Date} [now]
 */
export function nextAiring (nodes, variables, now = new Date()) {
  return nodes?.filter(node => timeOf(node, variables?.hideSubs) > now)?.sort((a, b) => a.airingAt - b.airingAt)?.shift()
}

/**
 * The latest listed air time already past (the higher episode on a tie), or undefined.
 * @param {Array<{ episode: number, airingAt: number }> | null | undefined} nodes
 * @param {{ hideSubs?: boolean }} [variables]
 * @param {Date} [now]
 */
export function lastAired (nodes, variables, now = new Date()) {
  return nodes?.filter(node => timeOf(node, variables?.hideSubs) < now)?.sort((a, b) => {
    const timeDiff = b.airingAt - a.airingAt
    if (timeDiff !== 0) return timeDiff
    return (b.episode || 0) - (a.episode || 0)
  })?.shift()
}

/**
 * AniList's start date as a day (its months count from 1, a Date's from 0); one without a day is the month's first.
 * @param {{ year: number, month: number, day?: number | null }} date
 */
export const startDay = (date) => new Date(date.year, date.month - 1, date.day || 1)

/**
 * A label's "{suffix}" filled in for the time left until the episode airs (seconds; zero or less: it has aired). One wording
 * wherever the app counts down to an episode (owner 2026-11-11: "Episode 5 airs in DD:HH:MM", the date as the hover text):
 * "Episode 5 airs in" + the countdown; once it has aired "Episode 5 came out" + how long + "ago" (the caller adds "ago" to the time).
 * @param {string} label "Episode 5 {suffix}" @param {number} airingInSeconds
 */
export function airingLabel (label, airingInSeconds) {
  return String(label ?? '').replace('{suffix}', airingInSeconds <= 0 ? 'came out' : 'airs in')
}

/**
 * The "Episode N {suffix}" / "Episode N ~ M {suffix}" label for a show's next air time (two or more listed times).
 * When none of the listed times is ahead — AniList lists at most 50, so a long runner's are all past, and airingAt() reaches here
 * through the show's own next episode (945f0761) — it is the show's next episode, else the last aired one. Reading the air time of
 * that missing node threw, and the whole Seasonal home showed "Couldn't load your anime list" (2026-11-10).
 *
 * @param {{ nodes: Array<{ episode: number, airingAt: number }>, nextAiringEpisode?: { episode?: number } | null, hideSubs?: boolean, now?: Date }} input
 */
export function nextEpisodeLabel ({ nodes, nextAiringEpisode = null, hideSubs = false, now = new Date() }) {
  const variables = { hideSubs }
  const first = nextAiring(nodes, variables, now)
  if (!first) {
    const known = (!hideSubs && nextAiringEpisode?.episode) || lastAired(nodes, variables, now)?.episode || nodes[nodes.length - 1]?.episode
    return `Episode ${known ?? 1} {suffix}`
  }
  const at = timeOf(first, hideSubs).getTime()
  const lastEpisode = Math.max(...nodes.filter(node => timeOf(node, hideSubs).getTime() === at).map(node => node.episode))
  return `Episode ${first.episode === lastEpisode ? `${first.episode}` : `${first.episode} ~ ${lastEpisode}`} {suffix}`
}
