/**
 * The note that this app is a fork (owner 2026-11-12: "repoint to mine except donations but make a popup that says that this is
 * a fork of the origina lauthor app go supoort them"). The app's project links point at the fork; the donate / support link stays
 * with the original author, and this note says so once and invites the viewer to support them.
 *
 * Shown once per install: at the first start that has it, a little after the app opens, and never on top of a question that is
 * already on screen (the download-folder question, a link's question, an extension's) or over a page opened above the app (a
 * show's page, the release window): it waits and tries again. It stays half a minute. It is not shown
 * a second time by itself; the same words stay readable in Settings → App.
 *
 * Pure: the storage, the screen, the timer and the pop-up are given. Selftest: scripts/fork-notice-selftest.mjs.
 */

/** The original author's support page: where the app's Donate entries go too. */
export const ORIGINAL_SUPPORT_URL = 'https://github.com/sponsors/RockinChaos/'

export const FORK_NOTICE = Object.freeze({
  title: 'This is a fork of Shiru',
  /** The card in Settings → App that carries the same words. */
  cardTitle: 'About this version',
  text: 'This version is built on the original Shiru by RockinChaos, with changes of its own. The original author wrote most of this app. If you like it, please support them.',
  support: 'Support the original author',
  close: 'Close'
})

/** After the app opens, and between tries while a question is on screen. */
export const FIRST_MS = 30_000
export const RETRY_MS = 15_000
/** A start that stays busy this many tries shows nothing; the next start tries again. */
export const MAX_TRIES = 20

/**
 * @param {{
 *   seen: () => boolean,
 *   markSeen: () => void,
 *   busy: () => boolean,
 *   show: (words: typeof FORK_NOTICE) => void,
 *   setTimer?: (fn: () => void, ms: number) => any
 * }} deps `busy`: a question or a window that asks something is on screen
 * @returns {{ start: () => void }}
 */
export function createForkNotice ({ seen, markSeen, busy, show, setTimer = setTimeout }) {
  let started = false
  let tries = 0
  function attempt () {
    if (seen()) return
    if (busy()) {
      if (++tries < MAX_TRIES) setTimer(attempt, RETRY_MS)
      return
    }
    // Marked before it is drawn: a pop-up that fails to draw is not tried again at every start.
    markSeen()
    show(FORK_NOTICE)
  }
  return {
    start () {
      if (started || seen()) return
      started = true
      setTimer(attempt, FIRST_MS)
    }
  }
}
