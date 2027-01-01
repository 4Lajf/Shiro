// "Show error details" (owner 2026-11-11: "actually show raw errors behind a toggle for the entire app for easier reporting bugs
// and debugging"): off, the viewer reads the app's own line and nothing else; on, the raw error is under that line with a Copy
// button, and never in its place. The rules (common/modules/errorDetailsCore.js).
// Run: node --experimental-default-type=module scripts/error-details-selftest.mjs
import assert from 'node:assert/strict'
import { rawText, popupOptions, detailsToCopy, RAW_MAX } from '../common/modules/errorDetailsCore.js'

// ---- an error as text ----
assert.equal(rawText(new TypeError("Cannot read properties of undefined (reading 'MediaListCollection')")), "TypeError: Cannot read properties of undefined (reading 'MediaListCollection')")
assert.equal(rawText(new Error('boom')), 'boom')
assert.equal(rawText({ status: 429, message: 'Too Many Requests.' }), 'HTTP 429 · Too Many Requests.')
assert.equal(rawText({ status: 503, statusText: 'Service Unavailable', url: 'https://graphql.anilist.co/' }), 'HTTP 503 Service Unavailable · https://graphql.anilist.co/')
assert.equal(rawText('Error: ECONNRESET at TCP.onStreamRead'), 'Error: ECONNRESET at TCP.onStreamRead')
assert.equal(rawText({ reason: 'usenet_not_ready', n: 2 }), '{"reason":"usenet_not_ready","n":2}')
assert.equal(rawText(['Search Failed: Failed making request to Anilist! Try again in a minute.', { status: 500, message: 'Internal Server Error' }]), 'Search Failed: Failed making request to Anilist! Try again in a minute.\nHTTP 500 · Internal Server Error')
for (const none of [null, undefined, '', false, {}, [], '   ']) assert.equal(rawText(none), '', JSON.stringify(none))
assert.equal(rawText('x'.repeat(RAW_MAX + 50)).length, RAW_MAX + 1, 'a long text is cut')

// ---- a pop-up message ----
const copied = []
const copy = (t) => copied.push(t)
const asked = { description: 'Could not download this episode. Try again, or choose a download yourself.', raw: new Error('rank 502'), duration: 5000 }
// Off: exactly what the app showed before, and the raw error is not handed to the pop-up at all.
const off = popupOptions('Sousou no Frieren', asked, { on: false, copy })
assert.deepEqual(off, { description: asked.description, duration: 5000 })
assert.ok(!('raw' in off) && !('action' in off))
// On: the app's own line first, the raw text under it, a Copy button, time to read it.
const on = popupOptions('Sousou no Frieren', asked, { on: true, copy })
assert.equal(on.description, 'Could not download this episode. Try again, or choose a download yourself.\nrank 502')
assert.ok(on.description.startsWith(asked.description), 'the raw text never replaces the own line')
assert.equal(on.action.label, 'Copy')
assert.equal(on.duration, 15_000)
assert.ok(!('raw' in on))
let prevented = false
on.action.onClick({ preventDefault: () => { prevented = true } })
assert.ok(prevented, 'pressing Copy leaves the message open')
assert.deepEqual(copied, ['Sousou no Frieren\nCould not download this episode. Try again, or choose a download yourself.\nrank 502'])
// A message with no description gets the raw text as its second line; one that already says the raw text is left alone.
assert.equal(popupOptions('Failed to sign in with AniList. Please try again.', { raw: [{ message: 'Invalid token', status: 400 }] }, { on: true, copy }).description, 'HTTP 400 · Invalid token')
assert.deepEqual(popupOptions('Downloads', { description: 'No peers found, try using a different torrent.', raw: 'No peers found, try using a different torrent.' }, { on: true, copy }), { description: 'No peers found, try using a different torrent.' })
// A message's own button stays; a longer stay stays; nothing raw: nothing added.
const own = { label: 'Retry', onClick () {} }
assert.equal(popupOptions('t', { raw: 'x', action: own, duration: Infinity }, { on: true, copy }).action, own)
assert.equal(popupOptions('t', { raw: 'x', duration: Infinity }, { on: true, copy }).duration, Infinity)
assert.deepEqual(popupOptions('t', { description: 'd', raw: null }, { on: true, copy }), { description: 'd' })
// Options without `raw`, or no options: handed on untouched (every other pop-up of the app).
const plain = { description: 'd' }
assert.equal(popupOptions('t', plain, { on: true, copy }), plain)
assert.equal(popupOptions('t', undefined, { on: true, copy }), undefined)
assert.equal(detailsToCopy('Title', 'Line', 'raw'), 'Title\nLine\nraw')

// B2-6: rawText scrubs bearer tokens and token query params before displaying/copying error details.
const scrubbed = rawText(new Error('GET http://100.64.0.1:8789/remote/v1/stream/abc?token=superSecretRemoteTok123 failed with Bearer eyJsecret.jwt.token'))
assert.equal(scrubbed.includes('superSecretRemoteTok123'), false, 'query token must be redacted in error details')
assert.equal(scrubbed.includes('eyJsecret.jwt.token'), false, 'Bearer token must be redacted in error details')

// ---- "Pop-up messages" (common/modules/popupMessagesCore.js) ----
{
  const { applyPopupChoice, ANSWER_MS } = await import('../common/modules/popupMessagesCore.js')
  const shown = []
  const closed = []
  const toast = { dismiss: (id) => { closed.push(id) }, promise: (work, opts) => { shown.push(['promise', opts.loading, opts.success, opts.error]) } }
  for (const kind of ['error', 'warning', 'success', 'info', 'message', 'loading']) toast[kind] = (title, opts) => { shown.push([kind, title, opts]); return opts?.id ?? 'new' }
  let level = 'All'
  let sincePress = Infinity
  applyPopupChoice(toast, { level: () => level, sincePress: () => sincePress })
  const kinds = (opts) => {
    shown.length = 0
    for (const kind of ['error', 'warning', 'success', 'info', 'message', 'loading']) toast[kind]('t', opts)
    return shown.map(([kind]) => kind).join(' ')
  }
  const all = 'error warning success info message loading'
  for (const [choice, byItself, afterPress] of [['All', all, all], [undefined, all, all], ['Warnings / Successes', 'warning success', 'error warning success info message'], ['Errors', 'error', 'error warning info message'], ['None', '', 'error warning info message']]) {
    level = choice
    sincePress = ANSWER_MS + 1
    assert.equal(kinds(), byItself, `${choice}, by itself`)
    sincePress = 2_000
    assert.equal(kinds(), afterPress, `${choice}, after a press`)
  }
  level = 'None'
  sincePress = Infinity
  for (const opts of [{ action: {} }, { cancel: {} }, { always: true }]) assert.equal(kinds(opts), all, 'a question, or what the viewer has to know')
  assert.ok(shown.every(([, , opts]) => !('always' in opts)))
  assert.equal(kinds({ duration: Infinity }), 'error', 'one that stays until it is closed')
  // Progress that was left out: its good end too, its failure not, however long it took. And never an empty id, which closes everything.
  shown.length = 0
  const id = toast.loading('Downloading')
  assert.ok(id)
  toast.error('It failed', { id })
  assert.deepEqual(shown.map(([kind]) => kind), ['error'])
  toast.success('Done', { id: 'on-screen' })
  assert.ok(closed.includes('on-screen'), 'the one it would have replaced does not stay')
  shown.length = 0
  toast.promise(null, { loading: 'l', success: 's', error: 'e' })
  assert.deepEqual(shown, [['promise', undefined, undefined, 'e']])
}

console.log('error-details selftest: PASS')
