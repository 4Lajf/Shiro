/**
 * Private addresses that carry their key in the path (`https://index.example/<key>/health.json`, a tracker's
 * `/<passkey>/announce`, the paired PC's `/remote/v1/index/<key>`). Whoever sees such an address can use it, so it is
 * treated like a password wherever settings or log lines leave the app. Pure, no imports.
 */
// A key stands behind a slash, but not behind the two before the server: a long server name is no key.
// An address inside another one is percent-encoded (once or more), and JSON may write its slashes as "\/".
const LINK = /(?:https?|wss?|udp)(?::|%(?:25)*3A)(?:\\{0,16}\/|%(?:25)*2F){2}[^\s"'<>`]+/gi
const SEGMENT = /(?<!(?::|%(?:25)*3A)\\{0,16}(?:\/|%(?:25)*2F)\\{0,16})(\/|%(?:25)*2F)([A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/gi
// The same beside another sign in a part of the path, or behind "#": "realdebrid=<key>", "user:<key>", "%7C<key>".
const IN_SEGMENT = /([=:~@.|,;!$*()+#]|%(?!(?:25)*2F)(?:25)*[\dA-F]{2})([A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/gi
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
// Download Relay Server bearer tokens carry digits alongside letters or mixed case (never plain lowercase slugs or pure numbers).
const isRelayToken = (token) => (/[A-Za-z]/.test(token) && /\d/.test(token)) || (/[a-z]/.test(token) && /[A-Z]/.test(token))
// Download Relay Server API bearer paths (/api/f/<token>, /api/s/<shareToken>), plain or encoded.
const RELAY_API_KEY = /((?:\/|%(?:25)*2F)api(?:\\{0,16}\/|%(?:25)*2F)[fs](?:\\{0,16}\/|%(?:25)*2F))([A-Za-z0-9_-]{6,64})(?=$|[/?#&\s"'<>\\]|%(?:25)*(?:2F|3F|23|26))/gi
// Download Relay Server public invite/download URLs ONLY inside full http(s) links:
// - /f/<token> as the final path segment (never /f/extensions/index.json or /f/anime-releases/rss.xml)
// - /d/<shareToken> at end or followed only by numeric file index /<digits> (never /mnt/d/Downloads or /d/123456)
const RELAY_LINK_F_KEY = /((?:\/|%(?:25)*2F)f(?:\\{0,16}\/|%(?:25)*2F))([A-Za-z0-9_-]{6,64})(?=(?:\\{0,16}\/|%(?:25)*2F)?(?:$|[?#&\s"'<>\\]|%(?:25)*(?:3F|23|26)))/gi
const RELAY_LINK_D_KEY = /((?:\/|%(?:25)*2F)d(?:\\{0,16}\/|%(?:25)*2F))([A-Za-z0-9_-]{6,64})(?=(?:(?:\\{0,16}\/|%(?:25)*2F)\d{1,5})?(?:$|[?#&\s"'<>\\]|%(?:25)*(?:3F|23|26)))/gi

/**
 * A key in the query of an address, whatever the site calls it (`apikey`, `authkey`, `torrent_pass`, `rsskey`, `access_token`),
 * also inside an encoded address.
 */
const NAMED_KEY = '(?:api|encryption|signing|master|auth|rss|access|private|user|torrent|feed|session|download|client|app|security|site|nzb|torbox|debrid|jackett|prowlarr|indexer|licen[cs]e)'
const KEY_NAME = `(?:[\\w.-]{0,64}(?:passkey|passwd|password|pwd|authorization|cookie|token|secret|auth|code_verifier|${NAMED_KEY}[_.-]?key)|(?:[\\w.-]{0,64}[_.-])?(?:pass|pw|key)|(?:[\\w.-]{0,64}[_.-])?(?:sig(?:nature)?|credential|passphrase|session|sid)|(?:(?:[\\w.-]{0,64}[_.-])?(?:auth|authorization|access|device|user|invite|login|verification|pair(?:ing)?)[_.-]?)?code)`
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

const SERVER = /^[a-z]+(?::|%(?:25)*3A)(?:\\{0,16}\/|%(?:25)*2F){2}(?:(?!%(?:25)*(?:2F|3F|23))[^/?#\\])*/i
/** An address with something done to what is behind its server, but for the query, where other rules hold. @param {string} url @param {(part: string) => string} change */
function outsideQuery (url, change) {
  const [server = ''] = SERVER.exec(url) || []
  const rest = url.slice(server.length)
  const at = rest.search(/\?|%(?:25)*3F/i)
  if (at === -1) return server + change(rest)
  const end = rest.indexOf('#', at)
  return server + change(rest.slice(0, at)) + (end === -1 ? rest.slice(at) : rest.slice(at, end) + change(rest.slice(end)))
}

/**
 * @param {string} text
 * @param {string} [put] what stands in place of the key
 */
export function hideUrlPathKeys (text, put = '(hidden)') {
  const hideKey = (all, before, segment) => (looksLikeKey(segment) ? before + put : all)
  const hideRelay = (all, before, token) => (isRelayToken(token) ? before + put : all)
  return text.replace(HOST_KEY, `$1${put}`).replace(RELAY_API_KEY, hideRelay).replace(LINK, (url) => /^https?:\/\/s\d\.anilist\.co\//i.test(url) ? url : outsideQuery(url, (part) => part.replace(RELAY_LINK_F_KEY, hideRelay).replace(RELAY_LINK_D_KEY, hideRelay).replace(IN_SEGMENT, hideKey)).replace(PASSKEY, `$1${put}`).replace(ANNOUNCE_KEY, `$1${put}`).replace(SEGMENT, hideKey))
}

/** The part of a field's name that says it holds a password or key: one list for the settings and the log. For use inside a RegExp. */
export const SECRET_WORD = '(?:token(?!i[sz])|secret|passkey|passw|passphrase|passcode|pin[-_]?code|torrent_pass|code_verifier|pair(?:ing)?[-_]?code|pwd|cookie|authorization|credential|auth[-_]?header|' + NAMED_KEY + '[-_]?key)'
/** "pass", "userPass", "user_pass", but not "bypass" or "passed". */
export const PASS_NAME = '[\\w-]{0,64}(?<!by|com|over|sur|tres|under)pass'
/** "pw", "user_pw", "loginPw", but not "spw". */
export const PW_NAME = '(?:[\\w-]{0,40}[_-]|user|login|admin|my|db)?pw'
/** Names that say so only when they are the whole name. */
export const SECRET_WHOLE_WORD = '(?:' + PASS_NAME + '|' + PW_NAME + '|sess(?:ion)?|auth|pin|(?:client[-_]?)?user[-_]?name|x-(?:[\\w-]{0,40}-)?(?:auth|key))'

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
  if (host && shownHost(host) !== host) return shownAddress(address)
  if (!host || !path || PUBLIC_HOSTS.test(host)) return shown
  const parts = path.split('/')
  const last = parts.pop()
  const isDeeper = parts.some(Boolean)
  const isName = (isEntry && isDeeper) || (/\.\w{1,5}\W*$/.test(last) && !new RegExp(SECRET_WORD, 'i').test(last) && !oddIn(last, 6).length)
  if (!isName) return `${server}/(hidden)`
  return isDeeper ? `${server}/(hidden)/${last}` : hideOddPlaces(shown, '(hidden)')
}

/** The same, where several stand in one list: those that would look alike are counted. @param {string} address @param {string[]} all */
export function shownApart (address, all) {
  const shown = shownExtension(address)
  const alike = [...new Set(all)].filter((one) => shownExtension(one) === shown)
  return alike.length > 1 && alike.indexOf(address) > 0 ? `${shown} (${alike.indexOf(address) + 1})` : shown
}

// An address, also one of several in a text.
const ADDRESS = /(?:https?|wss?|udp):\/\/(?:(?![,;|]\s{0,8}(?:https?|wss?|udp):)[^\s"'<>`])+/gi
// Not what is looked for in a feed: a title can have a year in it.
const SEARCHED = /^(?:q|s|query|search|term|title|name|keywords?|filter)$/i

/** What of one part of an address no word would look like, whatever stands around it ("realdebrid=<key>", "user:<key>", "v1.<key>", "%7B...%7D"). */
function oddIn (part, shortest, isWide = false) {
  let text = part
  try { for (let n = 0; n < 3 && text.includes('%'); n++) text = decodeURIComponent(text) } catch {}
  // Before the ending of a file it takes more: names of files are odd at times.
  const isFile = /\.[a-z][a-z\d]{0,4}$/i.test(text)
  return text.split(/[^\w-]+/).filter((piece) => piece.length >= (isFile ? 8 : shortest) && /[a-z]/i.test(piece) && (/\d/.test(piece) || (piece.length >= 12 && /[a-z][A-Z]/.test(piece))) && (isWide || !isMadeOfWords(piece)) &&
    (!isFile || (piece.match(/[a-z](?=[A-Z\d])|[A-Z](?=\d)|\d(?=[A-Za-z])/g) || []).length >= 3))
}

/**
 * Where in an address a key stands by its looks. The one place that takes an address apart, for the backup, the report, the log and what
 * is shown: each part of the server's name, of the path, of the query and what is behind "#" is looked at by itself.
 * @param {string} address
 * @param {boolean} isWide a word with a number in the query counts as well (`k=mysecret123`): for what only is shown, where nothing is lost by it
 * @returns {Array<{ where: 'server' | 'path' | 'query' | 'fragment', raw: string, keys: string[] }>} `raw`: the whole part as it is written there
 */
function placesIn (address, isWide) {
  const [, host = '', path = '', query = '', fragment = ''] = /^[a-z]+:\/\/(?:[^/?#]*@)?([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i.exec(address) || []
  const server = host.replace(/:\d*$/, '')
  const values = query.split('&').map((pair) => [pair.slice(0, Math.max(0, pair.indexOf('='))), pair.slice(pair.indexOf('=') + 1)]).filter(([name]) => !SEARCHED.test(name))
  const places = values.map(([, raw]) => ({ where: 'query', raw, keys: oddIn(raw, 8, isWide).filter((key) => !/^[\da-f]{40}$/i.test(key)) })) // 40 hex digits are a torrent's public id
  if (!PUBLIC_HOSTS.test(server)) {
    places.push(...server.split('.').map((raw) => ({ where: 'server', raw, keys: keysByLooks(raw) })))
    places.push(...path.split('/').map((raw) => ({ where: 'path', raw, keys: oddIn(raw, 6) })), { where: 'fragment', raw: fragment, keys: oddIn(fragment, 6) })
  }
  return places.filter(({ keys }) => keys.length)
}

/** The same of every address in a text, or of a text that is one without "https://". @param {string} text @param {boolean} [isWide] */
export function oddPlaces (text, isWide = false) {
  const [, server = ''] = /^\s*([^/?#\s]{1,300})\/\S*\s*$/.exec(text) || []
  const addresses = text.match(ADDRESS) || (/.\../.test(server) ? [`https://${text.trim()}`] : [])
  return addresses.flatMap((address) => placesIn(address, isWide))
}
/** @param {string} text @param {boolean} [isWide] */
export const oddKeys = (text, isWide = false) => oddPlaces(text, isWide).flatMap(({ keys }) => keys)
/** The same text without them. @param {string} text @param {string} put */
export const hideOddPlaces = (text, put) => text.replace(ADDRESS, (address) => placesIn(address, true).reduce((left, { raw }) => left.split(raw).join(put), address))

/** Strips path, query, and fragment keys from user-supplied list URLs (RSS feeds, trackers) in backups without altering hostnames or ordinary parameters. */
export const hideBackupListKeys = (text, put = '') => hideUrlPathKeys(text, put).replace(ADDRESS, (address) => {
  const [server = ''] = SERVER.exec(address) || []
  const rest = address.slice(server.length)
  const places = placesIn(address, false).filter(({ where }) => where === 'path' || where === 'query' || where === 'fragment')
  return server + places.reduce((left, { raw }) => left.split(raw).join(put), rest)
})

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

/**
 * Whether a whole value is a short random key: 8 to 15 letters and digits that change all along, with small and capital letters or many
 * changes. Not what a release name is made of ("HEVC10bit", "S01E02v2"), a time ("1h30m20s"), words ("Season2Part1") or an address in hex.
 * @param {string} value
 */
function isShortKey (value) {
  if (!/^[A-Za-z\d]{8,15}$/.test(value) || !/\d/.test(value) || !/[a-z]/i.test(value) || isMadeOfWords(value) || /^(?:0x[\da-f]+|(?:\d+[dhms])+|(?:[A-Z]?[a-z]{3,}\d{0,4})+)$/i.test(value) && !/[a-z][A-Z]{2}|[A-Z]{2}[a-z]/.test(value)) return false
  const rest = value.replace(/s\d{1,2}(?:e\d{1,4})?|\d{3,4}p|[xh]26[45]|\d{1,2}bit|(?:aac|flac|ddp|ac)\d|\d+(?:st|nd|rd|th)|v\d/gi, ' ')
  const turns = (rest.match(/[a-z](?=[A-Z\d])|[A-Z](?=\d)|\d(?=[A-Za-z])/g) || []).length
  return turns >= (/[a-z]/.test(rest) && /[A-Z]/.test(rest) ? 3 : 4)
}

// Names in small and large letters: "getURLs", "ReleaseMatcher", "iPhone". Each can be read in one way only (a run of capitals is taken
// from its start), or a long one would take the app minutes.
const CAMEL = /^[a-z]*(?:[A-Z][a-z]{2,}|(?:Of|In|On|By|To|Id|Up|No|Tv|At|Ok|Ep)(?![a-z])|(?<![A-Z])[A-Z]+(?![a-z]{2})s?)*$/
/**
 * Whether a part of an address with 8 signs or more is random: it changes between letters, digits and capitals where no word or number of
 * a release does. For the log only, which loses little by one too many ("dQw4w9WgXcQ"); a backup goes by keysInValue. A key of small
 * letters with its digits at one end ("abcdefgh12") cannot be told from a word.
 * @param {string} part
 */
export function isRandomPart (part) {
  const text = part.replace(/S\d{1,2}E\d{1,4}(?![A-Za-z\d])/g, '') // "SousouNoFrierenS02E05"
  if (text.length < 8 || /^[\da-f]{40}$/i.test(text)) return false // 40 hex digits are a torrent's public id
  const isRandom = (run) => (/\d/.test(run)
    ? /[a-z]/i.test(run) && !isMadeOfWords(run) && !/^(?:[A-Z][a-z]{2,}\d{0,4})+$/.test(run) && // "Season2Part1"
      (run.match(/[a-z](?=[A-Z\d])|[A-Z](?=\d)|\d(?=[A-Za-z])/g) || []).length >= 2
    : !CAMEL.test(run))
  const runs = text.split(/[-_]+/)
  if (runs.length === 1) return isRandom(text)
  // Words of a title stand between dashes as well ("dr-stone-s3p2"), so there a longer run or capitals and digits all along are needed.
  return runs.some((run) => run.length >= 8 && isRandom(run)) || (/[A-Z]/.test(text) && /[a-z]/.test(text) && /\d/.test(text) && runs.filter((run) => run.length > 2 && isRandom(run)).length > 0)
}

/** What of a value in an extension's field is a key by its looks: the one list for a backup, a report and the log. @param {string} value */
export const keysInValue = (value) => [...new Set([...keysByLooks(value), ...longRandom(value), ...(isShortKey(value.trim()) ? [value.trim()] : [])])]
// Random ones with a digit that change too seldom for keysByLooks, or spell something of a release by chance ("hxs2ZcppwfivIUBJ").
const longRandom = (value) => value.replace(/https?:\/\/[^\s"'<>#,;|]+/gi, ' ').split(/[^\w-]+/).filter((text) => text.length >= 16 && /\d/.test(text) && isRandomPart(text.replace(/\d{3,4}p(?![A-Za-z\d])/g, '')))

/** The name of a server without the part of it that is a key. @param {string} host */
export const shownHost = (host) => host.split('.').map((part) => (keysByLooks(part).length ? '(hidden)' : part)).join('.')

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
  return host && shownHost(host) === host ? `${scheme}://${host}/(hidden)` : '(hidden)'
}

/**
 * A private address as the log can show it: "https://", the server and the path, without the name of a file at its end, for what lies
 * beside that file. As it was typed, and as an address is written once it is in use. Also the part of the server's name that is a key.
 * @param {unknown} address
 * @returns {string[]}
 */
export function privateAddressTexts (address) {
  let used = ''
  try { used = new URL(String(address).trim()).href } catch {}
  return [...new Set([String(address ?? ''), used].flatMap((one) => {
    const [, host, whole] = /^\s*(?:https?|wss?):\/\/(?:[^/?#\s]*@)?([^/?#\s]+?)(?::(?:443|80))?(\/[^?#\s]*)/i.exec(one) || []
    // The name of a file says nothing, unless it is the key itself.
    const path = whole?.replace(/\/([^/]*)\.(?:json|m?js|cjs|txt|xml|html?|zst|gz|zip)$/i, (_, file) => (isMadeOfWords(file) ? '' : `/${file}`)).replace(/\/+$/, '')
    return host && !PUBLIC_HOSTS.test(host) ? [...(path ? [`https://${host}${path}`] : []), ...oddPlaces(one).filter(({ where }) => where === 'server').flatMap(({ keys }) => keys)] : []
  }))]
}
