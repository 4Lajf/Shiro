/** How long a call may bring nothing. One request of an extension ends after 65 seconds at the latest (manager.js `portMessage`). */
const SILENT_MS = 3 * 60_000
/** How long a worker that said nothing may take to say that it is there. */
const PING_MS = 10_000
const METHODS = ['initialize', 'validate', 'updateSettings', 'hasBadModule', 'hasList', 'query', 'queryList']

/** An extension was stopped (switched off, removed, updated) or broke down: it says nothing about what it was asked. */
export class WorkerClosedError extends Error {
  name = 'WorkerClosedError'
}

/** Whether this only says that the worker was stopped on purpose, which is no failure of the extension. @param {any} error @param {any} worker */
export const wasStopped = (error, worker) => !worker?.hasCrashed && (error instanceof WorkerClosedError || error?.cause instanceof WorkerClosedError)

/**
 * The calls to an extension's worker, each of which ends. A closed worker answers nothing, and neither comlink nor the browser says so:
 * whoever asked it, just before or after, waited for good.
 * @param {Worker} worker @param {any} remote the same one, wrapped by comlink
 * @param {{ onCrash?: () => void, silentMs?: number, pingMs?: number }} [o] `onCrash`: it stopped answering, without having been stopped
 * @returns {any} worker.js' own methods, with `terminate`, `isClosed` and `hasCrashed`
 */
export function linkWorker (worker, remote, { onCrash = () => {}, silentMs = SILENT_MS, pingMs = PING_MS } = {}) {
  /** @type {Set<(error: Error) => void>} */
  const waiting = new Set()
  let isPinging = false

  const close = () => {
    if (link.isClosed) return
    link.isClosed = true
    for (const giveUp of [...waiting]) giveUp(new WorkerClosedError('The extension was stopped'))
    worker.terminate()
  }

  /** An error of the extension's own code does not end its worker, and one that ended says nothing: it is asked. */
  const ping = async () => {
    if (isPinging || link.isClosed) return
    isPinging = true
    let timer
    const isThere = await Promise.race([
      Promise.resolve().then(() => remote.hasBadModule()).then(() => true, () => true),
      new Promise((resolve) => { timer = setTimeout(() => resolve(false), pingMs) })
    ])
    clearTimeout(timer)
    isPinging = false
    if (isThere || link.isClosed) return
    link.hasCrashed = true
    close()
    onCrash()
  }

  const call = (method, args) => new Promise((resolve, reject) => {
    if (link.isClosed) return reject(new WorkerClosedError('The extension was stopped'))
    let timer
    const end = (settle) => (value) => {
      clearTimeout(timer)
      waiting.delete(giveUp)
      settle(value)
    }
    const giveUp = end(reject)
    const waitOn = () => {
      clearTimeout(timer)
      if (!waiting.has(giveUp)) return
      timer = setTimeout(() => {
        giveUp(Object.assign(new Error('The extension took too long to answer'), { name: 'TimeoutError' }))
        ping()
      }, silentMs)
    }
    waiting.add(giveUp)
    waitOn()
    // What it reports meanwhile is a sign of its work. (The copy keeps comlink's mark that it is called from the worker.)
    const given = args.map((arg) => typeof arg === 'function' ? Object.assign((...said) => { waitOn(); return arg(...said) }, arg) : arg)
    Promise.resolve().then(() => remote[method](...given)).then(end(resolve), giveUp)
  })

  const link = { isClosed: false, hasCrashed: false, terminate: close }
  for (const method of METHODS) link[method] = (...args) => call(method, args)
  worker.addEventListener?.('error', ping)
  return link
}

/**
 * Asks a worker, and once more the one that took its place when it was stopped before it answered (an update).
 * @template T
 * @param {any} worker @param {(worker: any) => Promise<T>} ask @param {() => Promise<any>} next the one there is now, if any
 * @returns {Promise<T>}
 */
export async function askWorker (worker, ask, next) {
  try {
    return await ask(worker)
  } catch (error) {
    const other = error instanceof WorkerClosedError ? await next() : null
    if (!other || other === worker) throw error
    return ask(other)
  }
}
