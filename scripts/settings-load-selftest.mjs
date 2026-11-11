// What a start does to the settings an install already has: the real common/modules/settings.js loaded over stored settings.
//   - an older install is moved once to Persist Files on and a sharing limit of 10 (owner 2026-11-11), a later choice of the
//     viewer stays, and a fresh install starts on the current defaults;
//   - trackers that no longer exist are dropped from a saved tracker list.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/settings-load-selftest.mjs
import assert from 'node:assert/strict'
import { loadSettings } from './settings-load.testkit.mjs'
import { SETTINGS_MOVES_KEY } from '../common/modules/settingsMoves.js'

let passed = 0
async function ok (name, fn) {
  await fn()
  passed++
  console.log(`  ok ${name}`)
}

try {
  let afterMove
  await ok('an older install (Persist Files off, limit 5) starts with Persist Files on and a limit of 10, and its other settings as saved', async () => {
    const { value } = await loadSettings({ torrentPersist: false, seedingLimit: 5, playerSeek: 7 })
    assert.equal(value.torrentPersist, true)
    assert.equal(value.seedingLimit, 10)
    assert.equal(value.playerSeek, 7, 'another saved setting is untouched')
    assert.ok(Array.isArray(value[SETTINGS_MOVES_KEY]) && value[SETTINGS_MOVES_KEY].length >= 1, 'the move is remembered in the settings themselves')
    afterMove = value
  })

  await ok('the viewer changes them afterwards: the next start keeps the viewer\'s choice', async () => {
    const { value } = await loadSettings({ ...afterMove, torrentPersist: false, seedingLimit: 3 })
    assert.equal(value.torrentPersist, false)
    assert.equal(value.seedingLimit, 3)
  })

  await ok('a fresh install starts on the current defaults, and its later starts are not moved either', async () => {
    const { defaults } = await import('../common/modules/util.js')
    const first = await loadSettings(undefined)
    assert.equal(first.value.torrentPersist, defaults.torrentPersist)
    assert.equal(first.value.seedingLimit, defaults.seedingLimit)
    assert.notEqual(defaults.seedingLimit, 10, 'the default is not the moved value, so the checks above and below can tell them apart')
    const later = await loadSettings({ ...first.value, seedingLimit: defaults.seedingLimit })
    assert.equal(later.value.seedingLimit, defaults.seedingLimit, 'no move on the second start of a fresh install')
    assert.equal(later.value.torrentPersist, defaults.torrentPersist)
  })

  await ok('a saved tracker list loses the trackers that no longer exist and keeps the rest, the viewer\'s own entries included', async () => {
    const saved = ['http://anidex.moe:6969/announce', 'http://nyaa.tracker.wf:7777/announce', 'wss://tracker.btorrent.xyz/', 'my-own-entry']
    const { value } = await loadSettings({ trackers: saved })
    assert.deepEqual(value.trackers, ['http://nyaa.tracker.wf:7777/announce', 'my-own-entry'])
  })

  console.log(`settings-load selftest: ${passed} passed`)
  process.exit(0)
} catch (error) {
  console.error(error)
  process.exit(1)
}
