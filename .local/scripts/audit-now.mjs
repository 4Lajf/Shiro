/**
 * Quiet preliminary-evidence view for one probe at a time.
 *
 * The JOB window prints query strings, host dumps, and group lists. This one only shows
 * which title is being checked and whether accept / pick / title / files passed. The final
 * strict report additionally replays worker runtime mapping, so this view never presents a
 * file-level pass as the public accuracy certificate.
 *
 * Usage:
 *   node .local/scripts/audit-now.mjs --dir .local/downloads/mal-top-10000
 *   … --refresh 2
 *   … --once
 */
import fs from 'node:fs'
import path from 'node:path'
import { classifyProbeGates, liveNowRecord } from './probe-gates.mjs'

function parseArgs (argv) {
  const out = { dir: '', refresh: 2, once: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dir') out.dir = path.resolve(argv[++i] || '')
    else if (a === '--refresh') out.refresh = Math.max(1, Number(argv[++i]) || 2)
    else if (a === '--once') out.once = true
  }
  if (!out.dir) throw new Error('Required: --dir <corpusDir>')
  return out
}

const args = parseArgs(process.argv.slice(2))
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

function readJson (file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function clip (s, n = 74) {
  const t = String(s || '').replace(/\s+/g, ' ').trim()
  if (t.length <= n) return t
  return t.slice(0, n - 1) + '...'
}

function gateMark (v) {
  if (v === 'pass') return paint('green', 'PASS')
  if (v === 'fail') return paint('red', 'FAIL')
  if (v === 'unproven') return paint('yellow', 'UNPROVEN')
  if (v === 'unavailable') return paint('gray', 'N/A')
  if (v === 'skip') return paint('gray', '—')
  return paint('gray', String(v || '—'))
}

function outcomeLine (outcome) {
  const u = String(outcome || '').toUpperCase()
  if (u === 'CERTIFIED') return paint('green', 'FILE-PROVEN')
  if (u === 'FAILED') return paint('red', 'FAILED')
  if (u === 'UNPROVEN') return paint('yellow', 'UNPROVEN')
  if (u === 'OFFICIAL') return paint('cyan', 'OFFICIAL')
  if (u === 'SKIPPED') return paint('gray', 'SKIPPED')
  return u || '-'
}

function readTail (file, bytes = 256 * 1024) {
  try {
    const st = fs.statSync(file)
    const start = Math.max(0, st.size - bytes)
    const buf = Buffer.alloc(st.size - start)
    const fd = fs.openSync(file, 'r')
    fs.readSync(fd, buf, 0, buf.length, start)
    fs.closeSync(fd)
    return buf.toString('utf8')
  } catch {
    return ''
  }
}

/**
 * JOB logs UTF-8 through Windows PowerShell, so ▶ and · often come back as mojibake.
 * Prefer the ASCII CHECK / RESULT / Saved lines; fall back to the garbled ▶ form.
 */
function parseLog (text) {
  let current = null
  let lastSaved = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\s+/, '')
    const check = line.match(/^CHECK (\d+) (.+?) ep (\d+)(?:\s+(?:·|ﾂｷ)\s+strict AutoGrab replay)?\s*$/)
    if (check) {
      current = { id: Number(check[1]), title: check[2], episode: Number(check[3]) }
      continue
    }
    const skip = line.match(/^CHECK (\d+) (.+?) SKIP (\S+)/)
    if (skip) {
      current = { id: Number(skip[1]), title: skip[2], episode: null, skip: skip[3] }
      continue
    }
    const start = line.match(/^(?:▶|笆ｶ)\s*(\d+)\s+(?:·|ﾂｷ)\s+(.+?)\s+(?:·|ﾂｷ)\s+ep\s+(\d+)/)
    if (start) {
      current = { id: Number(start[1]), title: start[2], episode: Number(start[3]) }
      continue
    }
    const saved = line.match(/Saved probe-(\d+)\.json/)
    if (saved) {
      lastSaved = Number(saved[1])
      if (current && current.id === lastSaved) current = null
    }
  }
  return { current, lastSaved }
}

function loadProbeRecord (id) {
  const probe = readJson(path.join(args.dir, `probe-${id}.json`))
  if (!probe) return null
  const idx = readJson(path.join(args.dir, 'probe-index.json'))
  const rank = idx?.ranks?.[String(id)] ?? idx?.ranks?.[id] ?? null
  return liveNowRecord(probe, classifyProbeGates(probe), rank)
}

