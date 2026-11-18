/**
 * Whether a range the player guessed from a file's length (MediaHandler.svelte handleRanged) can be real: the original app's
 * 30c280c1 ("add sanity check to episode ranges"). A length read wrongly (a broken file, a stream still opening) made episode 7
 * of a 12-episode show "Episode 31 ~ 35", and watching it to the end set the viewer's progress to 35.
 * Kept: a file at most as many episodes long as the show has (4 when the show's count is unknown), ending within the show.
 * @param {number} multiplier how many episodes long the file is, by its length
 * @param {number} finalEpisode the last episode the guessed range would hold
 * @param {number | null | undefined} showEpisodes the show's episode count, when known
 * @returns {boolean}
 */
export function rangeWithinShow (multiplier, finalEpisode, showEpisodes) {
  const total = showEpisodes || null
  return multiplier > 1 && multiplier <= (showEpisodes ?? 4) && (!total || finalEpisode <= total)
}
