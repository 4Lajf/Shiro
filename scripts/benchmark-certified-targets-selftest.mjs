import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PROMOTABLE_QUEUES, formatStatus, fullCatalogIds, isFullCatalogScope, promotableIds, promotableRow, reconcileConfig, reportHeadlineLines, runStatus } from './benchmark-certified-targets.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
let passed = 0
const check = (name, fn) => { fn(); passed++; console.log(`ok ${name}`) }

// A 10,000-row MAL universe: rows 1-4 cover every queue the ledger carries, row 5 is unmapped.
const kinds = [
  ['preserve_verified', 'verified_retained_evidence'],
  ['faulty_match_verification', 'unproven'],
  ['faulty_match_verification', 'no_selection'],
  ['preserve_saved_pass', 'saved_gate_pass_pending_independent'],
  ['mapping_investigation', 'unmapped'],
  ['excluded_policy_review', 'excluded']
]
const rows = Array.from({ length: 10000 }, (_, i) => {
  const [queue, status] = kinds[i % kinds.length]
  const malId = i + 1
  return { malId, anilistId: status === 'unmapped' ? null : 100000 + malId, rank: malId, queue, status }
})
const ledger = { diagnosticOnly: true, finalResolved: false, rows }
const library = { entries: rows.filter(row => row.anilistId != null).map(row => ({ id: row.anilistId, idMal: row.malId })) }

check('promotable rows are the faulty queue plus saved pending rows, never retained proofs', () => {
  const { ids, byQueue } = promotableIds(ledger, library)
  const expected = rows.filter(row => PROMOTABLE_QUEUES.includes(row.queue)).map(row => row.anilistId).sort((a, b) => a - b)
  assert.deepEqual(ids, expected)
  assert.deepEqual(byQueue, {
    'faulty_match_verification/unproven': 1667,
    'faulty_match_verification/no_selection': 1667,
    'preserve_saved_pass/saved_gate_pass_pending_independent': 1667
  })
  assert.equal(promotableRow({ queue: 'preserve_verified', status: 'verified_retained_evidence' }), false)
  assert.equal(promotableRow({ queue: 'preserve_saved_pass', status: 'verified_retained_evidence' }), false)
})
check('a ledger/library mapping disagreement is refused', () => {
  const broken = structuredClone(library)
  broken.entries.find(entry => entry.idMal === 2).id = 1
  assert.throws(() => promotableIds(ledger, broken), /mapping mismatch: MAL 2/)
  assert.throws(() => promotableIds({ rows: rows.slice(1) }, library), /10,000-row/)
})

const parentLedgerBytes = Buffer.from(JSON.stringify(ledger))
const base = { parentLedgerBytes, workspace: 'D:\\pin', gitHead: 'a'.repeat(40), ledgerPath: 'D:\\ledger.json',
  libraryPath: 'D:\\run\\library-all.json', idsPath: 'D:\\run-ids.json', runDir: 'D:\\run',
  reportPath: 'D:\\run-report.json', prefix: 'D:\\run' }
check('reconcile config carries exactly what benchmark-targeted-ledger-reconcile checks', () => {
  const ids = [100002, 100003, 100004]
  const { scope, ready, config } = reconcileConfig({ ...base, ids })
  assert.equal(scope.parentLedgerSha256, sha(parentLedgerBytes))
  assert.deepEqual(scope.ids, ids)
  assert.equal(scope.diagnosticOnly, true)
  assert.equal(scope.frozenSourceHead, ready.gitHead)
  assert.deepEqual(ready, { workspace: 'D:\\pin', gitHead: 'a'.repeat(40) })
  assert.equal(config.mode, 'selection_promotion')
  assert.deepEqual(config.allowedQueues, ['faulty_match_verification', 'preserve_saved_pass'])
  for (const key of ['parentLedger', 'report', 'library', 'ids', 'scope', 'sourceReady', 'output', 'summaryOutput']) {
    assert.equal(typeof config[key], 'string', key)
  }
  assert.equal(config.promotionIds, undefined, 'every target is a promotion; no retained controls')
  assert.notEqual(config.output, config.summaryOutput)
})
check('a retained proof or unmapped row in the target list is refused up front', () => {
  assert.throws(() => reconcileConfig({ ...base, ids: [100001, 100002] }), /not promotable.*100001/)
  assert.throws(() => reconcileConfig({ ...base, ids: [100002, 424242] }), /not promotable.*424242/)
  assert.throws(() => reconcileConfig({ ...base, ids: [100002], gitHead: 'HEAD' }), /not a commit/)
})
const universeLibrary = { malRanking: { requestedLimit: 10000, sourceRows: rows.map(row => ({ malId: row.malId, rank: row.rank })) },
  entries: library.entries }
