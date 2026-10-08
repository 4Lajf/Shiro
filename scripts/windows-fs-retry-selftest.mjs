import assert from 'node:assert/strict'
import { renameWithRetry } from './windows-fs-retry.mjs'
let calls = 0
const waits = []
renameWithRetry(() => { if (++calls < 4) throw Object.assign(new Error('sharing'), { code: 'EPERM' }) }, 'a', 'b', { wait: ms => waits.push(ms) })
assert.equal(calls, 4)
assert.deepEqual(waits, [25, 50, 75])
calls = 0
assert.throws(() => renameWithRetry(() => { calls++; throw Object.assign(new Error('bad path'), { code: 'ENOENT' }) }, 'a', 'b', { wait: () => assert.fail('must not wait') }), /bad path/)
assert.equal(calls, 1)
calls = 0
assert.throws(() => renameWithRetry(() => { calls++; throw Object.assign(new Error('locked'), { code: 'EBUSY' }) }, 'a', 'b', { maxRetries: 2, wait: () => {} }), /locked/)
assert.equal(calls, 3)
console.log('Rename retries passed: sharing failures recover, permanent errors propagate, retry budget bounded.')
