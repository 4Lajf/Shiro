/**
 * Asks the player which picture filters this device can run, once more when the first answer is an error: a TV offers none until it knows.
 * @template T
 * @param {() => Promise<T>} list
 * @param {number} [waitMs]
 * @returns {Promise<T | null>}
 */
export async function askForFilters (list, waitMs = 2000) {
  try { return await list() } catch {}
  await new Promise((resolve) => setTimeout(resolve, waitMs))
  try { return await list() } catch { return null }
}
