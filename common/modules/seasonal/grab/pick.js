/**
 * Pick first Nyaa item that matches target + filters.
 * Tries preferred fansub groups in list order (top = highest priority),
 * then resolution ladder when preferred res yields nothing.
 */
import { acceptCandidate, groupLadder, resolutionLadder } from './filters.js'
import { parseReleaseTitle } from '@/modules/anime/anitomyParse.js'
import { getSeasonalSettings } from '../settings.js'
import { resolveReleaseToTarget } from './resolve.js'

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
 */

/**
 * @typedef {Object} PickExplain
 * @property {(string | null)[]} preferredGroups
 * @property {PickWinner} [winner]
 * @property {PickAttempt[]} attempts
 */

/**
 * @param {import('./types.js').NyaaItem[]} items
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} [settings]
 * @param {{ isSeenHash?: (h: string) => boolean, isClaimed?: (id: number, ep: number) => boolean }} [ledger]
 */
export async function pickAcceptableRelease (items, target, settings = getSeasonalSettings(), ledger = {}) {
  /** @type {import('./types.js').GrabEvent[]} */
  const skips = []
  const groups = groupLadder(target, settings)
  const ladder = resolutionLadder(target.resolution || settings.resolution)
  /** @type {PickAttempt[]} */
  const attempts = []

  // Group priority outer: top of Preferred Groups list wins before falling back.
  for (const group of groups) {
    for (const res of ladder) {
      const tryTarget = {
        ...target,
        resolution: res,
        ...(group ? { preferredGroup: group } : {})
      }
      const trySettings = {
        ...settings,
        resolution: res,
        ...(group ? { groups: [group] } : { groups: [] })
      }

      /** @type {Record<string, number>} */
      const reasons = {}
      let rejected = 0

      for (const item of items) {
        let parsed
        try {
          parsed = await parseReleaseTitle(item.title)
        } catch {
          rejected++
          reasons.parse_failed = (reasons.parse_failed || 0) + 1
          skips.push({ status: 'skipped', reason: 'parse_failed', title: item.title, updatedAt: Date.now() })
          continue
        }

        const resolved = await resolveReleaseToTarget(parsed, tryTarget)
        if (!resolved.ok) {
          rejected++
          reasons[resolved.reason] = (reasons[resolved.reason] || 0) + 1
          skips.push({
            anilistId: tryTarget.anilistId,
            episode: tryTarget.nextEpisode,
            status: 'skipped',
            reason: resolved.reason,
            title: item.title,
            group: parsed.releaseGroup,
            updatedAt: Date.now()
          })
          continue
        }

        const parsedForFilter = { ...parsed, episodeNumber: resolved.episode }
        const verdict = acceptCandidate(item, parsedForFilter, tryTarget, trySettings, {
          seenHash: !!(item.infoHash && ledger.isSeenHash?.(item.infoHash)),
          claimedEpisode: !!ledger.isClaimed?.(tryTarget.anilistId, tryTarget.nextEpisode)
        })

        if (!verdict.ok) {
          rejected++
          reasons[verdict.reason] = (reasons[verdict.reason] || 0) + 1
          skips.push({
            anilistId: tryTarget.anilistId,
            episode: tryTarget.nextEpisode,
            status: 'skipped',
            reason: verdict.reason,
            title: item.title,
            group: parsed.releaseGroup,
            hash: item.infoHash,
            displayTitle: tryTarget.displayTitle,
            cover: tryTarget.cover,
            updatedAt: Date.now()
          })
          continue
        }

        attempts.push({ group, resolution: res || 'any', rejected, reasons })

        /** @type {PickExplain} */
        const pick = {
          preferredGroups: groups,
          winner: {
            releaseGroup: String(parsed.releaseGroup || ''),
            preferredSlot: group,
            resolution: res || 'any',
            parsedEpisode: Number(parsed.episodeNumber),
            matchedEpisode: Number(resolved.episode),
            title: item.title,
            hash: item.infoHash
          },
          attempts
        }

        return {
          ok: true,
          item,
          parsed,
          event: /** @type {import('./types.js').GrabEvent} */ ({
            anilistId: tryTarget.anilistId,
            episode: tryTarget.nextEpisode,
            status: 'matched',
            group: parsed.releaseGroup,
            hash: item.infoHash,
            title: item.title,
            link: item.link,
            displayTitle: tryTarget.displayTitle,
            cover: tryTarget.cover,
            updatedAt: Date.now()
          }),
          skips,
          pick
        }
      }

      attempts.push({ group, resolution: res || 'any', rejected, reasons })
    }
  }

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