check('the full scope is every mapped library entry, sorted, and needs the 10,000-row universe', () => {
  const ids = fullCatalogIds(universeLibrary)
  assert.equal(ids.length, rows.filter(row => row.anilistId != null).length)
  assert.deepEqual(ids, ids.slice().sort((a, b) => a - b))
  assert.equal(isFullCatalogScope(ids.slice().reverse(), universeLibrary), true)
  assert.equal(isFullCatalogScope(ids.slice(1), universeLibrary), false)
  assert.equal(isFullCatalogScope([...ids.slice(1), 1], universeLibrary), false)
  assert.throws(() => fullCatalogIds(library), /10,000-row MAL universe/)
  const duplicated = { ...universeLibrary, entries: [...universeLibrary.entries, universeLibrary.entries[0]] }
  assert.throws(() => fullCatalogIds(duplicated), /duplicate AniList IDs/)
})
check('a full_run reconcile config takes exactly the mapped parent rows, retained proofs included', () => {
  const ids = fullCatalogIds(universeLibrary)
  const { scope, config } = reconcileConfig({ ...base, ids, mode: 'full_run' })
  assert.equal(config.mode, 'full_run')
  assert.equal(config.allowedQueues, undefined, 'no queue filter: every mapped row is re-measured')
  assert.deepEqual(scope.ids, ids)
  assert.throws(() => reconcileConfig({ ...base, ids: ids.slice(1), mode: 'full_run' }), /every mapped parent row: 1 missing/)
  assert.throws(() => reconcileConfig({ ...base, ids: [...ids, 424242], mode: 'full_run' }), /1 not mapped \(424242\)/)
  assert.throws(() => reconcileConfig({ ...base, ids, mode: 'everything' }), /unknown reconcile mode/)
})
check('the headline is the binary PASS / reachable line plus strict certification', () => {
  const report = { strictReady: false, rows: [
    { id: 1, verdict: 'PASS', verdictReason: 'certified' },
    { id: 2, verdict: 'NOT_PASS', verdictReason: 'over_size_band', verdictGroup: 'blocked_by_size' },
    { id: 3, verdict: 'UNREACHABLE', verdictReason: 'unaired' }
  ] }
  const lines = reportHeadlineLines(report)
  assert.match(lines[0], /^PASS 1 \/ reachable 2 = 50\.00%/)
  assert.ok(lines.some(line => /NOT PASS 1/.test(line)))
  assert.equal(lines.at(-1), 'strict certification: NOT READY')
})

