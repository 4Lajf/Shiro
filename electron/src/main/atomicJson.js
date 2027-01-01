import fs from 'node:fs'
import path from 'node:path'

/**
 * Safely parse a JSON file from disk, returning `null` if missing or corrupt.
 * @param {string} filePath
 */
export function readJsonSafe (filePath) {
  try {
    if (fs.existsSync(filePath)) return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch {}
  return null
}

/** Waits without giving the thread away: only the app's start uses it, for a file another program holds for a moment. */
function pause (ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } catch {}
}

/**
 * Read a JSON file that is going to be written again, telling "not there" from "could not be read": written over, the second would
 * be lost. A file that is damaged is copied beside itself first (`<name>.unreadable-<time>`) and then counts as not there.
 * @param {string} filePath
 * @param {{ tries?: number, waitMs?: number }} [opts] `tries`: how often a file that cannot be read is asked for before giving up
 * @returns {{ data: Record<string, any> | null, unread: boolean }} `unread`: it is there and must not be written over
 */
export function readJsonKept (filePath, { tries = 1, waitMs = 60 } = {}) {
  for (let left = tries; ; left--) {
    let text
    try {
      text = fs.readFileSync(filePath, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') return { data: null, unread: false }
      if (left <= 1) return { data: null, unread: true }
      pause(waitMs)
      continue
    }
    try {
      const data = JSON.parse(text)
      if (data && typeof data === 'object' && !Array.isArray(data)) return { data, unread: false }
    } catch {}
    try {
      fs.copyFileSync(filePath, `${filePath}.unreadable-${Date.now()}`)
      return { data: null, unread: false }
    } catch {
      return { data: null, unread: true }
    }
  }
}

/**
 * Atomically write JSON data to `filePath` via a PID-scoped temp file and rename.
 * @param {string} filePath
 * @param {any} data
 * @param {{ pretty?: boolean }} [opts]
 */
export function writeJsonAtomic (filePath, data, { pretty = false } = {}) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp.${process.pid}`
  const text = pretty ? JSON.stringify(data, null, 2) + '\n' : JSON.stringify(data)
  fs.writeFileSync(tmp, text)
  fs.renameSync(tmp, filePath)
}
