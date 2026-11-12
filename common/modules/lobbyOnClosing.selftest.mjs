// The app closing while the viewer is in a lobby: the page leaves the lobby and answers; the main process waits for that
// answer for a moment and no longer (common/modules/lobbyOnClosing.js, electron/src/main/closingWord.js).
// Run: node --experimental-default-type=module common/modules/lobbyOnClosing.selftest.mjs
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { leaveLobbyOnClosing } from './lobbyOnClosing.js'
import { tellPageClosing } from '../../electron/src/main/closingWord.js'

// ---------- the page ----------
/** The app's calls as the page has them: `closing()` is the main process saying the app closes. */
const bridgeOf = () => { const b = { done: 0, onClosing: (callback) => { b.closing = callback }, closingDone: () => { b.done++ } }; return b }
const steps = []
const wait = async (ms) => { steps.push('wait ' + ms) }

// A host: its lobby is left, the word is given a moment, then the answer.
{
  const bridge = bridgeOf()
  const client = { isHost: true, leave: async () => { steps.push('leave'); client.isHost = false } }
  leaveLobbyOnClosing(bridge, () => client, { wait })
  await bridge.closing()
  assert.deepEqual(steps.splice(0), ['leave', 'wait 250'])
  assert.equal(bridge.done, 1, 'answered once, after the leave')
}
// A member that is not the host: left, answered with no pause (it has no word to say).
{
  const bridge = bridgeOf()
  leaveLobbyOnClosing(bridge, () => ({ isHost: false, leave: async () => { steps.push('leave') } }), { wait })
  await bridge.closing()
  assert.deepEqual(steps.splice(0), ['leave'])
  assert.equal(bridge.done, 1)
}
// In no lobby: answered at once.
{
  const bridge = bridgeOf()
  leaveLobbyOnClosing(bridge, () => null, { wait })
  await bridge.closing()
  assert.deepEqual(steps.splice(0), [])
  assert.equal(bridge.done, 1)
}
// Leaving failed: the app is still answered.
{
  const bridge = bridgeOf()
  leaveLobbyOnClosing(bridge, () => ({ isHost: true, leave: async () => { throw new Error('no') } }), { wait })
  await bridge.closing()
  assert.equal(bridge.done, 1)
  const broken = bridgeOf()
  leaveLobbyOnClosing(broken, () => { throw new Error('no lobby to ask') }, { wait })
  await broken.closing()
  assert.equal(broken.done, 1)
}

// A window without the app's closing calls: nothing is registered and nothing throws.
leaveLobbyOnClosing({}, () => null)
leaveLobbyOnClosing({ onClosing: () => { throw new Error('must not be called without closingDone') } }, () => null)

// ---------- the main process ----------
const windowOf = (ipc, { answers = true, destroyed = false, throws = false } = {}) => {
  const sent = []
  return {
    sent,
    isDestroyed: () => destroyed,
    webContents: { isDestroyed: () => false, send: (channel) => { if (throws) throw new Error('gone'); sent.push(channel); if (answers) setImmediate(() => ipc.emit('electron:closingDone')) } }
  }
}
{
  const ipc = new EventEmitter()
  const window = windowOf(ipc)
  assert.equal(await tellPageClosing({ window, ipc, ms: 2000 }), true, 'the page answered')
  assert.deepEqual(window.sent, ['electron:onClosing'])
  assert.equal(ipc.listenerCount('electron:closingDone'), 0)
}
{
  // A page that never answers holds the app back for the given time and no longer.
  const ipc = new EventEmitter()
  const from = Date.now()
  assert.equal(await tellPageClosing({ window: windowOf(ipc, { answers: false }), ipc, ms: 60 }), false)
  assert.ok(Date.now() - from >= 50 && Date.now() - from < 1500, 'waited about that long')
  assert.equal(ipc.listenerCount('electron:closingDone'), 0, 'and no longer listens')
}
{
  // No window, a closed window, a page that cannot be told: nothing to wait for.
  const ipc = new EventEmitter()
  const from = Date.now()
  assert.equal(await tellPageClosing({ window: null, ipc }), false)
  assert.equal(await tellPageClosing({ window: windowOf(ipc, { destroyed: true }), ipc }), false)
  assert.equal(await tellPageClosing({ window: windowOf(ipc, { throws: true }), ipc }), false)
  assert.equal(await tellPageClosing({ window: { isDestroyed: () => { throw new Error('gone') } }, ipc }), false)
  assert.ok(Date.now() - from < 500, 'answered at once')
  assert.equal(ipc.listenerCount('electron:closingDone'), 0)
}
console.log('lobbyOnClosing selftest: ok')
