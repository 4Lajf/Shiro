/**
 * Self-test for scripts/benchmark-ledger-headline.mjs on a synthetic ledger and library.
 * Synthetic ids only; no corpus or ledger on disk is read.
 */
import assert from 'node:assert/strict'
import { ledgerHeadline, formatLedgerHeadline } from './benchmark-ledger-headline.mjs'

const library = {
  entries: [
    { id: 1, format: 'TV', mediaStatus: 'FINISHED' },
    { id: 2, format: 'TV', mediaStatus: 'RELEASING' },
    { id: 3, format: 'MUSIC', mediaStatus: 'FINISHED' },
    { id: 4, format: 'TV', mediaStatus: 'NOT_YET_RELEASED' },
    { id: 5, format: 'MOVIE', mediaStatus: 'CANCELLED' },
    { id: 6, format: 'OVA', mediaStatus: 'FINISHED' },
    { id: 7, format: 'TV', mediaStatus: 'FINISHED' },
    { id: 8, format: 'TV', mediaStatus: 'FINISHED' },
    { id: 9, format: 'SPECIAL', mediaStatus: 'FINISHED' },
    { id: 10, format: 'TV', mediaStatus: 'RELEASING' }
  ]
}
const row = (rank, anilistId, status, extra = {}) => ({ rank, malId: 1000 + rank, anilistId, status, reasons: [], ...extra })
const ledger = {
  version: 'full-mal-synthetic-v1',
  rows: [
    row(1, 1, 'verified_retained_evidence', { latestFaultyReplay: { reason: 'no_seeders' } }),
    row(2, 2, 'verified_retained_evidence'),
    row(3, 3, 'excluded', { format: 'MUSIC' }),
    row(4, 4, 'excluded'),
    row(5, 5, 'excluded'),
    row(6, null, 'unmapped'),
    row(7, 6, 'unproven', { latestFaultyReplay: { reason: 'over_size_band' } }),
    row(8, 7, 'unproven', { latestFaultyReplay: { reason: 'no_seeders' } }),
    row(9, 8, 'no_selection', { reasons: ['no_selection', 'wrong_sibling'], latestFaultyReplay: { reason: 'delivery_attempt_limit' } }),
    row(10, 9, 'no_selection', { reasons: ['no_selection'], latestFaultyReplay: { reason: 'no_match' } }),
    row(150, 10, 'saved_gate_pass_pending_independent')
  ]
}

const result = ledgerHeadline(ledger, library)
const h = result.headline
assert.equal(result.rows, 11)
assert.equal(result.retainedPass, 2)
assert.equal(result.missingLibraryRows, 0)
assert.deepEqual([h.pass, h.notPass, h.reachable, h.pct], [2, 5, 7, 28.57])
assert.deepEqual(h.unreachable, { unmapped: 1, unaired: 1, cancelled: 1, music: 1 })
assert.equal(h.unreachableTotal + h.reachable, ledger.rows.length, 'every row is in exactly one state')
assert.equal(h.notPassByGroup.insufficient_evidence.reasons.over_size_band, 1, 'size is never a refusal: no size group')
assert.equal(h.notPassByGroup.blocked_by_size, undefined)
assert.equal(h.notPassByGroup.wrong_series.reasons.wrong_sibling, 1, 'wrong series beats the terminal stop')
assert.equal(h.notPassByGroup.no_acceptable_release.reasons.no_match, 1)
assert.equal(h.notPassByGroup.insufficient_evidence.reasons.no_seeders_unconfirmed, 1, 'a ledger replay is never a fresh seeder measurement')
assert.equal(h.notPassByGroup.insufficient_evidence.reasons.saved_gate_pass_pending_independent, 1)
assert.deepEqual(result.releasingReachable, { PASS: 1, NOT_PASS: 1 })
assert.deepEqual(result.bands.find(band => band.top === 100), { top: 100, pass: 2, reachable: 6, pct: 33.33, unreachable: 4, notPass: 4 })
assert.deepEqual(result.bands.find(band => band.top === 1000).reachable, 7)

const lines = formatLedgerHeadline(result)
assert.equal(lines[0], 'PASS 2 / reachable 7 = 28.57% (all PASS rows are retained historical proofs)')
assert.ok(lines.includes('UNREACHABLE 4 (outside the denominator)'))
assert.ok(lines.some(line => /^\s+1\s+wrong series$/.test(line)))

// A ledger joined against the wrong library is flagged, never silently re-split.
const wrongLibrary = ledgerHeadline(ledger, { entries: [] })
assert.equal(wrongLibrary.missingLibraryRows, 10)
assert.equal(wrongLibrary.headline.unreachable.unaired, undefined)
assert.equal(wrongLibrary.headline.notPassByGroup.insufficient_evidence.reasons.excluded_without_policy, 2)
assert.throws(() => ledgerHeadline({}, library), /ledger_rows_missing/)

console.log('benchmark ledger headline selftest passed')
