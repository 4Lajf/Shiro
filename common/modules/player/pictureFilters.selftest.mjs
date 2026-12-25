import assert from 'node:assert/strict'
import { askForFilters } from './pictureFilters.js'

const filters = { ok: true, supported: true }
const none = { ok: false, supported: false }
const closing = { ok: false, error: 'Player shutting down' }
for (const [answers, asked, answer] of [[[filters], 1, filters], [[none], 1, none], [[null, filters], 2, filters], [[closing, filters], 2, filters], [[null, closing, null, filters], 4, filters], [[null, null], 4, null], [[closing, closing], 4, null]]) {
  let count = 0
  assert.equal(await askForFilters(async () => { const one = answers[count++]; if (!one) throw new Error('busy'); return one }, { waitMs: 1 }), answer)
  assert.equal(count, asked)
}

// Nobody waits any more: it is not asked again, and an answer that still comes is of no use.
for (const late of [closing, filters]) for (const nth of [1, 2, 3, 4]) {
  const left = new AbortController()
  let count = 0
  assert.equal(await askForFilters(async () => { if (++count < nth) return closing; left.abort(); return late }, { waitMs: 1, signal: left.signal }), null)
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(count, nth)
}

{ // Also while it waits to ask again: at once.
  const left = new AbortController()
  let count = 0
  const from = Date.now()
  setTimeout(() => left.abort(), 20)
  assert.equal(await askForFilters(async () => { count++; return closing }, { waitMs: 5000, signal: left.signal }), null)
  assert.deepEqual([count, Date.now() - from < 2000], [1, true])
}

console.log('pictureFilters selftest passed')
