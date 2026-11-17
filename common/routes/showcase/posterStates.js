/**
 * The made-up Home posters of the UI Kit's "Poster states" scene (R339, the kit's plan step 4): one card per state a poster can be in,
 * with what the app's stores must hold for the app's own MissedPosterCard to draw that state: a download record in the grab list
 * (downloading, not downloaded, paused), files in the disk map (downloaded), an AnimeSchedule.net delay in the delay list (the delay
 * banner). Made-up shows with their own ids, so nothing here is a real show; the scene puts these in and takes them out.
 */
import { makeMedia } from './fixtures.js'

export const FIRST_POSTER_ID = 960000
const HOUR = 3_600_000
const DAY = 24 * HOUR

/**
 * @param {number} now the time the scene opened (ms)
 * @returns {{ cards: Array<any>, events: Array<any>, disk: Record<string, boolean>, delays: Record<string, Array<any>> }}
 */
export function posterStates (now) {
  const cards = []
  const events = []
  /** @type {Record<string, boolean>} */
  const disk = {}
  /** @type {Record<string, Array<any>>} */
  const delays = {}

  /**
   * @param {string} key
   * @param {string} name what the state is, shown above the poster on the kit's page only
   * @param {{ progress: number, aired: number, airsIn?: number | null, airedAgo?: number, episodes?: number | null, previewMode?: string }} o
   */
  const add = (key, name, { progress, aired, airsIn = 2 * DAY, airedAgo, episodes = 12, previewMode }) => {
    const id = FIRST_POSTER_ID + cards.length
    const behind = Math.max(0, aired - progress)
    const nextAir = airedAgo != null ? null : airsIn != null ? { episode: aired + 1, airingAt: Math.floor((now + airsIn) / 1000) } : null
    const media = makeMedia({
      id,
      title: { userPreferred: name },
      episodes,
      nextAiringEpisode: nextAir,
      // Watched as far as the card says: a miss on an episode already watched counts as settled and draws no mark.
      mediaListEntry: { id, progress, status: 'CURRENT', score: 0, repeat: 0 }
    })
    const at = airedAgo != null ? now - airedAgo : airsIn != null ? now + airsIn : null
    const shownEpisode = airedAgo != null ? aired : aired + 1
    cards.push({
      key,
      name,
      previewMode,
      media,
      progress,
      latestAired: aired,
      nextEpisode: behind > 0 ? progress + 1 : null,
      upcomingEpisode: airedAgo != null ? null : aired + 1,
      airsAtMs: at,
      airingAtInfo: at != null ? { time: new Date(at), episode: `Episode ${shownEpisode}` } : null,
      behind,
      currentlyAiring: true
    })
    return { id, episode: progress + 1 }
  }

  add('caught-up', 'Caught up, next episode in an hour', { progress: 5, aired: 5, airsIn: HOUR - 60_000 })
  add('behind-one', 'Behind by one', { progress: 4, aired: 5 })
  add('behind-many', 'Behind by twelve', { progress: 0, aired: 12, episodes: 24 })

  const downloading = add('downloading', 'Downloading', { progress: 2, aired: 4 })
  events.push({ anilistId: downloading.id, episode: downloading.episode, status: 'downloading', reason: null, group: 'SubsPlease', title: `[SubsPlease] Made-up show - 0${downloading.episode} (1080p).mkv`, updatedAt: now, firstAttemptAt: now })

  const downloaded = add('downloaded', 'Downloaded, not watched', { progress: 2, aired: 4 })
  disk[`${downloaded.id}:3`] = true
  disk[`${downloaded.id}:4`] = true

  const failed = add('failed', 'Not downloaded', { progress: 1, aired: 3 })
  events.push({ anilistId: failed.id, episode: failed.episode, status: 'failed', reason: 'no_result', group: null, title: null, updatedAt: now, firstAttemptAt: now })

  const paused = add('paused', 'Paused', { progress: 2, aired: 4 })
  events.push({ anilistId: paused.id, episode: paused.episode, status: 'queued', reason: 'paused', group: null, title: null, updatedAt: now, firstAttemptAt: now })

  add('waiting', 'Out, no release yet', { progress: 4, aired: 5, airedAgo: 3 * HOUR, previewMode: 'episode' })

  const short = add('delay-short', 'Delayed, short banner', { progress: 5, aired: 5, airsIn: DAY })
  delays[short.id] = [{ anilistId: short.id, route: 'made-up-short', title: 'Made-up short delay', air: 'raw', episode: 6, episodeFrom: null, delayedFrom: new Date(now - DAY).toISOString(), delayedUntil: new Date(now + 2 * DAY + 3 * HOUR).toISOString(), indefinite: false, text: 'Delayed' }]

  // The longest banner the app writes: a four-figure episode, subtitles, a countdown of weeks ("Delayed · Episode 1100 subs · in 53d 0h").
  const long = add('delay-long', 'Delayed, long banner', { progress: 1099, aired: 1099, airsIn: DAY, episodes: null })
  delays[long.id] = [{ anilistId: long.id, route: 'made-up-long', title: 'Made-up long delay', air: 'sub', episode: 1100, episodeFrom: null, delayedFrom: new Date(now - DAY).toISOString(), delayedUntil: new Date(now + 53 * DAY + 60_000).toISOString(), indefinite: false, text: 'Delayed' }]

  return { cards, events, disk, delays }
}
