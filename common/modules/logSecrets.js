/**
 * No sign-in token reaches the log (security audit 2026-11-11, second pass, row 36: the MyAnimeList access and refresh tokens were
 * written to the debug log in full, and "Save Log" hands that file to whoever the viewer sends it to).
 *
 * Three places use this: the two lines that wrote the tokens now write `tokenNote` (that a token is there, and its length); every
 * line on its way into the log file passes `hideTokens`; and so does the text "Save Log" writes, which also cleans lines an older
 * version already wrote. Passwords and keys kept in the settings are handled by settingsSecrets.js. Pure.
 */
import { PUBLIC_HOSTS, shownExtension, hideUrlPathKeys, hideQueryKeys, hideSignIn, isPrivateAddress, isIndexAddress, shownAddress, SECRET_WORD, SECRET_WHOLE_WORD, INNER_QUOTE } from './urlSecrets.js'

/**
 * What a log line may say about a token: whether one is there and how long it is. Never any part of it.
 * @param {unknown} token
 */
export function tokenNote (token) {
  return typeof token === 'string' && token.length ? `received, ${token.length} characters` : 'none'
}

const HIDDEN = '(hidden)'
// Names are looked at up to a length, or a long line of the same word would take the app minutes.
const SECRET_NAME = `(?:[\\w-]{0,64}${SECRET_WORD}[\\w-]{0,64}|${SECRET_WHOLE_WORD})`
const SECRET_NAME_RX = new RegExp(`${SECRET_WORD}|^${SECRET_WHOLE_WORD}$`, 'i')
const isSecretLogKey = (key) => typeof key === 'string' && SECRET_NAME_RX.test(key)

// What stands for "nothing here" or was hidden already.
const NO_VALUE = '(?!\\\\*["\'`]|[{[]|\\(hidden\\)|(?:undefined|null|true|false)(?:$|[\\s,;}\\])]))'

