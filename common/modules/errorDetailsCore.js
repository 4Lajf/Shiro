/**
 * The raw error behind one of the app's own error lines, for the "Show error details" switch (owner 2026-11-11: "actually show raw
 * errors behind a toggle for the entire app for easier reporting bugs and debugging"). Off by default: the viewer reads the app's
 * own line and nothing else. On: the raw text is shown under that line, with a button that copies it. The raw text never replaces
 * the app's own line.
 *
 * This file is the rules alone (no store, no DOM): what the raw text of an error is, and what a pop-up message gets when the switch
 * is on. errorDetails.js applies them to every error and warning pop-up; ErrorDetails.svelte shows the same under an error line
 * on a page. Selftest: scripts/error-details-selftest.mjs.
 */

import { hideTokens } from './logSecrets.js'

/** Raw texts longer than this are cut (a stack or a whole page is no help in a pop-up); the copy button copies the same text. */
export const RAW_MAX = 1200

/**
 * An error as text, whatever it is: an Error (its name, message and status), a failed request's answer (status and status text), a
 * plain object (its message, else its JSON), a string. '' for nothing.
 * @param {unknown} raw
 * @returns {string}
 */
export function rawText (raw) {
  if (raw == null || raw === '' || raw === false) return ''
  let text = ''
  if (typeof raw === 'string') text = raw
  else if (typeof raw === 'number' || typeof raw === 'boolean') text = String(raw)
  else if (Array.isArray(raw)) text = raw.map(rawText).filter(Boolean).join('\n')
  else if (typeof raw === 'object') {
    const o = /** @type {any} */ (raw)
    const name = typeof o.name === 'string' && o.name && o.name !== 'Error' ? `${o.name}: ` : ''
    const status = Number.isFinite(Number(o.status)) && Number(o.status) > 0 ? `HTTP ${Number(o.status)}${typeof o.statusText === 'string' && o.statusText ? ` ${o.statusText}` : ''}` : ''
    const message = typeof o.message === 'string' ? o.message : Array.isArray(o.message) ? o.message.join(' ') : ''
    text = [status, `${name}${message}`.trim()].filter(Boolean).join(' · ')
    if (typeof o.url === 'string' && o.url) text = [text, o.url].filter(Boolean).join(' · ')
    if (!text) {
      try { text = JSON.stringify(o) } catch { text = String(o) }
      if (text === '{}') text = ''
    }
  } else text = String(raw)
  text = hideTokens(text).trim()
  return text.length > RAW_MAX ? `${text.slice(0, RAW_MAX)}…` : text
}

/**
 * What a pop-up message is given (svelte-sonner's options), from the options a caller passed with the raw error under `raw`.
 * Off, or no raw text, or a raw text that only repeats the message: the caller's options without `raw`. On: the raw text under
 * the description, a Copy button (unless the message has a button of its own; pressing it leaves the message open), and at
 * least 15 s on screen to read it.
 * @param {any} title the pop-up's title
 * @param {Record<string, any> | undefined} opts the caller's options, `raw` among them
 * @param {{ on: boolean, copy: (text: string) => void }} o
 * @returns {Record<string, any> | undefined}
 */
export function popupOptions (title, opts, { on, copy }) {
  if (!opts || typeof opts !== 'object' || !('raw' in opts)) return opts
  const { raw, ...rest } = opts
  const text = on ? rawText(raw) : ''
  const said = [title, rest.description].filter((t) => typeof t === 'string').join('\n')
  if (!text || said.includes(text)) return rest
  const description = [typeof rest.description === 'string' ? rest.description : '', text].filter(Boolean).join('\n')
  const needsStack = Boolean(rest.cancel) || description.length > 120 || description.split('\n').length > 2
  const toastClass = needsStack
    ? [...new Set([...String(rest.class || '').split(/\s+/).filter(Boolean), 'toast-stacked'])].join(' ')
    : rest.class
  return {
    ...rest,
    ...(toastClass ? { class: toastClass } : {}),
    description,
    ...(rest.action ? {} : { action: { label: 'Copy', onClick: (event) => { event?.preventDefault?.(); copy(detailsToCopy(title, rest.description, text)) } } }),
    duration: Math.max(Number(rest.duration) || 0, 15_000)
  }
}

/** What the Copy button copies: the app's own line(s) and the raw text under them. */
export function detailsToCopy (title, description, raw) {
  return [typeof title === 'string' ? title : '', typeof description === 'string' ? description : '', rawText(raw)].filter(Boolean).join('\n')
}
