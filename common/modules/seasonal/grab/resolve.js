/**
 * Resolve a parsed Nyaa release against a GrabTarget (title + episode + relations).
 */
import { releaseMatchesTargetTitles } from './titleNormalize.js'
import { applyTitleOverrides } from './titleOverrides.js'
import { mapEpisode, findSourceMappingTo } from './relations.js'
import { allowedSearchEpisodes } from './episodeMapping.js'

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
  const fileName = parsed.raw?.file_name || parsed.fileName || ''

  const titles = target.titles || []
  const titleOk =
    releaseMatchesTargetTitles(rawTitle, titles) ||
    releaseMatchesTargetTitles(overriddenTitle, titles) ||
    (fileName && releaseMatchesTargetTitles(fileName, titles))

  if (!titleOk) return { ok: false, reason: 'no_match' }

  let ep = Number(Array.isArray(parsed.episodeNumber) ? parsed.episodeNumber[0] : parsed.episodeNumber)
  if (!Number.isFinite(ep)) return { ok: false, reason: 'wrong_episode' }

  const seasonEp = Number(target.nextEpisode)
  const allowed = allowedSearchEpisodes(target)

  // Forward map: continuous numbering on this id
  const mapped = await mapEpisode(target.anilistId, ep)
  if (mapped && mapped.anilistId === target.anilistId) {
    ep = mapped.episode
  }

  // Reverse: release ep might be absolute numbering that maps INTO this target
  if (ep !== seasonEp) {
    const reverse = await findSourceMappingTo(target.anilistId, seasonEp)
    if (reverse && Number(reverse.sourceEpisode) === ep) {
      ep = seasonEp
    }
  }

  // Accept season ep, absolute/offset forms from allowedSearchEpisodes, or mapped season ep
  if (ep === seasonEp || allowed.includes(ep)) {
    return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : ep }
  }

  return { ok: false, reason: 'wrong_episode' }
}
