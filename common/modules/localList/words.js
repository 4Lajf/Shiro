/**
 * The words and the one question of the list kept on this PC while signed out (R344): the warning when signing in while a list is kept here, and the
 * Settings card that counts and deletes it. The words are the item's (local-list-words, words_on_screen), decided for the owner on
 * his "just decide on a name"; nothing else is said on screen.
 *
 * Pure but for the one store the warning reads. Selftest: scripts/local-list-words-selftest.mjs.
 */
import { writable } from 'simple-store-svelte'

export const WARNING_TITLE = 'Your list on this PC'
/** @param {'AniList' | 'MyAnimeList'} service */
export const warningText = (service) => `While you're signed in, your ${service} list is shown instead of the one kept on this PC. The list on this PC stays saved and comes back when you sign out.`
export const WARNING_GO = 'Sign in'
export const WARNING_STOP = 'Cancel'

export const CARD_TITLE = 'List on this PC'
export const CARD_TEXT = 'Shows and episodes you track while signed out are kept here.'
export const CARD_DELETE = 'Delete list on this PC'
export const CONFIRM_TEXT = "Delete the list kept on this PC? This can't be undone."
export const CONFIRM_GO = 'Delete'
export const CONFIRM_STOP = 'Cancel'
export const EXPORT_XML = 'Export MAL XML'
export const EXPORT_JSON = 'Export JSON'
export const IMPORT_LIST = 'Import MAL XML / JSON'
export const IMPORTING_LIST = 'Importing...'
/** @param {number} done @param {number} total */
export const importingLine = (done, total) => `Importing... ${done} of ${total}`
export const NOT_SAVED_TITLE = 'Your list was not saved'
export const NOT_SAVED_TEXT = 'The last change to your list was not kept. This device may be out of room for it. Export your list in Settings to keep a copy, then remove shows you no longer need.'
export const CARD_EMPTY = 'No entries saved locally yet.'

/**
 * The card's count line, "{n} shows · {m} episodes watched": every show kept, and the episodes watched across them.
 * @param {{ progress?: number }[]} entries
 */
export function countLine (entries) {
  const list = Array.isArray(entries) ? entries : []
  const episodes = list.reduce((sum, e) => sum + (Number.isFinite(Number(e?.progress)) ? Math.max(0, Math.floor(Number(e.progress))) : 0), 0)
  return `${list.length} shows · ${episodes} episodes watched`
}

/**
 * The warning is shown only when signing in from signed out while a list is kept on this PC (signed in already, the kept list is not
 * the one shown, so nothing changes for it).
 * @param {{ signedIn: any, kept: number }} o
 */
export const needsWarning = ({ signedIn, kept }) => !signedIn && kept > 0

/** The warning waiting for an answer: `{ service }`, or null. */
export const signInAsk = writable(/** @type {{ service: string } | null} */ (null))
let answer = /** @type {((go: boolean) => void) | null} */ (null)

/**
 * Before a sign-in opens: true to go on. Asks with the warning when `needsWarning`, else goes on at once.
 * @param {'AniList' | 'MyAnimeList'} service
 * @param {{ signedIn: any, kept: number }} state
 * @returns {Promise<boolean>}
 */
export function askBeforeSignIn (service, state) {
  if (!needsWarning(state)) return Promise.resolve(true)
  answer?.(false)
  return new Promise((resolve) => {
    answer = resolve
    signInAsk.set({ service })
  })
}

/** The viewer's answer: Sign in (true) or Cancel (false). */
export function answerSignIn (go) {
  const done = answer
  answer = null
  signInAsk.set(null)
  done?.(!!go)
}
