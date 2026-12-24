import { hideTokens, hideByRules } from './logSecrets.js'
import { isAddressName, isOwnAddressName, isAddressSetting, namesServer } from './serverNames.js'
export { shownExtension } from './urlSecrets.js'
import { PUBLIC_HOSTS, addressHost, oddPlaces, oddKeys, hideOddPlaces, keysByLooks, queryKeys, shownExtension, hideUrlPathKeys, isPrivateAddress, isIndexAddress, shownAddress, hideQueryKeys, hideSignIn, SECRET_WORD, SECRET_WHOLE_WORD, SECRET_IN_LOG, looksLikeKey, isMadeOfWords } from './urlSecrets.js'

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
const isPrivateSetting = (key, value, ofExtension) => isPrivateAddress(key, value) || (ofExtension && typeof value === 'string' && (hasTokenInText(value) || oddKeys(value).length > 0 || keysByLooks(value).length > 0)) ||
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
 * What extensions say of their own settings in their manifests: true for a field with `secret: true`, false for one with
 * `secret: false` and for a choice (a list, a switch), which is no key whatever it is called. Of the others there is nothing here, they are told by their name and value.
 * @param {Record<string, any> | null | undefined} manifest
 * @returns {Map<string, Map<string, boolean>>}
 */
export function collectExtensionSecretKeys (manifest) {
  const map = new Map()
  if (!isPlainObject(manifest)) return map
  for (const [extKey, ext] of Object.entries(manifest)) {
    if (!Array.isArray(ext?.settings)) continue
    const said = new Map()
    for (const field of ext.settings) {
      if (typeof field?.key !== 'string' || !field.key) continue
      if (field.secret) said.set(field.key.slice(0, 100), true)
      else if (field.secret === false || /^(?:toggle|dropdown|multiselect)$/.test(field.type)) said.set(field.key.slice(0, 100), false)
    }
    if (said.size) map.set(extKey, said)
  }
  return map
}

/** What the extension says of a field, if anything. @returns {boolean | undefined} */
function saidOf (key, extraSecretKeys, extKey) {
  const said = extraSecretKeys instanceof Map ? (extKey ? extraSecretKeys.get(extKey) : null) : extraSecretKeys
  return said instanceof Map ? said.get(key) : (said?.has?.(key) || undefined)
}

// Whatever an extension calls its key: "torboxkey", "keys", "authHeader". Not "hotkey", "sortKey", "keyword" or "author".
const KEY_NAME = new RegExp(`(?<!mon|hot|tur|don|joc|whis|(?:sort|order|group|short|shortcut|cache|public|primary|map)[-_ ]?)key(?!words?|board|frame|note)|auth(?!or(?!iz))|bearer|^(?:log|sign)[-_]?in$|^${SECRET_IN_LOG}$`, 'i')
const isKeyByName = (key, container) => {
  const value = container[key]
  return KEY_NAME.test(key) && (typeof value === 'string' || (!!value && typeof value === 'object')) && !(/^key$/i.test(key) && Object.hasOwn(container, 'value'))
}

/** Whether what a field of an extension holds is looked at for keys: not when the extension says that it holds none. */
const isGuessed = (key, extraSecretKeys, extKey) => !!extKey && saidOf(key, extraSecretKeys, extKey) !== false

/**
 * Whether a field holds a password or key: because its extension says so, or by its name.
 * @param {string} key
 * @param {any} container what the field is in: in one that lists a name and its value, "key" is the name
 * @param {Set<string> | Map<string, Set<string> | Map<string, boolean>> | null} extraSecretKeys
 * @param {string | null} extKey whose settings they are, if an extension's
 */
