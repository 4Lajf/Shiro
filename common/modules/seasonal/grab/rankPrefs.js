/**
 * A viewer's preferences for the index server's `POST /rank` (owner 2026-11-02 "App relies only on the index API",
 * 2026-11-03 "Finder only in the API"): the app's own settings, mapped key by key as the server's `src/live/prefs.mjs` lists them
 * so the server ranks the modal's list and picks AutoGrab's release with the viewer's own settings.
 *
 *   seasonal settings              -> pref
 *     resolution                      resolution            ('2160' | '1080' | '720' | '540' | '480' | '' = any)
 *     untrustedDownloads              untrustedDownloads    ('allow' | 'last' | 'never'; the server's allowUntrusted is not sent:
 *                                                           one setting, owner 2026-11-03, and the server reads 'allow' the same)
 *     trustedGroups                   trustedGroups         (at most 50 names)
 *     groups                          groups                (at most 20 names)
 *     groupPriority                   groupPriority         ('equivalent' | 'ladder')
 *     groupLadderStepMins             groupLadderStepMins   (whole minutes, 0-10080)
 *     blacklistGroups                 blacklist             (at most 50 names; without a group chosen for this one show)
 *     autoGrabSize                    size                  (a size band; '' = no preference, which the server cannot state: not sent)
 *     allowRemake                     allowRemake
 *     usenet.enabled / preferDelivery usenet { enabled, preferDelivery }
 *     perShow[anilistId]              show { preferredGroup, autoGrabGroup, allowUntrusted, enabled, titleOverrides, episodeNumbering, episodeOffset }
 *   the app's global settings
 *     adult ('adult' is read by the app's own ordering alone: releaseIndexClient.js `rank` leaves it out), audioLanguage, subtitleLanguage, preferDubs, torrentStreamedDownload, torrentProvider
 *   the request
 *     userInitiated (a hand pick), lastUsed (groupAffinity.js `lastGroupFor`), lastSelected ({ hash }), excludeHashes
 *
 * Only keys the app has are sent, and only values of the shape the server's `checkPrefs` accepts (a value it would refuse is left
 * out, never guessed). `sortEngine` is not sent: the app has no setting that edits it (the modal has no Sort menu), so a stored
 * value could only be a stale one. Pure: the callers pass the settings in.
 */

import { HEX40 } from '../../lib/hash.js'
import { foldGroup } from './groupFold.js'

export const RANK_RESOLUTIONS = Object.freeze(['2160', '1080', '720', '540', '480', ''])
// The server's size bands (its `variety.js` SIZE_BAND_NAMES); the selftest holds the two together.
export const RANK_SIZE_BANDS = Object.freeze(['tiny', 'mini', 'standard', 'huge'])
const UNTRUSTED = new Set(['allow', 'last', 'never'])
const GROUP_PRIORITY = new Set(['equivalent', 'ladder'])
const ADULT = new Set(['hentai', 'adult', 'none'])
const DELIVERY = new Set(['auto', 'torrent', 'usenet'])
const NUMBERING = new Set(['seasonal', 'absolute', 'offset'])

const NAME = /^[^\u0000-\u001f]{1,64}$/
const TITLE = /^[^\u0000-\u001f]{1,200}$/
const LANG = /^[a-z]{3}$/

/** Trimmed, non-empty, de-duplicated names the server accepts, at most `max`. @param {unknown} list @param {number} max */
function names (list, max, re = NAME) {
  if (!Array.isArray(list)) return undefined
  const out = []
  for (const v of list) {
    const s = typeof v === 'string' ? v.trim() : ''
    if (s && re.test(s) && !out.includes(s)) out.push(s)
    if (out.length >= max) break
  }
  return out
}

const bool = (v) => (typeof v === 'boolean' ? v : undefined)
const oneOf = (v, set) => (set.has(v) ? v : undefined)

/**
 * Normalize a show's episode-numbering fields when reading or writing its settings (the Fix-the-search panel).
 * @param {any} cfg
 * @returns {{ episodeNumbering?: 'seasonal' | 'absolute' | 'offset', episodeOffset?: number }}
 */
