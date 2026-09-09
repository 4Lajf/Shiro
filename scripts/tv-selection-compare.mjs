import fs from 'node:fs'
import { createHash } from 'node:crypto'
const [beforeArg, afterArg, outputArg, casesOutputArg] = process.argv.slice(2)
if (!beforeArg || !afterArg || !outputArg || !casesOutputArg) throw new Error('Usage: node scripts/tv-selection-compare.mjs <before1.json,before2.json,...> <after1.json,after2.json,...> <new-report> <new-affected-hashes>')
if ([outputArg, casesOutputArg].some(file => fs.existsSync(file))) throw new Error('Choose new output files')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const load = arg => {
  const inputs = []
  const byId = new Map()
  const counts = {}
  let rosterSha256
  for (const file of arg.split(',')) {
    const bytes = fs.readFileSync(file)
    const report = JSON.parse(bytes)
    if (rosterSha256 && rosterSha256 !== report.rosterSha256) throw new Error('Mixed rosters')
    rosterSha256 = report.rosterSha256
    inputs.push({ file, sha256: sha(bytes), workspace: report.workspace, sourceManifestSha256: report.sourceManifestSha256 })
    for (const row of report.rows) {
      if (byId.has(row.id)) throw new Error(`Duplicate row ${row.id}`)
      byId.set(row.id, row)
    }
    for (const [key, value] of Object.entries(report.counts)) counts[key] = (counts[key] || 0) + value
  }
  return { inputs, byId, counts, rosterSha256 }
}
const before = load(beforeArg)
const after = load(afterArg)
if (before.rosterSha256 !== after.rosterSha256 || before.byId.size !== after.byId.size ||
    [...before.byId.keys()].some(id => !after.byId.has(id))) throw new Error('Before/after coverage differs')
const affected = []
const cases = []
const metrics = { rows: before.byId.size, releaseGained: [], releaseLost: [], releaseHashChanged: [],
  retainedDeliveryGained: [], retainedDeliveryLost: [], retainedDeliveryHashChanged: [],
  sameHashSelectedIndexesChanged: [], originallyCertifiedUnprovenAfter: [], errorsBefore: [], errorsAfter: [] }
for (const [id, left] of before.byId) {
  const right = after.byId.get(id)
  if (left.sourceSha256 !== right.sourceSha256 || left.partition !== right.partition) throw new Error(`Case binding differs ${id}`)
  if (left.error) metrics.errorsBefore.push(id)
  if (right.error) metrics.errorsAfter.push(id)
  if (left.skipped || right.skipped) continue
  if (!left.release?.ok && right.release?.ok) metrics.releaseGained.push(id)
  if (left.release?.ok && !right.release?.ok) metrics.releaseLost.push(id)
  if (left.release?.ok && right.release?.ok && left.release.hash !== right.release.hash) metrics.releaseHashChanged.push(id)
  if (!left.delivery?.ok && right.delivery?.ok) metrics.retainedDeliveryGained.push(id)
  if (left.delivery?.ok && !right.delivery?.ok) metrics.retainedDeliveryLost.push(id)
  if (left.delivery?.ok && right.delivery?.ok && left.delivery.hash !== right.delivery.hash) metrics.retainedDeliveryHashChanged.push(id)
  if (left.delivery?.ok && right.delivery?.ok && left.delivery.hash === right.delivery.hash &&
      JSON.stringify(left.delivery.indexes) !== JSON.stringify(right.delivery.indexes)) metrics.sameHashSelectedIndexesChanged.push(id)
  if (left.baseline === 'certified' && !right.delivery?.ok) metrics.originallyCertifiedUnprovenAfter.push(id)
  const changed = JSON.stringify([left.release?.ok, left.release?.hash, left.release?.reason,
    left.delivery?.ok, left.delivery?.hash, left.delivery?.indexes, left.delivery?.reason]) !==
    JSON.stringify([right.release?.ok, right.release?.hash, right.release?.reason,
      right.delivery?.ok, right.delivery?.hash, right.delivery?.indexes, right.delivery?.reason])
  if (changed) {
    affected.push({ id, baseline: left.baseline, partition: left.partition,
      before: { release: left.release, delivery: left.delivery }, after: { release: right.release, delivery: right.delivery },
      reviewRequired: !!left.delivery?.ok && !right.delivery?.ok })
    const hashes = [...new Set([left.release?.hash, right.release?.hash, left.delivery?.hash, right.delivery?.hash].filter(Boolean))]
    cases.push({ id, hashes })
  }
}
const report = { diagnosticOnly: true, beforeInputs: before.inputs, afterInputs: after.inputs,
  rosterSha256: before.rosterSha256, beforeCounts: before.counts, afterCounts: after.counts,
  methodology: 'Selection/hash/index differences, not precision or certification. Losses remain review-required until policy arithmetic or identity evidence resolves them. New winners without saved metadata remain unproven; availability is not refreshed.',
  metrics, affected }
fs.writeFileSync(outputArg, JSON.stringify(report, null, 2), { flag: 'wx' })
fs.writeFileSync(casesOutputArg, JSON.stringify({ rosterSha256: before.rosterSha256, rows: cases }, null, 2), { flag: 'wx' })
console.log(JSON.stringify({ output: outputArg, affected: affected.length,
  metrics: Object.fromEntries(Object.entries(metrics).map(([key, value]) => [key, Array.isArray(value) ? value.length : value])) }))
