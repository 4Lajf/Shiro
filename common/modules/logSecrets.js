/**
 * No sign-in token reaches the log (security audit 2026-11-11, second pass, row 36: the MyAnimeList access and refresh tokens were
 * written to the debug log in full, and "Save Log" hands that file to whoever the viewer sends it to).
 *
 * Three places use this: the two lines that wrote the tokens now write `tokenNote` (that a token is there, and its length); every
 * line on its way into the log file passes `hideTokens`; and so does the text "Save Log" writes, which also cleans lines an older
 * version already wrote. Passwords and keys kept in the settings are handled by settingsSecrets.js. Pure.
 */
import { hideUrlPathKeys, QUERY_SECRET } from './urlSecrets.js'

/**
 * What a log line may say about a token: whether one is there and how long it is. Never any part of it.
 * @param {unknown} token
 */
export function tokenNote (token) {
  return typeof token === 'string' && token.length ? `received, ${token.length} characters` : 'none'
}

const HIDDEN = '(hidden)'
const SECRET_FIELD_KEY_RX = /^(?:pass|password|passwd|passkey|secret|token|apikey|api_key|access_token|refresh_token|id_token|code_verifier|client_secret)$/i
const SECRET_FIELD_SUBSTR_RX = /(?:passw|passkey|secret|token|api[-_]?key)/i
const isSecretLogKey = (key) => typeof key === 'string' && (SECRET_FIELD_KEY_RX.test(key) || SECRET_FIELD_SUBSTR_RX.test(key))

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
  // Embedded URL credentials (http(s)://user:pass@host).
  [/(https?:\/\/)[^/@\s"'<>]+:[^/@\s"'<>]+@/gi, `$1${HIDDEN}@`],
  // The addresses in a magnet link (trackers, web seeds, sources): percent-encoded, any of them can carry the viewer's own key.
  [/([?&](?:tr|ws|as|xs)(?:\.\d+)?=)[^&\s"'<>\\]+/gi, `$1${HIDDEN}`],
  [QUERY_SECRET, `$1${HIDDEN}`],
  // A token, key or password written as name=value or "name":"value" / name: 'value' (JSON or util.inspect).
  [/\b(access_token|refresh_token|id_token|code_verifier|client_secret|passkey|api_?key|password|passwd)(=|%3D)[^&\s"'<>]+/gi, `$1$2${HIDDEN}`],
  [/((?:["'](?=[A-Za-z0-9_-]*(?:token|secret|passkey|passw|api[-_]?key|pass["']))[A-Za-z0-9_-]+["']|(?<![A-Za-z0-9_-])(?:[A-Za-z0-9_-]*(?:token|secret|passkey|passw|api[-_]?key)[A-Za-z0-9_-]*|pass))\s*:\s*")[^"]*(")/gi, `$1${HIDDEN}$2`],
  [/((?:["'](?=[A-Za-z0-9_-]*(?:token|secret|passkey|passw|api[-_]?key|pass["']))[A-Za-z0-9_-]+["']|(?<![A-Za-z0-9_-])(?:[A-Za-z0-9_-]*(?:token|secret|passkey|passw|api[-_]?key)[A-Za-z0-9_-]*|pass))\s*:\s*')[^']*(')/gi, `$1${HIDDEN}$2`],
  [/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, `$1${HIDDEN}`]
]

/**
 * The same text with every token, key or password value it shows replaced by "(hidden)".
 * @template T
 * @param {T} text anything else than a text is returned as it is
 * @returns {T}
 */
export function hideTokens (text) {
  if (typeof text !== 'string' || !text) return text
  let out = text
  for (const [find, put] of RULES) out = out.replace(find, put)
  return /** @type {any} */ (hideUrlPathKeys(out, HIDDEN))
}

function scrubLogPart (part, seen = new Set()) {
  if (typeof part === 'string') return hideTokens(part)
  if (!part || typeof part !== 'object') return part
  if (part instanceof Error) {
    const cleanMsg = hideTokens(part.message)
    const cleanStack = typeof part.stack === 'string' ? hideTokens(part.stack) : part.stack
    if (seen.has(part)) return part
    seen.add(part)
    const cleanCause = scrubLogPart(part.cause, seen)
    if (cleanMsg === part.message && cleanStack === part.stack && cleanCause === part.cause) return part
    const copy = new Error(cleanMsg)
    copy.name = part.name
    if (typeof cleanStack === 'string') copy.stack = cleanStack
    if (cleanCause !== undefined) copy.cause = cleanCause
    return copy
  }
  if (part instanceof URL) {
    const clean = hideTokens(part.href)
    return clean === part.href ? part : clean
  }
  if (part instanceof Map || part instanceof Set) {
    if (seen.has(part)) return part
    seen.add(part)
    const items = [...part]
    const clean = items.map((item) => (part instanceof Map && isSecretLogKey(item[0]) && typeof item[1] === 'string' && item[1]) ? [item[0], HIDDEN] : scrubLogPart(item, seen))
    if (clean.every((item, i) => item === items[i])) return part
    return part instanceof Map ? new Map(/** @type {any} */ (clean)) : new Set(clean)
  }
  if (seen.has(part)) return part
  const proto = Object.getPrototypeOf(part)
  if (proto !== Object.prototype && proto !== null && !Array.isArray(part)) return part
  seen.add(part)
  let changed = false
  if (Array.isArray(part)) {
    const out = part.map((item) => {
      const next = scrubLogPart(item, seen)
      if (next !== item) changed = true
      return next
    })
    return changed ? out : part
  }
  const out = {}
  for (const [k, v] of Object.entries(part)) {
    const next = (isSecretLogKey(k) && typeof v === 'string' && v.length) ? HIDDEN : scrubLogPart(v, seen)
    if (next !== v) changed = true
    out[k] = next
  }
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
