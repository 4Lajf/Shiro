/**
 * A settings backup: what of the settings it holds, and how it is loaded on a device with keys of its own. What a key is: settingsKeys.js.
 */
import { isAddressName, isOwnAddressName, isAddressSetting, isSafetyName, losesItsSlash, namesServer } from './serverNames.js'
import { isIndexAddress, hideBackupListKeys } from './urlSecrets.js'
import { isSecretKey, isPlainObject, isSet, isPrivateSetting, scrubUrlText, own, isGuessed, isSecretField, isExtensionList, extensionAt, shownName, isLeftOut, copy, keysIn, isKeyGroup } from './settingsKeys.js'

const isListPath = (path) => path[0] === 'rssFeedsNew' || path[0] === 'trackers'
const scrubListUrlText = (text) => hideBackupListKeys(scrubUrlText(text, ''), '')

/**
 * For a settings backup: the same settings with the secrets left out, including path passkeys and short query keys inside
 * RSS feeds and trackers (`keysLeftOut.feeds` / `keysLeftOut.trackers` tell the viewer after loading on another device).
 */
export function withoutSecrets (settings, extraSecretKeys = null) {
  return copy(settings, () => {}, (text, path) => (isListPath(path) ? scrubListUrlText(text) : scrubUrlText(text, '')), extraSecretKeys)
}

/**
 * What is a matter of this device alone: loading a backup never changes it, so a backup does not carry it around either.
 * `downloadFolderAsked` goes with the folder: with that left behind, downloads went to the temporary one and nobody was asked.
 */
export const DEVICE_LOCAL_SETTINGS_KEYS = [
  'playerPath', 'enableExternal', 'torrentPathNew', 'downloadFolderAsked', 'libraryFolders',
  'screenshotFolder', 'playerAudioDevice', 'playerCustomShaders', 'remoteServer', 'relayServer', 'doHURL', 'enableDoH', 'customCSS'
]
/** The same inside `seasonal`: the folder of the automatic downloads. */
const DEVICE_LOCAL_SEASONAL_KEYS = ['downloadPath']

/** @param {any} out changed @param {any} local @param {string[]} keys */
function takeOwn (out, local, keys) {
  for (const key of keys) {
    if (isPlainObject(local) && Object.hasOwn(local, key)) out[key] = structuredClone(local[key])
    else delete out[key]
  }
}

/**
 * For loading a backup, also an older one that still carries them: the backup's settings with what belongs to this device as it is here.
 * @param {any} imported @param {any} local
 */
