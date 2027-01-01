/**
 * The files a built-in Usenet download is still writing, kept on a list beside the record of automatic downloads: when the app is
 * closed or crashes meanwhile they stay in the viewer's download folder, and the next start removes them.
 *
 * A file is removed only when it is surely the one this app made: it was noted as it was made (at a name that was free), and the
 * file at that place still has the number and the birth time it had then. Anything else there is left alone and forgotten.
 */
import fs from 'node:fs'
import path from 'node:path'
import Debug from 'debug'
import { readJsonKept, writeJsonAtomic } from '../atomicJson.js'

const debug = Debug('ui:seasonal:unfinished')

/** @param {string} file */
async function markOf (file) {
  const stats = await fs.promises.lstat(file, { bigint: true })
  return { path: file, ino: String(stats.ino), born: String(stats.birthtimeNs) }
}

/** @param {() => string} listPath where the list is kept */
export function createUnfinishedFiles (listPath) {
  /** @type {Array<{ path: string, ino: string, born: string }>} */
  let list = []
  let isRead = false
  /** What an earlier run left, as read. @returns {typeof list} */
  const readOnce = () => {
    if (isRead) return []
    const { data, unread } = readJsonKept(listPath(), { tries: 3 })
    if (unread) return []
    isRead = true
    const left = (Array.isArray(data?.files) ? data.files : []).filter((one) => typeof one?.path === 'string' && one.ino && one.born)
    list = [...left, ...list]
    return left
  }
  // Not written over while it cannot be read.
  const save = () => {
    readOnce()
    if (!isRead) return
    try { writeJsonAtomic(listPath(), { files: list }) } catch (error) { debug('the list could not be saved', error) }
  }
  const forget = (/** @type {typeof list} */ gone) => {
    if (!gone.length) return
    list = list.filter((one) => !gone.includes(one))
    save()
  }
  return {
    /** A file was just made, at a name that was free. @param {string} file */
    async made (file) {
      try {
        list.push(await markOf(file))
        save()
      } catch (error) { debug('an unfinished file was not noted', error) }
    },
    /** A download is over: its files that are gone leave the list. One that could not be removed is tried again at the next start. @param {string[]} files */
    async over (files) {
      forget(list.filter((one) => files.includes(one.path) && !fs.existsSync(one.path)))
    },
    /** At the app's start: what an earlier run left unfinished is removed. @returns {Promise<number>} how many files */
    async clean () {
      let removed = 0
      const done = []
      for (const one of readOnce()) {
        try {
          const now = await markOf(one.path)
          if (now.ino === one.ino && now.born === one.born) {
            await fs.promises.rm(one.path, { force: true })
            removed++
          }
          done.push(one)
        } catch (error) {
          // Gone from a folder that is there. A folder that is not (a drive not plugged in) is looked at again at the next start.
          if (error?.code === 'ENOENT' && fs.existsSync(path.dirname(one.path))) done.push(one)
          else debug('an unfinished file could not be removed', error)
        }
      }
      forget(done)
      return removed
    }
  }
}
