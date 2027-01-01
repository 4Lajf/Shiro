/**
 * Pure TV decode benchmark evaluation, caching helpers, and remote stream quality resolution.
 * Import-free so plain Node selftests cover every decision path deterministically.
 */

export const TV_BENCHMARK_STORAGE_KEY = 'shiro-tv-benchmark-v1'
export const TV_BENCHMARK_NOTIFIED_KEY = 'shiro-tv-benchmark-notified-v1'
export const TV_BENCHMARK_VERSION = 1
export const TV_BENCHMARK_MIN_SW_FPS = 32

const VALID_EXPLICIT_QUALITIES = new Set(['tv-compat', '720p', '480p'])

/**
 * Normalize a raw benchmark result (from native Android MpvPlayer.runTvBenchmark,
 * cached localStorage JSON, or JS fallback probe) into a stable plain object.
 * @param {any} raw
 * @returns {{
 *   ok: boolean,
 *   version: number,
 *   isTv: boolean,
 *   is64Bit: boolean,
 *   drawsStraightToScreen: boolean,
 *   hwHevc10Bit: boolean,
 *   effectiveHwHevc10Bit: boolean,
 *   cpuCores: number,
 *   estimatedFps: number,
 *   elapsedMs: number,
 *   recommendTvFriendly: boolean,
 *   tier: 'fast' | 'tv-friendly',
 *   reason: string,
 *   fingerprint: string,
 *   source: 'native' | 'js-fallback' | 'runtime-stutter',
 *   measuredAt: number
 * } | null}
 */
export function normalizeTvBenchmarkResult (raw) {
  if (!raw || typeof raw !== 'object' || raw.ok !== true) return null
  const version = Number(raw.version) || 0
  if (version !== TV_BENCHMARK_VERSION) return null
  const drawsStraightToScreen = Boolean(raw.drawsStraightToScreen)
  const hwHevc10Bit = Boolean(raw.hwHevc10Bit)
  const effectiveHwHevc10Bit = raw.effectiveHwHevc10Bit != null
    ? Boolean(raw.effectiveHwHevc10Bit)
    : (hwHevc10Bit && !drawsStraightToScreen)
  const rawFps = Number(raw.estimatedFps)
  const estimatedFps = Number.isFinite(rawFps) && rawFps >= 0 ? Math.round(rawFps * 10) / 10 : 0
  const rawElapsed = Number(raw.elapsedMs)
  const elapsedMs = Number.isFinite(rawElapsed) && rawElapsed >= 0 ? Math.round(rawElapsed) : 0
  const rawCores = Number(raw.cpuCores)
  const cpuCores = Number.isFinite(rawCores) && rawCores > 0 ? Math.round(rawCores) : 1
  const recommendTvFriendly = Boolean(raw.recommendTvFriendly)
  const tier = recommendTvFriendly ? 'tv-friendly' : 'fast'
  const rawSource = String(raw.source || 'native')
  const source = rawSource === 'js-fallback' || rawSource === 'runtime-stutter' ? rawSource : 'native'
  const measuredAt = Number.isFinite(Number(raw.measuredAt)) && Number(raw.measuredAt) > 0
    ? Math.round(Number(raw.measuredAt))
    : Date.now()
  return {
    ok: true,
    version: TV_BENCHMARK_VERSION,
    isTv: raw.isTv !== false,
    is64Bit: Boolean(raw.is64Bit),
    drawsStraightToScreen,
    hwHevc10Bit,
    effectiveHwHevc10Bit,
    cpuCores,
    estimatedFps,
    elapsedMs,
    recommendTvFriendly,
    tier,
    reason: String(raw.reason || '').trim(),
    fingerprint: String(raw.fingerprint || '').trim(),
    source,
    measuredAt
  }
}

/**
 * Evaluate a JS/browser fallback TV benchmark (used on non-Android TV environments such as webOS).
 * @param {{ isTV?: boolean, cpuCores?: number, estimatedFps?: number, hwHevc10Bit?: boolean, elapsedMs?: number, fingerprint?: string }} input
 */
