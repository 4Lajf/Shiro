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
