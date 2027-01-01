import { join } from 'node:path'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { readJsonKept } from './atomicJson.js'
import { APPROVAL_NAMES } from '../../../common/modules/extensions/extensionApprovalStore.js'
export { APPROVAL_NAMES }

/**
 * Where the viewer's answers about extensions are kept: which code each extension was added with (its fingerprint), which
 * update was approved, which "loads more code" was accepted (common/modules/extensions/extensionPins.js).
 *
 * They used to be kept with the extensions' other records in the page's own storage. An extension's code runs in a worker
 * of that page, and a worker can open the page's storage: any extension could rewrite the fingerprints, and then no change
 * of code was ever asked about again (security audit 2026-11-12). Here they are a small file in the app's own folder,
 * written by the main process only, and the main process answers the app's window alone: a worker has no way to ask.
 *
 * `makeApprovalsFile` is the file (pure but for the disk); `registerExtensionApprovals` wires it to the app's window.
 */

const MAX_ENTRIES = 2000
const MAX_TEXT = 4096

/**
 * A record as it may be kept: a plain list of short texts by short keys. Anything else in it is left out; not a record at
 * all gives null.
 * @param {unknown} value
 * @returns {Record<string, string> | null}
 */
export function cleanRecord (value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  /** @type {Record<string, string>} */
  const clean = {}
  let kept = 0
  for (const [key, text] of Object.entries(value)) {
    if (typeof text !== 'string' || !key || key.length > MAX_TEXT || text.length > MAX_TEXT || key === '__proto__') continue
    if (++kept > MAX_ENTRIES) break
    clean[key] = text
  }
  return clean
}

/**
 * The file.
 * @param {string} folder the app's own folder
 * @param {string} [fileName]
 */
export function makeApprovalsFile (folder, fileName = 'extension-approvals.json') {
  const file = join(folder, fileName)
  /** @type {{ moved: boolean } & Record<string, any>} */
  let data = null
  /** The page was told nothing is known because the file could not be read: what it saves then is added to the file, not put in its place. */
  let unknown = false
  /** Saved while the file could not be read. @type {Record<string, Record<string, string>>} */
  const waiting = {}
  /** What is kept, or null while the file is there and cannot be read: it is never written over then (atomicJson.js). */
  const read = () => {
    if (data) return data
    const { data: saved, unread } = readJsonKept(file, { tries: 3 })
    if (unread) return null
    data = { moved: saved?.moved === true }
    for (const name of APPROVAL_NAMES) data[name] = { ...cleanRecord(saved?.[name]), ...waiting[name] }
    if (Object.keys(waiting).length) write()
    return data
  }
  const write = () => {
    // Written beside and moved into place, so a stop half-way leaves the last whole file.
    mkdirSync(folder, { recursive: true })
    writeFileSync(file + '.new', JSON.stringify(data))
    renameSync(file + '.new', file)
  }
  return {
    file,
    /** Everything kept, and whether the records from the page's storage were moved in already. Null while the file cannot be read. */
    load () {
      const all = read()
      unknown = !all
      if (!all) return null
      return { moved: all.moved, ...Object.fromEntries(APPROVAL_NAMES.map((name) => [name, { ...all[name] }])) }
    },
    /** Keep one record. False when the name is not one of the known ones or the value is not a record. */
    save (name, value) {
      const clean = APPROVAL_NAMES.includes(name) ? cleanRecord(value) : null
      if (!clean) return false
      const all = read()
      if (!all) {
        unknown = true
        waiting[name] = { ...waiting[name], ...clean }
        return false
      }
      all[name] = unknown ? { ...all[name], ...clean } : clean
      write()
      return true
    },
    /**
     * The one-time move from the page's storage: each record is taken only where nothing is kept here yet, and the move is
     * marked done, so the page's storage is never read for them again.
     * @param {Record<string, unknown>} records
     */
    moveIn (records) {
      const all = read()
      if (!all || all.moved) return false
      for (const name of APPROVAL_NAMES) {
        const clean = cleanRecord(records?.[name])
        if (clean && !Object.keys(all[name]).length) all[name] = clean
      }
      all.moved = true
      write()
      return true
    }
  }
}

/**
 * Answer the app's window, and nothing else.
 * @param {{ ipcMain: { handle: Function }, folder: string, fromApp: (event: any) => boolean }} o `fromApp`: whether a
 *   message came from the app's own window (its page, not a frame inside it)
 */
export function registerExtensionApprovals ({ ipcMain, folder, fromApp }) {
  const approvals = makeApprovalsFile(folder)
  ipcMain.handle('extension-approvals:load', (event) => fromApp(event) ? approvals.load() : null)
  ipcMain.handle('extension-approvals:save', (event, name, value) => fromApp(event) ? approvals.save(name, value) : false)
  ipcMain.handle('extension-approvals:moveIn', (event, records) => fromApp(event) ? approvals.moveIn(records) : false)
  return approvals
}
