/**
 * The app is closing: the page is told first and given a moment to say its last word.
 *
 * A Watch Together host that closes the app tells its members so (a signed hand-over, common/modules/lobbyHost.js `leaving`):
 * they then read "{host} left." and the next member hosts at once. Without it they would wait ten seconds and read
 * "{host} could not be reached." (coordinator 2026-11-12: "left" is shown only when the host's own signed leave reached the
 * member). The page answers when it is done (common/modules/lobbyOnClosing.js); a page that never answers holds the app
 * back for `ms` at most.
 *
 * @param {{ window: any, ipc: { once: Function, removeListener: Function }, ms?: number }} o `window`: the app's main
 *   window; `ipc`: Electron's ipcMain
 * @returns {Promise<boolean>} whether the page answered
 */
export function tellPageClosing ({ window, ipc, ms = 1000 }) {
  return new Promise((resolve) => {
    let contents = null
    try { contents = window && !window.isDestroyed() ? window.webContents : null } catch (_) {}
    if (!contents || contents.isDestroyed?.()) return resolve(false)
    const done = () => { clearTimeout(timer); resolve(true) }
    const timer = setTimeout(() => { ipc.removeListener('electron:closingDone', done); resolve(false) }, ms)
    ipc.once('electron:closingDone', done)
    try {
      contents.send('electron:onClosing')
    } catch (_) {
      clearTimeout(timer)
      ipc.removeListener('electron:closingDone', done)
      resolve(false)
    }
  })
}
