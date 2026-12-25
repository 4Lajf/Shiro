/**
 * Asks the player which picture filters this device can run, again when the answer is an error or does not say (a player that is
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
  // A player that is still busy with a film can need a while.
  for (const times of [1, 4, 10]) {
    const answer = await ask()
    if (answer) return answer
    await new Promise((resolve) => setTimeout(resolve, waitMs * times))
  }
  return ask()
}
