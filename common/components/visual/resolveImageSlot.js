/**
 * SmartImage's image list holds addresses and things that give one later: a function, a promise, or a list of further entries. A list
 * replaces its slot, and the entry then in the slot can be a function again (the details banner: Kitsu's covers, empty for a show Kitsu
 * doesn't know, then the episode thumbnail's function), so this goes on until it has an address. It used to stop after one round and
 * the page asked for the function's own source text as an image address.
 * @param {any[]} list changed in place when a list replaces a slot
 * @param {number} index
 * @returns {Promise<any>} the slot's address, or undefined when it has none (its function failed, or the list ran out)
 */
export async function resolveImageSlot (list, index) {
  let image = list[index]
  try {
    while (typeof image === 'function' || typeof image?.then === 'function' || Array.isArray(image)) {
      if (typeof image === 'function') image = image()
      else if (Array.isArray(image)) {
        list.splice(index, 1, ...image.filter(Boolean))
        image = list[index]
      } else image = await image
    }
  } catch { return undefined }
  return image || undefined
}
