/**
 * Per-show contexts for the strict benchmark's in-process concurrency (SPEC-CONCURRENCY.md C1).
 *
 * One probe process loads the grab modules and the frozen library once and runs up to N shows at
 * once (`library-search-audit.mjs --concurrency N`). Everything one show's cascade, picker,
 * delivery walk, scrapes and metadata fetch may read or write lives in that show's context, held
 * by an AsyncLocalStorage store for the whole of its probe:
 *
 * - `transport`: the show's own strict transport (its run, trace, request ids, out-of-run log,
 *   TsukiHime route proofs, freshness scope). The run's response store, host pacer and in-flight
 *   claims are shared by every show transport (they are run state, not show state).
 * - `state`: the per-show copies of the shared modules' caches (`common/modules/scopedState.js`:
 *   SeaDex responses, the anime-relations graph, curated sizes) and of the probe's own pacing
 *   slot for selected-torrent metadata.
 * - `localStorage`: a fresh in-memory Storage (the relations, fansub and group-affinity keys).
 * - `appSettings`: the app settings value cascadeSearch reads (`@/modules/settings.js` under
 *   Node is scripts/settings-stub.mjs).
 *
 * The process-wide surfaces those modules reach (`window.seasonal`, which bridge.js captures once
 * at import; `globalThis.fetch`; `globalThis.localStorage`; the settings store's `value`; the
 * scopedState provider) are replaced once, at load, by facades that look the current show up on
 * every call. Outside a show they use the process's STANDALONE context (selftests, single-entry
 * diagnostics, the module's own load) until the probe scan forbids it
 * (`forbidStandaloneStrictContext`): from then on a call with no show throws
 * `strict_context_missing:<surface>`, loudly, instead of reaching shared state.
 *
 * Nothing here is imported by the Electron app or the renderer.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { installScopedStateProvider } from '../common/modules/scopedState.js'

export const STRICT_SHOW_CONTEXT_VERSION = 'strict-show-context-v1'
/** The `window.seasonal` methods the strict transport implements (bridge.js's IPC surface). */
export const STRICT_SEASONAL_METHODS = Object.freeze(['searchNyaa', 'searchNyaaTop', 'searchAnimetosho', 'searchTorrentio',
  'searchTsukihime', 'searchNewznab'])

const storage = new AsyncLocalStorage()
/** @type {any} */
let standalone = null
let standaloneAllowed = true
let installed = false

/** A Map-backed Storage (the subset the grab modules use). */
export function createMemoryStorage () {
  const map = new Map()
  return {
    getItem: (key) => (map.has(String(key)) ? map.get(String(key)) : null),
    setItem: (key, value) => { map.set(String(key), String(value)) },
    removeItem: (key) => { map.delete(String(key)) },
    clear: () => map.clear(),
    key: (index) => [...map.keys()][index] ?? null,
    get length () { return map.size }
  }
}

/**
 * A show context. `transport` is the show's own strict transport; `appSettings` its settings value.
 * @param {{ id: string | number, transport: any, appSettings?: any, localStorage?: any, standalone?: boolean }} spec
 */
export function createStrictShowContext ({ id, transport, appSettings = null, localStorage = null, standalone: isStandalone = false }) {
  if (!transport || typeof transport.beginRun !== 'function') throw new Error('strict_context_transport_invalid')
  return {
    version: STRICT_SHOW_CONTEXT_VERSION,
    id: String(id),
    standalone: isStandalone === true,
    transport,
    /** The transport's own out-of-run GET, before any selftest swaps the property. */
    servedOutOfRunFetch: transport.fetchPostCascadeVerification,
    /** Per-show module state (scopedState.js keys) and the probe's own per-show variables. */
    state: new Map(),
    localStorage: localStorage || createMemoryStorage(),
    /** null: the settings store's own value (the standalone context). */
    appSettings: appSettings == null ? null : { value: appSettings }
  }
}

/** The current show's context, or null. */
export function strictShowContext () {
  return storage.getStore() ?? null
}

