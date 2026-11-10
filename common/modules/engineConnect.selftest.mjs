import assert from 'node:assert/strict'
import { makeEngineConnect } from './engineConnect.js'

/** A request that fails `failures` times, then answers. */
function engine (failures) {
  let calls = 0
  return { request: async () => { calls++; if (calls <= failures) throw new Error('no answer') }, get calls () { return calls } }
}

// 1. Answers at once: no notice, no waiting.
{
  const e = engine(0)
  const seen = { notice: 0, up: 0, slept: [] }
  const c = makeEngineConnect({ request: e.request, sleep: async (ms) => { seen.slept.push(ms) }, onNotice: () => seen.notice++, onUp: () => seen.up++ })
  assert.equal(await c.connect(), true)
  assert.deepEqual(seen, { notice: 0, up: 0, slept: [] })
}

// 2. A slow engine (20 failed tries after a crash, notice after 5): the notice shows once, the tries go on, and it is taken down
// when the engine answers. The old loop gave up at try 5.
{
  const e = engine(20)
  const seen = { notice: 0, up: 0, slept: [] }
  const c = makeEngineConnect({ request: e.request, sleep: async (ms) => { seen.slept.push(ms) }, onNotice: () => seen.notice++, onUp: () => seen.up++ })
  assert.equal(await c.connect(5), true)
  assert.equal(e.calls, 21)
  assert.equal(seen.notice, 1)
  assert.equal(seen.up, 1)
  assert.deepEqual(seen.slept.slice(0, 4), [400, 800, 1200, 1600])
  assert.ok(seen.slept.slice(4).every((ms) => ms === 5000), 'after the notice, one try every 5 s')
}

// 3. Fewer failures than the notice needs: nothing is shown.
{
  const e = engine(3)
  const seen = { notice: 0, up: 0 }
  const c = makeEngineConnect({ request: e.request, sleep: async () => {}, onNotice: () => seen.notice++, onUp: () => seen.up++ })
  await c.connect(8)
  assert.deepEqual(seen, { notice: 0, up: 0 })
}

// 4. One connect at a time: a second call while one runs is the same run (a crash during a reconnect must not start a second loop).
{
  let release
  const gate = new Promise((resolve) => { release = resolve })
  let calls = 0
  const c = makeEngineConnect({ request: async () => { calls++; await gate } })
  const a = c.connect()
  const b = c.connect()
  assert.equal(a, b)
  assert.equal(c.connecting, true)
  release()
  await a
  assert.equal(calls, 1)
  assert.equal(c.connecting, false)
  // and a new one can start afterwards
  await c.connect()
  assert.equal(calls, 2)
}

console.log('engineConnect selftest passed')
