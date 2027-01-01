import { writable } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'
import { MPV } from '@/modules/bridge.js'
import { SUPPORTS } from '@/modules/support.js'
import { settings } from '@/modules/settings.js'
import {
  TV_BENCHMARK_STORAGE_KEY,
  TV_BENCHMARK_NOTIFIED_KEY,
  TV_BENCHMARK_VERSION,
  normalizeTvBenchmarkResult,
  evaluateJsFallbackBenchmark,
  shouldAutoEnableTvFriendly
} from './tvBenchmarkCore.js'

export {
  TV_BENCHMARK_STORAGE_KEY,
  TV_BENCHMARK_VERSION,
  resolveRemoteStreamQuality,
  formatTvBenchmarkSummary
} from './tvBenchmarkCore.js'

function readCachedTvBenchmark () {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(TV_BENCHMARK_STORAGE_KEY)
    if (!raw) return null
    return normalizeTvBenchmarkResult(JSON.parse(raw))
  } catch {
    return null
  }
}

function writeCachedTvBenchmark (result) {
  if (typeof localStorage === 'undefined' || !result) return
  try {
    localStorage.setItem(TV_BENCHMARK_STORAGE_KEY, JSON.stringify(result))
  } catch {}
}

function hasNotifiedFingerprint (fingerprint) {
  if (typeof localStorage === 'undefined' || !fingerprint) return false
  try {
    return localStorage.getItem(TV_BENCHMARK_NOTIFIED_KEY) === fingerprint
  } catch {
    return false
  }
}

function markNotifiedFingerprint (fingerprint) {
  if (typeof localStorage === 'undefined' || !fingerprint) return
  try {
    localStorage.setItem(TV_BENCHMARK_NOTIFIED_KEY, fingerprint)
  } catch {}
}

/**
 * Reactive TV benchmark state used by Settings and playback stream selection.
 * @type {import('simple-store-svelte').Writable<{ status: 'idle' | 'running' | 'done' | 'error', result: ReturnType<typeof normalizeTvBenchmarkResult>, error: string }>}
 */
const initialCached = readCachedTvBenchmark()
export const tvBenchmarkState = writable({
  status: initialCached ? 'done' : 'idle',
  result: initialCached,
  error: ''
})

export function getCachedTvBenchmark () {
  return tvBenchmarkState.value?.result || readCachedTvBenchmark()
}

async function runJsFallbackTvBenchmark () {
  let hwHevc10Bit = false
  try {
    if (typeof navigator !== 'undefined' && navigator.mediaCapabilities?.decodingInfo) {
      const info = await navigator.mediaCapabilities.decodingInfo({
        type: 'file',
        video: {
          contentType: 'video/mp4; codecs="hvc1.2.4.L120.90"',
          width: 1920,
          height: 1080,
          bitrate: 8_000_000,
          framerate: 24
        }
      })
      hwHevc10Bit = Boolean(info?.supported && info?.smooth && info?.powerEfficient)
    }
  } catch {}

  const stride = 64
  const size = stride * stride
  const src = new Uint16Array(size)
  const dst = new Uint8Array(size)
  const tilesPerFrame = Math.floor((1920 * 1080) / size)
  const runFrame = (seed) => {
    let check = seed
    for (let tile = 0; tile < tilesPerFrame; tile++) {
      let v = (tile * 131 + seed * 17) & 0x3ff
      for (let i = 0; i < size; i++) {
        v = (v + 7) & 0x3ff
        src[i] = v
      }
      for (let y = 1; y < stride - 1; y++) {
        const row = y * stride
        for (let x = 1; x < stride - 1; x++) {
          const idx = row + x
          const filt = ((src[idx] * 4 + src[idx - 1] * 2 + src[idx + 1] * 2 + src[idx - stride] + src[idx + stride] + 5) / 10) | 0
          dst[idx] = Math.min(255, Math.max(0, (filt + 2) >> 2))
        }
      }
      check ^= dst[(tile & 63) * stride + 32]
    }
    return check
  }

  runFrame(1)
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
  let frames = 0
  let sink = 0
  while (frames < 6) {
    sink ^= runFrame(frames + 2)
    frames += 1
    const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0
    if (frames >= 2 && elapsed >= 350) break
  }
  void sink
  const elapsedMs = Math.max(1, Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0))
  const estimatedFps = (frames * 1000) / elapsedMs
  const cores = typeof navigator !== 'undefined' ? (Number(navigator.hardwareConcurrency) || 1) : 1
  return evaluateJsFallbackBenchmark({
    isTV: SUPPORTS.isTV,
    cpuCores: cores,
    estimatedFps,
    hwHevc10Bit,
    elapsedMs,
    fingerprint: `js-tv|${cores}|v${TV_BENCHMARK_VERSION}`
  })
}

