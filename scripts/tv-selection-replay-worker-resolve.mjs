/**
 * Resolve hook installed only by tv-selection-replay-worker.mjs, ahead of the shared
 * shiru-resolve-hook.mjs decisions: `anitomyscript` becomes the counting shim, everything else
 * passes on. `resolveSync` is for module.registerHooks (in-thread, the runner's default
 * preload shiru-node-hooks-sync.mjs); `resolve` is the async form for module.register.
 */
const shim = new URL('./anitomyscript-counting-shim.mjs', import.meta.url).href

export function resolveSync (specifier, context, nextResolve) {
  if (specifier === 'anitomyscript') return { shortCircuit: true, url: shim }
  return nextResolve(specifier, context)
}

export async function resolve (specifier, context, nextResolve) {
  if (specifier === 'anitomyscript') return { shortCircuit: true, url: shim }
  return nextResolve(specifier, context)
}
