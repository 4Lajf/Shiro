#!/usr/bin/env node
/**
 * Inputs and outputs of a frozen-library certified targeted run
 * (scripts/run-certified-targets.ps1; docs/benchmark-completion-plan.md, "Live targeted run").
 *
 *   promotable-ids   --ledger <parent ledger> --library <frozen library-all.json> --out <ids.json>
 *       Every ledger row the targeted reconcile may promote: queue faulty_match_verification
 *       (unproven + no_selection) plus the saved pending rows (preserve_saved_pass), mapped to
 *       their AniList IDs through the frozen library. Holdout IDs are deliberately INCLUDED:
 *       a live run measures, it does not tune. Retained proofs (preserve_verified) are left
 *       out: as controls, one that fails to re-verify would abort the whole reconcile.
 *
 *   reconcile-config --workspace <pinned worktree> --ledger <parent ledger> --library <lib>
 *                    --ids <ids.json> --run <progress dir> --report <report.json> --prefix <path prefix>
 *       Writes <prefix>-scope.json, <prefix>-READY.json and <prefix>-reconcile.json for
 *       scripts/benchmark-targeted-ledger-reconcile.mjs. The new ledger and summary are named
 *       <prefix>-ledger.json and <prefix>-ledger-summary.json; the reconcile refuses to
 *       overwrite them. Every target must be promotable in the parent ledger.
 *
 *       With --check 1 it validates and prints, writing nothing.
 *
 *   check-ids --library <lib> --ids <ids.json>
 *       The runner's --certified-probe-ids validation (IDs in the library, full 10,000 universe).
 *
 *   headline --report <report.json>
 *       The binary PASS / NOT PASS headline of a strict report, then its strict certification.
 *
 * Files are written as ASCII JSON (no BOM) and never overwritten.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseJsonBytes, readTargetedScope } from './benchmark-targeted-scope.mjs'
import { formatHeadline, rowsVerdictHeadline } from './benchmark-verdict.mjs'

export const FROZEN_LIBRARY_SHA256 = '6bf041733d45bb7b349ff3f81e6255e1ef436a9d77aeeae1756f394b1984f9a4'
export const PROMOTABLE_QUEUES = Object.freeze(['faulty_match_verification', 'preserve_saved_pass'])

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const readJson = file => parseJsonBytes(fs.readFileSync(file))

function writeNewJson (file, value) {
  if (fs.existsSync(file)) throw new Error(`output already exists: ${file}`)
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true })
  // JSON.stringify leaves non-ASCII as is; escape each UTF-16 unit so the file is pure ASCII
  // (a path with non-ASCII characters then reads the same under any code page).
  const json = JSON.stringify(value, null, 2)
  const backslash = String.fromCharCode(92)
  let text = ''
  for (let index = 0; index < json.length; index++) {
    const code = json.charCodeAt(index)
    text += code < 0x80 ? json[index] : `${backslash}u${code.toString(16).padStart(4, '0')}`
  }
  fs.writeFileSync(file, text + '\n', { flag: 'wx' })
}

/** True when the parent ledger lets the reconcile promote this row. */
export function promotableRow (row) {
  return PROMOTABLE_QUEUES.includes(row?.queue) && row?.status !== 'verified_retained_evidence'
}

/**
 * @param {{ rows: any[] }} ledger
 * @param {{ entries: any[] }} library
 * @returns {{ ids: number[], byQueue: Record<string, number> }}
 */
export function promotableIds (ledger, library) {
  if (!Array.isArray(ledger?.rows) || ledger.rows.length !== 10000) throw new Error('parent ledger must hold the 10,000-row MAL universe')
  if (!Array.isArray(library?.entries)) throw new Error('library has no entries')
  const anilistByMal = new Map(library.entries.map(entry => [entry.idMal, entry.id]))
  const ids = []
  const byQueue = {}
  for (const row of ledger.rows) {
    if (!promotableRow(row)) continue
    const mapped = anilistByMal.get(row.malId)
    // A promotable row is a mapped row; the reconcile checks the same join.
    if (!Number.isSafeInteger(row.anilistId) || row.anilistId !== mapped) throw new Error(`ledger/library mapping mismatch: MAL ${row.malId}`)
    ids.push(row.anilistId)
    const key = `${row.queue}/${row.status}`
    byQueue[key] = (byQueue[key] || 0) + 1
  }
  if (new Set(ids).size !== ids.length) throw new Error('duplicate AniList IDs among promotable rows')
  return { ids: ids.sort((a, b) => a - b), byQueue }
}

