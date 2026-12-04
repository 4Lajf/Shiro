/**
 * Pure multi-select state transitions for the Downloads list (Ctrl/Cmd toggle, Shift range, Ctrl+Shift additive range,
 * select-all, and pruning when rows change or filter narrows).
 */

/**
 * Compute the next selection state after a row click.
 *
 * @param {{ selected: Set<string>, anchor: string | null }} state
 * @param {{ hash: string, orderedHashes: string[], ctrl?: boolean, shift?: boolean }} action
 * @returns {{ selected: Set<string>, anchor: string | null, handled: boolean }}
 */
export function applyRowSelection (state, { hash, orderedHashes, ctrl = false, shift = false }) {
  const current = state?.selected instanceof Set ? state.selected : new Set()
  const anchor = state?.anchor ?? null
  if (!hash) return { selected: new Set(current), anchor, handled: false }

  if (shift) {
    const targetIdx = orderedHashes.indexOf(hash)
    if (targetIdx === -1) return { selected: new Set(current), anchor, handled: true }
    const anchorIdx = anchor != null ? orderedHashes.indexOf(anchor) : -1
    const startIdx = anchorIdx >= 0 ? anchorIdx : targetIdx
    const [from, to] = startIdx <= targetIdx ? [startIdx, targetIdx] : [targetIdx, startIdx]
    const next = ctrl ? new Set(current) : new Set()
    for (let i = from; i <= to; i++) {
      if (orderedHashes[i]) next.add(orderedHashes[i])
    }
    return { selected: next, anchor: anchorIdx >= 0 ? anchor : hash, handled: true }
  }

  if (ctrl) {
    const next = new Set(current)
    if (next.has(hash)) next.delete(hash)
    else next.add(hash)
    return { selected: next, anchor: hash, handled: true }
  }

  // Plain click: remember this row as the Shift-click anchor. If rows were selected, clear selection cleanly
  // without toggling unfold; if nothing was selected, let normal click-to-unfold run (handled: false).
  if (current.size > 0) {
    return { selected: new Set(), anchor: hash, handled: true }
  }
  return { selected: new Set(), anchor: hash, handled: false }
}

/**
 * Remove any selected hashes that are no longer present in the visible list.
 *
 * @param {{ selected: Set<string>, anchor: string | null }} state
 * @param {string[]} orderedHashes
 * @returns {{ selected: Set<string>, anchor: string | null }}
 */
export function pruneSelection (state, orderedHashes) {
  const current = state?.selected instanceof Set ? state.selected : new Set()
  const anchor = state?.anchor ?? null
  const valid = new Set(orderedHashes.filter(Boolean))
  let changed = false
  const next = new Set()
  for (const h of current) {
    if (valid.has(h)) next.add(h)
    else changed = true
  }
  const nextAnchor = anchor && valid.has(anchor) ? anchor : null
  if (!changed && nextAnchor === anchor) return { selected: current, anchor }
  return { selected: next, anchor: nextAnchor }
}
