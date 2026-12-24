/**
 * Private addresses that carry their key in the path (`https://index.example/<key>/health.json`, a tracker's
 * `/<passkey>/announce`, the paired PC's `/remote/v1/index/<key>`). Whoever sees such an address can use it, so it is
 * treated like a password wherever settings or log lines leave the app. Pure, no imports.
 */
// A key stands behind a slash, but not behind the two before the server: a long server name is no key.
// An address inside another one is percent-encoded (once or more), and JSON may write its slashes as "\/".
const LINK = /(?:https?|wss?|udp)(?::|%(?:25)*3A)(?:\\{0,16}\/|%(?:25)*2F){2}[^\s"'<>`]+/gi
const SEGMENT = /(?<!(?::|%(?:25)*3A)\\{0,16}(?:\/|%(?:25)*2F)\\{0,16})(\/|%(?:25)*2F)([A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/gi
// What a tracker has right before "/announce" is the viewer's passkey, also a short one or one that looks like a torrent id.
const PASSKEY = /(?<!(?::|%(?:25)*3A)\\{0,16}(?:\/|%(?:25)*2F)\\{0,16})(\/|%(?:25)*2F)(?:[A-Za-z0-9_-]{16,}|(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{8,15})(?=(?:\\{0,16}\/|%(?:25)*2F)announce)/gi

// Some have it behind "announce", as another part of the path or in the query under any name.
const ANNOUNCE_KEY = /(announce(?:\.php)?(?:\\{0,16}\/|%(?:25)*2F)|(?<=announce[^\s"'<>`]{0,300}(?:[?&]|%(?:25)*(?:3F|26)))[\w.-]{1,64}(?:=|%(?:25)*3D))(?:[A-Za-z0-9_-]{16,}|(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{8,15})(?![\w%-])/gi

/** An apostrophe or backquote inside a value, not the one that closes the text the value stands in: that one has an end after it. */
export const INNER_QUOTE = "(?:['`](?!['`)]{0,16}\\)\\.\\w{1,30}\\()(?=[^\\s,;)}\\]\"'`<>]|['`)]{1,16}[\\w%.(!*~$+/-])|\"(?=[^\\s,;:)}\\]\"'`<>\\\\]))"

// The name and password before the server of an address (`https://name:password@host`), up to the last "@" before the path. As
// with keys below, an encoded address ends them with an "@" encoded as many times as itself; in a plain one "%40" is part of them.
const SCHEME = '(?<![\\w+.-])[a-z][\\w+.-]{1,15}'
const SIGN_IN = new RegExp(`(${SCHEME}:(?:\\\\{0,16}/){2})(?:[^/\\\\?#\\s"'\`<>]|${INNER_QUOTE})+@|(${SCHEME}%(?<deep>(?:25)*)3A(?:%\\k<deep>2F){2})(?:(?!%\\k<deep>(?:2F|3F|23))(?:[^/&\\s"'\`<>]|${INNER_QUOTE}))+%\\k<deep>40`, 'gi')

/**
 * @param {string} text
 * @param {string} put what stands in place of the name and password
 */
export function hideSignIn (text, put) {
  return text.replace(SIGN_IN, (all, plain, encoded) => (plain || encoded) + put)
}

// What the PC host gives out: the page to send files to the TV and the index address of a paired device.
const HOST_KEY = /((?:\/|%(?:25)*2F)remote(?:\\{0,16}\/|%(?:25)*2F)v1(?:\\{0,16}\/|%(?:25)*2F)(?:drop|index)(?:\\{0,16}\/|%(?:25)*2F))[A-Za-z0-9_-]{16,}/gi

/**
 * A key in the query of an address, whatever the site calls it (`apikey`, `authkey`, `torrent_pass`, `rsskey`, `access_token`),
 * also inside an encoded address.
 */
const NAMED_KEY = '(?:api|encryption|signing|master|auth|rss|access|private|user|torrent|feed|session|download|client|app|security|site)'
const KEY_NAME = `(?:[\\w.-]{0,64}(?:passkey|passwd|password|pwd|authorization|cookie|token|secret|auth|code_verifier|${NAMED_KEY}[_.-]?key)|(?:[\\w.-]{0,64}[_.-])?(?:pass|key)|(?:[\\w.-]{0,64}[_.-])?(?:sig(?:nature)?|credential|passphrase|session|sid)|(?:(?:[\\w.-]{0,64}[_.-])?(?:auth|authorization|access|device|user|invite|login|verification|pair(?:ing)?)[_.-]?)?code)`
// A plain value goes on to the next "&", with any "%26" in it. An encoded one ends at an "&" encoded as many times as itself.
const QUERY_SECRET = new RegExp(`([?&#]${KEY_NAME}(?:=|%3D))(?:[^&#\\s"'\`<>]|${INNER_QUOTE})+|(%(?<deep>(?:25)*)(?:3F|26|23)${KEY_NAME}%\\k<deep>3D)(?:(?!%\\k<deep>26)(?:[^&#\\s"'\`<>]|${INNER_QUOTE}))+`, 'gi')

// A site can call its key anything (Newznab feeds: `r=`), so a value that looks like one counts whatever its name, unless that name
// says it is something to look for.
const QUERY_VALUE = /((?:[?&]|%(?:25)*(?:3F|26))(?!(?:q|s|query|search|term|title|name|keywords?|filter)(?:=|%))[\w.-]{1,64}(?:=|%(?:25)*3D))([A-Za-z0-9_-]{24,})(?![A-Za-z0-9_-])/gi

/**
 * @param {string} text
 * @param {string} put what stands in place of the key
 */
export function hideQueryKeys (text, put) {
  return text
    .replace(QUERY_SECRET, (all, plain, encoded) => (plain || encoded) + put)
    .replace(QUERY_VALUE, (all, start, value) => (looksLikeKey(value) ? start + put : all))
}

/** What stands in the query of an address under the name of a key, as it is written there and as it is meant. @param {string} address @returns {string[]} */
export function queryKeys (address) {
  return [...address.matchAll(QUERY_SECRET)].flatMap(([all, plain, encoded]) => {
    const value = all.slice((plain || encoded).length)
    try { return [...new Set([value, decodeURIComponent(value)])] } catch { return [value] }
  })
}

/**
 * Random keys mix letters, digits and capitals all along; titles in an address are words split by dashes, so a shorter key counts
 * only without any or when it changes all the time. A plain 40-digit hash is a public torrent id.
 */
export function looksLikeKey (segment) {
  const turnsIn = (text) => (text.match(/[a-z](?=[A-Z\d])|[A-Z](?=\d)|\d(?=[A-Za-z])/g) || []).length
  // What a release name has of digits between letters says nothing: S03E05, 1080p, x265, 2nd, v2.
  const turns = turnsIn(segment.replace(/(?<![A-Za-z\d])(?:s\d{1,2}(?:e\d{1,4})?|\d{3,4}p|[xh]26[45]|\d+(?:st|nd|rd|th)|v\d)(?![A-Za-z\d])/gi, ''))
  if (segment.length < 32) return (segment.length >= 24 && /^(?=.*\d)(?=.*[a-z])[a-z\d]+$/i.test(segment)) || /^(?=.*\d)(?=.*[a-f])[\da-f]+$/i.test(segment) || (/[A-Z]/.test(segment) && turnsIn(segment.replace(/s\d{1,2}(?:e\d{1,4})?|\d{3,4}p|[xh]26[45]|\d+(?:st|nd|rd|th)|v\d/gi, '')) >= 3)
  if (/^[0-9a-f]{40}$/i.test(segment)) return false
  if (segment.split(/[-_]+/).some((run) => run.length >= 12 && /\d/.test(run) && /[a-z]/i.test(run))) return true
  return turns >= 4
}

/**
 * @param {string} text
 * @param {string} [put] what stands in place of the key
 */
export function hideUrlPathKeys (text, put = '(hidden)') {
  return text.replace(HOST_KEY, `$1${put}`).replace(LINK, (url) => /^https?:\/\/s\d\.anilist\.co\//i.test(url) ? url : url.replace(PASSKEY, `$1${put}`).replace(ANNOUNCE_KEY, `$1${put}`).replace(SEGMENT, (all, slash, segment) => (looksLikeKey(segment) ? slash + put : all)))
}

/** The part of a field's name that says it holds a password or key: one list for the settings and the log. For use inside a RegExp. */
export const SECRET_WORD = '(?:token(?!i[sz])|secret|passkey|passw|passphrase|passcode|pin[-_]?code|torrent_pass|code_verifier|pair(?:ing)?[-_]?code|pwd|cookie|authorization|credential|' + NAMED_KEY + '[-_]?key)'
/** "pass", "userPass", "user_pass", but not "bypass" or "passed". */
export const PASS_NAME = '[\\w-]{0,64}(?<!by|com|over|sur|tres|under)pass'
/** Names that say so only when they are the whole name. */
export const SECRET_WHOLE_WORD = '(?:' + PASS_NAME + '|auth|pin|(?:client[-_]?)?user[-_]?name|x-(?:[\\w-]{0,40}-)?(?:auth|key))'

/** Names of what is only of use for a while, or proves something. Settings have none of these; the log hides them. */
export const SECRET_IN_LOG = '(?:jwt|sig|hmac|t?otp|[\\w-]{0,40}signature|[\\w-]{0,40}sess(?:ion)?[-_]?id|sid|auth[-_]?code|cf_clearance)'

/** Servers anyone can read from: nothing in an address there is a key by itself. */
export const PUBLIC_HOSTS = /^(?:(?:raw|gist)\.githubusercontent\.com|(?:gist\.)?github\.com|gitlab\.com|codeberg\.org|cdn\.jsdelivr\.net|esm\.sh|unpkg\.com|[\w-]+\.git(?:hub|lab)\.io)$/i

/**
 * The address an extension came from, where nothing secret may show: on a server of someone's own, every part of it but the name of
 * the file can be the key.
 * @param {string} address
 * @param {boolean} [isEntry] it is what an extension is filed under: the address with the extension's own name behind it
 */
export function shownExtension (address, isEntry = false) {
  const shown = hideUrlPathKeys(hideQueryKeys(hideSignIn(address, ''), '(hidden)'))
  const [, server, host, path] = /^(https?:\/\/([^/?#]+))\/([^?#]*)/i.exec(shown) || []
  if (hasKeyInServer(address)) return shownAddress(address)
  if (!host || !path || PUBLIC_HOSTS.test(host)) return shown
  const parts = path.split('/')
  const last = parts.pop()
  const isDeeper = parts.some(Boolean)
  const isName = (isEntry && isDeeper) || (/\.\w{1,5}\W*$/.test(last) && !new RegExp(SECRET_WORD, 'i').test(last) && !isOddPart(last))
  if (!isName) return `${server}/(hidden)`
  return isDeeper ? `${server}/(hidden)/${last}` : hideOddValues(shown, '(hidden)')
}

/** The same, where several stand in one list: those that would look alike are counted. @param {string} address @param {string[]} all */
export function shownApart (address, all) {
  const shown = shownExtension(address)
  const alike = [...new Set(all)].filter((one) => shownExtension(one) === shown)
  return alike.length > 1 && alike.indexOf(address) > 0 ? `${shown} (${alike.indexOf(address) + 1})` : shown
}

// Not what is looked for in a feed: a title can have a year in it.
const ODD_VALUE = /([?&](?!(?:q|s|query|search|term|title|name|keywords?|filter)=)[\w.-]{1,64}=)((?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{8,})(?![\w-])/gi

/** What stands in the query of an address and no word would look like, whatever it is called there. @param {string} address @returns {string[]} */
export const oddValues = (address) => [...address.matchAll(ODD_VALUE)].map(([, , value]) => value)
/** The same address without them. @param {string} address @param {string} put */
export const hideOddValues = (address, put) => address.replace(ODD_VALUE, `$1${put}`)

/**
 * Whether a text is words and numbers, as names and what is looked for in releases are: "anime2026", "v1beta2", "HEVC-10bit-AAC2-DDP5",
 * "SubsPlease-S01E02". A key changes between letters, digits and capitals inside its parts as well.
 * @param {string} text
 */
export function isMadeOfWords (text) {
  return text.split(/[-_.+=/]+/).every((part) => WORD.test(part))
}
const LETTERS = '(?:[A-Z]{0,14}[a-z]{0,14}|(?:[A-Z][a-z]{2,14}){2,4})'
const WORD = new RegExp(`^(?:\\d+|\\d{0,4}${LETTERS}|${LETTERS}\\d{0,4}|v\\d+[a-z]*\\d*|S\\d{1,2}(?:E\\d{1,4})?(?:v\\d)?)$`)

/** What of a value is a key by its looks, whatever its field is called: several can stand in one ("key1, key2", "name:key"). Addresses have rules of their own. @param {string} value */
export const keysByLooks = (value) => value.replace(/https?:\/\/[^\s"'<>#,;|]+/gi, ' ').split(/[^\w+/=.-]+/).filter((text) => {
  if (!/^[\w+/=.-]{16,}$/.test(text) || /^[\da-f]{40}$/i.test(text) || isMadeOfWords(text)) return false // 40 hex digits are a torrent's public id
  return looksLikeKey(text.replace(/[+/=.]/g, '_')) || (/^[a-z\d]+$/i.test(text) && (text.match(/[a-z](?=\d)|\d(?=[a-z])/gi) || []).length >= 3)
})

/** Whether the query of an address has what no word would look like, whatever it is called there (Newznab: `r=`). @param {string} text */
export const hasOddValue = (text) => oddValues(text).some((value) => !isMadeOfWords(value) && !/^[\da-f]{40}$/i.test(value))

/** Whether the name of a server is the key: `https://<key>.example.org/`. @param {string} text */
export const hasKeyInServer = (text) => keysInServer(text).length > 0
export const keysInServer = (text) => [...text.matchAll(/https?:\/\/(?:[^/?#\s@]*@)?([^/?#\s:]+)/gi)].flatMap(([, host]) => (PUBLIC_HOSTS.test(host) ? [] : host.split('.').flatMap(keysByLooks)))

/** The name of a server without the part of it that is a key. @param {string} host */
export const shownHost = (host) => host.split('.').map((part) => (keysByLooks(part).length ? '(hidden)' : part)).join('.')

/**
 * Whether a part of a path is what no word would look like. Before the ending of a file it takes more: names of files are odd at times.
 * @param {string} part
 */
export function isOddPart (part) {
  const [, name] = /^([\w-]{8,})(?:\.\w{1,5}){1,2}$/.exec(part) || []
  if (name && (name.match(/[a-z](?=[A-Z\d])|[A-Z](?=\d)|\d(?=[A-Za-z])/g) || []).length < 3) return false
  const text = name || part
  return /^(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{6,}$/i.test(text) && !isMadeOfWords(text)
}

/**
 * Whether an address has a part that no word would look like (`https://a.example/rss/Kq7ZpW3x`), on a server not everyone reads from.
 * @param {string} value
 */
export function hasOddPart (value) {
  const [, host, path] = /^\s*(?:https?:\/\/)?(?:[^/?#\s]*@)?([^/?#\s@]{1,253})\/([^?#\s]*)(?:[?#]\S*)?\s*$/i.exec(value) || []
  return !!host && /.\../.test(host) && !PUBLIC_HOSTS.test(host) && path.split('/').some(isOddPart)
}

/** @param {unknown} value */
export function hasUrlPathKey (value) {
  return typeof value === 'string' && hideUrlPathKeys(value) !== value
}

// Settings that hold a search index address (`indexUrl`, `releaseIndexUrl`, whatever an extension calls its own). The whole
// path of such an address can be the key, whatever it looks like.
const INDEX_ADDRESS = /index/i

/**
 * Whether a setting holds an address that works like a password.
 * @param {string} key the setting's name
 * @param {unknown} value
 */
export function isPrivateAddress (key, value) {
  if (typeof value !== 'string') return false
  return hasUrlPathKey(value) || isIndexAddress(key, value)
}

/** Whether it is the address of an index with anything behind the server. @param {string} key @param {unknown} value */
export function isIndexAddress (key, value) {
  const [, host] = /^https?:\/\/([^/?#]+)\/[^/?#]/i.exec(String(value ?? '').trim()) || []
  // `sourcesUrl` is where an extension finds its index: on a server of someone's own it is as private.
  return !!host && (INDEX_ADDRESS.test(key) || (/^sources?url$/i.test(key) && !PUBLIC_HOSTS.test(host)))
}

/** Whether an address shows a key wherever it is: in its path, its query or before the server. @param {string} key @param {unknown} value */
export function hasKeyInAddress (key, value) {
  return isPrivateAddress(key, value) || (typeof value === 'string' && (hideSignIn(value, '') !== value || hideQueryKeys(value, '') !== value))
}

/** The server of an address and nothing else of it: no sign-in, path or query. @param {unknown} url */
export function addressHost (url) {
  try { return new URL(String(url).trim()).host } catch { return '' }
}

/** Of a private address only its server, and nothing at all when anything else stands beside it. @param {unknown} address */
export function shownAddress (address) {
  const scheme = /^\s*(https?):\/\/\S+\s*$/i.exec(String(address))?.[1]
  const host = scheme && addressHost(address)
  return host && !hasKeyInServer(`${scheme}://${host}`) ? `${scheme}://${host}/(hidden)` : '(hidden)'
}
