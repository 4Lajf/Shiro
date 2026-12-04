// node --experimental-default-type=module common/modules/providers/anilist/retryWait.selftest.mjs
import assert from 'node:assert/strict'
import { retryWait } from './retryWait.js'

const refused = (after) => ({ status: 429, statusText: '', headers: { get: (n) => n === 'retry-after' ? after : null } })
let passed = 0
const t = (name, fn) => { fn(); passed++; console.log(`ok ${name}`) }

t('a 429 holds every request for retry-after + 1 s, also with the empty status text of HTTP/2', () => {
  assert.deepEqual(retryWait(refused('30'), 0), { ms: 31_000, holdAll: true })
})
t('a 429 without retry-after holds every request for 61 s', () => {
  assert.deepEqual(retryWait(refused(null), 0), { ms: 61_000, holdAll: true })
})
t('a request with no answer (TypeError: Failed to fetch) waits on its own, 2 s then 4 s then 6 s', () => {
  const e = new TypeError('Failed to fetch')
  assert.deepEqual(retryWait(e, 0), { ms: 2_000, holdAll: false })
  assert.deepEqual(retryWait(e, 1), { ms: 4_000, holdAll: false })
  assert.deepEqual(retryWait(e, 2), { ms: 6_000, holdAll: false })
})
t('a 500/502/503/504 waits on its own, 1 s more each try', () => {
  assert.deepEqual(retryWait({ status: 500, statusText: '' }, 1), { ms: 2_000, holdAll: false })
  assert.deepEqual(retryWait({ status: 502, statusText: '' }, 0), { ms: 1_000, holdAll: false })
  assert.deepEqual(retryWait({ status: 503, statusText: '' }, 1), { ms: 2_000, holdAll: false })
  assert.deepEqual(retryWait({ status: 504, statusText: '' }, 2), { ms: 3_000, holdAll: false })
})
t('after three tries a request is not tried again', () => {
  assert.equal(retryWait(refused('5'), 3), null)
  assert.equal(retryWait(new TypeError('Failed to fetch'), 3), null)
})
t('nothing to read (undefined) still waits on its own', () => {
  assert.deepEqual(retryWait(undefined, 0), { ms: 2_000, holdAll: false })
})
console.log(`retryWait.selftest: ${passed} passed`)
