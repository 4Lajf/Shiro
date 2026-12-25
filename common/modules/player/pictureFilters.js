/**
 * Asks the player which picture filters this device can run, again when the answer is an error or does not say (a player that is
 * closing): a TV offers none until it knows.
 * @template {{ supported?: boolean }} T
 * @param {() => Promise<T>} list
 * @param {{ waitMs?: number, signal?: AbortSignal }} [o] `signal`: nobody waits for the answer any more
 * @returns {Promise<T | null>}
 */
export async function askForFilters (list, { waitMs = 2000, signal } = {}) {
  const ask = async () => {
    try {
      const answer = await list()
      return typeof answer?.supported === 'boolean' ? answer : null
    } catch { return null }
  }
  // A player that is still busy with a film can need a while.
  for (const times of [1, 4, 10]) {
    const answer = await ask()
    if (signal?.aborted) return null
    if (answer) return answer
    await new Promise((resolve) => {
      const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(undefined) }
      const timer = setTimeout(done, waitMs * times)
      signal?.addEventListener('abort', done, { once: true })
    })
    if (signal?.aborted) return null
  }
  const answer = await ask()
  return signal?.aborted ? null : answer
}
