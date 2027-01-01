import { dirname, join } from 'node:path'
import { existsSync, mkdirSync, unlinkSync } from 'node:fs'
import { readJsonKept, writeJsonAtomic } from './atomicJson.js'

class Store {
  /**
   * @param {string} path
   * @param {string} fileName
   * @param {{}} defaults
   */
  constructor (path, fileName, defaults) {
    this.path = join(path, fileName)
    this.defaults = defaults || {}
    try {
      if (!existsSync(dirname(this.path))) mkdirSync(dirname(this.path), { recursive: true })
    } catch {}
    const { data, unread } = readJsonKept(this.path, { tries: 3 })
    this.data = { ...this.defaults, ...data }
    /** The file is there but could not be read: nothing is written over it, and it is asked for again at every use. */
    this.unread = unread
    /** What was set meanwhile, put on top of the file once it can be read. @type {Set<string>} */
    this.waiting = new Set()
    /** @type {Array<() => void>} */
    this.readLate = []
  }

  /** Called once when a file that could not be read at the start was read after all. @param {() => void} fn */
  onReadLate (fn) {
    if (this.unread) this.readLate.push(fn)
  }

  readAgain () {
    if (!this.unread) return
    const { data, unread } = readJsonKept(this.path)
    if (unread) return
    this.unread = false
    const waiting = Object.fromEntries([...this.waiting].map((key) => [key, this.data[key]]))
    this.waiting.clear()
    this.data = { ...this.defaults, ...data, ...waiting }
    for (const fn of this.readLate.splice(0)) fn()
  }

  /**
   * @param {string} key
   */
  get (key) {
    this.readAgain()
    return this.data[key]
  }

  /**
   * @param {string} key
   * @param {string} val
   */
  set (key, val) {
    this.readAgain()
    this.data[key] = val
    if (this.unread) {
      this.waiting.add(key)
      return
    }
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

export default Store
