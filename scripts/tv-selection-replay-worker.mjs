/**
 * Warm replay worker for benchmark-unresolved-run.mjs.
 *
 * Starting Node, loading the hooks and importing the matcher graph costs more than most rows
 * take to replay. This process pays that once and then serves single-row replay jobs over IPC,
 * each producing the same files a fresh `tv-selection-replay.mjs` process would have:
 *
 *   - replay.json and its journal come from the same `replayRoster` the CLI runs;
 *   - stdout and stderr written during a job are captured and handed back for the runner to
 *     write as that row's stdout.log / stderr.log;
 *   - `blockedRequests` adds back the one blocked .wasm fetch that a fresh process makes on
 *     its first Anitomy parse (see anitomyscript-counting-shim.mjs).
 *
 * Anything a fresh process would not explain — a throw out of `replayRoster`, an uncaught
 * error or rejection, a process warning — is reported as a failed job, and the runner replays
 * that row in its own process instead.
 *
 * Launch: node --import <ws>/scripts/shiru-node-hooks-sync.mjs scripts/tv-selection-replay-worker.mjs <ws>
 * Messages in:  { type: 'job', argv }   (argv as for tv-selection-replay.mjs)
 * Messages out: { type: 'ready', ok, error? }
 *               { type: 'done', ok, error?, stdout, stderr (base64), heapUsed, idleOutput }
 * Exits when the IPC channel closes.
 */
import path from 'node:path'
import { registerHooks } from 'node:module'
import { resolveSync } from './tv-selection-replay-worker-resolve.mjs'

// Before any import that could reach `anitomyscript`: the shim must be what the matcher loads.
// In-thread hooks run last-registered first, so this one answers before the preload's
// (shiru-node-hooks-sync.mjs) mapping of `anitomyscript` to the vendor wrapper.
registerHooks({ resolve: resolveSync })

if (typeof process.send !== 'function') throw new Error('tv-selection-replay-worker.mjs must be spawned with an IPC channel')
const workspace = path.resolve(process.argv[2] || '')

/** @type {{ stdout: Buffer[], stderr: Buffer[] } | null} */
let capture = null
/** Output written outside a job (startup or between jobs): a fresh process has no such moment. */
let idle = { stdout: [], stderr: [] }
let fault = null
for (const name of /** @type {const} */ (['stdout', 'stderr'])) {
  const stream = process[name]
  stream.write = (chunk, encoding, callback) => {
    const sink = capture || idle
    sink[name].push(typeof chunk === 'string' ? Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8') : Buffer.from(chunk))
    const done = typeof encoding === 'function' ? encoding : callback
    if (typeof done === 'function') process.nextTick(done)
    return true
  }
}
const noteFault = (kind, error) => { fault ??= `${kind}: ${error?.stack || error}` }
process.on('uncaughtException', error => noteFault('uncaughtException', error))
process.on('unhandledRejection', error => noteFault('unhandledRejection', error))
// Warnings print once per process; a worker would print each only for its first row.
process.on('warning', warning => noteFault('warning', warning))
process.on('disconnect', () => process.exit(0))

const takeIdle = () => {
  const out = { stdout: Buffer.concat(idle.stdout).toString('base64'), stderr: Buffer.concat(idle.stderr).toString('base64') }
  idle = { stdout: [], stderr: [] }
  return out
}

let replayRoster
let shim
try {
  const replay = await import('./tv-selection-replay.mjs')
  shim = await import('./anitomyscript-counting-shim.mjs')
  const resolved = await import('anitomyscript')
  if (resolved.default !== shim.default) throw new Error('anitomy_shim_not_resolved')
  await replay.loadReplayRuntime(workspace)
  // Boot the parser through the blocked fetch, as a fresh process does, but outside any row.
  await shim.bootAnitomy()
  await new Promise(resolve => setImmediate(resolve))
  if (fault) throw new Error(fault)
  replayRoster = replay.replayRoster
  process.send({ type: 'ready', ok: true, pid: process.pid, idleOutput: takeIdle() })
} catch (error) {
  process.send({ type: 'ready', ok: false, error: String(error?.stack || error).slice(0, 2000), idleOutput: takeIdle() }, () => process.disconnect())
}

/**
 * A fresh process boots Anitomy on its first parse; that row's blocked count includes the
 * boot fetch. Rows after it in the same roster do not pay it again.
 */
const processEmulation = () => {
  const atStart = shim.anitomyCallCount()
  let bootedBeforeRow = false
  return {
    rowStart () { bootedBeforeRow = shim.anitomyCallCount() > atStart },
    blockedAdjustment () { return !bootedBeforeRow && shim.anitomyCallCount() > atStart ? 1 : 0 }
  }
}

let busy = false
process.on('message', async message => {
  if (message?.type !== 'job' || !replayRoster) return
  if (busy) throw new Error('worker_job_overlap')
  busy = true
  const idleOutput = takeIdle()
  capture = { stdout: [], stderr: [] }
  fault = null
  let ok = false
  let error = null
  try {
    if (!Array.isArray(message.argv) || path.resolve(String(message.argv[0])) !== workspace) throw new Error('worker_workspace_mismatch')
    await replayRoster(message.argv, { log: console.log, processEmulation })
    // Let rejections that were already pending surface before the job is called clean.
    await new Promise(resolve => setImmediate(resolve))
    ok = !fault
    if (fault) error = fault
  } catch (e) {
    error = String(e?.stack || e)
  }
  const taken = capture
  capture = null
  busy = false
  process.send({
    type: 'done',
    ok,
    error: error && error.slice(0, 2000),
    stdout: Buffer.concat(taken.stdout).toString('base64'),
    stderr: Buffer.concat(taken.stderr).toString('base64'),
    heapUsed: process.memoryUsage().heapUsed,
    idleOutput
  })
})
