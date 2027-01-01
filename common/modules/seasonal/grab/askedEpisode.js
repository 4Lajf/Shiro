/**
 * The show and episode the release window is on at a click. A Usenet download runs for minutes, and the window can be closed or
 * moved to another episode meanwhile: what comes of the download belongs to the episode asked for, never to what the window shows by then.
 * @param {() => ({ media?: { id?: number } | null, episode?: number } | null | undefined)} read the window's search, as it is now
 * @returns {{ media: any, mediaId: number | undefined, episode: number | undefined, stillShown: () => boolean }} `stillShown`: the window is open and on that episode
 */
export function askedEpisode (read) {
  const media = read()?.media
  const mediaId = media?.id
  const episode = read()?.episode
  return { media, mediaId, episode, stillShown: () => mediaId != null && read()?.media?.id === mediaId && read()?.episode === episode }
}
