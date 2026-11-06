/**
 * Resolve hook for shiru-node-hooks.mjs (async, loader thread) and shiru-node-hooks-sync.mjs
 * (synchronous, in-thread). Both make the same decisions:
 *
 * `anitomyscript` -> the Node-bootstrapped vendor copy (WASM glue expects require).
 * `@/…`           -> `common/…`, the same alias Vite gives the renderer.
 *
 * The benchmark-only redirects (cross-fetch-ponyfill and networking.js stubs) moved to the
 * release index repo with the harness (scripts/harness-moved.json).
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