/** Scope, READY receipt and reconcile config for one targeted run. */
export function reconcileConfig ({ parentLedgerBytes, ids, workspace, gitHead, ledgerPath, libraryPath, idsPath, runDir, reportPath, prefix }) {
  const parent = parseJsonBytes(parentLedgerBytes)
  const byAnilist = new Map(parent.rows.map(row => [row.anilistId, row]))
  const blocked = ids.filter(id => !promotableRow(byAnilist.get(id)))
  if (blocked.length) {
    throw new Error(`not promotable in the parent ledger (a retained control or unmapped row aborts the reconcile): ${blocked.slice(0, 20).join(', ')}${blocked.length > 20 ? ` (+${blocked.length - 20} more)` : ''}`)
  }
  if (!/^[a-f0-9]{40}$/.test(gitHead)) throw new Error('workspace head is not a commit')
  const scope = { version: `${path.basename(prefix)}-scope`, diagnosticOnly: true,
    parentLedgerSha256: sha(parentLedgerBytes), ids, frozenSourceHead: gitHead }
  const ready = { workspace, gitHead }
  const config = { mode: 'selection_promotion', parentLedger: ledgerPath, report: reportPath, library: libraryPath,
    ids: idsPath, scope: `${prefix}-scope.json`, sourceReady: `${prefix}-READY.json`,
    allowedQueues: [...PROMOTABLE_QUEUES], reportProbeDir: runDir,
    output: `${prefix}-ledger.json`, summaryOutput: `${prefix}-ledger-summary.json` }
  return { scope, ready, config }
}

/** Binary headline lines for a strict report. */
export function reportHeadlineLines (report) {
  if (!Array.isArray(report?.rows)) throw new Error('report has no rows')
  return [...formatHeadline(rowsVerdictHeadline(report.rows)), '',
    `strict certification: ${report.strictReady ? 'READY' : 'NOT READY'}`]
}

function gitClean (workspace) {
  const git = args => execFileSync('git', ['-C', workspace, ...args], { encoding: 'utf8' }).trim()
  if (git(['status', '--porcelain'])) throw new Error(`workspace is not clean: ${workspace}`)
  return git(['rev-parse', 'HEAD'])
}

function parseArgs (argv) {
  const out = { command: argv[0] }
  for (let i = 1; i < argv.length; i += 2) {
    const key = argv[i]
    if (!key?.startsWith('--') || argv[i + 1] == null) throw new Error(`bad argument: ${key}`)
    out[key.slice(2)] = argv[i + 1]
  }
  return out
}

function main (argv) {
  const args = parseArgs(argv)
  const need = (...keys) => { for (const key of keys) if (!args[key]) throw new Error(`missing --${key}`) }
  if (args.command === 'promotable-ids') {
    need('ledger', 'library', 'out')
    const libraryBytes = fs.readFileSync(args.library)
    if (sha(libraryBytes) !== FROZEN_LIBRARY_SHA256) throw new Error(`library is not the frozen ${FROZEN_LIBRARY_SHA256.slice(0, 12)}... library`)
    const { ids, byQueue } = promotableIds(readJson(args.ledger), parseJsonBytes(libraryBytes))
    writeNewJson(args.out, ids)
    console.log(JSON.stringify({ ids: ids.length, byQueue, out: path.resolve(args.out), holdoutIncluded: true }))
  } else if (args.command === 'reconcile-config') {
    need('workspace', 'ledger', 'library', 'ids', 'run', 'report', 'prefix')
    const workspace = path.resolve(args.workspace)
    const prefix = path.resolve(args.prefix)
    const ids = readJson(args.ids)
    const { scope, ready, config } = reconcileConfig({ parentLedgerBytes: fs.readFileSync(args.ledger), ids,
      workspace, gitHead: gitClean(workspace), ledgerPath: path.resolve(args.ledger), libraryPath: path.resolve(args.library),
      idsPath: path.resolve(args.ids), runDir: path.resolve(args.run), reportPath: path.resolve(args.report), prefix })
    for (const file of [config.scope, config.sourceReady, `${prefix}-reconcile.json`]) {
      if (fs.existsSync(file)) throw new Error(`output already exists: ${file}`)
    }
    if (args.check === '1') {
      console.log(JSON.stringify({ check: 'ok', reconcile: `${prefix}-reconcile.json`, ids: ids.length, gitHead: ready.gitHead }))
      return
    }
    writeNewJson(config.scope, scope)
    writeNewJson(config.sourceReady, ready)
    writeNewJson(`${prefix}-reconcile.json`, config)
    console.log(JSON.stringify({ reconcile: `${prefix}-reconcile.json`, ids: ids.length, gitHead: ready.gitHead }))
  } else if (args.command === 'check-ids') {
    // The runner's own --certified-probe-ids validation, run before a window is opened.
    need('library', 'ids')
    const scope = readTargetedScope(path.resolve(args.ids), path.resolve(args.library), readJson(args.library))
    console.log(JSON.stringify({ ids: scope.count, idsSha256: scope.idsSha256, idsFileSha256: scope.idsFileSha256 }))
  } else if (args.command === 'headline') {
    need('report')
    for (const line of reportHeadlineLines(readJson(args.report))) console.log(line)
  } else {
    throw new Error('usage: benchmark-certified-targets.mjs promotable-ids|reconcile-config|headline --key value ...')
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)) } catch (error) {
    console.error(`benchmark-certified-targets: ${error.message}`)
    process.exitCode = 1
  }
}
