/**
 * Self-test for the binary benchmark verdict (scripts/benchmark-verdict.mjs), the gate
 * classifier that feeds it (.local/scripts/probe-gates.mjs), and the NOW pane's log parser.
 *
 * The verdict only decides where an entry is counted; PASS still requires the unchanged
 * certified gate. The negative block pins that no wrong-work signal (wrong work, sibling
 * season, wrong episode, same title different year, movie for TV, OVA sibling) can ever
 * become PASS or leave the denominator as UNREACHABLE.
 */
import assert from 'node:assert/strict'
import {
  STATE,
  addVerdict,
  emptyVerdictTally,
  formatHeadline,
  formatResultLine,
  gateVerdict,
  isWrongSeriesCode,
  ledgerRowVerdict,
  noSeedersFreshlyMeasuredDead,
  notPassGroup,
  notPassVerdict,
  parseResultLine,
  reportRowVerdict,
  rowsVerdictHeadline,
  verdictHeadline,
  verdictLabel
} from './benchmark-verdict.mjs'
import {
  GATE_METRIC,
  addGateCounts,
  classifyProbeGates,
  compactGate,
  emptyGateCounts,
  gateVerdictOf,
  passHeadline
} from '../.local/scripts/probe-gates.mjs'
import { parseLog } from '../.local/scripts/audit-now.mjs'

let failures = 0
function check (name, fn) {
  try {
    fn()
    console.log(`ok   ${name}`)
  } catch (error) {
    failures++
    console.log(`FAIL ${name}\n     ${error?.message || error}`)
  }
}

const H = n => String(n).repeat(40).slice(0, 40)
const PROBED_AT = '2026-10-01T12:00:00.000Z'
const minutesBefore = m => new Date(Date.parse(PROBED_AT) - m * 60_000).toISOString()

function certifiedProbe (mutate) {
  const probe = {
    id: 900001,
    status: 'ok',
    probedAt: PROBED_AT,
    productionSelection: {
      ok: true,
      reason: null,
      selected: { title: '[Group] Synthetic Show - 01 [1080p].mkv', seeders: 12, infoHash: H('a') },
      verification: { verdict: 'verified', conflicts: [] },
      selectedFileVerification: {
        verification: { verdict: 'verified', conflicts: [], selectedFiles: [{ video: true, path: 'Synthetic Show/01.mkv' }] }
      },
      operationalFinality: { verdict: 'verified_measured_seeders', reason: 'source_measured_live_seeders', seeders: 12 }
    }
  }
  mutate?.(probe)
  return probe
}

function noPickProbe (reason, extra = {}) {
  return {
    id: 900002,
    status: 'miss',
    missClass: reason,
    probedAt: PROBED_AT,
    productionSelection: { ok: false, reason, selected: null, skips: [], pick: { attempts: [] }, ...extra }
  }
}

function receipt (hashes, { minutes = 1, status = 'fetched', version = 'seeder-scrape-v1' } = {}) {
  return {
    version,
    hashes,
    endpoint: 'http://tracker.invalid/scrape',
    budgetMs: 8000,
    startedAt: minutesBefore(minutes),
    finishedAt: minutesBefore(minutes),
    requests: [{ hashes, status }]
  }
}

function deadSwarmProbe ({ receipts, attempts, skips } = {}) {
  return noPickProbe('no_seeders', {
    skips: skips || [
      { reason: 'no_seeders', hash: H('b') },
      { reason: 'no_seeders', hash: H('c') },
      { reason: 'wrong_group', hash: H('d') }
    ],
    pick: { attempts: [], deadOnly: 2, seederScrapes: receipts || [receipt([H('b'), H('c')])] },
    ...(attempts ? { deliverySelection: { attempts, reason: 'no_seeders' } } : {})
  })
}

const verdictOf = probe => classifyProbeGates(probe).verdict

// --- gate verdicts -------------------------------------------------------------------

check('metric is bumped so stale indexes rebuild', () => {
  assert.equal(GATE_METRIC, 'binary_pass_reachable_v1')
})

check('certified gate is PASS', () => {
  const gate = classifyProbeGates(certifiedProbe())
  assert.equal(gate.outcome, 'certified')
  assert.deepEqual([gate.verdict.state, gate.verdict.reason], [STATE.PASS, null])
})

