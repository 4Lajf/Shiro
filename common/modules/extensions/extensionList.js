/**
 * Pure local ranking and selection over structured release lists returned by installed extensions (`source.list(query)`).
 *
 * Extensions may optionally return either:
 *   1. A `.list.json` v2 payload (`{ v: 2, anilistId, episode, releases, facts?, proofs?, judgements?, downloadRows?, default? }`),
 *      which Shiro orders, sections, and filters locally via `orderListFile` + `listInOrder` + `rankedModalView` — giving local
 *      extensions the exact same quality/resolution re-ordering, crowns, sections, and AutoGrab picking as a remote index without
 *      requiring any central server.
 *   2. A pre-sectioned `RankResponse` (`{ sections: { recommended, ... } }`), rendered directly via `rankedModalView`.
 *
 * This module contains zero hardcoded sources, domains, or site-specific logic.
 */
import { rankPrefsFor } from '@/modules/seasonal/grab/rankPrefs.js'
import { adultAllowed } from '@/modules/seasonal/grab/sukebei.js'
import { listInOrder, downloadFromChoice, privateRowsOf } from '@/modules/seasonal/grab/orderedList.js'
import { orderListFile, chooseListFileDownload } from '@/modules/seasonal/grab/listOrderRules.js'
import { rankedModalView, applyStrictResolutionToView } from '@/modules/seasonal/grab/rankedModal.js'
import { HEX40 } from '../lib/hash.js'

/**
 * Whether `payload` is a `.list.json` v2 document that `orderListFile` can order locally.
 * @param {any} payload
 */
export function isListFilePayload (payload) {
  return !!(payload && typeof payload === 'object' && payload.v === 2 && Array.isArray(payload.releases))
}

/**
 * Whether `payload` is a pre-sectioned `RankResponse` (`{ sections: { ... } }`).
 * @param {any} payload
 */
export function isRankResponsePayload (payload) {
  return !!(payload && typeof payload === 'object' && payload.sections && typeof payload.sections === 'object' && !Array.isArray(payload.sections))
}

/**
 * Whether `payload` is any supported structured release-list format from `source.list(query)`.
 * @param {any} payload
 */
export function isStructuredListPayload (payload) {
  return isListFilePayload(payload) || isRankResponsePayload(payload)
}

/**
 * Collect unique 40-char torrent infoHashes from a structured list payload that do not yet have a numeric seeder count,
 * so Shiro's native torrent engine (`TORRENT.scrape`) can measure them on the user's machine (Web Workers cannot open UDP sockets).
 * @param {any} payload
 * @param {number} [limit]
 * @returns {string[]}
 */
export function hashesMissingSeeders (payload, limit = 60) {
  if (!payload || typeof payload !== 'object') return []
  const seen = new Set()
  const add = (row) => {
    if (!row || row.kind === 'nzb') return
    if (Number.isSafeInteger(row.seeders)) return
    const h = String(row.hash || row.infoHash || row.btih || '').toLowerCase()
    if (HEX40.test(h)) seen.add(h)
  }
  if (isListFilePayload(payload)) {
    for (const r of payload.releases) {
      add(r)
      if (seen.size >= limit) break
    }
  } else if (isRankResponsePayload(payload)) {
    for (const rows of Object.values(payload.sections)) {
      if (!Array.isArray(rows)) continue
      for (const r of rows) {
        add(r)
        if (seen.size >= limit) break
      }
      if (seen.size >= limit) break
    }
  }
  return Array.from(seen)
}

const DAY_MS = 24 * 60 * 60_000
/** As many as the tracker is asked about in one request. */
const OLD_COUNTS_MAX = 15

/**
 * The first releases the viewer sees of a list made more than a day ago, whose counts are as old: they are counted again. A list that does
 * not say when it was made was made now.
 * @param {any} payload @param {Parameters<typeof rankExtensionList>[1]} o
 * @returns {string[]}
 */