function isSecretField (key, container, extraSecretKeys, extKey) {
  const said = saidOf(key, extraSecretKeys, extKey)
  if (said !== undefined) return said
  // A yes is no key, nor is a number, unless its name says that it is one: `maxTokens: 5`, `cookieConsent: true`.
  const value = own(container, key)
  if (extKey && (typeof value === 'boolean' || (typeof value === 'number' && !/pin|passw|pwd|code|(?:key|token)$/i.test(key)))) return false
  return isSecretKey(key) || (!!extKey && isKeyByName(key, container))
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
/** Without the extension's own name behind it. @param {string} name */
const addressOf = (name) => name.replace(/\/[^/?#]*$/, '')
const isPublic = (address) => PUBLIC_HOSTS.test(addressHost(address))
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
const isLeftOut = (name, path) => isPrivateName(name) || (isExtensionList(path) && ((isSecretKey(name) && shownExtension(name, true) !== name) || (!isPublic(name) && oddKeys(addressOf(name)).length > 0)))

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
    } else if (!isExtension && isSecretField(key, value, extraSecretKeys, extKey)) onSecret(out, key, entry, false)
    else if (!(path.length === 0 && key === 'customCSS') && isPrivateSetting(key, showName ? entry : withoutGistId(entry), isGuessed(key, extraSecretKeys, extKey))) onSecret(out, key, entry, true)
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
    (text) => hideTokens(hideOddPlaces(shownName(text), '(hidden)')),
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

/** What is a matter of this device alone: loading a backup never changes it, so a backup does not carry it around either. */
export const DEVICE_LOCAL_SETTINGS_KEYS = [
  'playerPath', 'enableExternal', 'torrentPathNew', 'libraryFolders',
  'screenshotFolder', 'remoteServer', 'doHURL', 'enableDoH', 'customCSS'
]

/** The same settings, but for the addresses of the index on this very device, which are nothing on another. */
export function withoutOwnIndex (settings) {
  if (!isPlainObject(settings?.extensionsNew)) return settings
  const isOwn = ([key, value]) => /index/i.test(key) && typeof value === 'string' && isOwnDeviceAddress(value)
  return { ...settings, extensionsNew: Object.fromEntries(Object.entries(settings.extensionsNew).map(([name, entry]) => [name, isPlainObject(entry?.settings) ? { ...entry, settings: Object.fromEntries(Object.entries(entry.settings).filter((one) => !isOwn(one))) } : entry])) }
}

/**
 * A settings backup: the settings without their secrets, and in which places there were some, for a device that never had them.
 * @param {any} settings
 * @param {any} [extraSecretKeys]
 * @param {{ extensionKey?: string, remoteIndexUrl?: string } | null} [index] the private server behind the index of this device, which only
 *   that index knows, and whose extension it is
 * @returns {any}
 */
export function makeBackup (settings, extraSecretKeys = null, index = null) {
  if (!isPlainObject(settings)) return {}
  const carried = withoutOwnIndex(settings)
  const backup = withoutSecrets(carried, extraSecretKeys)
  const withKeys = Object.entries(carried.extensionsNew || {}).filter(([name, entry]) => Object.hasOwn(backup.extensionsNew, name) && keysIn(entry?.settings, extraSecretKeys, name).length)
  // Where the address of the index is all there is, a device can have that behind an index of its own.
  const behind = index?.remoteIndexUrl && Object.hasOwn(backup.extensionsNew || {}, index.extensionKey)
    ? index.extensionKey
    : withKeys.find(([name, { settings }]) => !keysIn(Object.fromEntries(Object.entries(settings).filter(([key, value]) => !isIndexAddress(key, value))), extraSecretKeys, name).length)?.[0]
  const extensions = withKeys.map(([name]) => name).filter((name) => name !== behind || index?.remoteIndexUrl)
  for (const key of DEVICE_LOCAL_SETTINGS_KEYS) delete backup[key]
  const keysLeftOut = { extensions, usenet: keysIn(settings?.seasonal?.usenet, null, null).length > 0, app: Object.keys(settings || {}).filter((key) => isSecretKey(key) && isSet(settings[key])) }
  // An extension whose own address is a key cannot be named there: only how many there are is said.
  const unnamed = Object.keys(settings.extensionsNew || {}).filter((name) => isLeftOut(name, ['extensionsNew'])).length
  if (unnamed) keysLeftOut.unnamed = unnamed
  if (behind) keysLeftOut.index = behind
  // Feeds and trackers stay, but for the keys in their query: as they stand in the backup, so that one without its key is known again.
  const [feeds, trackers] = [settings.rssFeedsNew, settings.trackers].map((list) => [...ownKeyedTexts(list).keys()])
  if (feeds.length) keysLeftOut.feeds = feeds
  if (trackers.length) keysLeftOut.trackers = trackers
  return feeds.length || trackers.length || keysLeftOut.extensions.length || keysLeftOut.usenet || keysLeftOut.app.length || keysLeftOut.index || unnamed ? { ...backup, keysLeftOut } : backup
}

/**
 * Which extensions, whether Usenet, how many feeds and trackers, and which settings of the app itself had keys when the backup was made and have none now that it is loaded.
 * @param {any} merged
 * @param {any} keysLeftOut what the backup says of it, if anything
 * @param {any} [extraSecretKeys]
 * @param {{ extensionKey?: string, remoteIndexUrl?: string } | null} [index] the index of this device
 */
export function missingKeys (merged, keysLeftOut, extraSecretKeys = null, index = null) {
  const foreign = withoutOwnIndex(merged) // the index of this very device is no key
  const names = Array.isArray(keysLeftOut?.extensions) ? keysLeftOut.extensions.filter((name) => typeof name === 'string') : []
  return {
    extensions: [...new Set([
      ...names.filter((name) => Object.hasOwn(merged?.extensionsNew || {}, name) && !keysIn(foreign.extensionsNew[name]?.settings, extraSecretKeys, name).length),
      ...(typeof keysLeftOut?.index === 'string' && !(index?.remoteIndexUrl && (index.extensionKey ?? keysLeftOut.index) === keysLeftOut.index) && Object.hasOwn(merged?.extensionsNew || {}, keysLeftOut.index) && !Object.entries(foreign.extensionsNew[keysLeftOut.index]?.settings || {}).some(([key, value]) => isIndexAddress(key, value)) ? [keysLeftOut.index] : [])
    ])],
    unnamed: Math.max(0, (Number(keysLeftOut?.unnamed) || 0) - Object.keys(merged?.extensionsNew || {}).filter((name) => isLeftOut(name, ['extensionsNew'])).length),
    usenet: keysLeftOut?.usenet === true && !keysIn(merged?.seasonal?.usenet, null, null).length,
    app: Array.isArray(keysLeftOut?.app) ? keysLeftOut.app.filter((key) => typeof key === 'string' && isSecretKey(key) && !isSet(merged?.[key])) : [],
    feeds: countOf(merged?.rssFeedsNew, keysLeftOut?.feeds),
    trackers: countOf(merged?.trackers, keysLeftOut?.trackers)
  }
}

/** How many of a list, or of the lists in it, are one of these texts. */
function countOf (list, texts) {
  if (!Array.isArray(list) || !Array.isArray(texts)) return 0
  const known = new Set(texts)
  return list.flat().filter((entry) => typeof entry === 'string' && known.has(entry)).length
}

/**
 * For loading a backup: the backup's settings, with this device's own secrets put back in their places. A secret field of the
 * pasted text is never taken. Query parameters inside user-supplied URLs (such as RSS/tracker lists) are left intact on
 * import so backups don't lose non-secret URL parameters.
 */
export function keepLocalSecrets (imported, local, extraSecretKeys = null) {
  const out = copy(imported, () => {}, (text) => text, extraSecretKeys)
  restore(out, local, extraSecretKeys)
  // An extension this device does not know has no keys here to go along to a server of the backup's: its private addresses are taken.
  // (Backups are made without them now, older ones have them.)
  for (const [name, entry] of isPlainObject(imported?.extensionsNew) ? Object.entries(imported.extensionsNew) : []) {
    if (name === '__proto__' || Object.hasOwn(local?.extensionsNew || {}, name) || !isPlainObject(out.extensionsNew)) continue
    const keepAddress = (into, key, value, isAddress) => { if (isAddress && isAllAddresses(value)) into[key] = structuredClone(value) }
    out.extensionsNew[name] = copy(entry, keepAddress, (text) => text, extraSecretKeys, null, ['extensionsNew', name])
  }
  return out
}

const isAllAddresses = (value) => (value && typeof value === 'object' ? Object.values(value).every(isAllAddresses) : /^\s*https?:\/\/\S+\s*$/i.test(String(value)))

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
  const isBuiltIn = (key) => isPrivate(key, own(local, key)) && isOwnDeviceAddress(own(out, key))
  // With another server beside it a private address stays behind, like the keys.
  const moved = withServerMoved || containerAddressChanged(out, local, extraSecretKeys, path, (key) => !Object.hasOwn(out, key) || isBuiltIn(key))
  for (const [key, entry] of Object.entries(local)) {
    if (!isSet(entry) || isSecretField(key, local, extraSecretKeys, extKey) || !isAddressSetting(key, entry)) continue
    if (moved && isPrivate(key, entry)) continue
    if (!Object.hasOwn(out, key) || isBuiltIn(key)) out[key] = moved ? withoutKeys(entry, extraSecretKeys, [...path, key]) : structuredClone(entry)
  }
}

/** What a field holds, not what every object has under names like "constructor". */
const own = (container, key) => (Object.hasOwn(container, key) ? container[key] : undefined)

/** @param {(key: string) => boolean} [isKept] fields that are no change, whatever they hold */
function containerAddressChanged (out, local, extraSecretKeys, path, isKept = () => false) {
  const extKey = extensionAt(path)
  const comparable = (container, key) => normalizeComparableAddress(own(container, key), extraSecretKeys, [...path, key])
  const both = { ...local, ...out } // once: there can be thousands of shows in one
  for (const key of Object.keys(both)) {
    const [here, there] = [own(local, key), own(out, key)]
    if (isSecretField(key, both, extraSecretKeys, extKey) || isKept(key)) continue
    if (extKey && Object.hasOwn(local, key) !== Object.hasOwn(out, key) && namesServer(key)) return true
    if (extKey && !isAddressName(key) && isPlainObject(here) && isPlainObject(there)) {
      if (containerAddressChanged(there, here, extraSecretKeys, [...path, key])) return true
      continue
    }
    if (key === 'tls') { // not said is on
      if ((local.tls ?? true) !== (out.tls ?? true)) return true
      continue
    }
    const isAddr = isOwnAddressName(key) || (extKey && isAddressSetting(key, here, there))
    if (!isAddr) continue
    const inLocal = Object.hasOwn(local, key)
    const inOut = Object.hasOwn(out, key)
    if (!inOut && isPrivateSetting(key, here, isGuessed(key, extraSecretKeys, extKey))) continue // left out of the backup on purpose, not changed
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
    if (!isExtensionList(path) && isSecretField(key, obj, extraSecretKeys, extKey)) {
      if (isSet(entry)) return true
    } else if (isPrivateSetting(key, entry, isGuessed(key, extraSecretKeys, extKey))) {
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
    if (key === '__proto__') continue // no setting, see copy
    if (isLeftOut(key, path)) {
      if (!Object.hasOwn(out, key)) out[key] = structuredClone(entry)
    } else if (!isExtensionList(path) && isSecretField(key, local, extraSecretKeys, extKey)) {
      if (!addrChanged) out[key] = structuredClone(entry)
    } else if (isPrivateSetting(key, entry, isGuessed(key, extraSecretKeys, extKey))) {
      if (!addrChanged && !Object.hasOwn(out, key)) out[key] = structuredClone(entry)
    } else if (extKey && !addrChanged && !Object.hasOwn(out, key)) {
      out[key] = structuredClone(entry) // the backup says nothing of it: it was not there yet, or was taken for a key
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
 * beside that file. As it was typed, and as an address is written once it is in use. Also the part of the server's name that is a key.
 * @param {unknown} address
 * @returns {string[]}
 */
export function privateAddressTexts (address) {
  let used = ''
  try { used = new URL(String(address).trim()).href } catch {}
  return [...new Set([String(address ?? ''), used].flatMap((one) => {
    const [, host, whole] = /^\s*https?:\/\/(?:[^/?#\s]*@)?([^/?#\s]+?)(?::(?:443|80))?(\/[^?#\s]*)/i.exec(one) || []
    // The name of a file says nothing, unless it is the key itself.
    const path = whole?.replace(/\/([^/]*)\.(?:json|m?js|cjs|txt|xml|html?|zst|gz|zip)$/i, (_, file) => (isMadeOfWords(file) ? '' : `/${file}`)).replace(/\/+$/, '')
    return host && !PUBLIC_HOSTS.test(host) ? [...(path ? [`https://${host}${path}`] : []), ...oddPlaces(one).filter(({ where }) => where === 'server').flatMap(({ keys }) => keys)] : []
  }))]
}

/** The password before the server of an address, as it is written there and as it is meant. @param {string} address @returns {string[]} */
function passwordsIn (address) {
  const [, password] = /^\s*[a-z][\w+.-]*:\/\/[^/?#\s:@]*:([^/?#\s]*)@/i.exec(address) || []
  if (!password) return []
  try { return [...new Set([password, decodeURIComponent(password)])] } catch { return [password] }
}

/**
 * Every key and private address in the settings, word for word, for the log to cut out (logSecrets.js `rememberPrivate`).
 * @param {any} settings
 * @returns {string[]}
 */
export function privateTexts (settings, extraSecretKeys = null) {
  const found = new Set()
  const add = (text) => { if (text.length >= 6) found.add(text) }
  const isAddress = (value) => /^\s*https?:\/\//i.test(String(value))
  const addAddress = (address) => { for (const one of privateAddressTexts(address)) add(one) }
  const addAll = (value) => {
    if (typeof value === 'string' || typeof value === 'number') {
      add(String(value).trim())
      if (isAddress(value)) { // it can be asked for with something else behind it
        addAddress(value)
        for (const one of [...oddKeys(value, true), ...queryKeys(value)]) add(one)
      }
      // What is only a part of it is the key: "Bearer <key>", "uid=5; pass=<key>", "name:<key>".
      for (const part of String(value).split(/[\s;,:=]+/)) if (/^(?=.*\d)(?=.*[a-z])\S{8,}$/i.test(part) || (part.length >= 16 && !isMadeOfWords(part))) add(part)
      for (const one of keysByLooks(String(value))) add(one)
    } else if (value && typeof value === 'object') for (const entry of Object.values(value)) addAll(entry)
  }
  const walk = (value, path, key = '') => {
    if (typeof value === 'string') {
      for (const one of passwordsIn(value)) add(one)
      const places = oddPlaces(value, true)
      if (isPrivateAddress(key, value) || places.some(({ where }) => where === 'path')) addAddress(value)
      // A whole part of the path is known by that address already.
      for (const { where, raw, keys } of places) for (const one of keys) if (where !== 'path' || one !== raw) add(one)
      if (isGuessed(path.at(-1), extraSecretKeys, extensionAt(path))) {
        if (hasTokenInText(value)) addAll(value) // "X-Api-Key: <key>"
        for (const one of keysByLooks(value)) add(one)
      }
      if (/^\s*https?:\/\//i.test(value)) for (const one of queryKeys(value).filter((key) => !/^[a-z]{1,8}$/.test(key))) add(one) // a short word would be cut out of everything
    } else if (Array.isArray(value)) {
      if (extensionAt(path) && isSecretPair(value)) addAll(value[1])
      else for (const entry of value) walk(entry, path, key)
    } else if (isPlainObject(value)) {
      if (extensionAt(path) && isSecretPair(value)) addAll(value.value)
      for (const [name, entry] of Object.entries(value)) {
        if (isExtensionList(path)) {
          if (shownExtension(name, true) !== name) addAddress(name.replace(/(\/\/[^/]+\/.+)\/[^/]*$/, '$1'))
          for (const one of [...passwordsIn(name), ...queryKeys(addressOf(name)), ...(isPublic(name) ? [] : oddKeys(addressOf(name), true))]) add(one)
          walk(entry, [...path, name])
        } else if (isSecretField(name, value, extraSecretKeys, extensionAt(path))) {
          // A user name can be any word; beside its field's name the rules hide it. So can what only may be a key (`titleKey: 'romaji'`).
          if (!/user(?:[-_]?name)?$/i.test(name) && !isPlainWord(name, entry, extraSecretKeys, extensionAt(path))) addAll(entry)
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

/** Whether a field that only may hold a key by its name has a word in it that is none: `titleKey: 'romaji'`, `auth_mode: 'none'`. */
const isPlainWord = (key, value, extraSecretKeys, extKey) => !!extKey && !isSecretKey(key) && !saidOf(key, extraSecretKeys, extKey) && /^(?:[a-z]{1,11}|\d{3,4}p)$/i.test(String(value).trim())

/** Every key in some settings, however deep: secret fields, what is private as a whole and addresses with a key in them. */
function keysIn (value, extraSecretKeys, extKey) {
  if (typeof value === 'string') return scrubUrlText(value, '') === value ? [] : [value]
  if (Array.isArray(value)) return value.flatMap((entry) => keysIn(entry, extraSecretKeys, extKey))
  if (!isPlainObject(value)) return []
  return Object.entries(value).flatMap(([key, entry]) => (isSecretField(key, value, extraSecretKeys, extKey) || isPrivateSetting(key, entry, isGuessed(key, extraSecretKeys, extKey))
    ? (isSet(entry) && !isPlainWord(key, entry, extraSecretKeys, extKey) ? [`${key}: ${JSON.stringify(entry)}`] : [])
    : keysIn(entry, extraSecretKeys, extKey)))
}
