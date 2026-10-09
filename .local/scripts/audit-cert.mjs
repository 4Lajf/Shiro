/**
 * Preliminary selected-torrent identity dashboard for a live strict run.
 *
 * The old progress window counted matcher hits as success. This one shows the binary
 * verdict (PASS / reachable, then unreachable and NOT PASS reasons) with the four gates as
 * diagnostics. Verdicts come from scripts/benchmark-verdict.mjs. The final strict report independently
 * replays the picker, resolver ordering, hash-bound raw torrent evidence, and selected
 * filename oracle. WebTorrent runtime placement is reported separately as a diagnostic;
 * it does not change picker certification. This headline is intentionally provisional,
 * not the public accuracy result.
 *
 * Usage:
 *   node .local/scripts/audit-cert.mjs --dir .local/downloads/mal-top-10000
 *   … --refresh 4
 *   … --once
 */
import fs from 'node:fs'
import path from 'node:path'
import { GATE_METRIC, addGateCounts, emptyGateCounts, gateVerdictOf, passHeadline } from './probe-gates.mjs'
import { GROUP_LABEL, NOT_PASS_GROUPS, verdictLabel } from '../../scripts/benchmark-verdict.mjs'

function parseArgs (argv) {
  const out = { dir: '', refresh: 4, once: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dir') out.dir = path.resolve(argv[++i] || '')
    else if (a === '--refresh') out.refresh = Math.max(1, Number(argv[++i]) || 4)
    else if (a === '--once') out.once = true
  }
  if (!out.dir) throw new Error('Required: --dir <corpusDir>')
  return out
}

const args = parseArgs(process.argv.slice(2))
const BANDS = [100, 1000, 3000, 10000]
const ansi = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  gray: '\x1b[90m'
}

function paint (color, s) {
  return `${ansi[color] || ''}${s}${ansi.reset}`
}

function bar (pct, width = 36) {
  const n = Math.max(0, Math.min(100, Number(pct) || 0))
  const filled = Math.round(width * n / 100)
  return '[' + '#'.repeat(filled) + '-'.repeat(width - filled) + ']'
}

function duration (sec) {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '--:--:--'
  const s = Math.round(sec)
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  const clock = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
  return d > 0 ? `${d}d ${clock}` : clock
}

