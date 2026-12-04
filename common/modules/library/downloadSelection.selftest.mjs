import assert from 'node:assert/strict'
import { applyRowSelection, pruneSelection } from './downloadSelection.js'

const hashes = ['h1', 'h2', 'h3', 'h4', 'h5']

// Plain click with no active selection: does not swallow unfold, sets Shift-click anchor.
{
  const r = applyRowSelection({ selected: new Set(), anchor: null }, { hash: 'h2', orderedHashes: hashes })
  assert.equal(r.handled, false)
  assert.deepEqual([...r.selected], [])
  assert.equal(r.anchor, 'h2')

  // Shift+click after plain click selects range from anchor (h2..h4).
  const r2 = applyRowSelection(r, { hash: 'h4', orderedHashes: hashes, shift: true })
  assert.equal(r2.handled, true)
  assert.deepEqual([...r2.selected], ['h2', 'h3', 'h4'])
  assert.equal(r2.anchor, 'h2')

  // Shift+click upward from same anchor (h2..h1).
  const r3 = applyRowSelection(r2, { hash: 'h1', orderedHashes: hashes, shift: true })
  assert.equal(r3.handled, true)
  assert.deepEqual([...r3.selected], ['h1', 'h2'])
  assert.equal(r3.anchor, 'h2')
}

// Ctrl+click toggles individual rows and moves anchor.
{
  let s = { selected: new Set(), anchor: null }
  s = applyRowSelection(s, { hash: 'h1', orderedHashes: hashes, ctrl: true })
  assert.equal(s.handled, true)
  assert.deepEqual([...s.selected], ['h1'])
  assert.equal(s.anchor, 'h1')

  s = applyRowSelection(s, { hash: 'h3', orderedHashes: hashes, ctrl: true })
  assert.deepEqual([...s.selected], ['h1', 'h3'])
  assert.equal(s.anchor, 'h3')

  // Ctrl+Shift+click adds range to existing selection instead of replacing.
  s = applyRowSelection(s, { hash: 'h5', orderedHashes: hashes, ctrl: true, shift: true })
  assert.deepEqual([...s.selected], ['h1', 'h3', 'h4', 'h5'])

  // Ctrl+click on an already-selected row deselects it.
  s = applyRowSelection(s, { hash: 'h3', orderedHashes: hashes, ctrl: true })
  assert.deepEqual([...s.selected], ['h1', 'h4', 'h5'])

  // Plain click while rows are selected clears selection without unfolding.
  const cleared = applyRowSelection(s, { hash: 'h2', orderedHashes: hashes })
  assert.equal(cleared.handled, true)
  assert.deepEqual([...cleared.selected], [])
  assert.equal(cleared.anchor, 'h2')
}

// Pruning drops removed/filtered-out hashes and stale anchors.
{
  const pruned = pruneSelection({ selected: new Set(['h1', 'h3', 'h9']), anchor: 'h9' }, ['h1', 'h2', 'h3'])
  assert.deepEqual([...pruned.selected], ['h1', 'h3'])
  assert.equal(pruned.anchor, null)
}

console.log('downloadSelection selftest passed')
