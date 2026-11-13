// node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/date-patterns-selftest.mjs
// The main process's side of "dates and the clock follow the patterns set by hand in Windows" (electron/src/main/datePatterns.js;
// owner 2026-11-13): the registry is read once at the start, the window is answered at once, a failed read or another system
// gives nothing, and a look can stand in for the registry. No registry is read here: the read is a stand-in.
import assert from 'node:assert/strict'
import { serveDatePatterns, patternsFromOutput, patternsFromEnv } from '../electron/src/main/datePatterns.js'

const REG = [
  'HKEY_CURRENT_USER\\Control Panel\\International',
  '    LocaleName    REG_SZ    en-US',
  '    s1159    REG_SZ    AM',
  '    s2359    REG_SZ    PM',
  '    sLongDate    REG_SZ    dddd, MMMM d, yyyy',
  '    sShortDate    REG_SZ    yyyy-MM-dd',
  '    sShortTime    REG_SZ    HH:mm',
  ''
].join('\r\n')
const OWN = { am: 'AM', pm: 'PM', longDate: 'dddd, MMMM d, yyyy', shortDate: 'yyyy-MM-dd', shortTime: 'HH:mm' }

assert.deepEqual(patternsFromOutput(REG), OWN)
assert.equal(patternsFromOutput(''), null)
// A value that did not come through as text is left out; the others stand.
assert.deepEqual(patternsFromOutput(REG.replace('dddd, MMMM d, yyyy', 'yyyy�M�d�')), { am: 'AM', pm: 'PM', shortDate: 'yyyy-MM-dd', shortTime: 'HH:mm' })

assert.deepEqual(patternsFromEnv({ SHIRU_DATE_PATTERNS: '{"shortDate":"d.M.yyyy"}' }), { shortDate: 'd.M.yyyy' })
for (const bad of ['', 'nonsense', '[1]', '"x"', 'null']) assert.equal(patternsFromEnv({ SHIRU_DATE_PATTERNS: bad }), null, bad)
assert.equal(patternsFromEnv({}), null)

/** A stand-in for ipcMain and for the window's asking. */
function served (options) {
  let listener = null
  serveDatePatterns({ on: (channel, fn) => { assert.equal(channel, 'common:datePatterns'); listener = fn } }, options)
  return () => { const event = {}; listener(event); return event.returnValue }
}

// Windows: read once when the app starts; the window's question is answered from that read, with no second one.
{
  const runs = []
  let back = null
  const ask = served({ platform: 'win32', env: {}, run: (file, args, opts, done) => { runs.push([file, args.join(' ')]); back = done }, runSync: () => { throw new Error('not read a second time') } })
  assert.equal(runs.length, 1, 'the read starts with the app, before any window asks')
  assert.match(runs[0][1], /reg query "HKCU\\Control Panel\\International"/)
  back(null, REG)
  assert.deepEqual(ask(), OWN)
  assert.deepEqual(ask(), OWN)
  assert.equal(runs.length, 1)
}
// The window asks before the first read is back: read on the spot, once; the late first answer changes nothing.
{
  let back = null
  let sync = 0
  const ask = served({ platform: 'win32', env: {}, run: (file, args, opts, done) => { back = done }, runSync: () => { sync++; return REG } })
  assert.deepEqual(ask(), OWN)
  back(null, REG.replace('HH:mm', 'h:mm tt'))
  assert.deepEqual(ask(), OWN, 'what the window was told stands for this run of the app')
  assert.equal(sync, 1)
}
// The read fails (no reg.exe, a time-out): nothing, so the window goes by the language and region; no retry storm.
{
  let sync = 0
  const ask = served({ platform: 'win32', env: {}, run: (file, args, opts, done) => done(new Error('spawn failed'), ''), runSync: () => { sync++; throw new Error('no') } })
  assert.equal(ask(), null)
  assert.equal(ask(), null)
  assert.equal(sync, 0, 'a failed first read is an answer: not read again')
}
{
  const ask = served({ platform: 'win32', env: {}, run: () => { throw new Error('cannot start') }, runSync: () => { throw new Error('no') } })
  assert.equal(ask(), null)
}
// Not Windows: nothing is run.
{
  let ran = 0
  const ask = served({ platform: 'linux', env: {}, run: () => { ran++ }, runSync: () => { ran++; return '' } })
  assert.equal(ask(), null)
  assert.equal(ran, 0)
}
// A look's stand-in wins over the registry, on any system, and nothing is run.
{
  let ran = 0
  const ask = served({ platform: 'win32', env: { SHIRU_DATE_PATTERNS: '{"shortDate":"d.M.yyyy","shortTime":"h:mm tt"}' }, run: () => { ran++ }, runSync: () => { ran++; return '' } })
  assert.deepEqual(ask(), { shortDate: 'd.M.yyyy', shortTime: 'h:mm tt' })
  assert.equal(ran, 0)
}

console.log('date-patterns selftest: ok')
