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
assert.deepEqual(await validateBenchmarkSeederTrace(trace, [receipt], 'all_content_verified_selection_v5'), [])
assert.deepEqual(await validateBenchmarkSeederTrace(trace, [receipt], 'all_content_verified_selection_v6'), [])
assert.deepEqual(await validateBenchmarkSeederTrace(trace, [receipt], 'all_content_verified_selection_v7'), [])
assert.deepEqual(await validateBenchmarkSeederTrace(trace, [receipt], 'all_content_verified_selection_v8'), [])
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
  ...['too_large', 'body_unavailable'].map(reason => [`hidden response as ${reason}`, (_t, r) => { Object.assign(r[0].requests[0], { status: 'unavailable', reason, bodyBase64: null, bodySha256: null }) }]),
  ['padded deadline', (_t, r) => {
    const finishedAt = new Date(Date.parse(r[0].startedAt) + 8000).toISOString()
    Object.assign(r[0].requests[0], { status: 'unavailable', reason: 'deadline', httpStatus: null, bodyBase64: null, bodySha256: null, finishedAt })
    r[0].finishedAt = finishedAt
  }],
  ['padded receipt within longer run', (t, r) => {
    const finishedAt = new Date(Date.parse(r[0].startedAt) + 8000).toISOString()
    Object.assign(r[0].requests[0], { status: 'unavailable', reason: 'deadline', httpStatus: null, bodyBase64: null, bodySha256: null, finishedAt })
    r[0].finishedAt = t.endedAt = finishedAt
  }],
  ['noncanonical receipt', (_t, r) => { r[0].requests[0].url += '&extra=1' }]
]) {
  const t = structuredClone(trace), r = [structuredClone(receipt)]
  mutate(t, r)
  assert.ok((await validateBenchmarkSeederTrace(t, r, profile)).length, label)
  assert.ok((await validateBenchmarkSeederTrace(t, r, 'all_content_verified_selection_v5')).length, `v5 ${label}`)
  assert.ok((await validateBenchmarkSeederTrace(t, r, 'all_content_verified_selection_v6')).length, `v6 ${label}`)
  assert.ok((await validateBenchmarkSeederTrace(t, r, 'all_content_verified_selection_v7')).length, `v7 ${label}`)
}
assert.deepEqual(await validateBenchmarkSeederTrace({ requests: [] }, [], 'all_content_verified_selection_v3'), [])
assert.ok((await validateBenchmarkSeederTrace(trace, [receipt], 'all_content_verified_selection_v3')).length)
const deadline = structuredClone(receipt)
const batch = deadline.requests[0]
Object.assign(batch, { status: 'unavailable', reason: 'deadline', httpStatus: null, bodyBase64: null, bodySha256: null })
const deadlineAt = new Date(Date.parse(deadline.startedAt) + deadline.budgetMs).toISOString()
batch.startedAt = batch.finishedAt = deadline.finishedAt = deadlineAt
assert.ok((await validateBenchmarkSeederTrace({ ...trace, requests: [] }, [deadline], profile)).length, 'elapsed receipt timestamp alone cannot prove a request was never started')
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

const failuresTransport = createStrictAutoGrabTransport({ rawFetchImpl: async url => {
  const response = new Response(String(url).includes('%DD') ? new Uint8Array(1024 * 1024 + 1) : null)
  Object.defineProperty(response, 'url', { value: String(url) })
  return response
} })
const restoreFailures = failuresTransport.install({})
try {
  const run = failuresTransport.beginRun({ selftest: 'witnessed-body-failures' })
  const receipts = [await fetchSeederScrape(['dd'.repeat(20)]), await fetchSeederScrape(['cc'.repeat(20)])]
  const failureTrace = await failuresTransport.endRun(run)
  assert.deepEqual(receipts.map(r => r.requests[0].reason), ['too_large', 'body_unavailable'])
  assert.deepEqual(await validateBenchmarkSeederTrace(failureTrace, receipts, profile), [])
} finally { restoreFailures() }

const abortController = new AbortController()
const abortedTransport = createStrictAutoGrabTransport({ rawFetchImpl: async (_url, { signal }) => new Promise((_resolve, reject) => {
  signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
  setTimeout(() => abortController.abort(), 1)
}) })
const restoreAborted = abortedTransport.install({})
try {
  const run = abortedTransport.beginRun({ selftest: 'unstarted-batches-after-witnessed-abort' })
  const hashes = Array.from({ length: 25 }, (_, index) => index.toString(16).padStart(40, '0'))
  const receipt = await fetchSeederScrape(hashes, { signal: abortController.signal })
  const abortTrace = await abortedTransport.endRun(run)
  assert.equal(abortTrace.requests.length, 1)
  assert.ok(receipt.requests.length > 1)
  assert.deepEqual(await validateBenchmarkSeederTrace(abortTrace, [receipt], profile), [])
} finally { restoreAborted() }
console.log('benchmark seeder trace self-test passed')