function readJson (file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** @param {unknown} value */
function processAlive (value) {
  const pid = Number(value)
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

/** @param {unknown} value */
function ageSeconds (value) {
  const ms = Date.parse(String(value || ''))
  return Number.isFinite(ms) ? Math.max(0, (Date.now() - ms) / 1000) : null
}

/** @param {any} state @param {string} expectedDir */
function boundToDirectory (state, expectedDir) {
  try {
    const actual = path.resolve(String(state?.progressDir || ''))
    return process.platform === 'win32'
      ? actual.toLowerCase() === expectedDir.toLowerCase()
      : actual === expectedDir
  } catch (_) { return false }
}

/** @param {any} state @param {string} expectedDir */
function watcherHealth (state, expectedDir) {
  if (!state) return { color: 'red', text: 'watcher state is missing — monitor did not start or predates this launcher' }
  if (!boundToDirectory(state, expectedDir)) return { color: 'red', text: 'watcher state points at a different progress directory' }
  const age = ageSeconds(state.heartbeatAt)
  const maxAge = Math.max(45, (Number(state.intervalSec) || 10) * 4)
  const alive = processAlive(state.pid)
  if (state.status === 'running' || state.status === 'waiting_for_library' || state.status === 'waiting_for_fresh_run') {
    if (!alive) return { color: 'red', text: `watcher PID ${state.pid || '?'} is dead` }
    if (age == null || age > maxAge) return { color: 'red', text: `watcher PID ${state.pid || '?'} is unresponsive for ${duration(age)}` }
    const waiting = state.status === 'waiting_for_library' || state.status === 'waiting_for_fresh_run'
    const waitingText = state.status === 'waiting_for_fresh_run'
      ? 'watcher ready; waiting for fresh run manifest'
      : 'watcher ready; waiting for library'
    return {
      color: waiting ? 'yellow' : 'green',
      text: `${waiting ? waitingText : 'watcher running'} (PID ${state.pid}, heartbeat ${duration(age)} ago)`
    }
  }
  if (state.status === 'degraded') {
    if (!alive) return { color: 'red', text: `degraded watcher PID ${state.pid || '?'} is dead` }
    if (age == null || age > maxAge) return { color: 'red', text: `degraded watcher PID ${state.pid || '?'} is unresponsive for ${duration(age)}` }
    return { color: 'yellow', text: `watcher degraded: ${state.lastError || 'last tick failed'}` }
  }
  return { color: 'red', text: `watcher ${state.status || 'stopped'}${state.lastError ? `: ${state.lastError}` : ''}` }
}

/** @param {any} state @param {string} expectedDir */
function runnerHealth (state, expectedDir) {
  if (!state) return { color: 'gray', text: 'runner state is not available yet' }
  if (!boundToDirectory(state, expectedDir)) return { color: 'red', text: 'runner state points at a different progress directory' }
  const phase = state.phase ? ` · ${state.phase}` : ''
  if (state.status === 'running' || state.status === 'starting') {
    if (processAlive(state.pid)) return { color: 'green', text: `runner ${state.status} (PID ${state.pid})${phase}` }
    return { color: 'red', text: `runner PID ${state.pid || '?'} stopped unexpectedly${phase}` }
  }
  if (state.status === 'completed') return { color: 'cyan', text: `runner completed${phase}` }
  if (state.status === 'failed') return { color: 'red', text: `runner failed${phase}${state.exitCode != null ? ` (exit ${state.exitCode})` : ''}` }
  return { color: 'yellow', text: `runner ${state.status || 'unknown'}${phase}` }
}

function cell (n) {
  if (n == null) return '     —'
  return String(n).padStart(6)
}

function pctColor (pct) {
  if (pct == null) return 'gray'
  if (pct >= 80) return 'green'
  if (pct >= 40) return 'yellow'
  return 'red'
}

function tally (idx) {
  const counts = emptyGateCounts()
  for (const g of Object.values(idx.gates || {})) addGateCounts(counts, g)
  return counts
}

function bandRows (idx) {
  const ranks = idx.ranks || {}
  const gates = idx.gates || {}
  const rows = BANDS.map((to) => ({ to, pass: 0, notPass: 0, unreachable: 0, retrying: 0, probed: 0 }))
  for (const [id, gate] of Object.entries(gates)) {
    const rank = ranks[id]
    if (rank == null) continue
    const row = rows.find((r) => rank <= r.to)
    if (!row) continue
    row.probed++
    const state = gateVerdictOf(gate)?.state
    if (state === 'PASS') row.pass++
    else if (state === 'NOT_PASS') row.notPass++
    else if (state === 'UNREACHABLE') row.unreachable++
    else if (state === 'RETRYING') row.retrying++
  }
  let from = 1
  return rows.map((r) => {
    // A pending retry is reachable and not yet a PASS (scripts/benchmark-verdict.mjs).
    const reachable = r.pass + r.notPass + r.retrying
    const out = { from, ...r, reachable, pct: reachable ? Number((100 * r.pass / reachable).toFixed(2)) : null }
    from = r.to + 1
    return out
  })
}

function render () {
  const indexPath = path.join(args.dir, 'probe-index.json')
  const latestPath = path.join(args.dir, 'stats-latest.json')
  const watcherStatePath = path.join(args.dir, 'stats-watch-state.json')
  const runnerStatePath = path.join(args.dir, 'benchmark-runner-state.json')
  const idx = fs.existsSync(indexPath) ? readJson(indexPath) : null
  const latest = fs.existsSync(latestPath) ? readJson(latestPath) : null
  const watcher = watcherHealth(readJson(watcherStatePath), args.dir)
  const runner = runnerHealth(readJson(runnerStatePath), args.dir)
  const name = path.basename(args.dir)
  process.stdout.write('\x1bc')
  process.stdout.write(`\x1b]0;Shiru cert · ${name}\x07`)

  console.log(paint('cyan', `=== Shiru picker catalog-stress verification · ${name} ===`))
  console.log(paint('gray', args.dir))
  console.log('')
  console.log('  Every entry is exactly one of')
  console.log(`    ${paint('green', 'PASS')}         picked release; hash-bound files prove this episode; live seeders measured`)
  console.log(`    ${paint('red', 'NOT PASS')}     reachable, but no proven pick (one reason; wrong series wins)`)
  console.log(`    ${paint('gray', 'UNREACHABLE')}  unmapped, unaired, cancelled, music, or freshly measured all-dead`)
  console.log(`    ${paint('cyan', 'RETRYING')}     source or metadata hole; reachable, not PASS; NOT PASS once retries are spent`)
  console.log(paint('gray', '    Headline = PASS / reachable (PASS + NOT PASS + RETRYING). Only unreachable is outside it.'))
  console.log(paint('gray', '    Preliminary: the final report replays the raw torrent evidence and resolver ordering.'))
  console.log(paint('gray', '    Unmeasured seeders are NOT PASS (insufficient evidence), never unreachable.'))
  console.log('')
  console.log(`  monitor  ${paint(watcher.color, watcher.text)}`)
  console.log(`  runner   ${paint(runner.color, runner.text)}`)
  console.log('')

  if (!idx) {
    console.log(paint('yellow', '  Waiting for probe-index.json; no certification denominator is available yet.'))
    return
  }

  const counts = tally(idx)
  const headline = passHeadline(counts)
  const pct = headline.pct
  const probed = idx.probed || Object.keys(idx.ids || {}).length
  const total = idx.total || 0
  if (!(Number.isFinite(Number(total)) && Number(total) > 0)) {
    console.log(paint('yellow', '  Preparing strict corpus — frozen library has not supplied a denominator yet.'))
    console.log(paint('gray', '  Certification has not started; a denominator is not available yet.'))
    return
  }
  const color = pctColor(pct)

  console.log(
    `  PASS  ${paint(color, bar(pct || 0))}  ` +
    paint('bold', `${pct == null ? '—' : pct.toFixed(2) + '%'}`) +
    (headline.reachable > 0
      ? `   ${headline.pass} / ${headline.reachable} reachable`
      : '   nothing reachable yet')
  )
  console.log(
    `  NOT PASS=${paint('red', String(headline.notPass))}   ` +
    `UNREACHABLE=${paint('gray', String(headline.unreachableTotal))}   ` +
    `RETRYING=${paint('cyan', String(headline.retrying))} (in reachable, not PASS)`
  )
  console.log('')
  console.log('  Unreachable (not in %)')
  const unreachable = Object.entries(headline.unreachable)
  if (!unreachable.length) console.log(paint('gray', '    none'))
  for (const [reason, n] of unreachable) {
    console.log(`    ${String(n).padStart(6)}  ${reason.replace(/_/g, ' ').padEnd(16)}${paint('gray', verdictLabel(reason))}`)
  }
  console.log('')
  console.log('  NOT PASS reasons')
  if (!headline.notPass) console.log(paint('gray', '    none'))
  for (const group of NOT_PASS_GROUPS) {
    const bucket = headline.notPassByGroup[group]
    if (!bucket.total) continue
    console.log(paint(group === 'insufficient_evidence' ? 'yellow' : 'red', `    ${String(bucket.total).padStart(6)}  ${GROUP_LABEL[group]}`))
    for (const [reason, n] of Object.entries(bucket.reasons).slice(0, 6)) {
      console.log(paint('gray', `    ${String(n).padStart(10)}  ${verdictLabel(reason)} (${reason})`))
    }
  }
  console.log('')
  console.log('  Gates (diagnostic)')
  console.log('                 PASS   FAIL  UNPROVEN    N/A')
  const row = (name, g) => {
    const pass = g.pass || 0
    const fail = g.fail || 0
    const unproven = g.unproven || 0
    const na = g.unavailable || 0
    return `    ${name.padEnd(10)}${cell(pass)}${cell(fail)}${g.unproven != null ? cell(unproven) : '     —'}${g.unavailable != null ? cell(na) : '     —'}`
  }
  console.log(row('accept', counts.accept))
  console.log(row('pick', counts.pick))
  console.log(row('title', counts.title))
  console.log(row('files', counts.files))
  console.log('')

  const bands = bandRows(idx)
  if (bands.some((b) => b.probed)) {
    console.log('  by MAL popularity (PASS / reachable)')
    for (const b of bands) {
      const c = pctColor(b.pct)
      const label = `${String(b.from).padStart(5)}-${String(b.to).padEnd(5)}`
      console.log(
        `  ${label} ${paint(c, bar(b.pct || 0, 20))} ` +
        `${b.pct == null ? '    —' : String(b.pct.toFixed(1)).padStart(6) + '%'}   ` +
        `pass=${String(b.pass).padEnd(4)} notpass=${String(b.notPass).padEnd(4)} ` +
        `unreachable=${String(b.unreachable).padEnd(4)} retrying=${String(b.retrying).padEnd(3)} probed=${b.probed}`
      )
    }
    console.log('')
  }

  const progressPct = total > 0 ? 100 * probed / total : 0
  const rate = latest?.ratePerMin
  const eta = latest?.etaSec
  console.log(
    `  progress ${probed} / ${total || '?'}   ${progressPct.toFixed(2)}% of library` +
    (rate != null ? `   ${rate}/min` : '') +
    (eta != null ? `   ETA ${duration(eta)}` : '')
  )

  if (idx.metric && idx.metric !== GATE_METRIC) {
    console.log('')
    console.log(paint('red', '  Index uses an older gate metric (no binary verdict). Restart stats-watch.mjs --rebuild.'))
  }

  console.log('')
  console.log(paint('gray', `  Updated ${new Date().toLocaleTimeString()}   refresh=${args.refresh}s   Ctrl+C to close`))
}

render()
if (args.once) process.exit(0)
setInterval(() => {
  try { render() } catch (e) {
    console.error(e)
  }
}, args.refresh * 1000)
