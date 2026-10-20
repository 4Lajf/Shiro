/*
 * Speed pass S2: a probe run over P processes, each a FULL engine (`--concurrency N` shows at once,
 * its own AsyncLocalStorage contexts, its own block of egress IPs), under one coordinator.
 *
 * One Node process runs JavaScript on one core, so a pooled run with many IPs is CPU bound in one
 * process; P processes use P cores. Unlike the old lanes (`benchmark-lanes.mjs`, whose row hand-out
 * protocol deadlocked when one worker exited mid-run), nothing here is handed out row by row:
 * - the coordinator splits the pending ids ONCE, deterministically (position i of the run's order goes
 *   to process i mod P), and each child probes its own shard with its own in-process scheduler;
 * - each child owns a DISJOINT block of the run's egress IPs (the coordinator leased the block; a child
 *   checks the leases name its coordinator), so per-IP pacing never needs another process;
 * - every host that is NOT pooled (ani.zip, trackers, releases.moe, TsukiHime, Torrentio, AT storage,
 *   any direct request) leaves from the laptop's one IP: those attempts take their slots from the
 *   coordinator's ONE pacer over IPC (S5's per-host caps are therefore run-wide), exactly as lanes did;
 * - the run's response store is shared through its per-writer index files (`index-proc-<n>.jsonl`)
 *   and per-key cross-writer claims (scripts/strict-response-store.mjs), as lanes did;
 * - only the coordinator writes the run's derived views (catalog, entries.jsonl, PROGRESS.md): a child
 *   writes its rows' atomic `probe-<id>.json` checkpoints and evidence, and sends each saved row;
 * - the corpus's pinned relations artifact is captured by exactly one row: process 0 runs alone until
 *   its first terminal row (its own scan already holds one row in flight until then), and the other
 *   processes start when the coordinator hears of that row, or when process 0 exits, whichever is first.
 *
 * Liveness: the coordinator waits only for its children to exit; a child waits only for its shard, the
 * release (granted by process 0's first terminal row OR its exit) and pacer grants (a dead child's slots
 * are released). A crashed child never stops its siblings: they finish their shards, the coordinator
 * records the crash and exits 75, and the next pass (the launcher's) re-splits the rows still pending.
 * Rows and verdicts do not depend on P (each show runs in its own context, answers come from the same
 * store under the same keys, and politeness only changes when attempts start).
 *
 * Nothing here is used by the Electron app.
 */
import { fork } from 'node:child_process'
import readline from 'node:readline'
import { createHostPacer, hostPacingGroup } from '../../scripts/strict-host-pacing.mjs'

export const PROCESS_WORKER_ENV = 'SHIRU_PROBE_PROCESS_WORKER'
export const PROCESS_INDEX_ENV = 'SHIRU_PROBE_PROCESS_INDEX'
export const PROCESS_COUNT_ENV = 'SHIRU_PROBE_PROCESS_COUNT'
export const PROCESS_LOCK_TOKEN_ENV = 'SHIRU_PROBE_PROCESS_LOCK_TOKEN'
/** JSON: this child's egress block `{ ports, leaseToken, leasePid, trafficCapBytes, runCapBytes }` (labels and numbers only). */
export const PROCESS_EGRESS_ENV = 'SHIRU_PROBE_PROCESS_EGRESS'
export const MAX_PROBE_PROCESSES = 8

/** @returns {number} */
export function parseProcessCount (value) {
  const processes = Number(value)
  if (!Number.isSafeInteger(processes) || processes < 1 || processes > MAX_PROBE_PROCESSES) {
    throw new Error(`--processes must be an integer from 1 to ${MAX_PROBE_PROCESSES}`)
  }
  return processes
}

/** True in a child forked by `runProbeProcesses` (it has the IPC channel and the env marker). */
export function isProcessWorker () {
  return process.env[PROCESS_WORKER_ENV] === '1' && typeof process.send === 'function'
}

/** This child's index (0-based). */
export function processWorkerIndex () {
  const index = Number(process.env[PROCESS_INDEX_ENV])
  if (!Number.isSafeInteger(index) || index < 0 || index >= MAX_PROBE_PROCESSES) throw new Error('process worker without a process index')
  return index
}

