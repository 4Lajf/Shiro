/**
 * The one rule for what the Adult content setting hides (owner 2027-01-01: "when 18+ off dont show 18+ anywhere"), the viewer's own list
 * included. Every list, row, picker and notice of shows asks here. Downloads are not hidden: what is on the disk has to stay within reach.
 *
 * A show is looked up whatever the setting is when it is asked for by its number (anilist.js `anyRating`): the app has to know that it is one
 * of these to hide it. Without imports, so that everything can use it.
 */

/**
 * @param {any} media an AniList show, or MyAnimeList's (its rating `rx` is Hentai). Nothing known of it: not hidden
 * @param {string | undefined} setting `settings.adult`: 'none' (off), 'adult' (on, but no Hentai) or 'hentai' (all)
 */
export function isHiddenByAdult (media, setting) {
  if (!media || setting === 'hentai') return false
  const isHentai = media.rating === 'rx' || !!media.genres?.some((genre) => (genre?.name ?? genre) === 'Hentai')
  return isHentai || (setting !== 'adult' && !!media.isAdult)
}

/**
 * The ones of a list that may be shown.
 * @template T @param {T[] | null | undefined} list @param {string | undefined} setting @param {(item: T) => any} [mediaOf]
 * @returns {T[]}
 */
export const shownByAdult = (list, setting, mediaOf = (item) => item) => (list || []).filter((item) => !isHiddenByAdult(mediaOf(item), setting))
