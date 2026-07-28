/**
 * Pick best Nyaa/NZB candidate for a target.
 * Soft preferred groups: collect all acceptable items, rank once (preferred set → quality → seeders).
 * All Preferred Groups share equal preference; list order does not matter.
 * Never early-stops because ladder[0] already matched.
 */
import { acceptCandidate, groupLadder } from './filters.js'
import { parseReleaseTitle } from '@/modules/anime/anitomyParse.js'
import { getSeasonalSettings } from '../settings.js'
import { resolveReleaseToTarget } from './resolve.js'
import { scoreReleaseQuality } from './releaseQuality.js'
import { totalReleaseScore, preferenceRank, compareReleaseCandidates, aliveRank } from './rankCandidates.js'
import { sortEngineFromSettings } from './sortEngine.js'

/**
 * @typedef {Object} PickAttempt
 * @property {string | null} group
 * @property {string} resolution
 * @property {number} rejected
 * @property {Record<string, number>} reasons
 */

/**
 * @typedef {Object} PickWinner
 * @property {string} releaseGroup
 * @property {string | null} preferredSlot
 * @property {string} resolution
 * @property {number} parsedEpisode
 * @property {number} matchedEpisode
 * @property {string} title
 * @property {string} [hash]
 * @property {'torrent' | 'nzb'} [kind]
 */

/**
 * @typedef {Object} PickExplain
 * @property {(string | null)[]} preferredGroups
 * @property {PickWinner} [winner]
 * @property {PickAttempt[]} attempts
 */

/**
 * Soft resolution check for ranking: try preferred first in preferenceRank,
 * but accept lower tiers when preferred res is missing (via resolutionLadder soft pass).
 * @param {import('./types.js').NyaaItem} item
 * @param {any} parsed
 * @param {string} wantRes
 */
function resolutionOk (item, parsed, wantRes) {
  if (!wantRes) return true
  const got = String(parsed?.videoResolution || item.title || '')
  return got.includes(String(wantRes)) || got.includes(`${wantRes}p`)
}

/**
 * Cheap Wave C gate: stop at the first *alive* acceptable candidate (no rank/sort).
 * Dead-only pools (e.g. SeaDex with 0 seeders) must still allow Nyaa/Sukebei fallback.
 * @param {import('./types.js').NyaaItem[]} items
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} [settings]
 * @param {{ isSeenHash?: (h: string) => boolean, isClaimed?: (id: number, ep: number) => boolean }} [ledger]
 */
export async function hasAcceptableRelease (items, target, settings = getSeasonalSettings(), ledger = {}) {
  const usenetOn = !!(settings.usenet?.enabled)
  const softSettings = {
    ...settings,
    groups: [],
    resolution: ''
  }
  const softTarget = {
    ...target,
    preferredGroup: undefined,
    resolution: ''
  }

  for (const item of items || []) {
    if (item.kind === 'nzb' && !usenetOn) continue
    let parsed
    try {
      parsed = await parseReleaseTitle(item.title)
    } catch {
      continue
    }
    const seadex = !!(item.seadex || item.seadexBest || item.host === 'seadex')
    const resolved = await resolveReleaseToTarget(parsed, target, { seadex, host: item.host })
    if (!resolved.ok) continue
    const kind = item.kind === 'nzb' ? 'nzb' : 'torrent'
    // Wave C should still run when only dead torrents passed soft filters
    if (!aliveRank({ ...item, kind })) continue
    const parsedForFilter = {
      ...parsed,
      episodeNumber: resolved.episode,
      releaseGroup: parsed.releaseGroup || item.releaseGroup || ''
    }
    const verdict = acceptCandidate(item, parsedForFilter, softTarget, softSettings, {
      seenHash: !!(item.infoHash && ledger.isSeenHash?.(item.infoHash)),
      claimedEpisode: !!ledger.isClaimed?.(target.anilistId, target.nextEpisode)
    })
    if (verdict.ok) return true
  }
  return false
}

