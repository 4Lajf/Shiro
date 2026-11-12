/**
 * The two fonts the subtitle renderer falls back on, as full addresses.
 *
 * The renderer draws in a worker, and the worker fetches a font by the address it is given. Given './Roboto.ttf' it read the
 * address against a base of its own and asked for file:///D:/Roboto.ttf: the drive's root, where there is no such file (seen
 * 2026-11-12 in the packaged app on Electron 45 and in a build on Electron 42; the page logged "[object ProgressEvent]" with
 * no name on it). A subtitle file that names a font it does not carry was then drawn without the app's fallback font.
 * Both files lie beside the app's page (common/public), so their addresses are made from the page's.
 *
 * @param {string} [page] the address of the app's page
 * @returns {{ 'roboto medium': string, 'noto sans cjk regular': string }}
 */
export function fallbackFonts (page = globalThis.document?.baseURI || globalThis.location?.href || '') {
  const beside = (file) => { try { return new URL(file, page).href } catch (_) { return './' + file } }
  return { 'roboto medium': beside('Roboto.ttf'), 'noto sans cjk regular': beside('NotoSansCJK.otf') }
}
