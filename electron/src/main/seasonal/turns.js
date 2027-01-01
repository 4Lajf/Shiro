/**
 * One built-in Usenet download at a time: an account allows a fixed number of connections, and one download uses them. The others
 * wait for their turn, those the viewer asked for by hand before the automatic ones.
 */
export function createTurns () {
  /** @type {Array<{ automatic: boolean, go: (isMine: boolean) => void }>} */
  const waiting = []
  let isTaken = false
  return {
    get isTaken () { return isTaken },
    /**
     * @param {{ automatic?: boolean, signal: AbortSignal }} o
     * @returns {Promise<boolean>} true once it is this one's turn (then `done` must be called); false when it was stopped before
     */
    take ({ automatic = false, signal }) {
      if (signal.aborted) return Promise.resolve(false)
      if (!isTaken) {
        isTaken = true
        return Promise.resolve(true)
      }
      return new Promise((resolve) => {
        const stopped = () => {
          waiting.splice(waiting.indexOf(one), 1)
          resolve(false)
        }
        const one = { automatic, go: (isMine) => { signal.removeEventListener('abort', stopped); resolve(isMine) } }
        const at = automatic ? -1 : waiting.findIndex((other) => other.automatic)
        waiting.splice(at < 0 ? waiting.length : at, 0, one)
        signal.addEventListener('abort', stopped, { once: true })
      })
    },
    done () {
      const next = waiting.shift()
      if (next) next.go(true)
      else isTaken = false
    }
  }
}
