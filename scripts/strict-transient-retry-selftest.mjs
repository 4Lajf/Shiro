/**
 * The end-of-run transient retry (scripts/strict-transient-retry.mjs): which miss rows are probed
 * again, the plan and its first probes, the store and transport asking only a magnet swarm's stored
 * silence again, the re-execution replaying each row's own answer, and the report's label.
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/strict-transient-retry-selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

globalThis.window = globalThis
globalThis.fetch = async (url) => { throw new Error(`strict-transient-retry selftest: network disabled (${url})`) }

const {
  TRANSIENT_RETRY_VERSION, TRANSIENT_RETRY_DIRECTORY, TRANSIENT_RETRY_FIRST_DIRECTORY, TRANSIENT_RETRY_PLAN_FILE,
  transientDeliveryAttempts, prepareTransientRetry, readTransientRetryPlan, transientRetryLabel, reportTransientRetry
} = await import('./strict-transient-retry.mjs')
const { openResponseStore, openResponseStoreArchive, RESPONSE_STORE_DIRECTORY } = await import('./strict-response-store.mjs')
const { servedRetryPolicy } = await import('./strict-transport-v11.mjs')
const { magnetMetadataStoreRequest, createReplayAnswerStore } = await import('./strict-replay.mjs')
const { createStrictAutoGrabTransport, isUnansweredOutcome, UNANSWERED_STATUS, RETRIED_SILENCE_KINDS } =
  await import('../.local/scripts/strict-autograb-transport.mjs')

let passed = 0
async function ok (name, fn) {
  await fn()
  passed++
  console.log(`  ok ${name}`)
}
const tempDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix))
const bytes = text => new TextEncoder().encode(text)
const HASH = 'ab'.repeat(20)
const OTHER = 'cd'.repeat(20)

/** A delivery attempt the walk inspected: its manifest fetch ended `fetchReason`. */
const attempt = ({ hash = HASH, fetchReason = 'magnet_metadata_timeout_no_peers', reason = 'delivery_unavailable', source = 'magnet_metadata', existence = 'exists' } = {}) => ({
  selected: { title: `[Group] Show - 01 ${hash.slice(0, 4)}`, infoHash: hash },
  reason,
  selectedFileVerification: { source, fetchStatus: 'unavailable', fetchReason, expectedInfoHash: hash },
  ...(existence ? { nyaaExistence: { version: 'nyaa-existence-v1', verdict: existence } } : {})
})
const row = ({ id = 7, status = 'miss', attempts = [attempt()], relations = 'pinned_artifact', ...rest } = {}) => ({
  id, status, missClass: status === 'miss' ? 'no_seeders' : null, probedAt: '2026-10-30T06:55:00.000Z',
  productionSelection: { deliverySelection: { reason: 'no_seeders', attempts } },
  strictReplay: { runtimeCache: { relations: { mode: relations } } }, ...rest
})
const reexecutable = r => r?.v11 !== false

console.log('strict transient retry')

await ok('selection: a miss row whose magnet swarm served no metadata, never a 404, a deletion, a delivered or a non-v11 row', async () => {
  assert.deepEqual(transientDeliveryAttempts(row(), { reexecutable }).map(a => [a.hash, a.fetchReason]), [[HASH, 'magnet_metadata_timeout_no_peers']])
  assert.equal(transientDeliveryAttempts(row({ attempts: [attempt({ fetchReason: 'magnet_metadata_timeout' })] }), { reexecutable }).length, 1,
    'a swarm with peers that served no metadata in its window is transient too')
  for (const [name, r] of [
    ['a delivered row keeps its delivery', row({ status: 'ok' })],
    ['a 404 is a definitive answer', row({ attempts: [attempt({ fetchReason: 'http_404', source: 'http_torrent' })] })],
    ['a release nyaa deleted is never retried (fail closed)', row({ attempts: [attempt({ existence: 'deleted' })] })],
    ['a refusal for a reason other than the swarm', row({ attempts: [attempt({ reason: 'contradicted_delivery' })] })],
    ['a row without a v11 trace (its silence is no stored answer)', row({ v11: false })],
    ['the row that captured the run\'s relations artifact', row({ relations: 'capturing_fresh' })],
    ['a row already retried', row({ transientRetry: { version: TRANSIENT_RETRY_VERSION } })],
    ['an attempt with no info hash', row({ attempts: [{ ...attempt(), selected: { title: 'x' }, selectedFileVerification: { source: 'magnet_metadata', fetchReason: 'magnet_metadata_timeout_no_peers' } }] })]
  ]) assert.deepEqual(transientDeliveryAttempts(r, { reexecutable }), [], name)
  // Only the transient attempts of a mixed walk are named; existence unknown (not checked) still retries.
  const mixed = row({ attempts: [attempt({ hash: OTHER, existence: null }), attempt({ fetchReason: 'http_404', source: 'http_torrent' }), attempt({ existence: 'deleted' })] })
  assert.deepEqual(transientDeliveryAttempts(mixed, { reexecutable }).map(a => a.hash), [OTHER])
})

