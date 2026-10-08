import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { freshStatus, integrityIssuesForRow } from './tv-remediation-ledger-finalize.mjs'

const check = (condition, message) => { if (!condition) throw new Error(message) }
function index (rows, key, label) {
  check(Array.isArray(rows), `missing ${label}`)
  const result = new Map()
  for (const row of rows) {
    check(Number.isSafeInteger(row[key]) && row[key] > 0 && !result.has(row[key]), `duplicate/invalid ${label} ID`)
    result.set(row[key], row)
  }
  return result
}
const tally = (rows, key) => rows.reduce((counts, row) => {
  counts[row[key]] = (counts[row[key]] || 0) + 1
  return counts
}, {})

// This joins retained evidence. It deliberately cannot issue current-source certificates.
export function buildLedger ({ library, diagnostics, report, roster, hashes }) {
  check(['library', 'diagnostics', 'report', 'roster'].every(key => /^[a-f0-9]{64}$/.test(hashes?.[key] ?? '')), 'invalid input SHA')
  const source = index(library.malRanking?.sourceRows, 'malId', 'MAL source')
  const mapped = index(library.entries, 'idMal', 'mapped MAL')
  const targets = index(library.entries, 'id', 'AniList')
  const unmapped = index(library.unmappedMalRows, 'malId', 'unmapped MAL')
  const baseline = index(diagnostics.rows, 'id', 'baseline')
  const tv = index(report.rows, 'id', 'TV report')
  const tvRoster = index(roster.rows, 'id', 'TV roster')
  check(source.size === 10000 && mapped.size === 9655 && unmapped.size === 345 &&
    library.ambiguousMalRows?.length === 0, 'full MAL universe mismatch')
  check([...mapped.keys()].every(id => source.has(id) && !unmapped.has(id)) &&
    [...unmapped.keys()].every(id => source.has(id)), 'mapping partition mismatch')
  check(library.entries.every(row => row.idMal === row.malMapping?.malId &&
    row.id === row.malMapping?.anilistId), 'mapping receipt mismatch')
  check(baseline.size === targets.size && [...baseline.keys()].every(id => targets.has(id)) &&
    diagnostics.diagnosticOnly === true && diagnostics.duplicate === 0, 'baseline coverage mismatch')
  check(roster.sourceLibrarySha256 === hashes.library && roster.diagnosticsSha256 === hashes.diagnostics &&
    report.library?.sha256 === hashes.library, 'input SHA binding mismatch')
  check(report.schemaVersion === 12 && report.run?.scope === 'episode_one_catalog_stress_replay_v1' &&
    report.run?.deliveryScope === 'fresh_isolated_streamed_stage_v1' &&
    report.run?.requireMalUniverse === true && report.run?.benchmarkRunLockPresent === false &&
    report.run?.sourceFreshnessMode === 'historical_diagnostic_only' &&
    report.run?.allowStaleSource === true && report.run?.requireCurrentSource === false,
  'historical report contract mismatch')
  check(report.cohort?.format === 'TV' && report.cohort.idsFile === null &&
    report.cohort.entries === 3869 && report.cohort.fullLibraryEntries === 9655 &&
    report.counts?.total === 3869 && /^[a-f0-9]{64}$/.test(report.run.manifestFingerprint ?? ''),
  'report cohort or manifest mismatch')
  const expectedTV = library.entries.filter(row => row.format === 'TV')
  check(tv.size === 3869 && tvRoster.size === 3869 && expectedTV.length === 3869 &&
    expectedTV.every(row => tv.has(row.id) && tvRoster.has(row.id)) &&
    [...tv.values()].every(row => row.format === 'TV'), 'TV overlay coverage mismatch')
  const rows = [...source.values()].map(sourceRow => {
    const entry = mapped.get(sourceRow.malId)
    const old = entry && baseline.get(entry.id)
    const recent = entry && tv.get(entry.id)
    let status = 'unmapped'
    let reasons = ['missing_mapping']
    if (old) {
      check(['certified', 'unproven', 'failed', 'skipped'].includes(old.outcome), 'unknown baseline outcome')
      status = { certified: 'saved_gate_pass_pending_independent', unproven: 'unproven', failed: 'no_selection', skipped: 'excluded' }[old.outcome]
      reasons = Array.isArray(old.reasons) ? old.reasons : [old.why || old.outcome]
    }
    if (recent) {
      const integrity = integrityIssuesForRow(report.integrity, entry.id)
      const verdict = freshStatus(recent, integrity)
      status = verdict === 'verified' ? 'verified_retained_evidence' : verdict
      reasons = [...new Set([...recent.issues, ...integrity])]
      if (!reasons.length && status !== 'verified_retained_evidence') reasons = [status]
    }
    const queue = status === 'unmapped' ? 'mapping_investigation'
      : status === 'excluded' ? 'excluded_policy_review'
        : status === 'saved_gate_pass_pending_independent' ? 'preserve_saved_pass'
          : status === 'verified_retained_evidence' ? 'preserve_verified'
            : 'faulty_match_verification'
    return {
      malId: sourceRow.malId, anilistId: entry?.id ?? null, rank: sourceRow.rank,
      title: sourceRow.title, malType: sourceRow.type, format: entry?.format ?? null,
      status, queue, reasons, currentSourceCertified: false,
      baseline: old ? { outcome: old.outcome, segment: old.segment, probePath: old.file, probeSha256: old.sha256 } : null,
      independent: recent ? { verdict: recent.independentVerdict, counts: recent.counts,
        reportSha256: hashes.report, manifestFingerprint: report.run.manifestFingerprint,
        evidenceScope: 'historical_retained_episode_one' } : null
    }
  })
  return {
    version: 'full-mal-evidence-ledger-v1', diagnosticOnly: true, finalResolved: false,
    scope: '10000_unique_mal_entries_episode_one', hashes,
    summary: { total: rows.length, mapped: mapped.size, unmapped: unmapped.size,
      statuses: tally(rows, 'status'), queues: tally(rows, 'queue') }, rows
  }
}

