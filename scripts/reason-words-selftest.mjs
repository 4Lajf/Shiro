/**
 * The app half of the reason-code fixes (open work 9.12): server codes that showed "Could not download this episode" get the words
 * already on file.
 * - 8.22: "released before the show / the episode aired" (the server's `released_before_target_aired`, `released_before_episode_aired`):
 *   everything found was older, so the episode is not uploaded yet: "Nobody has uploaded it yet".
 * - 8.28: a code the server writes with the work it names (`wrong_sibling:5`) has the words of its own name.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/reason-words-selftest.mjs
 */
import assert from 'node:assert/strict'
import { reasonInfo, reasonLabel, decisionReasonText, eventReasonInfo } from '../common/modules/seasonal/grab/reasons.js'

const UNKNOWN = 'Could not download this episode'
assert.equal(reasonLabel('released_before_target_aired'), 'Nobody has uploaded it yet')
assert.equal(reasonLabel('released_before_episode_aired'), 'Nobody has uploaded it yet')
assert.equal(reasonInfo('released_before_episode_aired'), reasonInfo('no_result'), 'the same words as nothing found')
assert.equal(eventReasonInfo({ status: 'failed', reason: 'released_before_target_aired', detail: { served: true } }).label, 'Nobody has uploaded it yet')

assert.equal(reasonLabel('wrong_sibling:5'), reasonLabel('wrong_sibling'))
assert.notEqual(reasonLabel('wrong_sibling:5'), UNKNOWN)
assert.equal(decisionReasonText('wrong_sibling:5'), decisionReasonText('wrong_sibling'))
assert.equal(decisionReasonText('wrong_group:x'), 'Not uploaded by your groups')

// Codes with no words stay the general line; nothing else changes.
assert.equal(reasonLabel('no_acceptable_release'), UNKNOWN)
assert.equal(reasonLabel(''), UNKNOWN)
assert.equal(reasonLabel(undefined), UNKNOWN)
assert.equal(reasonLabel(':5'), UNKNOWN)
assert.equal(reasonLabel('toString'), UNKNOWN)

console.log('reason-words selftest: ok')
