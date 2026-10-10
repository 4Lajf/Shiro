import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { classifyBenchmarkCompletion, observedCheckpointStatus, observeBenchmarkWorkload } from './benchmark-watchdog-state.mjs'
const complete = { total: 9655, traversed: 9655, terminal: 8217, deferred: 1438, exitCode: 75 }
assert.equal(classifyBenchmarkCompletion(complete), 'finished_with_deferred_work')
assert.equal(classifyBenchmarkCompletion({ ...complete, exitCode: 0 }), 'finished_with_deferred_work')
assert.equal(classifyBenchmarkCompletion({ ...complete, terminal: 9655, deferred: 0, exitCode: 0 }), 'finished_terminal')
assert.equal(classifyBenchmarkCompletion({ ...complete, terminal: 9655, deferred: 0, exitCode: 1 }), 'finished_runner_error')
assert.equal(classifyBenchmarkCompletion({ ...complete, terminal: 9655, deferred: 0, exitCode: null }), 'finished_exit_unknown')
assert.equal(classifyBenchmarkCompletion({ ...complete, traversed: 9654, terminal: 8216 }), 'exited_incomplete')
assert.equal(classifyBenchmarkCompletion({ ...complete, unknown: 1 }), 'needs_attention')
const file = path.join(os.tmpdir(), `shiru-watchdog-tail-${process.pid}.json`)
try {
  const lead = '  "status": "skipped",\n    "padding": "'
  const tail = '"\n  },\n  "status": "ok"\n}'
  const text = '{\n  "request": {\n    ' + lead + 'x'.repeat(64 * 1024 - lead.length - tail.length) + tail
  assert.equal(JSON.parse(text).status, 'ok')
  fs.writeFileSync(file, text, { flag: 'wx' })
  assert.equal(observedCheckpointStatus(file), 'ok', 'partial nested indentation must not masquerade as a root status')
  fs.writeFileSync(file, '{\n  "status": "miss",\n  "status": "ok"\n}')
  assert.equal(observedCheckpointStatus(file), 'unknown', 'actual duplicate root statuses remain ambiguous')
  fs.writeFileSync(file, '{\n  "status": "unproven_metadata_failure"\n}')
  assert.equal(observedCheckpointStatus(file), 'unproven_metadata_failure')
} finally { if (fs.existsSync(file)) fs.unlinkSync(file) }
// Workload for the watchdog: Node reads the library, PowerShell 5.1 only the small result.
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-watchdog-workload-'))
try {
  const libraryBytes = Buffer.from(JSON.stringify({ entries: [{ id: 5, format: 'TV' }, { id: 6, format: 'OVA' }, { id: 7, format: 'TV' }] }))
  fs.writeFileSync(path.join(workDir, 'library-all.json'), libraryBytes)
  fs.writeFileSync(path.join(workDir, 'continuation.json'), JSON.stringify({ checkpoints: [{ id: 5 }, { id: 6 }, { id: 99 }] }))
  assert.deepEqual(observeBenchmarkWorkload(workDir), { total: 3, inherited: 2, ids: [5, 6, 7] })
  const subset = { version: 'benchmark-format-subset-v1', format: 'TV', count: 2, sourceMappedCount: 3, ids: [5, 7],
    sourceLibrarySha256: createHash('sha256').update(libraryBytes).digest('hex') }
  fs.writeFileSync(path.join(workDir, 'benchmark-subset.json'), JSON.stringify(subset))
  assert.throws(() => observeBenchmarkWorkload(workDir), /Subset run requires -TargetFormat TV/)
  assert.deepEqual(observeBenchmarkWorkload(workDir, 'TV'), { total: 2, inherited: 1, ids: [5, 7] })
  for (const bad of [{ ids: [7, 5] }, { count: 3 }, { sourceMappedCount: 2 }, { sourceLibrarySha256: '0'.repeat(64) }, { ids: ['5', 7] }]) {
    fs.writeFileSync(path.join(workDir, 'benchmark-subset.json'), JSON.stringify({ ...subset, ...bad }))
    assert.throws(() => observeBenchmarkWorkload(workDir, 'TV'), /does not match the frozen library/)
  }
} finally { fs.rmSync(workDir, { recursive: true, force: true }) }
console.log('benchmark watchdog state selftest passed')
