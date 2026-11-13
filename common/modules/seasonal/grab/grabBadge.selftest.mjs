// The poster's mark for an automatic download (grabBadge.js): an episode with the viewer's Usenet app is under way and says so.
// Run: node --experimental-default-type=module common/modules/seasonal/grab/grabBadge.selftest.mjs
import assert from 'node:assert/strict'
import { badgeLabel, isUnderWay, UNDER_WAY } from './grabBadge.js'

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
