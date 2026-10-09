/**
 * In-thread twin of shiru-node-hooks.mjs: the same environment and the same resolve decisions
 * (shiru-resolve-hook.mjs), installed with `module.registerHooks` instead of `module.register`.
 *
 * Load via: node --import ./scripts/shiru-node-hooks-sync.mjs …
 *
 * `register()` starts a separate loader-hooks thread and every later resolve is a cross-thread
 * round trip; for the offline replay, which boots one short-lived Node process per ledger row,
 * that start-up was the largest single cost of a row. The synchronous hook runs on the main
 * thread and leaves module loading otherwise unchanged.
 */
import { registerHooks } from 'node:module'
import { resolveSync } from './shiru-resolve-hook.mjs'
import './shiru-node-env.mjs'

registerHooks({ resolve: resolveSync })
