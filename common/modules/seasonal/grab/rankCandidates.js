/**
 * Shared ranking for Nyaa candidates (modal search + AutoGrab pick).
 * Sort order is driven by Seasonal → Sort Engine (simple reorder or advanced weights).
 *
 * `type: 'best'` marks the same Sort Engine winner as the top list / AutoGrab pick.
 */
import { groupLadder } from './filters.js'
import { scoreReleaseQuality, scoreSeedHealth } from './releaseQuality.js'
import { compareWithSortEngine, sortEngineFromSettings, aliveRank, seadexRank } from './sortEngine.js'

export { aliveRank, seadexRank }

/**
 * Prefer preferred fansub groups / resolution. Lower = better.
 * All Preferred Groups (and per-show preferred) share the same rank — list order does not matter.
 * @param {any} parsed
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} settings
 * @param {{ title?: string, releaseGroup?: string } | null} [item]
 * @returns {number}
 */
export function preferenceRank (parsed, target, settings, item = null) {
  const ladder = groupLadder(target, settings).map((g) => (g == null ? null : String(g).toLowerCase()))
  const group = String(parsed?.releaseGroup || item?.releaseGroup || '').trim().toLowerCase()
  let rank = 50
  if (ladder[0] == null) rank = 10
  else if (ladder.includes(group)) rank = 0
  else rank = 40
  const wantRes = String(target.resolution || settings.resolution || '')
  if (wantRes) {
    const got = String(parsed?.videoResolution || item?.title || '')
    if (!got.includes(wantRes) && !got.includes(`${wantRes}p`)) rank += 5
  }
  return rank
}

/**
 * @param {string} [title]
 * @param {any} [parsed]
 * @param {{ preferredResolution?: string, preferredCodecs?: string[], assumeDefaults?: boolean, seeders?: number | null }} [opts]
 */
export function totalReleaseScore (title, parsed = null, opts = {}) {
  // Seed health is torrent-only; omit seeders (or pass null) for NZB / unknown.
  return scoreReleaseQuality(title, parsed, opts) + scoreSeedHealth(opts.seeders)
}

/**
 * @param {number} [seeders]
 * @returns {{ tier: 'dead' | 'low' | 'ok' | 'good', warn: boolean, label: string | null }}
 */
export function seederTier (seeders) {
  const n = Number(seeders) || 0
  if (n <= 0) return { tier: 'dead', warn: true, label: 'No seeders' }
  if (n <= 3) return { tier: 'low', warn: true, label: 'Low speed' }
  if (n <= 19) return { tier: 'ok', warn: false, label: null }
  return { tier: 'good', warn: false, label: null }
}

/**
 * Full list / AutoGrab / "Best Release" comparison (seed health included in totalScore).
 * @param {CandidateLike} a
 * @param {CandidateLike} b
 * @param {{ trustedFirst?: boolean, sortEngine?: import('../types.js').SortEngineSettings | null, settings?: import('../types.js').SeasonalSettings | null, target?: any }} [opts]
 */
export function compareReleaseCandidates (a, b, opts = {}) {
  const engine = opts.sortEngine || sortEngineFromSettings(opts.settings)
  return compareWithSortEngine(a, b, {
    trustedFirst: opts.trustedFirst,
    sortEngine: engine,
    settings: opts.settings,
    target: opts.target
  })
}

/**
 * @deprecated Use compareReleaseCandidates — Best Release now follows the Sort Engine.
 * @param {CandidateLike} a
 * @param {CandidateLike} b
 * @param {{ trustedFirst?: boolean, sortEngine?: import('../types.js').SortEngineSettings | null, settings?: import('../types.js').SeasonalSettings | null, target?: any }} [opts]
 */
export function comparePreferenceOnly (a, b, opts = {}) {
  return compareReleaseCandidates(a, b, opts)
}

/**
 * @typedef {Object} CandidateLike
 * @property {number} [seeders]
 * @property {boolean} [trusted]
 * @property {boolean} [seadex]
 * @property {boolean} [seadexBest]
 * @property {number} [preferenceRank]
 * @property {number} [qualityScore] codec/source quality only
 * @property {number} [totalScore] quality + seed health
 * @property {{ managed?: boolean }} [source]
 * @property {boolean} [managed]
 * @property {'torrent' | 'nzb'} [kind]
 * @property {string} [host]
 */
