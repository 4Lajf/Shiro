/**
 * Resolve a parsed Nyaa release against a GrabTarget (title + episode + relations).
 */
import { releaseMatchesTargetTitles } from './titleNormalize.js'
import { applyTitleOverrides } from './titleOverrides.js'
import { mapEpisode, findSourceMappingTo } from './relations.js'

/**
 * @param {import('./types.js').ParsedRelease} parsed
 * @param {import('./types.js').GrabTarget} target
 * @returns {Promise<{ ok: true, episode: number } | { ok: false, reason: import('./types.js').SkipReason }>}
 */
export async function resolveReleaseToTarget (parsed, target) {
  const rawTitle = parsed.animeTitle || ''
  const overriddenTitle = await applyTitleOverrides(rawTitle, {
    anilistId: target.anilistId,
    releaseGroup: parsed.releaseGroup
  })

  const titles = target.titles || []
  const titleOk =
    releaseMatchesTargetTitles(rawTitle, titles) ||
    releaseMatchesTargetTitles(overriddenTitle, titles)

  if (!titleOk) return { ok: false, reason: 'no_match' }

  let ep = Number(parsed.episodeNumber)
  if (!Number.isFinite(ep)) return { ok: false, reason: 'wrong_episode' }

  // Forward map: continuous numbering on this id
  const mapped = await mapEpisode(target.anilistId, ep)
  if (mapped && mapped.anilistId === target.anilistId) {
    ep = mapped.episode
  }

  // Reverse: release ep might be absolute numbering that maps INTO this target
  if (ep !== Number(target.nextEpisode)) {
    const reverse = await findSourceMappingTo(target.anilistId, target.nextEpisode)
    if (reverse && Number(reverse.sourceEpisode) === ep) {
      ep = target.nextEpisode
    }
  }

  if (ep !== Number(target.nextEpisode)) {
    return { ok: false, reason: 'wrong_episode' }
  }

  return { ok: true, episode: ep }
}