export function main (argv = process.argv.slice(2)) {
  const arg = (name, fallback) => { const i = argv.indexOf(name); return i < 0 ? fallback : argv[i + 1] }
  const root = '.local/tv-remediation-2026-09-09'
  const inputs = {
    library: arg('--library', 'D:/Projekty/Shiru-benchmark-tv-2026-09-09/.local/downloads/tv-mal-remediation/library-all.json'),
    diagnostics: arg('--diagnostics', '.local/benchmark-analysis-2026-09-09/combined-diagnostics.json'),
    report: arg('--report', `${root}/fresh-tv-optimized-reporter-correction-v2/report.json`),
    roster: arg('--roster', `${root}/corpus.json`)
  }
  const data = {}, hashes = {}
  for (const [key, file] of Object.entries(inputs)) {
    const bytes = fs.readFileSync(file)
    hashes[key] = crypto.createHash('sha256').update(bytes).digest('hex')
    data[key] = JSON.parse(bytes)
  }
  const ledger = buildLedger({ ...data, hashes })
  ledger.inputs = Object.fromEntries(Object.entries(inputs).map(([key, file]) => [key, path.resolve(file)]))
  ledger.generatedAt = new Date().toISOString()
  ledger.builderSha256 = crypto.createHash('sha256').update(fs.readFileSync(fileURLToPath(import.meta.url))).digest('hex')
  const out = arg('--out', `${root}/full-mal-ledger-2026-09-24`)
  const outputs = [`${out}.json`, `${out}.csv`, `${out}-queues.json`]
  check(outputs.every(file => !fs.existsSync(file)), 'refusing to overwrite ledger artifacts')
  const csv = value => `"${String(value ?? '').replaceAll('"', '""')}"`
  const fields = ['malId', 'anilistId', 'rank', 'title', 'malType', 'format', 'status', 'queue']
  const queues = {}
  for (const row of ledger.rows) {
    if (row.queue.startsWith('preserve_')) continue
    const key = `${row.queue}:${row.baseline?.segment ?? 'unmapped'}:${row.format}`
    ;(queues[key] ??= []).push({ malId: row.malId, anilistId: row.anilistId, reasons: row.reasons,
      evidence: row.independent ? 'tv_report' : 'baseline' })
  }
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(outputs[0], JSON.stringify(ledger, null, 2) + '\n')
  fs.writeFileSync(outputs[1], [fields.join(','), ...ledger.rows.map(row => fields.map(key => csv(row[key])).join(','))].join('\n') + '\n')
  fs.writeFileSync(outputs[2], JSON.stringify({ ledgerSha256: crypto.createHash('sha256').update(fs.readFileSync(outputs[0])).digest('hex'),
    policy: 'Only faulty_match_verification is a replay queue. Mapping and exclusions require investigation. Preserve passes; add regressions only with an explicit change-specific reason.', queues }, null, 2) + '\n')
  console.log(JSON.stringify({ outputs, ...ledger.summary }, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main()
