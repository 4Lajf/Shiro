/**
 * No sign-in token reaches the log (security audit 2026-11-11, second pass, row 36: the MyAnimeList access and refresh tokens were
 * written to the debug log in full, and "Save Log" hands that file to whoever the viewer sends it to).
 *
 * Three places use this: the two lines that wrote the tokens now write `tokenNote` (that a token is there, and its length); every
 * line on its way into the log file passes `hideTokens`; and so does the text "Save Log" writes, which also cleans lines an older
 * version already wrote. Passwords and keys kept in the settings are handled by settingsSecrets.js. Pure.
 */
import { HIDDEN, RULES, SECRET_NAME } from './logRules.js'
import { PUBLIC_HOSTS, shownExtension, hideUrlPathKeys, hideQueryKeys, hideSignIn, isPrivateAddress, isIndexAddress, shownAddress, SECRET_WORD, SECRET_WHOLE_WORD, SECRET_IN_LOG, isMadeOfWords, looksLikeKey, keysByLooks, isRandomPart } from './urlSecrets.js'

/**
 * What a log line may say about a token: whether one is there and how long it is. Never any part of it.
 * @param {unknown} token
 */
export function tokenNote (token) {
  return typeof token === 'string' && token.length ? `received, ${token.length} characters` : 'none'
}

const SECRET_NAME_RX = new RegExp(`${SECRET_WORD}|^(?:${SECRET_WHOLE_WORD}|${SECRET_IN_LOG})$`, 'i')
const isSecretLogKey = (key) => typeof key === 'string' && SECRET_NAME_RX.test(key)

