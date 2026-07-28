/**
 * Editable torrent sort engine — simple (reorder) and advanced (weights) edit the same score.
 * Both modes use weighted scoring. Simple mode is a friendlier UI that rewrites weights from order.
 *
 * Hard gates before the weighted score:
 *   - Alive (has seeders / playable)
 *   - Same fansub: higher release version (v2/v3) always above older revisions
 * Soft in the weighted score:
 *   - Mild version + freshness (newer upload) — version step > freshness so fixed
 *     releases beat late re-uploads of older sources; other groups' better v1 can still win
 * Soft/implicit at the end:
 *   - Higher version → newer date → raw seeder count
 */
import { groupLadder } from './filters.js'
import {
  scoreReleaseQuality,
  scoreSeedHealth,
  detectCodec,
  detectAudio,
  detectResolution,
  detectReleaseVersion,
  buildQualityBreakdown,
  matchesPreferredResolution
} from './releaseQuality.js'

/** @typedef {'alive' | 'seadex' | 'trusted' | 'group' | 'codec' | 'audio'} SortFactor */

/**
 * Editable simple-mode order.
 * Implicit (not listed): preferred resolution, Blu-ray-over-WEB, seeder tiebreak.
 * Blu-ray / Remux always rank above WEB; WEB-DL ranks above WEBRip inside the score.
 */
export const DEFAULT_SIMPLE_ORDER = /** @type {SortFactor[]} */ ([
  'alive',
  'seadex',
  'trusted',
  'group',
  'codec',
  'audio'
])

/** Dropped from the simple list — applied automatically */
const LEGACY_FACTORS = /** @type {const} */ (['resolution', 'seeders', 'source', 'disc', 'web'])

export const SORT_FACTOR_LABELS = {
  alive: 'Has seeders / playable',
  seadex: 'SeaDex curated',
  trusted: 'Trusted uploader',
  group: 'Preferred fansub group',
  codec: 'Video codec',
  audio: 'Audio codec'
}

/** Template weights applied (scaled) when rebuilding from simple order. */
export const SIMPLE_FACTOR_WEIGHT_TEMPLATE = {
  alive: { deadPenalty: -150 },
  seadex: { seadexBest: 200, seadex: 120 },
  trusted: { trusted: 60 },
  group: { groupHit: 80 },
  codec: { codec: 40 },
  audio: { audio: 15 }
}

/** Advanced weights shown in settings (resolution / disc-vs-web / seeders are implicit). */
export const EDITABLE_ADVANCED_WEIGHTS = /** @type {const} */ ([
  'seadexBest',
  'seadex',
  'trusted',
  'groupHit',
  'groupMiss',
  'source',
  'codec',
  'audio',
  'deadPenalty'
])

export const ADVANCED_WEIGHT_HELP = {
  seadexBest: 'Boost for SeaDex “best” picks',
  seadex: 'Boost for any SeaDex-curated release',
  trusted: 'Boost for Nyaa trusted uploaders',
  groupHit: 'Boost when the fansub is in your preferred list',
  groupMiss: 'Score when the fansub is not preferred (usually 0)',
  source: 'Within WEB: WEB-DL (untouched) above WEBRip. Blu-ray always ranks above WEB.',
  codec: 'How strongly preferred video codecs matter',
  audio: 'How strongly audio quality matters',
  deadPenalty: 'Penalty when a torrent has no seeders'
}

/** @type {Record<string, number>} */
export const DEFAULT_ADVANCED_WEIGHTS = {
  seadexBest: 200,
  seadex: 120,
  trusted: 60,
  groupHit: 80,
  groupMiss: 0,
  codec: 40,
  /** Implicit — preferred resolution match (must outrank SeaDex best + encode) */
  resolution: 320,
  /** WEB-family weight (WEB-DL > WEBRip). Disc is a hard gate above WEB. */
  source: 20,
  /** Kept for migration / internal disc nuance among Remux vs BD */
  disc: 32,
  web: 16,
  audio: 15,
  seeders: 12,
  deadPenalty: -150,
  /**
   * Per revision above v1 (v2=+N, v3=+2N). Mild — must not beat codec/source gaps,
   * but should beat freshness / seeder noise so fixed releases win.
   */
  version: 8,
  /** Cap for newer-upload soft boost (weaker than one version step). */
  freshness: 5
}

