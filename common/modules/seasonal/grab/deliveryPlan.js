/**
 * The exact file-selection intent passed from seasonal AutoGrab to the torrent client.
 *
 * Keeping this small transform separate makes the benchmark able to replay the delivery
 * plan without carrying a second, subtly divergent copy of enqueue's episode arithmetic.
 * It says which episode numbers the client is asked to find; the client still resolves
 * those numbers against the torrent's real file list.
 */
import { installmentAbsoluteRange } from './episodeMapping.js'
import { releaseEpisodeSpan } from './titleNormalize.js'
import { extrasKindFromTitles, extrasParentTitles } from './baselineOrSearch.js'
import { wantedEpisodeFileIndexes } from '../../anime/episodeFromName.js'
import { isVideoFilePath } from '../../anime/videoFiles.js'

export const SEASONAL_DELIVERY_PLAN_VERSION = 'seasonal-delivery-plan-v1'

/**
 * Build the file-selection intent for a release selected for a seasonal target.
 *
 * @param {import('./types.js').GrabTarget} target
 * @param {string} releaseTitle
 * @param {{ format?: string | null, resolvedEpisode?: number | null }} [opts]
 * @returns {{ version: string, wantedEpisodes: number[], extrasTarget: boolean, extrasKind: string | null }}
 */
export function seasonalDeliveryPlan (target, releaseTitle, opts = {}) {
  const packRange = installmentAbsoluteRange({
    installment: target?.absoluteEpisode,
    episodesPerInstallment: target?.episodes ?? target?.latestAired,
    span: releaseEpisodeSpan(releaseTitle || ''),
    format: target?.format
  })
  const nextEpisode = Number(target?.nextEpisode)
  const resolvedEpisode = Number(opts?.resolvedEpisode)
  const inRun = packRange && Number.isFinite(nextEpisode)
    ? packRange.lo + Math.max(0, nextEpisode - 1)
    : null
  const wantedEpisodes = inRun != null && inRun <= packRange?.hi
    ? [inRun]
    // The picker already resolved this release against one concrete allowed number. Carry it
    // into delivery rather than selecting every alternative (seasonal 01 + mapped 13) from a
    // mixed pack. This is what keeps a split-cour selection from downloading its sibling too.
    : Number.isFinite(resolvedEpisode) && resolvedEpisode > 0
      ? [resolvedEpisode]
    // `mappedEpisode` is the season-continuous number from ani.zip (a Part 2 entry's
    // episode 1 is often file 13). The resolver already accepts it; omitting it here
    // made a correctly matched release fall through to whole-pack selection at delivery.
    : [target?.nextEpisode, target?.mappedEpisode, target?.absoluteEpisode, target?.tvSlotEpisode]
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0)
  const fmt = String(target?.format || opts?.format || '').toUpperCase()
  const extrasTarget =
    extrasParentTitles(target?.titles || []).length > 0 ||
    fmt === 'OVA' ||
    fmt === 'SPECIAL'
  return {
    version: SEASONAL_DELIVERY_PLAN_VERSION,
    wantedEpisodes: [...new Set(wantedEpisodes)],
    extrasTarget,
    extrasKind: extrasTarget ? extrasKindFromTitles(target?.titles || []) : null
  }
}

/**
 * Replay the torrent worker's selected-video set over an immutable torrent manifest.
 *
 * An empty name match has the same semantics as `WebTorrentClient.selectWantedFiles`: the
 * client selects the whole torrent. The audit records just its video subset (the user-facing
 * delivery surface) plus `wholePackFallback`, so a report cannot mistake that fallback for
 * a clean single-file selection.
 *
 * @param {import('./types.js').GrabTarget} target
 * @param {string} releaseTitle
 * @param {{ files?: Array<{path?: string, name?: string}> } | null | undefined} manifest
 * @param {{ format?: string | null, resolvedEpisode?: number | null }} [opts]
 * @returns {{ deliveryPlan: ReturnType<typeof seasonalDeliveryPlan>, selectedFileIndexes: number[], wholePackFallback: boolean }}
 */
export function seasonalManifestDeliverySelection (target, releaseTitle, manifest, opts = {}) {
  const deliveryPlan = seasonalDeliveryPlan(target, releaseTitle, opts)
  if (!manifest) {
    return { deliveryPlan, selectedFileIndexes: [], wholePackFallback: false }
  }
  const names = (manifest.files || []).map((file) => String(file?.path || file?.name || ''))
  const matches = wantedEpisodeFileIndexes(
    names,
    deliveryPlan.wantedEpisodes,
    deliveryPlan.extrasTarget
      ? { extrasTarget: true, extrasKind: deliveryPlan.extrasKind }
      : undefined
  )
  const videoIndexes = names.flatMap((name, index) => isVideoFilePath(name) ? [index] : [])
  return {
    deliveryPlan,
    selectedFileIndexes: matches.length ? matches : videoIndexes,
    wholePackFallback: matches.length === 0 && deliveryPlan.wantedEpisodes.length > 0 && videoIndexes.length > 1
  }
}
