/**
 * Read-only binary headline for any reconciled benchmark ledger.
 *
 *   PASS / reachable, then UNREACHABLE by reason, then NOT PASS by reason.
 *
 * The ledger's single `excluded` status is split with the frozen library's mediaStatus
 * (unaired vs cancelled; MUSIC by format), so pass the library the ledger was built from:
 * a re-export is a different universe. Verdict rules live in scripts/benchmark-verdict.mjs
 * (`ledgerRowVerdict`); this script only joins, tallies and prints.
 *
 * A full_run ledger (`full-mal-full-run-v1`, from benchmark-targeted-ledger-reconcile.mjs
 * mode full_run) is judged by `fullRunLedgerRowVerdict` instead: PASS only for a row with
 * `currentSourceCertified`, so a historical proof the run did not repeat is NOT PASS. The
 * headline then also lists the run's promotions, regressions (by reason) and unchanged rows.
 *
 * Usage:
 *   node scripts/benchmark-ledger-headline.mjs --ledger <ledger.json> --library <library-all.json>
 *     [--json] [--out <new-file.json>]
 *
 * It never writes to the ledger or library. `--out` refuses to overwrite an existing file.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  addVerdict,
  emptyVerdictTally,
  formatHeadline,
  fullRunLedgerRowVerdict,
  ledgerRowVerdict,
  verdictHeadline,
  FULL_RUN_LEDGER_VERSION,
  STATE
} from './benchmark-verdict.mjs'

export const LEDGER_HEADLINE_VERSION = 'benchmark-ledger-headline-v1'
const BANDS = [100, 1000, 3000, 10000]

/**
 * @param {{ version?: string, rows: any[] }} ledger
 * @param {{ entries?: any[] } | null} library
 */
export function ledgerHeadline (ledger, library) {
  if (!Array.isArray(ledger?.rows)) throw new Error('ledger_rows_missing')
  const byAnilist = new Map()
  for (const entry of Array.isArray(library?.entries) ? library.entries : []) {
    if (Number.isSafeInteger(Number(entry?.id))) byAnilist.set(Number(entry.id), entry)
  }
  const overall = emptyVerdictTally()
  const bands = BANDS.map(to => ({ to, tally: emptyVerdictTally() }))
  const releasing = { PASS: 0, NOT_PASS: 0 }
  let missingLibraryRows = 0
  let retainedPass = 0
  const fullRun = ledger.version === FULL_RUN_LEDGER_VERSION
  const changes = { promotion: 0, regression: 0, unchanged: 0, unreachable: 0, now_reachable: 0, missing: 0 }
  const regressionReasons = {}
  // lost_evidence: the row had what the run now asks for and lost it. stricter_bar: a retained
  // proof that never had a runtime-mapping proof and fails now only for want of one.
  const regressionKinds = { lost_evidence: 0, stricter_bar: 0 }
  let currentSourcePass = 0
  for (const row of ledger.rows) {
    const anilistId = Number(row?.anilistId)
    const entry = Number.isSafeInteger(anilistId) ? byAnilist.get(anilistId) || null : null
    if (row?.anilistId != null && !entry) missingLibraryRows++
    const verdict = fullRun ? fullRunLedgerRowVerdict(row) : ledgerRowVerdict(row, entry)
    addVerdict(overall, verdict)
    if (verdict.state === STATE.PASS && verdict.reason === 'verified_retained_evidence') retainedPass++
    if (verdict.state === STATE.PASS && verdict.reason === 'current_source_certified') currentSourcePass++
    if (fullRun) {
      const change = Object.hasOwn(changes, row?.fullRunChange) ? row.fullRunChange : 'missing'
      changes[change]++
      if (change === 'regression') {
        const reason = row?.fullRunRegression?.reason || verdict.reason || 'unknown'
        regressionReasons[reason] = (regressionReasons[reason] || 0) + 1
        regressionKinds[row?.fullRunRegression?.kind === 'stricter_bar' ? 'stricter_bar' : 'lost_evidence']++
      }
    }
    const rank = Number(row?.rank)
    for (const band of bands) if (Number.isFinite(rank) && rank <= band.to) addVerdict(band.tally, verdict)
    if (String(entry?.mediaStatus || '').toUpperCase() === 'RELEASING' && Object.hasOwn(releasing, verdict.state)) {
      releasing[verdict.state]++
    }
  }
  const headline = verdictHeadline(overall)
  return {
    version: LEDGER_HEADLINE_VERSION,
    ledgerVersion: ledger.version || null,
    rows: ledger.rows.length,
    missingLibraryRows,
    retainedPass,
    currentSourcePass,
    fullRun: fullRun ? { changes, regressionReasons, regressionKinds } : null,
    releasingReachable: releasing,
    headline,
    bands: bands.map(({ to, tally }) => {
      const h = verdictHeadline(tally)
      return { top: to, pass: h.pass, reachable: h.reachable, pct: h.pct, unreachable: h.unreachableTotal, notPass: h.notPass }
    })
  }
}