await ok('plan: made once from the terminal rows; each planned row\'s first probe set aside; idempotent; a retried row is left', async () => {
  const progress = tempDir('shiru-transient-plan-')
  try {
    const write = (r) => fs.writeFileSync(path.join(progress, `probe-${r.id}.json`), JSON.stringify(r))
    write(row({ id: 7 }))
    write(row({ id: 8, status: 'ok' }))
    write(row({ id: 9, attempts: [attempt({ existence: 'deleted' })] }))
    const readRow = id => fs.existsSync(path.join(progress, `probe-${id}.json`)) ? JSON.parse(fs.readFileSync(path.join(progress, `probe-${id}.json`), 'utf8')) : null
    const now = () => Date.UTC(2026, 9, 31, 20)
    const first = prepareTransientRetry({ progress, ids: [7, 8, 9, 10], readRow, reexecutable, now })
    assert.deepEqual(first.plan.ids, [7])
    assert.deepEqual(first.pending, [7])
    assert.equal(first.plan.createdAt, '2026-10-31T20:00:00.000Z')
    assert.deepEqual(first.plan.rows['7'].first, { status: 'miss', missClass: 'no_seeders', probedAt: '2026-10-30T06:55:00.000Z', walkEnd: 'no_seeders' })
    const firstProbe = path.join(progress, TRANSIENT_RETRY_DIRECTORY, TRANSIENT_RETRY_FIRST_DIRECTORY, 'probe-7.json')
    assert.equal(fs.existsSync(path.join(progress, 'probe-7.json')), false, 'the row is pending again')
    assert.equal(JSON.parse(fs.readFileSync(firstProbe, 'utf8')).probedAt, '2026-10-30T06:55:00.000Z', 'its first probe is kept')
    assert.ok(fs.existsSync(path.join(progress, 'probe-8.json')) && fs.existsSync(path.join(progress, 'probe-9.json')), 'other rows stay')
    assert.deepEqual(readTransientRetryPlan(progress), first.plan)
    // A resumed pass before the retry finished: the same plan, the row still pending, nothing moved twice.
    write(row({ id: 8, attempts: [attempt()] }))
    const resumed = prepareTransientRetry({ progress, ids: [7, 8, 9, 10], readRow, reexecutable, now: () => 0 })
    assert.deepEqual(resumed.plan, first.plan, 'the plan is made once per run')
    assert.deepEqual(resumed.pending, [7])
    // The retried row carries its label: a later pass leaves it (retried once).
    write({ ...row({ id: 7, status: 'ok' }), transientRetry: transientRetryLabel(first.plan.rows['7']) })
    assert.deepEqual(prepareTransientRetry({ progress, ids: [7, 8, 9, 10], readRow, reexecutable }).pending, [])
    // A planned row with neither its first probe nor a retried row is an integrity failure, never a silent skip.
    fs.rmSync(path.join(progress, 'probe-7.json'))
    fs.rmSync(firstProbe)
    assert.throws(() => prepareTransientRetry({ progress, ids: [7], readRow, reexecutable }), /transient_retry_first_probe_missing:7/)
    fs.writeFileSync(path.join(progress, TRANSIENT_RETRY_DIRECTORY, TRANSIENT_RETRY_PLAN_FILE), JSON.stringify({ version: 'other' }))
    assert.throws(() => readTransientRetryPlan(progress), /transient_retry_plan_invalid/)
  } finally { fs.rmSync(progress, { recursive: true, force: true }) }
})

