import { hideUrlPathKeys, isPrivateAddress, addressHost, hideQueryKeys, hideSignIn, SECRET_WORD, SECRET_WHOLE_WORD } from './urlSecrets.js'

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
const PUBLIC_HOSTS = /^(?:(?:raw|gist)\.githubusercontent\.com|(?:gist\.)?github\.com|gitlab\.com|codeberg\.org|cdn\.jsdelivr\.net|esm\.sh|unpkg\.com)$/i

/** What an entry is called where nothing secret may show: its name can be an address with a key or a sign-in in it. @param {string} name */
const shownName = (name) => hideUrlPathKeys(scrubUrlText(name, '(hidden)'))
// The id of a gist an extension came from is how the viewer's own backup finds it again. Reports and logs still hide it.
const GIST_ID = /^(https:\/\/gist\.github(?:usercontent)?\.com\/(?:[\w-]+\/)?)[0-9a-f]{32}(?=\/|$)/i
const withoutGistId = (value) => (typeof value === 'string' ? value.replace(GIST_ID, '$1gist') : value)
const isPrivateName = (name) => {
  const rest = withoutGistId(name)
  return shownName(rest) !== rest
}

/** An extension in a report: from a server of someone's own, every part of the address but the last can be the key. @param {string} name */
function shownExtension (name) {
  const shown = shownName(name)
  const [, server, host, path] = /^(https?:\/\/([^/?#]+))\/([^?#]*)/i.exec(shown) || []
  if (!host || PUBLIC_HOSTS.test(host)) return shown
  const parts = path.split('/')
  const last = parts.pop()
  if (parts.some(Boolean)) return `${server}/(hidden)/${last}`
  return isSecretKey(last) ? `${server}/(hidden)` : shown
}

/**
 * Whether an entry is left out of a backup for its name. An extension from a server of someone's own stays, its address is needed to
 * have it again, unless that address speaks of a secret or holds what looks like a key.
 * @param {string} name
 * @param {string[]} path
 */
const isLeftOut = (name, path) => isPrivateName(name) || (isExtensionList(path) && isSecretKey(name) && shownExtension(name) !== name)

/**
 * @param {((name: string) => string) | null} showName an extension is filed under the address it came from, and that address can
 *   hold a key too: what such an entry is called in the copy, or null to leave the entry out
 */
function copy (value, onSecret, onText, extraSecretKeys = null, showName = null, path = []) {
  if (Array.isArray(value)) return value.map((entry) => copy(entry, onSecret, onText, extraSecretKeys, showName, path))
  if (typeof value === 'string') return onText(value)
  if (!isPlainObject(value)) return value
  const extKey = path.length === 3 && path[0] === 'extensionsNew' && path[2] === 'settings' ? path[1] : null
  const out = {}
  for (const [key, entry] of Object.entries(value)) {
    // First of all the name: an address with "token=" in it would pass for the name of a secret field and be written out.
    const isExtension = isExtensionList(path)
    const shown = showName && (isExtension ? shownExtension(key) : showName(key))
    if (showName ? shown !== key : isLeftOut(key, path)) {
      if (showName) out[shown] = copy(entry, onSecret, onText, extraSecretKeys, showName, [...path, key])
    } else if (!isExtension && (isSecretKey(key) || isExtraSecret(key, extraSecretKeys, extKey))) onSecret(out, key, entry, false)
    else if (isPrivateAddress(key, showName ? entry : withoutGistId(entry))) onSecret(out, key, entry, true)
    else out[key] = copy(entry, onSecret, onText, extraSecretKeys, showName, [...path, key])
  }
  return out
}

/** Of a private address only its server, and nothing at all when anything else stands beside it. @param {string} entry */
function shownAddress (entry) {
  const scheme = /^\s*(https?):\/\/\S+\s*$/i.exec(entry)?.[1]
  const host = scheme && addressHost(entry)
  return host ? `${scheme}://${host}/(hidden)` : '(hidden)'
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
    shownName,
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
/** Whether a text can name a server, read the way `new URL` and `fetch` read it: any scheme or none, slashes either way. @param {string} text */
function namesServer (text) {
  if (/:\/\/|^\s*(?:(?:https?|wss?|ftp):|[\\/]{2})/i.test(text)) return true
  if (/\[[\da-f.]*:[\da-f:.]*\]/i.test(text)) return true // IPv6
  return text.split(/[\s,;|"'<>()[\]{}]+/).some((word) => {
    try {
      const { hostname, port } = new URL(`https://${word.replace(/^[\w-]+=/, '')}`)
      if (port || /^localhost$/i.test(hostname) || /^[^/?#]+:443(?:[/?#]|$)/.test(word)) return true
      if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname)) return /(?:^|@)(?:\d{1,3}\.){3}\d{1,3}/.test(word) // not 1.5, which reads as 1.0.0.5
      return /^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+(?:[a-z]{2,}|xn--[a-z\d-]+)\.?$/i.test(hostname) // "good.example", not "1.5GB"
    } catch { return false }
  })
}
/** The same of anything a setting can be, names inside it included. */
const holdsServer = (value) => (typeof value === 'string'
  ? namesServer(value)
  : !!value && typeof value === 'object' && Object.entries(value).some(([name, entry]) => namesServer(name) || holdsServer(entry)))
/** In an extension's settings, whatever it calls them: what can name a server counts as an address under any name. */
const isAddressField = (key, ...values) => ADDRESS_KEY_PATTERN.test(key) || values.some(holdsServer)

function normalizeComparableAddress (value) {
  if (typeof value === 'string') return scrubUrlText(value.trim(), '')
  if (value && typeof value === 'object') return scrubUrlText(JSON.stringify(value), '')
  return value
}

/** An address of this very device: right on the one that wrote the backup, meaningless on another. @param {unknown} value */
const isOwnDeviceAddress = (value) => /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?:[:/]|$)/i.test(String(value ?? '').trim())

/**
 * An extension's addresses, before its keys are looked at. One the backup does not name (left out as private, or never set there)
 * is no other server: this device keeps its own. The same goes for a private address the backup would replace with the built-in
 * index of the device it was made on.
 */
function keepOwnAddresses (out, local, extraSecretKeys, extKey) {
  const isPrivate = (key, entry) => isPrivateAddress(key, entry) || shownName(entry) !== entry
  // With another server beside it a private address stays behind, like the keys.
  const moved = Object.entries(out).some(([key, entry]) => typeof entry === 'string' && entry && !isSecretKey(key) && isAddressField(key, entry, local[key]) &&
    normalizeComparableAddress(entry) !== normalizeComparableAddress(local[key]) && !(isPrivate(key, String(local[key] ?? '')) && isOwnDeviceAddress(entry)))
  for (const [key, entry] of Object.entries(local)) {
    if (typeof entry !== 'string' || !entry || isSecretKey(key) || isExtraSecret(key, extraSecretKeys, extKey) || !isAddressField(key, entry)) continue
    if (moved && isPrivate(key, entry)) continue
    if (!Object.hasOwn(out, key) || (isPrivateAddress(key, entry) && isOwnDeviceAddress(out[key]))) out[key] = entry
  }
}

function containerAddressChanged (out, local, extraSecretKeys, extKey) {
  const keys = new Set([...Object.keys(local), ...Object.keys(out)])
  for (const key of keys) {
    if (isSecretKey(key) || isExtraSecret(key, extraSecretKeys, extKey)) continue
    const isAddr = ADDRESS_KEYS.has(key) || (extKey && isAddressField(key, local[key], out[key]))
    if (!isAddr) continue
    const inLocal = Object.hasOwn(local, key)
    const inOut = Object.hasOwn(out, key)
    if (!inOut && isPrivateAddress(key, local[key])) continue // left out of the backup on purpose, not changed
    if (inLocal && inOut) {
      if (normalizeComparableAddress(out[key]) !== normalizeComparableAddress(local[key])) {
        return true
      }
    } else if (!inLocal && inOut) {
      const val = normalizeComparableAddress(out[key])
      if (val !== '' && val != null && val !== false) return true
    } else if (inLocal && !inOut) {
      const val = normalizeComparableAddress(local[key])
      if (val !== '' && val != null && val !== false) return true
    }
  }
  return false
}

function hasAnySecret (obj, extraSecretKeys = null, path = []) {
  if (!isPlainObject(obj)) return false
  if (Object.keys(obj).some((name) => isLeftOut(name, path))) return true
  const extKey = path.length === 3 && path[0] === 'extensionsNew' && path[2] === 'settings' ? path[1] : null
  for (const [key, entry] of Object.entries(obj)) {
    if (!isExtensionList(path) && (isSecretKey(key) || isExtraSecret(key, extraSecretKeys, extKey))) {
      if (isSet(entry)) return true
    } else if (isPrivateAddress(key, entry)) {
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

function restore (out, local, extraSecretKeys = null, path = []) {
  if (!isPlainObject(out) || !isPlainObject(local)) return
  const extKey = path.length === 3 && path[0] === 'extensionsNew' && path[2] === 'settings' ? path[1] : null
  if (extKey) keepOwnAddresses(out, local, extraSecretKeys, extKey)
  const addrChanged = containerAddressChanged(out, local, extraSecretKeys, extKey)
  for (const [key, entry] of Object.entries(local)) {
    if (isLeftOut(key, path)) {
      if (!Object.hasOwn(out, key)) out[key] = structuredClone(entry)
    } else if (!isExtensionList(path) && (isSecretKey(key) || isExtraSecret(key, extraSecretKeys, extKey))) {
      if (!addrChanged) out[key] = entry
    } else if (isPrivateAddress(key, entry)) {
      if (!addrChanged && !Object.hasOwn(out, key)) out[key] = entry
    } else if (isPlainObject(entry)) {
      if (!isPlainObject(out[key])) {
        // Partial backup omitted a section that holds local secrets: preserve the local section as-is.
        if (hasAnySecret(entry, extraSecretKeys, [...path, key])) {
          out[key] = structuredClone ? structuredClone(entry) : JSON.parse(JSON.stringify(entry))
        }
      } else {
        restore(out[key], entry, extraSecretKeys, [...path, key])
      }
    } else if (Object.hasOwn(out, key) && !(extKey && addrChanged)) { // with another server beside them an extension's keys stay behind
      out[key] = withOwnKeys(out[key], ownKeyedTexts(entry))
    }
  }
}

/**
 * The extensions whose keys on this device did not come back with a backup, because it names another server for them.
 * @param {any} merged the settings after the backup was loaded
 * @param {any} local the ones before
 * @returns {string[]}
 */
export function extensionsWithoutKeys (merged, local, extraSecretKeys = null) {
  return Object.entries(local?.extensionsNew || {}).filter(([name, entry]) => {
    const now = merged?.extensionsNew?.[name]?.settings
    return now && Object.entries(entry?.settings || {}).some(([key, value]) => (isSecretKey(key) || isExtraSecret(key, extraSecretKeys, name)) && isSet(value) && !isSet(now[key]))
  }).map(([name]) => name)
}