/**
 * The context a call on `surface` belongs to: the current show's, else the standalone one while
 * it is allowed. Throws `strict_context_missing:<surface>` otherwise.
 * @param {string} surface
 */
export function currentStrictShow (surface) {
  const ctx = storage.getStore()
  if (ctx) return ctx
  if (standaloneAllowed && standalone) return standalone
  throw new Error(`strict_context_missing:${surface}`)
}

/**
 * Run `operation` as show `ctx`: every await, timer and callback it starts stays in `ctx`.
 * Shows never nest (one show's work never runs as another's).
 * @template T
 * @param {any} ctx
 * @param {() => T} operation
 * @returns {T}
 */
export function runInStrictShow (ctx, operation) {
  if (!ctx || ctx.version !== STRICT_SHOW_CONTEXT_VERSION || ctx.standalone) throw new Error('strict_context_invalid')
  if (storage.getStore()) throw new Error(`strict_context_nested:${storage.getStore().id}:${ctx.id}`)
  return storage.run(ctx, operation)
}

/** The probe scan has started: from now on a call outside a show throws instead of using the standalone context. */
export function forbidStandaloneStrictContext () {
  standaloneAllowed = false
}

/** Whether calls outside a show still reach the standalone context (tests). */
export function standaloneStrictContextAllowed () {
  return standaloneAllowed
}

/**
 * Install the facades, once per process, before bridge.js (cascadeSearch) is imported.
 * @param {{ windowTarget?: any, settingsStore: any, standaloneContext: any }} spec
 *   `settingsStore`: the `settings` writable cascadeSearch imports (`@/modules/settings.js`).
 *   `standaloneContext`: the process's own context (its transport is the process singleton).
 */
export function installStrictShowFacades ({ windowTarget = globalThis.window || globalThis, settingsStore, standaloneContext }) {
  if (installed) throw new Error('strict_context_facades_installed')
  if (!standaloneContext?.standalone) throw new Error('strict_context_standalone_invalid')
  if (!windowTarget || typeof windowTarget !== 'object') throw new Error('strict_transport_window_unavailable')
  const valueAccessor = Object.getOwnPropertyDescriptor(settingsStore || {}, 'value')
  if (!valueAccessor || typeof valueAccessor.get !== 'function' || typeof valueAccessor.set !== 'function' || !valueAccessor.configurable) {
    throw new Error('strict_context_settings_store_invalid')
  }
  const processStorage = globalThis.localStorage
  if (!processStorage || typeof processStorage.getItem !== 'function') throw new Error('strict_runtime_storage_unavailable')
  installed = true
  standalone = standaloneContext
  // The standalone context is the process as it was before: its own storage and settings value.
  standalone.localStorage = processStorage

  // bridge.js captures `window.seasonal` once at import: this object must never be replaced.
  windowTarget.seasonal = Object.freeze(Object.fromEntries(STRICT_SEASONAL_METHODS.map((method) => [method,
    (...args) => currentStrictShow('seasonal').transport.seasonal[method](...args)])))
  globalThis.fetch = function strictShowFetch (input, init) {
    return currentStrictShow('fetch').transport.globalFetch(input, init)
  }
  globalThis.localStorage = Object.freeze({
    getItem: (key) => currentStrictShow('localStorage').localStorage.getItem(key),
    setItem: (key, value) => currentStrictShow('localStorage').localStorage.setItem(key, value),
    removeItem: (key) => currentStrictShow('localStorage').localStorage.removeItem(key),
    clear: () => currentStrictShow('localStorage').localStorage.clear()
  })
  Object.defineProperty(settingsStore, 'value', {
    configurable: true,
    enumerable: valueAccessor.enumerable,
    get () {
      const ctx = currentStrictShow('settings')
      return ctx.appSettings ? ctx.appSettings.value : valueAccessor.get.call(settingsStore)
    },
    set (value) {
      const ctx = currentStrictShow('settings')
      if (ctx.appSettings) ctx.appSettings.value = value
      else valueAccessor.set.call(settingsStore, value)
    }
  })
  installScopedStateProvider((key) => currentStrictShow(`state:${key}`).state)
}