// The addresses in a magnet link (trackers, web seeds, sources): percent-encoded, any of them can carry the viewer's own key.
const MAGNET_RULE = [/([?&](?:tr|ws|as|xs)(?:\.\d+)?=)[^&\s"'<>\\]+/gi, `$1${HIDDEN}`]
// A run of hex digits with more of an address behind it.
const HEX_RULE = [/(?<=https?:(?:\\?\/){2}[^\s"'`<>]{1,300}\/)[\da-f]{16,}(?=\\?\/)/gi, HIDDEN]

// Shorter keys than an address of the settings is searched for, where it is only the log that loses by it: in the path, in the query under
// a name of its own, in a request without its server, and what a stream is sent to.
const isShortKey = (text) => !/^[\da-f]{40}$/i.test(text) && looksLikeKey(text)
const hideShort = (all, before, key) => (key.length >= 16 && isShortKey(key) ? before + HIDDEN : all)
const hidePart = (all, before, key) => ((key.length >= 16 && isShortKey(key)) || isRandomPart(key) || keysByLooks(key.replace(/S\d{1,2}E\d{1,4}$/, '')).length ? before + HIDDEN : all)
const IN_ADDRESS = /(?:https?|wss?|udp):(?:\\{0,16}\/){2}[^\s"'<>`]+/gi
const SHORT_PART = /(?<![:/\\]\\{0,16})(\/)([A-Za-z0-9_-]{8,})(?![\w%-]|\.\w)/g
const SHORT_VALUE = /([?&](?!(?:q|s|query|search|term|title|name|keywords?|filter)=)[\w.-]{1,64}=)([A-Za-z0-9_-]{16,23})(?![\w-])/gi
const REQUEST_LINE = /(\b(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)[^\S\r\n]{1,8})(\/[^\s"'`<>]+)/g
// The server of an address, also of an encoded one, and one that is named without an address when it cannot be found or reached.
const SERVER_NAME = /((?:https?|wss?|udp)(?::|%(?:25)*3A)(?:\\{0,16}\/|%(?:25)*2F){2}(?:[^\s/@"'`<>\\]{0,300}@)?|(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|altnames: Host:|(?<![\w-])host(?:name)?["'`]?\s{0,4}[:=])\s{0,4}["'`]?)([\w-]{1,63}(?:\.[\w-]{1,63})+)/gi
const HAS_SERVER_NAME = /\b(?:ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|EHOSTUNREACH|host)/i
const hideServerKeys = (all, before, host) => (PUBLIC_HOSTS.test(host) ? all : before + host.split('.').map((part) => (isRandomPart(part) || keysByLooks(part).length ? HIDDEN : part)).join('.'))
const STREAM_KEY = /(\brtmps?:\/\/[^\s/"'`<>]+\/)[^\s"'`<>]+/gi
const hideShortKeys = (text) => text
  .replace(IN_ADDRESS, (address) => (/^https?:\/\/s\d\.anilist\.co\//i.test(address) ? address : address.replace(SHORT_PART, PUBLIC_HOSTS.test(/\/([^/?#\\]+)/.exec(address)?.[1] || '') ? hideShort : hidePart).replace(SHORT_VALUE, hideShort)))
  .replace(SERVER_NAME, hideServerKeys)
  .replace(REQUEST_LINE, (all, method, path) => method + path.replace(SHORT_PART, hidePart))
  .replace(STREAM_KEY, `$1${HIDDEN}`)

// A field named like a secret, up to the quote or bracket that opens its value: in JSON, in JSON inside JSON (backslashes before its
// quotes) and in what util.inspect prints (`Map(1) {`).
const FIELD_START = new RegExp(`(?<![\\w-])${SECRET_NAME}(?![\\w-])\\\\{0,16}["'\`]?\\s*(?:(?:[=-]>|[:=])\\s*(\\\\{0,16})(["'\`])|:[^\\S\\r\\n]*(?:[A-Z]\\w{0,40}(?:\\(\\d{1,9}\\))? )?(?=[{[])|=[^\\S\\r\\n]*(?=[{[]\\s*(?:\\\\{0,16}["'\`]|[{[]|\\w{1,64}\\s?:)))`, 'gi')
// A name and its value as a pair: ["authorization", "Basic ..."], the way headers are listed, or set("authorization", "Basic ...").
const PAIR_START = new RegExp(`[[(]\\s{0,8}\\\\{0,16}["'\`]${SECRET_NAME}\\\\{0,16}["'\`]\\s{0,8},\\s{0,8}(\\\\{0,16})(["'\`])`, 'gi')
// The same as two fields: {"name":"password","value":"..."}.
const NAMED_START = new RegExp(`(?<![\\w-])(?:name|key|id|header)\\\\{0,16}["'\`]?\\s{0,8}:\\s{0,8}\\\\{0,16}["'\`]${SECRET_NAME}\\\\{0,16}["'\`]\\s{0,8},(?:[^{}[\\]\\r\\n]{0,200}?,)?\\s{0,8}\\\\{0,16}["'\`]?value\\\\{0,16}["'\`]?\\s{0,8}:\\s{0,8}(\\\\{0,16})(["'\`])`, 'gi')
// And the other way round: {"value":"...","name":"password"}.
const VALUE_FIRST = new RegExp(`((?<![\\w-])value\\\\{0,16}["'\`]?\\s{0,8}:\\s{0,8}(\\\\{0,16}["'\`]))(?:(?!\\2\\s{0,8}[,}])[^\\r\\n]){1,2000}(?=\\2\\s{0,8},(?:[^{}[\\]\\r\\n]{0,200}?,)?\\s{0,8}\\\\{0,16}["'\`]?(?:name|key|id|header)\\\\{0,16}["'\`]?\\s{0,8}:\\s{0,8}\\\\{0,16}["'\`]${SECRET_NAME}\\\\{0,16}["'\`])`, 'gi')
const NEXT_ENTRY = /\r?\n(?=\[?\d{4}-\d\d-\d\d)/g

/**
 * Where a value ends that starts at `from`: a text at its closing quote, a list behind its last bracket. Quotes that belong to the
 * text have more backslashes before them than the one that opened it, and brackets inside texts do not count. A value that never
 * ends goes on to the next line that starts with a date (the next entry of a saved log), or to the end.
 * @param {string} text
 * @param {number} from
 * @param {string} quote the sign the text was opened with, empty for a list
 * @param {number} level how many backslashes stood before it
 * @param {number} last where the entry ends
 */
function endOfValue (text, from, quote, level, last) {
  const isList = !quote
  let depth = 0
  for (let i = from; i < last; i++) {
    const start = i
    while (text[i] === '\\') i++
    const slashes = i - start
    const sign = text[i]
    if (sign === '"' || sign === "'" || sign === '`') {
      if (!quote) { quote = sign; level = slashes } else if (sign === quote && slashes % (2 * (level + 1)) === level) {
        if (!isList) return i - level
        quote = ''
      }
    } else if (!quote && (sign === '{' || sign === '[')) depth++
    else if (!quote && (sign === '}' || sign === ']') && --depth === 0) return i + 1
  }
  return last
}

/** Fields that hold a secret or a whole list of them: "password":"...", {"serverPasswords":{"host":"..."}}. @param {string} text @param {RegExp} start what opens such a value @param {(value: string) => string} put what stands in its place */
function hideFields (text, start = FIELD_START, put = () => HIDDEN) {
  let out = ''
  let done = 0
  let last = -1
  for (start.lastIndex = 0; ;) {
    const found = start.exec(text)
    if (!found) return out + text.slice(done)
    const from = found.index + found[0].length
    if (from > last) {
      NEXT_ENTRY.lastIndex = from
      last = NEXT_ENTRY.exec(text)?.index ?? text.length
    }
    const end = endOfValue(text, from, found[2] || '', (found[1] || '').length, last)
    const value = text.slice(from, end)
    const saysNothing = found[2] ? !value || value === '[redacted]' : value.length <= 2
    out += text.slice(done, from) + (saysNothing ? value : put(value))
    done = start.lastIndex = Math.max(end, from)
  }
}

/** Where a search index is, or where it is found (`sourcesUrl`, see isIndexAddress). */
const INDEX_NAME = /index|^sources?url$/i
// A list or an object of search index addresses: of each only its server.
const INDEX_START = /(?<![\w-])(?:[\w-]{0,64}index[\w-]{0,64}|sources?url)\\{0,16}["'`]?\s{0,8}(?:=>|[:=])\s{0,8}(?:[A-Z]\w{0,40}(?:\(\d{1,9}\))? )?(?=[{[])/gi
const INDEX_IN_LIST = /(https?:(?:\\{0,16}\/){2}[^\s"'`\\/?#,;}]+)\\{0,16}\/[^\s"'`\\,](?:[^\s"'`\\]|\\+\/)*/gi

// The list of extensions or the search index on a server of someone's own: anything before the names they always use can be the key.
const SLASH = '(?:\\\\{0,16}/|%(?:25)*2F)'
const EXTENSION_LIST = new RegExp(`(https?(?::|%(?:25)*3A)${SLASH}{2}([^\\s"'\`<>\\\\/?#%]+)(?:%(?:25)*3A\\d+)?)((?:${SLASH}[^\\s"'\`<>\\\\/?#%]+)+)(?=${SLASH}(?:(?:index|sources|manifest|health|site|latest)\\.json|(?:requests|healthz)(?![\\w.-])|sources${SLASH}|seed[\\w-]{0,40}\\.|rank(?:${SLASH}stream)?(?![\\w.-])|sync${SLASH}delta|anime${SLASH}anilist${SLASH}))`, 'gi')
// What stands beside the address of an extension or the list it came from, in the words of extensions/manager.js.
const EXTENSION_LINE = /(?:extension|manifest|repository|load source|occurred loading)[^\r\n]{0,400}\S{0,2000}/gi

/** So many private trackers and feeds nobody has; a line of the log is looked through for all of them. */
const KNOWN_MOST = 2000
const known = new Set()
/** @type {{ keys: RegExp | null, addresses: Array<{ name: string, find: RegExp }> }} */
let patterns = { keys: null, addresses: [] }

/**
 * Keys and private addresses known word for word (settingsSecrets.js `privateTexts`), which no rule has to recognise. Those from before
 * a change stay known: the log can still show them.
 * @param {unknown} texts an address starts with "https://"; its server stays readable. Anything else goes as a whole.
 */
export function rememberPrivate (texts) {
  if (!Array.isArray(texts)) return
  // "https://a.example?key" is asked for with a "/" before the question mark.
  const withSlash = (text) => (/^[a-z]+:\/\/[^/?#]+[?#]/i.test(text) ? [text, text.replace(/(?=[?#])/, '/')] : [text])
  for (const one of texts.slice(0, KNOWN_MOST).flatMap((text) => (typeof text === 'string' ? withSlash(text) : []))) {
    if (one.length < 6 || one.length > 4000) continue
    const text = one.replace(/^(?:https?|wss?)(?=:\/\/[^/]+\/.)/i, 'https') // an address is looked for with any of them
    known.delete(text)
    known.add(text)
    if (known.size > KNOWN_MOST) known.delete(known.values().next().value)
  }
  const escape = (text) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
  const COLON = '(?::|%(?:25)*3A)'
  const encoded = (text) => escape(encodeURIComponent(text.toWellFormed?.() ?? text.replace(/[\ud800-\udfff]/g, ''))).replace(/%([\dA-F]{2})/g, (_, hex) => `%(?:25)*${hex.replace(/[A-F]/g, (one) => `[${one}${one.toLowerCase()}]`)}`)
  // As a form is sent: a space is "+", and a few more signs are encoded.
  const asForm = (text) => encoded(text).replace(/%\(\?:25\)\*20/g, '(?:\\+|%(?:25)*20)').replace(/!|'|~|\\\(|\\\)|\\\*/g, (sign) => `(?:${sign}|%(?:25)*${sign.slice(-1).charCodeAt(0).toString(16).replace(/[a-f]/g, (one) => `[${one}${one.toUpperCase()}]`)})`)
  /** In every way they are written. The longest text first, or a part of it is cut out and the rest is not known again. */
  const oneOf = (texts, ways) => [...new Set([...new Set(texts)].sort((a, b) => b.length - a.length).flatMap(ways))].join('|')
  const isAddress = (text) => /^https:\/\/[^/]+\/./.test(text)
  // A quote or backslash has more backslashes before it the deeper the JSON it stands in.
  const quoted = (text) => escape(text).replaceAll('\\\\', '\\\\{1,16}').replace(/["'/]/g, (sign) => `\\\\{0,16}${sign}`)
  /** @type {Map<string, string[]>} the paths known of each server */
  const paths = new Map()
  for (const text of [...known].filter(isAddress)) {
    const [server, ...rest] = text.slice(8).split('/')
    const host = server.replace(/:(?:443|80)$/, '')
    const path = rest.join('/')
    // As people write it as well ("Secret Folder" for "Secret%20Folder"), and as it is asked for.
    const ways = [path]
    try { ways.push(decodeURIComponent(path)) } catch {}
    try { const { pathname, search, hash } = new URL(text); ways.push(`${pathname}${search}${hash}`.slice(1), `${pathname}${search}`.slice(1)) } catch {}
    paths.set(host, [...(paths.get(host) || []), ...ways.filter(Boolean)])
  }
  // A part of such a path that is a key by its looks is one without its server as well. A long one with a digit is taken for one also when
  // it is made of words ("MySecretFolder99"); one of words alone ("ReleaseMatcher") would be cut out of every line about it.
  const parts = [...paths.values()].flat().flatMap((path) => path.split('/')).filter((part) => /^[\w-]{8,}$/.test(part) && (/\d/.test(part) ? /[a-z]/i.test(part) && (part.length >= 12 || !isMadeOfWords(part)) : /[a-z][A-Z]/.test(part) && !isMadeOfWords(part)))
  const words = [...[...known].filter((text) => !isAddress(text)), ...parts]
  // What stands right behind a private path is a part of it: its query, and what comes behind "#".
  const BEHIND_PATH = '(?:[?#][^\\s"\'`<>\\\\]*|%(?:25)*(?:3F|23)[^\\s"\'`<>&\\\\]*)?'
  patterns = {
    keys: words.length ? new RegExp(oneOf(words, (text) => [quoted(text), escape(JSON.stringify(text).slice(1, -1)), asForm(text)]), 'g') : null,
    addresses: [...paths].map(([host, list]) => {
      // A server is written with its usual port or without.
      const server = escape(host).replaceAll(':', COLON).replaceAll('\\[', '(?:\\[|%(?:25)*5B)').replaceAll('\\]', '(?:\\]|%(?:25)*5D)') + (/:\d+$/.test(host) ? '' : `(?:${COLON}(?:443|80))?`)
      const written = oneOf(list, (path) => [escape(path).replaceAll('/', SLASH), encoded(path), asForm(path)])
      return { name: host.replace(/:\d+$/, '').toLowerCase(), find: new RegExp(`(?<=(?:^|[^\\w.-]|%(?:25)*(?:2F|40))${server}(?:${SLASH}|(?=[?#]|%(?:25)*(?:3F|23))))(?:${written})(?![\\w-])${BEHIND_PATH}`, 'gi') }
    })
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
  let out = /** @type {string} */ (text)
  // Whole addresses before the keys in them: without its key an address is not known again, and the rest of it would stay.
  if (patterns.addresses.length) {
    const small = out.toLowerCase() // a look for the server's name first: there can be many
    for (const { name, find } of patterns.addresses) if (name.startsWith('[') || small.includes(name)) out = out.replace(find, HIDDEN)
  }
  if (patterns.keys) out = out.replace(patterns.keys, HIDDEN)
  return /** @type {any} */ (hideByRules(out))
}

// Most lines of a log hold nothing the rules look for. A look for the words they all need costs a fraction of trying each one.
const HAS_NAME = /token|user.?name|secret|pass|pw|verifier|pair|cookie|auth|credential|key|pin|x-|index|sources?url|jwt|sig|hmac|otp|sess|sid|basic|bearer|eyJ|def50|cf_|shiro-|wol-|(?:code|ticket)[\\"'`]{0,17}\s*[:=]|websocket|curl|log[- ]?[io]n|sign[- ]?in|has[łl][oae]|kennwort|contrase|senha|парол/i
const HAS_ADDRESS = /:\\{0,16}\/|%(?:25)*3A|[?&#]|%(?:25)*(?:3F|26|23)|remote/i
const HAS_RELAY_PATH = /(?:\/|%(?:25)*2F)(?:api(?:\\{0,16}\/|%(?:25)*2F)[fs]|[fd])(?:\\{0,16}\/|%(?:25)*2F)/i
const HAS_REQUEST = /(?:GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\s+\//
const NEXT_ENTRIES = /(?<=\n)(?=\[?\d{4}-\d\d-\d\d)/

/** What the rules alone make of it, whatever the settings of this device hold. @param {string} text @returns {string} */
export function hideByRules (text) {
  return text.length > 200 && NEXT_ENTRIES.test(text) ? text.split(NEXT_ENTRIES).map(hideInEntry).join('') : hideInEntry(text)
}

/** @param {string} text one entry of a log, or any other text @returns {string} */
function hideInEntry (text) {
  const hasAddress = HAS_ADDRESS.test(text)
  let out = hasAddress ? hideSignIn(text, `${HIDDEN}@`) : text
  const hasName = HAS_NAME.test(text)
  if (hasName) {
    out = hideFields(hideFields(hideFields(out), PAIR_START), NAMED_START)
    out = hideFields(out, INDEX_START, (list) => list.replace(INDEX_IN_LIST, `$1/${HIDDEN}`))
    out = out.replace(VALUE_FIRST, `$1${HIDDEN}`)
  }
  if (hasAddress) {
    out = out.replace(EXTENSION_LIST, (all, server, host) => (PUBLIC_HOSTS.test(host) ? all : `${server}/${HIDDEN}`))
    out = out.replace(EXTENSION_LINE, (line) => line.replace(/https?:(?:\\{0,16}\/){2}(?:[^\s"'`<>\\]|\\+\/)+/gi, (address) => shownExtension(address.replace(/\\+\//g, '/'))))
    out = out.replace(...MAGNET_RULE)
  }
  if (hasName) for (const { find, put, needed } of RULES) if (!needed || needed.test(text)) out = out.replace(find, /** @type {any} */ (put))
  if (hasAddress) out = hideUrlPathKeys(hideQueryKeys(out.replace(...HEX_RULE), HIDDEN), HIDDEN)
  else if (HAS_RELAY_PATH.test(out)) out = hideUrlPathKeys(out, HIDDEN)
  return hasAddress || HAS_REQUEST.test(text) || HAS_SERVER_NAME.test(text) ? hideShortKeys(out) : out
}

/**
 * A whole log file, part by part, each from the start of an entry, so the app goes on working meanwhile.
 * @param {string} text
 */
export async function hideTokensInFile (text) {
  let clean = ''
  for (let from = 0; from < text.length;) {
    NEXT_ENTRY.lastIndex = from + 100_000
    const next = NEXT_ENTRY.exec(text)
    const to = next ? next.index + next[0].length : text.length
    clean += hideTokens(text.slice(from, to))
    from = to
    await new Promise((resolve) => setTimeout(resolve))
  }
  return clean
}

/**
 * @param {unknown} part
 * @param {Map<object, unknown>} seen what each object already met reads as in the clean copy, so one met twice is clean both times
 * @param {number} depth how deep in the message we are
 * @param {string} index the name of the search index field it is inside of: of an address there only the server is shown
 */
function scrubLogPart (part, seen = new Map(), depth = 0, index = '') {
  if ((typeof part === 'string' || part instanceof URL) && isIndexAddress(index, part)) return shownAddress(part)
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
  if (typeof Headers === 'function' && part instanceof Headers) return scrubLogPart(Object.fromEntries(part), seen, depth, index)
  if (typeof Request === 'function' && part instanceof Request) return scrubLogPart({ method: part.method, url: part.url, headers: Object.fromEntries(part.headers) }, seen, depth, index)
  if (typeof Response === 'function' && part instanceof Response) return scrubLogPart({ status: part.status, statusText: part.statusText, url: part.url, headers: Object.fromEntries(part.headers) }, seen, depth, index)
  // A secret can be a text or a whole list of them (a password for each server); a yes or a count says nothing. Some keep what they hold to themselves.
  const isOpen = (value) => Array.isArray(value) || value instanceof Map || value instanceof Set || [Object.prototype, null].includes(Object.getPrototypeOf(value))
  const isClosed = (value) => !!value && typeof value === 'object' && !(value instanceof Date) && !isOpen(value)
  const holdsText = (value) => (typeof value === 'string' ? value.length > 0 : isClosed(value) || (!!value && typeof value === 'object' && (value.size ?? Object.keys(value).length) > 0))
  const field = (key, value) => (isSecretLogKey(key) && (holdsText(value) || (typeof value === 'number' && /^pin$|pin[-_]?code|passw|passcode|pwd|pair(?:ing)?[-_]?code/i.test(key)))) ? HIDDEN : typeof key === 'string' && !index && INDEX_NAME.test(key) ? scrubLogPart(value, new Map(), depth + 1, key) : scrubLogPart(value, seen, depth + 1, index)
  let changed = false
  const note = (next, value) => { if (next !== value) changed = true; return next }
  let out
  if (part instanceof Error) {
    out = new Error(note(hideTokens(part.message), part.message))
    seen.set(part, out)
    out.name = part.name
    if (typeof part.stack === 'string') out.stack = note(hideTokens(part.stack), part.stack)
    if (Array.isArray(part.errors)) out.errors = note(scrubLogPart(part.errors, seen, depth + 1, index), part.errors) // of an AggregateError, not listed by Object.entries
    if (part.cause !== undefined) out.cause = note(scrubLogPart(part.cause, seen, depth + 1, index), part.cause)
    for (const [key, value] of Object.entries(part)) if (key !== 'cause' && key !== 'name' && key !== 'errors') out[note(hideTokens(key), key)] = note(field(key, value), value)
  } else if (part instanceof Map) {
    seen.set(part, out = new Map())
    for (const [key, value] of part) out.set(note(scrubLogPart(key, seen, depth + 1, index), key), note(field(key, value), value))
  } else if (part instanceof Set) {
    seen.set(part, out = new Set())
    for (const value of part) out.add(note(scrubLogPart(value, seen, depth + 1, index), value))
  } else if (Array.isArray(part)) {
    seen.set(part, out = [])
    const isPair = part.length === 2 && typeof part[0] === 'string' && (isSecretLogKey(part[0]) || isPrivateAddress(part[0], String(part[1]))) // a header as fetch and Map write it
    for (const [i, value] of part.entries()) out.push(note(isPair && i === 1 ? field(part[0], value) : scrubLogPart(value, seen, depth + 1, index), value))
  } else {
    const proto = Object.getPrototypeOf(part)
    const isPlain = proto === Object.prototype || proto === null
    // An object of a class: its fields as a plain object, never a copy that has the class but not what the class keeps inside.
    if (!isPlain && (ArrayBuffer.isView(part) || part instanceof Date || part instanceof Promise || (typeof Node === 'function' && part instanceof Node))) return part
    // Deep inside, or with hundreds of fields, it is too much to go through; as it is it could show anything.
    if (!isPlain && (depth > 3 || Object.keys(part).length > 200)) return `[${part.constructor?.name || 'object'}]`
    seen.set(part, out = {})
    const named = [part.name, part.key, part.id, part.header].find((name) => isSecretLogKey(name) || (typeof name === 'string' && INDEX_NAME.test(name))) // { name: 'password', value: '...' }
    for (const [key, value] of Object.entries(part)) out[note(hideTokens(key), key)] = note(field(named && key === 'value' ? named : key, value), value)
  }
  if (!changed) seen.set(part, part)
  return changed ? out : part
}

/**
 * For the log library's hook: one log message with the texts (and Error/plain object fields) cleaned.
 * @param {{ data?: unknown[] } | null | undefined} message
 */
export function hideTokensInMessage (message) {
  if (message && Array.isArray(message.data)) {
    let before = ''
    message.data = message.data.map((part) => {
      const name = before
      before = typeof part === 'string' ? part : ''
      // Some objects cannot even be looked at. A line about them is not worth an error in whoever logged it.
      try {
        const clean = scrubLogPart(part)
        // `log('apiKey:', key)`: read as the one line it becomes, or as the field it would be of an object.
        if (!/[:=]\s*$/.test(name)) return clean
        if ((typeof clean === 'string' && clean) || typeof clean === 'number') return hideTokens(`${name.trimEnd()} ${clean}`).endsWith(String(clean)) ? clean : HIDDEN
        const [, field] = /([\w-]+)["'`]?\s*[:=]\s*$/.exec(name) || []
        return field && clean && typeof clean === 'object' && scrubLogPart({ [field]: clean })[field] === HIDDEN ? HIDDEN : clean
      } catch { return '(unreadable)' }
    })
  }
  return message
}
