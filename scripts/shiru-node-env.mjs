/**
 * Process setup shared by the module-hook entry points (shiru-node-hooks.mjs and
 * shiru-node-hooks-sync.mjs): prepares Anitomy's Node-compatible WASM wrapper, publishes the
 * paths the resolve hook reads, and supplies only the browser globals the pure search code
 * expects at import time.
 */
import { pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureAnitomyscriptVendor } from './ensure-anitomyscript-vendor.mjs'

const here = dirname(fileURLToPath(import.meta.url))

process.env.SHIRU_ANITOMYSCRIPT_URL = ensureAnitomyscriptVendor()
process.env.SHIRU_COMMON_ROOT = pathToFileURL(join(here, '..', 'common') + '/').href
process.env.SHIRU_UI_STUB = pathToFileURL(join(here, 'ui-stub.mjs')).href
process.env.SHIRU_SETTINGS_STUB = pathToFileURL(join(here, 'settings-stub.mjs')).href

// Renderer modules read `window.*` and `localStorage` at module scope, so these have to
// exist before any of them load. Hosts stay undefined: tests that need real transports install
// them explicitly, while pure logic gets bridge.js's own no-op defaults.
globalThis.window ??= /** @type {any} */ (globalThis)
if (typeof globalThis.window.dispatchEvent !== 'function') {
  globalThis.window.dispatchEvent = () => true
}
if (typeof globalThis.CustomEvent !== 'function') {
  globalThis.CustomEvent = class CustomEvent {
    constructor (type, init = {}) {
      this.type = type
      this.detail = init.detail
    }
  }
}

// `networking.js` initialises from `navigator.onLine`. Node can make real network requests,
// and treating its missing value as offline silently suppresses the search paths under test.
globalThis.navigator ??= /** @type {any} */ ({})
if (globalThis.navigator.onLine === undefined) {
  try {
    Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true })
  } catch {
    globalThis.navigator.onLine = true
  }
}

if (typeof globalThis.localStorage === 'undefined') {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(String(key), String(value)) },
    removeItem: (key) => { store.delete(String(key)) },
    clear: () => store.clear()
  }
}