export function pickEpisodeRules (cfg) {
  /** @type {{ episodeNumbering?: any, episodeOffset?: number }} */
  const out = {}
  const n = cfg?.episodeNumbering
  if (NUMBERING.has(n)) out.episodeNumbering = n
  const off = Number(cfg?.episodeOffset)
  if (Number.isFinite(off)) out.episodeOffset = off
  return out
}

/** The show's own rules (`perShow[anilistId]`), or undefined when it has none. @param {any} s */
function showPrefs (s) {
  if (!s || typeof s !== 'object') return undefined
  /** @type {Record<string, any>} */
  const out = {}
  for (const k of ['preferredGroup', 'autoGrabGroup']) {
    const g = typeof s[k] === 'string' ? s[k].trim() : ''
    if (g && NAME.test(g)) out[k] = g
  }
  for (const k of ['allowUntrusted', 'enabled']) if (typeof s[k] === 'boolean') out[k] = s[k]
  const titles = names(s.titleOverrides, 10, TITLE)
  if (titles?.length) out.titleOverrides = titles
  if (NUMBERING.has(s.episodeNumbering)) out.episodeNumbering = s.episodeNumbering
  if (Number.isSafeInteger(s.episodeOffset) && Math.abs(s.episodeOffset) <= 2000 && s.episodeOffset !== 0) out.episodeOffset = s.episodeOffset
  return Object.keys(out).length ? out : undefined
}

/**
 * The blocked groups for one show: a group the viewer chose for it in "Fix the search" is still used there (the setting says so).
 * By its exact name, as a block is read: choosing SubsPlease does not let a blocked HorribleSubs in.
 * @param {unknown} blocked @param {any} show `perShow[anilistId]`
 */
function blockedFor (blocked, show) {
  const chosen = [show?.preferredGroup, show?.autoGrabGroup].map((g) => foldGroup(g)).filter(Boolean)
  return Array.isArray(blocked) && chosen.length ? blocked.filter((g) => !chosen.includes(foldGroup(g))) : blocked
}

/**
 * The continuity record of the show (`lastGroupFor(anilistId)`: `{ group, episode?, resolution?, bytesPerEpisode? }`) as `lastUsed`,
 * or undefined. @param {any} last
 */
export function lastUsedPref (last) {
  const group = typeof last?.group === 'string' ? last.group.trim() : ''
  if (!group || !NAME.test(group)) return undefined
  /** @type {Record<string, any>} */
  const out = { group }
  const res = last.resolution == null ? '' : String(last.resolution)
  if (res && RANK_RESOLUTIONS.includes(res)) out.resolution = res
  const bytes = Math.round(Number(last.bytesPerEpisode))
  if (Number.isSafeInteger(bytes) && bytes > 0) out.bytesPerEpisode = bytes
  const ep = Number(last.episode)
  if (Number.isSafeInteger(ep) && ep > 0) out.episode = ep
  return out
}

/** Lower-case 40-hex hashes, de-duplicated, at most 50. @param {unknown} list */
export function excludeHashesPref (list) {
  const out = []
  for (const h of Array.isArray(list) ? list : []) {
    const s = String(h || '').trim().toLowerCase()
    if (HEX40.test(s) && !out.includes(s)) out.push(s)
    if (out.length >= 50) break
  }
  return out
}

/**
 * The preferences of one `/rank` request.
 * @param {{ anilistId: number, seasonal?: any, app?: any, resolution?: string | null, userInitiated?: boolean, lastUsed?: any,
 *   lastSelected?: string | null, excludeHashes?: string[] }} o
 *   `seasonal`: the app's `settings.seasonal` (getSeasonalSettings()); `app`: the app's global settings (`settings.value`);
 *   `resolution`: the modal's own choice (its Quality menu) in place of the seasonal one; `lastUsed`: `lastGroupFor(anilistId)`;
 *   `lastSelected`: the hash of the release last selected for this episode.
 * @returns {Record<string, any>}
 */
