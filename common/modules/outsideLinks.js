/**
 * What the app hands to the system, and where its own window may go (security audit 2026-11-11, second pass, row 21: a clicked
 * link took the app's window to a web page, which then held the app's controls). Pure, no imports: the desktop main process and
 * the page use the same functions, and the tests run them as they are.
 */

/**
 * The address for the system browser, or '' when the text is not a web address. Only http and https with a host pass: a file,
 * a program, a network share or another program's link scheme is never handed to the system.
 * @param {unknown} uri
 * @returns {string}
 */
export function webAddress (uri) {
  if (typeof uri !== 'string') return ''
  const text = uri.trim()
  if (!/^https?:\/\//i.test(text)) return ''
  try {
    const url = new URL(text)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname ? url.href : ''
  } catch {
    return ''
  }
}

/**
 * One of the app's own links (`shiru://anime/123`), as its own notifications carry them, or ''.
 * @param {unknown} uri
 * @returns {string}
 */
export function appLink (uri) {
  return typeof uri === 'string' && /^shiru:\/\/[a-z0-9]+\//i.test(uri.trim()) ? uri.trim() : ''
}

/**
 * Whether a navigation stays on the page the window already shows: a reload, or a change after `#` or `?`. Everything else
 * would put another page into a window that holds the app's controls.
 * @param {unknown} target where the window is asked to go
 * @param {unknown} current the page it shows now
 */
export function samePage (target, current) {
  try {
    const to = new URL(String(target))
    const from = new URL(String(current))
    return to.protocol === from.protocol && to.host === from.host && to.pathname === from.pathname
  } catch {
    return false
  }
}