check('files proven without measured seeders is NOT PASS insufficient evidence', () => {
  const v = verdictOf(certifiedProbe(p => { p.productionSelection.operationalFinality = { verdict: 'unproven' } }))
  assert.deepEqual([v.state, v.reason, v.group], [STATE.NOT_PASS, 'seeders_unmeasured', 'insufficient_evidence'])
})

check('selected-file metadata unavailable is NOT PASS insufficient evidence', () => {
  const v = verdictOf(certifiedProbe(p => { p.productionSelection.selectedFileVerification = { fetchStatus: 'unavailable' } }))
  assert.deepEqual([v.state, v.reason, v.group], [STATE.NOT_PASS, 'selected_file_metadata_unavailable', 'insufficient_evidence'])
})

check('title contradicted by a sibling is NOT PASS wrong series (sibling id stripped)', () => {
  const v = verdictOf(certifiedProbe(p => {
    p.productionSelection.verification = { verdict: 'contradicted', conflicts: ['wrong_sibling:4242'] }
    p.productionSelection.selectedFileVerification.verification.verdict = 'ambiguous'
  }))
  assert.deepEqual([v.state, v.reason, v.group], [STATE.NOT_PASS, 'wrong_sibling', 'wrong_series'])
})

check('source failure is RETRYING while pending and NOT PASS source timeout once retries are spent', () => {
  const probe = { id: 900003, status: 'unproven_source_failure', missClass: 'source_failure_retryable' }
  const gate = classifyProbeGates(probe)
  assert.deepEqual([gate.verdict.state, gate.verdict.reason], [STATE.RETRYING, 'source_timeout'])
  const final = gateVerdict(gate, probe, { final: true })
  assert.deepEqual([final.state, final.reason, final.group], [STATE.NOT_PASS, 'source_timeout', 'source_timeout'])
})

check('Defect A: a metadata hole is unproven + RETRYING, never FAILED, even beside a title conflict', () => {
  for (const conflicts of [[], ['wrong_season']]) {
    const probe = certifiedProbe(p => {
      p.status = 'unproven_metadata_failure'
      p.missClass = 'metadata_failure_retryable'
      p.productionSelection.selectedFileVerification = { fetchStatus: 'unavailable' }
      p.productionSelection.verification = { verdict: conflicts.length ? 'contradicted' : 'verified', conflicts }
    })
    const gate = classifyProbeGates(probe)
    assert.equal(gate.outcome, 'unproven')
    assert.notEqual(gate.outcome, 'failed')
    assert.deepEqual([gate.verdict.state, gate.verdict.reason], [STATE.RETRYING, 'metadata_unavailable'])
    const final = gateVerdict(gate, probe, { final: true })
    assert.equal(final.state, STATE.NOT_PASS)
    // Once final, a recorded wrong-series conflict still wins over the missing metadata.
    assert.equal(final.group, conflicts.length ? 'wrong_series' : 'insufficient_evidence')
  }
})

check('over the size band is NOT PASS blocked by size (inside the denominator)', () => {
  const v = verdictOf(noPickProbe('over_size_band'))
  assert.deepEqual([v.state, v.group], [STATE.NOT_PASS, 'blocked_by_size'])
})

check('no_result / no_match stay NOT PASS no acceptable release', () => {
  for (const reason of ['no_result', 'no_match', 'candidate_pool_exhausted', 'not_trusted', 'raw_disc', 'junk_extra',
    'invalid_candidate_hash', 'torrent_safety_dangerous_files']) {
    const v = verdictOf(noPickProbe(reason))
    assert.deepEqual([v.state, v.reason, v.group], [STATE.NOT_PASS, reason, 'no_acceptable_release'], reason)
  }
})

check('delivery attempt limit and unknown availability are insufficient evidence', () => {
  for (const reason of ['delivery_attempt_limit', 'verified_delivery_availability_unknown', 'shared_relation_alias']) {
    assert.equal(verdictOf(noPickProbe(reason)).group, 'insufficient_evidence', reason)
  }
})

check('lifecycle and format exclusions are UNREACHABLE; legacy official leaves the denominator', () => {
  assert.deepEqual([verdictOf({ status: 'not_yet_released' }).state, verdictOf({ status: 'not_yet_released' }).reason], [STATE.UNREACHABLE, 'unaired'])
  assert.equal(verdictOf({ status: 'cancelled' }).reason, 'cancelled')
  assert.equal(verdictOf({ status: 'unsupported_format_music' }).reason, 'music')
  assert.deepEqual([verdictOf({ status: 'official_upload' }).state, verdictOf({ status: 'official_upload' }).reason], [STATE.UNREACHABLE, 'legacy_official'])
})

