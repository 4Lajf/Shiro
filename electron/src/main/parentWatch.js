/**
 * Ends a helper process when the process that started it is gone. The download engine runs in its own hidden window; when the app's
 * main process was killed or crashed, that window could stay behind with nothing to talk to (2026-11-10: one ran for two hours at
 * more than a full processor after its app was gone). The engine asks every `everyMs` whether its parent still exists and ends
 * itself when it does not.
 *
 * Plain Node (no Electron import), so the selftest runs it as a real orphaned process.
 * @param {{ ppid?: number, alive?: (pid: number) => boolean, exit: () => void, everyMs?: number }} o
 * @returns {() => void} stop watching
 */
export function watchParent ({ ppid = process.ppid, alive = isAlive, exit, everyMs = 2_000 }) {
  let done = false
  const timer = setInterval(() => {
    if (done || alive(ppid)) return
    done = true
    clearInterval(timer)
    exit()
  }, everyMs)
  timer.unref?.()
  return () => { done = true; clearInterval(timer) }
}

/** Whether a process with this id exists (signal 0 asks without touching it; "not permitted" still means it exists). */
export function isAlive (pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}
