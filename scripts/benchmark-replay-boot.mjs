/**
 * Preload for prelinked replay children (benchmark-unresolved-run.mjs --boot prelink).
 *
 * The stock child preloads shiru-node-hooks.mjs, whose register() starts a separate loader
 * thread and then routes every import of the replay's module graph through it. A prelinked
 * child imports copies whose specifiers were already resolved by those same hooks (see
 * benchmark-prelink.mjs), so it needs only the renderer globals: no hooks thread, no alias
 * resolution, no anitomyscript vendor check per process.
 */
import { installRendererGlobals } from './shiru-node-globals.mjs'

if (!process.env.SHIRU_REPLAY_PRELINK) throw new Error('benchmark-replay-boot.mjs requires SHIRU_REPLAY_PRELINK')
installRendererGlobals()
