/**
 * The log line the app writes when the torrent engine's process ends, and that the app writes it.
 *   node --experimental-default-type=module electron/src/main/workerExit.selftest.mjs
 */
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createCrashCount, createWorkerExitRecord, CRASH_WINDOW_MS, MOST_CRASHES, reportUncaught, startsEngineAgain, uncaughtText } from './workerExit.js'
import { loginItemToSave, readLoginItem } from './loginItem.js'
import { createWindowShow } from './windowShow.js'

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

// The engine is started again whatever ended it, but not while the app closes and not for one already replaced.
assert.equal(startsEngineAgain({ quitting: false, current: true }), true)
assert.equal(startsEngineAgain({ quitting: true, current: true }), false)
assert.equal(startsEngineAgain({ quitting: false, current: false }), false)

// The app's window: every start is a new process, so the count is read back from the app's own file each time.
{
  const file = {}
  const store = { get: (key) => file[key], set: (key, value) => { file[key] = JSON.parse(JSON.stringify(value)) } }
  const start = () => createCrashCount(store, () => clock)
  for (let i = 1; i < MOST_CRASHES; i++) { clock += 10_000; assert.equal(start().note(), false, `end ${i}: started again`) }
  clock += 10_000
  assert.equal(start().note(), true, 'too many in a row: not started again')
  assert.equal(start().note(), false, 'a start by hand afterwards counts afresh')
  start().clear()
  for (let i = 0; i < 20; i++) { clock += CRASH_WINDOW_MS; assert.equal(start().note(), false, 'far apart is not in a row') }
  for (let i = 0; i < 20; i++) { clock += 1_000; start().note(); start().clear(); assert.deepEqual(Object.values(file), [[]], 'a good run forgets them') }
  file.windowCrashes = 'damaged'
  assert.equal(start().note(), false)
  assert.equal(createCrashCount({ get: () => undefined, set: () => { throw new Error('disk full') } }).note(), false, 'a count that cannot be kept stops nothing')
}

// Starting with the system: Windows answers "on" only for the very arguments the entry was saved with.
{
  let entry = null
  const windows = ({ args }) => ({ openAtLogin: !!entry && entry.args.join() === args.join() })
  for (const [openAtLogin, startMinimized] of [[false, false], [true, false], [true, true]]) {
    const saved = loginItemToSave({ openAtLogin, startMinimized })
    entry = saved.openAtLogin ? saved : null
    assert.deepEqual(readLoginItem(windows, 'win32'), { supported: true, openAtLogin, startMinimized })
  }
  assert.deepEqual(loginItemToSave({ openAtLogin: false, startMinimized: true }), { openAtLogin: false, openAsHidden: false, args: [] })
  assert.deepEqual(readLoginItem(() => ({ openAtLogin: true }), 'darwin'), { supported: true, openAtLogin: true, startMinimized: false }, 'a Mac has one answer for both')
}

// The first opening of the window: by itself once its page is drawn; in an app started minimized only when it is asked for.
{
  const usual = createWindowShow(false)
  assert.equal(usual.ask(), false, 'nothing to show before the page is drawn')
  assert.equal(usual.pageDrawn(), true)
  assert.equal(usual.ask(), true)
  const hidden = createWindowShow(true)
  assert.equal(hidden.pageDrawn(), false, 'started minimized: stays hidden')
  assert.equal(hidden.ask(), true, 'asked for: opens')
  assert.equal(hidden.pageDrawn(), false, 'its page loaded anew does not open it')
  const early = createWindowShow(true)
  assert.equal(early.ask(), false)
  assert.equal(early.pageDrawn(), true, 'asked for before its page was drawn: opens with it')
}

console.log('workerExit selftest: ok')
