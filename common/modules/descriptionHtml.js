/**
 * What a show's description may hold when it is drawn as a page (security audit 2026-11-11, second pass, row 21). The text comes
 * from AniList, where anyone can propose an edit, so it is not the app's own.
 *
 * Kept: text formatting and links. In 1,008 descriptions read from AniList on 2026-11-11 (the 350 most popular, the 350 newest and
 * 350 trending shows, less the empty ones) the only tags were `br`, `i`, `b`, `em` and one `a` with an https address; the other
 * formatting tags stay because the description also goes through Markdown, which writes them.
 * Dropped: `img` (a picture loaded from any host tells that host the viewer opened the page) and `input` (none was found, and a
 * form field has no place in a synopsis), with their attributes, and `class` and `id` (they let the text put on the app's own
 * styles, such as a layer over the whole window).
 * A link keeps only a web address (http or https) and opens in the system browser, never in the app's window.
 *
 * The update notes (routes/settings/components/Changelog.svelte, text from the original app's release notes) are cleaned with
 * the same list since 2026-11-12: they allowed `img` with any address and `input`.
 */
import { webAddress } from './outsideLinks.js'

export const DESCRIPTION_TAGS = [
  'p', 'br', 'span', 'div',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'em', 'b', 'i', 'u', 's', 'del', 'ins', 'mark',
  'ul', 'ol', 'li',
  'blockquote',
  'code', 'pre',
  'a',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'hr',
  'details', 'summary'
]

export const DESCRIPTION_ATTR = ['href', 'target', 'rel', 'title', 'align']

/**
 * For the cleaner's pass over each element: a link is left with a web address that opens outside the app, or with no address.
 * @param {{ tagName?: string, getAttribute: (name: string) => string | null, setAttribute: (name: string, value: string) => void, removeAttribute: (name: string) => void }} node
 */
export function webLinksOnly (node) {
  if (String(node?.tagName || '').toUpperCase() !== 'A') return
  const address = webAddress(node.getAttribute('href'))
  if (address) {
    node.setAttribute('href', address)
    node.setAttribute('target', '_blank')
    node.setAttribute('rel', 'noopener noreferrer')
  } else {
    node.removeAttribute('href')
    node.removeAttribute('target')
  }
}

/**
 * The link a click inside the description landed on: null when it was not on a link, '' for a link with no web address,
 * else the web address to open in the system browser.
 * @param {{ composedPath?: () => Array<any> }} event
 * @returns {string | null}
 */
export function clickedLink (event) {
  const path = typeof event?.composedPath === 'function' ? event.composedPath() : []
  const anchor = path.find((element) => String(element?.tagName || '').toUpperCase() === 'A')
  if (!anchor) return null
  return webAddress(typeof anchor.getAttribute === 'function' ? anchor.getAttribute('href') : anchor.href)
}

/**
 * Normalizes an anime synopsis so empty/blank lines (`\n\n`, `<br><br>`, whitespace-only lines, empty `<p>`) collapse
 * into a single line break while preserving intentional single new lines.
 * @param {string | null | undefined} body
 * @returns {string}
 */
export function collapseEmptyDescriptionLines (body) {
  if (!body) return ''
  return String(body)
    .replace(/\r\n?/g, '\n')
    .trim()
    .replace(/\.\.+(?=\s*$)/gm, '.')
    .replace(/\n/g, '<br>')
    .replace(/<p\b[^>]*>(?:\s|<br\s*\/?>|&nbsp;|\u00a0)*<\/p>/gi, '<br>')
    .replace(/(?:<br\s*\/?>[\s\u00a0]*(?:&nbsp;[\s\u00a0]*)*){2,}/gi, '<br>')
    .replace(/(?:<br\s*\/?>\s*)+(?=<\/?p\b)/gi, '')
    .replace(/(<\/?p\b[^>]*>)(?:\s*<br\s*\/?>)+/gi, '$1')
    .replace(/^(?:\s|&nbsp;|\u00a0|<br\s*\/?>)+|(?:\s|&nbsp;|\u00a0|<br\s*\/?>)+$/gi, '')
}
