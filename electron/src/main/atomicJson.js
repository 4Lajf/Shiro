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

/**
 * The settings of one feature, in a file that another program can hold for a while. Until the file was read nothing is written over it:
 * what is changed meanwhile is put on top of it once it can be.
 * @param {string} filePath
 */
export function openKeptSettings (filePath) {
  const first = readJsonKept(filePath, { tries: 3 })
  let isUnread = first.unread
  /** @type {Set<string>} */
  const changed = new Set()
  return {
    /** What the file had at the start. */
    saved: first.data,
    /** It could not be read at the start. */
    wasUnread: first.unread,
    /** The file is there but could not be read yet: the settings in use are not the viewer's. */
    get isUnread () { return isUnread },
    /**
     * The file's settings, the first time it can be read after all; null before and after that.
     * @param {Record<string, any>} current the settings in use, for what was changed meanwhile
     * @param {(saved: Record<string, any> | null) => Record<string, any> | null} [prepare] what is done to those of the file first
     */
    readLate (current, prepare = (saved) => saved) {
      if (!isUnread) return null
      const { data, unread } = readJsonKept(filePath)
      if (unread) return null
      isUnread = false
      return { ...prepare(data), ...Object.fromEntries([...changed].map((key) => [key, current[key]])) }
    },
    /** Whether `readLate` put something on top, which is still to be written. */
    get hasChanges () { return changed.size > 0 },
    /** @param {Record<string, any>} settings all of them @param {string[]} keys those this write is for */
    save (settings, keys) {
      if (isUnread) return keys.forEach((key) => changed.add(key))
      try { writeJsonAtomic(filePath, settings, { pretty: true }) } catch {}
    }
  }
}

/**
 * Something a feature was given last, kept in a file that another program can hold for a while.
 * @param {string} filePath
 */
export function openKeptCopy (filePath) {
  let { data, unread } = readJsonKept(filePath, { tries: 3 })
  return {
    /** The newest: what was put since the start, else what the file has. */
    get () {
      if (unread) {
        const late = readJsonKept(filePath)
        unread = late.unread
        data ||= late.data
      }
      return data
    },
    /** @param {Record<string, any>} next */
    put (next) {
      data = next
      if (!unread) try { writeJsonAtomic(filePath, next, { pretty: true }) } catch {}
    }
  }
}
