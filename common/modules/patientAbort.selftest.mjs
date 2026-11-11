// node --experimental-default-type=module common/modules/patientAbort.selftest.mjs
import assert from 'node:assert/strict'
import { patientAbort } from './patientAbort.js'

let passed = 0
const t = (name, fn) => { fn(); passed++; console.log(`ok ${name}`) }

/** A clock and timers the test moves by hand; `stall(ms)` is the window being busy: time passes, due timers fire only afterwards. */
function world () {
  let time = 0
  let timers = []
  const run = () => { for (;;) { const due = timers.filter((x) => x.at <= time).sort((a, b) => a.at - b.at)[0]; if (!due) return; timers = timers.filter((x) => x !== due); due.fn() } }
  return {
    now: () => time,
    set: (fn, ms) => { const x = { fn, at: time + ms }; timers.push(x); return x },
    clear: (x) => { timers = timers.filter((y) => y !== x) },
    advance: (ms) => { for (let i = 0; i < ms; i += 10) { time += 10; run() } },
    stall: (ms) => { time += ms; run() }
  }
}
const controller = () => ({ aborted: false, abort () { this.aborted = true } })

t('no answer in time, the window idle: aborted at the limit', () => {
  const w = world(); const c = controller()
  patientAbort(c, 2000, w)
  w.advance(1990); assert.equal(c.aborted, false)
  w.advance(20); assert.equal(c.aborted, true)
})
t('the window busy for 3 s across the limit: not aborted when it is free again; the check gets its 2 s again', () => {
  const w = world(); const c = controller()
  patientAbort(c, 2000, w)
  w.advance(500)
  w.stall(3000) // the timer fires 1.5 s late
  assert.equal(c.aborted, false)
  w.advance(1990); assert.equal(c.aborted, false)
  w.advance(20); assert.equal(c.aborted, true)
})
t('an answer inside the extra time cancels the limit', () => {
  const w = world(); const c = controller()
  const cancel = patientAbort(c, 2000, w)
  w.stall(2600)
  cancel()
  w.advance(10000); assert.equal(c.aborted, false)
})
t('a window that stays busy cannot hold a check open for ever: at most 3 extra rounds', () => {
  const w = world(); const c = controller()
  patientAbort(c, 2000, w)
  for (let i = 0; i < 3; i++) { w.stall(2500); assert.equal(c.aborted, false) }
  w.stall(2500); assert.equal(c.aborted, true)
})
t('a timer 50 ms late is on time', () => {
  const w = world(); const c = controller()
  patientAbort(c, 2000, w)
  w.stall(2050); assert.equal(c.aborted, true)
})

console.log(`patientAbort.selftest: ${passed} passed`)
