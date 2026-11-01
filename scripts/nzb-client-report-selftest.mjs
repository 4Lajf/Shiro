/**
 * Self-test for the download-client report (spec audit I4, 2026-11-01): an indexer's NZB handed to SABnzbd / NZBGet is reported
 * back to the indexer once the client's history says how it ended, as the built-in downloader's result is (usenetIndexers.js
 * `reportIndexerDownload`). The client's history is read by electron/src/main/seasonal/nzbClientHistory.js.
 *
 * Cases: SABnzbd completed (with and without a repair), failed on missing articles, failed unpacking (nothing to report); NZBGet
 * success, repair, health failure, a script warning; a job still running or not in the history; the watcher polling until the
 * job finishes, reporting once, and giving up after its limit.
 */
import assert from 'node:assert/strict'

const { sabnzbdJobOutcome, nzbgetJobOutcome, nzbJobOutcome, watchNzbJob, nzbgetAuth } = await import('../electron/src/main/seasonal/nzbClientHistory.js')
const { indexerReportStatus, reportIndexerDownload } = await import('../common/modules/seasonal/grab/usenetIndexers.js')

let checks = 0
async function ok (name, fn) {
  await fn()
  checks++
  console.log(`  ok ${name}`)
}

const sab = (slots) => ({ history: { slots } })
const repairStage = (action) => ({ name: 'Repair', actions: [action] })

await ok('SABnzbd: completed, repaired, failed on articles, failed on the client, still running', async () => {
  assert.deepEqual(sabnzbdJobOutcome(sab([{ nzo_id: 'SABnzbd_nzo_1', status: 'Completed', stage_log: [repairStage('Quick Check OK')] }]), 'SABnzbd_nzo_1'),
    { ok: true, repaired: false })
  assert.deepEqual(sabnzbdJobOutcome(sab([{ nzo_id: 'SABnzbd_nzo_1', status: 'Completed', stage_log: [repairStage('[x] Repaired in 12 seconds')] }]), 'SABnzbd_nzo_1'),
    { ok: true, repaired: true })
  for (const message of ['Aborted, cannot be completed - https://sabnzbd.org/not-complete', 'Download failed - Not on your server(s)',
    'Repair failed, not enough repair blocks (12 short)']) {
    assert.deepEqual(sabnzbdJobOutcome(sab([{ nzo_id: 'a', status: 'Failed', fail_message: message }]), 'a'), { ok: false, reason: 'missing_articles' }, message)
  }
  assert.deepEqual(sabnzbdJobOutcome(sab([{ nzo_id: 'a', status: 'Failed', fail_message: 'Unpacking failed, archive requires a password' }]), 'a'),
    { ok: false, reason: 'client_failed' })
  for (const status of ['Queued', 'Verifying', 'Repairing', 'Extracting', 'Moving', 'Running']) {
    assert.equal(sabnzbdJobOutcome(sab([{ nzo_id: 'a', status }]), 'a'), null, status)
  }
  // Another job's row, or no history at all, says nothing of this one.
  assert.equal(sabnzbdJobOutcome(sab([{ nzo_id: 'b', status: 'Completed' }]), 'a'), null)
  assert.equal(sabnzbdJobOutcome(null, 'a'), null)
})

await ok('NZBGet: success, repair, health and par failures, a script warning, not yet in the history', async () => {
  const history = (row) => ({ result: [{ NZBID: 7, ...row }] })
  assert.deepEqual(nzbgetJobOutcome(history({ Status: 'SUCCESS/ALL', RepairTimeSec: 0 }), '7'), { ok: true, repaired: false })
  assert.deepEqual(nzbgetJobOutcome(history({ Status: 'SUCCESS/PAR', RepairTimeSec: 41 }), '7'), { ok: true, repaired: true })
  for (const status of ['FAILURE/HEALTH', 'FAILURE/PAR', 'DELETED/HEALTH', 'WARNING/DAMAGED']) {
    assert.deepEqual(nzbgetJobOutcome(history({ Status: status }), '7'), { ok: false, reason: 'missing_articles' }, status)
  }
  for (const status of ['WARNING/SCRIPT', 'FAILURE/UNPACK', 'DELETED/MANUAL', 'WARNING/PASSWORD']) {
    assert.deepEqual(nzbgetJobOutcome(history({ Status: status }), '7'), { ok: false, reason: 'client_failed' }, status)
  }
  assert.equal(nzbgetJobOutcome(history({ Status: 'SUCCESS/ALL' }), '8'), null)
  assert.equal(nzbgetJobOutcome({ result: [] }, '7'), null)
})

