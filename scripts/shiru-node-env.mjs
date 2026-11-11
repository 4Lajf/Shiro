/**
 * Process setup shared by the module-hook entry points (shiru-node-hooks.mjs and
 * shiru-node-hooks-sync.mjs): prepares Anitomy's Node-compatible WASM wrapper, publishes the
 * paths the resolve hook reads, and supplies only the browser globals the pure search code
 * expects at import time.
 */
import { pathToFileURL, fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { ensureAnitomyscriptVendor } from './ensure-anitomyscript-vendor.mjs'
import { installRendererGlobals } from './shiru-node-globals.mjs'

const here = dirname(fileURLToPath(import.meta.url))

process.env.SHIRU_ANITOMYSCRIPT_URL = ensureAnitomyscriptVendor()
process.env.SHIRU_COMMON_ROOT = pathToFileURL(join(here, '..', 'common') + '/').href
process.env.SHIRU_UI_STUB = pathToFileURL(join(here, 'ui-stub.mjs')).href
process.env.SHIRU_SETTINGS_STUB = pathToFileURL(join(here, 'settings-stub.mjs')).href

// Opt-in (SHIRU_BENCHMARK_STUBS=1) benchmark stand-ins; see scripts/benchmark-stubs/.
process.env.SHIRU_CROSS_FETCH_STUB = pathToFileURL(join(here, 'benchmark-stubs', 'cross-fetch-ponyfill.mjs')).href
// The strict benchmark probe (`.local/scripts/library-search-audit.mjs`: every probe process, lane
// worker and offline re-execution child) runs without the app's outage monitor: an always-online
// stub replaces common/modules/networking.js, so a failed ping at process start cannot empty a
// lookup without a request (scripts/benchmark-stubs/networking.mjs). Decided here, before the
// resolve hook starts; an explicit SHIRU_BENCHMARK_NETWORKING_STUB wins. The app never runs it.
process.env.SHIRU_NETWORKING_STUB = pathToFileURL(join(here, 'benchmark-stubs', 'networking.mjs')).href
if (process.env.SHIRU_BENCHMARK_NETWORKING_STUB == null && /(?:^|[\\/])library-search-audit\.mjs$/.test(String(process.argv[1] || ''))) {
  process.env.SHIRU_BENCHMARK_NETWORKING_STUB = '1'
}

// Renderer modules read `window.*` and `localStorage` at module scope, so these have to
// exist before any of them load (see shiru-node-globals.mjs).
installRendererGlobals()