function printRecord (record, heading) {
  if (!record) {
    console.log(paint('gray', `  ${heading}: none yet`))
    return
  }
  console.log(`${heading}`)
  console.log(
    `  ${outcomeLine(record.outcome)}   ${record.id}   ${clip(record.title, 60)}` +
    (record.malRank != null ? paint('gray', `   MAL #${record.malRank}`) : '') +
    (record.episode != null ? paint('gray', `   ep ${record.episode}`) : '')
  )
  console.log('')
  console.log(`    accept   ${gateMark(record.accept)}`)
  console.log(
    `    pick     ${gateMark(record.pick)}` +
    (record.pickTitle ? paint('gray', `   ${clip(record.pickTitle, 56)}`) : '')
  )
  const titleExtra = record.titleVerdict && record.titleGate !== 'pass'
    ? paint('gray', `   ${record.titleVerdict}`)
    : ''
  console.log(`    title    ${gateMark(record.titleGate)}${titleExtra}`)
  const fileExtra = record.files === 'unavailable'
    ? paint('gray', '   no .torrent fetched')
    : (record.fileName ? paint('gray', `   ${clip(record.fileName, 52)}`) : '')
  console.log(`    files    ${gateMark(record.files)}${fileExtra}`)
  if (record.conflicts?.length) {
    console.log(paint('red', `    conflicts  ${record.conflicts.join(', ')}`))
  }
  if (record.why) console.log(paint('gray', `    ${record.why}`))
}

function render () {
  const name = path.basename(args.dir)
  process.stdout.write('\x1bc')
  process.stdout.write(`\x1b]0;Shiru now · ${name}\x07`)

  const watcher = readJson(path.join(args.dir, 'stats-watch-state.json'))
  const awaitingFreshRun = watcher?.status === 'waiting_for_fresh_run' || watcher?.status === 'waiting_for_library'
  // During an explicit reset/re-export, the append-only log and old probe files still exist
  // until the locked runner archives them. Never render that prior corpus as current work.
  const live = awaitingFreshRun ? null : readJson(path.join(args.dir, 'live-now.json'))
  const log = awaitingFreshRun
    ? { current: null, lastSaved: null }
    : parseLog(readTail(path.join(args.dir, 'probe-all.log')))
  const last = (log.lastSaved ? loadProbeRecord(log.lastSaved) : null) || live?.last || null
  const recent = Array.isArray(live?.recent) ? live.recent : []

  console.log(paint('cyan', `=== currently checking · ${name} ===`))
  console.log('')
  if (awaitingFreshRun) {
    console.log(paint('yellow', watcher.status === 'waiting_for_library'
      ? '  waiting for the source library export'
      : '  reset/export pending; prior probe history is hidden'))
  } else if (log.current) {
    console.log(`  ${paint('bold', String(log.current.id))}   ${clip(log.current.title, 64)}`)
    if (log.current.skip) {
      console.log(paint('gray', `  skipped (${log.current.skip})`))
    } else {
      console.log(paint('gray', `  ep ${log.current.episode}   accept → pick → title → files (preliminary)`))
    }
  } else {
    console.log(paint('gray', '  idle, waiting for the next entry'))
  }

  console.log('')
  printRecord(last, '=== last finished ===')
  console.log('')
  console.log('=== recent ===')
  const shown = recent.slice(0, 24)
  if (!shown.length) {
    console.log(paint('gray', '  (watcher will fill this after the next probe)'))
  } else {
    for (const row of shown) {
      const tag = (row.outcome === 'certified' ? 'PROOF' : String(row.outcome || '').slice(0, 4).toUpperCase()).padEnd(5)
      const colored = row.outcome === 'certified'
        ? paint('green', tag)
        : row.outcome === 'failed'
          ? paint('red', tag)
          : row.outcome === 'unproven'
            ? paint('yellow', tag)
            : paint('gray', tag)
      console.log(
        `  ${colored}  ${String(row.id).padEnd(7)} ${clip(row.title, 52)}` +
        paint('gray', `  ${row.why || ''}`)
      )
    }
  }

  console.log('')
  console.log(paint('gray', `  ${new Date().toLocaleTimeString()}   refresh=${args.refresh}s   Ctrl+C to close`))
}

render()
if (args.once) process.exit(0)
setInterval(() => {
  try { render() } catch (e) {
    console.error(e)
  }
}, args.refresh * 1000)
