/**
 * Node module hooks for running renderer code (which uses the `@/` alias) unchanged.
 *
 * Load via: node --import ./scripts/shiru-node-hooks.mjs …
 *
 * This lets tests exercise the real search modules rather than a lookalike harness. The
 * loader resolves the renderer alias, prepares Anitomy's Node-compatible WASM wrapper, and
 * supplies only the browser globals the pure search code expects at import time.
 *
 * The resolve hook runs on Node's off-thread loader worker here. shiru-node-hooks-sync.mjs
 * installs the same decisions in-thread for short-lived processes that pay for every boot.
 */
import { register } from 'node:module'
import { pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import './shiru-node-env.mjs'

const here = dirname(fileURLToPath(import.meta.url))

register(pathToFileURL(join(here, 'shiru-resolve-hook.mjs')).href)
