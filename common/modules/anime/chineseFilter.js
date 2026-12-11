/**
 * Pure filtering rules for Chinese anime (donghua) on the main (Home) screen.
 *
 * Modes:
 * - 'all'     : Show all Chinese anime (default).
 * - 'popular' : Hide mass-produced 3D CGI (`Full CGI`) and niche Chinese anime (`popularity < 8,000`)
 *               from the home screen, while keeping mainstream / standout hits (e.g. Link Click,
 *               To Be Hero X, False Memory, Lord of Mysteries, Scissor Seven, Heaven Official's Blessing).
 * - 'hide'    : Hide all Chinese anime from the home screen.
 *
 * Shows already on the user's own list, plus Schedule, Search, and Library, stay visible (R125).
 *
 * Pure and import-free so plain-Node selftests cover it directly.
 */

export const CHINESE_ANIME_MODES = Object.freeze(['all', 'popular', 'hide'])
export const DEFAULT_CHINESE_ANIME_MODE = 'all'

/**
 * AniList user-list popularity floor for keeping a non-Full-CGI Chinese show in 'popular' mode.
 * Calibrated against AniList CN catalog data: mainstream 2D/hybrid hits (Link Click 183k, To Be Hero X 133k,
 * Lord of Mysteries 124k, False Memory 22.8k / 9.8k, Super Cube 36k, Release that Witch 19.5k,
 * The Legend of Hei 2 8.2k) clear this easily while mass-produced donghua cluster below 5k and/or carry Full CGI.
 */
export const POPULAR_CN_MIN_POPULARITY = 8_000

const VALID_MODES = new Set(CHINESE_ANIME_MODES)

/**
 * Normalize an arbitrary stored value into a valid Chinese anime filter mode.
 * @param {unknown} mode
 * @returns {'all' | 'popular' | 'hide'}
 */
export function normalizeChineseAnimeMode (mode) {
  return typeof mode === 'string' && VALID_MODES.has(mode) ? /** @type {'all' | 'popular' | 'hide'} */ (mode) : DEFAULT_CHINESE_ANIME_MODE
}

/**
 * @param {any} media
 * @returns {boolean}
 */
export function isChineseMedia (media) {
  return String(media?.countryOfOrigin || '').trim().toUpperCase() === 'CN'
}

/**
 * True when AniList tags mark the show as Full CGI (the hallmark of mass-produced 3DCG donghua).
 * Mixed 2D/3D shows tagged only 'CGI' (such as To Be Hero X or Lord of Mysteries) return false.
 * @param {any} media
 * @returns {boolean}
 */
export function hasFullCgiTag (media) {
  if (!Array.isArray(media?.tags)) return false
  return media.tags.some((tag) => String(tag?.name ?? tag ?? '').trim().toLowerCase() === 'full cgi')
}

/**
 * True when a Chinese show qualifies as a popular non-3DCG standout.
 * @param {any} media
 * @returns {boolean}
 */
export function isPopularChineseMedia (media) {
  if (!isChineseMedia(media)) return false
  if (hasFullCgiTag(media)) return false
  const popularity = Number(media?.popularity)
  return Number.isFinite(popularity) && popularity >= POPULAR_CN_MIN_POPULARITY
}

/**
 * Decide whether a media item should be hidden under the user's Chinese anime filter setting.
 *
 * @param {any} media
 * @param {unknown} mode
 * @param {{ explicitSearch?: boolean, allowOnList?: boolean }} [opts]
 * @returns {boolean}
 */
export function shouldHideChineseAnime (media, mode, { explicitSearch = false, allowOnList = true } = {}) {
  const normalized = normalizeChineseAnimeMode(mode)
  if (normalized === 'all') return false
  if (!media || typeof media !== 'object') return false
  if (!isChineseMedia(media)) return false
  if (explicitSearch) return false
  if (allowOnList && media.mediaListEntry) return false
  if (normalized === 'hide') return true
  if (normalized === 'popular') return !isPopularChineseMedia(media)
  return false
}

/**
 * Filter a list of AniList media objects without mutating the input array.
 * @template T
 * @param {T[]} list
 * @param {unknown} mode
 * @param {{ explicitSearch?: boolean, allowOnList?: boolean }} [opts]
 * @returns {T[]}
 */
export function filterChineseMediaList (list, mode, opts = {}) {
  if (!Array.isArray(list) || normalizeChineseAnimeMode(mode) === 'all') return list
  return list.filter((item) => !shouldHideChineseAnime(item, mode, opts))
}

/**
 * Filter an AniList paged response (`{ data: { Page: { media } } }`) without mutating the cached object.
 * @param {any} res
 * @param {unknown} mode
 * @param {{ explicitSearch?: boolean, allowOnList?: boolean }} [opts]
 * @returns {any}
 */
export function filterChinesePageResponse (res, mode, opts = {}) {
  if (normalizeChineseAnimeMode(mode) === 'all') return res
  const list = res?.data?.Page?.media
  if (!Array.isArray(list) || !list.length) return res
  const filtered = filterChineseMediaList(list, mode, opts)
  if (filtered.length === list.length) return res
  return {
    ...res,
    data: {
      ...res.data,
      Page: {
        ...res.data.Page,
        media: filtered
      }
    }
  }
}
