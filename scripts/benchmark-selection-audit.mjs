// Read-only replay of retained selections. This is diagnostic, not certification:
// saved source seals and production picks are never rewritten.
import fs from 'node:fs'
import path from 'node:path'
import { seasonalManifestDeliverySelection, deliveryFileIndexHintsForCandidate } from '../common/modules/seasonal/grab/deliveryPlan.js'
import { verifyBenchmarkTorrentManifest } from '../common/modules/seasonal/grab/benchmarkVerifier.js'
import { fetchCatalogReference, needsCatalogReference, standaloneCatalogReferenceEligible } from '../common/modules/seasonal/grab/catalogReference.js'
import { isVideoFilePath } from '../common/modules/anime/videoFiles.js'

const directory = process.argv[2]
const args = process.argv.slice(3)
let referenceFile
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--references' && args[i + 1]) referenceFile = args[++i]
  else if (args[i] !== '--fetch-references') throw new Error(`Unknown or incomplete argument: ${args[i]}`)
}
if (!directory) throw new Error('Usage: node --experimental-default-type=module scripts/benchmark-selection-audit.mjs <probe-directory> [--fetch-references] [--references <previous-diagnostic.json>]')
const fetchReferences = process.argv.includes('--fetch-references')
// References remain untrusted input: the ordinary selector/verifier checks their
// target, endpoint and exact manifest hash again. Never modify certified probes.
const references = new Map(referenceFile
  ? JSON.parse(fs.readFileSync(referenceFile, 'utf8')).rows.map(row => [Number(row.id), row.catalogReference])
  : [])
const hosts = {}
const rows = []
let probeCount = 0
const hostStats = name => hosts[name] ||= {
  calls: 0, milliseconds: 0, durations: [], rowsBeforeDeduplication: 0,
  timeouts: 0, selected: 0, retainedRows: 0, skipped: {},
  retainedWithSeadexEvidence: 0, retainedWithAnimeToshoEvidence: 0
}
for (const filename of fs.readdirSync(directory).filter(name => /^probe-\d+\.json$/.test(name))) {
  const probe = JSON.parse(fs.readFileSync(path.join(directory, filename), 'utf8'))
  probeCount++
  const selection = probe.productionSelection
  const cascade = probe.strictReplay?.cascade
  for (const timing of cascade?.debug?.timings || []) {
    const host = hostStats(timing.host)
    host.calls++
    host.milliseconds += timing.ms || 0
    host.durations.push(timing.ms || 0)
    host.rowsBeforeDeduplication += timing.count || 0
    host.timeouts += Number(!!timing.timedOut)
  }
  for (const skip of cascade?.debug?.hostsSkipped || []) {
    const counts = hostStats(skip.host).skipped
    counts[skip.reason] = (counts[skip.reason] || 0) + 1
  }
  for (const wave of cascade?.debug?.waves || []) {
    if (!wave.skipped || wave.wave === 'F') continue
    for (const name of wave.host.split('|')) {
      const counts = hostStats(name).skipped
      counts[wave.skipped] = (counts[wave.skipped] || 0) + 1
    }
  }
  for (const item of cascade?.candidatePool || []) {
    const host = hostStats(item.host || 'unknown')
    host.retainedRows++
    host.retainedWithSeadexEvidence += Number(!!item.seadex)
    host.retainedWithAnimeToshoEvidence += Number(!!item.toshoUrl)
  }
  if (selection?.selected?.host) hostStats(selection.selected.host).selected++
  const saved = selection?.selectedFileVerification
  if (!saved?.manifest || !selection.selected) continue
  const candidate = selection.selected
  let catalogReference = references.get(Number(probe.id)) || saved.catalogReference
  const selectionOptions = { resolvedEpisode: candidate.matchedEpisode, candidateGuid: candidate.guid,
    fileIndexHints: deliveryFileIndexHintsForCandidate(candidate) }
  let delivery = seasonalManifestDeliverySelection(probe.targetSnapshot, candidate.title, saved.manifest,
    { ...selectionOptions, catalogReference })
  let referenceFetched = false
  if (fetchReferences && catalogReference?.status !== 'fetched') {
    const ordinaryProof = verifyBenchmarkTorrentManifest(candidate, probe.targetSnapshot, saved.manifest,
      standaloneCatalogReferenceEligible(candidate, probe.targetSnapshot, saved.manifest)
        ? { selectedFileIndexes: saved.manifest.files.flatMap((file, index) => isVideoFilePath(file.path) ? [index] : []) }
        : delivery)
    if (needsCatalogReference(candidate, probe.targetSnapshot, saved.manifest, ordinaryProof)) {
      catalogReference = await fetchCatalogReference(candidate, { target: probe.targetSnapshot })
      referenceFetched = true
      delivery = seasonalManifestDeliverySelection(probe.targetSnapshot, candidate.title, saved.manifest,
        { ...selectionOptions, catalogReference })
    }
  }
  const verification = verifyBenchmarkTorrentManifest(candidate, probe.targetSnapshot, saved.manifest,
    { ...delivery, catalogReference })
  rows.push({ id: probe.id, title: probe.title, previous: saved.verification?.verdict,
    verdict: verification.verdict, indexes: delivery.selectedFileIndexes,
    conflicts: verification.conflicts, uncertainties: verification.uncertainties,
    ...(catalogReference ? { catalogReference, referenceFetched } : {}) })
}
for (const host of Object.values(hosts)) {
  host.durations.sort((a, b) => a - b)
  const middle = Math.floor(host.durations.length / 2)
  host.medianMs = !host.calls ? null : host.calls % 2
    ? host.durations[middle] : (host.durations[middle - 1] + host.durations[middle]) / 2
  host.maxMs = host.durations.at(-1) ?? null
  delete host.durations
}
const verdicts = rows.reduce((counts, row) => {
  counts[row.verdict] = (counts[row.verdict] || 0) + 1
  return counts
}, {})
console.log(JSON.stringify({ diagnosticOnly: true, probeCount, manifestCount: rows.length, verdicts, rows, hosts,
  sourceAttribution: 'Counts include every probe, even without a manifest. Retained rows and selected use the merged host label, not exclusive provenance. SeaDex and AnimeTosho evidence columns expose known overlap; the snapshot does not retain complete per-host hash sets. Row counts are summed per target, not globally unique hashes.'
}, null, 2))
