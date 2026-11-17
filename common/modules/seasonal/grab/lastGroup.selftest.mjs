/**
 * The "Last group" setting (owner 2026-11-13 R334, its words R495, "One after another" folded in R426): `grabPrefs.js`
 * `lastGroupWaitMins`, `lastGroupWait` and `lastGroupHold`, the gate client.js runs before an automatic download is taken.
 *
 * - "Prefer" (`groupPriority: 'equivalent'`, the default): another group than the last one waits 1 hour after the episode aired
 *   (the default), then is taken; the last group's own release is never held.
 * - "Always wait" (`groupPriority: 'ladder'`): the wait is not read (the server's ladder takes only your groups).
 * - A download by hand, a second download beside one, a show with no last group, an episode with no airing time: never held.
 * - The wait is never sent to the server (`rankPrefsFor` leaves `lastGroupWaitMins` out).
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/lastGroup.selftest.mjs
 */
import assert from 'node:assert/strict'
import { DEFAULT_SEASONAL } from '../defaults.js'
import { lastGroupWaitMins, lastGroupWait, lastGroupHold, LAST_GROUP_WAIT_DEFAULT_MINS } from './grabPrefs.js'
import { rankPrefsFor } from './rankPrefs.js'

const HOUR = 3_600_000
const aired = Date.UTC(2026, 10, 14, 15, 0)

// The default is one hour, also for a setting that holds nothing or nonsense.
assert.equal(DEFAULT_SEASONAL.lastGroupWaitMins, 60)
assert.equal(LAST_GROUP_WAIT_DEFAULT_MINS, 60)
assert.equal(lastGroupWaitMins({}), 60)
assert.equal(lastGroupWaitMins({ lastGroupWaitMins: 'x' }), 60)
assert.equal(lastGroupWaitMins({ lastGroupWaitMins: -5 }), 60)
assert.equal(lastGroupWaitMins({ lastGroupWaitMins: 0 }), 0)
assert.equal(lastGroupWaitMins({ lastGroupWaitMins: 90 }), 90)
assert.equal(lastGroupWaitMins({ lastGroupWaitMins: 99999 }), 10080)

// Prefer: waits until an hour after airing.
const prefer = { groupPriority: 'equivalent' }
assert.deepEqual(lastGroupWait({ lastGroup: 'Erai-raws', airedAt: aired, settings: prefer, now: aired + 30 * 60_000 }),
  { mode: 'prefer', waiting: true, until: aired + HOUR })
assert.equal(lastGroupWait({ lastGroup: 'Erai-raws', airedAt: aired, settings: prefer, now: aired + HOUR }).waiting, false)
assert.equal(lastGroupWait({ lastGroup: 'Erai-raws', airedAt: aired, settings: { ...prefer, lastGroupWaitMins: 180 }, now: aired + 2 * HOUR }).waiting, true)
// No last group, or no airing time: no wait.
assert.equal(lastGroupWait({ lastGroup: '', airedAt: aired, settings: prefer, now: aired }).waiting, false)
assert.equal(lastGroupWait({ lastGroup: 'Erai-raws', airedAt: null, settings: prefer, now: aired }).waiting, false)
// Always wait: the wait is not read.
assert.deepEqual(lastGroupWait({ lastGroup: 'Erai-raws', airedAt: aired, settings: { groupPriority: 'ladder' }, now: aired }),
  { mode: 'wait', waiting: false, until: null })

// The owner's example (R334): Erai-raws set and late, SubsPlease out. Within the hour it waits; after it SubsPlease is taken.
const target = { anilistId: 777001, airedAt: aired, preferredGroup: 'Erai-raws' }
const settings = { ...DEFAULT_SEASONAL, perShow: {} }
const subsplease = { group: 'SubsPlease', item: { releaseGroup: 'SubsPlease' } }
const held = lastGroupHold(target, subsplease, settings, aired + 20 * 60_000)
assert.deepEqual(held, { reason: 'wrong_group', detail: { cause: 'last_group_wait', waitingFor: 'Erai-raws', heldUntil: aired + HOUR, transient: true } })
assert.equal(lastGroupHold(target, subsplease, settings, aired + HOUR + 1), null)
// The last group's own release (any spelling of its family) is never held.
assert.equal(lastGroupHold(target, { group: 'Erai-raws' }, settings, aired + 60_000), null)
assert.equal(lastGroupHold(target, { item: { releaseGroup: 'erai-raws' } }, settings, aired + 60_000), null)
// A download by hand or beside another: never held.
assert.equal(lastGroupHold({ ...target, userInitiated: true }, subsplease, settings, aired + 60_000), null)
assert.equal(lastGroupHold({ ...target, beside: true }, subsplease, settings, aired + 60_000), null)
// Always wait: not held here (the ladder decides on the server).
assert.equal(lastGroupHold(target, subsplease, { ...settings, groupPriority: 'ladder' }, aired + 60_000), null)

// Never sent to the server.
const prefs = rankPrefsFor({ anilistId: 777001, seasonal: { ...settings, lastGroupWaitMins: 15 }, app: {} })
assert.equal(JSON.stringify(prefs).includes('lastGroupWait'), false)

console.log('last-group selftest: ok')
