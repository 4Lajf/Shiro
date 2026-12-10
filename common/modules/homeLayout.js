/**
 * Adaptive top-of-Home section order & bidirectional combining plan so Home fits
 * heavy seasonal watchers, light airing watchers, binge watchers, and signed-out
 * viewers without empty dead rows or lonely sparse rows at the top of the page.
 *
 * Rules (signed in, settled):
 *   1. Never render an empty "Continue Watching" row (catchUp === 0 -> omit 'catchUp').
 *   2. Never render an empty "Today / Airing" row (totalAiring === 0 -> omit 'today').
 *   3. Bidirectional combining when BOTH sides have shows, preventing sparse rows in either direction
 *      while guaranteeing the leading segment stays <= 4 cards so the divider is immediately visible:
 *      - Direction A ('today-with-catchUp', when today > 0):
 *        When Today/Airing is sparse (1–3 unique airing shows) OR Continue Watching is sparse (1–2 shows)
 *        while Today/Airing is compact (<= 4 shows), append Continue Watching after a labeled divider
 *        inside the Today timeline row -> ['today', 'releases'].
 *      - Direction B ('catchUp-with-airing', when today === 0):
 *        When nothing airs today and either upcoming Airing is sparse (1–3 shows) with compact
 *        Continue Watching (1–4 shows), OR Continue Watching is sparse (1–2 shows) with upcoming
 *        airing shows, place Continue Watching on the left followed by the "Airing next" divider
 *        and upcoming airing shows (eliminating both the empty-Today card and a sparse 2nd row)
 *        -> ['catchUp', 'releases'].
 *   4. When both sides are rich (neither would stay immediately visible if combined):
 *      - Active seasonal (totalAiring >= 4 || today >= 2): ['today', 'catchUp', 'releases']
 *      - Light airing (today === 0, 1–3 airing, >= 5 catchUp): ['catchUp', 'today', 'releases']
 *   5. Signed out:
 *      - With airing/today shows (or still loading): ['releases', 'today']
 *      - Loaded with 0 airing/today shows: ['releases'] (no empty Today row)
 *
 * Pure and import-free so plain-Node selftests cover it directly.
 */

export const SPARSE_AIRING_MAX = 3
export const COMPACT_AIRING_MAX = 4
export const SPARSE_CATCHUP_MAX = 2
export const COMPACT_CATCHUP_MAX = 4

/**
 * @param {{
 *   signedIn?: boolean,
 *   airingCount?: number,
 *   todayCount?: number,
 *   upcomingCount?: number | null,
 *   catchUpCount?: number,
 *   loaded?: boolean,
 *   todayLoaded?: boolean | null,
 *   catchUpLoaded?: boolean | null,
 *   hasReleases?: boolean
 * }} [o]
 * @returns {{
 *   order: Array<'today' | 'catchUp' | 'releases'>,
 *   combineMode: 'none' | 'today-with-catchUp' | 'catchUp-with-airing'
 * }}
 */
export function computeHomeRowPlan ({
  signedIn = false,
  airingCount = 0,
  todayCount = 0,
  upcomingCount = null,
  catchUpCount = 0,
  loaded = true,
  todayLoaded = null,
  catchUpLoaded = null,
  hasReleases = true
} = {}) {
  const airing = Math.max(0, Math.floor(Number(airingCount) || 0))
  const today = Math.max(0, Math.floor(Number(todayCount) || 0))
  const catchUp = Math.max(0, Math.floor(Number(catchUpCount) || 0))
  const hasUpcomingArg = upcomingCount != null && Number.isFinite(Number(upcomingCount))
  const totalAiring = hasUpcomingArg
    ? today + Math.max(0, Math.floor(Number(upcomingCount)))
    : Math.max(airing, today)

  const isTodayLoaded = todayLoaded != null ? Boolean(todayLoaded) : Boolean(loaded)
  const isCatchUpLoaded = catchUpLoaded != null ? Boolean(catchUpLoaded) : Boolean(loaded)

  /** @type {Array<'today' | 'catchUp' | 'releases'>} */
  let order
  /** @type {'none' | 'today-with-catchUp' | 'catchUp-with-airing'} */
  let combineMode = 'none'

  if (!signedIn) {
    order = (totalAiring > 0 || !isTodayLoaded) ? ['releases', 'today'] : ['releases']
  } else {
    const showToday = totalAiring > 0 || !isTodayLoaded
    const showCatchUp = catchUp > 0 || !isCatchUpLoaded

    if (!showToday && !showCatchUp) {
      order = ['releases']
    } else if (!showToday && showCatchUp) {
      order = ['catchUp', 'releases']
    } else if (showToday && !showCatchUp) {
      order = (totalAiring >= 4 || today >= 2 || !isTodayLoaded)
        ? ['today', 'releases']
        : ['releases', 'today']
    } else if (isTodayLoaded && isCatchUpLoaded && totalAiring > 0 && catchUp > 0) {
      // Both sides have settled items: combine cleanly in either direction when one side is sparse
      // and the leading segment stays <= 4 cards so the divider is immediately visible.
      const combineTodayWithCatchUp = today > 0 && (
        totalAiring <= SPARSE_AIRING_MAX ||
        (totalAiring <= COMPACT_AIRING_MAX && catchUp <= SPARSE_CATCHUP_MAX)
      )
      const combineCatchUpWithAiring = today === 0 && (
        (totalAiring <= SPARSE_AIRING_MAX && catchUp <= COMPACT_CATCHUP_MAX) ||
        catchUp <= SPARSE_CATCHUP_MAX
      )

      if (combineTodayWithCatchUp) {
        combineMode = 'today-with-catchUp'
        order = ['today', 'releases']
      } else if (combineCatchUpWithAiring) {
        combineMode = 'catchUp-with-airing'
        order = ['catchUp', 'releases']
      } else if (totalAiring >= 4 || today >= 2) {
        order = ['today', 'catchUp', 'releases']
      } else {
        order = ['catchUp', 'today', 'releases']
      }
    } else {
      // Still loading at least one side: keep canonical skeleton order to avoid layout thrash.
      order = (totalAiring >= 4 || today >= 2 || !isTodayLoaded)
        ? ['today', 'catchUp', 'releases']
        : ['catchUp', 'today', 'releases']
    }
  }

  return {
    order: hasReleases ? order : order.filter((k) => k !== 'releases'),
    combineMode
  }
}

/**
 * Backward-compatible helper returning only the ordered Home section keys.
 * @param {Parameters<typeof computeHomeRowPlan>[0]} [o]
 * @returns {Array<'today' | 'catchUp' | 'releases'>}
 */
export function computeHomeSectionOrder (o = {}) {
  return computeHomeRowPlan(o).order
}
