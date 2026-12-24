import { hideTokens, hideByRules } from './logSecrets.js'
export { shownExtension } from './urlSecrets.js'
import { PUBLIC_HOSTS, hasOddPart, shownExtension, hideUrlPathKeys, isPrivateAddress, isIndexAddress, shownAddress, hideQueryKeys, hideSignIn, SECRET_WORD, SECRET_WHOLE_WORD } from './urlSecrets.js'

/**
 * Passwords and keys kept inside the settings object: the Usenet provider's sign-in, the download client's key and user
 * name, the ameNZB key, the Watch Together server passwords, and any password or key an extension asks for.
 * Everything that leaves the app (the copied device info, the log, a settings backup) passes through here first, so a
 * pasted bug report or backup never carries them.
 */
const SECRET_KEYS = new Set(['user', 'username', 'pass', 'clientUsername', 'clientApiKey', 'amenzbApiKey', 'syncplayServerPasswords'])
// Settings an extension defines are not known ahead of time, so those are matched by name.
const SECRET_NAME = new RegExp(`${SECRET_WORD}|^${SECRET_WHOLE_WORD}$`, 'i')

/** @param {string} key */
export function isSecretKey (key) {
  return SECRET_KEYS.has(key) || SECRET_NAME.test(key)
}

const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)
const isSet = (value) => value != null && value !== '' && !(typeof value === 'object' && !Object.keys(value).length)

/**
 * Whether a setting holds a private address. In an extension's settings it can also be a list or an object of them (`indexUrls: [...]`).
 * @param {string} key
 * @param {unknown} value
 * @param {boolean} ofExtension
 */
const isPrivateSetting = (key, value, ofExtension) => isPrivateAddress(key, value) || (ofExtension && typeof value === 'string' && (hasTokenInText(value) || hasOddPart(value))) ||
  (ofExtension && !!value && typeof value === 'object' && (isSecretPair(value) || Object.values(value).some((entry) => isIndexAddress(key, entry) || isPrivateSetting(key, entry, true))))

/** A name and its value apart, the way request headers are listed: ['X-Api-Key', '...'] or { name: 'X-Api-Key', value: '...' }. */
const isSecretPair = (value) => (Array.isArray(value)
  ? value.length === 2 && typeof value[0] === 'string' && isSecretKey(value[0].trim()) && isSet(value[1])
  : isSet(value.value) && [value.name, value.key, value.id, value.header].some((name) => typeof name === 'string' && isSecretKey(name.trim())))

/** A key written into a text beside its name, such as a request header (`X-Api-Key: ...`). Addresses have rules of their own. @param {string} text */
function hasTokenInText (text) {
  const rest = text.replace(/https?:\/\/\S+/gi, 'address')
  return hideByRules(rest) !== rest // not by what the log was told: a backup would depend on it
}

function scrubUrlText (text, queryReplacement) {
  return hideQueryKeys(hideSignIn(text, ''), queryReplacement)
}

/**
 * Collects per-extension secret field keys declared with `secret: true` in cached extension manifests.
 * @param {Record<string, any> | null | undefined} manifest
 * @returns {Map<string, Set<string>>}
 */
export function collectExtensionSecretKeys (manifest) {
  const map = new Map()
  if (!isPlainObject(manifest)) return map
  for (const [extKey, ext] of Object.entries(manifest)) {
    if (!Array.isArray(ext?.settings)) continue
    for (const field of ext.settings) {
      if (field?.secret && typeof field.key === 'string' && field.key) {
        let set = map.get(extKey)
        if (!set) {
          set = new Set()
          map.set(extKey, set)
        }
        set.add(field.key.slice(0, 100))
      }
    }
  }
  return map
}

function isExtraSecret (key, extraSecretKeys, extKey) {
  if (!extraSecretKeys) return false
  if (extraSecretKeys instanceof Set) return extraSecretKeys.has(key)
  if (extraSecretKeys instanceof Map && extKey) return extraSecretKeys.get(extKey)?.has(key) || false
  return false
}

/** Whether the names at this place are extensions, not settings: `gh:someone/token-tools` is no token. @param {string[]} path */
const isExtensionList = (path) => path.length === 1 && path[0] === 'extensionsNew'
/** Whose settings these are, however deep in them. @param {string[]} path */
const extensionAt = (path) => (path[0] === 'extensionsNew' && path[2] === 'settings' ? path[1] : null)

