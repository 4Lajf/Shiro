// node --experimental-default-type=module scripts/behind-backlog-selftest.mjs
// Heavy-backlog protection for automatic downloads (behindBacklog.js, byItself.js, waitingEpisodes.js):
// when heavily behind, pause unattended downloads instead of downloading everything at once, set per-show
// floors so only the latest episodes download automatically once resumed, and leave older episodes for manual download.
import assert from 'node:assert/strict'
import {
  SHOW_BEHIND_LIMIT,
  TOTAL_BEHIND_LIMIT,
  normalizeBacklogState,
  floorFor,
  minAutoEpisodeFor,
  pruneBacklogState,
  assessBacklog,
  applyHeavyBacklog,
  resumeLatestOnly,
  backlogNoticeWords
} from '../common/modules/seasonal/grab/behindBacklog.js'
import { nextInOrder } from '../common/modules/seasonal/grab/byItself.js'
import { normalizeWaiting, waitedFor, catchUpEpisodes, withOpened } from '../common/modules/seasonal/grab/waitingEpisodes.js'

const media = (id, aired, extra = {}) => ({ id, aired, status: 'RELEASING', ...extra })
const latestAired = (m) => m?.aired || 0
const airing = (m) => m?.status === 'RELEASING'

// 1. Caught up or lightly behind (1-2 episodes on a couple of shows) is NOT heavily behind.
{
  const entries = [
    { media: media(1, 5), progress: 4 }, // 1 behind
    { media: media(2, 6), progress: 4 } // 2 behind
  ]
  const res = assessBacklog(entries, { latestAired, airing })
  assert.equal(res.heavilyBehind, false)
  assert.equal(res.totalMissing, 3)
  assert.equal(res.showsBehind, 2)
}

// 2. A single airing show behind by SHOW_BEHIND_LIMIT (3+) triggers heavy backlog.
{
  const entries = [
    { media: media(10, 8), progress: 2 }, // 6 missing (3..8)
    { media: media(11, 12, { status: 'FINISHED' }), progress: 0 }, // finished: ignored
    { media: media(12, 10, { format: 'MUSIC' }), progress: 0 } // music: ignored
  ]
  const res = assessBacklog(entries, { latestAired, airing })
  assert.equal(res.heavilyBehind, true)
  assert.equal(res.totalMissing, 6)
  assert.equal(res.showsBehind, 1)

  const paused = applyHeavyBacklog(normalizeBacklogState(null), res, 12345)
  assert.equal(paused.paused, true)
  assert.equal(paused.pausedAt, 12345)
  assert.equal(floorFor(paused, 10), 7, 'floor is latestAired - 1 so older eps 3..7 are skipped')
  assert.equal(minAutoEpisodeFor(paused, 10), 8, 'only latest episode 8 will auto-download')

  // nextInOrder skips older episodes and picks only latest (8), then future (9).
  assert.equal(nextInOrder({ anilistId: 10, progress: 2, latestAired: 8, minEpisode: minAutoEpisodeFor(paused, 10) }), 8)
  const has8 = (id, ep) => id === 10 && ep === 8
  assert.equal(nextInOrder({ anilistId: 10, progress: 2, latestAired: 8, taken: has8, minEpisode: minAutoEpisodeFor(paused, 10) }), null)
  assert.equal(nextInOrder({ anilistId: 10, progress: 2, latestAired: 9, taken: has8, minEpisode: minAutoEpisodeFor(paused, 10) }), 9)

  // Resuming latest-only clears pause and does NOT immediately re-pause on the single latest episode.
  const resumed = resumeLatestOnly(paused)
  assert.equal(resumed.paused, false)
  assert.equal(floorFor(resumed, 10), 7, 'floor stays so older eps remain manual-only')
  const afterResume = assessBacklog(entries, { latestAired, airing, state: resumed })
  assert.equal(afterResume.heavilyBehind, false, 'resumed latest episode does not re-trigger pause')
  assert.equal(afterResume.totalMissing, 1)
}

