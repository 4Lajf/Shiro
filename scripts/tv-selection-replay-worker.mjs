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
 * error or rejection, a process warning, a non-zero `process.exitCode` — is reported as a
 * failed job, and the runner replays that row in its own process and recycles this worker.
 *
 * A fresh process exits only once its event loop is empty, so work a row leaves pending (a
 * timer, an fs request) still decides that process's exit code. A job therefore ends only when
 * every ref'd resource the row added is gone (`settle`), and the runner accepts the row only
 * after a second settle on its `ack`. A fault that arrives after the ack belongs to no row:
 * the previous row had settled, so a fresh process for it would already have exited. The next
 * job is refused instead of being run in a worker that is no longer a clean process.
 *
 * Launch: node --import <ws>/scripts/shiru-node-hooks-sync.mjs scripts/tv-selection-replay-worker.mjs <ws>
 * Messages in:  { type: 'job', argv }   (argv as for tv-selection-replay.mjs)
 *               { type: 'ack' }         (after a clean 'done': settle again and confirm)
 * Messages out: { type: 'ready', ok, error? }
 *               { type: 'done', ok, error?, stdout, stderr (base64), heapUsed, idleOutput }
 *               { type: 'acked', ok, error? }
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

/** Ref'd event-loop resources by kind: what would keep a fresh process from exiting. */
const resources = () => {
  const counts = new Map()
  for (const kind of process.getActiveResourcesInfo()) counts.set(kind, (counts.get(kind) || 0) + 1)
  return counts
}
/** What the idle worker itself holds (IPC channel, pipes); taken once the runtime is loaded. */
let baseline = new Map()
const pendingWork = () => [...resources()].some(([kind, count]) => count > (baseline.get(kind) || 0))
const tick = () => new Promise(resolve => setImmediate(resolve))
/**
 * Run what the row left pending until nothing would keep a fresh process alive, then give
 * already-rejected promises and queued warnings another turn to surface. The poll timer is
 * unref'd so it does not count itself. A row that never settles is ended by the runner's
 * timeout, as a fresh process that never exits would be.
 */
async function settle () {
  await tick()
  while (pendingWork()) {
    await new Promise(resolve => setTimeout(resolve, 5).unref())
    await tick()
  }
  await tick()
}
/** A fresh process that set a non-zero exitCode exits with it. */
const exitFault = () => process.exitCode ? `exitCode: ${process.exitCode}` : null
const currentFault = () => fault || exitFault()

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
  await tick()
  baseline = resources()
  if (currentFault()) throw new Error(currentFault())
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
/** Set after a clean 'done' until the runner's 'ack' has been answered. */
let awaitingAck = false
process.on('message', async message => {
  if (message?.type === 'ack' && awaitingAck) {
    await settle()
    awaitingAck = false
    const error = currentFault()
    process.send({ type: 'acked', ok: !error, error: error && error.slice(0, 2000) })
    return
  }
  if (message?.type !== 'job' || !replayRoster) return
  if (busy || awaitingAck) throw new Error('worker_job_overlap')
  busy = true
  const idleOutput = takeIdle()
  capture = { stdout: [], stderr: [] }
  let ok = false
  let error = null
  // Faults are never cleared: one left over from between jobs means this is no longer a clean process.
  const stale = currentFault()
  if (stale) error = `fault_between_jobs: ${stale}`
  else {
    try {
      if (!Array.isArray(message.argv) || path.resolve(String(message.argv[0])) !== workspace) throw new Error('worker_workspace_mismatch')
      await replayRoster(message.argv, { log: console.log, processEmulation })
      // As a fresh process would before exiting: run what the row left pending, then judge it.
      await settle()
      error = currentFault()
      ok = !error
    } catch (e) {
      error = String(e?.stack || e)
    }
  }
  const taken = capture
  capture = null
  busy = false
  awaitingAck = ok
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