export function hashesWithOldCounts (payload, o) {
  const { now = Date.now() } = o
  const isOld = (at) => now - Date.parse(String(at || '')) > DAY_MS
  if (!isStructuredListPayload(payload) || !isOld(payload.builtAt)) return []
  const rows = rankExtensionList(payload, o)?.view.results || []
  return [...new Set(rows.filter((row) => row.kind !== 'nzb' && Number.isSafeInteger(row.seeders) && (!row.seedersAt || isOld(row.seedersAt)) && HEX40.test(row.hash)).map((row) => row.hash))].slice(0, OLD_COUNTS_MAX)
}

/** The list with the counts made just now in place of its old ones (`isRecount`). One nobody shares any more is no longer recommended. */
function withRecounts (payload, checks) {
  const hashOf = (row) => String(row?.hash || row?.infoHash || row?.btih || '').toLowerCase()
  const recount = (hash) => (checks?.[hash]?.isRecount ? checks[hash].seeders : null)
  if (!Object.values(checks || {}).some((check) => check?.isRecount)) return payload
  const counted = (rows) => rows.map((row) => {
    const seeders = row?.kind === 'nzb' ? null : recount(hashOf(row))
    return seeders == null ? row : { ...row, seeders, seedTier: null, seedersAt: new Date(checks[hashOf(row)].at).toISOString() }
  })
  if (isListFilePayload(payload)) {
    const facts = Object.fromEntries(Object.entries(payload.facts || {}).map(([hash, fact]) => {
      const seeders = recount(hash.toLowerCase())
      if (seeders == null || !fact) return [hash, fact]
      return [hash, { ...fact, seeders, ...(fact.tracker ? { tracker: { ...fact.tracker, seeders } } : {}), ...(fact.swarm ? { swarm: { ...fact.swarm, status: seeders ? 'measured' : 'measured_zero', ownTrackerZero: !seeders } } : {}) }]
    }))
    const now = { ...payload, releases: counted(payload.releases), facts }
    // The order the list came with was made with the old counts.
    if (now.default && now.releases.some((row, i) => row?.seeders !== payload.releases[i]?.seeders)) Object.assign(now, { private: privateRowsOf(now), default: null })
    return now
  }
  const sections = Object.fromEntries(Object.entries(payload.sections).map(([name, rows]) => [name, Array.isArray(rows) ? counted(rows) : rows]))
  const isDead = (row) => recount(hashOf(row)) === 0
  const dead = (sections.recommended || []).filter(isDead)
  if (!dead.length) return { ...payload, sections }
  const recommended = sections.recommended.filter((row) => !isDead(row))
  const isAutoplayDead = dead.some((row) => row.key === payload.autoplay)
  return { ...payload, sections: { ...sections, recommended, unseeded: [...dead, ...(sections.unseeded || [])] }, ...(isAutoplayDead ? { autoplay: recommended[0]?.key || null } : {}) }
}

/**
 * What of the viewer's settings an open list's order and filter depend on, as one text: the list is laid out again when this changes and
 * at no other write of the settings (R8: rows never move by themselves). The seeder checks, the group last used and the release last
 * selected are not in it: what the viewer does on a row counts from the next list on.
 * @param {{ anilistId?: number, seasonal?: any, app?: any, resolution?: string | null, strictResolution?: boolean }} o
 */
export function listSettingsKey ({ anilistId, seasonal, app, resolution = null, strictResolution = false }) {
  return JSON.stringify([rankPrefsFor({ anilistId: Number(anilistId), seasonal, app, resolution }), adultAllowed(app), Boolean(strictResolution)])
}

/**
 * Build a `rankedModalView` from an extension's structured list payload and the viewer's current settings.
 * Returns `null` if `payload` is not a valid structured list or cannot be ordered.
 *
 * @param {any} payload `.list.json` v2 or `RankResponse`
 * @param {{ anilistId: number, episode: number, resolution?: string | null, seasonal?: any, app?: any, lastUsed?: any, lastSelected?: string | null, excludeHashes?: string[] | null, checks?: Record<string, { seeders: number, at: number }>, now?: number }} o
 *   `excludeHashes`: the releases marked as not this episode: listed, never ahead of the others
 */
