/**
 * Season-relative vs absolute / offset episode numbers for Nyaa AutoGrab.
 */
import { installmentNumberFromTitles } from './titleNormalize.js'

/**
 * @typedef {'seasonal' | 'absolute' | 'offset'} EpisodeNumbering
 */

/**
 * @typedef {Object} PerShowEpisodeRules
 * @property {EpisodeNumbering} [episodeNumbering]
 * @property {number} [episodeOffset]
 */

/**
 * Absolute episode for a season-relative ep from ani.zip mappings.
 * @param {any} mappings
 * @param {number} seasonEpisode
 * @returns {number | null}
 */
export function absoluteFromMappings (mappings, seasonEpisode) {
  const ep = Number(seasonEpisode)
  if (!Number.isFinite(ep) || ep < 1) return null
  const row = mappings?.episodes?.[ep] ?? mappings?.episodes?.[String(ep)]
  const abs = Number(row?.absoluteEpisodeNumber)
  return Number.isFinite(abs) && abs > 0 ? abs : null
}

/**
 * Absolute / installment index for search + resolve.
 *
 * For TV / multi-ep entries, ani.zip absolute wins.
 *
 * For MOVIE / single-entry works, title installment (`Towa no Quon 3`, `Chapter 3`)
 * is authoritative. ani.zip often stamps a franchise-absolute that is not an
 * installment index (`Whisper of the Heart` → 10) — using that engages the
 * Movie-N gate and refuses every unlabeled Nyaa rip of a standalone film.
 *
 * @param {{
 *   mappings?: any,
 *   episode?: number,
 *   titles?: string[],
 *   format?: string,
 *   episodes?: number | null
 * }} opts
 * @returns {number | null}
 */
export function resolveAbsoluteEpisodeForTarget (opts = {}) {
  const {
    mappings = null,
    episode = 1,
    titles = [],
    format = '',
    episodes = null
  } = opts
  const fmt = String(format || '').toUpperCase()
  const epCount = Number(episodes)
  const isMovieLike = epCount <= 1 || fmt === 'MOVIE'
  const fromMap = absoluteFromMappings(mappings, episode)
  if (!isMovieLike) {
    // Multi-ep OVA/ONA: ani.zip franchise absolutes (3x3 Eyes Seima Densetsu → 5)
    // are not season-relative and poison the installment / wrong_episode gates.
    if (
      fromMap != null &&
      Number.isFinite(epCount) &&
      epCount > 1 &&
      fromMap > epCount &&
      (fmt === 'OVA' || fmt === 'ONA' || fmt === 'SPECIAL')
    ) {
      return null
    }
    return fromMap
  }

  const fromTitle = installmentNumberFromTitles(titles || [])
  if (fromTitle != null) return fromTitle
  if (fromMap != null && fromMap > 1) return null
  return fromMap
}

/**
 * Episode number used by the mapped TV season (often 13 for a cour whose AniList
 * entry restarts at 1).
 * @param {any} mappings
 * @param {number} seasonEpisode
 * @returns {number | null}
 */
export function mappedEpisodeFromMappings (mappings, seasonEpisode) {
  const ep = Number(seasonEpisode)
  if (!Number.isFinite(ep) || ep < 1) return null
  const row = mappings?.episodes?.[ep] ?? mappings?.episodes?.[String(ep)]
  const mapped = Number(row?.episodeNumber)
  return Number.isFinite(mapped) && mapped > 0 ? mapped : null
}

/**
 * Season number hint from mappings for a season-relative episode, or null.
 * Prefers the requested episode's seasonNumber (Part 2 / cour media often restart
 * at ep 1 with season 2) before falling back to episode 1.
 * @param {any} mappings
 * @param {number} [episode]
 * @returns {number | null}
 */
export function seasonHintFromMappings (mappings, episode) {
  const ep = Number(episode)
  if (Number.isFinite(ep) && ep > 0) {
    const row = mappings?.episodes?.[ep] ?? mappings?.episodes?.[String(ep)]
    const n = Number(row?.seasonNumber)
    if (Number.isFinite(n) && n > 0) return n
  }
  const row1 = mappings?.episodes?.[1] ?? mappings?.episodes?.['1']
  const n1 = Number(row1?.seasonNumber)
  return Number.isFinite(n1) && n1 > 0 ? n1 : null
}

/**
 * Episodes that may appear in Nyaa titles / search for this grab.
 * @param {{
 *   nextEpisode: number,
 *   mappedEpisode?: number | null,
 *   absoluteEpisode?: number | null,
 *   episodeNumbering?: EpisodeNumbering,
 *   episodeOffset?: number
 * }} target
 * @returns {number[]}
 */