export function withOwnDevice (imported, local) {
  const out = { ...imported }
  takeOwn(out, local, DEVICE_LOCAL_SETTINGS_KEYS)
  if (!isPlainObject(out.seasonal)) {
    if (isPlainObject(local?.seasonal)) out.seasonal = structuredClone(local.seasonal) // the backup says nothing of them
    return out
  }
  out.seasonal = { ...out.seasonal }
  takeOwn(out.seasonal, local?.seasonal, DEVICE_LOCAL_SEASONAL_KEYS)
  // A download program on the computer the backup was made on is nothing here: it takes no program's place that is set up here.
  const [theirs, ours] = [out.seasonal.usenet, local?.seasonal?.usenet]
  if (isPlainObject(theirs) && isOwnDeviceAddress(theirs.clientUrl) && isSet(ours?.clientUrl) && (!isOwnDeviceAddress(ours.clientUrl) || isSet(ours.clientApiKey))) {
    out.seasonal.usenet = { ...theirs }
    takeOwn(out.seasonal.usenet, ours, ['client', 'clientUrl', 'category'])
  }
  return out
}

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
  const besideIndex = (name, entry) => keysIn(Object.fromEntries(Object.entries(entry.settings).filter(([key, value]) => !isIndexAddress(key, value))), extraSecretKeys, name)
  const withKeys = Object.entries(carried.extensionsNew || {}).filter(([name, entry]) => Object.hasOwn(backup.extensionsNew, name) && keysIn(entry?.settings, extraSecretKeys, name).length)
  // Where the address of the index is all there is, a device can have that behind an index of its own.
  const behind = index?.remoteIndexUrl && Object.hasOwn(backup.extensionsNew || {}, index.extensionKey)
    ? index.extensionKey
    : withKeys.find(([name, entry]) => !besideIndex(name, entry).length)?.[0]
  const extensions = withKeys.filter(([name, entry]) => name !== behind || besideIndex(name, entry).length).map(([name]) => name)
  takeOwn(backup, null, DEVICE_LOCAL_SETTINGS_KEYS)
  if (isPlainObject(backup.seasonal)) takeOwn(backup.seasonal, null, DEVICE_LOCAL_SEASONAL_KEYS)
  const keysLeftOut = { extensions, usenet: keysIn(settings?.seasonal?.usenet, null, null).length > 0, app: Object.keys(settings || {}).filter((key) => isSecretKey(key) && isSet(settings[key])) }
  // An extension whose own address is a key cannot be named there: only how many there are is said.
  const unnamed = Object.keys(settings.extensionsNew || {}).filter((name) => isLeftOut(name, ['extensionsNew'])).length
  if (unnamed) keysLeftOut.unnamed = unnamed
  if (behind) keysLeftOut.index = behind
  // Those with both: one of the two on another device says nothing of the other.
  const withBoth = withKeys.filter(([name, entry]) => name !== behind && besideIndex(name, entry).length && Object.entries(entry.settings).some(([key, value]) => isIndexAddress(key, value))).map(([name]) => name)
  if (withBoth.length) keysLeftOut.withBoth = withBoth
  const indexOnly = withKeys.filter(([name, entry]) => name !== behind && !besideIndex(name, entry).length).map(([name]) => name)
  if (indexOnly.length) keysLeftOut.indexOnly = indexOnly
  // Feeds and trackers stay, without their query or path keys: as they stand in the backup, so that one without its key is known again.
  const [feeds, trackers] = [settings.rssFeedsNew, settings.trackers].map((list) => [...ownKeyedTexts(list, '', new Map(), scrubListUrlText).keys()])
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
  // One that had keys beside the address of its index lacks them also where that address is.
  const withBoth = Array.isArray(keysLeftOut?.withBoth) ? keysLeftOut.withBoth : []
  const hasIndex = (name) => (index?.remoteIndexUrl && (index.extensionKey || name) === name) || Object.entries(foreign.extensionsNew[name]?.settings || {}).some(([key, value]) => isIndexAddress(key, value))
  const indexOnly = Array.isArray(keysLeftOut?.indexOnly) ? keysLeftOut.indexOnly : []
  const hasKeys = (name) => {
    if (indexOnly.includes(name)) return hasIndex(name)
    const entries = Object.entries(foreign.extensionsNew[name]?.settings || {})
    const isBoth = withBoth.includes(name)
    return keysIn(Object.fromEntries(isBoth || name === keysLeftOut?.index ? entries.filter(([key, value]) => !isIndexAddress(key, value)) : entries), extraSecretKeys, name).length > 0 && (!isBoth || hasIndex(name))
  }
  const names = Array.isArray(keysLeftOut?.extensions) ? keysLeftOut.extensions.filter((name) => typeof name === 'string') : []
  return {
    extensions: [...new Set([
      ...names.filter((name) => Object.hasOwn(merged?.extensionsNew || {}, name) && !hasKeys(name)),
      ...(typeof keysLeftOut?.index === 'string' && Object.hasOwn(merged?.extensionsNew || {}, keysLeftOut.index) && !hasIndex(keysLeftOut.index) ? [keysLeftOut.index] : [])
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
    if (!isSet(entry) || isLeftOut(key, path) || isSecretField(key, local, extraSecretKeys, extKey) || !isAddressSetting(key, entry)) continue
    if (moved && isPrivate(key, entry)) continue
    if (!Object.hasOwn(out, key) || isBuiltIn(key)) out[key] = moved ? withoutKeys(entry, extraSecretKeys, [...path, key]) : structuredClone(entry)
  }
}

/**
 * What a setting says of how safely a server is spoken to, however deep in it: `{ opts: { ssl: false } }`, `[{ name: 'ssl', value: false }]`,
 * `[['ssl', false]]`. As one text, to be compared.
 * @param {string} name @param {unknown} value
 * @returns {string}
 */
function safetyIn (name, value) {
  const found = []
  const look = (name, value) => {
    if (typeof name === 'string' && isSafetyName(name.trim())) {
      if (value !== undefined && !(name.trim() === 'tls' && value === true)) found.push(`${name.trim()}: ${JSON.stringify(value)}`)
    } else if (Array.isArray(value)) {
      if (value.length === 2 && typeof value[0] === 'string') look(value[0], value[1])
      else for (const one of value) look('', one)
    } else if (isPlainObject(value)) {
      for (const said of [value.name, value.key, value.id, value.header]) if (typeof said === 'string' && isSafetyName(said.trim())) look(said, value.value)
      for (const [key, one] of Object.entries(value)) look(key, one)
    }
  }
  look(name, value)
  return found.sort().join('\n')
}

/** @param {(key: string) => boolean} [isKept] fields that are no change, whatever they hold */
function containerAddressChanged (out, local, extraSecretKeys, path, isKept = () => false) {
  const extKey = extensionAt(path)
  const comparable = (container, key) => normalizeComparableAddress(own(container, key), extraSecretKeys, [...path, key])
  const both = { ...local, ...out } // once: there can be thousands of shows in one
  for (const key of Object.keys(both)) {
    const [here, there] = [own(local, key), own(out, key)]
    if (isSecretField(key, both, extraSecretKeys, extKey) || isKept(key)) continue
    if (!Object.hasOwn(out, key) && isLeftOut(key, path)) continue // a backup never has it
    if (extKey && Object.hasOwn(local, key) !== Object.hasOwn(out, key) && namesServer(key)) return true
    // A backup has no keys to compare, in an address neither.
    const plain = (value) => (value && typeof value === 'object' ? withoutKeys(value, extraSecretKeys, [...path, key]) : normalizeComparableAddress(value))
    // On purpose, not changed. ("key" beside a "value" is a name, and without it, when that was left out, a key.)
    const isLeftOutAsKey = !Object.hasOwn(out, key) && (isPrivateSetting(key, here, isGuessed(key, extraSecretKeys, extKey)) || isSecretField(key, { [key]: here }, extraSecretKeys, extKey))
    if (extKey && key !== 'tls' && !isLeftOutAsKey && safetyIn(key, plain(here)) !== safetyIn(key, plain(there))) return true
    if (extKey && !isAddressName(key) && isPlainObject(here) && isPlainObject(there)) {
      if (containerAddressChanged(there, here, extraSecretKeys, [...path, key])) return true
      continue
    }
    if (key === 'tls') { // not said is on
      if ((comparable(local, key) ?? true) !== (comparable(out, key) ?? true)) return true
      continue
    }
    const isAddr = isOwnAddressName(key) || (extKey && (isAddressSetting(key, here, there) || losesItsSlash(here, there)))
    if (!isAddr) continue
    const inLocal = Object.hasOwn(local, key)
    const inOut = Object.hasOwn(out, key)
    if (isLeftOutAsKey) continue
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
function ownKeyedTexts (value, label = '', found = new Map(), scrub = (text) => scrubUrlText(text, '')) {
  if (Array.isArray(value)) for (const entry of value) ownKeyedTexts(entry, labelOf(value, label), found, scrub)
  else if (typeof value === 'string') {
    const inBackup = scrub(value)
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

/** Keys of the app itself for a server no setting changes: they stay whatever the backup says of another. */
const HAS_OWN_SERVER = new Set(['amenzbApiKey'])

/** @param {boolean} [withServerMoved] whether the backup names another server for the extension these settings are inside of */
function restore (out, local, extraSecretKeys = null, path = [], withServerMoved = false) {
  if (!isPlainObject(out) || !isPlainObject(local)) return
  const extKey = extensionAt(path)
  if (extKey) keepOwnAddresses(out, local, extraSecretKeys, path, withServerMoved)
  const addrChanged = withServerMoved || containerAddressChanged(out, local, extraSecretKeys, path)
  for (const [key, entry] of Object.entries(local)) {
    if (key === '__proto__') continue // no setting, see copy
    if (isLeftOut(key, path)) {
      if (!Object.hasOwn(out, key) && !(extKey && addrChanged)) out[key] = structuredClone(entry)
    } else if (!isExtensionList(path) && isSecretField(key, local, extraSecretKeys, extKey)) {
      if (!addrChanged || (!extKey && HAS_OWN_SERVER.has(key))) out[key] = structuredClone(entry)
    } else if (isPrivateSetting(key, entry, isGuessed(key, extraSecretKeys, extKey))) {
      if (!addrChanged && !Object.hasOwn(out, key)) out[key] = structuredClone(entry)
      // The backup has the group, of a device without that key: what it says counts, what it lacks stays.
      else if (extKey && !addrChanged && isKeyGroup(entry) && isPlainObject(out[key])) restore(out[key], entry, extraSecretKeys, [...path, key])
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
      const listScrub = (!path.length && (key === 'rssFeedsNew' || key === 'trackers')) ? scrubListUrlText : undefined
      out[key] = isOwnList ? structuredClone(entry) : withOwnKeys(out[key], ownKeyedTexts(entry, '', new Map(), listScrub))
    }
  }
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
