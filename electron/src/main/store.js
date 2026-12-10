import { dirname, join } from 'node:path'
import { existsSync, mkdirSync, unlinkSync } from 'node:fs'
import { readJsonSafe, writeJsonAtomic } from './atomicJson.js'

class Store {
  /**
   * @param {string} path
   * @param {string} fileName
   * @param {{}} defaults
   */
  constructor (path, fileName, defaults) {
    this.path = join(path, fileName)
    this.data = parseDataFile(this.path, defaults || {})
  }

  /**
   * @param {string} key
   */
  get (key) {
    return this.data[key]
  }

  /**
   * @param {string} key
   * @param {string} val
   */
  set (key, val) {
    this.data[key] = val
    writeJsonAtomic(this.path, this.data)
  }

  /**
   * Resets the store to its default values.
   */
  reset() {
    this.data = {}
    writeJsonAtomic(this.path, this.data)
  }

  /**
   * Deletes the JSON file completely.
   */
  delete() {
    if (existsSync(this.path)) unlinkSync(this.path)
  }
}

/**
 * @param {import("fs").PathOrFileDescriptor} filePath
 * @param {any} defaults
 */
function parseDataFile (filePath, defaults) {
  try {
    if (!existsSync(dirname(filePath))) mkdirSync(dirname(filePath), { recursive: true })
  } catch {}
  const parsed = readJsonSafe(filePath)
  return parsed && typeof parsed === 'object' ? { ...(defaults || {}), ...parsed } : (defaults || {})
}

export default Store
