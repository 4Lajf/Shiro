/**
 * Certification dashboard for a live discovery run.
 *
 * The old progress window counted matcher hits as success. This one shows the four gates
 * that actually have to pass, and the headline % is certified / attempted: an entry only
 * counts when AutoGrab picked a release, the title oracle did not contradict show/season,
 * and the selected torrent files independently prove the delivery (or, with no `.torrent`
 * to open, the title oracle itself verified).
 *
 * Usage:
 *   node .local/scripts/audit-cert.mjs --dir .local/downloads/mal-top-10000
 *   … --refresh 4
 *   … --once
 */
import fs from 'node:fs'
import path from 'node:path'
import { addGateCounts, attemptedCount, certifiedPct, emptyGateCounts } from './probe-gates.mjs'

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
  const rows = BANDS.map((to) => ({ to, certified: 0, failed: 0, unproven: 0, official: 0, probed: 0 }))
  for (const [id, gate] of Object.entries(gates)) {
    const rank = ranks[id]
    if (rank == null) continue
    const row = rows.find((r) => rank <= r.to)
    if (!row) continue
    row.probed++
    if (gate.outcome === 'certified') row.certified++
    else if (gate.outcome === 'failed') row.failed++
    else if (gate.outcome === 'unproven') row.unproven++
    else if (gate.outcome === 'official') row.official++
  }
  let from = 1
  return rows.map((r) => {
    const attempted = r.certified + r.failed + r.unproven + r.official
    const out = { from, ...r, attempted, pct: attempted ? Number((100 * r.certified / attempted).toFixed(2)) : null }
    from = r.to + 1
    return out
  })
}

function render () {
  const indexPath = path.join(args.dir, 'probe-index.json')
  const latestPath = path.join(args.dir, 'stats-latest.json')
  const idx = fs.existsSync(indexPath) ? readJson(indexPath) : null
  const latest = fs.existsSync(latestPath) ? readJson(latestPath) : null
  const name = path.basename(args.dir)
  process.stdout.write('\x1bc')
  process.stdout.write(`\x1b]0;Shiru cert · ${name}\x07`)

  console.log(paint('cyan', `=== Shiru grab certification · ${name} ===`))
  console.log(paint('gray', args.dir))
  console.log('')
  console.log('  How an entry counts toward the %')
  console.log('    1 Accept   matcher found at least one torrent')
  console.log('    2 Pick     AutoGrab chose the release that would be queued')
  console.log('    3 Title    independent oracle: right show / season / episode?')
  console.log('    4 Files    selected file inside the .torrent independently matches')
  console.log(paint('gray', '    Counts only if 1-2 pass, 3 is not a contradiction, and 4 passes.'))
  console.log(paint('gray', '    No .torrent to open (typical Torrentio magnet): title itself must be verified.'))
  console.log('')

  if (!idx) {
    console.log(paint('yellow', '  Waiting for probe-index.json (start stats-watch.mjs).'))
    return
  }

  const counts = tally(idx)
  const attempted = attemptedCount(counts)
  const pct = certifiedPct(counts)
  const probed = idx.probed || Object.keys(idx.ids || {}).length
  const total = idx.total || 0
  const color = pctColor(pct)

  console.log(
    `  CERTIFIED  ${paint(color, bar(pct || 0))}  ` +
    paint('bold', `${pct == null ? '—' : pct.toFixed(2) + '%'}`) +
    `   ${counts.certified} / ${attempted || 0} attempted`
  )
  console.log(
    `  failed=${paint('red', String(counts.failed))}   ` +
    `unproven=${paint('yellow', String(counts.unproven))}   ` +
    `official=${counts.official}   skipped=${counts.skipped}`
  )
  console.log('')
  console.log('  Gates')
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
    console.log('  by MAL popularity (certified / attempted)')
    for (const b of bands) {
      const c = pctColor(b.pct)
      const label = `${String(b.from).padStart(5)}-${String(b.to).padEnd(5)}`
      console.log(
        `  ${label} ${paint(c, bar(b.pct || 0, 20))} ` +
        `${b.pct == null ? '    —' : String(b.pct.toFixed(1)).padStart(6) + '%'}   ` +
        `cert=${String(b.certified).padEnd(4)} fail=${String(b.failed).padEnd(4)} ` +
        `unproven=${String(b.unproven).padEnd(4)} probed=${b.probed}`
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

  if (idx.metric && idx.metric !== 'certified_grab') {
    console.log('')
    console.log(paint('red', '  Index is still discovery-only. Restart stats-watch.mjs --rebuild.'))
  }

  let ageSec = 0
  try {
    ageSec = (Date.now() - fs.statSync(indexPath).mtimeMs) / 1000
  } catch {}
  if (ageSec > Math.max(60, args.refresh * 10)) {
    console.log('')
    console.log(paint('red', `  Index is STALE by ${duration(ageSec)} — stats-watch is not running.`))
    console.log(paint('yellow', `  restart: node .local/scripts/stats-watch.mjs --dir ${args.dir} --every 50`))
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
