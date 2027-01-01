import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const FILE = 'closing.json'

/** The process is still there (one we may not touch counts as there). */
function isRunning (pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

const pause = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }

/**
 * Left by a copy that is closing. It hides its window at once but may take seconds to end, and keeps the single place for a running
 * app until then: a start in that time was handed to it, and nothing opened.
 * @param {string} folder the app's data folder
 */
export function markClosing (folder, pid = process.pid) {
  try { writeFileSync(join(folder, FILE), JSON.stringify({ pid })) } catch {} // a full disk must not stop the exit
}

/** @param {string} folder the app's data folder */
export function clearClosing (folder) {
  try { rmSync(join(folder, FILE), { force: true }) } catch {}
}

/**
 * Takes the single place for a running app. When the copy that has it is closing, this start waits until it gives the place up.
 * It holds this start still while it waits: what must be set up before the app is ready comes after it.
 * @param {() => boolean} request asks for the place
 * @param {string} folder the app's data folder
 * @param {{ maxMs?: number, running?: (pid: number) => boolean, wait?: (ms: number) => void }} [options]
 * @returns {boolean} whether this copy may run
 */
export function takePlace (request, folder, { maxMs = 60_000, running = isRunning, wait = pause } = {}) {
  let have = request()
  if (!have) {
    let pid
    try { pid = JSON.parse(readFileSync(join(folder, FILE), 'utf8'))?.pid } catch {}
    if (!Number.isInteger(pid) || pid <= 0) return false // the running copy is not closing: it shows its window
    // Asked again and again: the place is free before the process is gone, which can take long on a busy computer.
    for (let waited = 0; !have && waited < maxMs; waited += 250) {
      const ended = !running(pid)
      if (!ended) wait(250)
      have = request()
      if (ended) break // free and not ours: another start was quicker
    }
  }
  if (have) clearClosing(folder)
  return have
}
