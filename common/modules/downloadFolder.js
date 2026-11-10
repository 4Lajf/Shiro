/**
 * Where downloads go is the viewer's choice (owner 2026-11-10: "the user should be asked about the download directory use the default
 * only as fallback and clearly inform the user of the temp directory and that is only temporary and to set their own").
 *
 * Asked once, before the first download the viewer starts by hand (a download or a play), never as a wall on the first screen and
 * never for a download the app starts by itself. With no folder chosen, downloads go to the app's temporary folder, and the Library
 * and Settings say so with a button to choose one. Nothing already downloaded is moved.
 */
import { writable } from 'simple-store-svelte'
import { settings } from '@/modules/settings.js'
import { SUPPORTS } from '@/modules/support.js'
import { COMMON } from '@/modules/bridge.js'

/** The question on screen, if any: `done()` closes it and lets the waiting download go on. */
export const folderQuestion = writable(/** @type {{ done: () => void } | null} */ (null))

/** The app's temporary download folder, for the texts that name it (asked from the main process once; null on Android). */
export const temporaryFolder = writable(/** @type {string | null} */ (null))
if (!SUPPORTS.isAndroid) Promise.resolve(COMMON.defaultDownloadFolder?.()).then((path) => { temporaryFolder.value = path || null }).catch(() => {})

/** Whether downloads are going to the temporary folder: no folder chosen. */
export const usesTemporaryFolder = (value = settings.value) => !SUPPORTS.isAndroid && !value?.torrentPathNew

let waiting = null
// Closed without an answer: not asked again until the app is started again.
let dismissed = false

/**
 * Before a download the viewer started: asks where downloads should go, once. Resolves at once when a folder is set, the question
 * was answered before, or on Android (which asks for file access in its own way); otherwise when the question is closed.
 * @returns {Promise<void>}
 */
export function askDownloadFolderOnce () {
  if (!usesTemporaryFolder() || settings.value.downloadFolderAsked || dismissed) return Promise.resolve()
  if (!waiting) {
    waiting = new Promise((resolve) => {
      folderQuestion.value = { done: () => { folderQuestion.value = null; waiting = null; resolve() } }
    })
  }
  return waiting
}

/** The viewer chose a folder (the question, the Library's notice or Settings). */
export function setDownloadFolder (path) {
  settings.value = { ...settings.value, torrentPathNew: path, downloadFolderAsked: true }
}

/** "Use the temporary folder for now": the viewer's answer, so the question does not come back. */
export function keepTemporaryFolder () {
  settings.value = { ...settings.value, downloadFolderAsked: true }
}

/** Closed without an answer. */
export function dismissFolderQuestion () {
  dismissed = true
}

/** Opens the system's folder picker; true when a folder was chosen and set. */
export async function pickDownloadFolder () {
  const { path, cancelled = false } = await COMMON.pickFolder('Choose where downloads are saved')
  if (cancelled || !path) return false
  setDownloadFolder(path)
  return true
}