export function allowedSearchEpisodes (target) {
  const season = Number(target.nextEpisode)
  if (!Number.isFinite(season) || season < 1) return []

  const abs = Number(target.absoluteEpisode)
  const hasAbs = Number.isFinite(abs) && abs > 0
  const mapped = Number(target.mappedEpisode)
  const hasMapped = Number.isFinite(mapped) && mapped > 0
  const numbering = target.episodeNumbering
  const offset = Number(target.episodeOffset)

  /** @type {number[]} */
  const out = []
  const push = (n) => {
    const v = Number(n)
    if (!Number.isFinite(v) || v < 1) return
    if (!out.includes(v)) out.push(v)
  }

  if (numbering === 'absolute') {
    if (hasAbs) push(abs)
    else push(season)
    return out
  }

  if (numbering === 'offset') {
    if (Number.isFinite(offset)) push(season + offset)
    else push(season)
    return out
  }

  // Default / seasonal: try season ep, and absolute when it differs
  push(season)
  if (hasMapped && mapped !== season) push(mapped)
  if (hasAbs && abs !== season) push(abs)
  return out
}

/**
 * Prefer which ep number to put first in Nyaa queries.
 * @param {{
 *   nextEpisode: number,
 *   absoluteEpisode?: number | null,
 *   episodeNumbering?: EpisodeNumbering,
 *   episodeOffset?: number
 * }} target
 * @returns {number}
 */
export function preferredSearchEpisode (target) {
  const allowed = allowedSearchEpisodes(target)
  if (!allowed.length) return Number(target.nextEpisode) || 1
  if (target.episodeNumbering === 'absolute' || target.episodeNumbering === 'offset') {
    return allowed[0]
  }
  // Default: seasonal first (fansub S2 packs use 01/02). Absolute stays in allowedSearchEpisodes as fallback.
  return allowed[0]
}

/**
 * Infer numbering from a parsed Nyaa episode vs season ep (+ optional ani.zip absolute).
 * @param {{ seasonEpisode: number, parsedEpisode: number, absoluteEpisode?: number | null }} opts
 * @returns {{ episodeNumbering: EpisodeNumbering, episodeOffset?: number }}
 */
export function inferEpisodeMapping ({ seasonEpisode, parsedEpisode, absoluteEpisode = null }) {
  const season = Number(seasonEpisode)
  const parsed = Number(parsedEpisode)
  const abs = absoluteEpisode != null ? Number(absoluteEpisode) : NaN

  if (!Number.isFinite(season) || !Number.isFinite(parsed)) {
    return { episodeNumbering: 'seasonal' }
  }
  if (parsed === season) {
    return { episodeNumbering: 'seasonal' }
  }
  if (Number.isFinite(abs) && abs > 0 && parsed === abs) {
    return { episodeNumbering: 'absolute' }
  }
  return {
    episodeNumbering: 'offset',
    episodeOffset: parsed - season
  }
}

/**
 * Apply taught / ephemeral mapping onto a target for search + accept.
 * @param {import('./types.js').GrabTarget} target
 * @param {PerShowEpisodeRules & { titleStem?: string, preferredGroup?: string }} rules
 * @returns {import('./types.js').GrabTarget}
 */
export function applyEpisodeRules (target, rules = {}) {
  /** @type {import('./types.js').GrabTarget} */
  const next = { ...target }
  if (rules.episodeNumbering) next.episodeNumbering = rules.episodeNumbering
  if (rules.episodeOffset != null && Number.isFinite(Number(rules.episodeOffset))) {
    next.episodeOffset = Number(rules.episodeOffset)
  }
  if (rules.preferredGroup) next.preferredGroup = String(rules.preferredGroup).trim()
  if (rules.titleStem) {
    const stem = String(rules.titleStem).trim()
    if (stem) {
      next.titles = [...new Set([stem, ...(next.titles || [])])]
      const seasonNum = Number(next.seasonHint)
      // Prefer season-tagged search stem when we already know this is a sequel.
      const searchStem = Number.isFinite(seasonNum) && seasonNum > 1 && !/\bs\d+\b/i.test(stem)
        ? `${stem} S${seasonNum}`
        : stem
      next.searchQueries = [...new Set([searchStem, ...(next.searchQueries || [])])]
    }
  }
  return next
}

/**
 * Normalize per-show episode fields when reading/writing settings.
 * @param {any} cfg
 * @returns {PerShowEpisodeRules}
 */
export function pickEpisodeRules (cfg) {
  /** @type {PerShowEpisodeRules} */
  const out = {}
  const n = cfg?.episodeNumbering
  if (n === 'seasonal' || n === 'absolute' || n === 'offset') out.episodeNumbering = n
  const off = Number(cfg?.episodeOffset)
  if (Number.isFinite(off)) out.episodeOffset = off
  return out
}
