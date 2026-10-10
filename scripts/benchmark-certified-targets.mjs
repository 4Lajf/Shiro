#!/usr/bin/env node
/**
 * Inputs and outputs of a frozen-library certified targeted run
 * (scripts/run-certified-targets.ps1; docs/benchmark-completion-plan.md, "Live targeted run"
 * and "Full live run").
 *
 *   promotable-ids   --ledger <parent ledger> --library <frozen library-all.json> --out <ids.json>
 *       Every ledger row the targeted reconcile may promote: queue faulty_match_verification
 *       (unproven + no_selection) plus the saved pending rows (preserve_saved_pass), mapped to
 *       their AniList IDs through the frozen library. Holdout IDs are deliberately INCLUDED:
 *       a live run measures, it does not tune. Retained proofs (preserve_verified) are left
 *       out: as controls, one that fails to re-verify would abort the whole reconcile.
 *
 *   full-ids --library <frozen library-all.json> --out <ids.json> [--check 1] [--sha256 <library hash>]
 *       The full-run scope: every mapped library entry (9,655 on the frozen library), as sorted
 *       AniList IDs. Holdout IDs are included; a full run measures, it does not tune. The
 *       runner's --certified-probe-ids takes this list like any other targeted scope, so the
 *       strict report carries run.targetedScope and the full_run reconcile can consume it
 *       (a --probe-all report has no targeted scope and no path into a ledger).
 *       With --check 1 it validates and prints, writing nothing.
 *
 *   reconcile-config --workspace <pinned worktree> --ledger <parent ledger> --library <lib>
 *                    --ids <ids.json> --run <progress dir> --report <report.json> --prefix <path prefix>
 *                    [--mode selection_promotion|full_run]
 *       Writes <prefix>-scope.json, <prefix>-READY.json and <prefix>-reconcile.json for
 *       scripts/benchmark-targeted-ledger-reconcile.mjs. The new ledger and summary are named
 *       <prefix>-ledger.json and <prefix>-ledger-summary.json; the reconcile refuses to
 *       overwrite them. In selection_promotion (the default) every target must be promotable
 *       in the parent ledger; in full_run the targets must be exactly the parent's mapped rows.
 *
 *       With --check 1 it validates and prints, writing nothing.
 *
 *   check-ids --library <lib> --ids <ids.json> [--full 1]
 *       The runner's --certified-probe-ids validation (IDs in the library, full 10,000 universe).
 *       With --full 1 the list must also be every mapped library entry.
 *
 *   headline --report <report.json>
 *       The binary PASS / NOT PASS headline of a strict report, then its strict certification.
 *
 *   status --progress <progress dir> [--ids <ids.json>] [--log <probe.log>]
 *       Read-only monitor of a running or interrupted run: probe checkpoints written, the live
 *       PASS / reachable headline from the probe log's RESULT lines (latest line per ID), the
 *       last pass marker, and a rate/ETA from checkpoint times. It takes no lock and writes
 *       nothing, so it is safe while the run window is working.
 *
 * Files are written as ASCII JSON (no BOM) and never overwritten.
 */
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseJsonBytes, readTargetedScope } from './benchmark-targeted-scope.mjs'
import { FULL_RUN_LEDGER_VERSION, addVerdict, emptyVerdictTally, formatHeadline, parseResultLine, rowsVerdictHeadline, verdictHeadline } from './benchmark-verdict.mjs'

export const FROZEN_LIBRARY_SHA256 = '6bf041733d45bb7b349ff3f81e6255e1ef436a9d77aeeae1756f394b1984f9a4'
export const PROMOTABLE_QUEUES = Object.freeze(['faulty_match_verification', 'preserve_saved_pass'])
export const RECONCILE_MODES = Object.freeze(['selection_promotion', 'full_run'])

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const readJson = file => parseJsonBytes(fs.readFileSync(file))
const listSample = ids => `${ids.slice(0, 20).join(', ')}${ids.length > 20 ? ` (+${ids.length - 20} more)` : ''}`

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

// A full_run ledger judges PASS by current-source certification; a targeted reconcile over it
// would rewrite its version and silently judge every untouched row by the historical rules.
const FULL_RUN_PARENT_ONLY = `a full_run ledger (${FULL_RUN_LEDGER_VERSION}) is the parent only of another full run (-Scope full)`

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
  if (ledger.version === FULL_RUN_LEDGER_VERSION) throw new Error(FULL_RUN_PARENT_ONLY)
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

