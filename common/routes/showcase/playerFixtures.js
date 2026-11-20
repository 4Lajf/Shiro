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

/**
 * The one made-up episode file the player gets; `failed` marks it as not recognised. One file, not two: at a video's end the
 * player starts the next file of the list, and starting a file frees the address of the video it made its seek-bar pictures from,
 * which is the file's own address. With a second file on the same recorded video, the Ended state (and Playing, once it ran out)
 * moved on to that file, freed the address and every later state got a player whose video never loaded (the look of 20 Nov 06:08).
 * With one file and a show with no episode count, the end of the video is the end: the player stays on it, ended.
 */
export function playerFiles (url, failed = false) {
  return [{
    name: 'Made-up Show - 02.webm',
    url,
    length: 0,
    ...(failed ? { failed: true } : {})
  }]
}

/**
 * Hands each state's player its own address for the recorded video, so nothing one player frees reaches the next; all of them are
 * freed when the scene is left. `create` and `free` are URL.createObjectURL and URL.revokeObjectURL in the page.
 */
export function videoAddresses (create, free) {
  const made = []
  return {
    next (blob) {
      const url = create(blob)
      made.push(url)
      return url
    },
    freeAll () {
      for (const url of made.splice(0)) free(url)
    }
  }
}
