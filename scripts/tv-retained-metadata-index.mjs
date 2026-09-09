import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import parseTorrent from 'parse-torrent'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const normalizeManifest = parsed => ({ infoHash: String(parsed.infoHash).trim().toLowerCase(),
  name: String(parsed.name || '').trim() || null,
  files: parsed.files.map(file => ({ path: String(file.path || file.name || '').replace(/\\/g, '/'), length: Number(file.length) })).filter(file => file.path) })

/** Raw immutable content only; no target, selected indexes, or prior verdict is reused. */
export async function readRetainedManifest (directory, record, expectedHash) {
  const relative = String(record?.torrentEvidencePath || '').replace(/\\/g, '/')
  if (record?.torrentEvidenceVersion !== 'torrent-evidence-v1' || !relative || path.isAbsolute(relative) ||
      relative.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('raw_evidence_path_invalid')
  const base = path.resolve(directory)
  const file = path.resolve(base, relative)
  if (!file.startsWith(base + path.sep)) throw new Error('raw_evidence_path_escape')
  const actualRelative = path.relative(fs.realpathSync(base), fs.realpathSync(file))
  if (!actualRelative || actualRelative.startsWith(`..${path.sep}`) || path.isAbsolute(actualRelative)) throw new Error('raw_evidence_symlink_escape')
  const bytes = fs.readFileSync(file)
  if (sha(bytes) !== record.torrentSha256 || bytes.length !== record.torrentBytes) throw new Error('raw_evidence_digest_or_length_mismatch')
  if (sha(JSON.stringify(record.manifest)) !== record.manifestSha256) throw new Error('manifest_digest_mismatch')
  const manifest = normalizeManifest(await parseTorrent(bytes))
  if (manifest.infoHash !== String(expectedHash || '').toLowerCase()) throw new Error('raw_evidence_wrong_infohash')
  if (JSON.stringify(manifest) !== JSON.stringify(record.manifest)) throw new Error('raw_manifest_projection_mismatch')
  return { file, torrentSha256: record.torrentSha256, manifestSha256: record.manifestSha256, manifest }
}

async function main () {
  const [rosterArg, outputArg] = process.argv.slice(2)
  if (!rosterArg || !outputArg) throw new Error('Usage: node scripts/tv-retained-metadata-index.mjs <TV-roster.json> <new-output.json>')
  const output = path.resolve(outputArg)
  if (fs.existsSync(output)) throw new Error('Choose a new output file')
  const rosterBytes = fs.readFileSync(rosterArg)
  const roster = JSON.parse(rosterBytes)
  const partitions = { development: {}, holdout: {} }
  const issues = []
  const counts = { probes: 0, attempts: 0, validatedAttempts: 0, missingRawEvidence: 0, invalidEvidence: 0, conflictingHashes: 0 }
  const rawCache = new Map()
  for (const entry of roster.rows) {
    if (entry.format !== 'TV') throw new Error('TV-only roster required')
    if (entry.outcome === 'skipped') continue
    const bytes = fs.readFileSync(entry.file)
    if (sha(bytes) !== entry.sha256) throw new Error(`probe_digest_mismatch:${entry.id}`)
    const probe = JSON.parse(bytes)
    const attempts = probe.productionSelection?.deliverySelection?.attempts?.length
      ? probe.productionSelection.deliverySelection.attempts
      : probe.productionSelection?.selected ? [probe.productionSelection] : []
    const partition = partitions[entry.partition]
    if (!partition) throw new Error(`Unknown partition ${entry.partition}`)
    for (const [number, attempt] of attempts.entries()) {
      counts.attempts++
      const record = attempt.selectedFileVerification
      const hash = String(attempt.selected?.infoHash || '').toLowerCase()
      if (!record?.manifest || !record?.torrentEvidencePath) { counts.missingRawEvidence++; continue }
      try {
        const key = JSON.stringify([entry.sourceDirectory, record.torrentEvidencePath, record.torrentSha256, record.manifestSha256, hash])
        let validated = rawCache.get(key)
        if (!validated) { validated = await readRetainedManifest(entry.sourceDirectory, record, hash); rawCache.set(key, validated) }
        // Cached raw bytes do not let another receipt alter its claimed manifest.
        if (sha(JSON.stringify(record.manifest)) !== validated.manifestSha256) throw new Error('manifest_digest_mismatch')
        const source = { targetId: entry.id, attempt: number + 1, probePath: entry.file, probeSha256: entry.sha256,
          sourceDirectory: entry.sourceDirectory, evidencePath: validated.file,
          torrentSha256: validated.torrentSha256, manifestSha256: validated.manifestSha256 }
        const existing = partition[hash]
        if (existing && existing.manifestSha256 !== validated.manifestSha256) {
          if (!existing.conflict) counts.conflictingHashes++
          existing.conflict = true
          issues.push({ id: entry.id, attempt: number + 1, hash, reason: 'same_hash_conflicting_manifest' })
        }
        if (!existing) partition[hash] = { manifestSha256: validated.manifestSha256, manifest: validated.manifest, sources: [] }
        partition[hash].sources.push(source)
        counts.validatedAttempts++
      } catch (error) {
        counts.invalidEvidence++
        issues.push({ id: entry.id, attempt: number + 1, hash, reason: error.message })
      }
    }
    counts.probes++
    if (counts.probes % 250 === 0) console.log(JSON.stringify(counts))
  }
  fs.mkdirSync(path.dirname(output), { recursive: true })
  fs.writeFileSync(output, JSON.stringify({ version: 'tv-retained-raw-metadata-index-v1', diagnosticOnly: true,
    rosterSha256: sha(rosterBytes), runnerSha256: sha(fs.readFileSync(fileURLToPath(import.meta.url))),
    methodology: 'Torrent bytes, SHA256, expected infohash and exact manifest projection validated against each owning segment. Partitions stay separate. No saved selected indexes, target proof, catalog verdict or liveness reused. Conflicting same-hash manifests excluded by consumers.',
    counts, issues, partitions }, null, 2), { flag: 'wx' })
  console.log(JSON.stringify({ output, counts, developmentHashes: Object.keys(partitions.development).length, holdoutHashes: Object.keys(partitions.holdout).length }))
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exitCode = 1 })
