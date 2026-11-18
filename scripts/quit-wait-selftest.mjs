// node --experimental-default-type=module scripts/quit-wait-selftest.mjs
// The original app's 3d22aa41, taken in by p5-5-65-quit-wait (R182): quitting waits up to 5 s for the download engine to save its
// data only when that engine ever connected (electron/src/main/app.js `torrentAlive`); one that never connected has nothing to save
// and may never answer. Ported more cautiously than the original: the mark is cleared only when the engine is replaced (a crash),
// not at every new port request, so a reconnect of a live engine still waits. The file is read as text (it needs Electron).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const app = readFileSync(new URL('../electron/src/main/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const count = (re) => (app.match(re) || []).length

assert.match(app, /\n {2}torrentAlive = false\n/, 'the App class starts with no engine connected')
// Set once, where the engine's port is handed to both sides.
assert.equal(count(/this\.torrentAlive = true/g), 1, 'one place marks the engine connected')
assert.match(app, /event\.sender\.postMessage\('electron:torrentPort', null, \[port2\]\)\n\s*this\.torrentAlive = true\n\s*resolve\(\)/, 'it is marked connected when its port is handed over')
// Cleared only where the engine is replaced.
assert.equal(count(/this\.torrentAlive = false/g), 1, 'one place clears the mark')
assert.match(app, /this\.webtorrentGeneration \+= 1\n\s*this\.torrentAlive = false/, 'the mark is cleared when the engine is replaced')
// Quit waits only for a connected engine.
const quit = app.slice(app.indexOf("postMessage('destroy', null)"), app.indexOf('WebTorrent crashed... prevents hanging infinitely.'))
assert.ok(quit.length > 0, 'the quit step that tells the engine to save is where it was')
assert.match(quit, /if \(this\.torrentAlive\) \{[\s\S]*ipcMain\.once\('destroyed', resolve\)[\s\S]*setTimeout\(resolve, 5_000\)[\s\S]*\}\n\s*\}/, 'quit waits (at most 5 s) only when the engine ever connected')

console.log('quit-wait selftest: ok (quit waits only for an engine that connected; the mark is cleared only when the engine is replaced)')
