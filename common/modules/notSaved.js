/**
 * What the viewer is told when this device did not take a change (its storage is full): the change is taken back, as on the list kept on
 * this device (localList.js). Shown as kept, it was gone at the next start.
 */
import { toast } from 'svelte-sonner'

/** @type {Set<string>} */
const told = new Set()

/**
 * @param {string} title what was not saved
 * @param {{ isByItself?: boolean }} [o] `isByItself`: nobody pressed for it. Such a change is tried again and again: said once.
 */
export function tellNotSaved (title, { isByItself = false } = {}) {
  if (isByItself && told.has(title)) return
  told.add(title)
  toast.error(title, { id: `not-saved-${title}`, description: 'The last change was not kept. This device may be out of room for it.', duration: 60_000, always: true })
}
