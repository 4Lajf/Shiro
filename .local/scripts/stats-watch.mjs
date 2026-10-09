/**
 * Maintain a small progress index for a discovery run, and append a snapshot to `stats.jsonl`
 * every N probed entries.
 *
 * Split out of `audit-progress.ps1` because that dashboard recomputes everything from
 * `catalog.json` on every tick, and on the MAL-top corpus that file is 39 MB — one refresh
 * measured 14.2 s, and checkpoints meant for every 50 entries drifted to roughly every 1,200.
 * A record of the run is not worth much if its resolution collapses as the run gets bigger.
 *
 * The index is the point. `probe-index.json` holds one `id → status` pair plus the four
 * certification gates per probed entry — still small against a 39 MB catalog and 10,000
 * separate probe files. Everything downstream reads that one file. A tick is then a directory
 * listing plus a read of only the probe files that appeared since the last tick, so cost
 * tracks new work rather than total work, and a restart is instant instead of a 50-second
 * re-read.
 *
 * Usage (from repo root):
 *   node .local/scripts/stats-watch.mjs --dir .local/downloads/mal-top-coverage --every 50
 *   … --interval 10   seconds between polls (default 10)
 *   … --once          write one snapshot and exit
 *   … --rebuild       ignore the existing index and re-read every probe file
 *
 * `stats-watch-state.json` is its own heartbeat. The certification dashboard uses it rather
 * than an unchanged probe index to distinguish a healthy idle watcher from a dead one.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import {
  GATE_METRIC,
  addGateCounts,
  attemptedCount,
  certifiedPct,
  classifyProbeGates,
  compactGate,
  emptyGateCounts,
  gateVerdictOf,
  liveNowRecord,
  passHeadline
} from './probe-gates.mjs'

function parseArgs (argv) {
  const out = { dir: '', every: 50, interval: 10, once: false, rebuild: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--dir') out.dir = path.resolve(argv[++i] || '')
    else if (a === '--every') out.every = Math.max(1, Number(argv[++i]) || 50)
    else if (a === '--interval') out.interval = Math.max(1, Number(argv[++i]) || 10)
    else if (a === '--once') out.once = true
    else if (a === '--rebuild') out.rebuild = true
  }
  if (!out.dir) throw new Error('Required: --dir <corpusDir>')
  return out
}

const args = parseArgs(process.argv.slice(2))
fs.mkdirSync(args.dir, { recursive: true })
const statsPath = path.join(args.dir, 'stats.jsonl')
const latestPath = path.join(args.dir, 'stats-latest.json')
const indexPath = path.join(args.dir, 'probe-index.json')
const liveNowPath = path.join(args.dir, 'live-now.json')
const watcherStatePath = path.join(args.dir, 'stats-watch-state.json')
const watcherLockPath = path.join(args.dir, 'stats-watch.lock')
const watcherRecoveryLockPath = path.join(args.dir, 'stats-watch-recovery.lock')
const launcherLockPath = path.join(args.dir, 'benchmark-launch.lock')
const STATS_WATCH_STATE_VERSION = 'stats-watch-state-v2'
const STATS_WATCH_SCRIPT_SHA256 = createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex')

// `ok`/`fixed` still mean the matcher found a torrent. The certification dashboards read
// `gates` instead: an entry only counts toward the headline % when every applicable check
// passed. The immutable benchmark-verification report remains the public accuracy claim.
const OPERATIONAL_TORRENT = new Set(['ok', 'fixed'])
const BANDS = [100, 1000, 3000, 10000]
const RECENT_LIMIT = 40

function readJsonFile (file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch (_) { return null }
}

/** Paths are case-insensitive on the Windows host that runs the PowerShell launchers. */
function sameDirectory (left, right) {
  const a = path.resolve(String(left || ''))
  const b = path.resolve(String(right || ''))
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

/** @param {unknown} value */
function processAlive (value) {
  const pid = Number(value)
  if (!Number.isSafeInteger(pid) || pid <= 0) return null
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // An inaccessible process is still running; only a definite missing-process result is
    // evidence that a stale watcher lock can safely be taken over.
    if (error?.code === 'EPERM') return true
    if (error?.code === 'ESRCH') return false
    return null
  }
}

