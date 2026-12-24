/**
 * Reading an answer line by line (streamLines.js): what is given of it, and when it is given up.
 * Run: node --experimental-default-type=module electron/src/main/localIndex/streamLines.selftest.mjs
 */
import assert from 'node:assert/strict'
import { silenceLimit, linesOf } from './streamLines.js'

const bytes = new TextEncoder()
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** @param {AsyncIterable<Uint8Array>} body */
async function read (body, { totalMs = 5000, idleMs = 1000, maxLine = undefined, each = async () => {} } = {}) {
  const limit = silenceLimit(totalMs)
  const o = { lines: [], isCut: false, limit }
  for await (const line of linesOf(body, limit, idleMs, () => { o.isCut = true }, { maxLine })) { o.lines.push(line); await each() }
  return o
}
const from = async function * (...chunks) { for (const chunk of chunks) yield typeof chunk === 'string' ? bytes.encode(chunk) : chunk }

{ // however it is cut into pieces, in the middle of a letter as well
  const text = 'zażółć\n\n{"a":1}\nkoniec'
  const all = bytes.encode(text)
  for (let size = 1; size <= all.length; size++) {
    const chunks = []
    for (let at = 0; at < all.length; at += size) chunks.push(all.subarray(at, at + size))
    const { lines, isCut } = await read(from(...chunks))
    assert.deepEqual([lines, isCut], [text.split('\n'), false], `${size} bytes at a time`)
  }
  assert.deepEqual((await read(from('a\n'))).lines, ['a'])
  assert.deepEqual((await read(from())).lines, [])
}
{ // lost on the way: the lines before it, not what came of the last one
  const { lines, isCut } = await read((async function * () { yield bytes.encode('a\nb\nc'); throw new Error('ECONNRESET') })())
  assert.deepEqual([lines, isCut], [['a', 'b'], true])
}
{ // a line without an end
  let sent = 0
  const { lines, isCut } = await read((async function * () { yield bytes.encode('a\n'); for (;;) { sent++; yield bytes.encode('x'.repeat(100)) } })(), { maxLine: 1000 })
  assert.deepEqual([lines, isCut, sent], [['a'], true, 11])
}
for (const text of [`ok\n${'x'.repeat(250)}\n`, `ok\n${'x'.repeat(250)}`]) { // also when all of it comes at once
  const { lines, isCut } = await read(from(text), { maxLine: 100 })
  assert.deepEqual([lines, isCut], [['ok'], true])
}
{ // always something there to read: it ends all the same
  const started = Date.now()
  const { isCut, limit } = await read((async function * () { for (;;) yield bytes.encode('a\n') })(), { totalMs: 100 })
  assert.deepEqual([isCut, limit.signal.reason?.name], [true, 'TimeoutError'])
  assert.ok(Date.now() - started < 3000)
}
{ // silence ends it, the time a line takes here does not
  const { lines, limit } = await read(from('a\nb\n', 'c\n'), { idleMs: 60, each: () => wait(90) })
  assert.deepEqual([lines, limit.signal.aborted], [['a', 'b', 'c'], false])
  const quiet = silenceLimit(5000)
  quiet.waitFor(30)
  await wait(100)
  assert.equal(quiet.signal.reason?.name, 'TimeoutError')
}

console.log('streamLines selftest passed')
