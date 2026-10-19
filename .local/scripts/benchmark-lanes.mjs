/*
 * Probe lanes for a certified run: one coordinator process, N worker processes.
 *
 * Every probe resets process-wide state (host breakers, the strict transport recorder,
 * SeaDex/relations memory), so rows cannot share a process concurrently. A row's time is
 * ~60% search cascade and ~40% everything else (target build, delivery walk, metadata,
 * scrapes, retry waits). Lanes overlap only that second part: a worker must hold the
 * cascade token, granted by the coordinator one at a time, for the whole of
 * `cascadeSearch`. So nyaa, sukebei, Anime Tosho, SeaDex and TsukiHime see exactly one
 * search at a time with the production pacing, as in a serial run, and no row's search
 * shares its host budgets with another row's search. The token is taken before the cascade
 * starts its per-host deadlines, and the runtime clock is pinned per corpus, so waiting for
 * it cannot change a decision.
 *
 * The coordinator alone owns the corpus lock, the manifest, `catalog.json`, `entries.jsonl`
 * and `PROGRESS.md`; a worker writes only its rows' atomic `probe-<id>.json` checkpoints and
 * their content-addressed evidence. Rows are handed out in workload order; the coordinator
 * holds every other worker until one row is terminal, so the corpus's pinned relations
 * artifact is captured by exactly one row (as in a serial run).
 */
import { fork } from 'node:child_process'
import os from 'node:os'
import readline from 'node:readline'

export const LANE_WORKER_ENV = 'SHIRU_PROBE_LANE_WORKER'
export const LANE_LOCK_TOKEN_ENV = 'SHIRU_PROBE_LANE_LOCK_TOKEN'
export const MAX_PROBE_LANES = 4

/** @returns {number} */
export function parseLaneCount (value) {
  const lanes = Number(value)
  if (!Number.isSafeInteger(lanes) || lanes < 1 || lanes > MAX_PROBE_LANES) {
    throw new Error(`--lanes must be an integer from 1 to ${MAX_PROBE_LANES}`)
  }
  return lanes
}

/** True in a worker forked by `runProbeLanes` (it has the IPC channel and the env marker). */
export function isLaneWorker () {
  return process.env[LANE_WORKER_ENV] === '1' && typeof process.send === 'function'
}

// ---------------------------------------------------------------- worker side

let workerSeq = 0
const workerWaiters = new Map()
let workerListening = false

function workerRequest (type, extra = {}) {
  if (!workerListening) {
    workerListening = true
    process.on('message', (message) => {
      const waiter = workerWaiters.get(message?.seq)
      if (!waiter) return
      workerWaiters.delete(message.seq)
      waiter(message)
    })
  }
  const seq = ++workerSeq
  return new Promise((resolve) => {
    workerWaiters.set(seq, resolve)
    process.send({ ...extra, type, seq })
  })
}

/**
 * Run `operation` (one row's search cascade) holding the corpus-wide cascade token. Outside
 * a lane worker this is a plain call.
 * @template T
 * @param {() => Promise<T>} operation
 * @returns {Promise<T>}
 */
export async function withCascadeToken (operation) {
  if (!isLaneWorker()) return operation()
  await workerRequest('acquire')
  try {
    return await operation()
  } finally {
    process.send({ type: 'release' })
  }
}

/** Next row id for this worker, or null when the coordinator has none left. */
export async function nextLaneEntryId () {
  const reply = await workerRequest('next')
  return reply?.id == null ? null : Number(reply.id)
}

/** Hand a saved probe row (one attempt) to the coordinator, which records it. */
export function sendLaneRow (result) {
  process.send({ type: 'row', result })
}

/** This entry is finished (all attempts done; its saved rows were sent before). */
export async function reportLaneResult (id) {
  await workerRequest('result', { id: Number(id) })
}

/** Close the IPC channel so the worker can exit once its work is done. */
export function finishLaneWorker () {
  if (isLaneWorker()) process.disconnect()
}

// ---------------------------------------------------------------- coordinator side

