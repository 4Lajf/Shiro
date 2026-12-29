/**
 * Unit selftest for `scrollFade.js` and `dialogActions.js` input modality helpers.
 * Run: node --experimental-default-type=module common/modules/lib/scrollFade.selftest.mjs
 */
import assert from 'node:assert/strict'
import { computeScrollFade } from './scrollFade.js'
import { isTextInput, _setInputModalityForTest, wasPointerInteraction } from './dialogActions.js'

// 1. computeScrollFade boundary behavior
assert.deepEqual(computeScrollFade(0, 200, 0), { top: false, bottom: false })
assert.deepEqual(computeScrollFade(0, 200, 200), { top: false, bottom: false })
assert.deepEqual(computeScrollFade(0, 202, 200), { top: false, bottom: false })
assert.deepEqual(computeScrollFade(0, 400, 200), { top: false, bottom: true })
assert.deepEqual(computeScrollFade(1, 400, 200), { top: false, bottom: true })
assert.deepEqual(computeScrollFade(3, 400, 200), { top: true, bottom: true })
assert.deepEqual(computeScrollFade(198, 400, 200), { top: true, bottom: false })
assert.deepEqual(computeScrollFade(200, 400, 200), { top: true, bottom: false })

// 2. isTextInput
assert.equal(isTextInput(null), false)
assert.equal(isTextInput({ tagName: 'BUTTON' }), false)
assert.equal(isTextInput({ tagName: 'TEXTAREA' }), true)
assert.equal(isTextInput({ tagName: 'DIV', isContentEditable: true }), true)
assert.equal(isTextInput({ tagName: 'INPUT', type: 'text' }), true)
assert.equal(isTextInput({ tagName: 'INPUT', type: 'search' }), true)
assert.equal(isTextInput({ tagName: 'INPUT', type: 'number' }), true)
assert.equal(isTextInput({ tagName: 'INPUT', type: 'checkbox' }), false)
assert.equal(isTextInput({ tagName: 'INPUT', type: 'range' }), false)

// 3. Modality tracking respects TV and gamepad classes
_setInputModalityForTest('pointer')
assert.equal(wasPointerInteraction(), true)
_setInputModalityForTest('keyboard')
assert.equal(wasPointerInteraction(), false)

const mockClassList = (...names) => ({ contains: (name) => names.includes(name) })
const prevDoc = globalThis.document
try {
  globalThis.document = { documentElement: { classList: mockClassList('tv') } }
  _setInputModalityForTest('pointer')
  assert.equal(wasPointerInteraction(), false)

  globalThis.document = { documentElement: { classList: mockClassList('gamepad-nav') } }
  assert.equal(wasPointerInteraction(), false)

  globalThis.document = { documentElement: { classList: mockClassList('phone') } }
  assert.equal(wasPointerInteraction(), true)
} finally {
  if (prevDoc === undefined) delete globalThis.document
  else globalThis.document = prevDoc
}

console.log('scrollFade & dialogActions selftest: ok')