check('RELEASING is reachable like any other airing status', () => {
  const v = verdictOf({ ...noPickProbe('no_match'), mediaStatus: 'RELEASING' })
  assert.equal(v.state, STATE.NOT_PASS)
})

// --- no seeders: unreachable only with a fresh receipt for every accepted candidate --

check('every accepted candidate freshly measured dead by receipt is UNREACHABLE no seeders', () => {
  const probe = deadSwarmProbe()
  assert.equal(noSeedersFreshlyMeasuredDead(probe.productionSelection, probe.probedAt), true)
  assert.deepEqual([verdictOf(probe).state, verdictOf(probe).reason], [STATE.UNREACHABLE, 'no_seeders'])
})

check('a dead swarm refused during delivery with its own receipt still counts as measured dead', () => {
  const probe = deadSwarmProbe({
    skips: [{ reason: 'no_seeders', hash: H('c') }],
    receipts: [receipt([H('c')])],
    attempts: [{ decision: 'rejected', reason: 'dead_swarm', selected: { infoHash: H('b') },
      selectedFileVerification: { seederScrape: receipt([H('b')]) } }]
  })
  assert.equal(verdictOf(probe).state, STATE.UNREACHABLE)
})

check('listing zeros without a tracker receipt stay NOT PASS insufficient evidence', () => {
  const v = verdictOf(deadSwarmProbe({ receipts: [] }))
  assert.deepEqual([v.state, v.reason, v.group], [STATE.NOT_PASS, 'no_seeders_unconfirmed', 'insufficient_evidence'])
})

check('a receipt that misses one dead candidate does not make the entry unreachable', () => {
  assert.equal(verdictOf(deadSwarmProbe({ receipts: [receipt([H('b')])] })).state, STATE.NOT_PASS)
})

check('a stale receipt (days old) is not a fresh measurement', () => {
  assert.equal(verdictOf(deadSwarmProbe({ receipts: [receipt([H('b'), H('c')], { minutes: 3 * 24 * 60 })] })).state, STATE.NOT_PASS)
})

check('a tracker request that did not answer is unknown, not dead', () => {
  assert.equal(verdictOf(deadSwarmProbe({ receipts: [receipt([H('b'), H('c')], { status: 'unavailable' })] })).state, STATE.NOT_PASS)
})

check('an accepted candidate that was alive (delivery unproven) keeps the entry reachable', () => {
  const probe = deadSwarmProbe({ attempts: [{ decision: 'unproven', reason: 'delivery_unproven', selected: { infoHash: H('e') } }] })
  assert.equal(verdictOf(probe).state, STATE.NOT_PASS)
})

check('wrong series beats a later all-dead stop', () => {
  const probe = deadSwarmProbe({
    attempts: [{ decision: 'rejected', reason: 'dead_swarm', selected: { infoHash: H('b') },
      selectedFileVerification: { seederScrape: receipt([H('b')]), verification: { conflicts: ['candidate_wrong_season'] } } }]
  })
  const v = verdictOf(probe)
  assert.deepEqual([v.state, v.reason, v.group], [STATE.NOT_PASS, 'candidate_wrong_season', 'wrong_series'])
})

// --- negative identity block: wrong work never passes and never leaves the denominator

check('wrong-work signals stay NOT PASS wrong series (never PASS, never UNREACHABLE)', () => {
  const cases = {
    'wrong work (catalog reference)': ['catalog_reference_wrong_work'],
    'sibling season': ['wrong_season'],
    'sibling season span': ['candidate_wrong_season_span'],
    'wrong episode': ['manifest_wrong_episode'],
    'same title, different year (remake)': ['release_year_mismatch'],
    'movie for a TV target': ['movie_for_tv_target'],
    'OVA / side story sibling for a TV target': ['candidate_wrong_sibling:777'],
    'named arc of another part': ['wrong_named_arc']
  }
  for (const [name, conflicts] of Object.entries(cases)) {
    const titleFail = verdictOf(certifiedProbe(p => {
      p.productionSelection.verification = { verdict: 'contradicted', conflicts }
      p.productionSelection.selectedFileVerification.verification = { verdict: 'contradicted', conflicts, selectedFiles: [] }
    }))
    assert.deepEqual([titleFail.state, titleFail.group], [STATE.NOT_PASS, 'wrong_series'], name)
    // The same conflict on a refused delivery attempt overrides any terminal stop reason.
    for (const terminal of ['over_size_band', 'no_seeders', 'delivery_attempt_limit', 'no_match']) {
      const v = verdictOf(noPickProbe(terminal, {
        deliverySelection: { reason: terminal, attempts: [{ decision: 'rejected', reason: 'contradicted_delivery',
          selected: { infoHash: H('f') }, selectedFileVerification: { verification: { conflicts } } }] }
      }))
      assert.deepEqual([v.state, v.group], [STATE.NOT_PASS, 'wrong_series'], `${name} / ${terminal}`)
    }
  }
})