export function rankExtensionList (payload, { anilistId, episode, totalEpisodes = null, titles = [], resolution = null, strictResolution = false, seasonal = {}, app = {}, lastUsed = null, lastSelected = null, excludeHashes = null, checks = {}, now = Date.now() }) {
  if (!isStructuredListPayload(payload)) return null
  const asCame = payload
  payload = withRecounts(payload, checks)
  const allowAdult = adultAllowed(app)
  if (isListFilePayload(payload)) {
    const prefs = rankPrefsFor({ anilistId, seasonal, app, resolution, lastUsed, lastSelected, excludeHashes: excludeHashes || [] })
    const { lastUsed: used, lastSelected: selected, excludeHashes: left, userInitiated: byHand, ...settings } = prefs
    const viewer = {
      settings,
      strictResolution: Boolean(strictResolution),
      lastUsed: used ? { group: used.group, ...(used.resolution ? { resolution: used.resolution } : {}), ...(used.bytesPerEpisode ? { bytesPerEpisode: used.bytesPerEpisode } : {}), ...(used.episode != null ? { episode: used.episode } : {}) } : null,
      lastSelected: selected?.hash ?? null,
      excludeHashes: left || [],
      seederChecks: checks && typeof checks === 'object' ? checks : {},
      userInitiated: byHand === true,
      now
    }
    let made = null
    try { made = orderListFile(payload, viewer) } catch { made = null }
    const ordered = made ? listInOrder(payload, made) : null
    if (!ordered) return null
    return {
      status: 'ok',
      view: applyStrictResolutionToView(rankedModalView(ordered, { episode, anilistId, totalEpisodes, checks, now, allowAdult, titles }), resolution || settings?.resolution || '', Boolean(strictResolution)),
      source: 'extension-list',
      rawList: asCame
    }
  }
  return {
    status: 'ok',
    view: applyStrictResolutionToView(rankedModalView(payload, { episode, anilistId, totalEpisodes, checks, now, allowAdult, titles }), resolution || app?.rssQuality || seasonal?.resolution || '', Boolean(strictResolution)),
    source: 'extension-rank',
    rawList: null
  }
}

/**
 * Pure local AutoGrab download choice over a `.list.json` v2 payload returned by an installed extension.
 * Returns `null` when the payload is not `.list.json` v2 or yields no downloadable choice.
 *
 * @param {any} payload
 * @param {{ anilistId: number, episode: number, seasonal?: any, app?: any, lastUsed?: any, excludeHashes?: string[], seederChecks?: Record<string, any>, userInitiated?: boolean, now?: number }} o
 */
export function chooseExtensionListDownload (payload, { anilistId, episode, seasonal = {}, app = {}, lastUsed = null, excludeHashes = [], excludeNzbPosts = [], seederChecks = {}, userInitiated = false, strictGroup = false, airedAt = null, usenetOverride = null, sizeOverride = null, now = Date.now() }) {
  if (!isListFilePayload(payload)) return null
  payload = withRecounts(payload, seederChecks)
  const seasonalWithOverrides = sizeOverride != null ? { ...seasonal, autoGrabSize: sizeOverride } : seasonal
  const prefs = rankPrefsFor({ anilistId, seasonal: seasonalWithOverrides, app, lastUsed })
  if (usenetOverride && typeof usenetOverride === 'object') prefs.usenet = { ...(prefs.usenet || {}), ...usenetOverride }
  const { lastUsed: used, lastSelected: _sel, excludeHashes: _ex, userInitiated: _ui, ...settings } = prefs
  const viewer = {
    settings,
    lastUsed: used ? { group: used.group, ...(used.resolution ? { resolution: used.resolution } : {}), ...(used.bytesPerEpisode ? { bytesPerEpisode: used.bytesPerEpisode } : {}), ...(used.episode != null ? { episode: used.episode } : {}) } : null,
    excludeHashes: Array.isArray(excludeHashes) ? excludeHashes : [],
    excludeNzbPosts: Array.isArray(excludeNzbPosts) ? excludeNzbPosts : [],
    seederChecks: seederChecks && typeof seederChecks === 'object' ? seederChecks : {},
    userInitiated: userInitiated === true,
    strictGroup: strictGroup === true,
    ...(Number(airedAt) > 0 ? { airedAt: Number(airedAt) } : {}),
    now
  }
  let choice = null
  try { choice = chooseListFileDownload(payload, viewer) } catch { choice = null }
  if (!choice) return null
  return downloadFromChoice(payload, choice)
}
