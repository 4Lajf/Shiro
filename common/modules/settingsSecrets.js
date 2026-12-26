/**
 * What of the settings may show: in the bug report (`hideSecrets`) and in the log (`privateTexts`). What a key is: settingsKeys.js. What a
 * backup holds: settingsBackup.js.
 */
import { hideTokens } from './logSecrets.js'
import { privateAddressTexts, PUBLIC_HOSTS, oddPlaces, oddKeys, hideOddPlaces, keysByLooks, keysInValue, queryKeys, shownExtension, isPrivateAddress, shownAddress, isMadeOfWords } from './urlSecrets.js'
import { isPlainObject, isSet, isSecretPair, hasTokenInText, isGuessed, isSecretField, isExtensionList, extensionAt, shownName, addressOf, isPublic, copy, isPlainWord } from './settingsKeys.js'

export { shownExtension, privateAddressTexts } from './urlSecrets.js'
export { isSecretKey, collectExtensionSecretKeys } from './settingsKeys.js'
export { withoutSecrets, DEVICE_LOCAL_SETTINGS_KEYS, withoutOwnIndex, makeBackup, missingKeys, keepLocalSecrets, extensionsWithoutKeys, isUsenetWithoutKeys } from './settingsBackup.js'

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
  const isAddress = (value) => /^\s*(?:https?|wss?):\/\//i.test(String(value))
  const addAddress = (address) => { for (const one of privateAddressTexts(address)) add(one) }
  const addAll = (value) => {
    if (typeof value === 'string' || typeof value === 'number') {
      add(String(value).trim())
      for (const one of passwordsIn(String(value))) add(one)
      if (isAddress(value)) { // it can be asked for with something else behind it
        addAddress(value)
        for (const one of [...oddKeys(value, true), ...queryKeys(value)]) add(one)
      }
      // What is only a part of it is the key: "Bearer <key>", "uid=5; pass=<key>", "name:<key>".
      for (const part of String(value).split(/[\s;,:=]+/)) if (!(isAddress(value) && /^\/\/|@/.test(part)) && (/^(?=.*\d)(?=.*[a-z])\S{8,}$/i.test(part) || (part.length >= 16 && !isMadeOfWords(part)))) add(part)
      for (const one of keysByLooks(String(value))) add(one)
    } else if (value && typeof value === 'object') for (const entry of Object.values(value)) addAll(entry)
  }
  const walk = (value, path, key = '') => {
    if (typeof value === 'string') {
      for (const one of passwordsIn(value)) add(one)
      const places = oddPlaces(value, true)
      if (isPrivateAddress(key, value) || places.some(({ where }) => where === 'path')) addAddress(value)
      for (const { keys } of places) for (const one of keys) add(one)
      if (isGuessed(path.at(-1), extraSecretKeys, extensionAt(path))) {
        if (hasTokenInText(value)) addAll(value) // "X-Api-Key: <key>"
        for (const one of keysInValue(value)) add(one)
      }
      if (/^\s*[a-z][\w+.-]*:\/\//i.test(value)) for (const one of queryKeys(value).filter((key) => !/^[a-z]{1,8}$/.test(key))) add(one) // a short word would be cut out of everything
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
