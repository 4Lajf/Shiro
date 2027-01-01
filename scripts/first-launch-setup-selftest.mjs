// First-launch setup modal gating & patch tests.
// Run: node --experimental-default-type=module scripts/first-launch-setup-selftest.mjs
import assert from 'node:assert/strict'
import { shouldShowFirstLaunchSetup, buildFirstLaunchPatch, createServerKeys } from '../common/modules/firstLaunchSetup.js'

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

// 5. Fresh Android TV install (no unattended download records, not paired yet) -> shows setup modal once.
assert.equal(
  shouldShowFirstLaunchSetup(
    { firstLaunchDone: false, downloadFolderAsked: false, seasonal: { autoGrab: false, autoGrabOffered: false } },
    { keepsDownloadRecords: false, isAndroid: true }
  ),
  true
)

// 5b. Fresh Android Phone install -> shows setup modal once.
assert.equal(
  shouldShowFirstLaunchSetup(
    { firstLaunchDone: false, downloadFolderAsked: false, seasonal: { autoGrab: false, autoGrabOffered: false } },
    { keepsDownloadRecords: true, isAndroid: true }
  ),
  true
)

// 5c. Existing Android TV install already paired to a remote server -> does not nag.
assert.equal(
  shouldShowFirstLaunchSetup(
    { firstLaunchDone: false, remoteServer: { url: 'http://192.168.1.15:8789', token: 'paired-token' } },
    { keepsDownloadRecords: false, isAndroid: true }
  ),
  false
)

// 5d. Android install after firstLaunchDone -> never shows again.
assert.equal(
  shouldShowFirstLaunchSetup(
    { firstLaunchDone: true, remoteServer: {} },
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

// 9. Relaunch skip changes nothing, preserving already-configured state.
assert.deepEqual(
  buildFirstLaunchPatch({ action: 'skip', relaunch: true, autoGrab: true, downloadFolder: 'D:/Anime' }),
  {
    settingsPatch: {},
    seasonalPatch: {}
  }
)

// 10. Save with advanced home media server & paired settings sync options writes all fields cleanly (desktop relaunch).
assert.deepEqual(
  buildFirstLaunchPatch({
    action: 'save',
    relaunch: true,
    autoGrab: true,
    downloadFolder: 'D:/Anime',
    lanLibrarySync: true,
    remoteStreamQuality: '720p',
    remoteNotifyNewEpisodes: true,
    remoteServerPatch: { syncSettings: true, syncProfile: true }
  }),
  {
    settingsPatch: {
      torrentPathNew: 'D:/Anime',
      downloadFolderAsked: true,
      lanLibrarySync: true,
      remoteStreamQuality: '720p',
      remoteNotifyNewEpisodes: true,
      remoteServerPatch: { syncSettings: true, syncProfile: true }
    },
    seasonalPatch: { autoGrab: true }
  }
)

// 11. Android save includes offline prefetch & storage limit fields cleanly.
assert.deepEqual(
  buildFirstLaunchPatch({
    action: 'save',
    relaunch: true,
    isAndroid: true,
    keepsDownloadRecords: false,
    smartPrefetchOffline: true,
    smartPrefetchCount: 3,
    offlineMaxGb: 12,
    remoteServerPatch: { syncSettings: true }
  }),
  {
    settingsPatch: {
      smartPrefetchOffline: true,
      smartPrefetchCount: 3,
      offlineMaxGb: 12,
      remoteServerPatch: { syncSettings: true }
    },
    seasonalPatch: {}
  }
)

// 12. Save with chineseAnime mode persists valid values and ignores invalid ones.
assert.deepEqual(
  buildFirstLaunchPatch({ action: 'save', relaunch: true, chineseAnime: 'popular' }),
  {
    settingsPatch: { chineseAnime: 'popular' },
    seasonalPatch: { autoGrab: false }
  }
)
assert.deepEqual(
  buildFirstLaunchPatch({ action: 'save', relaunch: true, chineseAnime: 'invalid' }),
  {
    settingsPatch: {},
    seasonalPatch: { autoGrab: false }
  }
)

// 13. Save with logoLang persists valid values and ignores invalid ones.
assert.deepEqual(
  buildFirstLaunchPatch({ action: 'save', relaunch: true, logoLang: 'english' }),
  {
    settingsPatch: { logoLang: 'english' },
    seasonalPatch: { autoGrab: false }
  }
)
assert.deepEqual(
  buildFirstLaunchPatch({ action: 'save', relaunch: true, logoLang: 'japanese' }),
  {
    settingsPatch: { logoLang: 'japanese' },
    seasonalPatch: { autoGrab: false }
  }
)
assert.deepEqual(
  buildFirstLaunchPatch({ action: 'save', relaunch: true, logoLang: 'invalid' }),
  {
    settingsPatch: {},
    seasonalPatch: { autoGrab: false }
  }
)

// 14. A server's key never goes along to another address typed over its own, however it was entered, and is there again at its own.
{
  const fields = (token = '') => ({ token, username: '', password: '' })
  const [a, b] = ['http://192.168.1.50:8789', 'http://192.168.1.60:8096']
  // Saved before the window opened.
  const saved = createServerKeys(a)
  assert.deepEqual(saved.at(b, fields('key of a')), fields())
  assert.deepEqual(saved.at(b, fields('typed for b')), fields('typed for b'))
  assert.deepEqual(saved.at(a + '/', fields('typed for b')), fields('key of a'))
  // Paired or signed in within the window.
  const paired = createServerKeys('')
  paired.hold(a)
  assert.deepEqual(paired.at(b, fields('key of a')), fields())
  // The address emptied in between.
  const emptied = createServerKeys(a)
  assert.deepEqual(emptied.at('', fields('key of a')), fields())
  assert.deepEqual(emptied.at(b, fields()), fields())
  // A key filled in before any address is for the first one only.
  const first = createServerKeys('')
  assert.deepEqual(first.at(a, fields('typed first')), fields('typed first'))
  assert.deepEqual(first.at(b, fields('typed first')), fields())
}

console.log('first-launch-setup selftest: PASS')