/**
 * The full-run scope: every mapped entry of a full 10,000-row MAL library, sorted the way the
 * runner canonicalises a targeted scope.
 * @param {{ entries: any[], malRanking?: any }} library
 * @returns {number[]}
 */
export function fullCatalogIds (library) {
  if (!Array.isArray(library?.entries) || !library.entries.length) throw new Error('library has no entries')
  if (library.malRanking?.requestedLimit !== 10000 || library.malRanking?.sourceRows?.length !== 10000) {
    throw new Error('full scope requires the full 10,000-row MAL universe')
  }
  const ids = library.entries.map(entry => entry?.id)
  if (ids.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error('library entry without a valid AniList ID')
  if (new Set(ids).size !== ids.length) throw new Error('duplicate AniList IDs in the library')
  return ids.slice().sort((a, b) => a - b)
}

/** True when `ids` is exactly the full-run scope of `library` (in any order). */
export function isFullCatalogScope (ids, library) {
  const full = fullCatalogIds(library)
  if (!Array.isArray(ids) || ids.length !== full.length) return false
  const sorted = ids.slice().sort((a, b) => a - b)
  return sorted.every((id, index) => id === full[index])
}

/** Scope, READY receipt and reconcile config for one targeted or full run. */
export function reconcileConfig ({ parentLedgerBytes, ids, workspace, gitHead, ledgerPath, libraryPath, idsPath, runDir, reportPath, prefix, mode = 'selection_promotion' }) {
  if (!RECONCILE_MODES.includes(mode)) throw new Error(`unknown reconcile mode: ${mode}`)
  const parent = parseJsonBytes(parentLedgerBytes)
  if (!Array.isArray(parent?.rows) || parent.rows.length !== 10000) throw new Error('parent ledger must hold the 10,000-row MAL universe')
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) throw new Error('target IDs must be a non-empty list without duplicates')
  const byAnilist = new Map(parent.rows.filter(row => row.anilistId != null).map(row => [row.anilistId, row]))
  if (mode === 'full_run') {
    // Every mapped row is re-measured: no controls to abort on and nothing carried over
    // without fresh evidence, so the scope must be the whole mapped catalog.
    const wanted = new Set(ids)
    const missing = [...byAnilist.keys()].filter(id => !wanted.has(id))
    const extra = ids.filter(id => !byAnilist.has(id))
    if (missing.length || extra.length) {
      throw new Error(`full_run scope must be every mapped parent row: ${missing.length} missing` +
        `${missing.length ? ` (${listSample(missing)})` : ''}, ${extra.length} not mapped${extra.length ? ` (${listSample(extra)})` : ''}`)
    }
  } else {
    if (parent.version === FULL_RUN_LEDGER_VERSION) throw new Error(FULL_RUN_PARENT_ONLY)
    const blocked = ids.filter(id => !promotableRow(byAnilist.get(id)))
    if (blocked.length) {
      throw new Error(`not promotable in the parent ledger (a retained control or unmapped row aborts the reconcile): ${listSample(blocked)}`)
    }
  }
  if (!/^[a-f0-9]{40}$/.test(gitHead)) throw new Error('workspace head is not a commit')
  const scope = { version: `${path.basename(prefix)}-scope`, diagnosticOnly: true,
    parentLedgerSha256: sha(parentLedgerBytes), ids, frozenSourceHead: gitHead }
  const ready = { workspace, gitHead }
  const config = { mode, parentLedger: ledgerPath, report: reportPath, library: libraryPath,
    ids: idsPath, scope: `${prefix}-scope.json`, sourceReady: `${prefix}-READY.json`,
    ...(mode === 'selection_promotion' ? { allowedQueues: [...PROMOTABLE_QUEUES] } : {}),
    reportProbeDir: runDir, output: `${prefix}-ledger.json`, summaryOutput: `${prefix}-ledger-summary.json` }
  return { scope, ready, config }
}

/** Binary headline lines for a strict report. */
export function reportHeadlineLines (report) {
  if (!Array.isArray(report?.rows)) throw new Error('report has no rows')
  return [...formatHeadline(rowsVerdictHeadline(report.rows)), '',
    `strict certification: ${report.strictReady ? 'READY' : 'NOT READY'}`]
}

