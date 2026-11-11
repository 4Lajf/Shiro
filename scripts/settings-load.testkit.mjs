// For tests: the real common/modules/settings.js loaded over what an install has stored. Its storage, cache.js, needs IndexedDB,
// so an in-memory stand-in holds the stored settings; everything else of the load is the app's own code.
// Needs the hooks: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module <test>
import { register } from 'node:module'

const BOX = '__settingsLoadTestCache'
const cacheStub = `
export const caches = Object.freeze({ GENERAL: { key: 'general' }, NOTIFICATIONS: { key: 'notifications' }, HISTORY: { key: 'history' }, EXTENSIONS: { key: 'extensions' } })
const box = () => globalThis.${BOX}
export const cache = {
  getEntry (c, k) { return box()[c.key]?.[k] }, // the stored object itself, as cache.js hands it back: a fresh install is told by it being util.js defaults
  setEntry (c, k, v) { const s = (box()[c.key] ??= {}); const n = typeof v === 'function' ? v(s[k]) : v; try { s[k] = structuredClone(n) } catch { s[k] = n } },
  abandon: async () => {}
}`
const cacheUrl = `data:text/javascript,${encodeURIComponent(cacheStub)}`
register(`data:text/javascript,${encodeURIComponent(`export async function resolve (specifier, context, next) {
  if (specifier === '@/modules/cache.js' && context.parentURL?.split('?')[0].endsWith('/common/modules/settings.js')) return { shortCircuit: true, url: ${JSON.stringify(cacheUrl)} }
  return next(specifier, context)
}`)}`)
globalThis.addEventListener ??= () => {}

let loads = 0
/**
 * settings.js loaded fresh over `saved`: the user's stored settings, or nothing for a fresh install (whose cache holds util.js
 * `defaults` itself, as cache.js hands back when nothing was stored).
 * @param {Record<string, any>} [saved]
 * @returns {Promise<{ value: Record<string, any>, stored: Record<string, any> }>} what the app starts with, and what is in storage after the load
 */
export async function loadSettings (saved) {
  const { defaults } = await import('../common/modules/util.js')
  globalThis[BOX] = { general: { settings: saved === undefined ? defaults : structuredClone(saved) } }
  const mod = await import(`../common/modules/settings.js?load=${++loads}`)
  return { value: mod.settings.value, stored: globalThis[BOX].general.settings }
}
