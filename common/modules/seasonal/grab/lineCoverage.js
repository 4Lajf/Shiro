/**
 * Line coverage: whether a release's group carries the show past the wanted episode, read from the whole search pool.
 *
 * Owner rule "AutoGrab continuity first" (2026-11-01): AutoGrab takes the release that keeps a show's episodes in one line. The
 * group standing (known > named) must not outrank that: measured in the pick-change replay of d637756a, Meitantei Conan's
 * 123-episode Erai-raws pack lost to a lone VARYG S01E01 (VARYG has episode 1 and 1212-1217 only), and Kimengumi, Magi Lumiere
 * S2 and Binan Koukou Haikara lost a group with episodes 1..N to a group with episode 1 alone.
 *
 * A release's run is the number of consecutive episodes, containing the wanted one, that its group's releases in the pool cover
 * (packs by their stated range, singles by their number; any work the search returned, so a sibling season's numbers can only
 * lengthen a run). A no-name release has no group to carry anything: its run is its own span. A film or a one-episode entry has
 * no line, so the rule is inert there.
 *
 * Imports only modules that import nothing from the app, so it loads in the plain-Node selftest.
 */
import { parseEpisodeField } from './episodeField.js'
import { foldGroupName, isNoNameGroup } from './knownGroup.js'
import { isFilmTarget } from './variety.js'

/** Ranges longer than this are not expanded (a malformed `1-99999`). */
const MAX_RANGE = 3000

/**
 * Adds one parsed search row's episodes to its group's set.
 * @param {Map<string, Set<number>>} episodesByGroup
 * @param {any} parsed the release's own parse (`parseReleaseTitle`), before the resolved episode overwrites it
 * @param {any} [item]
 */
export function recordLineEpisodes (episodesByGroup, parsed, item = null) {
  const group = parsed?.releaseGroup || item?.releaseGroup || ''
  if (isNoNameGroup(group)) return
  const key = foldGroupName(group)
  if (!key) return
  const field = parseEpisodeField(parsed?.episodeNumber)
  let set = episodesByGroup.get(key)
  if (!set) episodesByGroup.set(key, (set = new Set()))
  if (field.single != null) set.add(field.single)
  else if (field.lo != null && field.hi != null && field.hi >= field.lo && field.hi - field.lo <= MAX_RANGE) {
    for (let e = field.lo; e <= field.hi; e++) set.add(e)
  }
}

/** A film or a one-episode entry has no line to carry. @param {any} target */
export function lineCoverageApplies (target) {
  if (isFilmTarget(target)) return false
  return Number(target?.episodes) !== 1
}

/**
 * Consecutive episodes in `set` around `episode` (counting `episode` itself).
 * @param {Set<number>} set
 * @param {number} episode
 */
function runAround (set, episode) {
  let run = 1
  for (let e = episode + 1; set.has(e); e++) run++
  for (let e = episode - 1; set.has(e); e--) run++
  return run
}

/**
 * Sets `lineRun` on every accepted candidate (`toRankCandidate` rows): its group's run around the episode it answers. Removes
 * it where the rule does not apply, so the comparator stays inert. A property of the pool, like `markSupersededVersions`.
 * @param {any[]} rows
 * @param {Map<string, Set<number>>} episodesByGroup
 * @param {any} target
 * @returns {any[]} the same array
 */
export function markLineRuns (rows, episodesByGroup, target) {
  const list = Array.isArray(rows) ? rows : []
  const applies = lineCoverageApplies(target)
  for (const r of list) {
    if (!r || typeof r !== 'object') continue
    if (!applies) { delete r.lineRun; continue }
    // A pack carries several episodes even when its name states no range (`Show S02 [1080p]`, `[Batch]`).
    const stated = Math.max(1, Number(r.episodesCovered) || 1)
    const span = stated > 1 || r.item?.isBatch === true ? Math.max(2, stated) : 1
    const group = r.parsed?.releaseGroup || r.parseObject?.release_group || r.releaseGroup || ''
    const episode = Number(r.releaseEpisode ?? target?.nextEpisode)
    if (isNoNameGroup(group) || !Number.isFinite(episode)) { r.lineRun = span; continue }
    const set = new Set(episodesByGroup.get(foldGroupName(group)) || [])
    set.add(episode)
    r.lineRun = Math.max(span, runAround(set, episode))
  }
  return list
}

/**
 * 2 when the release's group carries every episode of an entry whose count is known, 1 when it carries the show past the
 * wanted episode (a run of two or more), 0 when it stands alone, null when unmarked (the rule did not run). The whole entry
 * above a part of it: Binan Koukou Haikara's LoliHouse 01-12 pack lost to ToonsHub's weekly episodes 1-4 on group standing
 * while both read as a line (pick-change replay of 616f411d). Without a known count (an airing show) the tier stays 1 or 0.
 * @param {any} r
 * @param {any} [target]
 * @returns {0 | 1 | 2 | null}
 */
export function lineTier (r, target = null) {
  const run = Number(r?.lineRun)
  if (!Number.isFinite(run) || run <= 0) return null
  const count = Number(target?.episodes)
  if (count > 1 && run >= count) return 2
  return run >= 2 ? 1 : 0
}

/**
 * A release that carries the show first, the whole entry before a part of it; 0 unless both rows are marked.
 * @param {any} a
 * @param {any} b
 * @param {any} [target]
 */
export function compareLineCoverage (a, b, target = null) {
  const ta = lineTier(a, target)
  const tb = lineTier(b, target)
  if (ta == null || tb == null) return 0
  return tb - ta
}
