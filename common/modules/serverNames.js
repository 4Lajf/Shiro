/**
 * Whether a setting can name a server. An extension calls its settings what it likes, and `fetch` reads an address in too many ways to
 * list them (`//a.example`, `a。example`, `1566824482`), so it goes the other way round: known are the few forms that surely name none,
 * and whatever is not one of them counts. The worst that comes of a mistake is a key to be entered again; the other mistake would send
 * a key to someone else's server. Pure, no imports.
 */

/** Settings that are part of an address whatever stands in them. */
const ADDRESS_KEYS = new Set(['url', 'fallbackUrl', 'wakeUrl', 'host', 'port', 'clientUrl', 'tls'])
const ADDRESS_KEY_PATTERN = /url|host|endpoint|server|origin|domain|proxy/i

/** Whether a setting is part of an address by its name. @param {string} name */
export const isAddressName = (name) => ADDRESS_KEYS.has(name) || ADDRESS_KEY_PATTERN.test(name) || /(?:^|[_-])port$|[a-z\d]Port$/.test(name) // apiPort, not support
/**
 * Settings that say how safely a server is spoken to: a key that goes along with "ssl: false" can be read on the way. Taken widely, by
 * any word of the name (`strictSSL`, `skipCertCheck`, `proto`): the worst is a key to be entered again.
 * @param {string} name
 */
export const isSafetyName = (name) => /ssl|tls|http|encrypt|insecure|self[-_]?signed|unauthori[sz]ed|plain[-_]?text|(?<!con)cert(?!ain)/i.test(name) ||
  name.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).some((word) => /^(?:secured?|proto(?:col)?|scheme|verify|verification|validate|trust|unsafe)$/.test(word))
/** The same for the app's own settings, whose names are known. @param {string} name */
export const isOwnAddressName = (name) => ADDRESS_KEYS.has(name)

// Node in the Android app is built without ICU and knows no \p{...}: there it is the letters of most languages, and a word of another
// one counts as a server, which is the safe side.
const LETTERS = (() => {
  try {
    new RegExp('\\p{L}', 'u') // eslint-disable-line no-new
    return '\\p{L}\\p{M}\\p{N}'
  } catch {
    return 'a-zA-Z0-9\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u024F\\u0300-\\u036F\\u0370-\\u03FF\\u0400-\\u04FF\\u0590-\\u05FF\\u0600-\\u06FF\\u0900-\\u097F\\u0E00-\\u0E7F\\u1E00-\\u1EFF\\u3040-\\u30FF\\u3400-\\u9FFF\\uAC00-\\uD7AF'
  }
})()
const WORD = `[${LETTERS}_+-]`
/** `localhost`, or a number `fetch` takes for an address: 0x5db8d822, 1566824482. */
const HOST_ALONE = '(?:localhost|0x[\\da-f]*|\\d{8,})(?:[/%.:]|$)'

const FILE_ENDING = 'srt|ass|ssa|vtt|sub|sup|idx|mk[vas]|mp[34]|m4[av]|avi|webm|m2ts|ts|flac|aac|opus|ogg|wav|jpe?g|png|webp|gif|json|js|txt|nfo|xml|html?|rss|torrent|nzb|rar|7z'

/** Forms of a word that names no server, each with some it is for. Letters and digits without a dot can only be a name in one's own network. */
export const PLAIN_FORMS = [
  { form: `(?!//|/${HOST_ALONE}|${HOST_ALONE})/?${WORD}*(?:/${WORD}+)*[/%.]?`, examples: ['', 'best', 'Zażółć', '1080p', '50%', 'BD/WEB', '/anime/new', 'etc.'] },
  { form: `(?!.*//|${HOST_ALONE})${WORD}+/(?:\\d+(?:\\.\\d+)*[\\w+-]*|${WORD}+(?:/${WORD}+)*(?:\\.(?:${FILE_ENDING}))?)?`, examples: ['Mozilla/5.0', 'text/plain', 'anime/list.json'] },
  { form: '\\d{1,2}(?:[:-]\\d{1,2}){1,3}', examples: ['22:00', '16:9', '12:30-14:00'] },
  { form: `(?!(?:https?|wss?|ftp):|${HOST_ALONE})${WORD}+:(?:(?!\\d)${WORD}+)?`, examples: ['movie:yes', 'Accept:'] },
  // Not any word behind a dot: put behind `https://api.example.co`, ".com" is another server.
  { form: `\\.(?:\\d+|${FILE_ENDING})`, examples: ['.srt', '.5'] },
  { form: '(?:\\{\\w+\\}[._-]?)+', examples: ['{title}.{episode}'] },
  { form: '[a-z]:[\\\\/].*', examples: ['C:\\My.Anime'] }
]
const PLAIN_WORD = new RegExp(PLAIN_FORMS.map(({ form }) => `^(?:${form})$`).join('|'), 'iu')

