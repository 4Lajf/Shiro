// A press held in place (common/modules/lib/pressHold.js): how a hover text is read on a touch screen. A tap, a scroll and a drag
// are not holds; a hold fires once, and says so when the finger lifts (its tap must then do nothing).
// Run: node --experimental-default-type=module scripts/press-hold-selftest.mjs
import assert from 'node:assert/strict'
import { createHold, HOLD_MS, HOLD_SLOP_PX, HELD_TIP_MS } from '../common/modules/lib/pressHold.js'

/** A clock the test moves by hand. */
function clock () {
  let now = 0
  let next = 1
  const timers = new Map()
  return {
    setTimer: (fn, ms) => { const id = next++; timers.set(id, { at: now + ms, fn }); return id },
    clearTimer: (id) => { timers.delete(id) },
    pass (ms) {
      now += ms
      for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.fn() }
    },
    pending: () => timers.size
  }
}
function setup () {
  const c = clock()
  const fired = []
  const hold = createHold({ onHold: (press) => fired.push(press), setTimer: c.setTimer, clearTimer: c.clearTimer })
  return { c, fired, hold }
}

// A finger that rests: the hold fires once, with where it went down and what it was on.
{
  const { c, fired, hold } = setup()
  hold.down(100, 200, 'the button')
  c.pass(HOLD_MS - 1)
  assert.deepEqual(fired, [], 'not before its time')
  c.pass(1)
  assert.deepEqual(fired, [{ x: 100, y: 200, data: 'the button' }])
  c.pass(10_000)
  assert.equal(fired.length, 1, 'once')
  assert.equal(hold.up(), true, 'lifting after a hold says so: the tap that follows is not a press of the button')
  assert.equal(hold.up(), false, 'only once')
}
// A tap: down and up before the time. Nothing fires, and it is an ordinary tap.
{
  const { c, fired, hold } = setup()
  hold.down(10, 10, 'x')
  c.pass(120)
  assert.equal(hold.up(), false)
  c.pass(HOLD_MS * 2)
  assert.deepEqual(fired, [])
  assert.equal(c.pending(), 0, 'no timer left behind')
}
// A finger is never still: small movement is still a hold; a scroll or a drag is not.
{
  const { c, fired, hold } = setup()
  hold.down(50, 50, 'x')
  hold.move(50 + HOLD_SLOP_PX - 2, 51)
  c.pass(HOLD_MS)
  assert.equal(fired.length, 1)
}
{
  const { c, fired, hold } = setup()
  hold.down(50, 50, 'x')
  c.pass(100)
  hold.move(50, 50 + HOLD_SLOP_PX + 1)
  c.pass(HOLD_MS)
  assert.deepEqual(fired, [])
  assert.equal(hold.up(), false)
}
// The system took the touch away (a scroll started): no hold.
{
  const { c, fired, hold } = setup()
  hold.down(50, 50, 'x')
  hold.cancel()
  c.pass(HOLD_MS)
  assert.deepEqual(fired, [])
}
// A second finger down starts over: one hold, for the later press.
{
  const { c, fired, hold } = setup()
  hold.down(1, 1, 'first')
  c.pass(HOLD_MS - 50)
  hold.down(2, 2, 'second')
  c.pass(HOLD_MS - 50)
  assert.deepEqual(fired, [])
  c.pass(50)
  assert.deepEqual(fired.map((p) => p.data), ['second'])
}
// A tap after a hold is a tap again.
{
  const { c, hold } = setup()
  hold.down(1, 1, 'x')
  c.pass(HOLD_MS)
  hold.up()
  hold.down(1, 1, 'x')
  c.pass(50)
  assert.equal(hold.up(), false)
}
assert.ok(HOLD_MS >= 400 && HOLD_MS <= 700 && HELD_TIP_MS >= 3000)

console.log('press-hold selftest: PASS')
