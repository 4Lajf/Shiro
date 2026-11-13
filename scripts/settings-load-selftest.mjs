// What a start does to the settings an install already has: the real common/modules/settings.js loaded over stored settings.
//   - an older install is moved once to Persist Files on and a sharing limit of 10 (owner 2026-11-11), a later choice of the
//     viewer stays, and a fresh install starts on the current defaults (a limit of 10: owner 2026-11-13);
//   - an install that still holds "no limit" from the days it was the default starts with 10, once;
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
    assert.equal(defaults.seedingLimit, 10, 'a new install shares at most 10 finished downloads')
    // The viewer of that install chooses "no limit" and Persist Files off: a move would bring back 10 and on; none runs.
    const later = await loadSettings({ ...first.value, seedingLimit: 0, torrentPersist: false })
    assert.equal(later.value.seedingLimit, 0, 'no move on a later start of a fresh install')
    assert.equal(later.value.torrentPersist, false)
  })

  await ok('an install that began while "no limit" was the default (10 to 13 Nov) starts with a limit of 10, once', async () => {
    const stored = { seedingLimit: 0, torrentPersist: true, playerSeek: 7, [SETTINGS_MOVES_KEY]: ['2026-11-11-keep-files-seed-10'] }
    const { value } = await loadSettings(stored)
    assert.equal(value.seedingLimit, 10)
    assert.equal(value.playerSeek, 7, 'another saved setting is untouched')
    const again = await loadSettings({ ...value, seedingLimit: 0 })
    assert.equal(again.value.seedingLimit, 0, 'the viewer sets "no limit" afterwards: it stays')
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
