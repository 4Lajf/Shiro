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
// The benchmark stand-ins (SHIRU_BENCHMARK_STUBS, SHIRU_BENCHMARK_NETWORKING_STUB: scripts/benchmark-stubs/)
// moved to the release index repo with the harness (scripts/harness-moved.json); the app's tests never used them.

// Renderer modules read `window.*` and `localStorage` at module scope, so these have to
// exist before any of them load (see shiru-node-globals.mjs).
installRendererGlobals()