/** @param {string} file @param {any} value */
function writeJsonAtomically (file, value) {
  const text = JSON.stringify(value, null, 2)
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, text, 'utf8')
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file)
      return true
    } catch (error) {
      if (attempt >= 5) {
        try { fs.unlinkSync(tmp) } catch (_) {}
        return false
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 80)
    }
  }
}

function validWatcherLockRecord (lock) {
  return lock?.version === STATS_WATCH_STATE_VERSION &&
    /^[a-f0-9]{64}$/i.test(String(lock?.scriptSha256 || '')) &&
    Number.isSafeInteger(Number(lock?.pid)) && Number(lock.pid) > 0 &&
    typeof lock?.progressDir === 'string' && !!lock.progressDir
}

function waitForWatcherLockPublication () {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
}

/**
 * Serialize stale-lock recovery. Without this second exclusive file, two starters can both
 * observe the same dead owner; the slower one may then unlink the live lock just published by
 * the winner. The recovery lease is never evidence of watcher ownership and is held only for
 * the re-read/unlink operation.
 */
function removeDefinitelyStaleWatcherLock () {
  let recoveryFd
  try {
    recoveryFd = fs.openSync(watcherRecoveryLockPath, 'wx')
  } catch (error) {
    if (error?.code === 'EEXIST') return false
    throw error
  }
  try {
    const current = readJsonFile(watcherLockPath)
    if (!validWatcherLockRecord(current) || !sameDirectory(current.progressDir, args.dir) ||
        processAlive(current.pid) !== false) return false
    fs.unlinkSync(watcherLockPath)
    return true
  } finally {
    try { fs.closeSync(recoveryFd) } catch (_) {}
    try { fs.unlinkSync(watcherRecoveryLockPath) } catch (_) {}
  }
}

function acquireWatcherLock () {
  // A just-created `wx` file is briefly empty while its owner publishes JSON. Give that
  // publication a bounded grace period; unreadable data is never proof of a dead owner.
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      const fd = fs.openSync(watcherLockPath, 'wx')
      let publicationError = null
      try {
        fs.writeFileSync(fd, JSON.stringify({
          version: STATS_WATCH_STATE_VERSION,
          scriptSha256: STATS_WATCH_SCRIPT_SHA256,
          pid: process.pid,
          progressDir: args.dir,
          acquiredAt: new Date().toISOString()
        }))
        fs.fsyncSync(fd)
      } catch (error) {
        publicationError = error
      } finally {
        try { fs.closeSync(fd) } catch (_) {}
      }
      if (publicationError) {
        try { fs.unlinkSync(watcherLockPath) } catch (_) {}
        throw publicationError
      }
      return
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      const prior = readJsonFile(watcherLockPath)
      if (!validWatcherLockRecord(prior)) {
        waitForWatcherLockPublication()
        continue
      }
      const alive = processAlive(prior.pid)
      const priorDir = path.resolve(String(prior.progressDir || ''))
      if (!sameDirectory(priorDir, args.dir)) {
        throw new Error(`stats_watch_lock_owner_mismatch:${prior.pid}:${priorDir}`)
      }
      if (alive === true) {
        throw new Error(`stats_watch_already_running:${prior.pid}:${args.dir}`)
      }
      if (alive === false && removeDefinitelyStaleWatcherLock()) continue
      waitForWatcherLockPublication()
    }
  }
  throw new Error(`stats_watch_lock_unreadable_or_unverifiable:${args.dir}`)
}

function releaseWatcherLock () {
  const lock = readJsonFile(watcherLockPath)
  if (!lock || Number(lock.pid) !== process.pid || !sameDirectory(lock.progressDir, args.dir)) return
  try { fs.unlinkSync(watcherLockPath) } catch (_) {}
}

/** Cheap identity for the published library; parse/hash only when this changes. */
function rankLibraryFile (dir) {
  try {
    const libs = fs.readdirSync(dir).filter((f) => /^library-.*\.json$/.test(f)).sort()
    const name = libs.includes('library-all.json') ? 'library-all.json' : libs[0]
    if (!name) return null
    const file = path.join(dir, name)
    const stat = fs.statSync(file)
    if (!stat.isFile()) return null
    return { file, signature: `${name}\u0000${stat.size}\u0000${stat.mtimeMs}` }
  } catch (_) {
    return null
  }
}