/** Preferred codec order (best first). More efficient codecs → smaller files at the same quality. */
export const DEFAULT_CODEC_ORDER = ['av1', 'hevc', 'avc', 'mpeg']

/** @param {{ seeders?: number, source?: { managed?: boolean }, managed?: boolean, kind?: 'torrent' | 'nzb', host?: string }} r */
export function aliveRank (r) {
  if (r?.source?.managed || r?.managed) return 1
  if (r?.kind === 'nzb') return 1
  if (r?.host === 'amenzb' || r?.host === 'aninzb') return 1
  return (Number(r?.seeders) || 0) > 0 ? 1 : 0
}

/** @param {{ seadexBest?: boolean, seadex?: boolean }} r */
export function seadexRank (r) {
  if (r?.seadexBest) return 2
  if (r?.seadex) return 1
  return 0
}

/**
 * Rebuild editable weights from simple priority order (top = strongest).
 * Keeps implicit resolution / seeders / groupMiss from previous or defaults.
 * @param {SortFactor[]} order
 * @param {Record<string, number>} [prev]
 * @returns {Record<string, number>}
 */
export function weightsFromSimpleOrder (order, prev = {}) {
  const weights = {
    ...DEFAULT_ADVANCED_WEIGHTS,
    ...prev,
    resolution: prev.resolution ?? DEFAULT_ADVANCED_WEIGHTS.resolution,
    seeders: prev.seeders ?? DEFAULT_ADVANCED_WEIGHTS.seeders,
    groupMiss: prev.groupMiss ?? DEFAULT_ADVANCED_WEIGHTS.groupMiss
  }

  const factors = (Array.isArray(order) ? order : DEFAULT_SIMPLE_ORDER)
    .filter((f) => SIMPLE_FACTOR_WEIGHT_TEMPLATE[f])
  const n = Math.max(1, factors.length)

  for (let i = 0; i < factors.length; i++) {
    // Top ≈ 100% of template, bottom ≈ 40%
    const t = (n - i) / n
    const scale = 0.4 + 0.6 * t
    const template = SIMPLE_FACTOR_WEIGHT_TEMPLATE[factors[i]]
    for (const [key, base] of Object.entries(template)) {
      weights[key] = Math.round(Number(base) * scale)
    }
  }
  return weights
}

/**
 * @returns {import('../types.js').SortEngineSettings}
 */
export function defaultSortEngine () {
  const simpleOrder = [...DEFAULT_SIMPLE_ORDER]
  return {
    mode: 'simple',
    simpleOrder,
    preferredCodecs: [...DEFAULT_CODEC_ORDER],
    weights: weightsFromSimpleOrder(simpleOrder, { ...DEFAULT_ADVANCED_WEIGHTS })
  }
}

/**
 * @param {string[]} order
 * @returns {SortFactor[]}
 */
function normalizeSimpleOrder (order) {
  /** @type {SortFactor[]} */
  const out = []
  for (const raw of order || []) {
    if (LEGACY_FACTORS.includes(/** @type {typeof LEGACY_FACTORS[number]} */ (raw))) continue
    if (DEFAULT_SIMPLE_ORDER.includes(/** @type {SortFactor} */ (raw)) && !out.includes(/** @type {SortFactor} */ (raw))) {
      out.push(/** @type {SortFactor} */ (raw))
    }
  }
  for (const k of DEFAULT_SIMPLE_ORDER) {
    if (!out.includes(k)) out.push(k)
  }
  return out
}