check('preference filters are not identity failures', () => {
  for (const code of ['wrong_group', 'wrong_resolution', 'blacklisted_group', 'remake', 'manifest_has_no_video_files']) {
    assert.equal(isWrongSeriesCode(code), false, code)
  }
  assert.equal(notPassGroup('wrong_group'), 'insufficient_evidence')
})

// --- ledger rows ----------------------------------------------------------------------

check('ledger: retained verified evidence is PASS even when a later replay stopped elsewhere', () => {
  const v = ledgerRowVerdict({ status: 'verified_retained_evidence', reasons: [], latestFaultyReplay: { reason: 'no_seeders' } })
  assert.deepEqual([v.state, v.reason], [STATE.PASS, 'verified_retained_evidence'])
})

check('ledger: unmapped and library-split exclusions are UNREACHABLE', () => {
  assert.equal(ledgerRowVerdict({ status: 'unmapped' }).reason, 'unmapped')
  assert.equal(ledgerRowVerdict({ status: 'excluded', format: 'MUSIC' }, { format: 'MUSIC', mediaStatus: 'FINISHED' }).reason, 'music')
  assert.equal(ledgerRowVerdict({ status: 'excluded' }, { format: 'TV', mediaStatus: 'NOT_YET_RELEASED' }).reason, 'unaired')
  assert.equal(ledgerRowVerdict({ status: 'excluded' }, { format: 'TV', mediaStatus: 'CANCELLED' }).reason, 'cancelled')
})

check('ledger: an exclusion the library cannot explain stays in the denominator', () => {
  const v = ledgerRowVerdict({ status: 'excluded', reasons: [] }, { format: 'TV', mediaStatus: 'RELEASING' })
  assert.deepEqual([v.state, v.reason], [STATE.NOT_PASS, 'excluded_without_policy'])
})

check('ledger: a historical no_seeders replay is not a fresh measurement', () => {
  const v = ledgerRowVerdict({ status: 'unproven', reasons: [], latestFaultyReplay: { reason: 'no_seeders' } })
  assert.deepEqual([v.state, v.reason, v.group], [STATE.NOT_PASS, 'no_seeders_unconfirmed', 'insufficient_evidence'])
})

check('ledger: wrong-work evidence in reasons beats the terminal stop', () => {
  const v = ledgerRowVerdict({ status: 'unproven', reasons: ['selected_file_extra_identity_unproven', 'catalog_reference_wrong_work'],
    latestFaultyReplay: { reason: 'over_size_band' } })
  assert.deepEqual([v.reason, v.group], ['catalog_reference_wrong_work', 'wrong_series'])
  const size = ledgerRowVerdict({ status: 'unproven', reasons: ['selected_file_extra_identity_unproven'], latestFaultyReplay: { reason: 'over_size_band' } })
  assert.equal(size.group, 'blocked_by_size')
})

check('ledger: pending saved passes, source failures and diagnostic deliveries are not PASS', () => {
  assert.deepEqual(Object.values(ledgerRowVerdict({ status: 'saved_gate_pass_pending_independent', reasons: [] })).slice(0, 3),
    [STATE.NOT_PASS, 'saved_gate_pass_pending_independent', 'insufficient_evidence'])
  assert.equal(ledgerRowVerdict({ status: 'unproven', reasons: ['unprovenSourceFailureIds'] }).group, 'source_timeout')
  const diag = ledgerRowVerdict({ status: 'unproven', reasons: [], latestFaultyReplay: { reason: 'verified_delivery' } })
  assert.deepEqual([diag.state, diag.reason], [STATE.NOT_PASS, 'diagnostic_delivery_uncertified'])
})

// --- report rows ----------------------------------------------------------------------

