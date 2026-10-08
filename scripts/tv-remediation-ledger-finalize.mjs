#!/usr/bin/env node

/*
 * Join the immutable offline TV remediation ledger to one fresh independent TV
 * report.  The offline ledger remains untouched; this command writes a new
 * final view and never turns missing, deferred, or unproven evidence into a
 * certificate.
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'

function sha256File (file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function readJson (file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function writeJson (file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
}

function argValue (argv, name, fallback) {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}

function selectedEvidence (probe) {
  const selection = probe?.productionSelection
  const selected = selection?.selected
  const verification = selection?.selectedFileVerification?.verification
  if (!selected && !verification) return null
  return {
    infoHash: selected?.infoHash || verification?.expectedInfoHash || null,
    selectedCandidateIndex: Number.isInteger(Number(selection?.selectedCandidateIndex))
      ? Number(selection.selectedCandidateIndex) : null,
    selectedFileIndexes: Array.isArray(verification?.selectedFileIndexes)
      ? verification.selectedFileIndexes.map(Number) : [],
    selectedTitle: selected?.title || null,
    selectedSeeders: selected?.seeders == null ? null : Number(selected.seeders),
    fileVerdict: verification?.verdict || null,
    manifestInfoHash: verification?.manifestInfoHash || null,
    infoHashMatches: verification?.infoHashMatches === true,
    torrentSafety: verification?.torrentSafety?.verdict || null
  }
}

export function freshStatus (row, integrityIssues = []) {
  if (!row) return 'missing'
  if (row.independentVerdict === 'verified') {
    const required = ['eligible', 'selected', 'selectedAvailabilityVerified',
      'selectedFileManifestVerified', 'selectedFileVerified', 'certifiedSelections']
    return Array.isArray(row.issues) && row.issues.length === 0 && integrityIssues.length === 0 &&
      required.every(key => row.counts?.[key] === 1) ? 'verified' : 'unproven'
  }
  return ['excluded', 'no_selection', 'unproven'].includes(row.independentVerdict)
    ? row.independentVerdict : 'unproven'
}

export function integrityIssuesForRow (integrity, id) {
  if (!integrity || typeof integrity !== 'object' || Array.isArray(integrity)) return ['missing_report_integrity']
  return Object.entries(integrity).filter(([key, value]) => {
    if (Array.isArray(value)) return key.endsWith('Ids') ? value.includes(id) : value.length > 0
    if (value && typeof value === 'object') return Object.keys(value).some(k => !/^\d+$/.test(k)) ||
      Object.hasOwn(value, String(id))
    return Boolean(value)
  }).map(([key]) => key)
}

export function validateScope (report, library, librarySha256) {
  if (report.schemaVersion !== 12 || report.run?.scope !== 'episode_one_catalog_stress_replay_v1' ||
      report.run?.deliveryScope !== 'fresh_isolated_streamed_stage_v1' ||
      report.run?.requireMalUniverse !== true || report.run?.requireCurrentSource !== true ||
      report.run?.allowStaleSource !== false || report.run?.benchmarkRunLockPresent !== false) {
    throw new Error('fresh report scope, source freshness, or completion contract mismatch')
  }
  if (report.cohort?.format !== 'TV' || report.cohort.idsFile !== null ||
      report.cohort.entries !== 3869 || report.cohort.fullLibraryEntries !== 9655 ||
      report.library?.sha256 !== librarySha256 || !/^[a-f0-9]{64}$/.test(librarySha256)) {
    throw new Error('fresh report TV cohort or library binding mismatch')
  }
  const expected = library.entries?.filter(row => row.format === 'TV').map(row => row.id)
  if (library.entries?.length !== 9655 || expected?.length !== 3869 ||
      new Set(expected).size !== expected.length || !expected.every(id => Number.isSafeInteger(id) && id > 0)) {
    throw new Error('invalid exact TV library scope')
  }
  const rows = report.rows
  const expectedIds = new Set(expected)
  if (!Array.isArray(rows) || rows.length !== expected.length ||
      new Set(rows.map(row => row.id)).size !== rows.length ||
      rows.some(row => row.format !== 'TV' || !expectedIds.has(row.id))) {
    throw new Error('fresh report IDs do not exactly match TV library')
  }
}

export function allResolved (rows) {
  return rows.length > 0 && rows.every(row => row.finalResolved === true)
}

function csvCell (value) {
  const text = value == null ? '' : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function main (argv = process.argv.slice(2)) {
const root = argValue(argv, '--root', '.local/tv-remediation-2026-09-09')
const ledgerFile = argValue(argv, '--ledger', path.join(root, 'remediation-ledger-draft-v2.json'))
const reportFile = argValue(argv, '--report', path.join(root, 'fresh-tv-independent-report.json'))
const progressDir = argValue(argv, '--progress', 'D:/Projekty/Shiru-benchmark-tv-2026-09-09/.local/downloads/tv-mal-remediation')
const outFile = argValue(argv, '--out', path.join(root, 'remediation-ledger-final-tv-v2.json'))

if (!fs.existsSync(ledgerFile)) throw new Error(`missing ledger: ${ledgerFile}`)
if (!fs.existsSync(reportFile)) throw new Error(`missing fresh report: ${reportFile}`)

const ledger = readJson(ledgerFile)
const report = readJson(reportFile)
const reportSha256 = sha256File(reportFile)
const libraryFile = argValue(argv, '--library', path.join(progressDir, 'library-all.json'))
validateScope(report, readJson(libraryFile), sha256File(libraryFile))
const outCsv = outFile.replace(/\.json$/i, '.csv')
if (outCsv === outFile || fs.existsSync(outFile) || fs.existsSync(outCsv)) throw new Error('output must be new JSON and CSV paths')
const rows = Array.isArray(ledger.rows) ? ledger.rows : []
const reportRows = Array.isArray(report.rows) ? report.rows : []
if (ledger.diagnosticOnly !== true || ledger.finalResolved !== false) {
  throw new Error('input ledger is not the immutable unresolved v2 draft')
}
const ledgerIds = new Set()
for (const row of rows) {
  const id = Number(row.id)
  if (!Number.isSafeInteger(id) || id <= 0 || ledgerIds.has(id)) throw new Error(`duplicate/invalid ledger id: ${row.id}`)
  ledgerIds.add(id)
}

const byId = new Map()
for (const row of reportRows) {
  const id = Number(row.id)
  if (!Number.isSafeInteger(id) || id <= 0 || byId.has(id)) throw new Error(`duplicate/invalid fresh report id: ${row.id}`)
  byId.set(id, row)
}

for (const row of rows) {
  if (row.format !== 'TV' || !byId.has(Number(row.id))) throw new Error(`ledger row outside exact TV report: ${row.id}`)
}

const statuses = { verified: 0, excluded: 0, no_selection: 0, unproven: 0, missing: 0 }
const finalRows = rows.map((row) => {
  const id = Number(row.id)
  const fresh = byId.get(id) || null
  const integrityIssues = integrityIssuesForRow(report.integrity, id)
  const status = freshStatus(fresh, integrityIssues)
  statuses[status] = (statuses[status] || 0) + 1
  let probe = null
  const probeFile = path.join(progressDir, `probe-${id}.json`)
  if (fs.existsSync(probeFile)) {
    try { probe = readJson(probeFile) } catch { /* report integrity already decides publishability */ }
  }
  const evidence = selectedEvidence(probe)
  const resolved = status === 'verified'
  return {
    ...row,
    freshIntegration: {
      status,
      finalResolved: resolved,
      independentVerdict: fresh?.independentVerdict || null,
      reportCounts: fresh?.counts || null,
      reportIssues: fresh?.issues || [],
      integrityIssues,
      probeStatus: probe?.status || null,
      probeSha256: fs.existsSync(probeFile) ? sha256File(probeFile) : null,
      selectedEvidence: evidence,
      reportSource: reportFile,
      reportSha256
    },
    finalResolved: resolved,
    finalDisposition: resolved ? 'fresh_live_verified' : row.primaryDisposition,
    finalReason: resolved
      ? 'Fresh independent report verified the exact selected torrent, file index and live availability.'
      : `Fresh report status=${status}; offline disposition retained pending stronger evidence.`
  }
})

