// One-time settings move for older installs (owner 2026-11-11: Persist Files on, seeding limit 10), common/modules/settingsMoves.js.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { applySettingsMoves, SETTINGS_MOVES_KEY } from '../common/modules/settingsMoves.js'

const ID = '2026-11-11-keep-files-seed-10'
// What a start stores and the next start reads back.
const restart = (settings) => JSON.parse(JSON.stringify(settings))

// An older install: Persist Files off, seeding limit 5 -> On and 10, once.
const old = { torrentPersist: false, seedingLimit: 5, other: 'kept' }
assert.deepEqual(applySettingsMoves(old, false), [ID])
assert.equal(old.torrentPersist, true)
assert.equal(old.seedingLimit, 10)
assert.equal(old.other, 'kept')
assert.deepEqual(old[SETTINGS_MOVES_KEY], [ID])

// The user changes them afterwards: the next start keeps the user's choice.
const later = { ...restart(old), torrentPersist: false, seedingLimit: 3 }
assert.deepEqual(applySettingsMoves(later, false), [])
assert.equal(later.torrentPersist, false)
assert.equal(later.seedingLimit, 3)

// A fresh install (or an account's first start) keeps the current defaults and records the move, so its later starts never get it.
const fresh = { torrentPersist: true, seedingLimit: 0 }
assert.deepEqual(applySettingsMoves(fresh, true), [])
assert.equal(fresh.torrentPersist, true)
assert.equal(fresh.seedingLimit, 0)
const freshLater = restart(fresh)
assert.deepEqual(applySettingsMoves(freshLater, false), [])
assert.equal(freshLater.seedingLimit, 0)

// A damaged marker counts as no moves done; other ids in it are kept.
const damaged = { torrentPersist: false, seedingLimit: 5, [SETTINGS_MOVES_KEY]: 'nonsense' }
assert.deepEqual(applySettingsMoves(damaged, false), [ID])
assert.equal(damaged.seedingLimit, 10)
const otherIds = { torrentPersist: false, seedingLimit: 5, [SETTINGS_MOVES_KEY]: ['some-later-move'] }
applySettingsMoves(otherIds, false)
assert.deepEqual(otherIds[SETTINGS_MOVES_KEY], ['some-later-move', ID])

// The app calls it while building its starting settings, before the settings store is made, and tells a fresh install by the
// stored settings being the defaults object itself: what the cache hands back when nothing was stored (util.js generalDefaults).
const settingsSrc = readFileSync(new URL('../common/modules/settings.js', import.meta.url), 'utf8')
const call = settingsSrc.indexOf('applySettingsMoves(initialSettings, storedSettings === defaults)')
assert.ok(call > 0, 'settings.js calls applySettingsMoves on the starting settings')
assert.ok(settingsSrc.includes("import { applySettingsMoves } from '@/modules/settingsMoves.js'"), 'settings.js imports applySettingsMoves')
assert.ok(settingsSrc.indexOf('export const settings = writable(initialSettings)') > call, 'the move runs before the settings store is made')
const utilSrc = readFileSync(new URL('../common/modules/util.js', import.meta.url), 'utf8')
assert.match(utilSrc, /export const generalDefaults = \{[^}]*\n\s*settings: defaults,/, 'nothing stored hands back the defaults object itself')
assert.match(readFileSync(new URL('../common/modules/cache.js', import.meta.url), 'utf8'), /writable\(\{ \.\.\.generalDefaults, \.\.\.deepClone\(data\) \}\)/)

console.log('settings-moves selftest: PASS')
