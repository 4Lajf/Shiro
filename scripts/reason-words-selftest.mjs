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
import { servedDeliveryFor } from '../common/modules/seasonal/grab/servedDelivery.js'

const UNKNOWN = 'Could not download this episode'
assert.equal(reasonLabel('released_before_target_aired'), 'Nobody has uploaded it yet')
assert.equal(reasonLabel('released_before_episode_aired'), 'Nobody has uploaded it yet')
assert.equal(reasonInfo('released_before_episode_aired'), reasonInfo('no_result'), 'the same words as nothing found')
assert.equal(eventReasonInfo({ status: 'failed', reason: 'released_before_target_aired', detail: { served: true } }).label, 'Nobody has uploaded it yet')

assert.equal(reasonLabel('wrong_sibling:5'), reasonLabel('wrong_sibling'))
assert.notEqual(reasonLabel('wrong_sibling:5'), UNKNOWN)
assert.equal(decisionReasonText('wrong_sibling:5'), decisionReasonText('wrong_sibling'))
assert.equal(decisionReasonText('wrong_group:x'), 'Not uploaded by your groups')

// 8.23: downloads found whose file lists were never read (the server's `files_not_read`) have their own words, not the fallback.
assert.equal(reasonLabel('files_not_read'), 'Downloads found, not checked yet')
assert.equal(reasonInfo('files_not_read').summary, 'Downloads exist for this episode, but what is inside them has not been read yet.')
assert.equal(eventReasonInfo({ status: 'failed', reason: 'files_not_read', detail: { served: true } }).label, 'Downloads found, not checked yet')
const servedNotRead = servedDeliveryFor({ answer: { delivered: null, pass: false, failureReason: 'files_not_read', retry: { transient: false } }, rows: [] })
assert.equal(servedNotRead.reason, 'files_not_read')
assert.equal(reasonLabel(servedNotRead.reason), 'Downloads found, not checked yet', 'a served answer with this reason shows its words, not the fallback')

// Codes with no words stay the general line; nothing else changes.
assert.equal(reasonLabel('no_acceptable_release'), UNKNOWN)
assert.equal(reasonLabel(''), UNKNOWN)
assert.equal(reasonLabel(undefined), UNKNOWN)
assert.equal(reasonLabel(':5'), UNKNOWN)
assert.equal(reasonLabel('toString'), UNKNOWN)

// R464: an episode that only comes split into several parts (the server's `part_only_episode`) has its own words, not the fallback.
assert.equal(reasonLabel('part_only_episode'), 'Download manually (not supported)')
assert.equal(reasonInfo('part_only_episode').summary, 'This episode only comes split into several parts, which Shiru does not handle.')
assert.equal(eventReasonInfo({ status: 'failed', reason: 'part_only_episode', detail: { served: true } }).label, 'Download manually (not supported)')
{
  const { servedDeliveryFor } = await import('../common/modules/seasonal/grab/servedDelivery.js')
  const served = servedDeliveryFor({ answer: { delivered: null, pass: false, failureReason: 'part_only_episode', retry: { transient: false } }, rows: [] })
  assert.equal(served.reason, 'part_only_episode')
  assert.equal(reasonLabel(served.reason), 'Download manually (not supported)', 'a served answer with this reason shows its words, not the fallback')
}

// 11.4: "still looking" (the server is making the episode's list) has its own words, distinct from "Search service busy".
assert.equal(reasonLabel('index_looking'), 'Still looking for downloads')
assert.equal(reasonInfo('index_looking').summary, 'Shiru is still looking for downloads of this episode. It will try again.')
assert.equal(decisionReasonText('index_looking'), 'Shiru was still looking for downloads')
assert.equal(eventReasonInfo({ status: 'skipped', reason: 'index_looking', detail: { status: 'looking', transient: true } }).label, 'Still looking for downloads')
assert.notEqual(reasonLabel('index_looking'), reasonLabel('index_busy'))

// 4.4 (R456): an upload under a known group's name held back by the 14-day wait (the server's `trusted_upload_expected`) shows the same label as the server, not the fallback.
assert.equal(reasonLabel('trusted_upload_expected'), 'New upload held back')
assert.equal(reasonInfo('trusted_upload_expected').summary, "An upload under a known group's name came from an uploader the site does not mark as trusted, and the episode is less than 14 days old, so Shiru does not download it automatically yet.")
assert.equal(decisionReasonText('trusted_upload_expected'), 'New upload held back')
assert.equal(eventReasonInfo({ status: 'failed', reason: 'trusted_upload_expected', detail: { served: true } }).label, 'New upload held back')
{
  const served = servedDeliveryFor({ answer: { delivered: null, pass: false, failureReason: 'trusted_upload_expected', retry: { transient: false } }, rows: [] })
  assert.equal(served.reason, 'trusted_upload_expected')
  assert.equal(reasonLabel(served.reason), 'New upload held back', 'a served answer with this reason shows its words, not the fallback')
}

console.log('reason-words selftest: ok')
