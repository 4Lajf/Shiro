import assert from 'node:assert/strict'
import bencode from 'bencode'
import { fetchSeederScrape } from '../common/modules/seasonal/grab/seederScrape.js'
import { createStrictAutoGrabTransport } from '../.local/scripts/strict-autograb-transport.mjs'
import { validateBenchmarkSeederTrace } from './benchmark-seeder-trace.mjs'

const profile = 'all_content_verified_selection_v4'
const hash = 'ff'.repeat(20)
const bytes = bencode.encode({ files: { [hash]: { complete: 5 } } })
const transport = createStrictAutoGrabTransport({ rawFetchImpl: async url => {
  const response = new Response(bytes)
  Object.defineProperty(response, 'url', { value: String(url) })
  return response
} })
const restore = transport.install({})
let receipt, trace
try {
  const run = transport.beginRun({ selftest: 'scrape-report-linkage' })
  receipt = await fetchSeederScrape([hash])
  trace = await transport.endRun(run)
} finally { restore() }
assert.equal(receipt.requests[0].status, 'fetched')
assert.deepEqual(await validateBenchmarkSeederTrace(trace, [receipt], profile), [])
for (const [label, mutate] of [
  ['missing trace', (t) => { t.requests = [] }],
  ['extra trace', (t) => { t.requests.push(structuredClone(t.requests[0])) }],
  ['wrong method', (t) => { t.requests[0].method = 'POST' }],
  ['wrong hash', (t) => { t.requests[0].url = t.requests[0].url.replace('%FF', '%FE') }],
  ['wrong digest', (t) => { t.requests[0].sha256 = '0'.repeat(64) }],
  ['wrong length', (t) => { t.requests[0].byteLength++ }],
  ['wrong status', (t) => { t.requests[0].status = 500 }],
  ['wrong run', (t) => { t.requests[0].runtimeInput.runId = 'other' }],
  ['wrong attempt', (t) => { t.requests[0].attempts[0].sha256 = '0'.repeat(64) }],
  ['omitted receipt', (_t, r) => { r.length = 0 }],
  ['hidden successful response', (_t, r) => { Object.assign(r[0].requests[0], { status: 'unavailable', reason: 'deadline', httpStatus: null, bodyBase64: null, bodySha256: null }) }],
  ['noncanonical receipt', (_t, r) => { r[0].requests[0].url += '&extra=1' }]
]) {
  const t = structuredClone(trace), r = [structuredClone(receipt)]
  mutate(t, r)
  assert.ok((await validateBenchmarkSeederTrace(t, r, profile)).length, label)
}
assert.deepEqual(await validateBenchmarkSeederTrace({ requests: [] }, [], 'all_content_verified_selection_v3'), [])
assert.ok((await validateBenchmarkSeederTrace(trace, [receipt], 'all_content_verified_selection_v3')).length)
const deadline = structuredClone(receipt)
const batch = deadline.requests[0]
Object.assign(batch, { status: 'unavailable', reason: 'deadline', httpStatus: null, bodyBase64: null, bodySha256: null })
const deadlineAt = new Date(Date.parse(deadline.startedAt) + deadline.budgetMs).toISOString()
batch.startedAt = batch.finishedAt = deadline.finishedAt = deadlineAt
assert.deepEqual(await validateBenchmarkSeederTrace({ requests: [] }, [deadline], profile), [])
batch.startedAt = batch.finishedAt = deadline.finishedAt = deadline.startedAt
assert.ok((await validateBenchmarkSeederTrace({ requests: [] }, [deadline], profile)).length, 'early missing request cannot masquerade as expired batch')

// Different ordered requests, including an ordinary HTTP failure, retain exact linkage.
let orderedFetchCalls = 0
const orderedTransport = createStrictAutoGrabTransport({ rawFetchImpl: async url => {
  orderedFetchCalls++
  const response = new Response(bytes, { status: String(url).includes('%EE') ? 503 : 200 })
  Object.defineProperty(response, 'url', { value: String(url) })
  return response
} })
const restoreOrdered = orderedTransport.install({})
try {
  const run = orderedTransport.beginRun({ selftest: 'ordered-scrapes' })
  const receipts = [await fetchSeederScrape([hash]), await fetchSeederScrape(['ee'.repeat(20)])]
  const orderedTrace = await orderedTransport.endRun(run)
  assert.equal(orderedFetchCalls, 2, '503 tracker response does not inherit HTTP adapter retries')
  assert.ok(orderedTrace.requests.every(row => row.retryPolicy.retries === 0 && row.attemptCount === 1))
  assert.equal(receipts[1].requests[0].reason, 'http_503')
  assert.deepEqual(await validateBenchmarkSeederTrace(orderedTrace, receipts, profile), [])
  assert.ok((await validateBenchmarkSeederTrace(orderedTrace, [...receipts].reverse(), profile)).length)
  orderedTrace.requests.reverse()
  assert.ok((await validateBenchmarkSeederTrace(orderedTrace, receipts, profile)).length)
} finally { restoreOrdered() }
console.log('benchmark seeder trace self-test passed')