/**
 * @param {import('../types.js').SortEngineSettings | null | undefined} raw
 * @returns {import('../types.js').SortEngineSettings}
 */
export function normalizeSortEngine (raw) {
  const base = defaultSortEngine()
  if (!raw || typeof raw !== 'object') return base
  const mode = raw.mode === 'advanced' ? 'advanced' : 'simple'
  const simpleOrder = normalizeSimpleOrder(Array.isArray(raw.simpleOrder) ? raw.simpleOrder : base.simpleOrder)
  const codecs = Array.isArray(raw.preferredCodecs) && raw.preferredCodecs.length
    ? raw.preferredCodecs.map(String)
    : base.preferredCodecs

  let weights = { ...base.weights, ...(raw.weights && typeof raw.weights === 'object' ? raw.weights : {}) }
  // Migrate split disc/web UI weights back to a single source knob when missing
  if (weights.source == null && (weights.disc != null || weights.web != null)) {
    weights.source = Math.round(((Number(weights.disc) || 0) + (Number(weights.web) || 0)) / 2) || DEFAULT_ADVANCED_WEIGHTS.source
  }
  if (weights.source == null) weights.source = DEFAULT_ADVANCED_WEIGHTS.source
  // Keep internal disc/web scales derived from source for scoring nuance
  weights.disc = Math.round(Number(weights.source) * 1.6)
  weights.web = Number(weights.source)

  // Simple mode keeps weights in sync with order (same scoring as advanced)
  if (mode === 'simple') {
    weights = weightsFromSimpleOrder(simpleOrder, weights)
    weights.source = weights.source ?? DEFAULT_ADVANCED_WEIGHTS.source
    weights.disc = Math.round(Number(weights.source) * 1.6)
    weights.web = Number(weights.source)
  }

  return { mode, simpleOrder, preferredCodecs: codecs, weights }
}

/**
 * @param {import('../types.js').SeasonalSettings | null | undefined} settings
 */
export function sortEngineFromSettings (settings) {
  return normalizeSortEngine(settings?.sortEngine)
}

/**
 * @param {any} a
 * @param {any} b
 * @param {{
 *   trustedFirst?: boolean,
 *   sortEngine?: import('../types.js').SortEngineSettings | null,
 *   settings?: import('../types.js').SeasonalSettings | null,
 *   target?: import('./types.js').GrabTarget | null
 * }} [opts]
 */
export function compareWithSortEngine (a, b, opts = {}) {
  const engine = normalizeSortEngine(opts.sortEngine)
  const scoreOpts = { ...opts, sortEngine: engine }

  // Playable / seeded first — then the same Sum shown in CTRL+ALT
  const alive = aliveRank(b) - aliveRank(a)
  if (alive) return alive

  // Same fansub: always prefer the highest revision (v2/v3 supersedes v1)
  const ga = releaseGroupKey(a)
  const gb = releaseGroupKey(b)
  if (ga && gb && ga === gb) {
    const va = detectReleaseVersion(a.title, a.parseObject)
    const vb = detectReleaseVersion(b.title, b.parseObject)
    if (va !== vb) return vb - va
  }

  const sa = computeRankScore(a, scoreOpts)
  const sb = computeRankScore(b, scoreOpts)
  if (sb !== sa) return sb - sa

  // Cross-group / equal score: higher revision, then newer upload (newer source signal)
  const va = detectReleaseVersion(a.title, a.parseObject)
  const vb = detectReleaseVersion(b.title, b.parseObject)
  if (va !== vb) return vb - va

  const dateDelta = releaseDateMs(b) - releaseDateMs(a)
  if (dateDelta) return dateDelta

  return seedersDelta(a, b)
}

/** @param {any} a @param {any} b */
function seedersDelta (a, b) {
  if (a?.kind === 'nzb' || b?.kind === 'nzb') return 0
  return (Number(b.seeders) || 0) - (Number(a.seeders) || 0)
}

/**
 * @param {any} r
 * @returns {string}
 */
