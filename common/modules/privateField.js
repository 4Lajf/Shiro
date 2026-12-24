/**
 * Svelte action for a text field that hides what stands in it once that is private. What makes a value private can be typed letter by
 * letter (the path of an index address), so the field never changes while someone is writing in it, only when they leave it.
 * @param {HTMLInputElement} node
 * @param {boolean} isPrivate
 */
export function privateField (node, isPrivate) {
  let hide = isPrivate
  const apply = () => { if (node.ownerDocument.activeElement !== node) node.type = hide ? 'password' : 'text' }
  apply()
  node.addEventListener('blur', apply)
  return {
    /** @param {boolean} next */
    update (next) { hide = next; apply() },
    destroy () { node.removeEventListener('blur', apply) }
  }
}
