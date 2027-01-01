/**
 * Where downloads go is the viewer's choice (owner 2026-11-10: "the user should be asked about the download directory use the default
 * only as fallback and clearly inform the user of the temp directory and that is only temporary and to set their own").
 *
 * Asked once, before the first download of any kind, never as a wall on the first screen. With no folder chosen, downloads go to
 * the app's temporary folder, and the Library and Settings say so with a button to choose one. Nothing already downloaded is moved.
 *
 * - A download the viewer starts by hand (a download or a play) waits for the question (`askDownloadFolderOnce`).
 * - A download the app starts by itself (AutoGrab) raises the same question (`askForAutomaticDownload`): at once, or, while an
 *   episode is being watched, when the player is left. What that download does meanwhile is `automaticDownloadMay`:
 *   on an install that holds no download yet it waits (nothing is written to the temporary folder unasked; the episode says
 *   "Waiting for you to choose where downloads go"); on an install that already downloads it goes on where it does, so an app
 *   nobody is sitting at keeps getting its episodes (owner 2026-11-10: "always" keep looking), and the viewer is asked all the same.
 * - Closing the question without an answer is no answer: it comes again at the next start, not again in this one.
 * - Clearing the chosen folder (Settings) is like a first start again: the earlier answer no longer stands, and the question comes
 *   at once (held while the player is open), so the Library and Settings do not just say "temporary folder" (open work 5.31).
 */
import { writable } from 'simple-store-svelte'
import { settings } from '@/modules/settings.js'
import { SUPPORTS } from '@/modules/support.js'
import { COMMON, ANDROID } from '@/modules/bridge.js'

/** The question on screen, if any: `done(proceed)` closes it; `true` lets the waiting download proceed, `false` cancels it. */
export const folderQuestion = writable(/** @type {{ done: (proceed?: boolean) => void } | null} */ (null))

/** The app's temporary download folder, for the texts that name it (asked from the main process once; null on Android/webOS). */
export const temporaryFolder = writable(/** @type {string | null} */ (null))
if (!SUPPORTS.isAndroid && !SUPPORTS.isWebOS) Promise.resolve(COMMON.defaultDownloadFolder?.()).then((path) => { temporaryFolder.value = path || null }).catch(() => {})

/** Whether downloads are going to the temporary folder: no folder chosen. */
export const usesTemporaryFolder = (value = settings.value) => !SUPPORTS.isAndroid && !SUPPORTS.isWebOS && !value?.torrentPathNew

let waiting = null
// Closed without an answer: not asked again until the app is started again.
let dismissed = false

/**
 * Before a download the viewer started: asks where downloads should go, once. Resolves to `true` when
 * a folder is set, the question was answered before, or on Android; resolves to `false` if the user
 * dismissed/cancelled the dialog without choosing.
 * @returns {Promise<boolean>}
 */
export function askDownloadFolderOnce () {
  if (!usesTemporaryFolder() || settings.value.downloadFolderAsked || dismissed) return Promise.resolve(true)
  if (!waiting) {
    waiting = new Promise((resolve) => {
      folderQuestion.value = {
        done: (proceed = true) => {
          folderQuestion.value = null
          waiting = null
          resolve(proceed !== false)
        }
      }
    })
  }
  return waiting
}

/**
 * What a download the app starts by itself may do about the question.
 * - 'go': there is nothing to ask (a folder is chosen, this download has a folder of its own, the question was answered, Android);
 * - 'go-and-ask': never answered, and the app already holds downloads: it goes on where they go, and the viewer is asked;
 * - 'wait': never answered and nothing downloaded yet: nothing is written until the viewer answers.
 * @param {{ ownFolder?: string | null, holdsDownloads?: boolean, value?: any }} [o] `ownFolder`: the download's own folder
 *   (AutoGrab's, from its settings); `holdsDownloads`: whether the app holds a download of any kind
 * @returns {'go' | 'go-and-ask' | 'wait'}
 */
export function automaticDownloadMay ({ ownFolder = '', holdsDownloads = false, value = settings.value } = {}) {
  if (String(ownFolder || '').trim() || !usesTemporaryFolder(value) || value?.downloadFolderAsked) return 'go'
  return holdsDownloads ? 'go-and-ask' : 'wait'
}

let heldForPlayer = false
let cachedPage = null

/**
 * A download the app started by itself asks where downloads should go: the same question, once per start, never over the player
 * (it is held until the player is left). Does nothing when there is nothing to ask, the question is already up, or it was
 * closed in this run.
 * @param {{ value: any, PLAYER?: any, subscribe: (fn: (value: any) => void) => (() => void) } | null} [page] the app's page store
 *   (navigation.js `page`); read from the app when not given
 */
export async function askForAutomaticDownload (page = null) {
  if (!usesTemporaryFolder() || settings.value.downloadFolderAsked || dismissed || waiting || heldForPlayer) return
  if (page && !cachedPage) cachedPage = page
  if (!page) {
    if (cachedPage) page = cachedPage
    else {
      try { page = cachedPage = (await import('@/modules/navigation.js')).page } catch { page = null }
    }
  }
  const watching = () => !!page && page.value === page.PLAYER
  if (!watching()) { askDownloadFolderOnce(); return }
  heldForPlayer = true
  let stop = null
  let left = false
  stop = page.subscribe(() => {
    if (left || watching()) return
    left = true
    heldForPlayer = false
    Promise.resolve().then(() => stop?.())
    askDownloadFolderOnce()
  })
}

/**
 * Whether a settings change cleared the folder the viewer had chosen (Settings, Client, Download Location emptied).
 * @param {any} before @param {any} after
 */
export const clearedFolder = (before, after) => !SUPPORTS.isAndroid && !!String(before?.torrentPathNew || '').trim() && !String(after?.torrentPathNew || '').trim()

// The folder as last seen, kept as its text: the Settings page changes the settings object in place (its tabs are bound to it), so
// a kept object would already hold the cleared folder (the train's look of 17 Nov 17:50: nothing was asked).
let lastFolder = null
settings.subscribe?.((value) => {
  const before = lastFolder
  lastFolder = String(value?.torrentPathNew || '')
  if (before === null || !clearedFolder({ torrentPathNew: before }, value)) return
  // The earlier answer was about the folder now gone: asked again, as on a first start.
  dismissed = false
  queueMicrotask(() => {
    if (settings.value?.downloadFolderAsked) settings.value = { ...settings.value, downloadFolderAsked: false }
    askForAutomaticDownload()
  })
})

/** Told when the question gets its answer (a folder, or "temporary for now"), by whichever screen. */
const answerListeners = new Set()
let unanswered = null
settings.subscribe?.((value) => {
  const now = usesTemporaryFolder(value) && !value?.downloadFolderAsked
  if (unanswered === true && !now) for (const fn of answerListeners) { try { fn() } catch { /* a listener's failure is its own */ } }
  unanswered = now
})

/**
 * Run `fn` when the question has been answered: downloads that waited for it are looked at again.
 * @param {() => void} fn @returns {() => void} stops it
 */
export function onFolderAnswer (fn) {
  answerListeners.add(fn)
  return () => answerListeners.delete(fn)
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
  if (SUPPORTS.isAndroid && typeof ANDROID?.requestFileAccess === 'function') {
    const access = await ANDROID.requestFileAccess().catch(() => ({ granted: false }))
    if (!access?.granted) return false
  }
  setDownloadFolder(path)
  return true
}
