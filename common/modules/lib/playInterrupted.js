/**
 * The browser rejects a video's play() promise when a pause or a new file comes before playback starts ("AbortError: The play()
 * request was interrupted by a call to pause()" / "... by a new load request"). Nothing is wrong: the pause or the new file is what
 * the viewer or the lobby asked for. The player's `bind:paused` (upstream's PlayerPage.svelte) calls play() without a catch, so a lobby
 * update followed quickly by a pause or a file switch left an uncaught error (Watch Together check 2026-11-11, frames mapped to the
 * player's file load). Only that rejection is marked handled; every other one still reaches the console and the checks.
 */

/** Whether a rejection is the browser's "play() was interrupted" notice. @param {unknown} reason */
export function isInterruptedPlay (reason) {
  const r = /** @type {{ name?: string, message?: string } | null} */ (reason)
  return r?.name === 'AbortError' && /^The play\(\) request was interrupted\b/.test(String(r?.message || ''))
}

let installed = false
/** Listen once for unhandled rejections and mark only the interrupted-play one handled. */
export function ignoreInterruptedPlay (target = globalThis) {
  if (installed || typeof target?.addEventListener !== 'function') return
  installed = true
  target.addEventListener('unhandledrejection', (event) => {
    if (isInterruptedPlay(event?.reason)) event.preventDefault()
  })
}
