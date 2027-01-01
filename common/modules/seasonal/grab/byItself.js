/**
 * What a show gets by itself, decided in ONE place (the coordinator on the owner's behalf, 2026-11-13: "one part decides what a
 * show gets by itself, in episode order, one episode per show per check; the other only reports to it").
 *
 * Until that day two parts each took an episode shortly after the app's start: the timed check (the first unwatched episode of
 * the shows airing today) and the "keep looking" read (the next episode the app did not have, of every show on Watching), and a
 * server notice took whichever episode it named. A viewer with nothing watched got episodes 1 and 2 of a show within 20 seconds.
 *
 * Now:
 * - the automatic check (client.js `runSweep`) is the one part that takes an episode by itself. For each show it looks at it takes
 *   the NEXT episode in order (`nextInOrder`): the first aired episode after the last watched one that the app does not have yet;
 * - one episode per show per check: a show that was given an episode gets no OTHER episode until the next timed check
 *   (`holds`). The episode it was given is still the check's to look after (a download that failed is replaced);
 * - the start's read and a server notice only REPORT a show (`report`): "something may be there for it". A reported show is
 *   looked at by the check: at once when it was given nothing lately, else at the next timed check. They name no episode;
 * - a show that was given an episode and has a later aired one stays reported, so it goes on at one episode per timed check
 *   until it has caught up.
 *
 * - an episode the check finds it must not take (deleted or removed by hand, so not wanted; or already claimed by a record older
 *   than the newest the page holds) is passed over (`passOver`): the next check gives the show its episode after it, instead of
 *   choosing the same one every time (open work 9.34).
 *
 * An episode the viewer asks for by hand (the menu, "Download when available", a downloads window opened on an episode with
 * nothing in it) is that one episode and is not decided here.
 *
 * Pure: the clock is given. The plain-Node selftest covers it (scripts/by-itself-selftest.mjs).
 */
import { fileEpisode, firstEpisode, listEpisode } from '../../anime/nextEpisode.js'

/**
 * The next episode a show gets by itself, the first aired one after the last watched that is not taken, or null. As the show numbers it;
 * `progress` and `latestAired` are AniList's counts (anime/nextEpisode.js).
 * @param {{ anilistId?: number, progress?: number, latestAired?: number, taken?: (anilistId: number, episode: number) => boolean, minEpisode?: number }} o
 *   `taken`: the app has the episode (downloading, downloaded, handed to Usenet) or the viewer removed it from what is waited for
 *   `minEpisode`: optional floor (heavy-backlog latest-only mode: older episodes below this are left for manual download)
 * @returns {number | null}
 */
export function nextInOrder ({ anilistId, progress = 0, latestAired = 0, taken = () => false, minEpisode = 1 } = {}) {
  const floor = Number(minEpisode) > 1 ? Math.floor(Number(minEpisode)) : firstEpisode(anilistId)
  const first = Math.max(floor, fileEpisode(Math.max(0, Math.floor(Number(progress) || 0)), anilistId) + 1)
  const last = fileEpisode(Math.floor(Number(latestAired) || 0), anilistId)
  for (let ep = first; ep <= last; ep++) if (!taken(Number(anilistId), ep)) return ep
  return null
}

/** How long after a show's end date its last episode is still taken by itself (R439). */
export const LAST_EPISODE_DAYS = 14

/**
 * Whether `episode` is the last episode of a show that turned finished lately (owner 2026-11-14, R439: "when the last episodes comes
 * out and the anime turns to FINISHED make sure to download the last episode too so you dont trip on the case of the last missing
 * episode"). Automatic downloads take only airing shows, and a show turns finished as its last episode airs, often before that
 * episode's release is out: without this its release notice found the show finished and the episode was never taken.
 * @param {{ status?: string, episodes?: number | null, endDate?: { year?: number | null, month?: number | null, day?: number | null } | null } | null | undefined} media
 * @param {number} episode
 * @param {number} [now]
 */