const PASS_MARKER = /^=== probe pass (\d+)\/(\d+) (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d) ===$/

/**
 * Read-only progress of a run: checkpoint files, the latest RESULT line per ID in the probe
 * log, and a rate from checkpoint modification times. Never takes the run lock.
 * @param {{ progress: string, ids?: number[] | null, logPath?: string | null, now?: number }} options
 */
export async function runStatus ({ progress, ids = null, logPath = null, now = Date.now() }) {
  const dir = path.resolve(progress)
  if (!fs.existsSync(dir)) throw new Error(`progress directory missing: ${dir}`)
  const wanted = Array.isArray(ids) ? new Set(ids) : null
  const times = []
  let outside = 0
  for (const name of fs.readdirSync(dir)) {
    const match = /^probe-(\d+)\.json$/.exec(name)
    if (!match) continue
    if (wanted && !wanted.has(Number(match[1]))) { outside++; continue }
    times.push(fs.statSync(path.join(dir, name)).mtimeMs)
  }
  times.sort((a, b) => a - b)
  const verdicts = new Map()
  let lastPass = null
  let complete = 0
  const log = logPath || `${dir}-probe.log`
  if (fs.existsSync(log)) {
    const lines = readline.createInterface({ input: fs.createReadStream(log, { encoding: 'utf8' }), crlfDelay: Infinity })
    for await (const line of lines) {
      const verdict = parseResultLine(line)
      if (verdict) { verdicts.set(verdict.id, verdict); continue }
      const marker = PASS_MARKER.exec(line.trim())
      if (marker) lastPass = { pass: Number(marker[1]), of: Number(marker[2]), startedAt: marker[3] }
      else if (/^Probe complete\b/.test(line.trim())) complete++
    }
  }
  const tally = emptyVerdictTally()
  for (const verdict of verdicts.values()) {
    if (!wanted || wanted.has(verdict.id)) addVerdict(tally, verdict)
  }
  const total = wanted ? wanted.size : null
  const done = times.length
  // Rate over the last 200 checkpoints: a resume after a long pause must not dilute it.
  const window = times.slice(-200)
  const secondsPerRow = window.length > 1 ? (window.at(-1) - window[0]) / 1000 / (window.length - 1) : null
  const remaining = total == null ? null : Math.max(0, total - done)
  const exitFile = `${dir}-probe.exit`
  return {
    progress: dir,
    checkpoints: done,
    total,
    remaining,
    outsideScope: outside,
    lastCheckpointAgeSec: done ? Math.round((now - times.at(-1)) / 1000) : null,
    secondsPerRow: secondsPerRow == null ? null : Number(secondsPerRow.toFixed(2)),
    etaHours: secondsPerRow == null || remaining == null ? null : Number((remaining * secondsPerRow / 3600).toFixed(1)),
    lastPass,
    probeCompleteLines: complete,
    probeExit: fs.existsSync(exitFile) ? fs.readFileSync(exitFile, 'utf8').trim() : null,
    reportWritten: fs.existsSync(`${dir}-report.json`),
    headline: verdictHeadline(tally)
  }
}

