import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

// Tolerates the UTF-8 BOM Windows PowerShell 5.1 writes.
const parseJsonFile = file => {
  const text = fs.readFileSync(file, 'utf8')
  return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
}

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
  const library = parseJsonFile(path.join(dir, 'library-all.json'))
  const subsetPath = path.join(dir, 'benchmark-subset.json')
  const ids = fs.existsSync(subsetPath) ? new Set(parseJsonFile(subsetPath).ids) : new Set(library.entries.map(entry => entry.id))
  const receiptPath = path.join(dir, 'continuation.json')
  const receipt = fs.existsSync(receiptPath) ? parseJsonFile(receiptPath) : null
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

/** The watchdog's workload: which library IDs it counts, and how many checkpoints a
 * continuation receipt already accounts for. Node reads the ~50 MB library here because
 * Windows PowerShell 5.1's ConvertFrom-Json is far too slow on it (and has no -AsHashtable).
 * A TV run must carry a subset receipt matching the frozen library, exact IDs and order. */
export function observeBenchmarkWorkload (dir, targetFormat = '') {
  const libraryPath = path.join(dir, 'library-all.json')
  const libraryBytes = fs.readFileSync(libraryPath)
  const libraryText = libraryBytes.toString('utf8')
  const library = JSON.parse(libraryText.charCodeAt(0) === 0xfeff ? libraryText.slice(1) : libraryText)
  const allEntries = Array.isArray(library.entries) ? library.entries : []
  const ids = allEntries.filter(entry => !targetFormat || entry.format === targetFormat).map(entry => Number(entry.id))
  const subsetPath = path.join(dir, 'benchmark-subset.json')
  if (targetFormat) {
    const subset = parseJsonFile(subsetPath)
    const subsetIds = Array.isArray(subset.ids) ? subset.ids : []
    const sameIds = subsetIds.length === ids.length && subsetIds.every((id, index) => Number.isSafeInteger(id) && id === ids[index])
    if (subset.version !== 'benchmark-format-subset-v1' || subset.format !== targetFormat || subset.count !== ids.length ||
        subset.sourceMappedCount !== allEntries.length || !sameIds ||
        subset.sourceLibrarySha256 !== createHash('sha256').update(libraryBytes).digest('hex')) {
      throw new Error('TV subset receipt does not match the frozen library, exact IDs, or order.')
    }
  } else if (fs.existsSync(subsetPath)) throw new Error('Subset run requires -TargetFormat TV.')
  const receiptPath = path.join(dir, 'continuation.json')
  const receipt = fs.existsSync(receiptPath) ? parseJsonFile(receiptPath) : null
  const wanted = new Set(ids)
  const inherited = (receipt?.checkpoints || []).filter(row => wanted.has(Math.trunc(Number(row?.id)))).length
  return { total: ids.length, inherited, ids }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--workload') {
    // The refusal goes to stdout as JSON: Windows PowerShell 5.1 cannot capture a native
    // command's stderr under ErrorActionPreference Stop without turning it into an exception.
    try {
      console.log(JSON.stringify(observeBenchmarkWorkload(path.resolve(process.argv[3]), process.argv[4] || '')))
    } catch (error) {
      console.log(JSON.stringify({ error: error?.message || String(error) }))
      process.exitCode = 1
    }
  } else {
    console.log(JSON.stringify(observeBenchmarkCompletion(path.resolve(process.argv[2]), process.argv[3] == null || process.argv[3] === 'unknown' ? null : Number(process.argv[3]))))
  }
}