const NUMBER = /^(?:0x[\da-f]*|\d+)$/i
/**
 * A word with dots whose last part starts with a digit: no name of a server ends so (1.5GB, H.265, v0.1.2). Numbers alone are an address
 * for `fetch` (1.5 is 1.0.0.5), so they only count as a number where one stood before.
 */
function isVersion (word, besideNumbers) {
  const parts = word.split('.')
  if (parts.length < 2 || !parts.every((part) => /^[\w-]+$/.test(part)) || !/^(?!0x[\da-f])\d/i.test(parts[parts.length - 1])) return false
  return !parts.every((part) => NUMBER.test(part)) || (besideNumbers && /^\d{1,4}\.\d{1,3}x?$/.test(word))
}

/**
 * @param {string} text
 * @param {unknown} [other] what stands in its place on the other side
 */
export function namesServer (text, other) {
  const besideNumbers = typeof other === 'number' || (typeof other === 'string' && /(?<![\w.])\d+(?:\.\d+)?x?(?![\w.])/.test(other))
  const isPlain = (word) => PLAIN_WORD.test(word) || isVersion(word, besideNumbers)
  // Put behind an address, "@" makes a sign-in of what stood there and a server of what follows, also of a number.
  const isPlainPart = (word) => (word.includes('@') ? (part) => PLAIN_WORD.test(part) || isVersion(part, false) : isPlain)
  // As `fetch` reads it: other ways to write a letter, digit or dot are the plain one, line breaks and tabs do not count.
  const read = text.normalize('NFKC')
  return [read, read.replace(/[\t\r\n]/g, '')].some((one) => one.split(/[\s,;|]+/)
    .some((word) => !isPlain(word) && !word.split(/[[\](){}"'*!<>=?&#~$^@]+/).every(isPlainPart(word))))
}

const numberIn = (value) => (typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d+(?:\.\d+)?\s*$/.test(value.normalize('NFKC')) ? Number(value.normalize('NFKC')) : NaN)

const decimalsOf = (value) => /\.(\d+)\s*$/.exec(String(value ?? '').normalize('NFKC'))?.[1].length || 0

/**
 * The same of anything a setting can be, names inside it included.
 * @param {unknown} value
 * @param {any} [other] what stands in its place on the other side
 */
function holdsServer (value, other) {
  const number = numberIn(value)
  if (!Number.isNaN(number)) {
    if (number < 1 || (number < 2 ** 24 && Number.isInteger(number))) return false // no address anyone can have
    // A size stays a size of about that order. A text, nothing or a small number that turns into 1566824482 or 93.123 does not.
    const before = numberIn(other)
    // A whole number this large is an address as well (1572395042 is 93.184.216.34), unless it is a round one in place of a large one.
    if (Number.isInteger(number)) return !(before * 16 >= number && (number % 1000 === 0 || number % 1024 === 0))
    // Nor does a short number get a long tail: 18.1234567 is 18.18.214.135 for `fetch`. (A ratio like 1.7777778 had one before.)
    if (decimalsOf(value) > 3 && decimalsOf(other) <= 3) return true
    return Number.isNaN(before) || (number >= 32 && before * 16 < number)
  }
  if (typeof value === 'string') return namesServer(value, other)
  if (!value || typeof value !== 'object') return false
  return Object.entries(value).some(([name, entry]) => namesServer(name) || (isAddressName(name) && entry != null && entry !== '') || holdsServer(entry, other?.[name]))
}

/**
 * Whether a setting of an extension is, or was, part of an address: by its name, or by what it holds on either side.
 * @param {string} name
 * @param {unknown} value
 * @param {unknown} [other] what stands in its place on the other side
 */
export const isAddressSetting = (name, value, other) => isAddressName(name) || holdsServer(value, other) || holdsServer(other, value)

/** Every text in a value, however deep. @param {unknown} value @returns {string[]} */
const textsIn = (value) => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : [])

/**
 * Whether what is put behind the name of a server can become a part of that name: a path or query that no longer begins with "/", "?" or
 * "#". Behind `https://api.good.co`, "m/v1" is another server. (What begins with a dot: PLAIN_FORMS.) The same in lists of them.
 * @param {unknown} before
 * @param {unknown} after
 */
export function losesItsSlash (before, after) {
  const [texts, now] = [textsIn(before), textsIn(after)]
  return texts.some((text) => /^\s*[/?#]/.test(text) && !now.includes(text)) && now.some((text) => /^\s*[^\s/?#.]/.test(text) && !texts.includes(text))
}
