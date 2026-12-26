import { hideByRules } from './logSecrets.js'
import { PUBLIC_HOSTS, addressHost, oddKeys, keysByLooks, shownExtension, hideUrlPathKeys, isPrivateAddress, isIndexAddress, isShortKey, hideQueryKeys, hideSignIn, SECRET_WORD, SECRET_WHOLE_WORD, SECRET_IN_LOG } from './urlSecrets.js'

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

export const isPlainObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)
export const isSet = (value) => value != null && value !== '' && !(typeof value === 'object' && !Object.keys(value).length)

/**
 * Whether a setting holds a private address. In an extension's settings it can also be a list or an object of them (`indexUrls: [...]`).
 * @param {string} key
 * @param {unknown} value
 * @param {boolean} ofExtension
 */
export const isPrivateSetting = (key, value, ofExtension) => isPrivateAddress(key, value) || (ofExtension && typeof value === 'string' && (hasTokenInText(value) || oddKeys(value).length > 0 || keysByLooks(value).length > 0 || isShortKey(value.trim()))) ||
  (ofExtension && !!value && typeof value === 'object' && (isSecretPair(value) || Object.values(value).some((entry) => isIndexAddress(key, entry) || isPrivateSetting(key, entry, true))))

/** A name and its value apart, the way request headers are listed: ['X-Api-Key', '...'] or { name: 'X-Api-Key', value: '...' }. */
export const isSecretPair = (value) => (Array.isArray(value)
  ? value.length === 2 && isKeyBeside(value[0], value[1])
  : [value.name, value.key, value.id, value.header].some((name) => isKeyBeside(name, value.value)))

/** The names that make a field a key make one of the value beside them too (`isSecretField`). */
const isKeyBeside = (name, value) => typeof name === 'string' && isSet(value) && (isSecretKey(name.trim()) ||
  (KEY_NAME.test(name.trim()) && (typeof value === 'object' || (typeof value === 'string' && !CHOICE.test(value.trim())))))

/** A key written into a text beside its name, such as a request header (`X-Api-Key: ...`). Addresses have rules of their own. @param {string} text */
export function hasTokenInText (text) {
  const rest = text.replace(/https?:\/\/\S+/gi, 'address')
  return hideByRules(rest) !== rest // not by what the log was told: a backup would depend on it
}

export function scrubUrlText (text, queryReplacement) {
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

/** What a field holds, not what every object has under names like "constructor". */
export const own = (container, key) => (Object.hasOwn(container, key) ? container[key] : undefined)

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

/** What is chosen, not kept secret: nobody has one of these for a key. */
const CHOICE = /^(?:none|off|on|yes|no|auto|automatic|default|any|all|basic|digest|bearer|header|query|cookie|anonymous|guest|public|private|manual|title|name|date|size|seeders|english|romaji|native|japanese|asc|desc|\d{3,4}p)$/i

/** Whether what a field of an extension holds is looked at for keys: not when the extension says that it holds none. */
export const isGuessed = (key, extraSecretKeys, extKey) => !!extKey && saidOf(key, extraSecretKeys, extKey) !== false

/**
 * Whether a field holds a password or key: because its extension says so, or by its name.
 * @param {string} key
 * @param {any} container what the field is in: in one that lists a name and its value, "key" is the name
 * @param {Set<string> | Map<string, Set<string> | Map<string, boolean>> | null} extraSecretKeys
 * @param {string | null} extKey whose settings they are, if an extension's
 */
export function isSecretField (key, container, extraSecretKeys, extKey) {
  const said = saidOf(key, extraSecretKeys, extKey)
  if (said !== undefined) return said
  // A yes is no key, nor is a number, unless its name says that it is one: `maxTokens: 5`, `cookieConsent: true`.
  const value = own(container, key)
  if (extKey && (typeof value === 'boolean' || (typeof value === 'number' && !/pin|passw|pwd|code|(?:key|token)$/i.test(key)))) return false
  return isSecretKey(key) || (!!extKey && isKeyByName(key, container) && !(typeof value === 'string' && CHOICE.test(value.trim())))
}

/** Whether the names at this place are extensions, not settings: `gh:someone/token-tools` is no token. @param {string[]} path */
export const isExtensionList = (path) => path.length === 1 && path[0] === 'extensionsNew'
/** Whose settings these are, however deep in them. @param {string[]} path */
export const extensionAt = (path) => (path[0] === 'extensionsNew' && path[2] === 'settings' ? path[1] : null)

/** What an entry is called where nothing secret may show: its name can be an address with a key or a sign-in in it. @param {string} name */
export const shownName = (name) => hideUrlPathKeys(scrubUrlText(name, '(hidden)'))
// The id of a gist an extension came from is how the viewer's own backup finds it again. Reports and logs still hide it.
const GIST_ID = /^(https:\/\/gist\.github(?:usercontent)?\.com\/(?:[\w-]+\/)?)[0-9a-f]{32}(?=\/|$)/i
const withoutGistId = (value) => (typeof value === 'string' ? value.replace(GIST_ID, '$1gist') : value)
/** Without the extension's own name behind it. @param {string} name */
export const addressOf = (name) => name.replace(/\/[^/?#]*$/, '')
export const isPublic = (address) => PUBLIC_HOSTS.test(addressHost(address))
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
export const isLeftOut = (name, path) => isPrivateName(name) || (isExtensionList(path) && ((isSecretKey(name) && shownExtension(name, true) !== name) || (!isPublic(name) && oddKeys(addressOf(name)).length > 0)))

/**
 * @param {((name: string) => string) | null} showName an extension is filed under the address it came from, and that address can
 *   hold a key too: what such an entry is called in the copy, or null to leave the entry out
 */
export function copy (value, onSecret, onText, extraSecretKeys = null, showName = null, path = []) {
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

/** Whether a field that only may hold a key by its name has a word in it that is none: `titleKey: 'romaji'`, `authMode: 'oauth2'`, `keyLanguage: 'pt-BR'`. */
export const isPlainWord = (key, value, extraSecretKeys, extKey) => !!extKey && !isSecretKey(key) && !saidOf(key, extraSecretKeys, extKey) && /^(?:[a-z]{1,11}|\d{3,4}p|oauth[12]?|[a-z]{2,3}[-_][a-z]{2,4})$/i.test(String(value).trim())

/** Several settings under one name, a key among them: `{ mode: 'fast', apiKey: '...' }`. Not a name and its value. @param {unknown} value */
export const isKeyGroup = (value) => isPlainObject(value) && !isSecretPair(value)

/** Every key in some settings, however deep: secret fields, what is private as a whole and addresses with a key in them. */
export function keysIn (value, extraSecretKeys, extKey) {
  if (typeof value === 'string') return scrubUrlText(value, '') === value ? [] : [value]
  if (Array.isArray(value)) return value.flatMap((entry) => keysIn(entry, extraSecretKeys, extKey))
  if (!isPlainObject(value)) return []
  return Object.entries(value).flatMap(([key, entry]) => {
    if (isPrivateName(key)) return [key]
    const whole = isSet(entry) && !isPlainWord(key, entry, extraSecretKeys, extKey) ? [`${key}: ${JSON.stringify(entry)}`] : []
    if (isSecretField(key, value, extraSecretKeys, extKey)) return whole
    const inside = () => keysIn(entry, extraSecretKeys, extKey)
    if (!isPrivateSetting(key, entry, isGuessed(key, extraSecretKeys, extKey))) return inside()
    // Of a group the keys alone: another setting beside them is no other key.
    const own = isKeyGroup(entry) ? inside() : []
    return own.length ? own : whole
  })
}