/** This child's writer name in the run's response store. */
export function processWriterName () {
  return `proc-${processWorkerIndex()}`
}

/** This child's egress block (from its coordinator), or null. */
export function processWorkerEgress () {
  const raw = process.env[PROCESS_EGRESS_ENV]
  if (!raw) return null
  const parsed = JSON.parse(raw)
  if (!Array.isArray(parsed?.ports) || !parsed.ports.length || !parsed.ports.every(Number.isSafeInteger)) throw new Error('process worker egress block invalid')
  return parsed
}

/**
 * The deterministic split: position i of `ids` (the run's pending order) goes to process i mod P,
 * so every process starts with the run's earliest rows and the shards stay balanced.
 * @param {number[]} ids @param {number} processes @returns {number[][]}
 */
export function splitProcessShards (ids, processes) {
  const shards = Array.from({ length: processes }, () => [])
  ids.forEach((id, index) => shards[index % processes].push(Number(id)))
  return shards
}

/**
 * Disjoint egress blocks: the run's ports cut into P contiguous runs (sizes differ by at most one).
 * @param {number[]} ports @param {number} processes @returns {number[][]}
 */
export function splitProcessPorts (ports, processes) {
  if (ports.length < processes) throw new Error(`--egress-size ${ports.length} is smaller than --processes ${processes}: each process needs its own IPs`)
  const blocks = []
  let at = 0
  for (let index = 0; index < processes; index++) {
    const size = Math.floor(ports.length / processes) + (index < ports.length % processes ? 1 : 0)
    blocks.push(ports.slice(at, at + size))
    at += size
  }
  return blocks
}

// ---------------------------------------------------------------- child side

let workerSeq = 0
const workerWaiters = new Map()
const workerHandlers = new Map()
let workerListening = false
let workerFinishing = false

function listen () {
  if (workerListening) return
  workerListening = true
  process.on('message', (message) => {
    const waiter = message?.seq != null ? workerWaiters.get(message.seq) : null
    if (waiter) {
      workerWaiters.delete(message.seq)
      waiter(message)
      return
    }
    const handler = message?.type ? workerHandlers.get(message.type) : null
    if (handler) handler(message)
  })
}

function workerRequest (type, extra = {}) {
  listen()
  const seq = ++workerSeq
  return new Promise((resolve, reject) => {
    if (!process.connected) return reject(new Error('process coordinator gone'))
    workerWaiters.set(seq, resolve)
    process.send({ ...extra, type, seq })
  })
}

function workerSend (type, extra = {}) {
  if (process.connected) process.send({ ...extra, type })
}

/**
 * Start the child's side: if the coordinator goes away (killed, crashed), the child cannot report its
 * rows: `onOrphaned` persists what it can (the traffic ledger), then the child exits.
 * @param {{ onOrphaned?: () => void }} [opts]
 */
export function startProcessWorker ({ onOrphaned = () => {} } = {}) {
  listen()
  process.once('disconnect', () => {
    if (workerFinishing) return
    try { onOrphaned() } catch (_) {}
    process.exit(130)
  })
}

/** This child's shard of the run's pending ids, in the run's order. @returns {Promise<number[]>} */
export async function receiveProcessShard () {
  const reply = await workerRequest('shard')
  return Array.isArray(reply?.ids) ? reply.ids.map(Number) : []
}

/** Wait until the coordinator lets this child probe (process 0 never waits). */
export async function awaitProcessRelease () {
  if (processWorkerIndex() === 0) return
  await workerRequest('await-release')
}

/** Hand one saved row (one attempt) to the coordinator, the only writer of the derived views. */
export function sendProcessRow (result) {
  workerSend('row', { result })
}

/** One entry is finished (all its attempts done): `row` is its last saved row, or null. */
export async function reportProcessResult (id, row) {
  await workerRequest('result', { id: Number(id), hasRow: row != null })
}

/** Process 0's first terminal row: the corpus's relations artifact exists, the others may start. */
export function reportProcessTerminal (id) {
  workerSend('terminal', { id: Number(id) })
}

/** The child's own summary (stop code, resources), then the channel closes so it can exit. */
export async function finishProcessWorker (summary = {}) {
  if (!isProcessWorker()) return
  workerFinishing = true
  try { await workerRequest('done', { summary }) } catch (_) {}
  if (process.connected) process.disconnect()
}

