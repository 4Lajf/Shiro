import assert from 'node:assert/strict'
import { askForFilters } from './pictureFilters.js'

for (const [errors, asked, answer] of [[0, 1, 'filters'], [1, 2, 'filters'], [9, 2, null]]) {
  let count = 0
  assert.equal(await askForFilters(async () => { if (count++ < errors) throw new Error('busy'); return 'filters' }, 1), answer)
  assert.equal(count, asked)
}

console.log('pictureFilters selftest passed')
