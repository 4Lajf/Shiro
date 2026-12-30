/**
 * Selftest for bulk auto-download confirmation gate (`bulkConfirm.js`).
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/bulkConfirm.selftest.mjs
 */
import assert from 'node:assert/strict'
import {
  BULK_CONFIRM_THRESHOLD,
  bulkGrabPrompt,
  registerBulkConfirmUi,
  isBulkConfirmUiMounted,
  needsBulkConfirm,
  needsMissingConfirm,
  needsPackConfirm,
  estimateBulkDownloadBytes,
  assessDiskFit,
  confirmBulkGrab,
  confirmDownloadPlan,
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

// Storage-aware estimation and disk fit checks.
{
  const GB = 1024 ** 3
  const eps = [
    { anilistId: 1, nextEpisode: 1, duration: 24 },
    { anilistId: 1, nextEpisode: 2, duration: 48 },
    { anilistId: 1, nextEpisode: 3, exactBytes: 2 * GB }
  ]
  const estStandard = estimateBulkDownloadBytes(eps, { sizeBand: 'standard' })
  assert.ok(estStandard.minBytes > 2 * GB && estStandard.maxBytes > estStandard.minBytes && estStandard.isExact === false && estStandard.count === 3)
  const estTiny = estimateBulkDownloadBytes(eps, { sizeBand: 'tiny' })
  const estHuge = estimateBulkDownloadBytes(eps, { sizeBand: 'huge' })
  assert.ok(estTiny.maxBytes < estStandard.maxBytes && estStandard.maxBytes < estHuge.maxBytes, 'size bands scale estimated episodes')

  assert.equal(assessDiskFit({ minBytes: 4 * GB, maxBytes: 4 * GB, freeBytes: 80 * GB, totalBytes: 500 * GB }).severity, 'ok')
  assert.equal(assessDiskFit({ minBytes: 4 * GB, maxBytes: 4 * GB, freeBytes: 5 * GB, totalBytes: 500 * GB }).severity, 'low')
  assert.equal(assessDiskFit({ minBytes: 6 * GB, maxBytes: 6 * GB, freeBytes: 5 * GB, totalBytes: 500 * GB }).severity, 'insufficient')
  assert.equal(assessDiskFit({ minBytes: 3 * GB, maxBytes: 3 * GB, freeBytes: 5 * GB, totalBytes: 500 * GB, queuedBytes: 3 * GB }).severity, 'insufficient', 'existing queued bytes count against free space')
  assert.equal(assessDiskFit({ minBytes: 3 * GB, maxBytes: 3 * GB, freeBytes: null }).severity, 'unknown')

  assert.equal(needsMissingConfirm([{ anilistId: 1, nextEpisode: 1 }], { sizeBand: 'standard', freeBytes: 100 * GB }), false)
  assert.equal(needsMissingConfirm([{ anilistId: 1, nextEpisode: 1 }, { anilistId: 1, nextEpisode: 2 }], { freeBytes: 100 * GB }), true)
  assert.equal(needsMissingConfirm([{ anilistId: 1, nextEpisode: 1, exactBytes: 3 * GB }], { freeBytes: 100 * GB }), true)
  assert.equal(needsMissingConfirm([{ anilistId: 1, nextEpisode: 1 }], { freeBytes: 1 * GB }), true)
  assert.equal(needsPackConfirm(2 * GB, { freeBytes: 100 * GB }), false)
  assert.equal(needsPackConfirm(6 * GB, { freeBytes: 100 * GB }), true)
  assert.equal(needsPackConfirm(2 * GB, { freeBytes: 3 * GB }), true)
}

// Structured confirmDownloadPlan with sizeOverride & cancel.
{
  const two = makeTargets(2)
  const pending = confirmDownloadPlan({
    mode: 'show',
    title: 'Download entire anime',
    targets: two,
    sizeBand: 'standard'
  })
  assert.equal(bulkGrabPrompt.value?.mode, 'show')
  resolveBulkGrab({ confirmed: true, targets: [two[0]], sizeOverride: 'tiny' })
  const decision = await pending
  assert.deepEqual(decision, { confirmed: true, targets: [two[0]], sizeOverride: 'tiny' })
}

unregister()
assert.equal(isBulkConfirmUiMounted(), false)

console.log('bulkConfirm selftest: ok')