check('report rows: final verdicts from row deltas', () => {
  assert.equal(reportRowVerdict({ delta: { certifiedSelections: 1, eligible: 1, selected: 1 } }).state, STATE.PASS)
  assert.equal(reportRowVerdict({ delta: { excluded: 1, excludedCancelled: 1 } }).reason, 'cancelled')
  assert.equal(reportRowVerdict({ delta: { unprovenSourceFailures: 1 } }).reason, 'source_timeout')
  assert.equal(reportRowVerdict({ delta: { eligible: 1, unprovenMetadataFailures: 1 } }).reason, 'metadata_unavailable')
  const size = reportRowVerdict({ delta: { eligible: 1, noSelection: 1 }, probe: noPickProbe('over_size_band') })
  assert.deepEqual([size.state, size.group], [STATE.NOT_PASS, 'blocked_by_size'])
  const dead = reportRowVerdict({ delta: { eligible: 1, noSelection: 1 }, probe: deadSwarmProbe() })
  assert.deepEqual([dead.state, dead.reason], [STATE.UNREACHABLE, 'no_seeders'])
  const wrong = reportRowVerdict({ delta: { eligible: 1, selected: 1, selectedFileContradicted: 1 },
    probe: certifiedProbe(p => { p.productionSelection.selectedFileVerification.verification.conflicts = ['manifest_wrong_episode'] }) })
  assert.deepEqual([wrong.reason, wrong.group], ['manifest_wrong_episode', 'wrong_series'])
  assert.equal(reportRowVerdict({ delta: { eligible: 1, selected: 1, selectedOperationalFinalityUnproven: 1 } }).reason, 'seeders_unmeasured')
  assert.equal(reportRowVerdict({ delta: {}, issues: ['missingProbeIds'] }).reason, 'integrity_issue')
})

// --- headline arithmetic and partition ------------------------------------------------

check('headline: every entry lands in exactly one state; PASS / (PASS + NOT PASS)', () => {
  const verdicts = [
    verdictOf(certifiedProbe()),
    verdictOf(certifiedProbe()),
    verdictOf(noPickProbe('over_size_band')),
    verdictOf(noPickProbe('no_match')),
    verdictOf(deadSwarmProbe()),
    verdictOf({ status: 'not_yet_released' }),
    verdictOf({ status: 'unproven_source_failure' }),
    ledgerRowVerdict({ status: 'unmapped' })
  ]
  const tally = emptyVerdictTally()
  for (const v of verdicts) addVerdict(tally, v)
  const h = verdictHeadline(tally)
  assert.equal(Object.values(tally.states).reduce((a, b) => a + b, 0), verdicts.length)
  assert.deepEqual([h.pass, h.notPass, h.reachable, h.pct], [2, 2, 4, 50])
  assert.deepEqual(h.unreachable, { unmapped: 1, unaired: 1, no_seeders: 1 })
  assert.equal(h.retrying, 1)
  assert.equal(h.total, verdicts.length)
  const lines = formatHeadline(h, { compact: true })
  assert.equal(lines.length, 2)
  assert.equal(lines[0], 'PASS 2 / reachable 4 = 50.00%   in flight: 1 retrying, 0 checking')
  assert.match(lines[1], /^UNREACHABLE 3 \(not in %\): unmapped 1, unaired 1, no seeders 1 \| NOT PASS 2: blocked by size 1, no acceptable release 1$/)
})

check('headline: extra unreachable rows and report rows', () => {
  const rows = [{ verdict: 'PASS' }, { verdict: 'NOT_PASS', verdictReason: 'no_match', verdictGroup: 'no_acceptable_release' }, { verdict: null }]
  const h = rowsVerdictHeadline(rows, { unmapped: 5 })
  assert.deepEqual([h.pass, h.reachable, h.pct, h.unreachable.unmapped, h.unreachableTotal], [1, 2, 50, 5, 5])
  assert.equal(verdictHeadline(emptyVerdictTally()).pct, null)
})

check('gate counts carry the verdict tally through the compact index form', () => {
  const counts = emptyGateCounts()
  for (const probe of [certifiedProbe(), noPickProbe('over_size_band'), { status: 'cancelled' }, { status: 'unproven_metadata_failure' }]) {
    addGateCounts(counts, compactGate(classifyProbeGates(probe)))
  }
  const h = passHeadline(counts)
  assert.deepEqual([h.pass, h.notPass, h.unreachableTotal, h.retrying], [1, 1, 1, 1])
  assert.equal(gateVerdictOf({ verdict: 'PASS' }).state, 'PASS')
  assert.equal(gateVerdictOf({ outcome: 'certified' }), null)
})

