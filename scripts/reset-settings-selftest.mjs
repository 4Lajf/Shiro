// Reset to Defaults preservation tests: keeps downloads, offline sync queues, and paired media server tokens.
// Run: node --experimental-default-type=module scripts/reset-settings-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildResetSettingsValue, PRESERVED_GENERAL_KEYS } from '../common/modules/resetSettings.js'

const defaultSettings = {
  rssQuality: '1080',
  playerSeek: 5,
  presetTheme: 'default-dark',
  firstLaunchDone: false,
  remoteServer: {
    enabled: false,
    mode: 'pc',
    url: '',
    fallbackUrl: '',
    token: '',
    serverName: '',
    deviceId: '',
    syncProfile: true,
    syncSettings: false
  }
}

// 1. Resets normal preferences while preserving active remoteServer pairing & firstLaunchDone.
const resetPaired = buildResetSettingsValue(
  {
    ...defaultSettings,
    rssQuality: '720',
    playerSeek: 25,
    presetTheme: 'default-amoled',
    firstLaunchDone: true,
    remoteServer: {
      enabled: true,
      mode: 'pc',
      url: 'http://192.168.1.15:8789',
      fallbackUrl: 'http://100.64.0.10:8789',
      token: 'secret-pair-token',
      serverName: 'Home PC',
      deviceId: 'tv-living-room',
      serverKind: 'shiro-pc',
      mac: 'AA:BB:CC:DD:EE:FF',
      tvWolRelay: 'https://relay.example/wake',
      syncProfile: true,
      syncSettings: true
    }
  },
  defaultSettings
)

assert.equal(resetPaired.rssQuality, '1080', 'viewing preference resets to default')
assert.equal(resetPaired.playerSeek, 5, 'player seek resets to default')
assert.equal(resetPaired.presetTheme, 'default-dark', 'theme resets to default')
assert.equal(resetPaired.firstLaunchDone, true, 'firstLaunchDone preserved so reset does not re-trap user')
assert.equal(resetPaired.remoteServer.enabled, true, 'paired server enabled flag preserved')
assert.equal(resetPaired.remoteServer.url, 'http://192.168.1.15:8789', 'paired server URL preserved')
assert.equal(resetPaired.remoteServer.fallbackUrl, 'http://100.64.0.10:8789', 'fallback URL preserved')
assert.equal(resetPaired.remoteServer.token, 'secret-pair-token', 'pairing token preserved')
assert.equal(resetPaired.remoteServer.deviceId, 'tv-living-room', 'deviceId preserved')
assert.equal(resetPaired.remoteServer.serverKind, 'shiro-pc', 'serverKind preserved')
assert.equal(resetPaired.remoteServer.mac, 'AA:BB:CC:DD:EE:FF', 'WoL MAC preserved')
assert.equal(resetPaired.remoteServer.tvWolRelay, 'https://relay.example/wake', 'tvWolRelay preserved')
assert.equal(resetPaired.remoteServer.syncSettings, false, 'non-pairing syncSettings preference resets to default')

// Each kind of server keeps all it needs to connect: a sign-in by name and password has no token.
for (const signIn of [
  { mode: 'webdav', username: 'me', password: 'pass' },
  { mode: 'http-index', username: 'me', password: 'pass' },
  { mode: 'jellyfin', token: 'key', userId: 'user-1' },
  { mode: 'emby', token: 'key', userId: 'user-1' },
  { mode: 'plex', token: 'key' },
  { mode: 'custom', token: 'key' },
  { mode: 'pc', token: 'key', wakeUrl: 'http://192.168.1.2:8790/wake', fallbackUrl: 'http://100.64.0.10:8789' }
]) {
  const server = { enabled: true, modeChosen: true, url: 'http://192.168.1.15:5005', ...signIn }
  const { remoteServer } = buildResetSettingsValue({ ...defaultSettings, remoteServer: server }, defaultSettings)
  for (const [key, value] of Object.entries(server)) assert.equal(remoteServer[key], value, `${signIn.mode}: ${key}`)
}

// 2. Unpaired install resets remoteServer cleanly to default.
const resetUnpaired = buildResetSettingsValue({ ...defaultSettings, playerSeek: 15, firstLaunchDone: false }, defaultSettings)
assert.equal(resetUnpaired.playerSeek, 5)
assert.equal(resetUnpaired.firstLaunchDone, false)
assert.equal(resetUnpaired.remoteServer.token, '')

// 3. Static wiring check: cache.js resetSettings does NOT wipe caches.GENERAL (preserving downloads & offline sync queues).
const cacheSrc = readFileSync(new URL('../common/modules/cache.js', import.meta.url), 'utf8')
const fnStart = cacheSrc.indexOf('async resetSettings()')
assert.ok(fnStart > 0, 'cache.js has resetSettings()')
const fnBody = cacheSrc.slice(fnStart, cacheSrc.indexOf('async resetHistory()', fnStart))
assert.ok(!fnBody.includes('await reset('), 'resetSettings must not wipe the whole GENERAL store')
assert.ok(fnBody.includes('buildResetSettingsValue('), 'resetSettings uses buildResetSettingsValue')
assert.ok(fnBody.includes("['settings', nextSettings]"), 'resetSettings passes [key, value] tuples to putMany')

for (const k of ['sync', 'syncQueueAni', 'syncQueueMal', 'loadedTorrent', 'stagingTorrents', 'seedingTorrents', 'completedTorrents']) {
  assert.ok(PRESERVED_GENERAL_KEYS.includes(k), `PRESERVED_GENERAL_KEYS includes ${k}`)
}

// 4. FirstLaunchSetupModal subscribes to firstLaunchSetupRequest outside a $: reactive pass so advancedSteps recomputes on TV/Phone.
const setupModalSrc = readFileSync(new URL('../common/components/FirstLaunchSetupModal.svelte', import.meta.url), 'utf8')
assert.ok(setupModalSrc.includes('firstLaunchSetupRequest.subscribe('), 'FirstLaunchSetupModal subscribes to relaunch requests cleanly')
assert.ok(!setupModalSrc.includes('$: if (!kit && $firstLaunchSetupRequest'), 'no Svelte 4 reactive-order cycle on relaunch')

// 5. Reset Notifications clears the NOTIFICATIONS IndexedDB store (matching resetHistory), not only in-memory state.
const rnStart = cacheSrc.indexOf('async resetNotifications()')
assert.ok(rnStart > 0, 'cache.js has async resetNotifications()')
const rnBody = cacheSrc.slice(rnStart, cacheSrc.indexOf('read(cache, key)', rnStart))
assert.ok(
  rnBody.includes('await reset(this.#getDatabase(caches.NOTIFICATIONS), caches.NOTIFICATIONS)'),
  'resetNotifications clears the NOTIFICATIONS IndexedDB object store'
)
const notifMgrSrc = readFileSync(new URL('../common/modules/notification/manager.js', import.meta.url), 'utf8')
assert.ok(notifMgrSrc.includes('return cache.resetNotifications()'), 'notification manager delegates resetNotifications to cache.resetNotifications()')

console.log('reset-settings selftest: ok')
