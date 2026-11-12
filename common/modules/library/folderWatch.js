/**
 * The Library's side of the folder watch (half-built audit 2026-11-12, HB23; the main process's side is
 * electron/src/main/libraryWatch.js). The Library names its folders to the app's main process, again whenever the settings
 * change them, and makes its quiet scan each time the main process says something appeared or went there. So a video put
 * into a Library folder, or saved there by the viewer's Usenet app, counts as "on the device" without the Library being
 * opened or Rescan pressed.
 *
 * @param {{
 *   bridge: { watchLibraryFolders?: (roots: string[]) => any, onLibraryFoldersChanged?: (callback: () => void) => any },
 *   roots: () => string[],
 *   scan: () => Promise<any>,
 *   onSettings?: (changed: () => void) => any
 * }} o `bridge`: the app's calls (bridge.js `COMMON`); `roots`: the Library's folders now; `scan`: the quiet scan;
 *   `onSettings`: tells when the settings changed (the folders may have)
 * @returns {{ named: () => string[] }} `named`: the folders last named to the main process
 */
export function startLibraryWatch ({ bridge, roots, scan, onSettings = () => {} }) {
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
  const changed = async () => {
    if (scanning) { again = true; return }
    scanning = true
    try {
      do {
        again = false
        try { await scan() } catch (_) {}
      } while (again)
    } finally {
      scanning = false
    }
  }
  try { bridge.onLibraryFoldersChanged?.(() => { changed() }) } catch (_) {}
  name()
  try { onSettings(name) } catch (_) {}
  return { named: () => named || [] }
}