/**
 * The run's host pacer as seen from a child: a pooled group on one of this child's IPs is paced
 * locally (the IPs are this child's alone); every other attempt (the laptop's own IP) asks the
 * coordinator's one pacer. A Retry-After pause this child's local pacer sees is recorded by the
 * coordinator (one writer of the run's pause file).
 * @param {any} pacing @param {Parameters<typeof createHostPacer>[1]} [localOpts]
 */
export function createProcessRunHostPacer (pacing, localOpts = {}) {
  const local = createHostPacer(pacing, { ...localOpts, onPause: (group, until) => workerSend('host-pause', { group, until }) })
  const pooled = (host, egress) => egress != null && Array.isArray(pacing?.perEgress) && pacing.perEgress.includes(hostPacingGroup(host, pacing))
  return {
    pacing,
    acquire (host, signal = null, opts = {}) {
      if (pooled(host, opts?.egress)) return local.acquire(host, signal, opts)
      if (signal?.aborted) return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('host_slot_aborted'))
      let abandoned = false
      const granted = workerRequest('host-acquire', { host: String(host), reportsStart: opts?.reportsStart === true }).then((reply) => {
        /** @param {number} [endMs] */
        const release = (endMs) => workerSend('host-release', { slot: reply.slot, ...(Number.isFinite(endMs) ? { endMs } : {}) })
        if (abandoned) { release(); return null }
        let released = false
        let started = false
        return Object.assign((/** @type {number} [endMs] */ endMs) => { if (!released) { released = true; release(endMs) } }, {
          notBefore: Number.isFinite(reply.notBefore) ? reply.notBefore : null,
          started: (/** @type {number} [atMs] */ atMs) => {
            if (!started && !released) {
              started = true
              workerSend('host-started', { slot: reply.slot, ...(Number.isFinite(atMs) ? { atMs } : {}) })
            }
          }
        })
      })
      if (!signal) return granted
      return new Promise((resolve, reject) => {
        const onAbort = () => { abandoned = true; reject(signal.reason instanceof Error ? signal.reason : new Error('host_slot_aborted')) }
        signal.addEventListener('abort', onAbort, { once: true })
        granted.then((release) => { signal.removeEventListener('abort', onAbort); if (release) resolve(release) }, reject)
      })
    },
    noteOutcome (host, outcome = {}) {
      if (pooled(host, outcome?.egress)) return local.noteOutcome(host, outcome)
      workerSend('host-outcome', { host: String(host), failed: outcome?.failed === true,
        retryAfterMs: Number.isFinite(outcome?.retryAfterMs) ? outcome.retryAfterMs : null })
    },
    stats: () => local.stats(),
    pauses: () => local.pauses()
  }
}

// ---------------------------------------------------------------- coordinator side

/**
 * Fork P children re-running this script with the same argv and execArgv, give each its shard and
 * environment, serve the run's one pacer for the laptop's own IP, and collect rows and results.
 * Every saved row goes to `onRow` and every finished entry to `onResult`, in arrival order (a child's
 * rows always arrive before its entry's result). Child output is forwarded line by line, unprefixed
 * (the launcher's heap-exhaustion watch reads V8's own `FATAL ERROR` lines).
 * @param {{
 *   processes: number,
 *   shards: number[][],
 *   lockToken: string,
 *   envFor?: (index: number) => Record<string, string>,
 *   onRow: (row: any) => void,
 *   onResult: (id: number, hasRow: boolean) => void,
 *   script?: string,
 *   argv?: string[],
 *   hostPacing: any,
 *   hostPausedUntil?: Record<string, number>,
 *   onHostPause?: (group: string, until: number) => void,
 *   log?: (line: string) => void
 * }} opts
 * @returns {Promise<{ failures: { index: number, code: number | null, signal: string | null }[], summaries: any[] }>}
 */