// The addresses in a magnet link (trackers, web seeds, sources): percent-encoded, any of them can carry the viewer's own key.
const MAGNET_RULE = [/([?&](?:tr|ws|as|xs)(?:\.\d+)?=)[^&\s"'<>\\]+/gi, `$1${HIDDEN}`]
// A run of hex digits with more of an address behind it.
const HEX_RULE = [/(?<=https?:(?:\\?\/){2}[^\s"'`<>]{1,300}\/)[\da-f]{16,}(?=\\?\/)/gi, HIDDEN]

// What a rule needs to be there at all, where that is less common than the words of HAS_NAME.
const HEADERS = /authorization|cookie|x-/i
const PASSWORDS = /passw|passphrase/i
const INDEXES = /index/i

const RULES = [
  // The two lines older versions wrote, whatever the tokens looked like.
  [/((?:refresh authorization token|updated to token)\s+)\S+(\s+with the refresh token\s+)\S+/gi, `$1${HIDDEN}$2${HIDDEN}`],
  // A sign-in token in its usual form: three dot-joined runs starting "eyJ" (AniList, MyAnimeList access tokens).
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, HIDDEN],
  // MyAnimeList's refresh token: a long run of hex digits starting "def50".
  [/\bdef50[0-9a-f]{60,}/gi, HIDDEN],
  // Shiru remote host / companion bearer tokens and derived WoL relay tokens.
  [/\bshiru-(?=[\w-]*[A-Z\d])[A-Za-z0-9_-]{20,}/g, HIDDEN], // without a capital or digit it is a name, like shiru-anime-extensions
  [/\bwol-[0-9a-f]{32,}\b/gi, HIDDEN],
  // Request headers that sign in, as they stand in a request: up to the end of the line. (In quotes they are fields like those above.)
  [/(?<![\w-])((?:(?:[\w-]{0,40}-)?authorization|(?:set-)?cookie|x-[\w-]{0,40}(?:key|token|auth))[^\S\r\n]*[:=][^\S\r\n]*)(?!\\*["'`]|[{[]|\(hidden\))[^\s][^\r\n]*/gi, `$1${HIDDEN}`, HEADERS],
  // Of one that starts with a bracket the first part was hidden as a list.
  [/(?<![\w-])((?:(?:[\w-]{0,40}-)?authorization|(?:set-)?cookie|x-[\w-]{0,40}(?:key|token|auth))[^\S\r\n]*[:=][^\S\r\n]*\(hidden\))[^\S\r\n]+[^\s,}\])][^\r\n]*/gi, '$1', HEADERS],
  // Of such a line only the first part can stand in quotes (`Cookie: "a"=b; c`). In an object a comma or bracket follows.
  [/(?<![\w-])((?:(?:[\w-]{0,40}-)?authorization|(?:set-)?cookie|x-[\w-]{0,40}(?:key|token|auth))[^\S\r\n]*[:=][^\S\r\n]*["'`](?:\(hidden\))?["'`])[^\S\r\n]*[^\s,}\])][^\r\n]*/gi, '$1', HEADERS],
  // Likewise what follows such a quote without a space: `password: "a"b`.
  [new RegExp(`(?<![\\w-])(${SECRET_NAME}[^\\S\\r\\n]*[:=][^\\S\\r\\n]*["'\`]\\(hidden\\)["'\`])[^\\s,;}\\])"'\`\\\\<>&][^\\s,;}\\])]*`, 'gi'), '$1'],
  // A token, key or password written as name=value. ("name": "value" is read by hideFields.)
  [new RegExp(`(?<![\\w-])(${SECRET_NAME}|[\\w-]{0,64}[_-]pass)=(?!>)(?!\\(hidden\\))(?:[^&\\s"'\`<>]|${INNER_QUOTE})+`, 'gi'), `$1=${HIDDEN}`],
  // The same percent-encoded: such a value ends at an "&" or "#" encoded as many times as its "=".
  [new RegExp(`(?<![\\w-])((?:${SECRET_NAME}|[\\w-]{0,64}[_-]pass)%((?:25)*)3D)(?:(?!%\\2(?:26|23))(?:[^&\\s"'\`<>]|${INNER_QUOTE}))+`, 'gi'), `$1${HIDDEN}`],
  // A password can be several words, with commas: up to the end of the line.
  [new RegExp(`(?<![\\w-])([\\w-]{0,64}(?:passw|passphrase)[\\w-]{0,64}(?:[^\\S\\r\\n]*:|[^\\S\\r\\n]+=(?=[^\\S\\r\\n]))[^\\S\\r\\n]*)${NO_VALUE}[^\\s][^\\r\\n]*`, 'gi'), `$1${HIDDEN}`, PASSWORDS],
  // The address of a search index: any path of it can be the key (see isPrivateAddress).
  [/(?<![\w-])([\w-]{0,64}index[\w-]{0,64}\\{0,16}["'`]?\s*(?:[=-]>|[:=,])\s*\\{0,16}["'`]?https?:(?:\\{0,16}\/){2}[^\s"'`\\/?#,;}]+)\\{0,16}\/[^\s"'`\\,;}](?:[^\s"'`,;}\\]|\\+\/|[,;}](?=[^\s"'`]))*/gi, `$1/${HIDDEN}`, INDEXES],
  [/(?<![\w-])([\w-]{0,64}index[\w-]{0,64}(?:=|%(?:25)*3D)https?%(?:25)*3A(?:%(?:25)*2F){2}(?:[^%\s"'`&]|%(?:25)*(?:3A|40|5B|5D))+%(?:25)*2F)[^\s"'`&]+/gi, `$1${HIDDEN}`, INDEXES],
  [/(?<![\w-])((?:name|key|id|header)\\{0,16}["'`]?\s{0,8}:\s{0,8}\\{0,16}["'`][\w-]{0,64}index[\w-]{0,64}\\{0,16}["'`]\s{0,8},[^{}[\]\r\n]{0,200}?value\\{0,16}["'`]?\s{0,8}:\s{0,8}\\{0,16}["'`]https?:(?:\\{0,16}\/){2}[^\s"'`\\/?#,;}]+)\\{0,16}\/(?:[^\s"'`\\]|\\+\/)+/gi, `$1/${HIDDEN}`, INDEXES],
  // A field written as a line of settings: `apiKey: value`, `password = value`. Of a "token" also a word can be said ("token: received").
  [new RegExp(`(?<![\\w-])((?:[\\w-]{0,64}(?:passw|passphrase|passkey|secret|pwd|credential|code_verifier|key)[\\w-]{0,64}|pin|pass|auth)(?<=${SECRET_NAME})[^\\S\\r\\n]*(?:[=-]>|[:=])[^\\S\\r\\n]*)${NO_VALUE}\\S*[^\\s,;}\\])]`, 'gi'), `$1${HIDDEN}`],
  // The other words of a password of which one was hidden, up to the next name with a value or the end of the line.
  [new RegExp(`(?<![\\w-])([\\w-]{0,64}(?:passw|passphrase)[\\w-]{0,64}[^\\S\\r\\n]*[:=][^\\S\\r\\n]*\\(hidden\\))(?:[^\\S\\r\\n]+(?![\\w-]{1,64}[:=])[^\\s}\\])]+)+`, 'gi'), '$1', PASSWORDS],
  // One of digits only, which JSON writes without quotes.
  [/(?<![\w-])((?:pin|[\w-]{0,64}(?:passw|pwd|pair(?:ing)?[-_]?code)[\w-]{0,64})\\{0,16}["'`]?\s*[:=]\s*)\d+/gi, `$1${HIDDEN}`],
  [new RegExp(`(?<![\\w-])(${SECRET_NAME}[^\\S\\r\\n]*(?:[=-]>|[:=])[^\\S\\r\\n]*)(?=[^\\s"',;}]{0,200}[\\d_]|[^\\s"',;}]{20})[^\\s"',;{}()[\\]]{8,}`, 'gi'), `$1${HIDDEN}`],
  // On a command line, in the sign-in of a news server, and as XML.
  [new RegExp(`(--?${SECRET_NAME}[^\\S\\r\\n]+)(?!-)(?:"[^"\\r\\n]*"|'[^'\\r\\n]*'|[^\\s])+`, 'gi'), `$1${HIDDEN}`],
  [/(\bAUTHINFO\s+(?:USER|PASS)\s+)[^\r\n]+/gi, `$1${HIDDEN}`],
  [new RegExp(`(<${SECRET_NAME}(?:\\s[^<>]{0,200})?>)[^<]+`, 'gi'), `$1${HIDDEN}`],
  // Written apart, and names that say so only here.
  [/(?<![\w-])(api key[^\S\r\n]*[:=][^\S\r\n]*)(?!\(hidden\))[^\s,;}\])]+/gi, `$1${HIDDEN}`],
  [/(?<![\w-])((?:jwt|sig|[\w-]{0,40}signature)=)(?!\(hidden\))[^&\s"'`<>;]{6,}/gi, `$1${HIDDEN}`],
  // A session by its number, and a sign-in without the name of its header.
  [/(?<![\w-])((?:[\w-]{0,40}sess(?:ion[-_]?)?(?:id)?|sid)=)(?!\(hidden\))[^&\s"'`<>;]{6,}/gi, `$1${HIDDEN}`],
  [/\b(Basic\s+)(?=[A-Za-z0-9+/]*(?:[a-z][A-Z]|\d|={1,2}(?![\w=])))[A-Za-z0-9+/]{8,}={0,2}/g, `$1${HIDDEN}`],
  [/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/g, `$1${HIDDEN}`],
  [/\b(bearer\s+)(?=[\w.~+/=-]*\d)[\w.~+/=-]{16,}/gi, `$1${HIDDEN}`]
]

// A field named like a secret, up to the quote or bracket that opens its value: in JSON, in JSON inside JSON (backslashes before its
// quotes) and in what util.inspect prints (`Map(1) {`).
const FIELD_START = new RegExp(`(?<![\\w-])${SECRET_NAME}(?![\\w-])\\\\{0,16}["'\`]?\\s*(?:(?:[=-]>|[:=])\\s*(\\\\{0,16})(["'\`])|:[^\\S\\r\\n]*(?:[A-Z]\\w{0,40}(?:\\(\\d{1,9}\\))? )?(?=[{[])|=[^\\S\\r\\n]*(?=[{[]\\s*(?:\\\\{0,16}["'\`]|[{[]|\\w{1,64}\\s?:)))`, 'gi')
// A name and its value as a pair: ["authorization", "Basic ..."], the way headers are listed.
const PAIR_START = new RegExp(`\\[\\s{0,8}\\\\{0,16}["'\`]${SECRET_NAME}\\\\{0,16}["'\`]\\s{0,8},\\s{0,8}(\\\\{0,16})(["'\`])`, 'gi')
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

// A list or an object of search index addresses: of each only its server.
const INDEX_START = /(?<![\w-])[\w-]{0,64}index[\w-]{0,64}\\{0,16}["'`]?\s{0,8}(?:=>|[:=])\s{0,8}(?:[A-Z]\w{0,40}(?:\(\d{1,9}\))? )?(?=[{[])/gi
const INDEX_IN_LIST = /(https?:(?:\\{0,16}\/){2}[^\s"'`\\/?#,;}]+)\\{0,16}\/[^\s"'`\\,](?:[^\s"'`\\]|\\+\/)*/gi

// The list of extensions or the search index on a server of someone's own: anything before the names they always use can be the key.
const SLASH = '(?:\\\\{0,16}/|%(?:25)*2F)'
const EXTENSION_LIST = new RegExp(`(https?(?::|%(?:25)*3A)${SLASH}{2}([^\\s"'\`<>\\\\/?#%]+)(?:%(?:25)*3A\\d+)?)((?:${SLASH}[^\\s"'\`<>\\\\/?#%]+)+)(?=${SLASH}(?:(?:index|sources|manifest|health|site|latest)\\.json|(?:requests|healthz)(?![\\w.-])|sources${SLASH}|seed[\\w-]{0,40}\\.|rank(?:${SLASH}stream)?(?![\\w.-])|sync${SLASH}delta|anime${SLASH}anilist${SLASH}))`, 'gi')
// What stands beside the address of an extension or the list it came from, in the words of extensions/manager.js.
const EXTENSION_LINE = /(?:extension|manifest|repository|load source|occurred loading)[^\r\n]{0,400}\S{0,2000}/gi

const known = new Set()
/** @type {{ keys: RegExp | null, addresses: RegExp | null }} */
let patterns = { keys: null, addresses: null }

/**
 * Keys and private addresses known word for word (settingsSecrets.js `privateTexts`), which no rule has to recognise. Those from before
 * a change stay known: the log can still show them.
 * @param {unknown} texts an address starts with "https://"; its server stays readable. Anything else goes as a whole.
 */
export function rememberPrivate (texts) {
  if (!Array.isArray(texts)) return
  for (const text of texts.slice(0, 500)) {
    if (typeof text !== 'string' || text.length < 6 || text.length > 4000) continue
    known.delete(text)
    known.add(text)
    if (known.size > 500) known.delete(known.values().next().value)
  }
  const escape = (text) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
  const COLON = '(?::|%(?:25)*3A)'
  const encoded = (text) => escape(encodeURIComponent(text.toWellFormed?.() ?? text.replace(/[\ud800-\udfff]/g, ''))).replace(/%([\dA-F]{2})/g, (_, hex) => `%(?:25)*${hex.replace(/[A-F]/g, (one) => `[${one}${one.toLowerCase()}]`)}`)
  // As a form is sent: a space is "+", and a few more signs are encoded.
  const asForm = (text) => encoded(text).replace(/%\(\?:25\)\*20/g, '(?:\\+|%(?:25)*20)').replace(/!|'|~|\\\(|\\\)|\\\*/g, (sign) => `(?:${sign}|%(?:25)*${sign.slice(-1).charCodeAt(0).toString(16).replace(/[a-f]/g, (one) => `[${one}${one.toUpperCase()}]`)})`)
  const oneOf = (list, flags) => (list.length ? new RegExp(list.sort((a, b) => b.length - a.length).join('|'), flags) : null)
  const isAddress = (text) => /^https:\/\/[^/]+\/./.test(text)
  patterns = {
    keys: oneOf([...known].filter((text) => !isAddress(text)).flatMap((text) => [...new Set([escape(text).replaceAll('/', '\\\\{0,16}/'), escape(JSON.stringify(text).slice(1, -1)), asForm(text)])]), 'g'),
    addresses: oneOf([...known].filter(isAddress).map((text) => {
      const [host, ...path] = text.slice(8).split('/')
      // A server is written with its usual port or without.
      const server = escape(host).replaceAll(':', COLON) + (host.includes(':') ? '' : `(?:${COLON}(?:443|80))?`)
      return `(?<=(?:^|[^\\w.-]|%(?:25)*2F)${server}${SLASH})(?:${[...new Set([escape(path.join('/')).replaceAll('/', SLASH), encoded(path.join('/'))])].join('|')})(?![\\w-])`
    }), 'gi')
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
  if (patterns.keys) out = out.replace(patterns.keys, HIDDEN)
  if (patterns.addresses) out = out.replace(patterns.addresses, HIDDEN)
  return /** @type {any} */ (hideByRules(out))
}

// Most lines of a log hold nothing the rules look for. A look for the words they all need costs a fraction of trying each one.
const HAS_NAME = /token|secret|pass|pwd|verifier|pair|cookie|auth|credential|key|pin|x-|index|jwt|sig|sess|sid|basic|bearer|eyJ|def50|shiru-|wol-/i
const HAS_ADDRESS = /:\\{0,16}\/|%(?:25)*3A|[?&#]|%(?:25)*(?:3F|26|23)|remote/i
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
  if (hasName) for (const [find, put, needed] of RULES) if (!needed || needed.test(text)) out = out.replace(find, put)
  return hasAddress ? hideUrlPathKeys(hideQueryKeys(out.replace(...HEX_RULE), HIDDEN), HIDDEN) : out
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
  // A secret can be a text or a whole list of them (a password for each server); a yes or a count says nothing.
  const holdsText = (value) => (typeof value === 'string' ? value.length > 0 : value instanceof URL || (!!value && typeof value === 'object' && (value.size ?? Object.keys(value).length) > 0))
  const field = (key, value) => (isSecretLogKey(key) && (holdsText(value) || (typeof value === 'number' && /^pin$|passw|pwd|pair(?:ing)?[-_]?code/i.test(key)))) ? HIDDEN : typeof key === 'string' && !index && /index/i.test(key) ? scrubLogPart(value, new Map(), depth + 1, key) : scrubLogPart(value, seen, depth + 1, index)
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
    if (!isPlain && (depth > 3 || ArrayBuffer.isView(part) || part instanceof Date || part instanceof Promise || (typeof Node === 'function' && part instanceof Node) || Object.keys(part).length > 200)) return part
    seen.set(part, out = {})
    const named = [part.name, part.key, part.id, part.header].find((name) => isSecretLogKey(name) || (typeof name === 'string' && /index/i.test(name))) // { name: 'password', value: '...' }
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
    message.data = message.data.map((part) => {
      // Some objects cannot even be looked at. A line about them is not worth an error in whoever logged it.
      try { return scrubLogPart(part) } catch { return '(unreadable)' }
    })
  }
  return message
}
