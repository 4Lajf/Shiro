/**
 * Selftest for Home carousel launch + 6-hour shuffling (`homeCarouselOrder.js`).
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module common/modules/homeCarouselOrder.selftest.mjs
 */
import assert from 'node:assert/strict'
import {
  SHUFFLED_HOME_SECTIONS,
  CAROUSEL_ROTATION_MS,
  seededShuffle,
  shuffleForSection,
  shufflePageResponse
} from './homeCarouselOrder.js'

assert.equal(CAROUSEL_ROTATION_MS, 6 * 60 * 60 * 1000)
assert.equal(SHUFFLED_HOME_SECTIONS.has('Sequels You Missed'), true)
assert.equal(SHUFFLED_HOME_SECTIONS.has('Planning List'), true)

const ids = Array.from({ length: 20 }, (_, i) => i + 1)

// Same seed + rotation is stable (cards don't jump during a session).
const a1 = shuffleForSection('Planning List', ids, { seed: 12345, rotation: 0 })
const a2 = shuffleForSection('Planning List', ids, { seed: 12345, rotation: 0 })
assert.deepEqual(a1, a2)
assert.deepEqual([...a1].sort((x, y) => x - y), ids, 'preserves all items')
assert.deepEqual(ids, Array.from({ length: 20 }, (_, i) => i + 1), 'does not mutate input')

// Different launch seed changes order.
const b = shuffleForSection('Planning List', ids, { seed: 99999, rotation: 0 })
assert.notDeepEqual(a1, b)

// Advancing the 6-hour rotation changes order for the same launch seed.
const c = shuffleForSection('Planning List', ids, { seed: 12345, rotation: 1 })
assert.notDeepEqual(a1, c)

// Different sections get independent orders.
const sequels = shuffleForSection('Sequels You Missed', ids, { seed: 12345, rotation: 0 })
assert.notDeepEqual(a1, sequels)

// shufflePageResponse shuffles media cleanly and leaves errors untouched.
const page = await shufflePageResponse(
  Promise.resolve({ data: { Page: { pageInfo: { hasNextPage: false }, media: ids.map((id) => ({ id })) } } }),
  'Sequels You Missed',
  { seed: 777, rotation: 0 }
)
assert.equal(page.data.Page.media.length, 20)
assert.deepEqual(page.data.Page.media.map((m) => m.id), shuffleForSection('Sequels You Missed', ids, { seed: 777, rotation: 0 }))

const errRes = await shufflePageResponse(Promise.resolve({ data: null, errors: [{ message: 'fail' }] }), 'Planning List')
assert.deepEqual(errRes, { data: null, errors: [{ message: 'fail' }] })

assert.deepEqual(seededShuffle([], 1), [])
assert.deepEqual(seededShuffle([42], 1), [42])

console.log('homeCarouselOrder selftest: ok')
