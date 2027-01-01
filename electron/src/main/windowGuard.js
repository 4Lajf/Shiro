/**
 * The app's windows show the app's own page and nothing else (security audit 2026-11-11, second pass, row 21: a clicked link in a
 * show description put a web page into the main window, where it held the same controls as the app's own screens).
 *
 * No `electron` import: the shell and the window's contents are passed in, so the selftest runs these in plain Node.
 */
import { webAddress, appLink, samePage } from '@/modules/outsideLinks.js'

/**
 * The app's way to hand an address to the system. Only a web address (http or https) is opened; with `appLinks`, the app's own
 * `shiro://` links too (a notification's buttons). A file, a program or another scheme is never opened.
 * @param {{ openExternal: (url: string) => Promise<void> }} shell
 * @param {{ appLinks?: boolean }} [opts]
 * @returns {(uri: unknown) => Promise<boolean>} resolves true when the address was handed over
 */
export function makeOpener (shell, { appLinks = false } = {}) {
  return async (uri) => {
    const address = webAddress(uri) || (appLinks ? appLink(uri) : '')
    if (!address) return false
    try {
      await shell.openExternal(address)
      return true
    } catch {
      return false
    }
  }
}

/**
 * The secure DNS address as Electron wants it: a template (RFC 8484), so "https://dns.example/dns-query{?dns}" keeps its braces,
 * which `URL` would encode. Empty when it is no https address.
 * @param {unknown} address
 */
export function dnsTemplate (address) {
  const raw = String(address ?? '').trim()
  try {
    const { protocol, href } = new URL(raw)
    if (protocol !== 'https:') return ''
    return /^[^\s{}]+\{[?&][\w,]+\}$/.test(raw) ? raw : href
  } catch {
    return ''
  }
}

/**
 * Keeps a window on its own page. A link that would open a new window or take the window elsewhere is stopped; when `open` is
 * given, a web link is opened with it (the system browser) instead. A reload of the page itself goes through.
 * @param {import('electron').WebContents} contents
 * @param {((uri: string) => unknown) | null} [open] the checked opener, or nothing for a window that never shows links
 */
export function guardAppWindow (contents, open = null) {
  contents.setWindowOpenHandler((details) => {
    open?.(details?.url)
    return { action: 'deny' }
  })
  const stay = (event, legacyUrl, _inPlace, legacyMainFrame) => {
    // A frame inside the page (a trailer's player) has no app controls and may go where it likes.
    if ((event?.isMainFrame ?? legacyMainFrame ?? true) === false) return
    const target = event?.url || legacyUrl
    if (samePage(target, contents.getURL())) return
    event.preventDefault()
    open?.(target)
  }
  contents.on('will-navigate', stay)
  contents.on('will-redirect', stay)
}
