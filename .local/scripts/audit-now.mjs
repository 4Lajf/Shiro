/**
 * Quiet preliminary-evidence view for one probe at a time.
 *
 * The JOB window prints query strings, host dumps, and group lists. This one only shows
 * which title is being checked (CHECKING), which one is being retried (RETRYING), and the
 * binary verdict of the last finished entry: PASS, NOT PASS <reason>, or UNREACHABLE
 * <reason>, with the accept / pick / title / files gates underneath as diagnostics. The
 * final strict report additionally replays worker runtime mapping, so this view never
 * presents a file-level pass as the public accuracy certificate.
 *
 * Usage:
 *   node .local/scripts/audit-now.mjs --dir .local/downloads/mal-top-10000
 *   … --refresh 2
 *   … --once
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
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

/** Older live-now records predate the verdict field; map their outcome conservatively. */
function recordVerdict (record) {
  if (record?.verdict) return record.verdict
  const outcome = String(record?.outcome || '')
  if (outcome === 'certified') return 'PASS'
  if (outcome === 'skipped' || outcome === 'official') return 'UNREACHABLE'
  if (outcome === 'failed' || outcome === 'unproven') return 'NOT_PASS'
  return null
}

function verdictColor (verdict, group) {
  if (verdict === 'PASS') return 'green'
  if (verdict === 'NOT_PASS') return group === 'insufficient_evidence' ? 'yellow' : 'red'
  if (verdict === 'RETRYING' || verdict === 'CHECKING') return 'cyan'
  return 'gray'
}

function verdictLine (record) {
  const verdict = recordVerdict(record)
  const text = verdict === 'NOT_PASS' ? 'NOT PASS' : (verdict || '-')
  return paint(verdictColor(verdict, record?.verdictGroup), text)
}

const VERDICT_TAG = { PASS: 'PASS', NOT_PASS: 'NOT', UNREACHABLE: 'UNRCH', RETRYING: 'RETRY', CHECKING: 'CHECK' }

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
 * Current in-flight entry from the runner log tail: `{ state: 'CHECKING'|'RETRYING', … }`
 * or null when the runner is between entries.
 *
 * JOB logs UTF-8 through Windows PowerShell, so ▶ and · often come back as mojibake.
 * Prefer the ASCII CHECK / RETRYING / RESULT / Saved lines; fall back to the garbled ▶ form.
 * Retries never read as idle: the runner's `RETRYING #id …`, the metadata resume line, the
 * worker's parent-level `RETRYING #id …`, a `RESULT <id> RETRYING …` verdict, and the
 * legacy `RETRY #` / `UNPROVEN #` lines all keep the entry current until it is re-checked.
 */