export async function runProbeProcesses ({
  processes, shards, lockToken, envFor = () => ({}), onRow, onResult, script = process.argv[1], argv = process.argv.slice(2),
  hostPacing, hostPausedUntil = {}, onHostPause = () => {}, log = (line) => console.log(line)
}) {
  if (shards.length !== processes) throw new Error('one shard per process')
  const pacer = createHostPacer(hostPacing, { pausedUntil: hostPausedUntil, onPause: onHostPause })
  /** @type {Map<number, { worker: any, release: (endMs?: number) => void }>} */
  const slots = new Map()
  let nextSlot = 0
  const releaseWorkerSlots = (worker) => {
    for (const [slot, held] of slots) if (held.worker === worker) { slots.delete(slot); held.release() }
  }
  let released = processes <= 1
  const releaseWaiters = []
  const release = (why) => {
    if (released) return
    released = true
    log(`[processes] process 0 ${why}: the other ${processes - 1} process(es) start`)
    for (const [worker, seq] of releaseWaiters.splice(0)) if (worker.connected) worker.send({ seq })
  }
  const failures = []
  const summaries = Array.from({ length: processes }, () => null)
  const workers = []
  const finished = []
  for (let index = 0; index < processes; index++) {
    const worker = fork(script, argv, {
      execArgv: process.execArgv,
      env: { ...process.env, ...envFor(index), [PROCESS_WORKER_ENV]: '1', [PROCESS_LOCK_TOKEN_ENV]: lockToken,
        [PROCESS_INDEX_ENV]: String(index), [PROCESS_COUNT_ENV]: String(processes) },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc']
    })
    workers.push(worker)
    worker.on('error', (error) => process.stderr.write(`[processes] process ${index}: ${error?.message || error}\n`))
    readline.createInterface({ input: worker.stdout }).on('line', (line) => process.stdout.write(line + '\n'))
    readline.createInterface({ input: worker.stderr }).on('line', (line) => process.stderr.write(line + '\n'))
    const reply = (message, extra = {}) => { if (worker.connected) worker.send({ seq: message.seq, ...extra }) }
    worker.on('message', (message) => {
      switch (message?.type) {
        case 'shard': reply(message, { ids: shards[index] }); break
        case 'await-release':
          if (released) reply(message)
          else releaseWaiters.push([worker, message.seq])
          break
        case 'terminal': if (index === 0) release(`saved its first terminal row (${Number(message.id)})`); break
        case 'host-acquire':
          pacer.acquire(String(message.host || ''), null, { reportsStart: message.reportsStart === true }).then((granted) => {
            if (!worker.connected) return granted()
            const slot = ++nextSlot
            slots.set(slot, { worker, release: granted })
            worker.send({ seq: message.seq, slot, ...(Number.isFinite(granted.notBefore) ? { notBefore: granted.notBefore } : {}) })
          })
          break
        case 'host-started': {
          const held = slots.get(message.slot)
          if (held?.worker === worker) held.release.started?.(Number.isFinite(message.atMs) ? message.atMs : undefined)
          break
        }
        case 'host-release': {
          const held = slots.get(message.slot)
          if (held?.worker === worker) { slots.delete(message.slot); held.release(Number.isFinite(message.endMs) ? message.endMs : undefined) }
          break
        }
        case 'host-outcome':
          pacer.noteOutcome(String(message.host || ''), { failed: message.failed === true,
            retryAfterMs: Number.isFinite(message.retryAfterMs) ? message.retryAfterMs : null })
          break
        case 'host-pause':
          if (typeof message.group === 'string' && Number.isFinite(message.until)) onHostPause(message.group, message.until)
          break
        case 'row': onRow(message.result); break
        case 'result':
          onResult(Number(message.id), message.hasRow === true)
          reply(message)
          break
        case 'done':
          summaries[index] = message.summary ?? {}
          reply(message)
          break
      }
    })
    finished.push(new Promise((resolve) => {
      worker.on('exit', (code, signal) => {
        releaseWorkerSlots(worker)
        if (code !== 0 || signal) {
          failures.push({ index, code, signal })
          log(`[processes] process ${index} exited with ${signal || `code ${code}`}; its siblings finish their shards, and the run resumes its pending rows`)
        }
        if (index === 0) release(`exited (${signal || `code ${code}`})`)
        resolve()
      })
    }))
  }
  const killAll = () => { for (const worker of workers) if (worker.exitCode == null) worker.kill() }
  process.once('exit', killAll)
  try {
    await Promise.all(finished)
  } finally {
    process.removeListener('exit', killAll)
  }
  return { failures, summaries }
}