export function rankPrefsFor ({ anilistId, seasonal = {}, app = {}, resolution = null, userInitiated = false, lastUsed = null, lastSelected = null, excludeHashes = [] }) {
  const s = seasonal || {}
  const g = app || {}
  const show = s.perShow?.[String(anilistId)] ?? s.perShow?.[anilistId]
  /** @type {Record<string, any>} */
  const p = {}
  const set = (k, v) => { if (v !== undefined) p[k] = v }
  const res = resolution ?? s.resolution
  set('resolution', RANK_RESOLUTIONS.includes(String(res ?? '\u0000')) ? String(res) : undefined)
  set('untrustedDownloads', oneOf(s.untrustedDownloads, UNTRUSTED))
  set('trustedGroups', names(s.trustedGroups, 50))
  set('groups', names(s.groups, 20))
  set('groupPriority', oneOf(s.groupPriority, GROUP_PRIORITY))
  set('groupLadderStepMins', Number.isSafeInteger(s.groupLadderStepMins) && s.groupLadderStepMins >= 0 && s.groupLadderStepMins <= 10080 ? s.groupLadderStepMins : undefined)
  set('blacklist', names(blockedFor(s.blacklistGroups, show), 50))
  set('size', RANK_SIZE_BANDS.includes(s.autoGrabSize) ? s.autoGrabSize : undefined)
  set('allowRemake', bool(s.allowRemake))
  if (s.usenet && typeof s.usenet === 'object') {
    const u = {}
    if (typeof s.usenet.enabled === 'boolean') u.enabled = s.usenet.enabled
    if (DELIVERY.has(s.usenet.preferDelivery)) u.preferDelivery = s.usenet.preferDelivery
    if (Object.keys(u).length) p.usenet = u
  }
  set('show', showPrefs(show))
  set('adult', oneOf(g.adult, ADULT))
  set('audioLanguage', typeof g.audioLanguage === 'string' && LANG.test(g.audioLanguage) ? g.audioLanguage : undefined)
  set('subtitleLanguage', typeof g.subtitleLanguage === 'string' && LANG.test(g.subtitleLanguage) ? g.subtitleLanguage : undefined)
  set('preferDubs', bool(g.preferDubs))
  set('torrentStreamedDownload', bool(g.torrentStreamedDownload))
  const providers = names(g.torrentProvider, 10)
  if (providers?.length) p.torrentProvider = providers
  if (userInitiated === true) p.userInitiated = true
  set('lastUsed', lastUsedPref(lastUsed))
  const selected = String(lastSelected || '').trim().toLowerCase()
  if (HEX40.test(selected)) p.lastSelected = { hash: selected }
  const exclude = excludeHashesPref(excludeHashes)
  if (exclude.length) p.excludeHashes = exclude
  return p
}

/**
 * The preferences that decide which release AutoGrab takes (every seasonal one, the request's hand pick, and whether a pack downloads
 * only its selected files); the languages, the adult setting and the providers only order the modal's list and its autoplay row.
 */
export const PICK_PREF_KEYS = Object.freeze(['resolution', 'untrustedDownloads', 'trustedGroups', 'groups', 'groupPriority',
  'groupLadderStepMins', 'blacklist', 'size', 'allowRemake', 'usenet', 'show', 'torrentStreamedDownload', 'userInitiated'])

/**
 * Whether a request's preferences would pick differently from the index's served answer, which is the unattended profile: the app's
 * default settings (`profile`: `rankPrefsFor` over `DEFAULT_SEASONAL` and the app's default global settings). Equal on every key
 * of `PICK_PREF_KEYS`: the served answer is this viewer's pick too.
 * @param {Record<string, any>} prefs @param {Record<string, any>} profile
 */
export function picksDifferently (prefs, profile) {
  const norm = (v) => JSON.stringify(v === undefined ? null : v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x))
  return PICK_PREF_KEYS.some((k) => norm(prefs?.[k]) !== norm(profile?.[k]))
}