/** AniList id → MAL rank plus the immutable bytes the strict runner will bind. */
function loadRanks (source) {
  if (!source?.file) return null
  try {
    const bytes = fs.readFileSync(source.file)
    // Avoid adopting an in-place write caught between stat and read. The exporter normally
    // publishes atomically; this is only a defensive retry seam for external/manual writes.
    const after = fs.statSync(source.file)
    const expected = path.basename(source.file) + '\u0000' + after.size + '\u0000' + after.mtimeMs
    if (expected !== source.signature) return null
    const j = JSON.parse(bytes.toString('utf8'))
    const m = new Map()
    for (const e of j.entries || []) if (e.malRank != null) m.set(Number(e.id), Number(e.malRank))
    return {
      ...source,
      ranks: m,
      sha256: createHash('sha256').update(bytes).digest('hex')
    }
  } catch (_) {
    // A fresh launcher starts the watcher before the export finishes atomically publishing
    // its library. Treat that brief partial-write window as "not ready" and retry next tick
    // rather than letting the monitor die before the probe ever begins.
    return null
  }
}

function manifestFileSignature () {
  try {
    const file = path.join(args.dir, 'benchmark-manifest.json')
    const stat = fs.statSync(file)
    return stat.isFile() ? `${stat.size}\u0000${stat.mtimeMs}` : null
  } catch (_) {
    return null
  }
}

const logPath = path.join(args.dir, 'stats-watch.log')

/** Console and file, so a watcher that dies overnight leaves something to read. */
function log (msg) {
  const line = `[${new Date().toISOString().slice(11, 19)}] ${msg}`
  console.log(line)
  try { fs.appendFileSync(logPath, line + '\n', 'utf8') } catch { /* logging must never throw */ }
}

let rankFile = rankLibraryFile(args.dir)
let rankSnapshot = loadRanks(rankFile)
let ranks = rankSnapshot?.ranks || new Map()
let total = ranks.size || 0
/** @type {Map<number, string>} id → status, so a re-probed entry corrects rather than doubles. */
const seen = new Map()
/** @type {Map<number, ReturnType<typeof compactGate>>} */
const gates = new Map()
/** @type {Map<number, number>} id → probe file mtime, so re-probes refresh the index. */
const modified = new Map()
/** @type {any[]} newest-first delivery-certified records for the quiet window */
let recent = []
const started = Date.now()
let lastMark = 0
let watcherLastError = null
// A probe reset deliberately keeps the source library. Hold the live index empty until the
// runner replaces/removes the prior manifest; otherwise a watcher started just before
// `--reset` can briefly resurrect the old probe set as current progress.
let resetLaunchAwaitingManifestChange = freshResetLaunchPending()
const resetBaselineManifestSignature = resetLaunchAwaitingManifestChange ? manifestFileSignature() : null
let waitingForCurrentRun = !rankSnapshot || resetLaunchAwaitingManifestChange || !runManifestMatchesLibrary(rankSnapshot)

/** @param {string} status @param {Record<string, unknown>} [extra] */
function writeWatcherState (status, extra = {}) {
  try {
    return writeJsonAtomically(watcherStatePath, {
      version: STATS_WATCH_STATE_VERSION,
      scriptSha256: STATS_WATCH_SCRIPT_SHA256,
      status,
      pid: process.pid,
      progressDir: args.dir,
      startedAt: new Date(started).toISOString(),
      heartbeatAt: new Date().toISOString(),
      intervalSec: args.interval,
      checkpointEvery: args.every,
      total,
      probed: seen.size,
      indexPath,
      lastError: watcherLastError,
      ...extra
    })
  } catch (_) {
    // The state file is a diagnostic side channel. A transient lock/read collision must not
    // stop the monitor that is still maintaining the actual progress index.
    return false
  }
}

acquireWatcherLock()
writeWatcherState('starting')

// A watcher whose job is to record a 50-hour run must not be killable by one bad tick. Its
// state makes such a hiccup visible as degraded until a later successful tick restores the
// heartbeat, rather than leaving the dashboard to guess from an old index timestamp.
process.on('uncaughtException', (e) => {
  watcherLastError = String(e?.stack || e).slice(0, 600)
  log(`uncaught: ${watcherLastError}`)
  writeWatcherState('degraded')
})
process.on('unhandledRejection', (e) => {
  watcherLastError = String(e?.stack || e).slice(0, 600)
  log(`unhandled rejection: ${watcherLastError}`)
  writeWatcherState('degraded')
})
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => process.exit(0))
}
process.on('exit', () => {
  writeWatcherState(watcherLastError ? 'stopped_with_error' : 'stopped')
  releaseWatcherLock()
})

