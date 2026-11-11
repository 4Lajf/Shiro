// A sign-in answer is taken only while a sign-in the viewer started in the app is waiting (security audit 2026-11-11, second
// pass, row 34: a shiru://alauth/ link on a web page signed the viewer into the account it named).
// Run: node --experimental-default-type=module common/modules/signInGate.selftest.mjs
import assert from 'node:assert/strict'
import { makeSignInGate, SIGN_IN_WAIT_MS } from './signInGate.js'

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`) }

/** A stand-in for the browser's storage. */
function fakeStorage () {
  const items = new Map()
  return { items, getItem: (key) => items.get(key) ?? null, setItem: (key, value) => { items.set(key, String(value)) }, removeItem: (key) => { items.delete(key) } }
}
/** A gate with its own clock and storage, and the handler the app wraps with it. */
function setup (storage = fakeStorage()) {
  const clock = { at: 1_800_000_000_000 }
  const gate = makeSignInGate({ storage, now: () => clock.at })
  const taken = []
  const dropped = []
  const answer = gate.only((provider, opts) => { taken.push([provider, opts]) }, (provider) => dropped.push(provider))
  return { clock, gate, taken, dropped, answer, storage }
}
const ANILIST_URL = 'https://anilist.co/api/v2/oauth/authorize?client_id=1&response_type=token'
const MAL_URL = 'https://myanimelist.net/v1/oauth2/authorize?response_type=code&client_id=x'

ok('an answer that arrives by itself (a link on a web page) signs nobody in', () => {
  const { answer, taken, dropped } = setup()
  answer('anilist', { token: 'strangers-token' })
  answer('myanimelist', { code: 'c', state: 's' })
  assert.deepEqual(taken, [])
  assert.deepEqual(dropped, ['anilist', 'myanimelist'])
})

ok('the answer to a sign-in the viewer started is taken, once', () => {
  const { gate, answer, taken, dropped } = setup()
  gate.started(ANILIST_URL)
  answer('anilist', { token: 'my-token' })
  assert.deepEqual(taken, [['anilist', { token: 'my-token' }]])
  answer('anilist', { token: 'strangers-token' })
  assert.deepEqual(taken.length, 1, 'a second answer has no sign-in waiting for it')
  assert.deepEqual(dropped, ['anilist'])
})

ok('MyAnimeList the same; the service is read from the sign-in address or its name', () => {
  const { gate, answer, taken } = setup()
  gate.started(MAL_URL)
  answer('myanimelist', { code: 'c', state: 's' })
  gate.started('myanimelist')
  answer('MyAnimeList', { code: 'd', state: 't' })
  assert.deepEqual(taken, [['myanimelist', { code: 'c', state: 's' }], ['MyAnimeList', { code: 'd', state: 't' }]])
})

ok('an answer for the other service is dropped, and the started sign-in keeps waiting', () => {
  const { gate, answer, taken, dropped } = setup()
  gate.started(MAL_URL)
  answer('anilist', { token: 'strangers-token' })
  assert.deepEqual(taken, [])
  assert.deepEqual(dropped, ['anilist'])
  answer('myanimelist', { code: 'c', state: 's' })
  assert.equal(taken.length, 1)
})

ok('the wait ends after ten minutes', () => {
  const { gate, clock, answer, taken } = setup()
  assert.equal(SIGN_IN_WAIT_MS, 10 * 60_000)
  gate.started(ANILIST_URL)
  clock.at += SIGN_IN_WAIT_MS - 1
  assert.equal(gate.take('myanimelist'), false)
  answer('anilist', { token: 'just-in-time' })
  assert.equal(taken.length, 1)
  gate.started(ANILIST_URL)
  clock.at += SIGN_IN_WAIT_MS + 1
  answer('anilist', { token: 'too-late' })
  assert.equal(taken.length, 1)
  clock.at -= 5_000
  answer('anilist', { token: 'still-too-late' })
  assert.equal(taken.length, 1, 'a wait that ran out is gone, whatever the clock says later')
})

ok('a sign-in the viewer gave up takes no answer', () => {
  const { gate, answer, taken } = setup()
  gate.started(ANILIST_URL)
  gate.ended()
  answer('anilist', { token: 'strangers-token' })
  assert.deepEqual(taken, [])
})

ok('the wait survives a restart of the app (the sign-in happens in the browser on a phone), and is used up once', () => {
  const storage = fakeStorage()
  const first = setup(storage)
  first.gate.started(ANILIST_URL)
  const second = setup(storage) // the app started again: same storage, nothing in memory
  second.answer('anilist', { token: 'my-token' })
  assert.equal(second.taken.length, 1)
  const third = setup(storage)
  third.answer('anilist', { token: 'strangers-token' })
  assert.deepEqual(third.taken, [], 'taking it removed it from storage too')
})

ok('a stored wait no sign-in could have written is not honoured', () => {
  for (const value of ['{"provider":"anilist","until":99999999999999}', '{"provider":"anilist"}', 'not json', '{"provider":7,"until":1800000000001}', 'null', '[]']) {
    const storage = fakeStorage()
    storage.setItem('signInWaiting', value)
    const { answer, taken } = setup(storage)
    answer('anilist', { token: 'strangers-token' })
    assert.deepEqual(taken, [], value)
  }
})

ok('with no storage at all a started sign-in still works', () => {
  const clock = { at: 5 }
  const gate = makeSignInGate({ storage: null, now: () => clock.at })
  assert.equal(gate.take('anilist'), false)
  gate.started('anilist')
  assert.equal(gate.take('anilist'), true)
  const broken = makeSignInGate({ storage: { getItem () { throw new Error('blocked') }, setItem () { throw new Error('blocked') }, removeItem () { throw new Error('blocked') } }, now: () => clock.at })
  broken.started('anilist')
  assert.equal(broken.take('anilist'), true)
})

ok('an unknown service starts no wait and takes no answer', () => {
  const { gate, answer, taken } = setup()
  gate.started('https://evil.example/login')
  answer('evil', { token: 'x' })
  answer('anilist', { token: 'x' })
  assert.deepEqual(taken, [])
})

console.log(`signInGate selftest: ${passed} passed`)