function releaseGroupKey (r) {
  const g = String(
    r?.parseObject?.release_group ||
    r?.parseObject?.releaseGroup ||
    r?.releaseGroup ||
    ''
  ).trim().toLowerCase()
  if (!g || g === 'no group' || g === 'nogroup') return ''
  return g
}

/**
 * @param {any} r
 * @returns {number}
 */
function releaseDateMs (r) {
  const raw = r?.date ?? r?.pubDate
  if (raw == null || raw === '') return 0
  const t = new Date(raw).getTime()
  return Number.isFinite(t) ? t : 0
}

/**
 * Soft boost for recently uploaded torrents (proxy for newer source).
 * Capped below one `version` step so v2 still beats a brand-new v1.
 * @param {any} date
 * @param {number} [cap]
 * @returns {number}
 */
export function freshnessPoints (date, cap = DEFAULT_ADVANCED_WEIGHTS.freshness) {
  const max = Math.max(0, Number(cap) || 0)
  if (!max) return 0
  const t = date != null && date !== '' ? new Date(date).getTime() : NaN
  if (!Number.isFinite(t)) return 0
  const ageDays = (Date.now() - t) / 86_400_000
  if (ageDays < 0) return max
  if (ageDays < 14) return max
  if (ageDays < 45) return Math.round(max * 0.6)
  if (ageDays < 120) return Math.round(max * 0.3)
  if (ageDays < 400) return Math.round(max * 0.1)
  return 0
}

/**
 * Rank points for a result — must match formatScoreBreakdown().total.
 * @param {any} result
 * @param {{ sortEngine?: any, settings?: any, target?: any }} [opts]
 * @returns {number}
 */
export function computeRankScore (result, opts = {}) {
  return formatScoreBreakdown(result, opts).total
}

/**
 * Attach axis scores + breakdown for UI / sorting.
 * @param {any} result
 * @param {{ preferredResolution?: string, preferredCodecs?: string[], seadex?: boolean }} [opts]
 */
export function enrichResultScores (result, opts = {}) {
  const assumeDefaults = !opts.seadex && !result.seadex
  const breakdown = buildQualityBreakdown(result.title, result.parseObject, {
    preferredResolution: opts.preferredResolution,
    preferredCodecs: opts.preferredCodecs,
    assumeDefaults
  })
  result._breakdown = breakdown
  result._axis = breakdown
  result._codec = breakdown.codecId || detectCodec(result.title, result.parseObject)
  result._audio = breakdown.audioId || detectAudio(result.title, result.parseObject)
  result.qualityScore = breakdown.total
  result.totalScore = breakdown.total + scoreSeedHealth(result.seeders)
  return result
}

/**
 * Structured score rows for CTRL+ALT hover (mirrors weighted ranking contributions).
 * @param {any} result
 * @param {{ sortEngine?: any, settings?: any, target?: any }} [opts]
 * @returns {{ rows: Array<{ label: string, points: number }>, total: number }}
 */
