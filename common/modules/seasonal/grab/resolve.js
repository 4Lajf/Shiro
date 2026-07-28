/**
 * Resolve a parsed Nyaa release against a GrabTarget (title + episode + relations).
 */
import { releaseMatchesTargetTitles, releaseSeasonFromTitle, partSplitNumber } from './titleNormalize.js'
import { mapEpisode, findSourceMappingTo } from './relations.js'
import { allowedSearchEpisodes } from './episodeMapping.js'
import { parseEpisodeField, episodeFieldCoversTarget, seadexAllowsMissingEpisode } from './episodeField.js'

export { parseEpisodeField, episodeFieldCoversTarget, seadexAllowsMissingEpisode } from './episodeField.js'

/**
 * @param {import('./types.js').GrabTarget} target
 * @returns {number | null}
 */
function targetPartHint (target) {
  const blob = [
    target.title,
    target.english,
    target.displayTitle,
    ...(target.titles || []),
    ...(target.searchQueries || [])
  ]
    .filter(Boolean)
    .join(' ')
  return partSplitNumber(blob)
}

/**
 * @param {import('./types.js').ParsedRelease} parsed
 * @param {import('./types.js').GrabTarget} target
 * @param {{ seadex?: boolean, host?: string }} [opts]
 * @returns {Promise<{ ok: true, episode: number } | { ok: false, reason: import('./types.js').SkipReason }>}
 */
export async function resolveReleaseToTarget (parsed, target, opts = {}) {
  const seadex = !!(opts.seadex || opts.host === 'seadex')
  const rawTitle = parsed.animeTitle || ''
  const fileName = parsed.raw?.file_name || parsed.fileName || ''
  const wantPart = targetPartHint(target)

  const titles = target.titles || []
  const matchOpts = { seasonHint: target.seasonHint, partHint: wantPart || undefined }
  const titleOk =
    releaseMatchesTargetTitles(rawTitle, titles, matchOpts) ||
    (fileName && releaseMatchesTargetTitles(fileName, titles, matchOpts))

  // SeaDex rows are already keyed by AniList id — allow missing/weak title parse.
  if (!titleOk && !seadex) return { ok: false, reason: 'no_match' }

  // When the release declares a season, it must match the target (default S1).
  // Prevents "Dr. Stone S4 - 01" from satisfying season-1 Dr. STONE.
  const parsedSeason = Number(parsed.animeSeason || parsed.raw?.anime_season)
  const releaseSeason = Number.isFinite(parsedSeason) && parsedSeason > 0
    ? parsedSeason
    : releaseSeasonFromTitle(fileName || rawTitle)
  const wantSeason = Number(target.seasonHint)
  const want = Number.isFinite(wantSeason) && wantSeason > 0 ? wantSeason : 1
  if (Number.isFinite(releaseSeason) && releaseSeason > 0 && releaseSeason !== want) {
    return { ok: false, reason: 'wrong_episode' }
  }

  // Cour 2+ (New World Part 2): unmarked "New World - 01" / "S3 - 01" are prior cour.
  // Require Part/Cour N on the release, or an absolute continuous ep (not seasonal 1).
  if (wantPart != null && wantPart > 1 && !seadex) {
    const releasePart = partSplitNumber(fileName || rawTitle)
    if (releasePart != null && releasePart !== wantPart) {
      return { ok: false, reason: 'no_match' }
    }
    if (releasePart == null) {
      const seasonEp = Number(target.nextEpisode)
      const epField = parseEpisodeField(parsed.episodeNumber)
      const abs = Number(target.absoluteEpisode)
      const epNum = epField.single
      const coversAbs =
        Number.isFinite(abs) &&
        abs > 0 &&
        ((Number.isFinite(epNum) && epNum === abs) ||
          (epField.lo != null &&
            epField.hi != null &&
            abs >= epField.lo &&
            abs <= epField.hi))
      const coversSeasonRestart =
        Number.isFinite(seasonEp) &&
        ((Number.isFinite(epNum) && epNum === seasonEp) ||
          (epField.lo != null &&
            epField.hi != null &&
            seasonEp >= epField.lo &&
            seasonEp <= epField.hi))
      // S3 - 01 / bare arc - 01 without Part/Cour → prior cour, not Part 2 ep 1
      if (coversSeasonRestart && !coversAbs) {
        return { ok: false, reason: 'wrong_episode' }
      }
    }
  }

  const seasonEp = Number(target.nextEpisode)
  const allowed = allowedSearchEpisodes(target)
  const epField = parseEpisodeField(parsed.episodeNumber)

  // SeaDex batch / show-level torrents often omit a single episode token.
  if (seadexAllowsMissingEpisode(epField, { seadex, seasonEp })) {
    return { ok: true, episode: seasonEp }
  }

  if (epField.single == null && epField.lo == null) {
    return { ok: false, reason: 'wrong_episode' }
  }

  let ep = epField.single
  if (ep != null) {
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

    if (ep === seasonEp || allowed.includes(ep)) {
      return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : ep }
    }
    return { ok: false, reason: 'wrong_episode' }
  }

  // Episode range (batch): accept if target ep falls inside
  if (episodeFieldCoversTarget(seasonEp, allowed, epField)) {
    return { ok: true, episode: Number.isFinite(seasonEp) ? seasonEp : (epField.lo || 0) }
  }

  return { ok: false, reason: 'wrong_episode' }
}