function applyTvFriendlyIfNeeded (result, { forceApply = false, notify = true } = {}) {
  if (!result) return false
  const curQuality = String(settings.value?.remoteStreamQuality || 'auto').toLowerCase()
  const shouldEnable = shouldAutoEnableTvFriendly({
    isTV: SUPPORTS.isTV || forceApply,
    currentQuality: curQuality,
    benchmarkResult: result,
    forceApply
  })
  if (!shouldEnable) return false
  settings.update((s) => ({ ...s, remoteStreamQuality: 'tv-compat' }))
  const fp = result.fingerprint || `tv|v${TV_BENCHMARK_VERSION}`
  if (notify && (forceApply || !hasNotifiedFingerprint(fp))) {
    markNotifiedFingerprint(fp)
    toast.info('TV-friendly mode enabled', {
      description: 'Streams from your PC will use a lighter format for smoother playback on this TV.'
    })
  }
  return true
}

let inFlightPromise = null

/**
 * Run the automatic TV decode benchmark (cached per TV fingerprint) and automatically
 * enable TV-friendly playback when the TV struggles with 10-bit HD software decoding.
 * @param {{ force?: boolean, applySetting?: boolean, notify?: boolean }} [opts]
 */
export async function runTvBenchmark ({ force = false, applySetting = true, notify = true } = {}) {
  if (!SUPPORTS.isTV && !force) return null

  const cached = getCachedTvBenchmark()
  if (!force && cached) {
    tvBenchmarkState.set({ status: 'done', result: cached, error: '' })
    if (applySetting) applyTvFriendlyIfNeeded(cached, { forceApply: false, notify })
    return cached
  }

  if (inFlightPromise) return inFlightPromise

  inFlightPromise = (async () => {
    tvBenchmarkState.set({ status: 'running', result: cached || null, error: '' })
    try {
      let normalized = null
      if (typeof MPV.runTvBenchmark === 'function') {
        const nativeRes = await MPV.runTvBenchmark().catch(() => null)
        if (nativeRes?.ok) {
          normalized = normalizeTvBenchmarkResult({ ...nativeRes, source: 'native', measuredAt: Date.now() })
        }
      }
      if (!normalized) {
        normalized = await runJsFallbackTvBenchmark()
      }
      if (!normalized) {
        tvBenchmarkState.set({ status: 'error', result: cached || null, error: 'Could not run TV playback test' })
        return null
      }
      writeCachedTvBenchmark(normalized)
      tvBenchmarkState.set({ status: 'done', result: normalized, error: '' })
      if (applySetting) {
        const enabled = applyTvFriendlyIfNeeded(normalized, { forceApply: force, notify })
        if (force && notify && !enabled) {
          if (normalized.recommendTvFriendly) {
            toast.info('TV-friendly mode recommended', {
              description: 'Streams from your PC will stay in TV-friendly mode for smoother playback.'
            })
          } else {
            toast.success('TV playback test complete', {
              description: 'Direct play is supported on this TV.'
            })
          }
        }
      }
      return normalized
    } catch (err) {
      const msg = err?.message || 'TV playback test failed'
      tvBenchmarkState.set({ status: 'error', result: cached || null, error: msg })
      return null
    } finally {
      inFlightPromise = null
    }
  })()

  return inFlightPromise
}

/**
 * Record runtime TV stutter (Hi10P H.264 or sustained dropped frames during playback) so
 * TV-friendly mode stays enabled automatically for subsequent episodes too.
 * @param {string} [reason]
 */
export function recordTvPlaybackStutter (reason = '') {
  if (!SUPPORTS.isTV) return null
  const prev = getCachedTvBenchmark()
  const updated = normalizeTvBenchmarkResult({
    ok: true,
    version: TV_BENCHMARK_VERSION,
    isTv: true,
    is64Bit: prev?.is64Bit || false,
    drawsStraightToScreen: prev?.drawsStraightToScreen || false,
    hwHevc10Bit: prev?.hwHevc10Bit || false,
    effectiveHwHevc10Bit: false,
    cpuCores: prev?.cpuCores || 1,
    estimatedFps: prev?.estimatedFps || 0,
    elapsedMs: prev?.elapsedMs || 0,
    recommendTvFriendly: true,
    tier: 'tv-friendly',
    reason: reason || 'Dropped frames detected on TV',
    fingerprint: prev?.fingerprint || `tv-stutter|v${TV_BENCHMARK_VERSION}`,
    source: 'runtime-stutter',
    measuredAt: Date.now()
  })
  if (updated) {
    writeCachedTvBenchmark(updated)
    tvBenchmarkState.set({ status: 'done', result: updated, error: '' })
    applyTvFriendlyIfNeeded(updated, { forceApply: false, notify: false })
  }
  return updated
}

let bootScheduled = false

/**
 * Start the one-time automatic TV playback benchmark shortly after TV boot so startup
 * rendering and D-pad focus stay immediate.
 */
export function initTvBenchmark () {
  if (!SUPPORTS.isTV || bootScheduled) return
  bootScheduled = true
  const cached = getCachedTvBenchmark()
  if (cached) {
    tvBenchmarkState.set({ status: 'done', result: cached, error: '' })
    applyTvFriendlyIfNeeded(cached, { forceApply: false, notify: true })
    return
  }
  const timer = setTimeout(() => {
    runTvBenchmark({ force: false, applySetting: true, notify: true }).catch(() => {})
  }, 1200)
  timer.unref?.()
}
