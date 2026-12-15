/**
 * Pure local ranking and selection over structured release lists returned by installed extensions (`source.list(query)`).
 *
 * Extensions may optionally return either:
 *   1. A `.list.json` v2 payload (`{ v: 2, anilistId, episode, releases, facts?, proofs?, judgements?, downloadRows?, default? }`),
 *      which Shiru orders, sections, and filters locally via `orderListFile` + `listInOrder` + `rankedModalView` — giving local
 *      extensions the exact same quality/resolution re-ordering, crowns, sections, and AutoGrab picking as a remote index without
 *      requiring any central server.
 *   2. A pre-sectioned `RankResponse` (`{ sections: { recommended, ... } }`), rendered directly via `rankedModalView`.
 *
 * This module contains zero hardcoded sources, domains, or site-specific logic.
 */
import { rankPrefsFor } from '@/modules/seasonal/grab/rankPrefs.js'
import { adultAllowed } from '@/modules/seasonal/grab/sukebei.js'
import { listInOrder, downloadFromChoice } from '@/modules/seasonal/grab/orderedList.js'
import { orderListFile, chooseListFileDownload } from '@/modules/seasonal/grab/listOrderRules.js'
import { rankedModalView } from '@/modules/seasonal/grab/rankedModal.js'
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
 * so Shiru's native torrent engine (`TORRENT.scrape`) can measure them on the user's machine (Web Workers cannot open UDP sockets).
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

/**
 * Build a `rankedModalView` from an extension's structured list payload and the viewer's current settings.
 * Returns `null` if `payload` is not a valid structured list or cannot be ordered.
 *
 * @param {any} payload `.list.json` v2 or `RankResponse`
 * @param {{ anilistId: number, episode: number, resolution?: string | null, seasonal?: any, app?: any, lastUsed?: any, lastSelected?: string | null, checks?: Record<string, { seeders: number, at: number }>, now?: number }} o
 */
export function rankExtensionList (payload, { anilistId, episode, resolution = null, seasonal = {}, app = {}, lastUsed = null, lastSelected = null, checks = {}, now = Date.now() }) {
  if (!isStructuredListPayload(payload)) return null
  const allowAdult = adultAllowed(app)
  if (isListFilePayload(payload)) {
    const prefs = rankPrefsFor({ anilistId, seasonal, app, resolution, lastUsed, lastSelected })
    const { lastUsed: used, lastSelected: selected, excludeHashes: left, userInitiated: byHand, ...settings } = prefs
    const viewer = {
      settings,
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
      view: rankedModalView(ordered, { episode, checks, now, allowAdult }),
      source: 'extension-list',
      rawList: payload
    }
  }
  return {
    status: 'ok',
    view: rankedModalView(payload, { episode, checks, now, allowAdult }),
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
