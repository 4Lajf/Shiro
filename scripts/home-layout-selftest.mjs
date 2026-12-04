// Adaptive Home row order tests covering active seasonal, light airing, non-airing, empty list, and signed-out viewers.
// Run: node --experimental-default-type=module scripts/home-layout-selftest.mjs
import assert from 'node:assert/strict'
import { computeHomeSectionOrder } from '../common/modules/homeLayout.js'

// 1. Active seasonal watcher: >= 4 airing OR >= 2 airing today -> Today -> Continue Watching -> New episodes.
assert.deepEqual(
  computeHomeSectionOrder({ signedIn: true, airingCount: 12, todayCount: 0, catchUpCount: 5, loaded: true }),
  ['today', 'catchUp', 'releases']
)
assert.deepEqual(
  computeHomeSectionOrder({ signedIn: true, airingCount: 2, todayCount: 2, catchUpCount: 4, loaded: true }),
  ['today', 'catchUp', 'releases']
)

// 2. Light airing watcher: 1–3 airing shows & < 2 airing today -> Continue Watching first (or New episodes if no catch-up).
assert.deepEqual(
  computeHomeSectionOrder({ signedIn: true, airingCount: 2, todayCount: 1, catchUpCount: 3, loaded: true }),
  ['catchUp', 'today', 'releases']
)
assert.deepEqual(
  computeHomeSectionOrder({ signedIn: true, airingCount: 1, todayCount: 0, catchUpCount: 0, loaded: true }),
  ['releases', 'today']
)

// 3. No airing shows on list (loaded): hide empty Today strip; Continue Watching -> New episodes.
assert.deepEqual(
  computeHomeSectionOrder({ signedIn: true, airingCount: 0, todayCount: 0, catchUpCount: 6, loaded: true }),
  ['catchUp', 'releases']
)

// 3b. Empty Watching list (signed in, loaded, nothing airing and nothing in Continue Watching): New episodes first.
assert.deepEqual(
  computeHomeSectionOrder({ signedIn: true, airingCount: 0, todayCount: 0, catchUpCount: 0, loaded: true }),
  ['releases']
)

// 3c. While initial list is still loading (not yet loaded, counts still 0): keep canonical order until settled.
assert.deepEqual(
  computeHomeSectionOrder({ signedIn: true, airingCount: 0, todayCount: 0, catchUpCount: 0, loaded: false }),
  ['today', 'catchUp', 'releases']
)

// 4. Signed out: New episodes first, then public Today schedule.
assert.deepEqual(
  computeHomeSectionOrder({ signedIn: false, airingCount: 10, todayCount: 5, catchUpCount: 0, loaded: true }),
  ['releases', 'today']
)

// 5. Respects hasReleases: false (e.g. if user hid both Subbed & Dubbed release rows in settings).
assert.deepEqual(
  computeHomeSectionOrder({ signedIn: true, airingCount: 0, todayCount: 0, catchUpCount: 2, loaded: true, hasReleases: false }),
  ['catchUp']
)

console.log('home-layout selftest: PASS')
