// I/O-only preload for immutable benchmark runners. Never changes evidence bytes.
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'

export function renameWithRetry (rename, from, to, { wait = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms), maxRetries = 40 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try { return rename(from, to) } catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= maxRetries) throw error
      wait(Math.min(250, 25 * (attempt + 1)))
    }
  }
}

const key = Symbol.for('shiru.windows.rename.retry')
if (!fs[key]) {
  const original = fs.renameSync.bind(fs)
  fs.renameSync = (from, to) => renameWithRetry(original, from, to)
  Object.defineProperty(fs, key, { value: true })
  syncBuiltinESMExports()
}
