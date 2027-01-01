import assert from 'node:assert/strict'
import {
  completedTimestamp,
  computeRowCapacity,
  computeVisibleFaceCount,
  dedupeAndSortFollowing,
  followingActivityDate,
  followingAvatarVisual,
  formatFollowingActivityMeta
} from './following.js'

const entry = (id, name, status, progress = 0, { repeat = 0, updatedAt = 100, completedAt = null } = {}) => ({
  status,
  progress,
  repeat,
  updatedAt,
  ...(completedAt ? { completedAt } : {}),
  user: { id, name }
})

// 1. Dedupe, viewer exclusion, completed sorted by completed date descending (newest first), others by episodes watched descending
{
  const raw = [
    entry(1, 'Viewer', 'CURRENT', 12, { updatedAt: 999 }),
    entry(2, 'DroppedLate', 'DROPPED', 6, { updatedAt: 500 }),
    entry(3, 'PlanningA', 'PLANNING', 0, { updatedAt: 600 }),
    entry(4, 'WatchingLow', 'CURRENT', 3, { updatedAt: 800 }),
    entry(5, 'WatchingHigh', 'CURRENT', 11, { updatedAt: 200 }),
    entry(6, 'CompletedRecent', 'COMPLETED', 12, { completedAt: { year: 2025, month: 6, day: 1 }, updatedAt: 1_750_000_000 }),
    entry(7, 'CompletedOldest', 'COMPLETED', 12, { completedAt: { year: 2024, month: 3, day: 22 }, updatedAt: 1_760_000_000 }),
    entry(11, 'CompletedNoFuzzy', 'COMPLETED', 12, { updatedAt: 1_720_000_000 }), // Jul 2024 fallback
    entry(12, 'CompletedUndated', 'COMPLETED', 12, { updatedAt: 0 }),
    entry(8, 'PausedMid', 'PAUSED', 7, { updatedAt: 300 }),
    entry(9, 'RewatchingEp5', 'REPEATING', 5, { repeat: 1, updatedAt: 400 }),
    entry(10, 'DroppedEarly', 'DROPPED', 2, { updatedAt: 900 }),
    entry(5, 'WatchingHigh', 'CURRENT', 12, { updatedAt: 250 }) // duplicate user id overwrites earlier entry
  ]

  const sorted = dedupeAndSortFollowing(raw, 1)
  assert.deepEqual(
    sorted.map((item) => item.user.name),
    [
      'CompletedRecent',
      'CompletedNoFuzzy',
      'CompletedOldest',
      'CompletedUndated',
      'RewatchingEp5',
      'WatchingHigh',
      'WatchingLow',
      'PausedMid',
      'PlanningA',
      'DroppedLate',
      'DroppedEarly'
    ]
  )
  assert.equal(sorted.find((item) => item.user.id === 5)?.progress, 12)
  assert.ok(completedTimestamp(raw[5]) > completedTimestamp(raw[6]))
}

// 2. Dynamic horizontal fit & row capacity for 2-row expanded paging
{
  // 44px avatar + 7px gap = 51px stride.
  // Width 810 -> capacity = floor((810 + 7) / 51) = 16
  assert.equal(computeRowCapacity(810, 44, 7), 16)
  assert.equal(computeRowCapacity(0, 44, 7, 8), 8)
  assert.equal(computeVisibleFaceCount(16, 810, 44, 7), 16, 'all 16 fit without overflow button')
  assert.equal(computeVisibleFaceCount(17, 810, 44, 7), 15, '17 overflows -> 15 faces + 1 "+2" slot = 16 slots')
  assert.equal(computeVisibleFaceCount(6, 810, 44, 7), 6, 'never exceeds totalPeople')
  assert.equal(computeVisibleFaceCount(0, 810, 44, 7), 0)
  assert.equal(computeVisibleFaceCount(10, 0, 44, 7, 8), 8, 'uses fallback before first layout measurement')
  assert.equal(computeVisibleFaceCount(5, 40, 44, 7), 1, 'always shows at least 1 avatar on ultra-narrow widths')
}

