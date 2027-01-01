import { cache, caches } from '@/modules/cache.js'
import { LOCAL_INDEX } from '@/modules/bridge.js'
import { SUPPORTS } from '@/modules/support.js'
import { defaults as defaultSettings } from '@/modules/util.js'
import { isSecretKey, keepLocalSecrets, collectExtensionSecretKeys, extensionsWithoutKeys, isUsenetWithoutKeys, missingKeys, withoutOwnIndex, shownExtension } from '@/modules/settingsSecrets.js'
import { withOwnDevice } from '@/modules/settingsBackup.js'
import { VALID_PRESET_THEMES } from '@/modules/themes.js'

const VALID_LOGO_LANG = new Set(['japanese', 'english'])
const VALID_CHINESE_ANIME = new Set(['all', 'popular', 'hide'])
const isTupleList = (v) => Array.isArray(v) && v.every((entry) => Array.isArray(entry) && typeof entry[0] === 'string')
const isStringList = (v) => Array.isArray(v) && v.every((entry) => typeof entry === 'string')

const INDEX_MS = 1500
/** Every backup names nearly all settings, those of older versions too: one with fewer than this is another file, or a damaged one. */
const LEAST_SETTINGS = 10
/** What says something of the settings beside it: a backup without it is from before it, and that has to stay known. */
const ABOUT_THE_BACKUP = new Set(['settingsMovesDone'])

/**
 * Whether this is a settings backup: enough of the app's own settings, and most of them in the form they have.
 * @param {Record<string, any>} given @param {Record<string, any>} usable what is left of it without the ones in another form
 */
function isBackup (given, usable) {
  const named = Object.keys(defaultSettings).filter((key) => given[key] !== undefined)
  const good = named.filter((key) => usable[key] !== undefined)
  return good.length >= LEAST_SETTINGS && good.length * 2 >= named.length
}

/** The settings here that the backup says nothing of stay as they are. Keys are another matter (`keepLocalSecrets`). */
function keepUnnamed (out, local, given) {
  for (const [key, value] of Object.entries(local || {})) {
    if (!Object.hasOwn(out, key) && !Object.hasOwn(given, key) && !isSecretKey(key) && !ABOUT_THE_BACKUP.has(key)) out[key] = structuredClone(value)
  }
}

export function getExtensionSecretKeys () {
  return collectExtensionSecretKeys(cache.getEntry(caches.EXTENSIONS, 'extensionSources'))
}

/**
 * Sanitize and merge an imported Shiro settings backup object into the local settings cache,
 * preserving device-local paths, remote pairing config, and local secrets.
 * @param {any} imported
 * @param {{ reload?: boolean }} [opts]
 */
