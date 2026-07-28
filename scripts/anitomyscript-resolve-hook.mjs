/**
 * Resolve hook companion for register-anitomyscript.mjs
 */
export async function resolve (specifier, context, nextResolve) {
  if (specifier === 'anitomyscript') {
    const url = process.env.SHIRU_ANITOMYSCRIPT_URL
    if (!url) throw new Error('SHIRU_ANITOMYSCRIPT_URL not set — load via register-anitomyscript.mjs')
    return { shortCircuit: true, url }
  }
  return nextResolve(specifier, context)
}