export function evaluateJsFallbackBenchmark ({
  isTV = true,
  cpuCores = 1,
  estimatedFps = 0,
  hwHevc10Bit = false,
  elapsedMs = 0,
  fingerprint = ''
} = {}) {
  const safeFps = Number.isFinite(Number(estimatedFps)) && Number(estimatedFps) >= 0 ? Number(estimatedFps) : 0
  const recommendTvFriendly = Boolean(isTV) && !hwHevc10Bit && safeFps < TV_BENCHMARK_MIN_SW_FPS
  const reason = !isTV
    ? 'Direct playback enabled'
    : (hwHevc10Bit
        ? 'Hardware 10-bit HD video decoding supported'
        : (recommendTvFriendly
            ? 'TV lacks fast 10-bit HD video decoding'
            : 'TV decoded 10-bit HD smoothly'))
  return normalizeTvBenchmarkResult({
    ok: true,
    version: TV_BENCHMARK_VERSION,
    isTv: Boolean(isTV),
    is64Bit: false,
    drawsStraightToScreen: false,
    hwHevc10Bit: Boolean(hwHevc10Bit),
    effectiveHwHevc10Bit: Boolean(hwHevc10Bit),
    cpuCores,
    estimatedFps: safeFps,
    elapsedMs,
    recommendTvFriendly,
    tier: recommendTvFriendly ? 'tv-friendly' : 'fast',
    reason,
    fingerprint: fingerprint || `js-tv|v${TV_BENCHMARK_VERSION}`,
    source: 'js-fallback',
    measuredAt: Date.now()
  })
}

/**
 * Decide whether the TV benchmark should automatically switch `settings.remoteStreamQuality`
 * to `'tv-compat'`.
 *
 * Respects explicit user overrides (`'original'`, `'720p'`, `'480p'`) on automatic background runs,
 * and applies automatically whenever quality is still on `'auto'` (or unset) or on an explicit
 * user-triggered re-test (`forceApply: true`).
 *
 * @param {{ isTV?: boolean, currentQuality?: string, benchmarkResult?: ReturnType<typeof normalizeTvBenchmarkResult>, forceApply?: boolean }} input
 * @returns {boolean}
 */
export function shouldAutoEnableTvFriendly ({
  isTV = false,
  currentQuality = 'auto',
  benchmarkResult = null,
  forceApply = false
} = {}) {
  if (!isTV || !benchmarkResult?.recommendTvFriendly) return false
  const q = String(currentQuality || 'auto').toLowerCase()
  if (q === 'tv-compat') return false
  if (forceApply) return true
  return q === 'auto' || q === ''
}

/**
 * Resolve the effective stream quality sent to the Shiro PC Remote Host.
 * @param {{
 *   prefQuality?: string,
 *   hostCanTranscode?: boolean,
 *   meteredCellular?: boolean,
 *   isTV?: boolean,
 *   benchmarkResult?: ReturnType<typeof normalizeTvBenchmarkResult>
 * }} input
 * @returns {'original' | 'tv-compat' | '720p' | '480p'}
 */
export function resolveRemoteStreamQuality ({
  prefQuality = 'auto',
  hostCanTranscode = false,
  meteredCellular = false,
  isTV = false,
  benchmarkResult = null
} = {}) {
  if (!hostCanTranscode) return 'original'
  const pref = String(prefQuality || 'auto').toLowerCase()
  if (VALID_EXPLICIT_QUALITIES.has(pref)) return /** @type {'tv-compat' | '720p' | '480p'} */ (pref)
  if (pref === 'original') return 'original'
  if (isTV && benchmarkResult?.recommendTvFriendly) return 'tv-compat'
  if (meteredCellular) return '720p'
  return 'original'
}

/**
 * Plain, general status summary for the Settings Remote Stream Quality card (R12: zero jargon, zero em dashes).
 * @param {ReturnType<typeof normalizeTvBenchmarkResult>} result
 * @returns {string}
 */
export function formatTvBenchmarkSummary (result) {
  if (!result) return ''
  if (result.recommendTvFriendly) {
    if (result.source === 'runtime-stutter') {
      return 'TV-friendly mode enabled after dropped frames were detected on this TV.'
    }
    return 'TV-friendly mode recommended for smoother playback on this TV.'
  }
  return 'Direct play supported on this TV.'
}
