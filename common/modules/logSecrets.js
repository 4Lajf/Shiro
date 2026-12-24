/**
 * No sign-in token reaches the log (security audit 2026-11-11, second pass, row 36: the MyAnimeList access and refresh tokens were
 * written to the debug log in full, and "Save Log" hands that file to whoever the viewer sends it to).
 *
 * Three places use this: the two lines that wrote the tokens now write `tokenNote` (that a token is there, and its length); every
 * line on its way into the log file passes `hideTokens`; and so does the text "Save Log" writes, which also cleans lines an older
 * version already wrote. Passwords and keys kept in the settings are handled by settingsSecrets.js. Pure.
 */
import { hideUrlPathKeys, hideQueryKeys, hideSignIn, SECRET_WORD } from './urlSecrets.js'

/**
 * What a log line may say about a token: whether one is there and how long it is. Never any part of it.
 * @param {unknown} token
 */
export function tokenNote (token) {
  return typeof token === 'string' && token.length ? `received, ${token.length} characters` : 'none'
}

const HIDDEN = '(hidden)'
const SECRET_FIELD_KEY_RX = /^(?:pass|password|passwd|passkey|secret|token|apikey|api_key|access_token|refresh_token|id_token|code_verifier|client_secret)$/i
const SECRET_FIELD_SUBSTR_RX = new RegExp(SECRET_WORD, 'i')
// Names are looked at up to a length, or a long line of the same word would take the app minutes.
const SECRET_FIELD = `(?:["'](?=[A-Za-z0-9_-]{0,64}(?:${SECRET_WORD}|pass["']))[A-Za-z0-9_-]{1,128}["']|(?<![A-Za-z0-9_-])(?:[A-Za-z0-9_-]{0,64}${SECRET_WORD}[A-Za-z0-9_-]{0,64}|pass))`
const SECRET_HEADER_RX = /^x-[\w-]{0,40}(?:key|token|auth)$/i
const isSecretLogKey = (key) => typeof key === 'string' && (SECRET_FIELD_KEY_RX.test(key) || SECRET_FIELD_SUBSTR_RX.test(key) || SECRET_HEADER_RX.test(key))