export function formatLedgerHeadline (result) {
  const passNote = result.fullRun
    ? 'full run: PASS only for current-source certified rows'
    : result.retainedPass && result.retainedPass === result.headline.pass
      ? 'all PASS rows are retained historical proofs'
      : result.retainedPass ? `${result.retainedPass} of them retained historical proofs` : ''
  const lines = formatHeadline(result.headline, { passNote })
  if (result.fullRun) {
    const { changes, regressionReasons, regressionKinds } = result.fullRun
    const stricter = regressionKinds.stricter_bar
      ? ` (${regressionKinds.stricter_bar} of them only by the runtime-mapping bar their old proof never met)` : ''
    lines.push('', `Full run against the parent ledger: ${changes.promotion} promoted, ${changes.regression} regressed${stricter}, ` +
      `${changes.unchanged} unchanged, ${changes.unreachable} unreachable, ${changes.now_reachable} now reachable` +
      `${changes.missing ? `, ${changes.missing} WITHOUT a full-run result` : ''}`)
    for (const [reason, n] of Object.entries(regressionReasons).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
      lines.push(`  regressed ${String(n).padStart(6)}  ${reason}`)
    }
  }
  lines.push('', 'By MAL rank (PASS / reachable)')
  for (const band of result.bands) {
    lines.push(`  top ${String(band.top).padEnd(6)} ${String(band.pass).padStart(5)} / ${String(band.reachable).padEnd(5)} ` +
      `${band.pct == null ? 'N/A' : band.pct.toFixed(2) + '%'}   unreachable ${band.unreachable}`)
  }
  lines.push('', `RELEASING entries count as reachable: ${result.releasingReachable.PASS} PASS, ${result.releasingReachable.NOT_PASS} NOT PASS`)
  if (result.missingLibraryRows) lines.push(`WARNING: ${result.missingLibraryRows} mapped ledger rows have no library entry (wrong library?)`)
  return lines
}

function parseArgs (argv) {
  const out = { ledger: '', library: '', json: false, out: '' }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const value = () => {
      if (i + 1 >= argv.length) throw new Error(`${arg} requires a value`)
      return argv[++i]
    }
    if (arg === '--ledger') out.ledger = path.resolve(value())
    else if (arg === '--library') out.library = path.resolve(value())
    else if (arg === '--out') out.out = path.resolve(value())
    else if (arg === '--json') out.json = true
    else throw new Error(`unknown argument ${arg}`)
  }
  if (!out.ledger || !out.library) throw new Error('Required: --ledger <ledger.json> --library <library-all.json>')
  return out
}

function main () {
  const args = parseArgs(process.argv.slice(2))
  const ledgerBytes = fs.readFileSync(args.ledger)
  const libraryBytes = fs.readFileSync(args.library)
  const sha = bytes => createHash('sha256').update(bytes).digest('hex')
  const result = {
    ...ledgerHeadline(JSON.parse(ledgerBytes), JSON.parse(libraryBytes)),
    ledger: { path: args.ledger, sha256: sha(ledgerBytes) },
    library: { path: args.library, sha256: sha(libraryBytes) }
  }
  if (args.out) {
    fs.writeFileSync(args.out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' })
  }
  if (args.json) {
    console.log(JSON.stringify(result, null, 2))
    return
  }
  console.log(`ledger   ${result.ledgerVersion || 'unversioned'} · ${result.rows} rows · sha256 ${result.ledger.sha256.slice(0, 16)}`)
  console.log(`library  sha256 ${result.library.sha256.slice(0, 16)}`)
  console.log('')
  for (const line of formatLedgerHeadline(result)) console.log(line)
}

function launchedDirectly () {
  if (!process.argv[1]) return false
  try {
    const invoked = fs.realpathSync(path.resolve(process.argv[1]))
    const self = fs.realpathSync(fileURLToPath(import.meta.url))
    return process.platform === 'win32' ? invoked.toLowerCase() === self.toLowerCase() : invoked === self
  } catch {
    return false
  }
}
if (launchedDirectly()) main()
