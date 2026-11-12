// Owner 2026-11-10: "make no seeding limit by default". On Android the default was 2, and with "Persist Files" off a played
// release past the limit is deleted (client/lib/finishedShelf.js). The app's real defaults (common/modules/util.js) are read
// here once as on a PC and once as on Android: no limit on either. An install that already exists keeps what it has stored: the
// one-time move (settingsMoves.js, owner 2026-11-11 "change / And seeding limit to 10") is the only thing that changes it.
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
assert.equal(pc.seedingLimit, 0, 'a PC: no limit by default')
assert.equal(android.seedingLimit, 0, 'Android: no limit by default either')
assert.equal(android.torrentPersist, true, 'and finished downloads are kept by default')
assert.notEqual(android.disableStartupTorrent, pc.disableStartupTorrent, 'the Android defaults were really read as on Android')

// An install that already exists is not changed by the new default: its stored value stands (settings.js merges the stored
// settings over the defaults), and the one-time move, already recorded as done, does not run again.
const stored = { seedingLimit: 2, torrentPersist: false, [SETTINGS_MOVES_KEY]: ['2026-11-11-keep-files-seed-10'] }
const started = { ...android, ...stored }
assert.deepEqual(applySettingsMoves(started, false), [], 'the one-time move is not repeated')
assert.equal(started.seedingLimit, 2, 'a limit the install already had is kept')
// A new Android install starts on the defaults and only records the move as done.
const fresh = { ...android }
assert.deepEqual(applySettingsMoves(fresh, true), [])
assert.equal(fresh.seedingLimit, 0)

console.log('seeding-default-selftest: ok (no seeding limit by default on a PC and on Android)')
process.exit(0)
