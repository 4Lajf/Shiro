/**
 * Adaptive top-of-Home section order so Home fits both heavy seasonal watchers and
 * binge / non-airing / signed-out viewers without dead space at the top of the page.
 *
 * Profiles:
 *   1. Active seasonal watcher (signed in, >= 4 airing shows OR >= 2 airing today):
 *      ['today', 'catchUp', 'releases']
 *   2. Light airing watcher (signed in, 1–3 airing shows AND < 2 airing today):
 *      catchUpCount > 0 ? ['catchUp', 'today', 'releases'] : ['releases', 'today']
 *   3. No airing shows on list (signed in, loaded, 0 airing AND 0 today):
 *      catchUpCount > 0 ? ['catchUp', 'releases'] : ['releases']  (empty Today strip hidden; Schedule stays in sidebar)
 *   4. Signed out:
 *      ['releases', 'today']  (New episodes first, then public airing schedule)
 *
 * Pure and import-free so plain-Node selftests cover it directly.
 */

/**
 * @param {{
 *   signedIn?: boolean,
 *   airingCount?: number,
 *   todayCount?: number,
 *   catchUpCount?: number,
 *   loaded?: boolean,
 *   hasReleases?: boolean
 * }} [o]
 * @returns {Array<'today' | 'catchUp' | 'releases'>}
 */
export function computeHomeSectionOrder ({
  signedIn = false,
  airingCount = 0,
  todayCount = 0,
  catchUpCount = 0,
  loaded = true,
  hasReleases = true
} = {}) {
  const airing = Math.max(0, Math.floor(Number(airingCount) || 0))
  const today = Math.max(0, Math.floor(Number(todayCount) || 0))
  const catchUp = Math.max(0, Math.floor(Number(catchUpCount) || 0))

  /** @type {Array<'today' | 'catchUp' | 'releases'>} */
  let order
  if (!signedIn) {
    order = ['releases', 'today']
  } else if (airing >= 4 || today >= 2) {
    order = ['today', 'catchUp', 'releases']
  } else if (airing > 0 || today > 0) {
    order = catchUp > 0 ? ['catchUp', 'today', 'releases'] : ['releases', 'today']
  } else if (!loaded) {
    // Initial load before counts settle: keep canonical order to avoid layout thrash.
    order = ['today', 'catchUp', 'releases']
  } else {
    order = catchUp > 0 ? ['catchUp', 'releases'] : ['releases']
  }

  return hasReleases ? order : order.filter((k) => k !== 'releases')
}
