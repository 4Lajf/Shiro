import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { classifyBenchmarkCompletion, observedCheckpointStatus } from './benchmark-watchdog-state.mjs'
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
console.log('benchmark watchdog state selftest passed')
