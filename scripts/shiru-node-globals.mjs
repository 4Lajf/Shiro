/**
 * Browser globals the renderer's pure search modules read at import time, for Node runs.
 *
 * Shared by shiru-node-hooks.mjs (tests) and the index server's benchmark-replay-boot.mjs (prelinked
 * replay children, which need the same globals without the loader hooks).
 */
export function installRendererGlobals () {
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
}
