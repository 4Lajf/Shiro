/**
 * Selftest for bulk auto-download confirmation gate (`bulkConfirm.js`).
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/bulkConfirm.selftest.mjs
 */
import assert from 'node:assert/strict'
import {
  BULK_CONFIRM_THRESHOLD,
  bulkGrabPrompt,
  registerBulkConfirmUi,
  isBulkConfirmUiMounted,
  needsBulkConfirm,
  confirmBulkGrab,
  resolveBulkGrab
} from './bulkConfirm.js'

const makeTargets = (n) => Array.from({ length: n }, (_, i) => ({
  anilistId: 1000 + i,
  nextEpisode: i + 1,
  displayTitle: `Show ${i + 1}`
}))

assert.equal(BULK_CONFIRM_THRESHOLD, 5)
assert.equal(needsBulkConfirm(makeTargets(4)), false)
assert.equal(needsBulkConfirm(makeTargets(5)), true)
assert.equal(needsBulkConfirm(makeTargets(8)), true)

// Headless (no UI mounted): auto-approves immediately so tests never hang.
assert.equal(isBulkConfirmUiMounted(), false)
{
  const targets = makeTargets(6)
  const approved = await confirmBulkGrab(targets)
  assert.deepEqual(approved, targets)
  assert.equal(bulkGrabPrompt.value, null)
}

// With UI mounted: < 5 targets auto-approve without opening the dialog.
const unregister = registerBulkConfirmUi()
assert.equal(isBulkConfirmUiMounted(), true)
{
  const four = makeTargets(4)
  const approved = await confirmBulkGrab(four)
  assert.deepEqual(approved, four)
  assert.equal(bulkGrabPrompt.value, null)
}

// With UI mounted: >= 5 targets open the dialog and return the user's chosen subset.
{
  const six = makeTargets(6)
  const pending = confirmBulkGrab(six, { overflowCount: 2, source: 'auto' })
  assert.ok(bulkGrabPrompt.value, 'dialog prompt is open')
  assert.equal(bulkGrabPrompt.value.targets.length, 6)
  assert.equal(bulkGrabPrompt.value.overflowCount, 2)
  assert.equal(bulkGrabPrompt.value.source, 'auto')

  const chosen = [six[0], six[2], six[4]]
  resolveBulkGrab(chosen)
  assert.equal(bulkGrabPrompt.value, null)
  assert.deepEqual(await pending, chosen)
}

// Cancelling resolves to an empty array.
{
  const five = makeTargets(5)
  const pending = confirmBulkGrab(five, { source: 'manual' })
  assert.equal(bulkGrabPrompt.value?.source, 'manual')
  resolveBulkGrab([])
  assert.deepEqual(await pending, [])
}

unregister()
assert.equal(isBulkConfirmUiMounted(), false)

console.log('bulkConfirm selftest: ok')
