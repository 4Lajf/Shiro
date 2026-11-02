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
  GROUP_LABEL,
  NOT_PASS_GROUPS,
  STATE,
  addVerdict,
  emptyVerdictTally,
  formatHeadline,
  formatResultLine,
  gateVerdict,
  isWrongSeriesCode,
  ledgerRowVerdict,
  mergeVerdictTallies,
  noSeedersFreshlyMeasuredDead,
  notPassGroup,
  notPassVerdict,
  parseResultLine,
  possiblyInaccurateCandidates,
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

/** A strict candidate pool row, as `strictCandidatePool` records it. */
const poolRow = (hash, title = `[G${String(hash).slice(0, 1)}] Synthetic Show - 01 [1080p].mkv`, extra = {}) =>
  ({ title, infoHash: hash, infoHashV1: hash, host: 'nyaa', kind: 'torrent', fallbackLanguage: false, ...extra })

function withPool (probe, rows) {
  probe.strictReplay = { cascade: { candidatePool: rows } }
  return probe
}

function deadSwarmProbe ({ receipts, attempts, skips, pool } = {}) {
  return withPool(noPickProbe('no_seeders', {
    skips: skips || [
      { reason: 'no_seeders', hash: H('b') },
      { reason: 'no_seeders', hash: H('c') },
      // Refused by acceptCandidate itself: never matcher-accepted, so it does not count.
      { reason: 'not_trusted', hash: H('d') }
    ],
    pick: { attempts: [], deadOnly: 2, seederScrapes: receipts || [receipt([H('b'), H('c')])] },
    ...(attempts ? { deliverySelection: { attempts, reason: 'no_seeders' } } : {})
  }), pool || [poolRow(H('b')), poolRow(H('c')), poolRow(H('d'))])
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

/** A v17 row whose torrent walk delivered nothing and whose NZB fallback recorded `certification`. */
function usenetProbe (certification, status = certification.verdict === 'certified' ? 'ok' : 'miss') {
  const probe = noPickProbe('candidate_pool_exhausted', {
    policy: 'all_content_verified_selection_v17',
    deliverySelection: { attempts: [{ decision: 'unproven', reason: 'delivery_unavailable' }], reason: 'candidate_pool_exhausted' },
    usenetFallback: { version: 'strict-usenet-fallback-v1', screen: { ok: true, attempts: [{ decision: 'accepted', reason: 'nzb_delivery',
      nyaaExistence: { verdict: 'exists' } }] }, certification }
  })
  probe.status = status
  if (status === 'ok') probe.missClass = null
  return probe
}

check('v17: a certified Usenet delivery is PASS via Usenet, named apart inside PASS', () => {
  const gate = classifyProbeGates(usenetProbe({ verdict: 'certified', reason: 'usenet_delivery' }))
  assert.equal(gate.outcome, 'certified')
  assert.equal(gate.passVia, 'usenet')
  assert.deepEqual([gate.verdict.state, gate.verdict.reason], [STATE.PASS, 'usenet_delivery'])
  const counts = emptyGateCounts()
  addGateCounts(counts, gate)
  addGateCounts(counts, classifyProbeGates(certifiedProbe()))
  const headline = passHeadline(counts)
  assert.deepEqual([headline.pass, headline.passViaUsenet, headline.reachable], [2, 1, 2])
  assert.match(formatHeadline(headline, { compact: true })[0], /^PASS 2 \/ reachable 2 = 100\.00% · PASS via Usenet 1 \(torrent 1\)$/)
  // A torrent-only headline reads as before.
  assert.doesNotMatch(formatHeadline(verdictHeadline(addVerdict(emptyVerdictTally(), { state: STATE.PASS })))[0], /Usenet/)
  // The compact index form keeps the reason, so a rebuilt tally still splits it.
  const rebuilt = emptyVerdictTally()
  addVerdict(rebuilt, gateVerdictOf(compactGate(gate)))
  assert.equal(rebuilt.passViaUsenet, 1)
})

check('v17: a Usenet delivery the probe could not certify is never PASS', () => {
  for (const reason of ['usenet_files_unproven', 'usenet_existence_unproven', 'usenet_not_trusted']) {
    const v = verdictOf(usenetProbe({ verdict: 'refused', reason }))
    assert.equal(v.state, STATE.NOT_PASS, reason)
    // Even a row claiming status ok without the certification stays out.
    assert.notEqual(verdictOf(usenetProbe({ verdict: 'refused', reason }, 'ok')).state, STATE.PASS, reason)
  }
  assert.equal(verdictOf(usenetProbe({ verdict: 'not_applicable', reason: null })).state, STATE.NOT_PASS)
  // The report: certified selections over Usenet are PASS usenet_delivery; an uncertified delivery names what is missing.
  assert.deepEqual(Object.values(reportRowVerdict({ delta: { certifiedSelections: 1, certifiedUsenetSelections: 1 } })).slice(0, 2),
    [STATE.PASS, 'usenet_delivery'])
  assert.deepEqual(Object.values(reportRowVerdict({ delta: { certifiedSelections: 1 } })).slice(0, 2), [STATE.PASS, null])
  const unproven = reportRowVerdict({ delta: { noSelection: 1, usenetDeliveryUnproven: 1 },
    probe: usenetProbe({ verdict: 'refused', reason: 'usenet_files_unproven' }) })
  assert.deepEqual([unproven.state, unproven.reason, unproven.group], [STATE.NOT_PASS, 'usenet_files_unproven', 'insufficient_evidence'])
  assert.equal(verdictLabel('usenet_delivery'), 'Delivered over Usenet; Anime Tosho file list proves the episode')
  // An NZB nyaa could not vouch for waits like a torrent nyaa could not vouch for.
  const waiting = usenetProbe({ verdict: 'not_delivered', reason: 'existence_unconfirmed' }, 'unproven_source_failure')
  waiting.productionSelection.usenetFallback.screen = { ok: false, reason: 'existence_unconfirmed', attempts: [] }
  const gate = classifyProbeGates(waiting)
  assert.deepEqual([gate.verdict.state, gate.verdict.reason], [STATE.RETRYING, 'nyaa_existence_unconfirmed'])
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

check('over the size band is NOT PASS insufficient evidence, worded as the app words it (size is never a refusal)', () => {
  const v = verdictOf(noPickProbe('over_size_band'))
  assert.deepEqual([v.state, v.group], [STATE.NOT_PASS, 'insufficient_evidence'])
  assert.equal(verdictLabel('over_size_band'), 'No release could be proven')
  assert.ok(!NOT_PASS_GROUPS.includes('blocked_by_size') && !Object.values(GROUP_LABEL).some(label => /size/i.test(label)), 'no size group')
})

check('a tally or row stored with the retired size group counts under insufficient evidence', () => {
  const stored = emptyVerdictTally()
  stored.states.NOT_PASS = 2
  stored.notPass.blocked_by_size = { total: 2, reasons: { over_size_band: 2 } }
  stored.possiblyInaccurate = 1
  stored.possiblyInaccurateByGroup = { blocked_by_size: 1 }
  const merged = mergeVerdictTallies([stored, addVerdict(emptyVerdictTally(), { state: STATE.NOT_PASS, reason: 'no_seeders_unconfirmed' })])
  assert.equal(merged.notPass.blocked_by_size, undefined)
  assert.deepEqual(merged.notPass.insufficient_evidence, { total: 3, reasons: { over_size_band: 2, no_seeders_unconfirmed: 1 } })
  assert.deepEqual(merged.possiblyInaccurateByGroup, { insufficient_evidence: 1 })
  const h = verdictHeadline(merged)
  assert.equal(Object.values(h.notPassByGroup).reduce((n, bucket) => n + bucket.total, 0), h.notPass, 'every NOT PASS row is in a group')
  const row = rowsVerdictHeadline([{ verdict: STATE.NOT_PASS, verdictReason: 'over_size_band', verdictGroup: 'insufficient_evidence' }])
  assert.equal(row.notPassByGroup.insufficient_evidence.total, 1)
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
  assert.equal(noSeedersFreshlyMeasuredDead(probe.productionSelection, probe.probedAt,
    { candidatePool: probe.strictReplay.cascade.candidatePool }), true)
  assert.deepEqual([verdictOf(probe).state, verdictOf(probe).reason], [STATE.UNREACHABLE, 'no_seeders'])
})

check('Finding r2: without the candidate pool, "every candidate is dead" is unproven', () => {
  const probe = deadSwarmProbe()
  delete probe.strictReplay
  assert.equal(noSeedersFreshlyMeasuredDead(probe.productionSelection, probe.probedAt), false)
  for (const v of [verdictOf(probe), reportRowVerdict({ delta: { noSelection: 1 }, probe })]) {
    assert.deepEqual([v.state, v.reason], [STATE.NOT_PASS, 'no_seeders_unconfirmed'])
  }
  assert.equal(verdictOf(deadSwarmProbe({ pool: [] })).state, STATE.NOT_PASS)
})

check('Finding r2: a pool row the picker never evaluated (RAW behind a dead English copy) keeps the entry reachable', () => {
  // The fallback-language pass runs only when the English pass accepted nothing, before
  // the seeder filter; the live RAW row leaves no skip record at all.
  const raw = poolRow(H('e'), '[Ohys-Raws] Synthetic Show - 01 (BS11 1920x1080 x264 AAC).mp4', { fallbackLanguage: true, languageLabel: 'RAW' })
  const probe = deadSwarmProbe({ pool: [poolRow(H('b')), poolRow(H('c')), poolRow(H('d')), raw] })
  for (const v of [verdictOf(probe), gateVerdict(classifyProbeGates(probe), probe, { final: true }),
    reportRowVerdict({ delta: { noSelection: 1 }, probe })]) {
    assert.deepEqual([v.state, v.reason, v.group], [STATE.NOT_PASS, 'no_seeders_unconfirmed', 'insufficient_evidence'])
  }
  // Same for a Usenet row dropped silently because Usenet is not pickable.
  const nzb = poolRow('', '[G] Synthetic Show - 01 [1080p].nzb', { infoHash: '', infoHashV1: '', kind: 'nzb' })
  assert.equal(verdictOf(deadSwarmProbe({ pool: [poolRow(H('b')), poolRow(H('c')), nzb] })).state, STATE.NOT_PASS)
})

check('Finding r2: a hashless pre-acceptance refusal accounts for exactly one pool row of that title', () => {
  const title = '[Other] Different Show - 01 [1080p].mkv'
  const skips = [{ reason: 'no_seeders', hash: H('b') }, { reason: 'title_mismatch', title }]
  const receipts = [receipt([H('b')])]
  const one = deadSwarmProbe({ skips, receipts, pool: [poolRow(H('b')), poolRow(H('f'), title)] })
  assert.deepEqual([verdictOf(one).state, verdictOf(one).reason], [STATE.UNREACHABLE, 'no_seeders'])
  // Two rows share the title but only one refusal was recorded: the other was never evaluated.
  const two = deadSwarmProbe({ skips, receipts, pool: [poolRow(H('b')), poolRow(H('f'), title), poolRow(H('9'), title)] })
  assert.equal(verdictOf(two).state, STATE.NOT_PASS)
})

check('Finding r3: a hashless listing zero can never be measured, so the entry stays NOT PASS unconfirmed', () => {
  // An RSS row with an empty nyaa:infoHash (or an HTML row with no magnet) the listing
  // reports at zero seeders: the picker skips it as no_seeders with no hash. Beside an
  // in-band copy the tracker measured dead, it used to be credited by title.
  const title = '[Alpha] Synthetic Show - 01 [1080p].mkv'
  const hashless = poolRow('', title, { infoHash: '', infoHashV1: null })
  for (const hash of ['', null, undefined]) {
    const probe = deadSwarmProbe({
      skips: [{ reason: 'no_seeders', hash, title }, { reason: 'no_seeders', hash: H('b') }],
      receipts: [receipt([H('b')])],
      pool: [hashless, poolRow(H('b'))]
    })
    assert.equal(noSeedersFreshlyMeasuredDead(probe.productionSelection, probe.probedAt,
      { candidatePool: probe.strictReplay.cascade.candidatePool }), false, String(hash))
    for (const v of [verdictOf(probe), gateVerdict(classifyProbeGates(probe), probe, { final: true }),
      reportRowVerdict({ delta: { noSelection: 1 }, probe })]) {
      assert.deepEqual([v.state, v.reason, v.group], [STATE.NOT_PASS, 'no_seeders_unconfirmed', 'insufficient_evidence'], String(hash))
    }
  }
  // Control: the same listing zero WITH a hash and a receipt for it is measured dead.
  const hashed = deadSwarmProbe({
    skips: [{ reason: 'no_seeders', hash: H('a'), title }, { reason: 'no_seeders', hash: H('b') }],
    receipts: [receipt([H('a'), H('b')])],
    pool: [poolRow(H('a'), title), poolRow(H('b'))]
  })
  assert.equal(verdictOf(hashed).state, STATE.UNREACHABLE)
})

check('Finding r3: a dead-swarm delivery attempt with no hash is unproven, not dead', () => {
  for (const selected of [{ infoHash: '' }, null]) {
    const probe = deadSwarmProbe({
      skips: [{ reason: 'no_seeders', hash: H('c') }],
      receipts: [receipt([H('c')])],
      attempts: [{ decision: 'rejected', reason: 'dead_swarm', selected }],
      pool: [poolRow(H('c'))]
    })
    assert.deepEqual([verdictOf(probe).state, verdictOf(probe).reason], [STATE.NOT_PASS, 'no_seeders_unconfirmed'])
  }
})

check('Finding r2: malformed probe lists never throw; the verdict stays conservative', () => {
  const bad = deadSwarmProbe()
  bad.productionSelection.verification = { conflicts: 1 }
  bad.productionSelection.selectedFileVerification = { verification: { conflicts: 'x' } }
  bad.productionSelection.pick.seederScrapes = 7
  const v = reportRowVerdict({ delta: { noSelection: 1 }, issues: 3, probe: bad })
  assert.deepEqual([v.state, v.reason], [STATE.NOT_PASS, 'no_seeders_unconfirmed'])
  assert.equal(verdictOf(deadSwarmProbe({ skips: 5 })).state, STATE.NOT_PASS)
  const attemptsBad = deadSwarmProbe({ attempts: [{ decision: 'rejected', reason: 'dead_swarm', skips: 1,
    result: { skips: true }, pick: { seederScrapes: 'x' }, selectedFileVerification: { verification: { conflicts: 2 } } }] })
  assert.doesNotThrow(() => reportRowVerdict({ delta: { noSelection: 1 }, probe: attemptsBad }))
  assert.doesNotThrow(() => verdictOf(attemptsBad))
  const receiptBad = deadSwarmProbe({ receipts: [{ ...receipt([H('b'), H('c')]), requests: [{ status: 'fetched', hashes: 4 }] }] })
  assert.equal(verdictOf(receiptBad).state, STATE.NOT_PASS)
  const selected = reportRowVerdict({ delta: { selected: 1, selectedFileContradicted: 1 },
    probe: certifiedProbe(p => { p.productionSelection.verification.conflicts = 1 }) })
  assert.deepEqual([selected.state, selected.reason], [STATE.NOT_PASS, 'files_contradicted'])
})

check('a dead swarm refused during delivery with its own receipt still counts as measured dead', () => {
  const probe = deadSwarmProbe({
    skips: [{ reason: 'no_seeders', hash: H('c') }],
    receipts: [receipt([H('c')])],
    attempts: [{ decision: 'rejected', reason: 'dead_swarm', selected: { infoHash: H('b') },
      selectedFileVerification: { seederScrape: receipt([H('b')]) } }],
    pool: [poolRow(H('b')), poolRow(H('c'))]
  })
  assert.equal(verdictOf(probe).state, STATE.UNREACHABLE)
})

check('a torrent nyaa deleted (deletion safety) is proven unusable, never mislabelled a dead torrent', () => {
  const deletedAttempt = (verdict = 'deleted') => ({ decision: 'rejected', reason: 'deleted_on_nyaa', selected: { infoHash: H('b') },
    nyaaExistence: { verdict, status: verdict === 'deleted' ? 404 : 200 } })
  const probe = deadSwarmProbe({
    skips: [{ reason: 'no_seeders', hash: H('c') }],
    receipts: [receipt([H('c')])],
    attempts: [deletedAttempt()],
    pool: [poolRow(H('b')), poolRow(H('c'))]
  })
  assert.equal(noSeedersFreshlyMeasuredDead(probe.productionSelection, probe.probedAt,
    { candidatePool: probe.strictReplay.cascade.candidatePool }), true)
  for (const v of [verdictOf(probe), reportRowVerdict({ delta: { noSelection: 1 }, probe })]) {
    assert.deepEqual([v.state, v.reason], [STATE.UNREACHABLE, 'no_seeders'])
  }
  // The deleted torrent needs its recorded `deleted` receipt; without it the claim is unproven.
  const unbacked = deadSwarmProbe({ skips: [{ reason: 'no_seeders', hash: H('c') }], receipts: [receipt([H('c')])],
    attempts: [deletedAttempt('exists')], pool: [poolRow(H('b')), poolRow(H('c'))] })
  assert.equal(verdictOf(unbacked).state, STATE.NOT_PASS)
})

check('a walk nyaa could not confirm is its own retrying reason, not a source timeout', () => {
  const probe = { id: 900004, status: 'unproven_source_failure', missClass: 'source_failure_retryable',
    productionSelection: { ok: false, reason: 'existence_unconfirmed', deliverySelection: { reason: 'existence_unconfirmed', attempts: [] } } }
  const gate = classifyProbeGates(probe)
  assert.deepEqual([gate.verdict.state, gate.verdict.reason], [STATE.RETRYING, 'nyaa_existence_unconfirmed'])
  const final = gateVerdict(gate, probe, { final: true })
  assert.deepEqual([final.state, final.reason, final.group], [STATE.NOT_PASS, 'nyaa_existence_unconfirmed', 'source_timeout'])
  assert.equal(verdictLabel('nyaa_existence_unconfirmed'), 'Waiting to confirm the release on Nyaa')
  assert.notEqual(verdictLabel('nyaa_existence_unconfirmed'), verdictLabel('source_timeout'))
  // The report files it under its own list and count, which win over a source failure.
  const row = reportRowVerdict({ delta: { nyaaExistenceUnconfirmed: 1 }, probe })
  assert.deepEqual([row.state, row.reason], [STATE.NOT_PASS, 'nyaa_existence_unconfirmed'])
  assert.equal(reportRowVerdict({ delta: { nyaaExistenceUnconfirmed: 1, unprovenSourceFailures: 1 }, probe }).reason, 'nyaa_existence_unconfirmed')
  assert.equal(ledgerRowVerdict({ status: 'unproven', reasons: ['nyaaExistenceUnconfirmedIds'] }).reason, 'nyaa_existence_unconfirmed')
  assert.equal(verdictLabel('nyaaExistenceUnconfirmedIds'), 'Waiting to confirm the release on Nyaa')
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

check('Finding: an alive over-size candidate plus an in-band copy measured dead is NOT PASS insufficient evidence', () => {
  // The picker refuses the 200-seed remux at the size ceiling (before any scrape), then
  // scrapes the in-band copy to zero and stops at no_seeders. The remux is matcher-accepted
  // and was never measured dead, so the entry must stay in the denominator.
  const probe = deadSwarmProbe({
    skips: [
      { reason: 'over_size_band', hash: H('a'), sizePolicy: { ceiling: 'standard', band: 'remux' } },
      { reason: 'no_seeders', hash: H('b') }
    ],
    receipts: [receipt([H('b')])],
    // Every pool row is accounted for, so only the post-acceptance rule can refuse.
    pool: [poolRow(H('a')), poolRow(H('b'))]
  })
  assert.equal(noSeedersFreshlyMeasuredDead(probe.productionSelection, probe.probedAt,
    { candidatePool: probe.strictReplay.cascade.candidatePool }), false)
  const gate = classifyProbeGates(probe)
  for (const v of [gate.verdict, gateVerdict(gate, probe, { final: true }),
    reportRowVerdict({ delta: { noSelection: 1 }, issues: [], probe })]) {
    assert.notEqual(v.state, STATE.UNREACHABLE)
    assert.deepEqual([v.state, v.reason, v.group], [STATE.NOT_PASS, 'over_size_band', 'insufficient_evidence'])
  }
  // Control: the same over-size row on its own is the same verdict.
  const alone = verdictOf(noPickProbe('over_size_band', { skips: [{ reason: 'over_size_band', hash: H('a') }] }))
  assert.deepEqual([alone.state, alone.group], [STATE.NOT_PASS, 'insufficient_evidence'])
  // Where size only orders (v34 onward), the row above the ceiling was skipped for want of proof: never labelled a size refusal.
  probe.productionSelection.policy = 'all_content_verified_selection_v76'
  const ordered = verdictOf(probe)
  assert.deepEqual([ordered.state, ordered.reason, ordered.group], [STATE.NOT_PASS, 'oversized_unproven', 'insufficient_evidence'])
  assert.equal(verdictLabel('oversized_unproven'), 'Pack\'s files don\'t prove this episode')
  assert.ok(!/size/i.test(verdictLabel('oversized_unproven')), 'size is never the reason')
})

check('Finding: a multi-season batch over the ceiling plus a dead single is never UNREACHABLE', () => {
  const probe = deadSwarmProbe({
    skips: [
      { reason: 'no_seeders', hash: H('c') },
      { reason: 'over_size_band', hash: H('e'), sizePolicy: { ceiling: 'standard', band: 'remux', episodesCovered: 24 } }
    ],
    receipts: [receipt([H('c')])],
    pool: [poolRow(H('c')), poolRow(H('e'))]
  })
  const v = verdictOf(probe)
  assert.deepEqual([v.state, v.group], [STATE.NOT_PASS, 'insufficient_evidence'])
})

check('Finding: post-acceptance refusals recorded on a delivery attempt also keep the entry reachable', () => {
  const probe = deadSwarmProbe({
    skips: [{ reason: 'no_seeders', hash: H('c') }],
    receipts: [receipt([H('c')])],
    attempts: [{ decision: 'rejected', reason: 'dead_swarm', selected: { infoHash: H('b') },
      skips: [{ reason: 'over_size_band', hash: H('a') }],
      selectedFileVerification: { seederScrape: receipt([H('b')]) } }],
    pool: [poolRow(H('a')), poolRow(H('b')), poolRow(H('c'))]
  })
  assert.equal(verdictOf(probe).state, STATE.NOT_PASS)
  // A pick that recorded an over-ceiling count is the same signal without the skip list.
  const counted = deadSwarmProbe()
  counted.productionSelection.pick.overCeiling = 1
  assert.equal(verdictOf(counted).state, STATE.NOT_PASS)
})

check('a held-group (usable, waiting) or raw-disc candidate is not measured dead', () => {
  for (const reason of ['wrong_group', 'raw_disc']) {
    const probe = deadSwarmProbe({
      skips: [{ reason: 'no_seeders', hash: H('b') }, { reason: 'no_seeders', hash: H('c') }, { reason, hash: H('d') }]
    })
    assert.equal(verdictOf(probe).state, STATE.NOT_PASS, reason)
    assert.equal(verdictOf(probe).reason, 'no_seeders_unconfirmed', reason)
  }
})

check('wrong series beats a later all-dead stop', () => {
  const probe = deadSwarmProbe({
    attempts: [{ decision: 'rejected', reason: 'dead_swarm', selected: { infoHash: H('b') },
      selectedFileVerification: { seederScrape: receipt([H('b')]), verification: { conflicts: ['candidate_wrong_season'] } } }]
  })
  const v = verdictOf(probe)
  assert.deepEqual([v.state, v.reason, v.group], [STATE.NOT_PASS, 'candidate_wrong_season', 'wrong_series'])
})

check('an AnimeTosho filing under another work keeps the entry reachable without naming it wrong series', () => {
  const probe = deadSwarmProbe({
    attempts: [{ decision: 'rejected', reason: 'dead_swarm', selected: { infoHash: H('b') },
      selectedFileVerification: { seederScrape: receipt([H('b')]), verification: { conflicts: ['catalog_reference_wrong_work'] } } }]
  })
  for (const v of [verdictOf(probe), reportRowVerdict({ delta: { noSelection: 1 }, probe })]) {
    assert.deepEqual([v.state, v.reason, v.group], [STATE.NOT_PASS, 'no_seeders_unconfirmed', 'insufficient_evidence'])
  }
  for (const terminal of ['over_size_band', 'delivery_attempt_limit', 'no_match']) {
    const v = verdictOf(noPickProbe(terminal, {
      deliverySelection: { reason: terminal, attempts: [{ decision: 'rejected', reason: 'contradicted_delivery',
        selected: { infoHash: H('f') }, selectedFileVerification: { verification: { conflicts: ['catalog_reference_wrong_work'] } } }] }
    }))
    assert.deepEqual([v.state, v.reason], [STATE.NOT_PASS, terminal], terminal)
  }
})

// --- negative identity block: wrong work never passes and never leaves the denominator

check('wrong-work signals stay NOT PASS wrong series (never PASS, never UNREACHABLE)', () => {
  const cases = {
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
  const v = ledgerRowVerdict({ status: 'unproven', reasons: ['selected_file_extra_identity_unproven', 'wrong_sibling'],
    latestFaultyReplay: { reason: 'over_size_band' } })
  assert.deepEqual([v.reason, v.group], ['wrong_sibling', 'wrong_series'])
  const filed = ledgerRowVerdict({ status: 'unproven', reasons: ['catalog_reference_wrong_work'], latestFaultyReplay: { reason: 'over_size_band' } })
  assert.equal(filed.group, 'insufficient_evidence', 'an AnimeTosho filing alone does not name wrong series')
  const size = ledgerRowVerdict({ status: 'unproven', reasons: ['selected_file_extra_identity_unproven'], latestFaultyReplay: { reason: 'over_size_band' } })
  assert.equal(size.group, 'insufficient_evidence')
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
  assert.deepEqual([size.state, size.group], [STATE.NOT_PASS, 'insufficient_evidence'])
  const dead = reportRowVerdict({ delta: { eligible: 1, noSelection: 1 }, probe: deadSwarmProbe() })
  assert.deepEqual([dead.state, dead.reason], [STATE.UNREACHABLE, 'no_seeders'])
  const wrong = reportRowVerdict({ delta: { eligible: 1, selected: 1, selectedFileContradicted: 1 },
    probe: certifiedProbe(p => { p.productionSelection.selectedFileVerification.verification.conflicts = ['manifest_wrong_episode'] }) })
  assert.deepEqual([wrong.reason, wrong.group], ['manifest_wrong_episode', 'wrong_series'])
  assert.equal(reportRowVerdict({ delta: { eligible: 1, selected: 1, selectedOperationalFinalityUnproven: 1 } }).reason, 'seeders_unmeasured')
  assert.equal(reportRowVerdict({ delta: {}, issues: ['missingProbeIds'] }).reason, 'integrity_issue')
  // A delivered pick is judged on its own conflicts: an earlier refused attempt's wrong-series refusal does not file it as wrong series.
  const refusedThenDelivered = certifiedProbe(p => {
    p.productionSelection.deliverySelection = { reason: 'verified_delivery', attempts: [
      { decision: 'rejected', reason: 'contradicted_delivery', selectedFileVerification: { verification: { conflicts: ['manifest_wrong_season'] } } },
      { decision: 'accepted', reason: 'verified_delivery', selectedFileVerification: { verification: { conflicts: [] } } }] }
  })
  const delivered = reportRowVerdict({ delta: { eligible: 1, selected: 1, selectedOperationalFinalityUnproven: 1 }, probe: refusedThenDelivered })
  assert.deepEqual([delivered.reason, delivered.group], ['seeders_unmeasured', 'insufficient_evidence'])
  const nothingDelivered = reportRowVerdict({ delta: { eligible: 1, noSelection: 1 }, probe: refusedThenDelivered })
  assert.equal(nothingDelivered.group, 'wrong_series', 'a refusal still names the group when nothing was delivered')
  const refusedOnly = certifiedProbe(p => { p.productionSelection.ok = false; p.productionSelection.deliverySelection = refusedThenDelivered.productionSelection.deliverySelection })
  assert.equal(reportRowVerdict({ delta: { eligible: 1 }, issues: ['targetEpisodeEvidenceMismatchIds'], probe: refusedOnly }).group, 'wrong_series',
    'a walk that delivered nothing keeps its refusals, even past an integrity issue')
})

// --- headline arithmetic and partition ------------------------------------------------

check('headline: every entry lands in exactly one state; PASS / (PASS + NOT PASS + RETRYING)', () => {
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
  assert.deepEqual([h.pass, h.notPass, h.reachable, h.pct], [2, 2, 5, 40])
  assert.deepEqual(h.unreachable, { unmapped: 1, unaired: 1, no_seeders: 1 })
  assert.equal(h.retrying, 1)
  assert.equal(h.total, verdicts.length)
  const lines = formatHeadline(h, { compact: true })
  assert.equal(lines.length, 2)
  assert.equal(lines[0], 'PASS 2 / reachable 5 = 40.00%   in flight: 1 retrying (in reachable, not PASS), 0 checking')
  assert.match(lines[1], /^UNREACHABLE 3 \(not in %\): unmapped 1, unaired 1, no seeders 1 \| NOT PASS 2: no acceptable release 1, insufficient evidence 1 \| RETRYING 1 \(in reachable\)$/)
})

check('Finding: retried, deferred and deadline-expired rows stay in the live denominator', () => {
  // One PASS, two source timeouts whose retries are spent (still status
  // unproven_source_failure on disk), one metadata hole, one no_match. Master counted
  // certified / attempted = 1 / 5; the live headline must not shrink the denominator to 2.
  const counts = emptyGateCounts()
  const probes = [
    certifiedProbe(),
    { id: 1, status: 'unproven_source_failure', missClass: 'source_failure_retryable' },
    { id: 2, status: 'unproven_source_failure', missClass: 'source_failure_retryable' },
    certifiedProbe(p => { p.status = 'unproven_metadata_failure'; p.productionSelection.selectedFileVerification = { fetchStatus: 'unavailable' } }),
    noPickProbe('no_match')
  ]
  for (const probe of probes) addGateCounts(counts, compactGate(classifyProbeGates(probe)))
  const live = passHeadline(counts)
  assert.deepEqual([live.pass, live.reachable, live.pct, live.retrying], [1, 5, 20, 3])
  // The final report (retries spent) turns the same rows into NOT PASS with the same denominator.
  const final = emptyVerdictTally()
  for (const probe of probes) addVerdict(final, gateVerdict(classifyProbeGates(probe), probe, { final: true }))
  const fh = verdictHeadline(final)
  assert.deepEqual([fh.pass, fh.reachable, fh.pct, fh.retrying], [1, 5, 20, 0])
  assert.equal(fh.notPassByGroup.source_timeout.total, 2)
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
  assert.deepEqual([h.pass, h.notPass, h.unreachableTotal, h.retrying, h.reachable], [1, 1, 1, 1, 3])
  assert.equal(gateVerdictOf({ verdict: 'PASS' }).state, 'PASS')
  assert.equal(gateVerdictOf({ outcome: 'certified' }), null)
})

// --- console lines ----------------------------------------------------------------------

check('RESULT lines: PASS bare, NOT PASS with code and label, and they parse back', () => {
  assert.equal(formatResultLine(900001, verdictOf(certifiedProbe())), 'RESULT 900001 PASS')
  const line = formatResultLine(900002, verdictOf(noPickProbe('over_size_band')))
  assert.equal(line, `RESULT 900002 NOT PASS reason=over_size_band | ${verdictLabel('over_size_band')}`)
  assert.equal(verdictLabel('over_size_band'), 'No release could be proven')
  assert.deepEqual(parseResultLine(line), { id: 900002, state: STATE.NOT_PASS, reason: 'over_size_band', label: 'No release could be proven' })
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

// --- the real picker, offline: over-size alive + in-band receipt-dead ------------------
// Runs pickAcceptableRelease under the strict size ceiling with an offline fake tracker
// (a fetched seeder-scrape receipt saying complete=0). Needs scripts/shiru-node-hooks.mjs.

// "Possibly inaccurate": counted beside NOT PASS, never as PASS, and it moves no row between groups.
{
  const attempt = (reason, verdict, { decision = 'unproven', hash = 'a', pick = {} } = {}) => ({
    decision, reason, pick, selected: { infoHash: H(hash), title: `[G] Show - 01 (${reason})` },
    selectedFileVerification: { verification: { verdict } }
  })
  const walkProbe = (attempts, { ok = false } = {}) => ({
    id: 900400, status: ok ? 'ok' : 'miss', probedAt: PROBED_AT,
    productionSelection: { ok, reason: ok ? 'verified_delivery' : 'over_size_band', deliverySelection: { attempts } }
  })
  const reasonsOf = probe => possiblyInaccurateCandidates(probe).map(c => c.reason)

  check('possibly inaccurate: ambiguous files, in band and oversized, are the bucket', () => {
    assert.deepEqual(reasonsOf(walkProbe([
      attempt('delivery_unproven', 'ambiguous', { hash: 'a' }),
      attempt('delivery_unproven', 'ambiguous', { hash: 'b', pick: { sizeFallback: true } }),
      attempt('over_size_band', 'ambiguous', { decision: 'rejected', hash: 'c', pick: { selectedFilesSize: { pending: true } } })
    ])), ['files_unproven', 'oversized_unproven', 'oversized_unproven'])
  })

  check('possibly inaccurate: proven wrong, unsafe, dead, deleted, unreadable or verified-but-big never count', () => {
    assert.deepEqual(reasonsOf(walkProbe([
      attempt('contradicted_delivery', 'contradicted', { decision: 'rejected', hash: '1' }),
      attempt('unsafe_torrent', 'contradicted', { decision: 'rejected', hash: '2' }),
      attempt('dead_swarm', 'ambiguous', { decision: 'rejected', hash: '3' }),
      attempt('deleted_on_nyaa', undefined, { decision: 'rejected', hash: '4' }),
      attempt('delivery_unavailable', 'unavailable', { hash: '5' }),
      attempt('over_size_band', 'verified', { decision: 'rejected', hash: '6' }),
      attempt('over_size_band', 'unavailable', { decision: 'rejected', hash: '7' }),
      attempt('not_trusted', 'ambiguous', { decision: 'rejected', hash: '8' })
    ])), [])
  })

  check('possibly inaccurate: a row that delivered something is never in the bucket', () => {
    assert.deepEqual(reasonsOf(walkProbe([attempt('delivery_unproven', 'ambiguous'),
      attempt('verified_delivery', 'verified', { decision: 'accepted', hash: 'b' })], { ok: true })), [])
  })

  check('possibly inaccurate: counted inside NOT PASS, beside the groups; PASS and the groups do not move', () => {
    const rows = [
      { verdict: STATE.PASS, verdictReason: null, verdictGroup: null },
      { verdict: STATE.NOT_PASS, verdictReason: 'over_size_band', verdictGroup: 'blocked_by_size', possiblyInaccurate: [{ reason: 'oversized_unproven' }] },
      { verdict: STATE.NOT_PASS, verdictReason: 'catalog_reference_wrong_work', verdictGroup: 'wrong_series', possiblyInaccurate: [{ reason: 'files_unproven' }] },
      { verdict: STATE.NOT_PASS, verdictReason: 'no_seeders_unconfirmed', verdictGroup: 'insufficient_evidence', possiblyInaccurate: [] },
      // A PASS row carrying the field (never written by the report) still counts only as PASS.
      { verdict: STATE.PASS, verdictReason: null, verdictGroup: null, possiblyInaccurate: [{ reason: 'files_unproven' }] }
    ]
    const headline = rowsVerdictHeadline(rows)
    const without = rowsVerdictHeadline(rows.map(({ possiblyInaccurate, ...row }) => row))
    assert.deepEqual([headline.pass, headline.notPass, headline.reachable, headline.possiblyInaccurate], [2, 3, 5, 2])
    assert.deepEqual({ ...headline, possiblyInaccurate: 0, possiblyInaccurateByGroup: {} }, without)
    assert.match(formatHeadline(headline, { compact: true })[0], /^PASS 2 \/ reachable 5 = 40\.00% · possibly inaccurate 2 \(NOT PASS\)$/)
    assert.doesNotMatch(formatHeadline(without, { compact: true })[0], /possibly inaccurate/)
    // ...split by the NOT PASS group each row stays in, in the headline and its full form.
    assert.deepEqual(headline.possiblyInaccurateByGroup, { wrong_series: 1, insufficient_evidence: 1 })
    const full = formatHeadline(headline)
    const at = full.findIndex(line => line.startsWith('POSSIBLY INACCURATE 2 '))
    assert.ok(at > 0)
    assert.deepEqual(full.slice(at + 1, at + 3).map(line => line.trim()), ['1  wrong series', '1  insufficient evidence'])
  })

  check('possibly inaccurate: tallies merge the group split like every other count', () => {
    const merged = mergeVerdictTallies([
      addVerdict(emptyVerdictTally(), { state: STATE.NOT_PASS, reason: 'no_match', possiblyInaccurate: true }),
      addVerdict(emptyVerdictTally(), { state: STATE.NOT_PASS, reason: 'over_size_band', possiblyInaccurate: true }),
      addVerdict(emptyVerdictTally(), { state: STATE.PASS, possiblyInaccurate: true })
    ])
    assert.deepEqual([merged.possiblyInaccurate, merged.possiblyInaccurateByGroup], [2, { no_acceptable_release: 1, insufficient_evidence: 1 }])
  })

  check('possibly inaccurate: each candidate keeps what the file check left open (bounded codes)', () => {
    const probe = walkProbe([{ ...attempt('delivery_unproven', 'ambiguous'),
      selectedFileVerification: { verification: { verdict: 'ambiguous', uncertainties: ['manifest_unproven_season_numbering', 'Bad Code', 'manifest_unproven_season_numbering'] } } }])
    assert.deepEqual(possiblyInaccurateCandidates(probe).map(c => c.uncertainties), [['manifest_unproven_season_numbering']])
  })
}

async function realPickerCheck (name, fn) {
  try {
    await fn()
    console.log(`ok   ${name}`)
  } catch (error) {
    failures++
    console.log(`FAIL ${name}\n     ${error?.stack || error}`)
  }
}

const deadTrackerFetch = async url => {
  const hashes = [...url.matchAll(/info_hash=((?:%[0-9A-F]{2}){20})/gi)].map(m => m[1].replace(/%/g, '').toLowerCase())
  const parts = [Buffer.from('d5:filesd')]
  for (const h of hashes.sort()) {
    parts.push(Buffer.from('20:'), Buffer.from(h, 'hex'), Buffer.from('d8:completei0e10:downloadedi10e10:incompletei0ee'))
  }
  parts.push(Buffer.from('ee'))
  const body = Buffer.concat(parts)
  let sent = false
  return {
    status: 200,
    url,
    body: {
      getReader: () => ({
        read: async () => sent ? { done: true } : (sent = true, { value: new Uint8Array(body), done: false }),
        cancel: async () => {}
      })
    }
  }
}

async function realPickerProbe (items, { oversizeFallback } = {}) {
  const { pickAcceptableRelease } = await import('../common/modules/seasonal/grab/pick.js')
  const { fetchSeederScrape } = await import('../common/modules/seasonal/grab/seederScrape.js')
  const { DEFAULT_SEASONAL } = await import('../common/modules/seasonal/defaults.js')
  const settings = {
    ...DEFAULT_SEASONAL, enabled: true, autoGrab: true, allowUntrustedDownloads: false, allowRemake: true,
    autoGrabSize: 'standard', groupPriority: 'equivalent',
    usenet: { ...DEFAULT_SEASONAL.usenet, enabled: false, preferDelivery: 'auto' }
  }
  const target = { anilistId: 1, displayTitle: 'Pipeline Show', titles: ['Pipeline Show'], rawSearchTitles: ['Pipeline Show'],
    nextEpisode: 1, latestAired: 12, episodes: 12, format: 'TV', seasonHint: 1, resolution: '1080', duration: 24 }
  const ledger = { isSeenHash: () => false, isClaimed: () => false,
    scrapeSeeders: (hashes, { source } = {}) => fetchSeederScrape(hashes, { source, fetchImpl: deadTrackerFetch }),
    ...(oversizeFallback === undefined ? {} : { oversizeFallback }) }
  const result = await pickAcceptableRelease(items, target, settings, ledger)
  return {
    result,
    probe: {
      id: 900010,
      status: 'miss',
      missClass: result.reason,
      probedAt: new Date(Date.now() + 1000).toISOString(),
      productionSelection: { ok: false, reason: result.reason, selected: null, pick: result.pick, skips: result.skips,
        deliverySelection: { attempts: [], reason: result.reason, terminalPick: null } },
      // The runner records the exact picker input as the strict candidate pool.
      strictReplay: { cascade: { candidatePool: items.map(item => ({ ...item, infoHashV1: item.infoHash,
        kind: item.kind || 'torrent', fallbackLanguage: !!item.fallbackLanguage })) } }
    }
  }
}

const MB = 1000 * 1000
const inBandUnmeasured = { title: '[ASW] Pipeline Show - 01 [1080p]', infoHash: H('b'), host: 'nyaa',
  guid: 'https://nyaa.si/view/2', link: 'https://nyaa.si/download/2.torrent', trusted: true, seeders: null, size: 500 * MB }
const threeVerdicts = probe => {
  const gate = classifyProbeGates(probe)
  return [gate.verdict, gateVerdict(gate, probe, { final: true }), reportRowVerdict({ delta: { noSelection: 1 }, issues: [], probe })]
}

// The next two checks classify probes recorded under the strict (pre-v8) size policy, which
// historical probes and the Wave E preflight still use; the default policy is checked after them.
await realPickerCheck('real picker: alive over-size remux + in-band copy scraped dead is NOT PASS insufficient evidence on every path (strict pre-v8 size policy)', async () => {
  const { result, probe } = await realPickerProbe([
    { title: '[BigRemux] Pipeline Show - 01 [BD 1080p FLAC REMUX]', infoHash: H('a'), host: 'nyaa', guid: 'https://nyaa.si/view/1',
      link: 'https://nyaa.si/download/1.torrent', trusted: true, seeders: 200, size: 9000 * MB },
    inBandUnmeasured
  ], { oversizeFallback: false })
  assert.equal(result.reason, 'no_seeders')
  assert.deepEqual(result.skips.map(skip => skip.reason), ['over_size_band', 'no_seeders'])
  for (const v of threeVerdicts(probe)) assert.deepEqual([v.state, v.reason, v.group], [STATE.NOT_PASS, 'over_size_band', 'insufficient_evidence'])
})

await realPickerCheck('real picker: a multi-season batch over the ceiling + a dead single is NOT PASS, never UNREACHABLE (strict pre-v8 size policy)', async () => {
  const { result, probe } = await realPickerProbe([
    { title: '[BigBatch] Pipeline Show Season 1 [BD 1080p FLAC REMUX] (Batch)', infoHash: H('e'), host: 'nyaa', guid: 'https://nyaa.si/view/5',
      link: 'https://nyaa.si/download/5.torrent', trusted: true, seeders: 80, size: 200000 * MB },
    inBandUnmeasured
  ], { oversizeFallback: false })
  // The batch is matcher-accepted and refused only at the ceiling; the single scrapes dead.
  assert.deepEqual([result.reason, result.skips.map(skip => skip.reason)], ['no_seeders', ['over_size_band', 'no_seeders']])
  for (const v of threeVerdicts(probe)) assert.deepEqual([v.state, v.group], [STATE.NOT_PASS, 'insufficient_evidence'])
})

await realPickerCheck('real picker: under the default (v8) size policy the same pool takes the live over-size remux instead of refusing', async () => {
  const { result } = await realPickerProbe([
    { title: '[BigRemux] Pipeline Show - 01 [BD 1080p FLAC REMUX]', infoHash: H('a'), host: 'nyaa', guid: 'https://nyaa.si/view/1',
      link: 'https://nyaa.si/download/1.torrent', trusted: true, seeders: 200, size: 9000 * MB },
    inBandUnmeasured
  ])
  assert.equal(result.ok, true)
  assert.equal(result.item?.infoHash, H('a'))
  assert.ok(result.pick?.sizeFallback, 'the pick records its size fallback evidence')
})

await realPickerCheck('real picker control: only the in-band copy, scraped dead by a fresh receipt, is UNREACHABLE no seeders', async () => {
  const { result, probe } = await realPickerProbe([inBandUnmeasured])
  assert.equal(result.reason, 'no_seeders')
  for (const v of threeVerdicts(probe)) assert.deepEqual([v.state, v.reason], [STATE.UNREACHABLE, 'no_seeders'])
})

const rawLive = { title: '[Ohys-Raws] Pipeline Show - 01 (BS11 1920x1080 x264 AAC).mp4', infoHash: H('a'), host: 'nyaa',
  guid: 'https://nyaa.si/view/1', fallbackLanguage: true, languageLabel: 'RAW', link: 'https://nyaa.si/download/1.torrent',
  trusted: true, seeders: 50, size: 700 * MB }

await realPickerCheck('Finding r2 real picker: a live RAW release behind an English copy scraped dead is NOT PASS on every path', async () => {
  const { result, probe } = await realPickerProbe([rawLive, inBandUnmeasured])
  // The picker never evaluates the RAW row: the English pass accepted the dead copy.
  assert.deepEqual([result.ok, result.reason, result.skips.map(skip => skip.reason)], [false, 'no_seeders', ['no_seeders']])
  for (const v of threeVerdicts(probe)) {
    assert.deepEqual([v.state, v.reason, v.group], [STATE.NOT_PASS, 'no_seeders_unconfirmed', 'insufficient_evidence'])
  }
})

await realPickerCheck('Finding r2 real picker control: the RAW release alone is picked', async () => {
  const { result } = await realPickerProbe([rawLive])
  assert.equal(result.ok, true)
})

const listingZero = hash => ({ title: '[Alpha] Pipeline Show - 01 [1080p]', infoHash: hash, host: 'nyaa',
  guid: 'https://nyaa.si/view/3', link: 'https://nyaa.si/download/3.torrent', trusted: true, seeders: 0, size: 500 * MB })

await realPickerCheck('Finding r3 real picker: a hashless listing zero beside a receipt-dead copy is NOT PASS on every path', async () => {
  // An RSS row with an empty nyaa:infoHash: no tracker can ever measure it.
  const { result, probe } = await realPickerProbe([listingZero(''), inBandUnmeasured])
  assert.deepEqual([result.reason, result.skips.map(skip => [skip.reason, !!skip.hash])],
    ['no_seeders', [['no_seeders', false], ['no_seeders', true]]])
  for (const v of threeVerdicts(probe)) {
    assert.deepEqual([v.state, v.reason, v.group], [STATE.NOT_PASS, 'no_seeders_unconfirmed', 'insufficient_evidence'])
  }
})

await realPickerCheck('Finding r3 real picker control: the same listing zero with a hash and no receipt for it is NOT PASS too', async () => {
  const { result, probe } = await realPickerProbe([listingZero(H('a')), inBandUnmeasured])
  assert.equal(result.reason, 'no_seeders')
  for (const v of threeVerdicts(probe)) assert.deepEqual([v.state, v.reason], [STATE.NOT_PASS, 'no_seeders_unconfirmed'])
})

if (failures) {
  console.log(`\n${failures} benchmark verdict check(s) failed`)
  process.exitCode = 1
} else {
  console.log('\nbenchmark verdict selftest passed')
}
