import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { watchMissingIndex } from './missingIndexWatch.js'

mock.timers.enable({ apis: ['setInterval'] })
const EVERY = 10
let value = 'offline'
const listeners = new Set()
const network = { subscribe (fn) { listeners.add(fn); fn(value); return () => listeners.delete(fn) } }
const go = (next) => { value = next; for (const fn of listeners) fn(next) }
let ready = false
let busy = false
let mobile = false // on mobile data nothing is started
let broken = false // a download that starts fails
let failures = 0
const asked = []
/** Lets the clock go through `looks` checks and says at which of them a download was asked for. */
const at = (looks) => {
  const out = []
  for (let i = 1; i <= looks; i++) {
    const before = asked.length
    mock.timers.tick(EVERY)
    if (asked.length > before) out.push(i)
  }
  return out
}

const stop = watchMissingIndex({ network, isReady: () => ready, isBusy: () => busy, failedDownloads: () => failures, download: (o) => { asked.push(o.networkBack); if (broken && !mobile) failures++ }, every: EVERY })
assert.deepEqual(at(3), [], 'a first start without a network asks for nothing')
go('online')
assert.deepEqual(asked, [true], 'the network is back: asked at once')
mobile = true
assert.deepEqual(at(3), [1, 2, 3], 'nothing is started (mobile data): asked again at every look, so Wi-Fi is noticed soon')
busy = true
assert.deepEqual(at(3), [], 'never while a download runs')
busy = false
mobile = false
broken = true
assert.deepEqual(at(31), [1, 3, 7, 15, 31], 'after each failed download the wait doubles')
go('offline')
go('online')
mobile = true
assert.deepEqual(at(12), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 'one failure, then hours on mobile data: looks at the usual pace, so Wi-Fi is noticed at once')
mobile = false
go('offline')
go('online')
assert.equal(asked.at(-1), true, 'a network that comes back starts over')
assert.deepEqual(at(6), [2, 6])
ready = true
assert.deepEqual(at(20), [], 'once the index is there nothing is asked')
ready = false
broken = false
assert.deepEqual(at(1), [1])
stop()
go('offline')
go('online')
assert.deepEqual(at(5), [], 'stopped')
console.log('missingIndexWatch selftest passed')