// The index makes attaching free. Without it, cold start re-read 2,477 probe files and took
// 50 seconds; with it, the same start is a single 120 KB read. Gates and mtimes ride along
// so a restart does not re-parse every probe just to redraw the certification window.
if (!args.rebuild && !waitingForCurrentRun && fs.existsSync(indexPath)) {
  try {
    const idx = JSON.parse(fs.readFileSync(indexPath, 'utf8'))
    const hasGates = idx.metric === GATE_METRIC && idx.gates && typeof idx.gates === 'object'
    for (const [id, st] of Object.entries(idx.ids || {})) seen.set(Number(id), String(st))
    if (hasGates) {
      for (const [id, g] of Object.entries(idx.gates)) gates.set(Number(id), g)
      for (const [id, ms] of Object.entries(idx.mtimes || {})) modified.set(Number(id), Number(ms))
      if (Array.isArray(idx.recent)) recent = idx.recent.slice(0, RECENT_LIMIT)
    } else {
      seen.clear()
      log('index has no certification gates, re-reading probes')
    }
    console.log(`loaded index: ${seen.size} entries (${indexPath})`)
  } catch (e) {
    console.warn(`index unreadable, rebuilding: ${e?.message || e}`)
    seen.clear()
    gates.clear()
    modified.clear()
  }
}

// `probe-index.json` is the file everything else should read. Written whole each time because
// at ~120 KB that is cheaper and far simpler than maintaining an append log with corrections.
function writeIndex () {
  const ids = {}
  const rankMap = {}
  const gateMap = {}
  const mtimeMap = {}
  for (const [id, st] of seen) {
    ids[id] = st
    const r = ranks.get(id)
    if (r != null) rankMap[id] = r
    const g = gates.get(id)
    if (g) gateMap[id] = g
    const ms = modified.get(id)
    if (ms != null) mtimeMap[id] = ms
  }
  const tmp = indexPath + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify({
    updatedAt: new Date().toISOString(),
    corpus: path.basename(args.dir),
    metric: GATE_METRIC,
    probed: seen.size,
    total,
    ids,
    gates: gateMap,
    mtimes: mtimeMap,
    recent,
    // Ranks ride along so a reader needs nothing but this file — the library is 30 MB and
    // parsing it for a rank lookup was the last thing keeping the dashboard slow.
    ranks: rankMap
  }))
  // Rename so a reader never catches a half-written index — but on Windows a rename onto a
  // file another process has open fails outright, and the dashboard reads this one every few
  // seconds. That collision killed two watchers before it was diagnosed: the node child was
  // simply gone, a stale index looked live, and a `.tmp` left on disk was the only clue.
  // Retry briefly, and treat a persistent failure as "skip this tick", never as fatal.
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, indexPath)
      return
    } catch (e) {
      if (attempt >= 5) {
        log(`index rename failed after ${attempt} retries, will retry next tick: ${e?.code || e?.message || e}`)
        return
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120)
    }
  }
}

function runManifestMatchesLibrary (snapshot) {
  const manifest = readJsonFile(path.join(args.dir, 'benchmark-manifest.json'))
  return !!snapshot?.sha256 && manifest?.library?.sha256 === snapshot.sha256
}

/** The launch lease is advisory only for display state; an unreadable lease is fail-closed. */
function freshResetLaunchPending () {
  if (!fs.existsSync(launcherLockPath)) return false
  const lock = readJsonFile(launcherLockPath)
  return !lock || lock?.resetRequested === true
}

function clearObservedCorpus () {
  seen.clear()
  gates.clear()
  modified.clear()
  recent = []
  try { fs.unlinkSync(liveNowPath) } catch (_) {}
}

