import assert from 'node:assert/strict'
import { watchMissingIndex } from './missingIndexWatch.js'

let value = 'offline'
const listeners = new Set()
const network = { subscribe (fn) { listeners.add(fn); fn(value); return () => listeners.delete(fn) } }
const go = (next) => { value = next; for (const fn of listeners) fn(next) }
let missing = true
const asked = []
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const stop = watchMissingIndex({ network, isMissing: () => missing, download: (o) => asked.push(o.networkBack), every: 20 })
await wait(70)
assert.deepEqual(asked, [], 'a first start without a network asks for nothing')
go('online')
assert.deepEqual(asked, [true], 'the network is back: asked at once')
await wait(70)
assert.ok(asked.length > 1 && asked.slice(1).every((back) => back === false), 'and again later while the index is missing')
missing = false
const before = asked.length
go('offline')
go('online')
await wait(50)
assert.equal(asked.length, before, 'once the index is there nothing is asked')
missing = true
stop()
go('offline')
go('online')
await wait(50)
assert.equal(asked.length, before, 'stopped')
console.log('missingIndexWatch selftest passed')
