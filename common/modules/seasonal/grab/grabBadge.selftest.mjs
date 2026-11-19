// The poster's mark for an automatic download (grabBadge.js): an episode with the viewer's Usenet app is under way and says so.
// Run: node --experimental-default-type=module common/modules/seasonal/grab/grabBadge.selftest.mjs
import assert from 'node:assert/strict'
import { badgeLabel, isUnderWay, isWaitingForGroup, waitingBehind, UNDER_WAY } from './grabBadge.js'
import { pendingDecisions } from './pendingDecisions.js'

// 7.13: a wait for the viewer's groups is stored as failed/wrong_group. While it runs it reads as waiting, in the reason's own
// words, not "Not downloaded"; once its end has passed it reads as before.
{
  const now = Date.UTC(2026, 10, 19, 21, 0)
  const waiting = { anilistId: 21, status: 'failed', reason: 'wrong_group', episode: 1100, detail: { heldUntil: now + 3600_000, waitingFor: 'SubsPlease' } }
  const over = { anilistId: 21, status: 'failed', reason: 'wrong_group', episode: 1101, detail: { heldUntil: now - 1 } }
  assert.equal(badgeLabel(waiting, now), 'Waiting for your group · Episode 1100')
  assert.equal(isWaitingForGroup(waiting, now), true)
  assert.equal(isWaitingForGroup({ ...waiting, status: 'skipped' }, now), true)
  assert.equal(badgeLabel(over, now), 'Not downloaded · Episode 1101', 'a wait that is over reads as now')
  assert.equal(isWaitingForGroup(over, now), false)
  assert.equal(badgeLabel(waiting, now + 3600_000), 'Not downloaded · Episode 1100', 'at its end it is over')
  for (const ev of [{ ...waiting, detail: {} }, { ...waiting, detail: null }, { ...waiting, reason: 'no_result' }, { ...waiting, status: 'downloading' }, null]) {
    assert.equal(isWaitingForGroup(ev, now), false, JSON.stringify(ev))
  }
  // The progress bar: only an episode behind, not on disk and still waiting is left out of the red.
  const events = [waiting, over, { ...waiting, episode: 1099 }, { ...waiting, episode: 1102 }, { ...waiting, episode: 1098 }]
  assert.equal(waitingBehind(events, { progress: 1098, aired: 1101, now, onDisk: (ep) => ep === 1099 }), 1, 'only 1100: 1099 is on disk, 1101 is over, 1098 watched, 1102 not aired')
  assert.equal(waitingBehind(null, { progress: 0, aired: 5, now }), 0)
  // The banner leaves out the same running wait and asks about the one that is over.
  const asked = pendingDecisions([waiting, over], { now, airedAt: () => now - 2 * 86400_000 }).map((d) => d.episode)
  assert.deepEqual(asked, [1101])
}

assert.equal(badgeLabel({ status: 'queued_nzb', episode: 4 }), 'With your Usenet app · Episode 4')
assert.equal(isUnderWay({ status: 'queued_nzb' }), true, 'it has the mark of a download under way')
// As before for the others.
assert.equal(badgeLabel({ status: 'downloading', episode: 4 }), 'Downloading · Episode 4')
assert.equal(badgeLabel({ status: 'queued', episode: 4 }), 'Queued · Episode 4')
assert.equal(badgeLabel({ status: 'matched', episode: 4 }), 'Queued · Episode 4')
assert.equal(badgeLabel({ status: 'downloading', reason: 'paused', episode: 4 }), 'Paused · Episode 4')
assert.equal(badgeLabel({ status: 'failed', episode: 4 }), 'Not downloaded · Episode 4')
assert.equal(badgeLabel({ status: 'skipped', episode: 4 }), 'Not downloaded · Episode 4')
for (const status of ['queued', 'downloading', 'matched']) assert.equal(isUnderWay({ status }), true, status)
for (const status of ['ready', 'failed', 'skipped', 'candidate', undefined]) assert.equal(isUnderWay({ status }), false, String(status))
assert.equal(isUnderWay(null), false)
// A status with no words shows no words: never the status's own code name.
for (const status of ['ready', 'candidate', 'something_new']) assert.equal(badgeLabel({ status, episode: 1 }), '')
assert.equal(badgeLabel(null), '')
for (const status of UNDER_WAY) assert.notEqual(badgeLabel({ status, episode: 2 }), '', `${status} has words`)
console.log('grabBadge selftest: ok')
