/**
 * Resolve hook for shiru-node-hooks.mjs (async, loader thread) and shiru-node-hooks-sync.mjs
 * (synchronous, in-thread). Both make the same decisions:
 *
 * `anitomyscript` -> the Node-bootstrapped vendor copy (WASM glue expects require).
 * `@/…`           -> `common/…`, the same alias Vite gives the renderer.
 * `cross-fetch-ponyfill` -> a fetch-only stub, only when SHIRU_BENCHMARK_STUBS=1.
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

export async function resolve (specifier, context, nextResolve) {
  const redirected = redirect(specifier)
  if (redirected) return redirected
  try {
    return await nextResolve(specifier, context)
  } catch (error) {
    if (error?.code === 'ERR_UNSUPPORTED_DIR_IMPORT') return nextResolve(indexOf(specifier), context)
    throw error
  }
}

export function resolveSync (specifier, context, nextResolve) {
  const redirected = redirect(specifier)
  if (redirected) return redirected
  try {
    return nextResolve(specifier, context)
  } catch (error) {
    if (error?.code === 'ERR_UNSUPPORTED_DIR_IMPORT') return nextResolve(indexOf(specifier), context)
    throw error
  }
}
