/** The waits before each further scan the watch makes of its own, after a scan that left something not known. */
export const SCAN_AGAIN_MS = [2 * 60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000]

/**
 * The Library's side of the folder watch (half-built audit 2026-11-12, HB23; the main process's side is
 * electron/src/main/libraryWatch.js). The Library names its folders to the app's main process, again whenever the settings
 * change them, and makes its quiet scan each time the main process says something appeared or went there. So a video put
 * into a Library folder, or saved there by the viewer's Usenet app, counts as "on the device" without the Library being
 * opened or Rescan pressed.
 *
 * A scan that ends with something still not known (`again`: a file's name could not be looked up because AniList was
 * refusing requests or the app was offline, or the scan failed) is made again by itself: after 2, 5, 15 and 60 minutes, then
 * no more until the folders change again or the Library is opened. Seen 2026-11-12 in the packaged app: the page was told of
 * a new file 10 s after it was saved, and 40 s later nothing was stored for it; nothing would have looked again.
 *
 * @param {{
 *   bridge: { watchLibraryFolders?: (roots: string[]) => any, onLibraryFoldersChanged?: (callback: () => void) => any },
 *   roots: () => string[],
 *   scan: () => Promise<any>,
 *   onSettings?: (changed: () => void) => any,
 *   againMs?: number[]
 * }} o `bridge`: the app's calls (bridge.js `COMMON`); `roots`: the Library's folders now; `scan`: the quiet scan, answering
 *   `{ again: true }` when something is still not known; `onSettings`: tells when the settings changed (the folders may have);
 *   `againMs`: the waits before each further scan of its own
 * @returns {{ named: () => string[], waiting: () => boolean, scheduleAgain: (opts?: { reset?: boolean }) => boolean }} `named`:
 *   the folders last named to the main process; `waiting`: a further scan of its own is due; `scheduleAgain`: queue the next retry
 */
export function startLibraryWatch ({ bridge, roots, scan, onSettings = () => {}, againMs = SCAN_AGAIN_MS }) {
  let named = null
  const name = () => {
    let now = []
    try { now = (roots() || []).filter(Boolean) } catch (_) { now = [] }
    if (named && named.length === now.length && named.every((root, i) => root === now[i])) return
    named = now
    try { Promise.resolve(bridge.watchLibraryFolders?.(now)).catch(() => {}) } catch (_) {}
  }
  // One scan at a time; a change that comes during a scan is looked at by one more scan after it, not by one per change.
  let scanning = false
  let again = false
  // Further scans of its own, for what a scan could not find out: `tried` counts them since the folders last changed.
  let tried = 0
  let timer = null
  const scheduleAgain = ({ reset = false } = {}) => {
    if (scanning || timer) return false
    if (reset) tried = 0
    if (tried >= againMs.length) return false
    timer = setTimeout(() => { timer = null; changed() }, againMs[tried++])
    timer.unref?.()
    return true
  }
  const changed = async () => {
    if (scanning) { again = true; return }
    scanning = true
    if (timer) { clearTimeout(timer); timer = null }
    let unknown = false
    try {
      do {
        again = false
        try { unknown = (await scan())?.again === true } catch (_) { unknown = true }
      } while (again)
    } finally {
      scanning = false
    }
    if (unknown) scheduleAgain()
  }
  // The folders changed: the count of its own further scans starts over.
  try { bridge.onLibraryFoldersChanged?.(() => { tried = 0; changed() }) } catch (_) {}
  name()
  try { onSettings(name) } catch (_) {}
  return { named: () => named || [], waiting: () => !!timer, scheduleAgain }
}