function refreshRanks () {
  let resetChanged = false
  if (resetLaunchAwaitingManifestChange) {
    if (manifestFileSignature() === resetBaselineManifestSignature) return false
    resetLaunchAwaitingManifestChange = false
    clearObservedCorpus()
    waitingForCurrentRun = true
    resetChanged = true
    log('probe reset observed -> waiting for its replacement run manifest')
  }
  const nextFile = rankLibraryFile(args.dir)
  const sourceChanged = (nextFile?.signature || null) !== (rankFile?.signature || null)
  if (!sourceChanged && rankSnapshot) {
    if (waitingForCurrentRun && runManifestMatchesLibrary(rankSnapshot)) {
      waitingForCurrentRun = false
      log(`accepted fresh run manifest for ${path.basename(rankSnapshot.file)}`)
    }
    return resetChanged
  }

  // Retry a briefly partial export even when its stat identity has not changed yet.
  const nextSnapshot = loadRanks(nextFile)
  if (!sourceChanged && !nextSnapshot) return false

  rankFile = nextFile
  rankSnapshot = nextSnapshot
  ranks = nextSnapshot?.ranks || new Map()
  total = ranks.size
  if (sourceChanged) {
    resetLaunchAwaitingManifestChange = false
    clearObservedCorpus()
    waitingForCurrentRun = true
    log(nextSnapshot
      ? `library source changed → waiting for its strict run manifest (${path.basename(nextSnapshot.file)})`
      : 'library source removed or incomplete → cleared live corpus state')
  }
  if (rankSnapshot && waitingForCurrentRun && runManifestMatchesLibrary(rankSnapshot)) {
    waitingForCurrentRun = false
    log(`accepted fresh run manifest for ${path.basename(rankSnapshot.file)}`)
  }
  return sourceChanged || resetChanged
}

function rememberRecent (record) {
  if (!record?.id) return
  recent = [record, ...recent.filter((r) => r.id !== record.id)]
    .sort((a, b) => String(b.probedAt || '').localeCompare(String(a.probedAt || '')))
    .slice(0, RECENT_LIMIT)
}

function writeLiveNow (record) {
  if (!record) return
  const tmp = liveNowPath + '.tmp'
  try {
    fs.writeFileSync(tmp, JSON.stringify({
      updatedAt: new Date().toISOString(),
      last: record,
      recent
    }, null, 2))
    fs.renameSync(tmp, liveNowPath)
  } catch { /* dashboard will pick it up next tick */ }
}

/** @returns {number} how many corpus/probe changes were observed this tick */
function scan () {
  const corpusChanged = refreshRanks()
  // A source swap must be paired with a strict manifest for the same library bytes before
  // any probe file is allowed back into the live view. This catches the interval between a
  // launcher's source archive/new export and the runner's later `--reset` of old probes.
  if (waitingForCurrentRun || !rankSnapshot) return corpusChanged ? 1 : 0
  let changed = corpusChanged ? 1 : 0
  let newest = null
  let newestMtime = 0
  const present = new Set()
  for (const f of fs.readdirSync(args.dir)) {
    const match = /^probe-(\d+)\.json$/.exec(f)
    if (!match) continue
    const id = Number(match[1])
    if (!Number.isSafeInteger(id) || id <= 0 || match[1] !== String(id) || !ranks.has(id)) continue
    present.add(id)
    try {
      const probePath = path.join(args.dir, f)
      const mtimeMs = fs.statSync(probePath).mtimeMs
      if (seen.has(id) && gates.has(id) && modified.get(id) === mtimeMs) continue
      const j = JSON.parse(fs.readFileSync(probePath, 'utf8'))
      if (Number(j?.id) !== id) {
        present.delete(id)
        continue
      }
      const gate = classifyProbeGates(j)
      seen.set(id, String(j.status || 'other'))
      gates.set(id, compactGate(gate))
      modified.set(id, mtimeMs)
      const record = liveNowRecord(j, gate, ranks.get(id) ?? null)
      rememberRecent(record)
      if (mtimeMs >= newestMtime) {
        newestMtime = mtimeMs
        newest = record
      }
      changed++
    } catch { /* mid-write; picked up next tick */ }
  }
  // `--reset` archives/deletes probe files while a watcher may already be attached. The old
  // index must not survive as fake progress in the fresh run just because this incremental
  // scanner only used to add files. Remove only IDs that are truly absent from the directory;
  // a present but mid-write file retains its prior record until the next readable tick.
  let removed = false
  for (const id of seen.keys()) {
    if (present.has(id)) continue
    seen.delete(id)
    gates.delete(id)
    modified.delete(id)
    changed++
    removed = true
  }
  if (removed) {
    recent = recent.filter((record) => present.has(Number(record?.id)))
    // The launcher removes this view during --reset, but make a long-running attached
    // watcher self-healing too. Otherwise an old title can remain on the quiet dashboard
    // even after its probe row and index were correctly discarded.
    if (!recent.length) {
      try { fs.unlinkSync(liveNowPath) } catch (_) {}
    }
  }
  if (newest) writeLiveNow(newest)
  return changed
}

