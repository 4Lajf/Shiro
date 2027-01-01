/**
 * What an older version stored under an account's number alone, put together with what the account has by now (cache.js
 * `#moveLegacyStorage`). Up to 2027-01-01 a switch or a sign-in to an account not opened since that version wrote into its new storage
 * first, and that was taken for "moved already": the account then ran on the default settings, without its own.
 */
import { defaults } from './util.js'
import { DEFAULT_SEASONAL } from './seasonal/defaults.js'

const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value)

/** Home's rows before the viewer arranges them: their feeds and own rows among the app's. @param {Record<string, any> | null | undefined} settings */
export function defaultHomeSections (settings) {
  const listOf = (key) => Array.isArray(settings?.[key]) && settings[key].every(Array.isArray) ? settings[key] : defaults[key]
  return [...listOf('rssFeedsNew').map(([title]) => [title, ['N/A'], ['N/A']]), ['New on Shiro', ['N/A'], ['N/A']], ...listOf('customSections').map(([title]) => [title, 'TRENDING_DESC', ['TV', 'MOVIE']]), ['Subbed Releases', 'N/A', ['TV', 'MOVIE', 'OVA', 'ONA']], ['Dubbed Releases', 'N/A', ['TV', 'MOVIE', 'OVA', 'ONA']], ['Continue Watching', 'UPDATED_TIME_DESC', []], ['Sequels You Missed', 'POPULARITY_DESC', []], ['Planning List', 'POPULARITY_DESC', []], ['Popular This Season', 'N/A', ['TV', 'MOVIE']], ['Trending Now', 'N/A', ['TV', 'MOVIE']]]
}

const ENGINE_LISTS = ['stagingTorrents', 'seedingTorrents', 'completedTorrents', 'loadedTorrent']
/** Whether an account's stored entries list a download. @param {Record<string, any> | null | undefined} stored */
export const holdsDownloads = (stored) => ENGINE_LISTS.some((key) => Object.keys(stored?.[key] || {}).length > 0)
/** The download folder of some settings, '' for the temporary one. @param {Record<string, any> | null | undefined} settings */
export const folderOf = (settings) => String(settings?.torrentPathNew || '').trim()

/** Whether an account's storage was never given the older one: a move copies every key, and none is taken out of this store later. */
export const wasNeverMoved = (here, older) => Object.keys(older).some((key) => !(key in here))

/** Written by the app at every start, not chosen: they say what was done to the settings beside them. */
const NOTES = ['settingsMovesDone', 'retiredTrackersStripped']
/** What was chosen here over the older ones: what still is as it comes was not. */
const chosenOver = (older, here, asItComes) => ({ ...older, ...Object.fromEntries(Object.entries(here).filter(([key, value]) => !(key in older) || !equal(value, asItComes[key]))) })

/**
 * The older settings, with what was changed in the ones the account began anew on.
 * @param {any} here @param {any} older @param {{ keepsFolder?: boolean }} [o] `keepsFolder`: downloads are listed here, known in this folder
 */
export function withOlderSettings (here, older, { keepsFolder = false } = {}) {
  if (!isObject(older)) return here
  if (!isObject(here)) here = {}
  const out = chosenOver(older, here, { ...defaults, homeSections: defaultHomeSections(here) })
  if (isObject(here.seasonal) && isObject(older.seasonal)) out.seasonal = chosenOver(older.seasonal, here.seasonal, DEFAULT_SEASONAL)
  // Filled in by the app without a choice: an address, or the extension being known already, tells the two apart.
  for (const key of ['remoteServer', 'relayServer']) if (older[key]?.url && !here[key]?.url) out[key] = older[key]
  if (isObject(here.extensionsNew) && isObject(older.extensionsNew)) out.extensionsNew = { ...here.extensionsNew, ...older.extensionsNew }
  for (const key of NOTES) {
    if (key in older) out[key] = older[key]
    else delete out[key]
  }
  if (keepsFolder) for (const key of ['torrentPathNew', 'downloadFolderAsked']) out[key] = here[key]
  return out
}

/** A queue of list changes; the builds before the list form kept it as text. */
function queueOf (stored) {
  try {
    const list = typeof stored === 'string' ? JSON.parse(stored) : stored
    return Array.isArray(list) ? list.filter(isObject) : []
  } catch {
    return []
  }
}

/**
 * The list changes still waiting, the older ones first. One made for the same show here since is newer and stands alone. An older
 * removal is left out: the show may have been put back since, and it would take its rating and notes along.
 * @param {any} here @param {any} older
 */
export function withOlderQueue (here, older) {
  const now = queueOf(here)
  const account = ({ variables }) => variables?.tokenUserId ?? null
  const isReplaced = (one) => now.some((other) => other.mediaId === one.mediaId && account(other) === account(one) && (other.type === 'favourite') === (one.type === 'favourite'))
  return [...queueOf(older).filter((one) => one.type !== 'delete' && !isReplaced(one)), ...now]
}