// CLI: files are new, ASCII, BOM-free; the frozen-library hash is enforced.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-certified-targets-'))
try {
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'benchmark-certified-targets.mjs')
  const ledgerPath = path.join(dir, 'ledger.json')
  const libraryPath = path.join(dir, 'library-all.json')
  fs.writeFileSync(ledgerPath, parentLedgerBytes)
  fs.writeFileSync(libraryPath, JSON.stringify(library))
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  check('promotable-ids refuses a library that is not the frozen one', () => {
    const result = run('promotable-ids', '--ledger', ledgerPath, '--library', libraryPath, '--out', path.join(dir, 'ids.json'))
    assert.equal(result.status, 1)
    assert.match(result.stderr, /not the frozen/)
    assert.equal(fs.existsSync(path.join(dir, 'ids.json')), false)
  })
  const reportPath = path.join(dir, 'report.json')
  fs.writeFileSync(reportPath, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify({ strictReady: true, rows: [{ id: 1, verdict: 'PASS', verdictReason: 'certified' }] }))]))
  check('headline reads a BOM-prefixed report', () => {
    const result = run('headline', '--report', reportPath)
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /PASS 1 \/ reachable 1 = 100\.00%/)
    assert.match(result.stdout, /strict certification: READY/)
  })
  check('full-ids refuses a library that is not the frozen one and writes nothing', () => {
    const result = run('full-ids', '--library', libraryPath, '--out', path.join(dir, 'full-ids.json'))
    assert.equal(result.status, 1)
    assert.match(result.stderr, /not the frozen/)
    assert.equal(fs.existsSync(path.join(dir, 'full-ids.json')), false)
  })
  // check-ids runs the runner's own targeted-scope validation, which needs the MAL universe.
  const universeLibraryPath = path.join(dir, 'library-universe.json')
  fs.writeFileSync(universeLibraryPath, JSON.stringify(universeLibrary))
  const fullIdsPath = path.join(dir, 'ids-full.json')
  fs.writeFileSync(fullIdsPath, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(fullCatalogIds(universeLibrary).reverse()))]))
  const partialIdsPath = path.join(dir, 'ids-partial.json')
  fs.writeFileSync(partialIdsPath, JSON.stringify([100002, 100003]))
  check('check-ids --full 1 accepts the whole mapped catalog (any order, BOM) and refuses a subset', () => {
    const full = run('check-ids', '--library', universeLibraryPath, '--ids', fullIdsPath, '--full', '1')
    assert.equal(full.status, 0, full.stderr)
    assert.deepEqual(JSON.parse(full.stdout).ids, library.entries.length)
    assert.equal(JSON.parse(full.stdout).full, true)
    const partial = run('check-ids', '--library', universeLibraryPath, '--ids', partialIdsPath, '--full', '1')
    assert.equal(partial.status, 1)
    assert.match(partial.stderr, /not the full-run scope: 2 IDs/)
    const targeted = run('check-ids', '--library', universeLibraryPath, '--ids', partialIdsPath)
    assert.equal(targeted.status, 0, targeted.stderr)
    assert.equal(JSON.parse(targeted.stdout).full, false)
  })

  // status: read-only monitor over checkpoints and RESULT lines.
  const progress = path.join(dir, 'run-v1')
  fs.mkdirSync(progress)
  for (const [index, id] of [100002, 100003, 100004].entries()) {
    const file = path.join(progress, `probe-${id}.json`)
    fs.writeFileSync(file, '{}')
    const at = new Date(Date.UTC(2026, 9, 10, 0, 0, index * 10))
    fs.utimesSync(file, at, at)
  }
  fs.writeFileSync(path.join(progress, 'catalog.json'), '{}')
  fs.writeFileSync(`${progress}-probe.log`, [
    '=== probe pass 1/24 2026-10-10 00:00:00 ===',
    'RESULT 100002 NOT PASS reason=no_seeders | Dead torrents',
    'RESULT 100002 PASS',
    'RESULT 100003 NOT PASS reason=over_size_band | Over the size band',
    'RESULT 100004 UNREACHABLE reason=unaired | Not yet released',
    'RESULT 999999 PASS',
    'probe exit 75 (retryable); next pass in 60 s',
    '=== probe pass 2/24 2026-10-10 01:00:00 ===', ''].join('\r\n'))
  const ids = [100002, 100003, 100004, 100006, 100008]
  const status = await runStatus({ progress, ids, now: Date.UTC(2026, 9, 10, 0, 1, 20) })
  check('status counts checkpoints, keeps the latest RESULT per ID inside the scope, and estimates the rest', () => {
    assert.equal(status.checkpoints, 3)
    assert.equal(status.total, 5)
    assert.equal(status.remaining, 2)
    assert.equal(status.secondsPerRow, 10)
    assert.equal(status.etaHours, 0)
    assert.equal(status.lastCheckpointAgeSec, 60)
    assert.deepEqual(status.lastPass, { pass: 2, of: 24, startedAt: '2026-10-10 01:00:00' })
    assert.equal(status.headline.pass, 1, 'a retried row counts once, with its latest verdict; 999999 is outside the scope')
    assert.equal(status.headline.reachable, 2)
    assert.equal(status.headline.unreachableTotal, 1)
    assert.equal(status.probeExit, null)
    const lines = formatStatus(status)
    assert.ok(lines.some(line => /^checkpoints 3 \/ 5 \(2 remaining\)/.test(line)))
    assert.ok(lines.some(line => /^PASS 1 \/ reachable 2 = 50\.00% \(live log, provisional/.test(line)))
    assert.deepEqual(fs.readdirSync(progress).sort(), ['catalog.json', 'probe-100002.json', 'probe-100003.json', 'probe-100004.json'], 'status writes nothing')
  })
} finally { fs.rmSync(dir, { recursive: true, force: true }) }
console.log(`${passed} certified-target helper checks passed`)