function snapshot () {
  const status = {
    ok: 0, miss: 0, fixed: 0, index_empty: 0, official_upload: 0,
    not_yet_released: 0, cancelled: 0, skipped: 0, unsupported_format_music: 0,
    unproven_source_failure: 0, unproven_metadata_failure: 0, other: 0
  }
  const gateCounts = emptyGateCounts()
  const bands = BANDS.map((to) => ({
    to,
    operationalTorrent: 0,
    officialUpload: 0,
    miss: 0,
    probed: 0,
    certified: 0,
    failed: 0,
    unproven: 0,
    official: 0,
    pass: 0,
    notPass: 0,
    unreachable: 0,
    retrying: 0
  }))
  for (const [id, st] of seen) {
    if (st in status) status[st]++
    else status.other++
    const gate = gates.get(id)
    if (gate) addGateCounts(gateCounts, gate)
    const rank = ranks.get(id)
    if (rank == null) continue
    const b = bands.find((x) => rank <= x.to)
    if (!b) continue
    b.probed++
    if (OPERATIONAL_TORRENT.has(st)) b.operationalTorrent++
    else if (st === 'official_upload') b.officialUpload++
    else if (st === 'miss') b.miss++
    if (gate?.outcome === 'certified') b.certified++
    else if (gate?.outcome === 'failed') b.failed++
    else if (gate?.outcome === 'unproven') b.unproven++
    else if (gate?.outcome === 'official') b.official++
    const verdict = gateVerdictOf(gate)?.state
    if (verdict === 'PASS') b.pass++
    else if (verdict === 'NOT_PASS') b.notPass++
    else if (verdict === 'UNREACHABLE') b.unreachable++
    else if (verdict === 'RETRYING') b.retrying++
  }
  const headline = passHeadline(gateCounts)
  const operationalTorrent = status.ok + status.fixed
  const officialUpload = status.official_upload
  const decided = operationalTorrent + officialUpload + status.miss
  const probed = seen.size
  const elapsed = (Date.now() - started) / 1000
  const mtimes = [...modified.values()].filter((n) => Number.isFinite(n)).sort((a, b) => a - b)
  const paceSlice = mtimes.slice(-Math.min(40, mtimes.length))
  const paceDt = paceSlice.length >= 2 ? (paceSlice[paceSlice.length - 1] - paceSlice[0]) / 1000 : 0
  const rate = paceDt > 1 ? (paceSlice.length - 1) / paceDt : (elapsed > 0 ? probed / elapsed : 0)
  let from = 1
  const bandOut = bands.map((b) => {
    const torrentDecided = b.operationalTorrent + b.miss
    const attempted = b.certified + b.failed + b.unproven + b.official
    const row = {
      from,
      to: b.to,
      operationalTorrent: b.operationalTorrent,
      officialUpload: b.officialUpload,
      miss: b.miss,
      probed: b.probed,
      operationalDiscoveryPct: torrentDecided > 0 ? Number((100 * b.operationalTorrent / torrentDecided).toFixed(3)) : null,
      certified: b.certified,
      failed: b.failed,
      unproven: b.unproven,
      official: b.official,
      attempted,
      certifiedPct: attempted > 0 ? Number((100 * b.certified / attempted).toFixed(2)) : null,
      // The binary headline per band: PASS / reachable (PASS + NOT PASS + RETRYING; a
      // pending retry is reachable and not yet a PASS, so it can only lower the band).
      pass: b.pass,
      notPass: b.notPass,
      unreachable: b.unreachable,
      retrying: b.retrying,
      reachable: b.pass + b.notPass + b.retrying,
      passPct: b.pass + b.notPass + b.retrying > 0
        ? Number((100 * b.pass / (b.pass + b.notPass + b.retrying)).toFixed(2)) : null
    }
    from = b.to + 1
    return row
  })
  return {
    ts: new Date().toISOString(),
    corpus: path.basename(args.dir),
    probed,
    total,
    pct: total > 0 ? Number((100 * probed / total).toFixed(3)) : null,
    status,
    operationalTorrent,
    officialUpload,
    decided,
    operationalDiscoveryPct: operationalTorrent + status.miss > 0
      ? Number((100 * operationalTorrent / (operationalTorrent + status.miss)).toFixed(3))
      : null,
    gates: gateCounts,
    // Binary headline (scripts/benchmark-verdict.mjs): PASS / reachable.
    pass: headline.pass,
    notPass: headline.notPass,
    reachable: headline.reachable,
    passPct: headline.pct,
    retrying: headline.retrying,
    unreachable: headline.unreachable,
    unreachableTotal: headline.unreachableTotal,
    notPassReasons: headline.notPassByGroup,
    // Deprecated: certified / attempted still counts the legacy official outcome.
    attempted: attemptedCount(gateCounts),
    certified: gateCounts.certified,
    certifiedPct: certifiedPct(gateCounts),
    ratePerMin: Number((rate * 60).toFixed(2)),
    elapsedSec: Math.round(elapsed),
    // Rate is measured from this watcher's own start, so it describes the run's current pace
    // rather than an average dragged down by however long the probe ran before it attached.
    etaSec: rate > 0 && total > probed ? Math.round((total - probed) / rate) : null,
    bands: bandOut
  }
}