/**
 * Fork `lanes` workers re-running this script with the same argv and execArgv, hand them
 * `ids` in order and grant the cascade token one at a time. Every saved probe row goes to
 * `onRow` and every finished entry to `onResult`, serially in arrival order (a worker's
 * rows always arrive before its entry's result). Worker output is forwarded line by line,
 * so the launcher's log keeps whole lines.
 *
 * @param {{
 *   lanes: number,
 *   ids: number[],
 *   lockToken: string,
 *   onRow: (row: any) => void,
 *   onResult: (id: number) => boolean | void,
 *   holdUntil?: (id: number) => boolean,
 *   script?: string,
 *   argv?: string[]
 * }} opts `onResult` returning true stops dispatching (a stop condition such as a
 * retryable row in a non-complete scan). `holdUntil(id)` returning true releases the
 * other workers; until then only one row is in flight.
 * @returns {Promise<{ failed: { lane: number, code: number|null, signal: string|null } | null }>}
 */
export async function runProbeLanes ({
  lanes,
  ids,
  lockToken,
  onRow,
  onResult,
  holdUntil = () => true,
  script = process.argv[1],
  argv = process.argv.slice(2)
}) {
  const queue = ids.slice()
  let released = false
  let inFlight = 0
  let stopped = false
  let failed = null
  const parked = [] // [worker, seq] waiting for a row
  const tokenWaiters = [] // [worker, seq]
  let tokenHolder = null
  const workers = []

  // The cascade is the run's critical path: on a busy machine the token holder keeps the CPU a serial run would have,
  // and the other workers take what is left (their work is not on the critical path).
  const setPriorities = () => {
    for (const worker of workers) {
      if (!worker.pid || worker.exitCode != null) continue
      try {
        os.setPriority(worker.pid, !tokenHolder || worker === tokenHolder ? os.constants.priority.PRIORITY_NORMAL : os.constants.priority.PRIORITY_BELOW_NORMAL)
      } catch {}
    }
  }
  const grantToken = () => {
    if (tokenHolder || !tokenWaiters.length) return setPriorities()
    const [worker, seq] = tokenWaiters.shift()
    if (!worker.connected) return grantToken()
    tokenHolder = worker
    setPriorities()
    worker.send({ seq, granted: true })
  }
  const dispatch = () => {
    while (parked.length) {
      const canStart = !stopped && queue.length && (released || inFlight === 0)
      if (!canStart && !(stopped || !queue.length)) return
      const [worker, seq] = parked.shift()
      if (!worker.connected) continue
      if (canStart) {
        inFlight++
        worker.send({ seq, id: queue.shift() })
      } else {
        worker.send({ seq, id: null })
      }
    }
  }

  const finished = []
  for (let lane = 0; lane < lanes; lane++) {
    const worker = fork(script, argv, {
      execArgv: process.execArgv,
      env: { ...process.env, [LANE_WORKER_ENV]: '1', [LANE_LOCK_TOKEN_ENV]: lockToken },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc']
    })
    workers.push(worker)
    // A send racing a worker's exit is reported here; the exit handler below decides.
    worker.on('error', (error) => process.stderr.write(`[lanes] worker ${lane}: ${error?.message || error}\n`))
    readline.createInterface({ input: worker.stdout }).on('line', (line) => process.stdout.write(line + '\n'))
    readline.createInterface({ input: worker.stderr }).on('line', (line) => process.stderr.write(line + '\n'))
    worker.on('message', (message) => {
      if (message?.type === 'next') {
        parked.push([worker, message.seq])
        dispatch()
      } else if (message?.type === 'acquire') {
        tokenWaiters.push([worker, message.seq])
        grantToken()
      } else if (message?.type === 'release') {
        if (tokenHolder === worker) tokenHolder = null
        grantToken()
      } else if (message?.type === 'row') {
        onRow(message.result)
      } else if (message?.type === 'result') {
        inFlight--
        if (onResult(message.id) === true) stopped = true
        if (!released && holdUntil(message.id)) released = true
        worker.send({ seq: message.seq })
        dispatch()
      }
    })
    finished.push(new Promise((resolve) => {
      worker.on('exit', (code, signal) => {
        if (tokenHolder === worker) {
          tokenHolder = null
          grantToken()
        }
        if ((code !== 0 || signal) && !failed) {
          failed = { lane, code, signal }
          stopped = true
          queue.length = 0
          for (const other of workers) if (other !== worker && other.exitCode == null) other.kill()
        }
        dispatch()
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
  return { failed }
}