export async function applyImportedSettingsBackup (imported, { reload = true } = {}) {
  if (!imported || typeof imported !== 'object' || Array.isArray(imported)) {
    throw new Error('Invalid settings backup')
  }
  // Asked first, and not for long: from here to the reload nothing may wait, or a setting changed meanwhile would write the old ones over the backup.
  const index = await Promise.race([Promise.resolve(LOCAL_INDEX.getStatus?.()).catch(() => null), new Promise((resolve) => setTimeout(resolve, INDEX_MS, null))])
  const localSettings = cache.getEntry(caches.GENERAL, 'settings') || {}
  const { keysLeftOut, ...given } = imported
  const sanitized = withoutOwnIndex(given)
  if ('rssFeedsNew' in sanitized && !isTupleList(sanitized.rssFeedsNew)) delete sanitized.rssFeedsNew
  if ('customSections' in sanitized && !isTupleList(sanitized.customSections)) delete sanitized.customSections
  if ('homeSections' in sanitized && !isTupleList(sanitized.homeSections)) delete sanitized.homeSections
  if ('trackers' in sanitized && !isStringList(sanitized.trackers)) delete sanitized.trackers
  if ('spoilerStatus' in sanitized && !isStringList(sanitized.spoilerStatus)) delete sanitized.spoilerStatus
  if ('presetTheme' in sanitized && !VALID_PRESET_THEMES.has(sanitized.presetTheme)) delete sanitized.presetTheme
  if ('logoLang' in sanitized && !VALID_LOGO_LANG.has(sanitized.logoLang)) delete sanitized.logoLang
  if ('chineseAnime' in sanitized && !VALID_CHINESE_ANIME.has(sanitized.chineseAnime)) delete sanitized.chineseAnime
  for (const [key, defVal] of Object.entries(defaultSettings)) {
    if (!(key in sanitized) || sanitized[key] === undefined) continue
    if (typeof defVal === 'boolean' && typeof sanitized[key] !== 'boolean') delete sanitized[key]
    else if (typeof defVal === 'number' && (typeof sanitized[key] !== 'number' || !Number.isFinite(sanitized[key]))) delete sanitized[key]
    else if (typeof defVal === 'string' && typeof sanitized[key] !== 'string') delete sanitized[key]
    else if (Array.isArray(defVal) && !Array.isArray(sanitized[key])) delete sanitized[key]
  }
  if (!isBackup(given, sanitized)) throw new Error('Not a Shiro settings backup, or a damaged one')
  if (sanitized.font && typeof sanitized.font === 'object' && typeof sanitized.font.name === 'string') {
    sanitized.font = { ...sanitized.font, name: sanitized.font.name.replace(/['"\\{};\r\n<>]/g, '').slice(0, 128) }
  }
  const merged = keepLocalSecrets(withOwnDevice(sanitized, localSettings), localSettings, getExtensionSecretKeys())
  keepUnnamed(merged, localSettings, sanitized)
  if (sanitized.seasonal && merged.seasonal) keepUnnamed(merged.seasonal, localSettings.seasonal, sanitized.seasonal)
  // Also the ones only the backup knew: its keys are never taken.
  const ours = localSettings.extensionsNew || {}
  const others = { extensionsNew: Object.fromEntries(Object.entries(sanitized.extensionsNew || {}).filter(([name]) => !Object.hasOwn(ours, name))) }
  const missing = missingKeys(merged, keysLeftOut, getExtensionSecretKeys(), !index?.config?.account || index.config.account === cache.cacheID ? index?.config : undefined)
  const withoutKeys = new Set([...missing.extensions, ...[localSettings, others].flatMap((before) => extensionsWithoutKeys(merged, before, getExtensionSecretKeys()))])
  const lost = {
    extensions: [...withoutKeys].map((name) => extensionLabel(name)),
    unnamed: missing.unnamed,
    usenet: !LACKS_PC_PARTS && (missing.usenet || isUsenetWithoutKeys(merged, localSettings)),
    app: missing.app.filter((key) => !(LACKS_PC_PARTS && key === 'syncplayServerPasswords')).map((key) => APP_KEYS[key]).filter(Boolean),
    feeds: missing.feeds,
    trackers: missing.trackers
  }
  await cache.write(caches.GENERAL, 'settings', merged)
  try { if (lost.extensions.length || lost.usenet || lost.app.length || lost.unnamed || lost.feeds || lost.trackers) sessionStorage.setItem(LOST_KEYS, JSON.stringify(lost)) } catch {}
  if (reload && typeof location !== 'undefined' && typeof location.reload === 'function') {
    location.reload()
  }
  return merged
}

const NAMELESS = 'An extension'
/** What the viewer knows an extension as. Its key is the address it came from. @param {string} key */
export function extensionLabel (key, sources = cache.getEntry(caches.EXTENSIONS, 'extensionSources')) {
  const name = sources?.[key]?.name || shownExtension(key, true).replace(/[?#].*$/, '').split('/').pop()
  return !name || name.includes('(hidden)') ? NAMELESS : String(name).slice(0, 60)
}

const LOST_KEYS = 'keysNotRestored'
/** Usenet and Syncplay are only on the PC: elsewhere there is no place to enter their keys, so nobody is asked to. */
const LACKS_PC_PARTS = SUPPORTS.isAndroid || SUPPORTS.isWebOS
/** What the viewer knows the services as that the app itself has keys for. */
const APP_KEYS = { torboxApiKey: 'TorBox', jimakuApiKey: 'Jimaku', subdlApiKey: 'SubDL', syncplayServerPasswords: 'Syncplay' }

/** What the viewer is told of it, in one message: nothing when nothing is missing. @param {ReturnType<typeof takeLostKeys>} lost */
export function lostKeysMessage ({ extensions, usenet, app, unnamed, feeds, trackers }) {
  const lists = [...(feeds ? [feeds === 1 ? 'An RSS feed' : `${feeds} RSS feeds`] : []), ...(trackers ? [trackers === 1 ? 'A tracker' : `${trackers} trackers`] : [])]
  // Those without a name anyone would know are counted, as feeds are.
  const nameless = extensions.filter((name) => name === NAMELESS).length
  const named = [...extensions.filter((name) => name !== NAMELESS), ...(nameless ? [nameless === 1 ? NAMELESS : `${nameless} extensions`] : [])]
  const names = [...named, ...(usenet ? ['Usenet'] : []), ...app, ...lists]
  const again = unnamed === 1 ? 'An extension has to be added again' : `${unnamed} extensions have to be added again`
  if (!names.length) return unnamed ? { title: again, description: 'Private addresses are not carried over by a backup. Add extensions in Settings, Extensions.' } : { title: '', description: '' }
  return {
    title: names.length > 1 ? `Need their keys again: ${names.join(', ').replace(/(^|, )An? (?=RSS feed|tracker|extension)/g, '$11 ')}` : (feeds > 1 || trackers > 1 || nameless > 1) ? `${names[0]} need their keys again` : `${names[0]} needs its key again`,
    description: `Passwords, keys and private addresses are not carried over by a backup. Enter them again in Settings.${unnamed ? ` ${again}.` : ''}`
  }
}

/**
 * After the reload that follows a loaded backup: which extensions need their keys again, whether Usenet does, and how many feeds and trackers. Says so once.
 * @returns {{ extensions: string[], usenet: boolean, app: string[], unnamed: number, feeds: number, trackers: number }} `unnamed`: extensions that have to be added again, their address was a key
 */
export function takeLostKeys () {
  try {
    const lost = JSON.parse(sessionStorage.getItem(LOST_KEYS) || '{}')
    sessionStorage.removeItem(LOST_KEYS)
    return { extensions: Array.isArray(lost.extensions) ? lost.extensions.map(String) : [], usenet: lost.usenet === true, app: Array.isArray(lost.app) ? lost.app.map(String) : [], unnamed: Number(lost.unnamed) || 0, feeds: Number(lost.feeds) || 0, trackers: Number(lost.trackers) || 0 }
  } catch { return { extensions: [], usenet: false, app: [], unnamed: 0, feeds: 0, trackers: 0 } }
}
