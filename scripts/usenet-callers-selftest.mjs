/**
 * The built-in Usenet download's calls into the main process answer the app's own window only (security audit 2026-11-12, open
 * work 5.48): handing a post over, starting the built-in download, its outcome, and stopping it. Read from the handlers'
 * source: each one's first line asks `fromAppWindow`.
 *
 * Run: node --experimental-default-type=module scripts/usenet-callers-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../electron/src/main/seasonal/ipc.js', import.meta.url), 'utf8')
for (const name of ['seasonal:enqueueNzb', 'seasonal:nzbJobOutcome', 'seasonal:downloadNzbDirect', 'seasonal:cancelNzbDirect']) {
  const at = src.indexOf(`ipcMain.handle('${name}'`)
  assert.ok(at >= 0, `${name} is there`)
  const firstLine = src.slice(src.indexOf('\n', at) + 1).split('\n')[0]
  assert.match(firstLine, /^\s*if \(!fromAppWindow\((_e|e)\)\) return /, `${name} refuses a caller that is not the app's window`)
}
console.log('usenet-callers selftest: ok')
