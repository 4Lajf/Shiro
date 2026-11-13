// Owner 2026-11-13: "Everyone gets a limit of 10." (new installs included; it replaces his "make no seeding limit by default"
// of 10 Nov). The app's real defaults (common/modules/util.js) are read here once as on a PC and once as on Android: 10 on
// both, with finished downloads kept (so the limit deletes nothing). An install that already exists keeps the limit it has
// stored; only a stored "no limit" is moved to 10, once (settingsMoves.js).
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/seeding-default-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { applySettingsMoves, SETTINGS_MOVES_KEY } from '../common/modules/settingsMoves.js'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
// The app's own answer to "which system is this", stood in for: everything else it says is "no".
const support = (android) => stub(`export const SUPPORTS = new Proxy({ isAndroid: ${android}, maxSeeding: 10 }, { get: (target, key) => (key in target ? target[key] : false) })`)
register(stub(`
export async function resolve (specifier, context, next) {
  const android = context.parentURL && context.parentURL.includes('system=android')
  if (specifier === '@/modules/support.js') return { shortCircuit: true, url: android ? ${JSON.stringify(support(true))} : ${JSON.stringify(support(false))} }
  return next(specifier, context)
}`))

const pc = (await import('../common/modules/util.js?system=pc')).defaults
const android = (await import('../common/modules/util.js?system=android')).defaults
assert.equal(pc.seedingLimit, 10, 'a PC: a limit of 10 by default')
assert.equal(android.seedingLimit, 10, 'Android: 10 by default as well')
assert.ok(pc.seedingLimit <= 10 && android.seedingLimit <= 10, 'not above the highest limit the app allows (SUPPORTS.maxSeeding)')
assert.equal(pc.torrentPersist, true, 'finished downloads are kept by default: the limit stops sharing, it deletes nothing')
assert.equal(android.torrentPersist, true, 'and finished downloads are kept by default')
assert.notEqual(android.disableStartupTorrent, pc.disableStartupTorrent, 'the Android defaults were really read as on Android')

// An install that already exists is not changed by the new default: its stored value stands (settings.js merges the stored
// settings over the defaults), and the one-time move, already recorded as done, does not run again.
const stored = { seedingLimit: 2, torrentPersist: false, [SETTINGS_MOVES_KEY]: ['2026-11-11-keep-files-seed-10'] }
const started = { ...android, ...stored }
assert.deepEqual(applySettingsMoves(started, false), ['2026-11-13-seed-limit-10-for-everyone'], 'the 11 Nov move is not repeated; the 13 Nov one runs once')
assert.equal(started.seedingLimit, 2, 'a limit the install already had is kept')
assert.equal(started.torrentPersist, false, 'and so is its Persist Files choice')
// An install that still holds the "no limit" of 10 to 13 Nov starts with 10.
const unlimited = { ...android, seedingLimit: 0, [SETTINGS_MOVES_KEY]: ['2026-11-11-keep-files-seed-10'] }
applySettingsMoves(unlimited, false)
assert.equal(unlimited.seedingLimit, 10)
// A new Android install starts on the defaults and only records the move as done.
const fresh = { ...android }
assert.deepEqual(applySettingsMoves(fresh, true), [])
assert.equal(fresh.seedingLimit, 10)

console.log('seeding-default-selftest: ok (a seeding limit of 10 by default on a PC and on Android)')
process.exit(0)
