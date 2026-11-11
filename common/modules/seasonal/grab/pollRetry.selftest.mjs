// When AutoGrab's next check comes after one that failed (pollRetry.js), and that client.js's poll timer uses it.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/pollRetry.selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterCheck, RETRY_SEC, RETRY_MAX } from './pollRetry.js'

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`) }

ok('a failed check (the list not loaded at start) is tried again soon', () => {
  assert.deepEqual(afterCheck({ ok: false, error: 'Failed to load your anime list.' }, 0), { failedInARow: 1, afterSec: RETRY_SEC })
  assert.ok(RETRY_SEC <= 60)
})

ok(`soon at most ${RETRY_MAX} times in a row, then the usual interval`, () => {
  let n = 0
  const waits = []
  for (let i = 0; i < RETRY_MAX + 2; i++) {
    const next = afterCheck({ ok: false, error: 'x' }, n)
    n = next.failedInARow
    waits.push(next.afterSec)
  }
  assert.deepEqual(waits, [...Array(RETRY_MAX).fill(RETRY_SEC), null, null])
})

ok('a check that did not fail, also one that found nothing, resets it and keeps the usual interval', () => {
  assert.deepEqual(afterCheck({ ok: true, matched: 0 }, 4), { failedInARow: 0, afterSec: null })
  assert.deepEqual(afterCheck({ ok: false, reason: 'quiet_hours' }, 4), { failedInARow: 0, afterSec: null })
  assert.deepEqual(afterCheck(undefined, 4), { failedInARow: 0, afterSec: null })
})

ok("client.js's poll timer schedules the next check from it", () => {
  const src = readFileSync(new URL('./client.js', import.meta.url), 'utf8')
  assert.match(src, /import \{ afterCheck \} from '\.\/pollRetry\.js'/)
  assert.match(src, /checkNow\(\{ manual: false \}\)\.then\(\(result\) => \{\s*const next = afterCheck\(result, failedChecks\)[\s\S]{0,120}\.then\(\(afterSec\) => scheduleNextPoll\(afterSec\)\)/)
})

console.log(`pollRetry selftest: ${passed} passed`)
