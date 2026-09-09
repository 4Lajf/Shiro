// Offline replay of every retained TV delivery attempt, with immutable inputs and outputs.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'

const args = process.argv.slice(2)
const options = Object.fromEntries(args.filter((_, index) => index % 2 === 0).map((key, index) => [key.replace(/^--/, ''), args[index * 2 + 1]]))
if (!options.roster || !options.workspace || !options.output || args.length % 2) {
  throw new Error('Usage: node --experimental-default-type=module scripts/tv-file-replay.mjs --roster <sealed-roster.json> --workspace <code-workspace> --output <new-report.json>')
}
const workspace = path.resolve(options.workspace)
const output = path.resolve(options.output)
const rosterFile = path.resolve(options.roster)
if (fs.existsSync(output)) throw new Error('Output exists; choose a new output filename')
const sha = value => createHash('sha256').update(value).digest('hex')
const rosterBytes = fs.readFileSync(rosterFile)
const roster = JSON.parse(rosterBytes)
if (!Array.isArray(roster.rows) || roster.rows.some(row => row.format !== 'TV')) throw new Error('Expected explicit TV-only roster')
if (new Set(roster.rows.map(row => row.id)).size !== roster.rows.length) throw new Error('Duplicate target in roster')
for (const row of roster.rows) {
  const source = path.resolve(row.sourceDirectory || path.dirname(row.file))
  if (output === source || output.startsWith(source + path.sep)) throw new Error('Output must be outside historical evidence')
}