await ok('the outcome maps onto the indexer report the built-in downloader sends', async () => {
  assert.equal(indexerReportStatus({ ok: true, repaired: false }), 'success')
  assert.equal(indexerReportStatus({ ok: true, repaired: true }), 'repair')
  assert.equal(indexerReportStatus({ ok: false, reason: 'missing_articles' }), 'failure')
  // A failure of the client itself (unpacking, a password, the disk) says nothing about the post: not reported.
  assert.equal(indexerReportStatus({ ok: false, reason: 'client_failed' }), null)
  const sent = []
  const report = await reportIndexerDownload({ nzbUrl: 'https://indexer.invalid/getnzb?id=abc', nzb: '', result: { ok: false, reason: 'missing_articles' },
    apikey: 'k', fetchText: async (url) => { sent.push(url); return '' }, base: 'https://indexer.invalid' })
  assert.deepEqual(report, { reported: true, status: 'failure', id: 'abc' })
  assert.match(sent[0], /t=report&id=abc&status=failure&apikey=k$/)
})

await ok('the client is asked over its own API: SABnzbd history by job id, NZBGet JSON-RPC history with its credentials', async () => {
  const asked = []
  const request = async (url, init) => {
    asked.push({ url, init })
    return url.endsWith('/jsonrpc')
      ? { status: 200, body: JSON.stringify({ result: [{ NZBID: 3, Status: 'SUCCESS/ALL' }] }) }
      : { status: 200, body: JSON.stringify(sab([{ nzo_id: 'n1', status: 'Completed' }])) }
  }
  assert.deepEqual(await nzbJobOutcome({ client: 'sabnzbd', url: 'http://sab.local:8080/', apiKey: 's' }, 'n1', request), { ok: true, repaired: false })
  assert.match(asked[0].url, /^http:\/\/sab\.local:8080\/api\?mode=history&output=json&limit=200&nzo_ids=n1&apikey=s$/)
  assert.deepEqual(await nzbJobOutcome({ client: 'nzbget', url: 'http://nzbget.local:6789', username: 'u', password: 'p' }, '3', request),
    { ok: true, repaired: false })
  assert.equal(asked[1].url, 'http://nzbget.local:6789/jsonrpc')
  assert.equal(JSON.parse(asked[1].init.body).method, 'history')
  assert.equal(asked[1].init.headers.Authorization, nzbgetAuth({ username: 'u', password: 'p' }))
  // No answer, an HTTP error, or an unreadable body is "not finished yet", never an outcome.
  assert.equal(await nzbJobOutcome({ client: 'sabnzbd', url: 'http://sab.local' }, 'n1', async () => { throw new Error('ECONNREFUSED') }), null)
  assert.equal(await nzbJobOutcome({ client: 'sabnzbd', url: 'http://sab.local' }, 'n1', async () => ({ status: 403, body: '' })), null)
  assert.equal(await nzbJobOutcome({ client: 'sabnzbd', url: 'http://sab.local' }, 'n1', async () => ({ status: 200, body: '<html>' })), null)
  assert.equal(await nzbJobOutcome({ client: 'sabnzbd', url: '' }, 'n1', request), null)
})

await ok('the watcher polls until the job finishes, reports once, and gives up after its limit', async () => {
  // A fake clock and timer queue: each scheduled tick runs when the test advances.
  let clock = 0
  const timers = []
  const setTimer = (fn, ms) => { const handle = { fn, at: clock + ms }; timers.push(handle); return handle }
  const clearTimer = (handle) => { const i = timers.indexOf(handle); if (i >= 0) timers.splice(i, 1) }
  const advance = async () => { const next = timers.shift(); clock = next.at; await next.fn() }
  const statuses = ['Downloading', 'Repairing', 'Completed']
  let polls = 0
  const request = async () => ({ status: 200, body: JSON.stringify(sab([{ nzo_id: 'j', status: statuses[Math.min(polls++, 2)], stage_log: [repairStage('Repaired in 3 seconds')] }])) })
  const outcomes = []
  watchNzbJob({ opts: { client: 'sabnzbd', url: 'http://sab.local' }, id: 'j', onOutcome: (o) => outcomes.push(o), request,
    intervalMs: 1000, maxMs: 10_000, now: () => clock, setTimer, clearTimer })
  while (timers.length) await advance()
  assert.equal(polls, 3)
  assert.deepEqual(outcomes, [{ ok: true, repaired: true }])
  // A job that never finishes is dropped at the limit, unreported.
  let waits = 0
  watchNzbJob({ opts: { client: 'sabnzbd', url: 'http://sab.local' }, id: 'j', onOutcome: () => { throw new Error('never') },
    request: async () => { waits++; return { status: 200, body: JSON.stringify(sab([])) } }, intervalMs: 1000, maxMs: 5000, now: () => clock, setTimer, clearTimer })
  while (timers.length) await advance()
  assert.equal(waits, 5)
  // Stopped before its first poll: nothing is asked.
  let asked = 0
  const stop = watchNzbJob({ opts: { client: 'sabnzbd', url: 'http://sab.local' }, id: 'j', onOutcome: () => {}, request: async () => { asked++; return null },
    intervalMs: 1000, maxMs: 5000, now: () => clock, setTimer, clearTimer })
  stop()
  assert.equal(timers.length, 0)
  assert.equal(asked, 0)
})

console.log(`nzb client report selftest ok (${checks} checks)`)
