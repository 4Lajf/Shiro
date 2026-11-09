import assert from 'node:assert/strict'
import { resolveImageSlot } from './resolveImageSlot.js'

// The details banner of a show Kitsu doesn't know: Kitsu's list comes back empty, so the episode thumbnail's function moves into the
// slot. It has to be called, never handed on as an address.
{
  const list = [() => Promise.resolve([null, undefined]), () => Promise.resolve('thumb.jpg')]
  assert.equal(await resolveImageSlot(list, 0), 'thumb.jpg')
  assert.equal(list.length, 1)
}
// A plain address, a promise, a function.
assert.equal(await resolveImageSlot(['a.jpg'], 0), 'a.jpg')
assert.equal(await resolveImageSlot([Promise.resolve('b.jpg')], 0), 'b.jpg')
assert.equal(await resolveImageSlot([() => 'c.jpg'], 0), 'c.jpg')
// A list spreads into its slot and keeps the rest of the list behind it.
{
  const list = [() => Promise.resolve(['d.jpg', 'e.jpg']), 'f.jpg']
  assert.equal(await resolveImageSlot(list, 0), 'd.jpg')
  assert.deepEqual(list, ['d.jpg', 'e.jpg', 'f.jpg'])
}
// Lists and functions nested in each other.
assert.equal(await resolveImageSlot([() => [() => [() => Promise.resolve('g.jpg')]]], 0), 'g.jpg')
// Nothing there: no address at all, so nothing is requested.
assert.equal(await resolveImageSlot([], 0), undefined)
assert.equal(await resolveImageSlot([() => Promise.resolve(undefined)], 0), undefined)
assert.equal(await resolveImageSlot([() => Promise.resolve([])], 0), undefined)
assert.equal(await resolveImageSlot([() => Promise.reject(new Error('down'))], 0), undefined)
assert.equal(await resolveImageSlot([() => { throw new Error('down') }], 0), undefined)

console.log('resolveImageSlot selftest passed')
