/**
 * The note that this app is a fork (owner 2026-11-12: "repoint to mine except donations but make a popup that says that this is
 * a fork of the origina lauthor app go supoort them"; later that day: "show this is a fork of shiru only on donate clicking").
 * The app's project links point at the fork; the donate / support link stays with the original author.
 *
 * Shown only when the viewer presses a Donate entry (the sidebar's, the Settings list's, the update window's): the press shows the
 * note, and the note's own button opens the original author's support page. Nothing is shown at a start and nothing by itself.
 * The same words stay readable in Settings → App (owner, later still: "actually leave there too").
 *
 * Pure: the pop-up and the page opener are given. Selftest: scripts/fork-notice-selftest.mjs.
 */

/** The original author's support page: where the note's button goes. */
export const ORIGINAL_SUPPORT_URL = 'https://github.com/sponsors/RockinChaos/'

export const FORK_NOTICE = Object.freeze({
  title: 'This is a fork of Shiru',
  /** The card in Settings → App that carries the same words. */
  cardTitle: 'About this version',
  text: 'This version is built on the original Shiru by RockinChaos, with changes of its own. The original author wrote most of this app. If you like it, please support them.',
  support: 'Support the original author',
  close: 'Close'
})

/**
 * @param {{
 *   show: (note: typeof FORK_NOTICE & { onSupport: () => void }) => void,
 *   open: (url: string) => void
 * }} deps `show` draws the note; `open` opens a page outside the app
 * @returns {{ donate: () => void }}
 */
export function createForkNotice ({ show, open }) {
  return {
    /** A Donate entry was pressed: the note, and the support page only from the note's own button. */
    donate () {
      show({ ...FORK_NOTICE, onSupport: () => open(ORIGINAL_SUPPORT_URL) })
    }
  }
}