export function lastEpisodeOfJustFinished (media, episode, now = Date.now()) {
  if (media?.status !== 'FINISHED') return false
  const last = Number(media.episodes)
  if (!Number.isInteger(last) || last < 1 || listEpisode(episode, media.id) !== last) return false
  const { year, month, day } = media.endDate || {}
  if (!year || !month || !day) return false
  const ended = new Date(Number(year), Number(month) - 1, Number(day)).getTime()
  return now >= ended && now - ended < (LAST_EPISODE_DAYS + 1) * 24 * 60 * 60 * 1000
}

/**
 * The reported shows and when each was last given an episode.
 * @param {{ gapMs: number, now?: () => number }} o `gapMs`: how long after an episode a show is left alone (a little under the
 *   time between two timed checks, so each timed check may give one)
 */
export function createByItself ({ gapMs, now = Date.now }) {
  /** @type {Set<number>} */
  const reported = new Set()
  /** @type {Map<number, { at: number, episode: number | null }>} */
  const givenAt = new Map()
  const idOf = (anilistId) => Number(anilistId)
  /** Episodes a check found it must not take ("<id>:<episode>"), passed over by `nextInOrder` from then on. @type {Set<string>} */
  const skipped = new Set()
  const keyOf = (anilistId, episode) => `${idOf(anilistId)}:${Number(episode)}`
  const givenLately = (anilistId) => now() - (givenAt.get(idOf(anilistId))?.at ?? -Infinity) < gapMs
  return {
    /**
     * Something may be there for the show. 'now': the check may look at it at once; 'waits': it was given an episode lately and
     * is looked at by the next timed check; 'ignored': no show.
     * @param {number} anilistId @returns {'now' | 'waits' | 'ignored'}
     */
    report (anilistId) {
      const id = idOf(anilistId)
      if (!Number.isInteger(id) || id <= 0) return 'ignored'
      reported.add(id)
      return givenLately(id) ? 'waits' : 'now'
    },
    /** The reported shows a timed check looks at besides the day's own. @returns {number[]} */
    reported: () => [...reported],
    /** @param {number} anilistId */
    isReported: (anilistId) => reported.has(idOf(anilistId)),
    givenLately,
    /**
     * Whether the check leaves this episode of the show for the next timed check: the show was given ANOTHER episode lately.
     * @param {number} anilistId @param {number} episode
     */
    holds: (anilistId, episode) => givenLately(anilistId) && givenAt.get(idOf(anilistId))?.episode !== Number(episode),
    /**
     * A check looked at the show. `given`: it started a download of `episode` for it; `more`: a later aired episode is left. A
     * show that was given one and has more stays reported; any other is done until it is reported again.
     * @param {number} anilistId @param {{ given?: boolean, more?: boolean, episode?: number | null }} [o]
     */
    looked (anilistId, { given = false, more = false, episode = null } = {}) {
      const id = idOf(anilistId)
      if (given) givenAt.set(id, { at: now(), episode: episode == null ? null : Number(episode) })
      // A show whose episode was passed over in this look stays reported: the next check gives it the episode after.
      if ((given && more) || (!given && episode != null && skipped.has(keyOf(id, episode)))) reported.add(id)
      else reported.delete(id)
    },
    /**
     * The check must not take this episode (deleted or removed by hand; claimed by an older record): it is passed over from now on.
     * @param {number} anilistId @param {number} episode
     */
    passOver (anilistId, episode) {
      if (!Number.isInteger(idOf(anilistId)) || !Number.isFinite(Number(episode))) return
      skipped.add(keyOf(anilistId, episode))
    },
    /** Whether a check passed this episode over. @param {number} anilistId @param {number} episode */
    passedOver: (anilistId, episode) => skipped.has(keyOf(anilistId, episode)),
    /** The viewer asked for the episode by hand: it is wanted again. @param {number} anilistId @param {number} episode */
    wantedAgain (anilistId, episode) {
      skipped.delete(keyOf(anilistId, episode))
    },
    /** Forget every report and every "given lately" (a round started over: the selftest's fresh polls). */
    forget () {
      reported.clear()
      givenAt.clear()
      skipped.clear()
    }
  }
}