// 3. Many shows each behind by 1-2 episodes (total >= TOTAL_BEHIND_LIMIT) also triggers heavy backlog.
{
  const entries = Array.from({ length: TOTAL_BEHIND_LIMIT }, (_, i) => ({
    media: media(100 + i, 5),
    progress: 4
  }))
  const res = assessBacklog(entries, { latestAired, airing })
  assert.equal(res.heavilyBehind, true)
  assert.equal(res.totalMissing, TOTAL_BEHIND_LIMIT)
  assert.equal(res.showsBehind, TOTAL_BEHIND_LIMIT)

  const paused = applyHeavyBacklog(normalizeBacklogState(null), res, 5000)
  assert.equal(paused.paused, true)
  for (let i = 0; i < TOTAL_BEHIND_LIMIT; i++) {
    assert.equal(floorFor(paused, 100 + i), 4)
  }

  // After resuming, the acknowledged latest episodes do not re-trigger pause.
  const resumed = resumeLatestOnly(paused)
  assert.equal(resumed.paused, false)
  const afterResume = assessBacklog(entries, { latestAired, airing, state: resumed })
  assert.equal(afterResume.heavilyBehind, false)

  // If the user later falls behind by 3+ MORE episodes on one of those shows, it triggers again.
  const muchLater = entries.map((e, i) => (i === 0 ? { media: media(100, 5 + SHOW_BEHIND_LIMIT), progress: 4 } : e))
  const res2 = assessBacklog(muchLater, { latestAired, airing, state: resumed })
  assert.equal(res2.heavilyBehind, true)
}

// 4. Pruning forgets floors once the user watches past them or the show finishes.
{
  const state = normalizeBacklogState({
    paused: false,
    floors: { '10': 7, '20': 4, '30': 6 },
    acknowledgedFloors: { '10': 7, '20': 4, '30': 6 }
  })
  const entries = [
    { media: media(10, 9), progress: 7 }, // caught up to floor -> pruned
    { media: media(20, 6), progress: 2 }, // still behind -> kept
    { media: media(30, 12, { status: 'FINISHED' }), progress: 1 } // finished -> pruned
  ]
  const pruned = pruneBacklogState(state, entries, { airing })
  assert.deepEqual(pruned.floors, { '20': 4 })
  assert.deepEqual(pruned.acknowledgedFloors, { '20': 4 })
}

// 5. waitingEpisodes respects minEpisode for list shows while preserving manually opened episodes.
{
  const entries = [{ media: media(1, 10), progress: 2, status: 'CURRENT' }]
  const empty = normalizeWaiting(null)
  const openedOld = withOpened(empty, { anilistId: 1, episode: 3 }, 1000)
  const minEp = (id) => (id === 1 ? 10 : 1)

  assert.equal(waitedFor({ anilistId: 1, episode: 4 }, { stored: empty, entries, latestAired, airing, minEpisode: minEp }), null, 'older list episode skipped')
  assert.equal(waitedFor({ anilistId: 1, episode: 10 }, { stored: empty, entries, latestAired, airing, minEpisode: minEp }), 'list', 'latest episode still waited for')
  assert.equal(waitedFor({ anilistId: 1, episode: 3 }, { stored: openedOld, entries, latestAired, airing, minEpisode: minEp }), 'opened', 'manually opened older episode stays waited for')

  const caught = catchUpEpisodes({ stored: empty, entries, latestAired, airing, minEpisode: minEp, now: 10_000_000 })
  assert.deepEqual(caught, [{ anilistId: 1, episode: 10 }], 'catch-up reads only the latest episode')
}

// 1b. Steadily accumulated unwatched episodes that are ALREADY downloaded do NOT trigger a pause.
{
  // 6 airing shows, 5 unwatched episodes each (30 unwatched total), but 1..4 on every show are already on disk,
  // and only 1 new episode just aired on 2 of the shows -> only 2 undownloaded episodes!
  const entries = Array.from({ length: 6 }, (_, i) => ({
    media: media(50 + i, i < 2 ? 5 : 4),
    progress: 0
  }))
  const downloaded = (id, ep) => ep <= 4
  const res = assessBacklog(entries, { latestAired, airing, taken: downloaded })
  assert.equal(res.heavilyBehind, false, 'already-downloaded unwatched episodes must not trigger heavy backlog')
  assert.equal(res.totalMissing, 2)
  assert.equal(res.showsBehind, 2)
}

// 6. Plain-English notification words (concise, key info only, no confusing "paused" wording).
{
  const w = backlogNoticeWords({ missingCount: 14, showCount: 4 })
  assert.match(w.title, /latest episodes/i)
  assert.doesNotMatch(w.title, /paused/i)
  assert.doesNotMatch(w.message, /paused/i)
  assert.match(w.message, /14 undownloaded across 4 shows/i)
  assert.match(w.message, /manual/i)
  assert.match(w.compact, /14/)
}

console.log('behind-backlog selftest: ok')
