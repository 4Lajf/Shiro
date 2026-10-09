/**
 * Recording loader hook for benchmark-prelink.mjs. Registered after shiru-node-hooks.mjs, so
 * it runs first and observes the final answer of the whole stock hook chain for every
 * resolve/load the replay's module graph performs. Writes one JSON line per event.
 */
import fs from 'node:fs'

const out = process.env.SHIRU_PRELINK_RECORD
if (!out) throw new Error('SHIRU_PRELINK_RECORD not set')
const AS_PARENT = 'shiru-prelink-as:'

export async function resolve (specifier, context, nextResolve) {
  // `shiru-prelink-as:<json [parentURL, specifier]>` resolves a specifier as if imported from
  // parentURL. The builder uses it for dynamic imports the entry graph never executed.
  if (specifier.startsWith(AS_PARENT)) {
    const [parentURL, inner] = JSON.parse(decodeURIComponent(specifier.slice(AS_PARENT.length)))
    return resolve(inner, { ...context, parentURL }, nextResolve)
  }
  const result = await nextResolve(specifier, context)
  fs.appendFileSync(out, JSON.stringify({ event: 'resolve', parent: context.parentURL ?? null, specifier, url: result.url }) + '\n')
  return result
}

export async function load (url, context, nextLoad) {
  const result = await nextLoad(url, context)
  fs.appendFileSync(out, JSON.stringify({ event: 'load', url, format: result.format }) + '\n')
  return result
}
