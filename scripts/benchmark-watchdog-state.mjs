import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export function classifyBenchmarkCompletion ({ total, traversed, terminal, deferred, unknown = 0, exitCode = null, running = false }) {
  if (running) return 'running'
  if (unknown || traversed > total || terminal + deferred !== traversed) return 'needs_attention'
  if (traversed < total) return exitCode == null ? 'incomplete' : 'exited_incomplete'
  if (deferred > 0) return 'finished_with_deferred_work'
  if (exitCode == null) return 'finished_exit_unknown'
  return exitCode === 0 ? 'finished_terminal' : 'finished_runner_error'
}

/** Progress observation only: read the producer's final top-level status from each tail.
 * This does not replace JSON/schema/hash verification in the independent report. */
export function observedCheckpointStatus (file) {
  const fd = fs.openSync(file, 'r')
  try {
    const size = fs.fstatSync(fd).size
    const bytes = Buffer.alloc(Math.min(size, 64 * 1024))
    const start = size - bytes.length
    let read = 0
    while (read < bytes.length) {
      const count = fs.readSync(fd, bytes, read, bytes.length - read, start + read)
      if (!count) return 'unknown'
      read += count
    }
    let text = bytes.toString()
    // A tail can start inside indentation and make a nested status look top-level.
    // Discard that partial first line before applying the producer's indentation rule.
    if (start > 0) text = text.includes('\n') ? text.slice(text.indexOf('\n') + 1) : ''
    const matches = [...text.matchAll(/^  "status": "([^"]+)"[,]?\r?$/gm)]
    return matches.length === 1 ? matches[0][1] : 'unknown'
  } finally { fs.closeSync(fd) }
}
export function observeBenchmarkCompletion (dir, exitCode = null) {
  const library = JSON.parse(fs.readFileSync(path.join(dir, 'library-all.json')))
  const subsetPath = path.join(dir, 'benchmark-subset.json')
  const ids = fs.existsSync(subsetPath) ? new Set(JSON.parse(fs.readFileSync(subsetPath)).ids) : new Set(library.entries.map(entry => entry.id))
  const receiptPath = path.join(dir, 'continuation.json')
  const receipt = fs.existsSync(receiptPath) ? JSON.parse(fs.readFileSync(receiptPath)) : null
  const files = new Map()
  let duplicates = 0
  for (const row of receipt?.checkpoints || []) if (ids.has(row.id)) files.set(row.id, path.join(receipt.directory, `probe-${row.id}.json`))
  for (const name of fs.readdirSync(dir)) {
    const match = /^probe-(\d+)\.json$/.exec(name)
    if (!match || !ids.has(Number(match[1]))) continue
    if (files.has(Number(match[1]))) duplicates++
    files.set(Number(match[1]), path.join(dir, name))
  }
  const counts = { total: ids.size, traversed: files.size, terminal: 0, deferred: 0, unknown: duplicates, exitCode }
  for (const file of files.values()) {
    let status
    try { status = observedCheckpointStatus(file) } catch { status = 'unknown' }
    if (['unproven_source_failure', 'unproven_metadata_failure'].includes(status)) counts.deferred++
    else if (['ok', 'miss', 'not_yet_released', 'cancelled', 'unsupported_format_music'].includes(status)) counts.terminal++
    else counts.unknown++
  }
  return { ...counts, state: classifyBenchmarkCompletion(counts), evidence: 'checkpoint_tail_progress_observation_only' }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(observeBenchmarkCompletion(path.resolve(process.argv[2]), process.argv[3] == null || process.argv[3] === 'unknown' ? null : Number(process.argv[3]))))
}