function sourceHashes () {
  const files = []
  function walk (directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) walk(file)
      else if (/\.js$/.test(entry.name)) files.push(file)
    }
  }
  walk(path.join(workspace, 'common/modules/seasonal/grab'))
  walk(path.join(workspace, 'common/modules/anime'))
  return files.sort().map(file => ({ file: path.relative(workspace, file).replaceAll('\\', '/'), sha256: sha(fs.readFileSync(file)) }))
}
const sourceBefore = sourceHashes()
const blocked = []
const offlineFetch = async input => {
  blocked.push(String(input?.url || input || '').split('?')[0])
  throw new Error('offline_evidence_missing')
}
globalThis.fetch = offlineFetch
await import(pathToFileURL(path.join(workspace, 'scripts/shiru-node-hooks.mjs')).href)
const { inspectCandidateManifest } = await import(pathToFileURL(path.join(workspace, 'common/modules/seasonal/grab/candidateInspection.js')).href)
const versions = await import(pathToFileURL(path.join(workspace, 'common/modules/seasonal/grab/benchmarkVerifier.js')).href)
const report = {
  version: 'tv-file-replay-v1', diagnosticOnly: true, offline: true,
  startedAt: new Date().toISOString(), workspace, roster: rosterFile, rosterSha256: sha(rosterBytes),
  verifierVersion: versions.BENCHMARK_FILE_VERIFIER_VERSION, titleVerifierVersion: versions.BENCHMARK_VERIFIER_VERSION, sourceFiles: sourceBefore,
  methodology: 'Fixed target and every retained candidate manifest, including rejected attempts. Hash-check checkpoints against the reserved roster, validate retained target mutations, compare exact selected indexes. Saved verdicts are historical evidence; current verified coverage is not independently labeled accuracy or live availability.',
  counts: {}, rows: []
}
const start = performance.now()
const count = key => { report.counts[key] = (report.counts[key] || 0) + 1 }
for (const [position, source] of roster.rows.entries()) {
  const started = performance.now()
  const row = { id: source.id, title: source.title, partition: source.partition, savedOutcome: source.outcome,
    file: source.file, sha256: source.sha256, cases: [] }
  const blockedStart = blocked.length
  try {
    const bytes = fs.readFileSync(source.file)
    if (sha(bytes) !== source.sha256) throw new Error('checkpoint_hash_mismatch')
    const probe = JSON.parse(bytes)
    if (probe.id !== source.id) throw new Error('checkpoint_identity_mismatch')
    if (source.outcome === 'skipped') {
      row.skipped = true
      row.blockedRequests = 0
      row.wallMs = performance.now() - started
      count('skipped_targets')
      report.rows.push(row)
      continue
    }
    if (probe.targetSnapshot?.format !== 'TV') throw new Error('checkpoint_identity_mismatch')
    const target = structuredClone(probe.targetSnapshot)
    for (const mutation of probe.strictReplay?.targetMutations || []) {
      const request = probe.strictReplay.transport.requests.find(row => row.id === mutation.sourceRequestId)
      if (mutation.field !== 'anidbAid' || request?.responseFacts?.anidbAid !== mutation.after) throw new Error('unbound_target_mutation')
      target.anidbAid = mutation.after
    }
    const selection = probe.productionSelection
    const attempts = selection?.deliverySelection?.attempts?.length
      ? selection.deliverySelection.attempts
      : selection?.selected ? [{ selected: selection.selected, pick: selection.pick,
          selectedFileVerification: selection.selectedFileVerification }] : []
    for (const [index, attempt] of attempts.entries()) {
      const saved = attempt.selectedFileVerification
      const item = { attempt: index + 1, hash: attempt.selected?.infoHash || null,
        title: attempt.selected?.title || null, savedVerdict: saved?.verification?.verdict || null,
        savedIndexes: saved?.deliverySelectedFileIndexes || [], savedWholePackFallback: !!saved?.deliveryWholePackFallback }
      row.cases.push(item)
      if (!saved?.manifest || !attempt.selected) {
        item.outcome = 'missing_manifest'
        count(item.outcome)
        continue
      }
      item.inputSha256 = sha(JSON.stringify({ candidate: attempt.selected, target, manifest: saved.manifest,
        matchedEpisode: attempt.pick?.winner?.matchedEpisode, catalogReference: saved.catalogReference }))
      const result = await inspectCandidateManifest(attempt.selected, target, saved.manifest, {
        matchedEpisode: attempt.pick?.winner?.matchedEpisode, catalogReference: saved.catalogReference,
        fetchImpl: offlineFetch
      })
      Object.assign(item, { outcome: result.verification.verdict, indexes: result.deliverySelectedFileIndexes,
        wholePackFallback: result.deliveryWholePackFallback, conflicts: result.verification.conflicts || [],
        uncertainties: result.verification.uncertainties || [],
        paths: result.deliverySelectedFileIndexes.map(i => saved.manifest.files[i]?.path || saved.manifest.files[i]?.name || null),
        savedPaths: item.savedIndexes.map(i => saved.manifest.files[i]?.path || saved.manifest.files[i]?.name || null),
        sameIndexes: JSON.stringify(item.savedIndexes) === JSON.stringify(result.deliverySelectedFileIndexes) })
      count(item.outcome)
      if (item.savedVerdict === 'verified' && (item.outcome !== 'verified' || !item.sameIndexes)) count('changed_saved_verified_attempts')
    }
    if (!attempts.length) count('no_attempt_targets')
    row.anyVerified = row.cases.some(item => item.outcome === 'verified')
    if (row.anyVerified) count('targets_with_verified_attempt')
  } catch (error) {
    row.error = error.message
    count('error_targets')
  }
  row.blockedRequests = blocked.length - blockedStart
  if (row.blockedRequests) count('targets_missing_optional_offline_evidence')
  row.wallMs = performance.now() - started
  report.rows.push(row)
  if ((position + 1) % 50 === 0) console.log(JSON.stringify({ processed: position + 1, total: roster.rows.length, counts: report.counts, wallMs: performance.now() - start }))
}
report.completedAt = new Date().toISOString()
report.wallMs = performance.now() - start
report.blockedRequestCount = blocked.length
report.sourceUnchanged = JSON.stringify(sourceBefore) === JSON.stringify(sourceHashes())
if (!report.sourceUnchanged) throw new Error('Code changed during replay; report not written')
fs.mkdirSync(path.dirname(output), { recursive: true })
fs.writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' })
console.log(JSON.stringify({ output, targets: report.rows.length, counts: report.counts, wallMs: report.wallMs, blockedRequests: report.blockedRequestCount }))
