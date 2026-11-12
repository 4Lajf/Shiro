/**
 * What the app read in an extension's code and does not ask about (extensionPins.js `asksAboutLoads`): today one thing, that the
 * code can build more code while it runs. Kept per extension for its card in Settings > Extensions (the quiet line
 * `BUILDS_NOTE`), with the extensions' other records, so the line is there before the extension has loaded in a run.
 */
import { writable } from 'simple-store-svelte'
import { cache, caches } from '@/modules/cache.js'

const NAME = 'extensionCodeNotes'
/** By the extension's key: `{ builds: true }`. @type {import('simple-store-svelte').Writable<Record<string, { builds?: boolean }>>} */
export const extensionCodeNotes = writable({ ...(cache.getEntry(caches.EXTENSIONS, NAME) || {}) })

/** Note what the reading of the code that runs found. @param {string} key @param {{ builds: boolean }} found */
export function noteExtensionCode (key, found) {
  const now = extensionCodeNotes.value || {}
  if (!!now[key]?.builds === !!found?.builds) return
  const next = { ...now }
  if (found?.builds) next[key] = { builds: true }
  else delete next[key]
  extensionCodeNotes.set(next)
  cache.setEntry(caches.EXTENSIONS, NAME, next)
}
