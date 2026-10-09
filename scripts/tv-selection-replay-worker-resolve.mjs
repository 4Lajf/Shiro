/**
 * Resolve hook registered only by tv-selection-replay-worker.mjs, ahead of
 * shiru-resolve-hook.mjs: `anitomyscript` becomes the counting shim, everything else passes on.
 */
const shim = new URL('./anitomyscript-counting-shim.mjs', import.meta.url).href

export async function resolve (specifier, context, nextResolve) {
  if (specifier === 'anitomyscript') return { shortCircuit: true, url: shim }
  return nextResolve(specifier, context)
}
