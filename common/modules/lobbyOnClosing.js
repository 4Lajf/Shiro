/**
 * The app is closing while the viewer is in a Watch Together lobby: the lobby is left the way the page's own button leaves
 * it, so a host's signed word that it leaves reaches its members ("{host} left.", and the next member hosts at once) before
 * the app is gone. The main process waits for the answer for a moment (electron/src/main/closingWord.js).
 *
 * @param {{ onClosing: (callback: () => void) => void, closingDone: () => void }} bridge the app's calls (bridge.js `ELECTRON`)
 * @param {() => ({ isHost?: boolean, leave: () => Promise<any> } | null | undefined)} lobby the lobby the viewer is in, if any
 * @param {{ wait?: (ms: number) => Promise<any> }} [o] `wait`: the pause after a host's word, for the network to carry it
 */
export function leaveLobbyOnClosing (bridge, lobby, { wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  // (A window with none of the app's closing calls, an older shell: there is nobody to answer.)
  if (typeof bridge?.onClosing !== 'function' || typeof bridge.closingDone !== 'function') return
  bridge.onClosing(async () => {
    try {
      const client = lobby()
      if (!client) return
      const hosting = client.isHost === true
      await client.leave()
      // Signed and handed to the connections; a moment for them to carry it.
      if (hosting) await wait(250)
    } catch (_) {
      // The app closes whatever happened here.
    } finally {
      bridge.closingDone()
    }
  })
}
