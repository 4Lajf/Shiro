import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
export function catalogSummary (record) {
  return { id: record.id, status: record.status, title: record.title || '',
    missClass: record.missClass || null,
    productionSelection: { selected: { title: record.productionSelection?.selected?.title || '' } } }
}

// A continuation references the old evidence in its original directory. It does
// not copy/relabel old probes as though the new source revision produced them.
export function continuationSummaries (library) {
  const receipt = library.continuation
  if (!receipt) return {}
  if (receipt.version !== 'benchmark-continuation-v1') throw Error('invalid_continuation_version')
  const root = path.resolve(receipt.directory)
  const manifestBytes = fs.readFileSync(path.join(root, 'benchmark-manifest.json'))
  if (hash(manifestBytes) !== receipt.manifestSha256) throw Error('continuation_manifest_changed')
  const manifest = JSON.parse(manifestBytes)
  const libraryBytes = fs.readFileSync(path.join(root, 'library-all.json'))
  if (hash(libraryBytes) !== receipt.librarySha256 || manifest.library.sha256 !== receipt.librarySha256) throw Error('continuation_library_changed')
  if (hash(JSON.stringify(JSON.parse(libraryBytes).entries)) !== hash(JSON.stringify(library.entries))) throw Error('continuation_entries_changed')
  const allowed = new Set(library.entries.map(row => Number(row.id)))
  const summaries = {}
  for (const row of receipt.checkpoints) {
    if (!Number.isSafeInteger(row.id) || !allowed.has(row.id) || summaries[row.id]) throw Error('invalid_continuation_id')
    const bytes = fs.readFileSync(path.join(root, `probe-${row.id}.json`))
    if (hash(bytes) !== row.sha256) throw Error(`continuation_checkpoint_changed:${row.id}`)
    const record = JSON.parse(bytes)
    if (record.id !== row.id || record.runManifestFingerprint !== manifest.fingerprint ||
        !['ok', 'miss', 'not_yet_released', 'cancelled', 'unsupported_format_music'].includes(record.status)) throw Error(`invalid_continuation_checkpoint:${row.id}`)
    summaries[row.id] = catalogSummary(record)
  }
  return summaries
}
