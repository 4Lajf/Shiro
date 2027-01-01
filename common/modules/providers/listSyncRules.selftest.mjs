import assert from 'node:assert/strict'
import {
  nextListState,
  watchCommitThresholdSeconds,
  isMeaningfulWatchPosition,
  mergeLocalEntryForRemote
} from './listSyncRules.js'

// 1. Never touch COMPLETED entries (even when rewatching ep 1 or final ep)
assert.equal(nextListState({ status: 'COMPLETED', progress: 12 }, { progress: 1, totalEpisodes: 12 }), null)
assert.equal(nextListState({ status: 'COMPLETED', progress: 12 }, { progress: 12, totalEpisodes: 12 }), null)
assert.equal(nextListState({ status: 'COMPLETED', progress: 0 }, { progress: 1, totalEpisodes: 1 }), null)

// 2. Monotonic progress: never go backwards or rewrite same progress
assert.equal(nextListState({ status: 'CURRENT', progress: 5 }, { progress: 3, totalEpisodes: 12 }), null)
assert.equal(nextListState({ status: 'CURRENT', progress: 5 }, { progress: 5, totalEpisodes: 12 }), null)

// 3. New or PLANNING entry becomes CURRENT, and COMPLETED on final episode
assert.deepEqual(nextListState(null, { progress: 1, totalEpisodes: 12, mediaStatus: 'RELEASING' }), {
  status: 'CURRENT', progress: 1, repeat: 0
})
assert.deepEqual(nextListState({ status: 'PLANNING', progress: 0 }, { progress: 1, totalEpisodes: 12, mediaStatus: 'FINISHED' }), {
  status: 'CURRENT', progress: 1, repeat: 0
})
assert.deepEqual(nextListState({ status: 'CURRENT', progress: 11 }, { progress: 12, totalEpisodes: 12, mediaStatus: 'FINISHED' }), {
  status: 'COMPLETED', progress: 12, repeat: 0
})
// Never complete if NOT_YET_RELEASED
assert.deepEqual(nextListState(null, { progress: 1, totalEpisodes: 1, mediaStatus: 'NOT_YET_RELEASED' }), {
  status: 'CURRENT', progress: 1, repeat: 0
})

// A show with no count of its own (`totalEpisodes: null`) is never completed: the newest episode out is not its end, and the next is taken too.
for (const mediaStatus of ['RELEASING', 'HIATUS']) {
  const caughtUp = nextListState({ status: 'CURRENT', progress: 381 }, { progress: 382, totalEpisodes: null, mediaStatus })
  assert.deepEqual(caughtUp, { status: 'CURRENT', progress: 382, repeat: 0 })
  assert.equal(nextListState(caughtUp, { progress: 383, totalEpisodes: null, mediaStatus })?.progress, 383)
}
// The last episode of a show with a count completes it, also on the day it airs: nothing would complete it later.
assert.equal(nextListState({ status: 'CURRENT', progress: 11 }, { progress: 12, totalEpisodes: 12, mediaStatus: 'RELEASING' }).status, 'COMPLETED')
assert.equal(nextListState({ status: 'CURRENT', progress: 10 }, { progress: 11, totalEpisodes: 12, mediaStatus: 'RELEASING' }).status, 'CURRENT')

// 4. PAUSED and DROPPED keep their status and only advance progress
assert.deepEqual(nextListState({ status: 'PAUSED', progress: 2 }, { progress: 3, totalEpisodes: 12 }), {
  status: 'PAUSED', progress: 3, repeat: 0
})
assert.deepEqual(nextListState({ status: 'DROPPED', progress: 4 }, { progress: 5, totalEpisodes: 12 }), {
  status: 'DROPPED', progress: 5, repeat: 0
})

// 5. REPEATING keeps REPEATING and bumps repeat on completion
assert.deepEqual(nextListState({ status: 'REPEATING', progress: 2, repeat: 1 }, { progress: 3, totalEpisodes: 12 }), {
  status: 'REPEATING', progress: 3, repeat: 1
})
assert.deepEqual(nextListState({ status: 'REPEATING', progress: 11, repeat: 1 }, { progress: 12, totalEpisodes: 12, mediaStatus: 'FINISHED' }), {
  status: 'COMPLETED', progress: 12, repeat: 2
})

// 6. Watch commit thresholds (60s normal, 15% short, 10s tiny clip floor)
assert.equal(watchCommitThresholdSeconds(1440), 60)
assert.equal(watchCommitThresholdSeconds(180), 27)
assert.equal(watchCommitThresholdSeconds(30), 10)
assert.equal(watchCommitThresholdSeconds(10), 5)
assert.equal(isMeaningfulWatchPosition(5, 1440), false)
assert.equal(isMeaningfulWatchPosition(65, 1440), true)

// 7. Remote merge never downgrades COMPLETED anime when migrating local list
assert.equal(mergeLocalEntryForRemote({ status: 'COMPLETED', progress: 12 }, { status: 'CURRENT', progress: 1 }, { totalEpisodes: 12 }), null)
assert.deepEqual(mergeLocalEntryForRemote(null, { status: 'CURRENT', progress: 4 }, { totalEpisodes: 12, mediaStatus: 'FINISHED' }), {
  status: 'CURRENT', progress: 4, repeat: 0
})

await import('./listEditor.selftest.mjs') // what the list editor sends, by the same rules

console.log('listSyncRules.selftest: OK')
