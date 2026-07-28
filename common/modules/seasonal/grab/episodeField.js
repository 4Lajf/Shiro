/**
 * Pure episode-number field helpers (single / range / batch).
 */

/**
 * @param {string | number | Array<string|number> | null | undefined} raw
 * @returns {{ single: number | null, lo: number | null, hi: number | null }}
 */
export function parseEpisodeField (raw) {
  if (raw == null || raw === '') return { single: null, lo: null, hi: null }
  if (Array.isArray(raw)) {
    const nums = raw.map((x) => Number(x)).filter((n) => Number.isFinite(n))
    if (!nums.length) return { single: null, lo: null, hi: null }
    if (nums.length === 1) return { single: nums[0], lo: null, hi: null }
    return { single: null, lo: Math.min(...nums), hi: Math.max(...nums) }
  }
  const s = String(raw).trim()
  const range = /^(\d+(?:\.\d+)?)\s*[-~–]\s*(\d+(?:\.\d+)?)$/.exec(s)
  if (range) {
    const a = Number(range[1])
    const b = Number(range[2])
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return { single: null, lo: Math.min(a, b), hi: Math.max(a, b) }
    }
  }
  const n = Number(s)
  if (Number.isFinite(n)) return { single: n, lo: null, hi: null }
  return { single: null, lo: null, hi: null }
}

/**
 * @param {number} seasonEp
 * @param {number[]} allowed
 * @param {{ single: number | null, lo: number | null, hi: number | null }} parsed
 */
export function episodeFieldCoversTarget (seasonEp, allowed, parsed) {
  if (parsed.lo != null && parsed.hi != null) {
    if (Number.isFinite(seasonEp) && seasonEp >= parsed.lo && seasonEp <= parsed.hi) return true
    return (allowed || []).some((e) => e >= parsed.lo && e <= parsed.hi)
  }
  const ep = parsed.single
  if (!Number.isFinite(ep)) return false
  return ep === seasonEp || (allowed || []).includes(ep)
}

/**
 * SeaDex show/batch rows often omit a single episode token; curated by AniList id.
 * @param {{ single: number | null, lo: number | null, hi: number | null }} epField
 * @param {{ seadex?: boolean, seasonEp?: number }} opts
 */
export function seadexAllowsMissingEpisode (epField, opts = {}) {
  if (epField.single != null || epField.lo != null) return false
  return !!(opts.seadex && Number.isFinite(opts.seasonEp))
}

/**
 * Single-file SeaDex torrents may stand in for ep 1 / movies only when unnumbered
 * (or when the parsed field actually covers the requested episode).
 * Never accept a file that clearly is a different episode (S01E02 for ep 1).
 * @param {{ single: number | null, lo: number | null, hi: number | null }} epField
 * @param {number} episode
 * @param {{ movie?: boolean }} [opts]
 */
export function allowSingleFileEpisodeFallback (epField, episode, opts = {}) {
  if (!(opts.movie || Number(episode) === 1)) return false
  if (epField.single != null) return epField.single === episode
  if (epField.lo != null && epField.hi != null) {
    return episode >= epField.lo && episode <= epField.hi
  }
  return true
}
