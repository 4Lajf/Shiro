/**
 * Resolve hook for shiru-node-hooks.mjs (async, loader thread) and shiru-node-hooks-sync.mjs
 * (synchronous, in-thread). Both make the same decisions:
 *
 * `anitomyscript` -> the Node-bootstrapped vendor copy (WASM glue expects require).
 * `@/…`           -> `common/…`, the same alias Vite gives the renderer.
 * `cross-fetch-ponyfill` -> a fetch-only stub, only when SHIRU_BENCHMARK_STUBS=1.
 * `common/modules/networking.js` (by any specifier) -> an always-online stub with no outage
 *                    monitor, only when SHIRU_BENCHMARK_NETWORKING_STUB=1 (benchmark probes).
 */
function redirect (specifier) {
  if (specifier === 'anitomyscript') {
    const url = process.env.SHIRU_ANITOMYSCRIPT_URL
    if (!url) throw new Error('SHIRU_ANITOMYSCRIPT_URL not set — load via shiru-node-hooks.mjs')
    return { shortCircuit: true, url }
  }
  // UI-only modules are resolvable but never exercised by the search tests.
  if (specifier === 'svelte-sonner' || specifier.endsWith('.svelte')) {
    return { shortCircuit: true, url: process.env.SHIRU_UI_STUB }
  }
  // Settings builds IndexedDB-backed stores at import time. Search only reads defaults here.
  if (specifier === '@/modules/settings.js') {
    return { shortCircuit: true, url: process.env.SHIRU_SETTINGS_STUB }
  }
  // Benchmark replay children only (SHIRU_BENCHMARK_STUBS=1): parse-torrent's ponyfill pulls
  // node-fetch and undici into every process for a remote() path the replay never calls.
  if (specifier === 'cross-fetch-ponyfill' && process.env.SHIRU_BENCHMARK_STUBS === '1') {
    const url = process.env.SHIRU_CROSS_FETCH_STUB
    if (!url) throw new Error('SHIRU_CROSS_FETCH_STUB not set — load via shiru-node-hooks.mjs')
    return { shortCircuit: true, url }
  }
  if (specifier.startsWith('@/')) {
    const root = process.env.SHIRU_COMMON_ROOT
    if (!root) throw new Error('SHIRU_COMMON_ROOT not set — load via shiru-node-hooks.mjs')
    return { shortCircuit: true, url: new URL(specifier.slice(2), root).href }
  }
  return null
}

// Bundler-style directory imports (`fast-deep-equal/es6`) need an explicit index in Node.
const indexOf = specifier => `${specifier.replace(/\/$/, '')}/index.js`

/**
 * Benchmark probes only (SHIRU_BENCHMARK_NETWORKING_STUB=1): the app's outage monitor, however
 * it is imported (`@/modules/networking.js`, a relative path), resolves to the always-online
 * stub (scripts/benchmark-stubs/networking.mjs). Decided on the resolved URL.
 */
function networkingStub (resolved) {
  if (process.env.SHIRU_BENCHMARK_NETWORKING_STUB !== '1' || !resolved?.url) return resolved
  const root = process.env.SHIRU_COMMON_ROOT
  const stub = process.env.SHIRU_NETWORKING_STUB
  if (!root || !stub) throw new Error('SHIRU_NETWORKING_STUB not set — load via shiru-node-hooks.mjs')
  return resolved.url === new URL('modules/networking.js', root).href ? { ...resolved, shortCircuit: true, url: stub } : resolved
}

export async function resolve (specifier, context, nextResolve) {
  const redirected = redirect(specifier)
  if (redirected) return networkingStub(redirected)
  try {
    return networkingStub(await nextResolve(specifier, context))
  } catch (error) {
    if (error?.code === 'ERR_UNSUPPORTED_DIR_IMPORT') return nextResolve(indexOf(specifier), context)
    throw error
  }
}

export function resolveSync (specifier, context, nextResolve) {
  const redirected = redirect(specifier)
  if (redirected) return networkingStub(redirected)
  try {
    return networkingStub(nextResolve(specifier, context))
  } catch (error) {
    if (error?.code === 'ERR_UNSUPPORTED_DIR_IMPORT') return nextResolve(indexOf(specifier), context)
    throw error
  }
}