// 3. Visual progress ring and micro-badge encoding
{
  const done = followingAvatarVisual({ status: 'COMPLETED', progress: 12 }, 12)
  assert.equal(done.ringPercent, 100)
  assert.equal(done.ringMuted, false)
  assert.equal(done.dimmed, false)
  assert.deepEqual(done.badge, { kind: 'check', text: '' })

  const watchingHalf = followingAvatarVisual({ status: 'CURRENT', progress: 6 }, 12)
  assert.equal(watchingHalf.ringPercent, 50)
  assert.equal(watchingHalf.ringMuted, false)
  assert.deepEqual(watchingHalf.badge, { kind: 'ep', text: 'Ep 6' })

  const watchingLong = followingAvatarVisual({ status: 'CURRENT', progress: 148 }, 500)
  assert.equal(watchingLong.ringPercent, 30)
  assert.deepEqual(watchingLong.badge, { kind: 'ep', text: 'E148' })

  const watchingMinArc = followingAvatarVisual({ status: 'CURRENT', progress: 1 }, 1000)
  assert.equal(watchingMinArc.ringPercent, 8, 'keeps tiny progress arcs visible')

  const watchingZero = followingAvatarVisual({ status: 'CURRENT', progress: 0 }, 12)
  assert.equal(watchingZero.ringPercent, 100)
  assert.equal(watchingZero.ringMuted, true)
  assert.equal(watchingZero.badge, null)

  const paused = followingAvatarVisual({ status: 'PAUSED', progress: 4 }, 12)
  assert.equal(paused.ringPercent, 33)
  assert.deepEqual(paused.badge, { kind: 'pause', text: '4' })

  const planning = followingAvatarVisual({ status: 'PLANNING', progress: 0 }, 12)
  assert.equal(planning.ringPercent, 100)
  assert.equal(planning.ringMuted, true)
  assert.equal(planning.badge, null)

  const dropped = followingAvatarVisual({ status: 'DROPPED', progress: 3 }, 12)
  assert.equal(dropped.ringPercent, 25)
  assert.equal(dropped.dimmed, true)
  assert.deepEqual(dropped.badge, { kind: 'drop', text: '3' })
}

// 4. Show-specific activity date resolution and copy for hover cards
{
  const now = new Date(2026, 11, 15, 12, 0, 0).getTime()
  const editedLater = followingActivityDate({
    status: 'COMPLETED',
    completedAt: { year: 2024, month: 3, day: 22 },
    updatedAt: Math.floor(new Date(2026, 11, 14, 10, 0, 0).getTime() / 1000)
  }, now)
  assert.equal(editedLater?.getFullYear(), 2024)
  assert.equal(editedLater?.getMonth(), 2)
  assert.equal(editedLater?.getDate(), 22)

  const sameDay = followingActivityDate({
    status: 'COMPLETED',
    completedAt: { year: 2026, month: 12, day: 15 },
    updatedAt: Math.floor(new Date(2026, 11, 15, 9, 30, 0).getTime() / 1000)
  }, now)
  assert.equal(sameDay?.getHours(), 9)
  assert.equal(sameDay?.getMinutes(), 30)

  // A finish date known only in part, with the last change in it: the change says when, not the first of January.
  const at = (y, m, d) => Math.floor(new Date(y, m - 1, d, 9).getTime() / 1000)
  const finished = (completedAt, updatedAt) => followingActivityDate({ status: 'COMPLETED', completedAt, updatedAt }, now)?.toDateString()
  assert.equal(finished({ year: 2026, month: null, day: null }, at(2026, 12, 10)), new Date(2026, 11, 10).toDateString())
  assert.equal(finished({ year: 2026, month: 12, day: null }, at(2026, 12, 10)), new Date(2026, 11, 10).toDateString())
  assert.equal(finished({ year: 2026, month: 11, day: null }, at(2026, 12, 10)), new Date(2026, 10, 1).toDateString(), 'changed later: still the known month')
  assert.equal(finished({ year: 2019 }, at(2026, 12, 10)), new Date(2019, 0, 1).toDateString())
  assert.ok(completedTimestamp({ completedAt: { year: 2026 }, updatedAt: at(2026, 12, 10) }) > completedTimestamp({ completedAt: { year: 2026, month: 6, day: 1 } }), 'sorted by it too')

  assert.equal(formatFollowingActivityMeta({ status: 'CURRENT', progress: 10 }, '5 days ago'), 'Watched ep 10 · 5 days ago')
  assert.equal(formatFollowingActivityMeta({ status: 'CURRENT', progress: 0 }, '2 hours ago'), 'Started watching · 2 hours ago')
  assert.equal(formatFollowingActivityMeta({ status: 'REPEATING', progress: 4 }, '1 day ago'), 'Rewatched ep 4 · 1 day ago')
  assert.equal(formatFollowingActivityMeta({ status: 'COMPLETED', progress: 12 }, '3 days ago'), 'Finished 3 days ago')
  assert.equal(formatFollowingActivityMeta({ status: 'PAUSED', progress: 7 }, '1 week ago'), 'Paused at ep 7 · 1 week ago')
  assert.equal(formatFollowingActivityMeta({ status: 'PLANNING', progress: 0 }, '2 months ago'), 'Added to planning · 2 months ago')
  assert.equal(formatFollowingActivityMeta({ status: 'DROPPED', progress: 3 }, '4 days ago'), 'Dropped at ep 3 · 4 days ago')
  assert.equal(formatFollowingActivityMeta({ status: 'CURRENT', progress: 10 }, ''), null)
}

console.log('following selftest: ok')
