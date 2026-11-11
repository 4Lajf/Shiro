// The app check's build folder (scripts/smoke.mjs, scripts/engine-walk.mjs `build`) is emptied before a build: webpack writes into it
// and leaves what an earlier build wrote, so chunks of older builds sat beside the new one (2026-11-11: 495/744.renderer.js from
// 04:42 and 00:49 beside an 08:52 build). They are not loaded, but a search of the build for a text (run-app-checks.sh --needle, a
// reader comparing builds) could match a stale chunk. Two webpack configs write into the folder, so webpack's own output.clean (per
// compilation) would delete the other's files; the runner empties it once, before both.
import { existsSync, lstatSync, readdirSync, rmSync, unlinkSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Empty `dir` before a build. Only a folder that holds the build marker (smoke-build-of.txt) or nothing is emptied, so a mistyped
 * --build-dir cannot delete anything else; a folder link inside is removed as a link, never followed.
 * @param {string} dir
 * @returns {number} entries removed
 */
export function emptyBuildDir (dir) {
  if (!existsSync(dir)) return 0
  const names = readdirSync(dir)
  if (names.length && !names.includes('smoke-build-of.txt')) throw new Error(`${dir} holds files but no build marker (smoke-build-of.txt): not emptied`)
  for (const name of names) {
    const p = join(dir, name)
    const st = lstatSync(p)
    if (st.isSymbolicLink()) { try { unlinkSync(p) } catch { rmdirSync(p) } } else rmSync(p, { recursive: true, force: true })
  }
  return names.length
}
