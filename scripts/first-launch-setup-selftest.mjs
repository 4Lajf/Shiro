// First-launch setup modal gating & patch tests.
// Run: node --experimental-default-type=module scripts/first-launch-setup-selftest.mjs
import assert from 'node:assert/strict'
import { shouldShowFirstLaunchSetup, buildFirstLaunchPatch } from '../common/modules/firstLaunchSetup.js'

// 1. Fresh desktop install -> shows setup modal.
assert.equal(
  shouldShowFirstLaunchSetup({
    firstLaunchDone: false,
    downloadFolderAsked: false,
    torrentPathNew: undefined,
    seasonal: { autoGrab: false, autoGrabOffered: false }
  }),
  true
)

// 2. Existing configured desktop install (already chose folder + enabled autoGrab) -> does not nag.
assert.equal(
  shouldShowFirstLaunchSetup({
    firstLaunchDone: false,
    downloadFolderAsked: true,
    torrentPathNew: 'D:/Anime',
    seasonal: { autoGrab: true, autoGrabOffered: false }
  }),
  false
)

// 3. Existing desktop install that answered both questions previously -> does not nag.
assert.equal(
  shouldShowFirstLaunchSetup({
    firstLaunchDone: false,
    downloadFolderAsked: true,
    torrentPathNew: '',
    seasonal: { autoGrab: false, autoGrabOffered: true }
  }),
  false
)

// 4. Already completed or skipped -> never shows again.
assert.equal(
  shouldShowFirstLaunchSetup({
    firstLaunchDone: true,
    downloadFolderAsked: false,
    seasonal: { autoGrab: false, autoGrabOffered: false }
  }),
  false
)

// 5. Android without unattended download records -> skipped.
assert.equal(
  shouldShowFirstLaunchSetup(
    { firstLaunchDone: false, downloadFolderAsked: false, seasonal: { autoGrab: false, autoGrabOffered: false } },
    { keepsDownloadRecords: false, isAndroid: true }
  ),
  false
)

// 6. Save with folder + autoGrab ON sets all fields cleanly.
assert.deepEqual(
  buildFirstLaunchPatch({ action: 'save', autoGrab: true, downloadFolder: 'D:/Anime' }),
  {
    settingsPatch: { firstLaunchDone: true, torrentPathNew: 'D:/Anime', downloadFolderAsked: true },
    seasonalPatch: { autoGrabOffered: true, autoGrab: true }
  }
)

// 7. Save keeping temporary folder + autoGrab OFF marks both answered.
assert.deepEqual(
  buildFirstLaunchPatch({ action: 'save', autoGrab: false, downloadFolder: '' }),
  {
    settingsPatch: { firstLaunchDone: true, downloadFolderAsked: true },
    seasonalPatch: { autoGrabOffered: true, autoGrab: false }
  }
)

// 8. Skip marks firstLaunchDone & autoGrabOffered without silently approving the temporary folder.
assert.deepEqual(
  buildFirstLaunchPatch({ action: 'skip', autoGrab: true, downloadFolder: '' }),
  {
    settingsPatch: { firstLaunchDone: true },
    seasonalPatch: { autoGrabOffered: true }
  }
)

console.log('first-launch-setup selftest: PASS')
