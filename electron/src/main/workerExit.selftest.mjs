/**
 * The log line the app writes when the torrent engine's process ends, and that the app writes it.
 *   node --experimental-default-type=module electron/src/main/workerExit.selftest.mjs
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createWorkerExitRecord, reportUncaught, uncaughtText } from './workerExit.js'

// The engine's side: an error nothing caught is sent on, and the listener itself never throws.
const engine = new EventEmitter()
const sent = []
reportUncaught(engine, (channel, text) => sent.push([channel, text]))
const failure = new TypeError("Cannot read properties of null (reading 'removeListener')")
engine.emit('uncaughtException', failure)
assert.equal(sent.length, 1)
assert.equal(sent[0][0], 'webtorrent-uncaught')
assert.ok(sent[0][1].startsWith("TypeError: Cannot read properties of null (reading 'removeListener')") && sent[0][1].includes('workerExit.selftest.mjs'), 'the error is sent with where it came from')
assert.equal(uncaughtText('plain text'), 'plain text')
assert.equal(uncaughtText(undefined), 'undefined')
assert.equal(uncaughtText({ get stack () { throw new Error('unreadable') } }), 'an error that could not be read')
assert.equal(uncaughtText(new Error('x'.repeat(10_000))).length, 4_000, 'a long error is cut')
const closed = new EventEmitter()
reportUncaught(closed, () => { throw new Error('the channel is closed') })
assert.doesNotThrow(() => closed.emit('uncaughtException', failure))

// The main process's side.
let clock = 1_000_000
const record = createWorkerExitRecord(() => clock)
assert.equal(
  record.describeExit({ reason: 'crashed', exitCode: -1073741819 }, true),
  'The torrent engine\'s process ended: reason "crashed", exit code -1073741819 (0xC0000005), its start was not seen, it is started again. It reported no error nothing caught.')
record.noteStart()
clock += 12_400
record.noteError(sent[0][1])
clock += 3_000
const line = record.describeExit({ reason: 'crashed', exitCode: -1073741819 }, true)
assert.ok(line.startsWith('The torrent engine\'s process ended: reason "crashed", exit code -1073741819 (0xC0000005), 15 s after it started, it is started again. Its last error nothing caught, 3 s before: TypeError: Cannot read properties of null'), line)
// An error of the process before this one is not blamed on this one.
record.noteStart()
clock += 2_000
assert.equal(
  record.describeExit({ reason: 'oom', exitCode: 9 }, false),
  'The torrent engine\'s process ended: reason "oom", exit code 9, 2 s after it started, it is not started again. It reported no error nothing caught.')
assert.ok(record.describeExit(undefined, false).includes('reason "unknown", exit code unknown'))
assert.equal(record.describeRestart(2, true), 'The torrent engine is started again (restart 2 within a minute).')
assert.equal(record.describeRestart(5, false), 'The torrent engine is not started again: 5 restarts within a minute.')

// The app uses it: the engine's process reports its errors, and the main process logs every end of that process, whatever
// the reason, and every restart. To the log only: the viewer's message stays the one it was.
const source = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const background = source('../background/background.js')
assert.match(background, /reportUncaught\(process, \(channel, text\) => ipcRenderer\.send\(channel, text\)\)/, 'the engine\'s process reports its uncaught errors')
const app = source('./app.js')
assert.ok(app.includes("ipcMain.on('webtorrent-uncaught', ({ sender }, text) => {") && app.includes('if (engine && !engine.isDestroyed() && sender === engine.webContents) this.workerExit.noteError(text)'), 'the main process keeps the last error of the engine, from the window of the engine only')
assert.match(app, /on\('render-process-gone', async \(e, details\) => \{\s*const restarts = [^\n]+\n\s*log\.error\(this\.workerExit\.describeExit\(details, restarts\)\)/, 'every end of the engine\'s process is logged')
assert.match(app, /log\.warn\(this\.workerExit\.describeRestart\(/, 'every restart is logged')
assert.equal((app.match(/torrent:onCrash/g) || []).length, 1, 'the viewer is told as before, in one place')

console.log('workerExit selftest: ok')
