/**
 * NSFW mode classification: which media AutoGrab and a custom release-index source may serve, and whether a fallback search asks sukebei.
 */

/**
 * @typedef {'sfw' | 'adult' | 'hentai'} NsfwMode
 */

/**
 * @param {{ isAdult?: boolean, genres?: string[] } | null | undefined} media
 * @param {{ adult?: 'none' | 'adult' | 'hentai' }} settings
 * @returns {NsfwMode | null} null = drop from AutoGrab (adult blocked)
 */
export function classifyNsfwMode (media, settings) {
  const adultPref = settings?.adult || 'none'
  const isAdult = !!(media?.isAdult)
  const genres = (media?.genres || []).map((g) => String(g || '').toLowerCase())
  const isHentai = genres.includes('hentai')

  if (!isAdult && !isHentai) return 'sfw'
  if (adultPref === 'none') return null
  if (isHentai) {
    if (adultPref !== 'hentai') return null
    return 'hentai'
  }
  // Adult (non-hentai) media — allowed when adult or hentai pref
  return 'adult'
}