/**
 * @param {import('./types.js').NyaaItem[]} items
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} [settings]
 * @param {{ isSeenHash?: (h: string) => boolean, isClaimed?: (id: number, ep: number) => boolean, preferDelivery?: 'auto' | 'torrent' | 'usenet' }} [ledger]
 */
export async function pickAcceptableRelease (items, target, settings = getSeasonalSettings(), ledger = {}) {
  /** @type {import('./types.js').GrabEvent[]} */
  const skips = []
  const groups = groupLadder(target, settings)
  const preferredRes = target.resolution || settings.resolution
  /** @type {PickAttempt[]} */
  const attempts = []
  /** @type {Record<string, number>} */
  const reasons = {}
  let rejected = 0

  /** @type {Array<{
   *   item: import('./types.js').NyaaItem,
   *   parsed: any,
   *   resolved: { episode: number },
   *   qualityScore: number,
   *   totalScore: number,
   *   preferenceRank: number,
   *   seeders: number,
   *   trusted: boolean,
   *   seadex?: boolean,
   *   seadexBest?: boolean,
   *   kind: 'torrent' | 'nzb',
   *   host?: string,
   *   resMatch: boolean
   * }>} */
  const accepted = []
  const trustedFirst = settings.trustedFirst !== false
  const preferDelivery = ledger.preferDelivery || settings.usenet?.preferDelivery || 'auto'
  const usenetOn = !!(settings.usenet?.enabled)
  const sortEngine = sortEngineFromSettings(settings)

  // Soft accept: no exclusive group×res hard slots. Blacklist / remake / ep still hard.
  const softSettings = {
    ...settings,
    groups: [],
    resolution: ''
  }
  const softTarget = {
    ...target,
    preferredGroup: undefined,
    resolution: ''
  }

  for (const item of items) {
    // Plan: when Usenet off, ignore NZB candidates for pick/enqueue
    if (item.kind === 'nzb' && !usenetOn) continue

    let parsed
    try {
      parsed = await parseReleaseTitle(item.title)
    } catch {
      rejected++
      reasons.parse_failed = (reasons.parse_failed || 0) + 1
      skips.push({ status: 'skipped', reason: 'parse_failed', title: item.title, updatedAt: Date.now() })
      continue
    }

    const seadex = !!(item.seadex || item.seadexBest || item.host === 'seadex')
    const resolved = await resolveReleaseToTarget(parsed, target, {
      seadex,
      host: item.host
    })
    if (!resolved.ok) {
      rejected++
      reasons[resolved.reason] = (reasons[resolved.reason] || 0) + 1
      skips.push({
        anilistId: target.anilistId,
        episode: target.nextEpisode,
        status: 'skipped',
        reason: resolved.reason,
        title: item.title,
        group: parsed.releaseGroup,
        updatedAt: Date.now()
      })
      continue
    }

    const parsedForFilter = {
      ...parsed,
      episodeNumber: resolved.episode,
      releaseGroup: parsed.releaseGroup || item.releaseGroup || ''
    }
    const verdict = acceptCandidate(item, parsedForFilter, softTarget, softSettings, {
      seenHash: !!(item.infoHash && ledger.isSeenHash?.(item.infoHash)),
      claimedEpisode: !!ledger.isClaimed?.(target.anilistId, target.nextEpisode)
    })

    if (!verdict.ok) {
      rejected++
      reasons[verdict.reason] = (reasons[verdict.reason] || 0) + 1
      skips.push({
        anilistId: target.anilistId,
        episode: target.nextEpisode,
        status: 'skipped',
        reason: verdict.reason,
        title: item.title,
        group: parsedForFilter.releaseGroup,
        hash: item.infoHash,
        displayTitle: target.displayTitle,
        cover: target.cover,
        updatedAt: Date.now()
      })
      continue
    }

    // Soft resolution: prefer ladder matches; still accept others (demoted via preferenceRank).
    const resMatch = resolutionOk(item, parsedForFilter, preferredRes)

    const kind = item.kind === 'nzb' ? 'nzb' : 'torrent'
    const qualityOpts = {
      preferredResolution: preferredRes,
      preferredCodecs: sortEngine.preferredCodecs,
      assumeDefaults: !seadex
    }
    accepted.push({
      item,
      parsed: parsedForFilter,
      resolved,
      qualityScore: scoreReleaseQuality(item.title, parsedForFilter, qualityOpts),
      // NZB has no seeders — do not apply torrent seed-health penalty
      totalScore: totalReleaseScore(item.title, parsedForFilter, {
        ...qualityOpts,
        seeders: kind === 'nzb' ? null : item.seeders
      }),
      preferenceRank: preferenceRank(parsedForFilter, target, settings, item),
      seeders: kind === 'nzb' ? 0 : (item.seeders || 0),
      trusted: !!item.trusted,
      seadex: !!item.seadex,
      seadexBest: !!item.seadexBest,
      kind,
      host: item.host,
      resMatch
    })
  }

  attempts.push({
    group: null,
    resolution: preferredRes || 'any',
    rejected,
    reasons
  })

  if (!accepted.length) {
    const last = skips[skips.length - 1]
    return {
      ok: false,
      reason: last?.reason || /** @type {const} */ ('no_result'),
      skips,
      pick: /** @type {PickExplain} */ ({
        preferredGroups: groups,
        attempts
      })
    }
  }

  // Prefer resolution matches slightly before medium tie-break.
  accepted.sort((a, b) => {
    // Prefer preferred-resolution matches first, then shared rank, then delivery.
    const res = (b.resMatch ? 1 : 0) - (a.resMatch ? 1 : 0)
    if (res) return res
    const cmp = compareReleaseCandidates(a, b, {
      trustedFirst,
      sortEngine,
      settings,
      target
    })
    if (cmp) return cmp
    return compareDelivery(a.kind, b.kind, preferDelivery, a, b)
  })

  const best = accepted[0]
  const { item, parsed, resolved } = best
  const group = String(parsed.releaseGroup || '')
  const slotIdx = groups.findIndex((g) => g && g.toLowerCase() === group.toLowerCase())
  /** @type {PickExplain} */
  const pick = {
    preferredGroups: groups,
    winner: {
      releaseGroup: group,
      preferredSlot: slotIdx >= 0 ? groups[slotIdx] : null,
      resolution: preferredRes || 'any',
      parsedEpisode: Number(parsed.episodeNumber),
      matchedEpisode: Number(resolved.episode),
      title: item.title,
      hash: item.infoHash,
      kind: best.kind
    },
    attempts
  }

  return {
    ok: true,
    item,
    parsed,
    kind: best.kind,
    event: /** @type {import('./types.js').GrabEvent} */ ({
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: 'matched',
      group: parsed.releaseGroup,
      hash: item.infoHash,
      title: item.title,
      link: item.link,
      displayTitle: target.displayTitle,
      cover: target.cover,
      updatedAt: Date.now()
    }),
    skips,
    pick
  }
}

/**
 * Tie-break by delivery preference when ranks are equal.
 * @param {'torrent' | 'nzb'} a
 * @param {'torrent' | 'nzb'} b
 * @param {'auto' | 'torrent' | 'usenet'} prefer
 * @param {{ seeders?: number }} candA
 * @param {{ seeders?: number }} candB
 */
function compareDelivery (a, b, prefer, candA, candB) {
  if (a === b) return 0
  if (prefer === 'usenet') return a === 'nzb' ? -1 : 1
  if (prefer === 'torrent') return a === 'torrent' ? -1 : 1
  // auto: healthy torrent beats nzb; otherwise nzb beats dead torrent
  if (a === 'torrent' && (Number(candA.seeders) || 0) > 0) return -1
  if (b === 'torrent' && (Number(candB.seeders) || 0) > 0) return 1
  return a === 'nzb' ? -1 : 1
}