/** What an entry is called where nothing secret may show: its name can be an address with a key or a sign-in in it. @param {string} name */
const shownName = (name) => hideUrlPathKeys(scrubUrlText(name, '(hidden)'))
// The id of a gist an extension came from is how the viewer's own backup finds it again. Reports and logs still hide it.
const GIST_ID = /^(https:\/\/gist\.github(?:usercontent)?\.com\/(?:[\w-]+\/)?)[0-9a-f]{32}(?=\/|$)/i
const withoutGistId = (value) => (typeof value === 'string' ? value.replace(GIST_ID, '$1gist') : value)
const isPrivateName = (name) => {
  const rest = withoutGistId(name)
  return shownName(rest) !== rest
}

/**
 * Whether an entry is left out of a backup for its name. An extension from a server of someone's own stays, its address is needed to
 * have it again, unless that address speaks of a secret or holds what looks like a key.
 * @param {string} name
 * @param {string[]} path
 */
const isLeftOut = (name, path) => isPrivateName(name) || (isExtensionList(path) && isSecretKey(name) && shownExtension(name, true) !== name)

/**
 * @param {((name: string) => string) | null} showName an extension is filed under the address it came from, and that address can
 *   hold a key too: what such an entry is called in the copy, or null to leave the entry out
 */
function copy (value, onSecret, onText, extraSecretKeys = null, showName = null, path = []) {
  if (Array.isArray(value)) return value.map((entry) => copy(entry, onSecret, onText, extraSecretKeys, showName, path))
  if (typeof value === 'string') return onText(value)
  if (!isPlainObject(value)) return value
  const extKey = extensionAt(path)
  const out = {}
  for (const [key, entry] of Object.entries(value)) {
    if (key === '__proto__') continue // no setting, and set as one it would show up in every other
    // First of all the name: an address with "token=" in it would pass for the name of a secret field and be written out.
    const isExtension = isExtensionList(path)
    const shown = showName && (isExtension ? shownExtension(key, true) : showName(key))
    if (showName ? shown !== key : isLeftOut(key, path)) {
      let name = shown // two from one server look alike
      for (let n = 2; showName && Object.hasOwn(out, name); n++) name = `${shown} (${n})`
      if (showName) out[name] = copy(entry, onSecret, onText, extraSecretKeys, showName, [...path, key])
    } else if (!isExtension && (isSecretKey(key) || isExtraSecret(key, extraSecretKeys, extKey))) onSecret(out, key, entry, false)
    else if (!(path.length === 0 && key === 'customCSS') && isPrivateSetting(key, showName ? entry : withoutGistId(entry), !!extKey)) onSecret(out, key, entry, true)
    else out[key] = copy(entry, onSecret, onText, extraSecretKeys, showName, [...path, key])
  }
  return out
}

/**
 * For the bug-report copy and the log: every secret that is set reads "(hidden)" (an empty one stays empty, so a report still
 * shows whether it was filled in), and a sign-in written into an address (`http://name:password@host` or `?passkey=...`) is cut out of it.
 */
export function hideSecrets (settings, extraSecretKeys = null) {
  return copy(
    settings,
    // Of a private address the server stays readable; a field that is a secret by name shows nothing at all.
    (out, key, entry, isAddress) => { out[key] = isAddress ? shownAddress(entry) : (isSet(entry) ? '(hidden)' : entry) },
    (text) => hideTokens(shownName(text)),
    extraSecretKeys,
    shownName
  )
}

/**
 * For a settings backup: the same settings with the secrets left out. Keys in the path of the viewer's own lists (trackers, RSS
 * feeds) stay: a restored list without them would not work.
 */
export function withoutSecrets (settings, extraSecretKeys = null) {
  return copy(settings, () => {}, (text) => scrubUrlText(text, ''), extraSecretKeys)
}

/**
 * For loading a backup: the backup's settings, with this device's own secrets put back in their places. A secret field of the
 * pasted text is never taken. Query parameters inside user-supplied URLs (such as RSS/tracker lists) are left intact on
 * import so backups don't lose non-secret URL parameters.
 */
export function keepLocalSecrets (imported, local, extraSecretKeys = null) {
  const out = copy(imported, () => {}, (text) => text, extraSecretKeys)
  restore(out, local, extraSecretKeys)
  return out
}