await ok('label and report: a retried row carries its first outcome; the report shows it, an unlabelled row has none', async () => {
  const planned = { first: { status: 'miss', missClass: 'no_seeders', probedAt: 'x', walkEnd: 'no_seeders' }, attempts: [{ hash: HASH, title: 't', fetchReason: 'magnet_metadata_timeout_no_peers' }] }
  const label = transientRetryLabel(planned)
  assert.deepEqual(label, { version: TRANSIENT_RETRY_VERSION, pass: 1, first: planned.first, attempts: planned.attempts })
  assert.deepEqual(reportTransientRetry({ transientRetry: label }), { firstStatus: 'miss', firstMissClass: 'no_seeders', attempts: 1 })
  assert.equal(reportTransientRetry({}), null)
  assert.equal(reportTransientRetry({ transientRetry: { version: 'transient-retry-v0' } }), null)
})

await ok('store: askAgain makes a stored answer of that status fetched before the retry a miss, in a live and a pinned store', async () => {
  const dir = tempDir('shiru-transient-store-')
  try {
    const { key } = magnetMetadataStoreRequest(HASH)
    const metadata = magnetMetadataStoreRequest(OTHER)
    const source = openResponseStore({ dir: path.join(dir, 'a', RESPONSE_STORE_DIRECTORY) })
    source.put({ key, method: 'MAGNET', url: `magnet:?xt=urn:btih:${HASH}`, status: UNANSWERED_STATUS, bytes: bytes('{"unanswered":"x"}'), attempts: 3, fetchedAt: '2026-10-30T06:55:00.000Z' })
    source.put({ key: metadata.key, method: 'MAGNET', url: metadata.url, status: 200, bytes: bytes('d4:infod4:name1:xee'), attempts: 1, fetchedAt: '2026-10-30T06:55:00.000Z' })
    const before = { status: UNANSWERED_STATUS, before: '2026-10-31T20:00:00.000Z' }
    assert.equal(source.lookup(key).entry.status, UNANSWERED_STATUS, 'without askAgain the silence is served')
    assert.equal(source.lookup(key, { askAgain: before }), null, 'the silence recorded before the retry is a miss')
    assert.equal(source.lookup(key, { askAgain: { ...before, before: '2026-10-30T06:00:00.000Z' } })?.entry.status, UNANSWERED_STATUS,
      'a silence recorded after the retry began (its own join) is served')
    assert.equal(source.lookup(metadata.key, { askAgain: before })?.entry.status, 200, 'a definitive answer is never asked again')
    source.close()
    const pinned = openResponseStore({ dir: path.join(dir, 'b', RESPONSE_STORE_DIRECTORY), reuseFrom: path.join(dir, 'a', RESPONSE_STORE_DIRECTORY) })
    assert.equal(pinned.lookup(key, { askAgain: before }), null, 'a reused silence is a miss too')
    assert.equal(pinned.lookup(metadata.key, { askAgain: before })?.from, 'reuse')
    pinned.close()
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

/** A v11 transport over a live store, on a logical clock. */
function retryHarness (store) {
  let clock = Date.UTC(2026, 9, 30, 6, 55)
  const transport = createStrictAutoGrabTransport({
    deterministic: true,
    fetchImpl: async (url) => { throw new Error(`no fetch expected: ${url}`) },
    rawFetchImpl: async (url) => { throw new Error(`no fetch expected: ${url}`) },
    now: () => clock,
    random: () => 0,
    servedRetryPolicy: servedRetryPolicy({ attemptTimeoutMs: 60 }),
    sleepImpl: async (ms) => { clock += ms }
  })
  transport.useAnswerStore({ store })
  return { transport, tick: ms => { clock += ms } }
}

await ok('transport: a retried row joins a stored silent swarm once more; a first-pass row, a stored metadata answer and its own retry are served', async () => {
  assert.deepEqual([...RETRIED_SILENCE_KINDS], ['magnet_metadata'], 'only a magnet swarm\'s silence is asked again')
  const dir = tempDir('shiru-transient-transport-')
  try {
    const store = openResponseStore({ dir })
    const h = retryHarness(store)
    const silent = `magnet:?xt=urn:btih:${HASH}`
    const answered = `magnet:?xt=urn:btih:${OTHER}`
    let joins = 0
    let swarmBack = false
    const operate = async () => {
      joins++
      h.tick(5)
      if (!swarmBack) throw Object.assign(new Error('timeout:magnet_metadata_timeout_no_peers'), { code: 'MAGNET_TIMEOUT' })
      return { status: 200, bytes: bytes('d4:infod4:name1:xee') }
    }
    const ask = url => h.transport.servedOperation({ method: 'MAGNET', url, kind: 'magnet_metadata', unansweredAfterMs: 1, operate })
    // Main pass, row 7: the swarm stays silent (the recorded outcome); row 8's swarm answers.
    h.transport.takeOutOfRunTrace({ rowStart: true, rowId: 7 })
    const silence = await ask(silent)
    assert.ok(isUnansweredOutcome(silence.status, new Uint8Array(await silence.arrayBuffer())))
    swarmBack = true
    h.transport.takeOutOfRunTrace({ rowStart: true, rowId: 8 })
    assert.equal((await ask(answered)).status, 200)
    const mainJoins = joins
    // Another first-pass row is served the stored silence: no join.
    h.tick(60_000)
    h.transport.takeOutOfRunTrace({ rowStart: true, rowId: 9 })
    const served = await ask(silent)
    assert.equal(served.status, UNANSWERED_STATUS)
    assert.equal(joins, mainJoins, 'without the retry a stored silence is never asked again')
    // The retry of row 7: the silence is asked again (the swarm is back), the metadata is not.
    h.tick(60_000)
    h.transport.takeOutOfRunTrace({ rowStart: true, rowId: 7, retryUnanswered: true })
    const retried = await ask(silent)
    assert.equal(retried.status, 200)
    assert.equal(joins, mainJoins + 1, 'one join for the silent swarm')
    assert.equal((await ask(answered)).status, 200)
    assert.equal((await ask(silent)).status, 200)
    assert.equal(joins, mainJoins + 1, 'stored metadata, and the retry\'s own answer, are served')
    const log = h.transport.takeOutOfRunTrace()
    assert.deepEqual(log.requests.map(r => [r.store?.from, r.status]), [['network', 200], ['run', 200], ['run', 200]])
    // A retried swarm that is still silent records a new silence, served within that row.
    h.tick(60_000)
    swarmBack = false
    const third = `magnet:?xt=urn:btih:${'ef'.repeat(20)}`
    h.transport.takeOutOfRunTrace({ rowStart: true, rowId: 10 })
    await ask(third)
    const beforeRetry = joins
    h.tick(60_000)
    h.transport.takeOutOfRunTrace({ rowStart: true, rowId: 10, retryUnanswered: true })
    assert.equal((await ask(third)).status, UNANSWERED_STATUS)
    const retryJoins = joins - beforeRetry
    assert.ok(retryJoins >= 2, 'the retry asked the swarm (a silence takes at least two joins)')
    assert.equal((await ask(third)).status, UNANSWERED_STATUS)
    assert.equal(joins - beforeRetry, retryJoins, 'and its new silence is served after that')
    // The next row's start ends the retry: a stored silence is served again.
    h.transport.takeOutOfRunTrace({ rowStart: true, rowId: 11 })
    assert.equal((await ask(third)).status, UNANSWERED_STATUS)
    assert.equal(joins - beforeRetry, retryJoins)
    store.close()
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

await ok('re-execution: the retried row replays its new answer, a row that recorded the silence replays the silence', async () => {
  const dir = tempDir('shiru-transient-replay-')
  try {
    const store = openResponseStore({ dir })
    const { key, url } = magnetMetadataStoreRequest(HASH)
    const silence = store.put({ key, method: 'MAGNET', url, status: UNANSWERED_STATUS, bytes: bytes('{"unanswered":"request_deferred"}'), attempts: 3, fetchedAt: '2026-10-30T06:55:00.000Z' })
    const answer = store.put({ key, method: 'MAGNET', url, status: 200, bytes: bytes('d4:infod4:name1:xee'), attempts: 1, fetchedAt: '2026-10-31T20:00:00.000Z' })
    store.close()
    const recorded = (sha, from) => ({ strictReplay: { transport: { requests: [], outOfRun: { requests: [{
      method: 'MAGNET', url, startedAt: '2026-10-31T20:00:00.000Z', store: { key, bodySha256: sha, from } }] } } } })
    const replay = createReplayAnswerStore(openResponseStoreArchive(dir))
    replay.beginRow(recorded(silence.bodySha256, 'run'))
    assert.equal(replay.lookup(key).entry.status, UNANSWERED_STATUS, 'a first-pass row replays its silence')
    replay.beginRow(recorded(answer.bodySha256, 'network'))
    assert.equal(replay.lookup(key).entry.status, 200, 'the retried row replays the swarm\'s answer')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

console.log(`${passed} transient retry checks passed`)