const RULES = [
  // The two lines older versions wrote, whatever the tokens looked like.
  [/((?:refresh authorization token|updated to token)\s+)\S+(\s+with the refresh token\s+)\S+/gi, `$1${HIDDEN}$2${HIDDEN}`],
  // A sign-in token in its usual form: three dot-joined runs starting "eyJ" (AniList, MyAnimeList access tokens).
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, HIDDEN],
  // MyAnimeList's refresh token: a long run of hex digits starting "def50".
  [/\bdef50[0-9a-f]{60,}/gi, HIDDEN],
  // Shiru remote host / companion bearer tokens and derived WoL relay tokens.
  [/\bshiru-[A-Za-z0-9_-]{20,}\b/g, HIDDEN],
  [/\bwol-[0-9a-f]{32,}\b/gi, HIDDEN],
  // The addresses in a magnet link (trackers, web seeds, sources): percent-encoded, any of them can carry the viewer's own key.
  [/([?&](?:tr|ws|as|xs)(?:\.\d+)?=)[^&\s"'<>\\]+/gi, `$1${HIDDEN}`],
  // A token, key or password written as name=value or "name":"value" / name: 'value' (JSON or util.inspect).
  [/(?<![\w-])([\w-]{0,64}(?:token|secret|passkey|passphrase|torrent_pass|(?:api|auth|rss)[-_]?key)|code_verifier|password|passwd|pass)=[^&\s"'<>]+/gi, `$1=${HIDDEN}`],
  // The same percent-encoded: such a value ends at an "&" or "#" encoded as many times as its "=".
  [/(?<![\w-])([\w-]{0,64}(?:token|secret|passkey|passphrase|torrent_pass|(?:api|auth|rss)[-_]?key|code_verifier|password|passwd)%((?:25)*)3D)(?:(?!%\2(?:26|23))[^&\s"'<>])+/gi, `$1${HIDDEN}`],
  [new RegExp(`(${SECRET_FIELD}\\s*:\\s*")(?!\\[redacted\\])(?:[^"\\\\]|\\\\(?:[^]|$))*("|$)`, 'gi'), `$1${HIDDEN}$2`],
  [new RegExp(`(${SECRET_FIELD}\\s*:\\s*')(?!\\[redacted\\])(?:[^'\\\\]|\\\\(?:[^]|$))*('|$)`, 'gi'), `$1${HIDDEN}$2`],
  // The same inside a JSON text that is itself a value: {\"apiKey\":\"...\"}.
  [new RegExp(`((?<!\\\\)(\\\\{1,16})["'](?:[\\w-]{0,64}${SECRET_WORD}[\\w-]{0,64}|pass|x-(?:[\\w-]{0,40}-)?(?:auth|key))\\2["']\\s*:\\s*\\2["'])(?:(?!(?<!\\\\)\\2["']).)+`, 'gi'), `$1${HIDDEN}`],
  // Request headers that sign in.
  [/\b((?:proxy-)?authorization["']?\s*[:=]\s*["']?)(?!\[redacted\])(?:digest\s[^\r\n]*|[A-Za-z][\w-]{0,30} +[^\s"',}]+|[^\s"',}]+)/gi, `$1${HIDDEN}`],
  [/\b((?:set-)?cookie["']?\s*:\s*["']?|x-[\w-]{0,40}(?:key|token|auth)["']?\s*:\s*["']?)[^\r\n"'}]+/gi, `$1${HIDDEN}`],
  [/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, `$1${HIDDEN}`],
  [/\b(bearer\s+)(?=[\w.~+/=-]*\d)[\w.~+/=-]{16,}/gi, `$1${HIDDEN}`]
]

const LIST_START = new RegExp(`(?<![\\w-])[\\w-]{0,64}${SECRET_WORD}[\\w-]{0,64}\\\\{0,16}["']?\\s*:\\s*(?=[{[])`, 'gi')

/**
 * Where the list that opens at `from` closes. Brackets inside its texts do not count, in JSON, in JSON inside JSON (its quotes have
 * backslashes before them) and in what util.inspect prints. One that never closes goes on to the end.
 * @param {string} text
 * @param {number} from
 */
function endOfList (text, from) {
  let depth = 0
  let quote = '' // the sign the text we are in was opened with
  let level = 0 // and how many backslashes stood before it
  for (let i = from; i < text.length; i++) {
    let slashes = 0
    while (text[i] === '\\') { slashes++; i++ }
    const sign = text[i]
    if (sign === '"' || sign === "'") {
      if (!quote) { quote = sign; level = slashes } else if (sign === quote && slashes % (2 * (level + 1)) === level) quote = ''
    } else if (!quote && (sign === '{' || sign === '[')) depth++
    else if (!quote && (sign === '}' || sign === ']') && --depth === 0) return i + 1
  }
  return text.length
}

/** A whole list of secrets: {"serverPasswords":{"host":"..."}}. @param {string} text */
function hideLists (text) {
  let out = ''
  let done = 0
  for (LIST_START.lastIndex = 0; ;) {
    const found = LIST_START.exec(text)
    if (!found) return out + text.slice(done)
    const from = found.index + found[0].length
    const end = endOfList(text, from)
    out += text.slice(done, from) + (end - from > 2 ? HIDDEN : text.slice(from, end))
    done = LIST_START.lastIndex = end
  }
}

/**
 * The same text with every token, key or password value it shows replaced by "(hidden)".
 * @template T
 * @param {T} text anything else than a text is returned as it is
 * @returns {T}
 */
export function hideTokens (text) {
  if (typeof text !== 'string' || !text) return text
  let out = hideLists(hideSignIn(text, `${HIDDEN}@`))
  for (const [find, put] of RULES) out = out.replace(find, put)
  return /** @type {any} */ (hideUrlPathKeys(hideQueryKeys(out, HIDDEN), HIDDEN))
}

/**
 * @param {unknown} part
 * @param {Map<object, unknown>} seen what each object already met reads as in the clean copy, so one met twice is clean both times
 */
function scrubLogPart (part, seen = new Map()) {
  if (typeof part === 'string') return hideTokens(part)
  if (!part || typeof part !== 'object') return part
  if (seen.has(part)) return seen.get(part)
  if (part instanceof URL) {
    const clean = hideTokens(part.href)
    return clean === part.href ? part : clean
  }
  if (typeof URLSearchParams === 'function' && part instanceof URLSearchParams) {
    const clean = hideTokens(`?${part}`).slice(1)
    return clean === String(part) ? part : clean
  }
  if (typeof Headers === 'function' && part instanceof Headers) return scrubLogPart(Object.fromEntries(part), seen)
  // A secret can be a text or a whole list of them (a password for each server); a number or a yes says nothing.
  const holdsText = (value) => (typeof value === 'string' ? value.length > 0 : !!value && typeof value === 'object' && (value.size ?? Object.keys(value).length) > 0)
  const field = (key, value) => (isSecretLogKey(key) && holdsText(value)) ? HIDDEN : scrubLogPart(value, seen)
  let changed = false
  const note = (next, value) => { if (next !== value) changed = true; return next }
  let out
  if (part instanceof Error) {
    out = new Error(note(hideTokens(part.message), part.message))
    seen.set(part, out)
    out.name = part.name
    if (typeof part.stack === 'string') out.stack = note(hideTokens(part.stack), part.stack)
    if (Array.isArray(part.errors)) out.errors = note(scrubLogPart(part.errors, seen), part.errors) // of an AggregateError, not listed by Object.entries
    if (part.cause !== undefined) out.cause = note(scrubLogPart(part.cause, seen), part.cause)
    for (const [key, value] of Object.entries(part)) if (key !== 'cause' && key !== 'name' && key !== 'errors') out[key] = note(field(key, value), value)
  } else if (part instanceof Map) {
    seen.set(part, out = new Map())
    for (const [key, value] of part) out.set(note(scrubLogPart(key, seen), key), note(field(key, value), value))
  } else if (part instanceof Set) {
    seen.set(part, out = new Set())
    for (const value of part) out.add(note(scrubLogPart(value, seen), value))
  } else if (Array.isArray(part)) {
    seen.set(part, out = [])
    for (const value of part) out.push(note(scrubLogPart(value, seen), value))
  } else {
    const proto = Object.getPrototypeOf(part)
    if (proto !== Object.prototype && proto !== null) return part
    seen.set(part, out = {})
    for (const [key, value] of Object.entries(part)) out[note(hideTokens(key), key)] = note(field(key, value), value)
  }
  if (!changed) seen.set(part, part)
  return changed ? out : part
}

/**
 * For the log library's hook: one log message with the texts (and Error/plain object fields) cleaned.
 * @param {{ data?: unknown[] } | null | undefined} message
 */
export function hideTokensInMessage (message) {
  if (message && Array.isArray(message.data)) message.data = message.data.map((part) => scrubLogPart(part))
  return message
}
