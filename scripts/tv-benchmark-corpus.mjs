// Build a reproducible, format-exact development/holdout roster before tuning.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const recovery = path.resolve(process.argv[2] || '../Shiru-benchmark-recovery/.local/downloads/mal-top-recovery')
const output = path.resolve(process.argv[3] || '.local/tv-remediation-2026-09-09')
const read = name => fs.readFileSync(path.join(recovery, name))
const libraryBytes = read('library-all.json')
const library = JSON.parse(libraryBytes)
const manifest = JSON.parse(read('benchmark-manifest.json'))
const receiptBytes = read('continuation.json')
const receipt = JSON.parse(receiptBytes)
if (sha(libraryBytes) !== manifest.library.sha256 || sha(receiptBytes) !== manifest.continuation.sha256) throw Error('source seal mismatch')
const diagnosticsBytes = fs.readFileSync('.local/benchmark-analysis-2026-09-09/combined-diagnostics.json')
const diagnostics = JSON.parse(diagnosticsBytes)
const byId = new Map(diagnostics.rows.map(r => [r.id, r]))
const inherited = new Set(receipt.checkpoints.map(r => r.id))
const bins = { popularity: n => n <= 500 ? 'top500' : n <= 2000 ? 'top2000' : 'rest',
  age: y => !y ? 'unknown' : y < 2000 ? 'before2000' : y < 2015 ? '2000-2014' : '2015+',
  length: n => !n ? 'unknown' : n <= 13 ? 'short' : n <= 30 ? 'medium' : 'long' }
const rows = library.entries.filter(e => e.format === 'TV').map(entry => {
  const prior = byId.get(entry.id)
  if (!prior) throw Error(`missing diagnostic ${entry.id}`)
  const year = entry.seasonYear || entry.startDate?.year || null
  const categories = { outcome: prior.outcome, family: prior.status === 'unproven_source_failure' ? 'source' : prior.stop || prior.missClass || prior.outcome,
    popularity: bins.popularity(prior.order), age: bins.age(year), length: bins.length(entry.episodes),
    naming: prior.reasons.some(r => /bracket|path_context/.test(r)) ? 'naming' : prior.reasons.some(r => /season|part|episode/.test(r)) ? 'season_episode' : 'other' }
  return { id: entry.id, title: prior.title, format: entry.format, year, episodes: entry.episodes, order: prior.order,
    outcome: prior.outcome, status: prior.status, reasons: prior.reasons, categories,
    sourceDirectory: inherited.has(entry.id) ? receipt.directory : recovery,
    file: prior.file, sha256: prior.sha256 }
})
// Already-discussed illustrative cases are development cases, never newly claimed held out.
const exposed = new Set([269, 124080, 131681, 18897, 853, 113936, 11741, 102883, 19603, 20698, 832, 100977, 21364, 1840, 21390, 97889, 189117, 16201, 1222, 9941, 148116, 156023, 163292, 21714, 134, 48])
const holdout = new Set()
for (const [outcomes, quota] of [[['certified'], 160], [['failed', 'unproven'], 80]]) {
  const strata = new Map()
  for (const row of rows.filter(r => outcomes.includes(r.outcome) && !exposed.has(r.id))) {
    const key = Object.values(row.categories).join('|')
    if (!strata.has(key)) strata.set(key, [])
    strata.get(key).push(row)
  }
  const queues = [...strata.entries()].sort((a, b) => sha(a[0]).localeCompare(sha(b[0]))).map(([,rs]) => rs.sort((a,b) => sha(`tv-holdout-v1:${a.id}`).localeCompare(sha(`tv-holdout-v1:${b.id}`))))
  let selected = 0
  while (selected < quota && queues.some(q => q.length)) for (const queue of queues) {
    if (queue.length && selected < quota) { holdout.add(queue.shift().id); selected++ }
  }
}
for (const row of rows) row.partition = row.outcome === 'skipped' ? 'skipped' : holdout.has(row.id) ? 'holdout' : 'development'
const count = rs => rs.reduce((c,r) => { c[r.outcome] = (c[r.outcome] || 0) + 1; return c }, {})
const payload = { version: 'tv-remediation-corpus-v1', createdAt: new Date().toISOString(),
  sourceLibrary: path.join(recovery, 'library-all.json'), sourceLibrarySha256: sha(libraryBytes),
  diagnosticsSha256: sha(diagnosticsBytes), continuationSha256: sha(receiptBytes),
  note: 'Holdout partition reserved before remediation; sampled across baseline outcome, failure family, popularity, age, length, and naming. Baseline metrics are visible; new behavior must not be used for tuning. Independent labels still required.',
  counts: count(rows), holdoutCounts: count(rows.filter(r => r.partition === 'holdout')), rows }
fs.mkdirSync(output, { recursive: true })
const file = path.join(output, 'corpus.json')
fs.writeFileSync(file, JSON.stringify(payload, null, 2), { flag: 'wx' })
for (const partition of ['development', 'holdout', 'skipped']) fs.writeFileSync(path.join(output, `${partition}.json`), JSON.stringify({ ...payload, rows: rows.filter(r => r.partition === partition) }, null, 2), { flag: 'wx' })
const gaps = library.unmappedMalRows.map(row => ({ ...row, tvPriority: String(row.type || row.malType || '').toUpperCase() === 'TV' }))
fs.writeFileSync(path.join(output, 'mapping-gaps.json'), JSON.stringify({ total: gaps.length, tvBySourceType: gaps.filter(r => r.tvPriority).length, rows: gaps }, null, 2), { flag: 'wx' })
console.log(JSON.stringify({ file, total: rows.length, counts: payload.counts, holdout: payload.holdoutCounts, mappingGaps: gaps.length, tvMappingGaps: gaps.filter(r => r.tvPriority).length }, null, 2))
