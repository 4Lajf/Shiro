import assert from 'node:assert/strict'
import { askForFilters } from './pictureFilters.js'

const filters = { ok: true, supported: true }
const none = { ok: false, supported: false }
const closing = { ok: false, error: 'Player shutting down' }
for (const [answers, asked, answer] of [[[filters], 1, filters], [[none], 1, none], [[null, filters], 2, filters], [[closing, filters], 2, filters], [[null, closing, null, filters], 4, filters], [[null, null], 4, null], [[closing, closing], 4, null]]) {
  let count = 0
  assert.equal(await askForFilters(async () => { const one = answers[count++]; if (!one) throw new Error('busy'); return one }, 1), answer)
  assert.equal(count, asked)
}

console.log('pictureFilters selftest passed')
