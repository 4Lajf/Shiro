/**
 * The UI Kit's player scene: its states and the made-up "now playing" and files it hands the app's own player (PlayerScene.svelte).
 * Kept apart from the scene so a node test can check them (scripts/ui-kit-player-selftest.mjs).
 */

export const PLAYER_STATES = [
  { id: 'paused', label: 'Paused' },
  { id: 'playing', label: 'Playing' },
  { id: 'ended', label: 'Ended' },
  { id: 'keys', label: 'Keys panel' },
  { id: 'stats', label: 'Stats' },
  { id: 'unknown', label: 'Show not known' },
  { id: 'mini', label: 'Small player' }
]

/**
 * What the app's player reads as "now playing" (MediaHandler's `nowPlaying`), for a made-up show. The show must have no episode
 * count and no next airing: the player marks an episode watched on the viewer's list only when one of the two is known.
 */
export function playerMedia (show) {
  if (show?.episodes || show?.nextAiringEpisode) throw new Error('the player would mark this show watched on a list')
  return { media: show, episode: 2, title: show.title.userPreferred, episodeTitle: 'The Road', thumbnail: show.coverImage?.extraLarge }
}

/** Two made-up episode files on the same recorded video, so "next" stays inside the kit; `failed` marks them as not recognised. */
export function playerFiles (url, failed = false) {
  return [2, 3].map(ep => ({
    name: `Made-up Show - 0${ep}.webm`,
    url,
    length: 0,
    ...(failed ? { failed: true } : {})
  }))
}
