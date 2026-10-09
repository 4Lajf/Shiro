/**
 * Node module hooks for running renderer code (which uses the `@/` alias) unchanged.
 *
 * Load via: node --import ./scripts/shiru-node-hooks.mjs …
 *
 * This lets tests exercise the real search modules rather than a lookalike harness. The
 * loader resolves the renderer alias, prepares Anitomy's Node-compatible WASM wrapper, and
 * supplies only the browser globals the pure search code expects at import time.
 */
import { register } from 'node:module'
import { pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureAnitomyscriptVendor } from './ensure-anitomyscript-vendor.mjs'
import { installRendererGlobals } from './shiru-node-globals.mjs'

const here = dirname(fileURLToPath(import.meta.url))

process.env.SHIRU_ANITOMYSCRIPT_URL = ensureAnitomyscriptVendor()
process.env.SHIRU_COMMON_ROOT = pathToFileURL(join(here, '..', 'common') + '/').href
process.env.SHIRU_UI_STUB = pathToFileURL(join(here, 'ui-stub.mjs')).href
process.env.SHIRU_SETTINGS_STUB = pathToFileURL(join(here, 'settings-stub.mjs')).href
// Opt-in (SHIRU_BENCHMARK_STUBS=1) benchmark stand-ins; see scripts/benchmark-stubs/.
process.env.SHIRU_CROSS_FETCH_STUB = pathToFileURL(join(here, 'benchmark-stubs', 'cross-fetch-ponyfill.mjs')).href

register(pathToFileURL(join(here, 'shiru-resolve-hook.mjs')).href)

// Renderer modules read `window.*` and `localStorage` at module scope, so these have to
// exist before any of them load (see shiru-node-globals.mjs).
installRendererGlobals()