export function formatScoreBreakdown (result, opts = {}) {
  const engine = normalizeSortEngine(opts.sortEngine)
  const w = engine.weights || DEFAULT_ADVANCED_WEIGHTS
  const preferredRes = opts.target?.resolution || opts.settings?.resolution
  const b = result._breakdown || buildQualityBreakdown(result.title, result.parseObject, {
    preferredResolution: preferredRes,
    preferredCodecs: engine.preferredCodecs,
    assumeDefaults: !result.seadex
  })

  /** @type {Array<{ label: string, points: number }>} */
  const rows = []

  if (!aliveRank(result) && result.kind !== 'nzb') {
    rows.push({ label: 'No seeders', points: Number(w.deadPenalty) || DEFAULT_ADVANCED_WEIGHTS.deadPenalty })
  }
  if (result.seadexBest) {
    rows.push({ label: 'SeaDex best', points: Number(w.seadexBest) || DEFAULT_ADVANCED_WEIGHTS.seadexBest })
  } else if (result.seadex) {
    rows.push({ label: 'SeaDex', points: Number(w.seadex) || DEFAULT_ADVANCED_WEIGHTS.seadex })
  }
  if (result.trusted) {
    rows.push({ label: 'Trusted', points: Number(w.trusted) || DEFAULT_ADVANCED_WEIGHTS.trusted })
  }

  const resLabel = detectResolution(result.title, result.parseObject) || '?'
  if (preferredRes) {
    const match = matchesPreferredResolution(result.title, result.parseObject, preferredRes)
    rows.push({
      label: match ? `Res ${resLabel} ✓` : `Res ${resLabel}`,
      // Non-matching preferred tier scores 0 so list order matches “always prefer my resolution”
      points: match ? (Number(w.resolution) || DEFAULT_ADVANCED_WEIGHTS.resolution) : 0
    })
  } else if (b.resolution) {
    rows.push({ label: `Res ${resLabel}`, points: Math.round((Number(b.resolution) || 0) * ((Number(w.resolution) || DEFAULT_ADVANCED_WEIGHTS.resolution) / 30)) })
  }

  if (result.preferenceRank != null && result.preferenceRank < 40) {
    rows.push({ label: 'Preferred group', points: Number(w.groupHit) || DEFAULT_ADVANCED_WEIGHTS.groupHit })
  }

  if (b.disc) {
    // Strong enough that disc always outranks WEB in the shared score (not a separate hard gate)
    const discPts = Math.round((Number(b.disc) || 0) * ((Number(w.disc) || Number(w.source) * 1.6 || 32) / 20))
    rows.push({
      label: 'Blu-ray / Remux',
      points: discPts + 100
    })
  } else if (b.web) {
    const webLabel = /\bWEB-?DL\b/i.test(String(result.title || '') + ' ' + String(result.parseObject?.file_name || ''))
      ? 'WEB-DL'
      : /\bWEBRIP\b/i.test(String(result.title || '') + ' ' + String(result.parseObject?.file_name || ''))
        ? 'WEBRip'
        : 'WEB'
    rows.push({
      label: webLabel,
      points: Math.round((Number(b.web) || 0) * ((Number(w.source) || Number(w.web) || 20) / 12))
    })
  }

  if (b.codecId) {
    rows.push({
      label: `Codec ${b.codecId.toUpperCase()}${b.codecAssumed ? '*' : ''}`,
      points: Math.round((Number(b.codec) || 0) * ((Number(w.codec) || 40) / 40))
    })
  }
  if (b.audioId) {
    rows.push({
      label: `Audio ${b.audioId.toUpperCase()}${b.audioAssumed ? '*' : ''}`,
      points: Math.round((Number(b.audio) || 0) * ((Number(w.audio) || 15) / 5))
    })
  }
  if (b.bitDepth) {
    rows.push({ label: '10-bit', points: Number(b.bitDepth) || 0 })
  }

  const ver = detectReleaseVersion(result.title, result.parseObject)
  if (ver > 1) {
    const step = Number(w.version) || DEFAULT_ADVANCED_WEIGHTS.version
    rows.push({ label: `v${ver}`, points: (ver - 1) * step })
  }

  const freshCap = Number(w.freshness) || DEFAULT_ADVANCED_WEIGHTS.freshness
  const fresh = freshnessPoints(result.date ?? result.pubDate, freshCap)
  if (fresh) {
    rows.push({ label: 'Newer upload', points: fresh })
  }

  const seeds = Number(result.seeders) || 0
  if (result.kind !== 'nzb') {
    rows.push({ label: `Seeders ${seeds} (tiebreak)`, points: 0 })
  }

  const total = rows.reduce((sum, row) => sum + (Number(row.points) || 0), 0)
  return { rows, total }
}

// Re-export quality helpers used by callers
export { scoreReleaseQuality, scoreSeedHealth, detectReleaseVersion }