export function formatStatus (status) {
  const lines = [
    `progress    ${status.progress}`,
    `checkpoints ${status.checkpoints}${status.total == null ? '' : ` / ${status.total} (${status.remaining} remaining)`}` +
      `${status.outsideScope ? `; ${status.outsideScope} outside the scope (wrong directory?)` : ''}`,
    `rate        ${status.secondsPerRow == null ? 'n/a' : `${status.secondsPerRow} s/row over the last checkpoints`}` +
      `${status.etaHours == null ? '' : `; ETA ${status.etaHours} h of probing`}` +
      `${status.lastCheckpointAgeSec == null ? '' : `; last checkpoint ${status.lastCheckpointAgeSec} s ago`}`,
    `pass        ${status.lastPass ? `${status.lastPass.pass}/${status.lastPass.of} started ${status.lastPass.startedAt}` : 'no pass marker in the log'}` +
      `${status.probeExit == null ? '' : `; probe exit ${status.probeExit}`}${status.reportWritten ? '; report written' : ''}`,
    '',
    ...formatHeadline(status.headline, { compact: true, passNote: 'live log, provisional; the strict report decides' })
  ]
  return lines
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

function readFrozenLibrary (file, expectedSha256 = FROZEN_LIBRARY_SHA256) {
  if (!/^[a-f0-9]{64}$/.test(expectedSha256)) throw new Error('--sha256 must be a lowercase SHA-256')
  const libraryBytes = fs.readFileSync(file)
  if (sha(libraryBytes) !== expectedSha256) throw new Error(`library is not the frozen ${expectedSha256.slice(0, 12)}... library`)
  return parseJsonBytes(libraryBytes)
}

async function main (argv) {
  const args = parseArgs(argv)
  const need = (...keys) => { for (const key of keys) if (!args[key]) throw new Error(`missing --${key}`) }
  if (args.command === 'promotable-ids') {
    need('ledger', 'library', 'out')
    const { ids, byQueue } = promotableIds(readJson(args.ledger), readFrozenLibrary(args.library))
    writeNewJson(args.out, ids)
    console.log(JSON.stringify({ ids: ids.length, byQueue, out: path.resolve(args.out), holdoutIncluded: true }))
  } else if (args.command === 'full-ids') {
    need('library', 'out')
    // --sha256 exists for the launcher's -LibrarySha256 (a new freeze); it defaults to the frozen one.
    const ids = fullCatalogIds(readFrozenLibrary(args.library, args.sha256 || FROZEN_LIBRARY_SHA256))
    if (fs.existsSync(args.out)) throw new Error(`output already exists: ${path.resolve(args.out)}`)
    if (args.check !== '1') writeNewJson(args.out, ids)
    console.log(JSON.stringify({ ids: ids.length, idsSha256: sha(JSON.stringify(ids)), out: path.resolve(args.out),
      written: args.check !== '1', holdoutIncluded: true }))
  } else if (args.command === 'reconcile-config') {
    need('workspace', 'ledger', 'library', 'ids', 'run', 'report', 'prefix')
    const workspace = path.resolve(args.workspace)
    const prefix = path.resolve(args.prefix)
    const ids = readJson(args.ids)
    const { scope, ready, config } = reconcileConfig({ parentLedgerBytes: fs.readFileSync(args.ledger), ids,
      workspace, gitHead: gitClean(workspace), ledgerPath: path.resolve(args.ledger), libraryPath: path.resolve(args.library),
      idsPath: path.resolve(args.ids), runDir: path.resolve(args.run), reportPath: path.resolve(args.report), prefix,
      mode: args.mode || 'selection_promotion' })
    for (const file of [config.scope, config.sourceReady, `${prefix}-reconcile.json`]) {
      if (fs.existsSync(file)) throw new Error(`output already exists: ${file}`)
    }
    if (args.check === '1') {
      console.log(JSON.stringify({ check: 'ok', mode: config.mode, reconcile: `${prefix}-reconcile.json`, ids: ids.length, gitHead: ready.gitHead }))
      return
    }
    writeNewJson(config.scope, scope)
    writeNewJson(config.sourceReady, ready)
    writeNewJson(`${prefix}-reconcile.json`, config)
    console.log(JSON.stringify({ reconcile: `${prefix}-reconcile.json`, mode: config.mode, ids: ids.length, gitHead: ready.gitHead }))
  } else if (args.command === 'check-ids') {
    // The runner's own --certified-probe-ids validation, run before a window is opened.
    need('library', 'ids')
    const library = readJson(args.library)
    const scope = readTargetedScope(path.resolve(args.ids), path.resolve(args.library), library)
    const full = isFullCatalogScope(scope.ids, library)
    if (args.full === '1' && !full) throw new Error(`not the full-run scope: ${scope.count} IDs, the library maps ${library.entries.length}`)
    console.log(JSON.stringify({ ids: scope.count, full, idsSha256: scope.idsSha256, idsFileSha256: scope.idsFileSha256 }))
  } else if (args.command === 'headline') {
    need('report')
    for (const line of reportHeadlineLines(readJson(args.report))) console.log(line)
  } else if (args.command === 'status') {
    need('progress')
    const status = await runStatus({ progress: args.progress, ids: args.ids ? readJson(args.ids) : null, logPath: args.log || null })
    if (args.json === '1') console.log(JSON.stringify(status, null, 2))
    else for (const line of formatStatus(status)) console.log(line)
  } else {
    throw new Error('usage: benchmark-certified-targets.mjs promotable-ids|full-ids|reconcile-config|check-ids|headline|status --key value ...')
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(`benchmark-certified-targets: ${error.message}`)
    process.exitCode = 1
  })
}