function write (snap, why) {
  fs.appendFileSync(statsPath, JSON.stringify(snap) + '\n', 'utf8')
  fs.writeFileSync(latestPath, JSON.stringify(snap, null, 2), 'utf8')
  const totalLabel = snap.total > 0 ? snap.total : '?'
  const passLabel = snap.reachable > 0
    ? `PASS=${snap.passPct}% (${snap.pass}/${snap.reachable} reachable)`
    : 'PASS=— (nothing reachable yet)'
  console.log(
    `[${snap.ts.slice(11, 19)}] ${why} probed=${snap.probed}/${totalLabel} ` +
    `${passLabel} ` +
    `notPass=${snap.notPass} unreachable=${snap.unreachableTotal} retrying=${snap.retrying} ` +
    `rate=${snap.ratePerMin}/min`
  )
}

// `stats.jsonl` is an evidence-adjacent checkpoint log and should grow only when probes
// change. `stats-latest.json` is also the dashboard's liveness heartbeat, though: during a
// long export/mapping phase there are deliberately no probe files for many minutes. Keeping
// the latest snapshot fresh prevents a healthy watcher from being misreported as dead.
function heartbeat () {
  fs.writeFileSync(latestPath, JSON.stringify(snapshot(), null, 2), 'utf8')
  watcherLastError = null
  writeWatcherState(waitingForCurrentRun ? 'waiting_for_fresh_run' : (total > 0 ? 'running' : 'waiting_for_library'))
}

const firstChanged = scan()
writeIndex()
if (args.once) {
  write(snapshot(), 'once')
  watcherLastError = null
  writeWatcherState('completed_once')
  process.exit(0)
}

console.log(
  `watching ${args.dir} · checkpoint every ${args.every} · poll ${args.interval}s · ` +
  `total ${total} · index ${seen.size} (+${firstChanged} initial change${firstChanged === 1 ? '' : 's'})`
)
write(snapshot(), 'attach')
heartbeat()
lastMark = Math.floor(seen.size / args.every) * args.every

setInterval(() => {
  try {
    const changed = scan()
    if (!changed) {
      // Liveness has its own small heartbeat. Keep the immutable probe index untouched on
      // idle ticks so its timestamp and contents continue to mean "corpus/probe changed".
      heartbeat()
      return
    }
    writeIndex()
    watcherLastError = null
    const mark = Math.floor(seen.size / args.every) * args.every
    if (mark > lastMark) {
      lastMark = mark
      write(snapshot(), `+${args.every}`)
    } else {
      write(snapshot(), 'refresh')
    }
    writeWatcherState(waitingForCurrentRun ? 'waiting_for_fresh_run' : (total > 0 ? 'running' : 'waiting_for_library'))
  } catch (e) {
    // One failed tick is a hiccup; stopping is the actual damage.
    watcherLastError = String(e?.stack || e).slice(0, 600)
    log(`tick failed, continuing: ${watcherLastError}`)
    writeWatcherState('degraded')
  }
}, args.interval * 1000)