const output = {
  version: 'tv-remediation-ledger-final-tv-v2',
  generatedAt: new Date().toISOString(),
  diagnosticOnly: false,
  draft: false,
  inputs: {
    ledger: { file: ledgerFile, sha256: sha256File(ledgerFile) },
    freshReport: { file: reportFile, sha256: reportSha256 },
    progressDir,
    sourceLibrarySha256: report.library.sha256
  },
  freshIntegration: 'joined',
  finalResolved: allResolved(finalRows),
  reportReadiness: { strictReady: report.strictReady === true, frozenEvidenceReady: report.frozenEvidenceReady === true },
  scope: 'original_unsuccessful_tv_ledger_rows_only',
  limitations: [
    'Only rows independently reported as verified with clean integrity issues and measured positive availability become finalResolved.',
    'Missing, deferred, unproven, excluded, and no-selection rows retain their offline primary disposition and remain open.',
    'A fresh live certificate is evidence for this run and does not retroactively change the immutable historical benchmark.'
  ],
  counts: { inputRows: rows.length, freshReportRows: reportRows.length, ...statuses },
  rows: finalRows
}

writeJson(outFile, output)
const headers = ['id', 'title', 'baselineOutcome', 'primaryDisposition', 'finalDisposition', 'finalResolved', 'freshStatus', 'freshIndependentVerdict', 'freshSelectedHash', 'freshSelectedIndexes', 'freshReportIssues']
const lines = [headers.join(',')]
for (const row of finalRows) {
  const f = row.freshIntegration
  lines.push([
    row.id, row.title, row.baselineOutcome, row.primaryDisposition, row.finalDisposition, row.finalResolved,
    f.status, f.independentVerdict, f.selectedEvidence?.infoHash || '',
    (f.selectedEvidence?.selectedFileIndexes || []).join('|'), (f.reportIssues || []).join('|')
  ].map(csvCell).join(','))
}
fs.writeFileSync(outCsv, lines.join('\n') + '\n')

console.log(JSON.stringify({
  out: outFile,
  outSha256: sha256File(outFile),
  csv: outCsv,
  counts: output.counts,
  finalResolved: output.finalResolved
}, null, 2))

}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main()
