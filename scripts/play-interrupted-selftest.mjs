// lib/playInterrupted.js: only the browser's "play() request was interrupted" rejection is marked handled; any other rejection,
// other AbortErrors included, still reaches the console and the checks.
import assert from 'node:assert/strict'
import { isInterruptedPlay, ignoreInterruptedPlay } from '../common/modules/lib/playInterrupted.js'

const named = (name, message) => Object.assign(new Error(message), { name })
assert.equal(isInterruptedPlay(named('AbortError', 'The play() request was interrupted by a call to pause(). https://goo.gl/LdLk22')), true)
assert.equal(isInterruptedPlay(named('AbortError', 'The play() request was interrupted by a new load request.')), true)
for (const other of [named('AbortError', 'The user aborted a request.'), named('AbortedOffline', 'Failed to fetch: client is offline'),
  named('NotAllowedError', 'play() failed because the user didn\'t interact with the document first.'), new Error('The play() request was interrupted'), null, undefined, 'AbortError']) {
  assert.equal(isInterruptedPlay(other), false, String(other?.message ?? other))
}

const listeners = {}
const target = { addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn) } }
ignoreInterruptedPlay(target)
ignoreInterruptedPlay(target)
assert.equal(listeners.unhandledrejection.length, 1, 'installed once')
const fire = (reason) => { let prevented = false; listeners.unhandledrejection[0]({ reason, preventDefault: () => { prevented = true } }); return prevented }
assert.equal(fire(named('AbortError', 'The play() request was interrupted by a call to pause().')), true)
assert.equal(fire(named('AbortError', 'The user aborted a request.')), false)
assert.equal(fire(new TypeError('x is undefined')), false)
console.log('play-interrupted selftest: ok')
