import assert from 'node:assert/strict'
import { connectionHold } from './connectionHold.js'

let clock = 1000
const make = () => connectionHold({ holdMs: 600, now: () => clock })
const down = () => Promise.reject(new TypeError('Failed to fetch'))

// A healthy site: the first request alone, then all at once.
{
  const through = make()
  let open = 0; let most = 0
  const job = async () => { open++; most = Math.max(most, open); await new Promise((resolve) => setTimeout(resolve, 5)); open--; return 'ok' }
  assert.deepEqual(await Promise.all([through(job), through(job), through(job)]), ['ok', 'ok', 'ok'])
  assert.equal(most, 2, 'nothing is known yet: the first alone, then the two that waited')
  // After that first answer they all run side by side.
  most = 0
  await Promise.all([through(job), through(job), through(job)])
  assert.equal(most, 3)
}
// An unreachable site: one attempt, the waiting ones fail with no attempt of their own.
{
  const through = make()
  let asked = 0
  const job = () => { asked++; return down() }
  const results = await Promise.allSettled([through(job), through(job), through(job)])
  assert.equal(asked, 1, 'a dead connection is tried once')
  assert.ok(results[0].reason instanceof TypeError)
  assert.equal(results[1].reason.held, true)
  assert.equal(results[2].reason.held, true)
  // Still on hold.
  await assert.rejects(through(job), (error) => error.held === true)
  assert.equal(asked, 1)
  // The hold ends, one request tries again, and an answer clears it.
  clock += 600
  assert.equal(await through(async () => { asked++; return 'back' }), 'back')
  assert.equal(asked, 2)
}
// A site that was answering and stops: on hold from that failure.
{
  const through = make()
  await through(async () => 'ok')
  await assert.rejects(through(down), TypeError)
  await assert.rejects(through(async () => 'ok'), (error) => error.held === true)
  clock += 600
}
// An answer with an error status is an answer: requests only reject when no answer came.
{
  const through = make()
  assert.equal((await through(async () => ({ status: 429 }))).status, 429)
  assert.equal(await through(async () => 'next'), 'next')
}
// The app went offline: not the site's fault, no hold.
{
  const through = make()
  await assert.rejects(through(() => Promise.reject(Object.assign(new Error('offline'), { name: 'AbortedOffline' }))))
  assert.equal(await through(async () => 'ok'), 'ok')
}

console.log('connectionHold selftest passed')
