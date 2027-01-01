import assert from 'node:assert/strict'
import {
  TV_BENCHMARK_VERSION,
  normalizeTvBenchmarkResult,
  evaluateJsFallbackBenchmark,
  shouldAutoEnableTvFriendly,
  resolveRemoteStreamQuality,
  formatTvBenchmarkSummary
} from './tvBenchmarkCore.js'

// 1. Normalization & version guard
assert.equal(normalizeTvBenchmarkResult(null), null)
assert.equal(normalizeTvBenchmarkResult({ ok: false, version: TV_BENCHMARK_VERSION }), null)
assert.equal(normalizeTvBenchmarkResult({ ok: true, version: 999 }), null)

const normSlow = normalizeTvBenchmarkResult({
  ok: true,
  version: TV_BENCHMARK_VERSION,
  isTv: true,
  is64Bit: false,
  drawsStraightToScreen: true,
  hwHevc10Bit: true,
  cpuCores: 4,
  estimatedFps: 14.37,
  elapsedMs: 412,
  recommendTvFriendly: true,
  reason: 'TV software decoding is too slow for 10-bit HD video',
  fingerprint: 'MiTV|30|32|v1'
})
assert.ok(normSlow)
assert.equal(normSlow.effectiveHwHevc10Bit, false, 'drawsStraightToScreen disables effective hardware HEVC 10-bit')
assert.equal(normSlow.estimatedFps, 14.4)
assert.equal(normSlow.tier, 'tv-friendly')
assert.equal(normSlow.recommendTvFriendly, true)

// 2. JS fallback benchmark evaluation
const jsSlowTv = evaluateJsFallbackBenchmark({ isTV: true, cpuCores: 4, estimatedFps: 16, hwHevc10Bit: false, elapsedMs: 360 })
assert.equal(jsSlowTv.recommendTvFriendly, true)
assert.equal(jsSlowTv.source, 'js-fallback')

const jsHwTv = evaluateJsFallbackBenchmark({ isTV: true, cpuCores: 4, estimatedFps: 12, hwHevc10Bit: true, elapsedMs: 250 })
assert.equal(jsHwTv.recommendTvFriendly, false)

const jsFastTv = evaluateJsFallbackBenchmark({ isTV: true, cpuCores: 4, estimatedFps: 48, hwHevc10Bit: false, elapsedMs: 120 })
assert.equal(jsFastTv.recommendTvFriendly, false)

const jsNonTv = evaluateJsFallbackBenchmark({ isTV: false, cpuCores: 2, estimatedFps: 8, hwHevc10Bit: false, elapsedMs: 300 })
assert.equal(jsNonTv.recommendTvFriendly, false)

// 3. Auto-enable policy respects user overrides unless forceApply is set
assert.equal(shouldAutoEnableTvFriendly({ isTV: true, currentQuality: 'auto', benchmarkResult: normSlow }), true)
assert.equal(shouldAutoEnableTvFriendly({ isTV: true, currentQuality: '', benchmarkResult: normSlow }), true)
assert.equal(shouldAutoEnableTvFriendly({ isTV: true, currentQuality: 'original', benchmarkResult: normSlow }), false)
assert.equal(shouldAutoEnableTvFriendly({ isTV: true, currentQuality: '720p', benchmarkResult: normSlow }), false)
assert.equal(shouldAutoEnableTvFriendly({ isTV: true, currentQuality: 'tv-compat', benchmarkResult: normSlow }), false)
assert.equal(shouldAutoEnableTvFriendly({ isTV: true, currentQuality: 'original', benchmarkResult: normSlow, forceApply: true }), true)
assert.equal(shouldAutoEnableTvFriendly({ isTV: false, currentQuality: 'auto', benchmarkResult: normSlow }), false)
assert.equal(shouldAutoEnableTvFriendly({ isTV: true, currentQuality: 'auto', benchmarkResult: jsFastTv }), false)

// 4. Stream quality resolution across TV, Phone, and host transcode capabilities
assert.equal(
  resolveRemoteStreamQuality({ prefQuality: 'auto', hostCanTranscode: true, meteredCellular: false, isTV: true, benchmarkResult: normSlow }),
  'tv-compat',
  'auto on slow TV with transcode-capable PC chooses tv-compat'
)
assert.equal(
  resolveRemoteStreamQuality({ prefQuality: 'original', hostCanTranscode: true, meteredCellular: false, isTV: true, benchmarkResult: normSlow }),
  'original',
  'explicit original override is respected even on slow TV'
)
assert.equal(
  resolveRemoteStreamQuality({ prefQuality: 'tv-compat', hostCanTranscode: true, meteredCellular: false, isTV: true, benchmarkResult: jsFastTv }),
  'tv-compat',
  'explicit tv-compat choice is respected even on fast TV'
)
assert.equal(
  resolveRemoteStreamQuality({ prefQuality: 'auto', hostCanTranscode: false, meteredCellular: false, isTV: true, benchmarkResult: normSlow }),
  'original',
  'falls back to original when host cannot transcode'
)
assert.equal(
  resolveRemoteStreamQuality({ prefQuality: 'auto', hostCanTranscode: true, meteredCellular: true, isTV: false, benchmarkResult: null }),
  '720p',
  'metered cellular on phone still chooses 720p'
)
assert.equal(
  resolveRemoteStreamQuality({ prefQuality: 'auto', hostCanTranscode: true, meteredCellular: false, isTV: true, benchmarkResult: jsFastTv }),
  'original',
  'fast TV keeps original direct play'
)

// 5. Plain viewer-friendly summaries (zero em dashes per R12)
for (const r of [normSlow, jsFastTv, { ...normSlow, source: 'runtime-stutter' }]) {
  const s = formatTvBenchmarkSummary(r)
  assert.ok(s.length > 0)
  assert.equal(s.includes('\u2014'), false)
}

console.log('tvBenchmark selftest: ok')