// --- console lines ----------------------------------------------------------------------

check('RESULT lines: PASS bare, NOT PASS with code and label, and they parse back', () => {
  assert.equal(formatResultLine(900001, verdictOf(certifiedProbe())), 'RESULT 900001 PASS')
  const line = formatResultLine(900002, verdictOf(noPickProbe('over_size_band')))
  assert.equal(line, `RESULT 900002 NOT PASS reason=over_size_band | ${verdictLabel('over_size_band')}`)
  assert.equal(verdictLabel('over_size_band'), 'All releases too large')
  assert.deepEqual(parseResultLine(line), { id: 900002, state: STATE.NOT_PASS, reason: 'over_size_band', label: 'All releases too large' })
  assert.deepEqual(parseResultLine('RESULT 7 PASS'), { id: 7, state: STATE.PASS, reason: null, label: null })
  assert.equal(parseResultLine('RESULT 7 CERTIFIED accept=pass'), null)
  assert.equal(notPassVerdict(null).reason, 'no_pick')
})

check('NOW pane: CHECK is CHECKING and a saved probe clears it', () => {
  const log = ['CHECK 900001 Synthetic Show ep 1 · strict AutoGrab replay', 'Saved probe-900001.json · status=ok miss=null', 'RESULT 900001 PASS'].join('\n')
  assert.deepEqual(parseLog(log), { current: null, lastSaved: 900001 })
  assert.equal(parseLog(log.split('\n')[0]).current.state, 'CHECKING')
})

check('NOW pane: a runner retry is RETRYING, never idle', () => {
  const log = [
    'CHECK 900003 Synthetic Show ep 1 · strict AutoGrab replay',
    'Saved probe-900003.json · status=unproven_source_failure miss=source_failure_retryable',
    'RESULT 900003 RETRYING reason=source_timeout | Source timed out after retries',
    'RETRYING #900003 in 15s | evidence unavailable | attempt 2/3'
  ].join('\n')
  const { current } = parseLog(log)
  assert.deepEqual([current.state, current.id, current.title, current.attempt, current.attempts], ['RETRYING', 900003, 'Synthetic Show', 2, 3])
  // Even right after the save, before the retry line, the entry is RETRYING.
  assert.equal(parseLog(log.split('\n').slice(0, 3).join('\n')).current.state, 'RETRYING')
})

check('NOW pane: the worker-level retry, metadata resume, deferral and legacy lines are RETRYING', () => {
  assert.equal(parseLog('  RETRYING #900004 in 30s | nyaa search budget reached | attempt 3').current.state, 'RETRYING')
  assert.equal(parseLog('  RETRY #900004 in 30s | x | attempt 3').current.state, 'RETRYING')
  const resume = parseLog('RETRYING 900005 Synthetic Show · resume exact selected metadata only').current
  assert.deepEqual([resume.state, resume.id, resume.title], ['RETRYING', 900005, 'Synthetic Show'])
  assert.equal(parseLog('CHECK 900005 Synthetic Show ﾂｷ resume exact selected metadata only').current.state, 'RETRYING')
  assert.equal(parseLog('RETRYING #900006 | deferred after 3 attempts; checkpoint remains pending').current.deferred, true)
  assert.equal(parseLog('UNPROVEN #900006 | deferred after 3 attempts; checkpoint remains pending').current.state, 'RETRYING')
})

check('NOW pane: a final verdict or the next CHECK ends a retry', () => {
  const retry = 'RETRYING #900007 in 15s | evidence unavailable | attempt 2/3'
  assert.equal(parseLog(`${retry}\n  NOT PASS #900007 reason=source_timeout | retry deadline reached`).current, null)
  assert.equal(parseLog(`${retry}\nRESULT 900007 NOT PASS reason=no_match | No matching release`).current, null)
  assert.equal(parseLog(`${retry}\nCHECK 900008 Other ep 1 · strict AutoGrab replay`).current.state, 'CHECKING')
})

if (failures) {
  console.log(`\n${failures} benchmark verdict check(s) failed`)
  process.exitCode = 1
} else {
  console.log('\nbenchmark verdict selftest passed')
}
