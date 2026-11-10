/**
 * What a message to the torrent engine waits on until a port to the engine is attached.
 *
 * `close()` while no port is attached keeps the pending promise. Replacing it (as the preload did on every reconnect try) left the
 * messages sent while the engine was away waiting on a promise nothing resolves any more: a download asked for in that gap showed
 * "Queued for download" and never reached the engine (seen 2026-11-10 after an engine crash on a busy PC, where the reconnect
 * needed several tries).
 */
export function makePortGate () {
  let open = null
  let ready = new Promise((resolve) => { open = resolve })
  return {
    /** Resolves when a port is attached. Read it at the time of sending, never keep it. */
    get ready () { return ready },
    /** A port is attached: everything waiting goes out. */
    open () {
      open?.()
      open = null
    },
    /** The port is gone. Messages sent from now on wait for the next one; those already waiting keep waiting for it too. */
    close () {
      if (!open) ready = new Promise((resolve) => { open = resolve })
    }
  }
}
