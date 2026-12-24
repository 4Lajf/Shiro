/**
 * Asks the player which picture filters this device can run, once more when the first answer is an error or does not say (a player that is
 * closing): a TV offers none until it knows.
 * @template {{ supported?: boolean }} T
 * @param {() => Promise<T>} list
 * @param {number} [waitMs]
 * @returns {Promise<T | null>}
 */
export async function askForFilters (list, waitMs = 2000) {
  const ask = async () => {
    try {
      const answer = await list()
      return typeof answer?.supported === 'boolean' ? answer : null
    } catch { return null }
  }
  const first = await ask()
  if (first) return first
  await new Promise((resolve) => setTimeout(resolve, waitMs))
  return ask()
}
