import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
// True when `file` is `dir` itself or lies under it. path.relative across Windows drives
// returns an absolute path (`C:\out.json`), which does not start with '..' yet is outside.
export function pathInsideDirectory (dir, file) {
  const rel = path.relative(path.resolve(dir), path.resolve(file))
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep) && !rel.startsWith('../')
}

export const benchmarkSubsetPath = libraryPath => path.join(path.dirname(path.resolve(libraryPath)), 'benchmark-subset.json')

export function createBenchmarkSubset (libraryBytes, format) {
  if (format !== 'TV') throw Error('unsupported_benchmark_subset_format')
  const library = JSON.parse(libraryBytes)
  const ids = library.entries.filter(entry => entry.format === format).map(entry => entry.id)
  if (!ids.length || ids.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) throw Error('invalid_benchmark_subset_ids')
  return { version: 'benchmark-format-subset-v1', format, sourceLibrarySha256: hash(libraryBytes),
    sourceUniverseCount: library.malRanking?.requestedLimit ?? library.count,
    sourceMappedCount: library.entries.length, count: ids.length, ids }
}

export function loadBenchmarkSubset (libraryPath, library) {
  const file = benchmarkSubsetPath(libraryPath)
  if (!fs.existsSync(file)) return null
  const bytes = fs.readFileSync(file)
  const receipt = JSON.parse(bytes)
  const libraryBytes = fs.readFileSync(libraryPath)
  const expected = createBenchmarkSubset(libraryBytes, receipt.format)
  // Exact receipt shape and order: neither omissions nor arbitrary ID subsets count as TV.
  if (JSON.stringify(receipt) !== JSON.stringify(expected) ||
      JSON.stringify(library.entries.map(e => [e.id, e.format])) !== JSON.stringify(JSON.parse(libraryBytes).entries.map(e => [e.id, e.format]))) throw Error('benchmark_subset_mismatch')
  return { ...receipt, path: file, sha256: hash(bytes) }
}

export function scopedBenchmarkLibrary (libraryPath, library, requestedFormat = null) {
  const subset = loadBenchmarkSubset(libraryPath, library)
  if ((subset?.format || null) !== (requestedFormat || null)) throw Error('benchmark_subset_flag_mismatch')
  return subset ? { ...library, entries: library.entries.filter(entry => entry.format === subset.format) } : library
}

export function compactCatalogRecord (record) {
  return { id: record.id, status: record.status, title: record.title || '', missClass: record.missClass || null,
    productionSelection: { selected: { title: record.productionSelection?.selected?.title || '' } } }
}