const ADDRESS_KEYS = new Set(['url', 'fallbackUrl', 'wakeUrl', 'host', 'port', 'clientUrl', 'tls'])
const ADDRESS_KEY_PATTERN = /url|host|endpoint|server|origin|domain/i
const WORD = '[\\p{L}\\p{M}\\p{N}_+-]'
// Words that name no server however they are read: letters and digits without a dot (100%), whatever follows a slash behind them (BD/WEB, Mozilla/5.0),
// unless `fetch` would take the number for an address (0x5db8d822, 1566824482); a time or a ratio (22:00, 16:9); a name and a value
// (movie:yes, Accept: text/plain); an ending (.srt); names to fill in ({title}.{episode}); a folder (C:\Anime).
const NO_HOST = '(?!(?:localhost|0x[\\da-f]*|\\d{8,})(?:[/%.:]|$))'
const PLAIN_WORD = new RegExp([
  `(?!//|/${NO_HOST.replace('?!', '?=')})${NO_HOST}/?${WORD}*(?:/${WORD}+)*[/%.]?`,
  `(?!.*//)${NO_HOST}${WORD}+/[^\\\\:@]*`,
  '\\d{1,2}(?:[:-]\\d{1,2})+',
  `(?!(?:https?|wss?|ftp):)${NO_HOST}${WORD}+:(?:(?!\\d)${WORD}+)?`,
  '\\.\\w+',
  '(?:\\{\\w+\\}[._-]?)+',
  '[a-z]:[\\\\/].*'
].map((one) => `^${one}$`).join('|'), 'iu')
const NUMBER = /^(?:0x[\da-f]*|\d+)$/i
/** No name of a server ends in a part that starts with a digit (1.5GB, H.265, v0.1.2), and a number with a dot (which `fetch` takes for an address) stays a number where one stood before. */
function isVersion (word, besideNumbers) {
  const parts = word.split('.')
  if (parts.length < 2 || !parts.every((part) => /^[\w-]+$/.test(part)) || !/^(?!0x[\da-f])\d/i.test(parts[parts.length - 1])) return false
  return !parts.every((part) => NUMBER.test(part)) || (besideNumbers && /^\d{1,4}\.\d{1,3}x?$/.test(word))
}
/** Whether a text can name a server. There are too many ways to write one, so whatever is not surely something else counts. @param {string} text @param {unknown} [other] what stands in its place on the other side */
function namesServer (text, other) {
  const besideNumbers = typeof other === 'number' || (typeof other === 'string' && /(?<![\w.])\d+(?:\.\d+)?x?(?![\w.])/.test(other))
  const isPlainWord = (word) => PLAIN_WORD.test(word) || isVersion(word, besideNumbers)
  const plain = text.normalize('NFKC')
  // Line breaks and tabs inside an address do not count for `fetch`.
  return [plain, plain.replace(/[\t\r\n]/g, '')].some((one) => one.split(/[\s,;|]+/).some((word) => !isPlainWord(word) && !word.split(/[[\](){}"'*!<>=?&#~$^@]+/).every(isPlainWord)))
}
const isNumeric = (value) => typeof value === 'number' || (typeof value === 'string' && /^\s*\d+(?:\.\d+)?\s*$/.test(value.normalize('NFKC')))
const isAddressName = (name) => ADDRESS_KEYS.has(name) || ADDRESS_KEY_PATTERN.test(name) || /(?:^|[_-])port$|[a-z\d]Port$/.test(name) // apiPort, not support
/** The same of anything a setting can be, names inside it included. @param {unknown} value @param {unknown} [other] what stands in its place on the other side */
const holdsServer = (value, other) => {
  // A size stays a size of about that order. A text, nothing or a small number that turns into 1566824482 or 93.123 does not: `fetch` takes them for addresses.
  if (isNumeric(value)) {
    const number = Number(String(value).normalize('NFKC'))
    if (number < 1 || (number < 2 ** 24 && Number.isInteger(number))) return false
    return !isNumeric(other) || (number >= 32 && Number(String(other).normalize('NFKC')) * 16 < number)
  }
  if (typeof value === 'string') return namesServer(value, other)
  return !!value && typeof value === 'object' && Object.entries(value).some(([name, entry]) => namesServer(name) || (isAddressName(name) && isSet(entry)) || holdsServer(entry, other?.[name]))
}
/** In an extension's settings, whatever it calls them: what can name a server counts as an address under any name. */
const isAddressField = (key, value, other) => isAddressName(key) || holdsServer(value, other) || holdsServer(other, value)

/** Two addresses, or lists of them, compared without their keys: a backup has none. */
function normalizeComparableAddress (value, extraSecretKeys, path) {
  if (typeof value === 'string') return scrubUrlText(value.trim(), '')
  if (value && typeof value === 'object') return JSON.stringify(withoutKeys(value, extraSecretKeys, path))
  return value
}

/** An address of this very device: right on the one that wrote the backup, meaningless on another. @param {unknown} value */
const isOwnDeviceAddress = (value) => /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?:[:/]|$)/i.test(String(value ?? '').trim())

/** What a backup would have of it. */
const withoutKeys = (value, extraSecretKeys, path) => copy(value, () => {}, (text) => scrubUrlText(text, ''), extraSecretKeys, null, path)

/**
 * An extension's addresses, before its keys are looked at. One the backup does not name (left out as private, or never set there)
 * is no other server: this device keeps its own. The same goes for a private address the backup would replace with the built-in
 * index of the device it was made on.
 */
function keepOwnAddresses (out, local, extraSecretKeys, path, withServerMoved) {
  const extKey = extensionAt(path)
  const isPrivate = (key, entry) => {
    const text = typeof entry === 'string' ? entry : JSON.stringify(entry ?? '')
    return isPrivateSetting(key, entry, true) || shownName(text) !== text
  }
  const isBuiltIn = (key) => isPrivate(key, local[key]) && isOwnDeviceAddress(out[key])
  // With another server beside it a private address stays behind, like the keys.
  const moved = withServerMoved || containerAddressChanged(out, local, extraSecretKeys, path, (key) => !Object.hasOwn(out, key) || isBuiltIn(key))
  for (const [key, entry] of Object.entries(local)) {
    if (!isSet(entry) || isSecretKey(key) || isExtraSecret(key, extraSecretKeys, extKey) || !isAddressField(key, entry)) continue
    if (moved && isPrivate(key, entry)) continue
    if (!Object.hasOwn(out, key) || isBuiltIn(key)) out[key] = moved ? withoutKeys(entry, extraSecretKeys, [...path, key]) : structuredClone(entry)
  }
}

/** @param {(key: string) => boolean} [isKept] fields that are no change, whatever they hold */
function containerAddressChanged (out, local, extraSecretKeys, path, isKept = () => false) {
  const extKey = extensionAt(path)
  const comparable = (container, key) => normalizeComparableAddress(container[key], extraSecretKeys, [...path, key])
  const keys = new Set([...Object.keys(local), ...Object.keys(out)])
  for (const key of keys) {
    if (isSecretKey(key) || isExtraSecret(key, extraSecretKeys, extKey) || isKept(key)) continue
    if (extKey && Object.hasOwn(local, key) !== Object.hasOwn(out, key) && namesServer(key)) return true
    if (extKey && !isAddressName(key) && isPlainObject(local[key]) && isPlainObject(out[key])) {
      if (containerAddressChanged(out[key], local[key], extraSecretKeys, [...path, key])) return true
      continue
    }
    if (key === 'tls') { // not said is on
      if ((local.tls ?? true) !== (out.tls ?? true)) return true
      continue
    }
    const isAddr = ADDRESS_KEYS.has(key) || (extKey && isAddressField(key, local[key], out[key]))
    if (!isAddr) continue
    const inLocal = Object.hasOwn(local, key)
    const inOut = Object.hasOwn(out, key)
    if (!inOut && isPrivateSetting(key, local[key], !!extKey)) continue // left out of the backup on purpose, not changed
    if (inLocal && inOut) {
      if (comparable(out, key) !== comparable(local, key)) {
        return true
      }
    } else if (!inLocal && inOut) {
      const val = comparable(out, key)
      if (val !== '' && val != null && val !== false) return true
    } else if (inLocal && !inOut) {
      const val = comparable(local, key)
      if (val !== '' && val != null && val !== false) return true
    }
  }
  return false
}

function hasAnySecret (obj, extraSecretKeys = null, path = []) {
  if (!isPlainObject(obj)) return false
  if (Object.keys(obj).some((name) => isLeftOut(name, path))) return true
  const extKey = extensionAt(path)
  for (const [key, entry] of Object.entries(obj)) {
    if (!isExtensionList(path) && (isSecretKey(key) || isExtraSecret(key, extraSecretKeys, extKey))) {
      if (isSet(entry)) return true
    } else if (isPrivateSetting(key, entry, !!extKey)) {
      return true
    } else if (isPlainObject(entry) && hasAnySecret(entry, extraSecretKeys, [...path, key])) {
      return true
    }
  }
  return false
}

/** What an address stands under in a list of [name, address], such as the RSS feeds. */
const labelOf = (list, outer) => (list.length === 2 && list.every((entry) => typeof entry === 'string') ? list[0] : outer)

/**
 * This device's addresses that carry a key in their query (RSS feeds, trackers), by what a backup makes of them.
 * @param {unknown} value
 * @param {string} [label]
 * @param {Map<string, Array<{ value: string, label: string }>>} [found]
 */
function ownKeyedTexts (value, label = '', found = new Map()) {
  if (Array.isArray(value)) for (const entry of value) ownKeyedTexts(entry, labelOf(value, label), found)
  else if (typeof value === 'string') {
    const inBackup = scrubUrlText(value, '')
    if (inBackup !== value) found.set(inBackup, [...(found.get(inBackup) || []), { value, label }])
  }
  return found
}

/** The same list with those addresses whole again. Two that differ only in their key go by their name, or else by their order. */
function withOwnKeys (value, found, label = '') {
  if (!found.size) return value
  if (Array.isArray(value)) return value.map((entry) => withOwnKeys(entry, found, labelOf(value, label)))
  if (typeof value !== 'string') return value
  const own = found.get(value)
  if (!own) return value
  if (own.length === 1) return own[0].value
  return own.splice(Math.max(0, own.findIndex((entry) => label && entry.label === label)), 1)[0].value
}

/** @param {boolean} [withServerMoved] whether the backup names another server for the extension these settings are inside of */
function restore (out, local, extraSecretKeys = null, path = [], withServerMoved = false) {
  if (!isPlainObject(out) || !isPlainObject(local)) return
  const extKey = extensionAt(path)
  if (extKey) keepOwnAddresses(out, local, extraSecretKeys, path, withServerMoved)
  const addrChanged = withServerMoved || containerAddressChanged(out, local, extraSecretKeys, path)
  for (const [key, entry] of Object.entries(local)) {
    if (isLeftOut(key, path)) {
      if (!Object.hasOwn(out, key)) out[key] = structuredClone(entry)
    } else if (!isExtensionList(path) && (isSecretKey(key) || isExtraSecret(key, extraSecretKeys, extKey))) {
      if (!addrChanged) out[key] = entry
    } else if (isPrivateSetting(key, entry, !!extKey)) {
      if (!addrChanged && !Object.hasOwn(out, key)) out[key] = structuredClone(entry)
    } else if (isPlainObject(entry)) {
      if (!isPlainObject(out[key])) {
        // Partial backup omitted a section that holds local secrets: preserve the local section as-is.
        if (hasAnySecret(entry, extraSecretKeys, [...path, key])) {
          out[key] = extKey && addrChanged ? withoutKeys(entry, extraSecretKeys, [...path, key]) : structuredClone(entry)
        }
      } else {
        restore(out[key], entry, extraSecretKeys, [...path, key], !!extKey && addrChanged)
      }
    } else if (Object.hasOwn(out, key) && !(extKey && addrChanged)) { // with another server beside them an extension's keys stay behind
      // A list with keys inside its entries comes back whole, when it is the one the backup was made of.
      const isOwnList = extKey && Array.isArray(entry) && JSON.stringify(out[key]) === JSON.stringify(withoutKeys(entry, extraSecretKeys, [...path, key]))
      out[key] = isOwnList ? structuredClone(entry) : withOwnKeys(out[key], ownKeyedTexts(entry))
    }
  }
}

/**
 * A private address as the log can show it: "https://", the server and the path, without the name of a file at its end, for what lies
 * beside that file. As it was typed, and as an address is written once it is in use.
 * @param {unknown} address
 * @returns {string[]}
 */
export function privateAddressTexts (address) {
  let used = ''
  try { used = new URL(String(address).trim()).href } catch {}
  return [...new Set([String(address ?? ''), used].flatMap((one) => {
    const [, host, whole] = /^\s*https?:\/\/(?:[^/?#\s]*@)?([^/?#\s]+?)(?::(?:443|80))?(\/[^?#\s]*)/i.exec(one) || []
    const path = whole?.replace(/\/[^/]*\.(?:json|m?js|cjs|txt|xml|html?|zst|gz|zip)$/i, '').replace(/\/+$/, '')
    return path && !PUBLIC_HOSTS.test(host) ? [`https://${host}${path}`] : []
  }))]
}

/**
 * Every key and private address in the settings, word for word, for the log to cut out (logSecrets.js `rememberPrivate`).
 * @param {any} settings
 * @returns {string[]}
 */
export function privateTexts (settings, extraSecretKeys = null) {
  const found = new Set()
  const add = (text) => { if (text.length >= 6) found.add(text) }
  const addAddress = (address) => { for (const one of privateAddressTexts(address)) add(one) }
  const addAll = (value) => {
    if (typeof value === 'string' || typeof value === 'number') add(String(value).trim())
    else if (value && typeof value === 'object') for (const entry of Object.values(value)) addAll(entry)
  }
  const walk = (value, path, key = '') => {
    if (typeof value === 'string') {
      if (isPrivateAddress(key, value) || hasOddPart(value)) addAddress(value)
    } else if (Array.isArray(value)) {
      if (extensionAt(path) && isSecretPair(value)) addAll(value[1])
      else for (const entry of value) walk(entry, path, key)
    } else if (isPlainObject(value)) {
      if (extensionAt(path) && isSecretPair(value)) addAll(value.value)
      for (const [name, entry] of Object.entries(value)) {
        if (isExtensionList(path)) {
          if (shownExtension(name, true) !== name) addAddress(name.replace(/\/[^/]*$/, ''))
          walk(entry, [...path, name])
        } else if (isSecretKey(name) || isExtraSecret(name, extraSecretKeys, extensionAt(path))) {
          if (!/user/i.test(name)) addAll(entry) // a user name can be any word; beside its field's name the rules hide it
        }
        else walk(entry, [...path, name], /index/i.test(key) ? key : name)
      }
    }
  }
  walk(settings, [])
  return [...found]
}

/**
 * The extensions whose keys or private addresses on this device did not come back with a backup, because it names another server for them.
 * @param {any} merged the settings after the backup was loaded
 * @param {any} local the ones before
 * @returns {string[]}
 */
export function extensionsWithoutKeys (merged, local, extraSecretKeys = null) {
  return Object.entries(local?.extensionsNew || {}).filter(([name, entry]) => {
    const now = merged?.extensionsNew?.[name]?.settings
    return now && isAnyLost(entry?.settings, now, extraSecretKeys, name)
  }).map(([name]) => name)
}

/** Whether the same happened to the sign-in of the Usenet provider or its download program. */
export function isUsenetWithoutKeys (merged, local) {
  return isAnyLost(local?.seasonal?.usenet, merged?.seasonal?.usenet)
}

function isAnyLost (before, after, extraSecretKeys = null, extKey = null) {
  const left = keysIn(after, extraSecretKeys, extKey)
  return keysIn(before, extraSecretKeys, extKey).some((key) => {
    const at = left.indexOf(key)
    if (at !== -1) left.splice(at, 1)
    return at === -1
  })
}

/** Every key in some settings, however deep: secret fields, what is private as a whole and addresses with a key in them. */
function keysIn (value, extraSecretKeys, extKey) {
  if (typeof value === 'string') return scrubUrlText(value, '') === value ? [] : [value]
  if (Array.isArray(value)) return value.flatMap((entry) => keysIn(entry, extraSecretKeys, extKey))
  if (!isPlainObject(value)) return []
  return Object.entries(value).flatMap(([key, entry]) => (isSecretKey(key) || isExtraSecret(key, extraSecretKeys, extKey) || isPrivateSetting(key, entry, !!extKey)
    ? (isSet(entry) ? [`${key}: ${JSON.stringify(entry)}`] : [])
    : keysIn(entry, extraSecretKeys, extKey)))
}
