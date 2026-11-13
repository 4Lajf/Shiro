// One-time settings moves for installs that exist (common/modules/settingsMoves.js): Persist Files on and a seeding limit of 10
// (owner 2026-11-11), and a limit of 10 for an install that still holds "no limit" (owner 2026-11-13: "Everyone gets a limit of 10.").
import assert from 'node:assert/strict'
import { applySettingsMoves, SETTINGS_MOVES_KEY } from '../common/modules/settingsMoves.js'

const ID = '2026-11-11-keep-files-seed-10'
const EVERYONE = '2026-11-13-seed-limit-10-for-everyone'
// What a start stores and the next start reads back.
const restart = (settings) => JSON.parse(JSON.stringify(settings))

// An older install: Persist Files off, seeding limit 5 -> On and 10, once.
const old = { torrentPersist: false, seedingLimit: 5, other: 'kept' }
assert.deepEqual(applySettingsMoves(old, false), [ID, EVERYONE])
assert.equal(old.torrentPersist, true)
assert.equal(old.seedingLimit, 10)
assert.equal(old.other, 'kept')
assert.deepEqual(old[SETTINGS_MOVES_KEY], [ID, EVERYONE])

// The user changes them afterwards: the next start keeps the user's choice.
const later = { ...restart(old), torrentPersist: false, seedingLimit: 3 }
assert.deepEqual(applySettingsMoves(later, false), [])
assert.equal(later.torrentPersist, false)
assert.equal(later.seedingLimit, 3)

// A fresh install (or an account's first start) keeps the current defaults and records the moves, so its later starts never get
// them: a viewer who then chooses "no limit" keeps it.
const fresh = { torrentPersist: true, seedingLimit: 10 }
assert.deepEqual(applySettingsMoves(fresh, true), [])
assert.equal(fresh.torrentPersist, true)
assert.equal(fresh.seedingLimit, 10)
assert.deepEqual(fresh[SETTINGS_MOVES_KEY], [ID, EVERYONE])
const freshLater = { ...restart(fresh), seedingLimit: 0 }
assert.deepEqual(applySettingsMoves(freshLater, false), [])
assert.equal(freshLater.seedingLimit, 0, 'the viewer\'s own "no limit" stays')

// An install that began between 10 and 13 Nov: no limit (the default of those days), the first move recorded at its first start
// and never applied. It gets 10, once.
const between = { torrentPersist: true, seedingLimit: 0, [SETTINGS_MOVES_KEY]: [ID] }
assert.deepEqual(applySettingsMoves(between, false), [EVERYONE])
assert.equal(between.seedingLimit, 10)
assert.equal(between.torrentPersist, true)
const betweenLater = { ...restart(between), seedingLimit: 0 }
assert.deepEqual(applySettingsMoves(betweenLater, false), [])
assert.equal(betweenLater.seedingLimit, 0, 'set to "no limit" by the viewer afterwards: it stays')
// An install the first move brought to 10, and one whose viewer chose another limit since: untouched (only "no limit" is moved).
for (const limit of [10, 3, 1]) {
  const moved = { torrentPersist: false, seedingLimit: limit, [SETTINGS_MOVES_KEY]: [ID] }
  assert.deepEqual(applySettingsMoves(moved, false), [EVERYONE], 'the move runs once and finds nothing to change')
  assert.equal(moved.seedingLimit, limit)
  assert.equal(moved.torrentPersist, false, 'and it never touches Persist Files')
}
// A stored value that is no number at all counts as "no limit".
const odd = { seedingLimit: null, [SETTINGS_MOVES_KEY]: [ID] }
applySettingsMoves(odd, false)
assert.equal(odd.seedingLimit, 10)

// A damaged marker counts as no moves done; other ids in it are kept.
const damaged = { torrentPersist: false, seedingLimit: 5, [SETTINGS_MOVES_KEY]: 'nonsense' }
assert.deepEqual(applySettingsMoves(damaged, false), [ID, EVERYONE])
assert.equal(damaged.seedingLimit, 10)
const otherIds = { torrentPersist: false, seedingLimit: 5, [SETTINGS_MOVES_KEY]: ['some-later-move'] }
applySettingsMoves(otherIds, false)
assert.deepEqual(otherIds[SETTINGS_MOVES_KEY], ['some-later-move', ID, EVERYONE])

console.log('settings-moves selftest: PASS')