export function parseLog (text) {
  let current = null
  let lastSaved = null
  const sameId = id => current && current.id === id
  // The last CHECK title per id: a save clears CHECKING, but a retry line that follows
  // should still name the entry.
  const titles = new Map()
  const titleOf = id => (sameId(id) && current.title) || titles.get(id) || null
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/^\s+/, '')
    const check = line.match(/^CHECK (\d+) (.+?) ep (\d+)(?:\s+(?:·|ﾂｷ)\s+strict AutoGrab replay)?\s*$/)
    if (check) {
      current = { state: 'CHECKING', id: Number(check[1]), title: check[2], episode: Number(check[3]) }
      titles.set(current.id, current.title)
      continue
    }
    const skip = line.match(/^CHECK (\d+) (.+?) SKIP (\S+)/)
    if (skip) {
      current = { state: 'CHECKING', id: Number(skip[1]), title: skip[2], episode: null, skip: skip[3] }
      continue
    }
    const resume = line.match(/^(?:RETRYING|CHECK) (\d+) (.+?)\s+\S+\s+resume exact selected metadata only\s*$/)
    if (resume) {
      current = { state: 'RETRYING', id: Number(resume[1]), title: resume[2], episode: null, reason: 'metadata resume' }
      continue
    }
    const retry = line.match(/^(?:RETRYING|RETRY) #(\d+) in (\d+)s \| (.+?) \| attempt (\d+)(?:\/(\d+))?/)
    if (retry) {
      const id = Number(retry[1])
      current = {
        state: 'RETRYING',
        id,
        title: titleOf(id),
        episode: sameId(id) ? current.episode ?? null : null,
        reason: retry[3],
        retryInSec: Number(retry[2]),
        attempt: Number(retry[4]),
        attempts: retry[5] ? Number(retry[5]) : null
      }
      continue
    }
    const deferred = line.match(/^(?:RETRYING|UNPROVEN) #(\d+) \| deferred after (\d+) attempts/)
    if (deferred) {
      const id = Number(deferred[1])
      current = {
        state: 'RETRYING',
        id,
        title: titleOf(id),
        episode: null,
        reason: `deferred after ${deferred[2]} attempts`,
        deferred: true
      }
      continue
    }
    const exhausted = line.match(/^NOT PASS #(\d+)\b/)
    if (exhausted) {
      if (sameId(Number(exhausted[1]))) current = null
      continue
    }
    const result = line.match(/^RESULT (\d+) (PASS|NOT PASS|UNREACHABLE|RETRYING)\b(?:\s+reason=(\S+))?/)
    if (result) {
      const id = Number(result[1])
      if (result[2] === 'RETRYING') {
        current = {
          state: 'RETRYING',
          id,
          title: titleOf(id),
          episode: sameId(id) ? current.episode ?? null : null,
          reason: result[3] || null
        }
      } else if (sameId(id)) {
        current = null
      }
      continue
    }
    const start = line.match(/^(?:▶|笆ｶ)\s*(\d+)\s+(?:·|ﾂｷ)\s+(.+?)\s+(?:·|ﾂｷ)\s+ep\s+(\d+)/)
    if (start) {
      current = { state: 'CHECKING', id: Number(start[1]), title: start[2], episode: Number(start[3]) }
      continue
    }
    const saved = line.match(/Saved probe-(\d+)\.json/)
    if (saved) {
      lastSaved = Number(saved[1])
      // A saved checkpoint ends a check. A retry keeps RETRYING until the entry is re-checked.
      if (sameId(lastSaved) && current.state === 'CHECKING') current = null
    }
  }
  return { current, lastSaved }
}

function loadProbeRecord (dir, id) {
  const probe = readJson(path.join(dir, `probe-${id}.json`))
  if (!probe) return null
  const idx = readJson(path.join(dir, 'probe-index.json'))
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
    `  ${verdictLine(record)}   ${record.id}   ${clip(record.title, 60)}` +
    (record.malRank != null ? paint('gray', `   MAL #${record.malRank}`) : '') +
    (record.episode != null ? paint('gray', `   ep ${record.episode}`) : '')
  )
  if (record.verdictReason) {
    const group = record.verdictGroup ? `${record.verdictGroup.replace(/_/g, ' ')}: ` : ''
    console.log(paint(verdictColor(recordVerdict(record), record.verdictGroup),
      `    ${group}${record.verdictLabel || record.verdictReason} (${record.verdictReason})`))
  }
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

function render (args) {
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
  const last = (log.lastSaved ? loadProbeRecord(args.dir, log.lastSaved) : null) || live?.last || null
  const recent = Array.isArray(live?.recent) ? live.recent : []

  console.log(paint('cyan', `=== now · ${name} ===`))
  console.log('')
  if (awaitingFreshRun) {
    console.log(paint('yellow', watcher.status === 'waiting_for_library'
      ? '  waiting for the source library export'
      : '  reset/export pending; prior probe history is hidden'))
  } else if (log.current) {
    const current = log.current
    console.log(`  ${paint('cyan', current.state)}   ${paint('bold', String(current.id))}   ${clip(current.title || '', 60)}`)
    if (current.state === 'RETRYING') {
      const attempt = current.attempt ? `attempt ${current.attempt}${current.attempts ? `/${current.attempts}` : ''}` : ''
      const wait = current.retryInSec ? `in ${current.retryInSec}s` : ''
      console.log(paint('cyan', `  ${[current.reason, attempt, wait].filter(Boolean).join(' · ') || 'retrying'}`))
    } else if (current.skip) {
      console.log(paint('gray', `  excluded (${current.skip})`))
    } else {
      console.log(paint('gray', `  ep ${current.episode}   accept → pick → title → files (preliminary)`))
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
      const verdict = recordVerdict(row)
      const tag = (VERDICT_TAG[verdict] || String(row.outcome || '').slice(0, 5).toUpperCase()).padEnd(5)
      const why = row.verdictReason ? (row.verdictLabel || row.verdictReason) : (row.why || '')
      console.log(
        `  ${paint(verdictColor(verdict, row.verdictGroup), tag)}  ${String(row.id).padEnd(7)} ${clip(row.title, 52)}` +
        paint('gray', `  ${why}`)
      )
    }
  }

  console.log('')
  console.log(paint('gray', `  ${new Date().toLocaleTimeString()}   refresh=${args.refresh}s   Ctrl+C to close`))
}

function main () {
  const args = parseArgs(process.argv.slice(2))
  render(args)
  if (args.once) process.exit(0)
  setInterval(() => {
    try { render(args) } catch (e) {
      console.error(e)
    }
  }, args.refresh * 1000)
}

// Importable for tests (parseLog); runs only when launched directly. Compare real paths
// case-insensitively on Windows, where a launcher may spell the drive letter differently.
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
