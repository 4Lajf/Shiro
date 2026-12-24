/**
 * For answers that come bit by bit and can take minutes: given up when nothing comes for a while, not after a fixed time.
 * @param {number} totalMs how long all of it may take at most
 */
export function silenceLimit (totalMs) {
  const ends = new AbortController()
  const until = Date.now() + totalMs // real time, like the timers
  let timer = null
  const pause = () => clearTimeout(timer)
  return {
    signal: ends.signal,
    /** From now on something has to come within `ms`. */
    waitFor (ms) {
      pause()
      timer = setTimeout(() => ends.abort(new DOMException('No answer in time', 'TimeoutError')), Math.max(0, Math.min(ms, until - Date.now())))
    },
    /** It is not the server that is waited for now. */
    pause
  }
}

/**
 * The lines of an answer as they come, so that no more than one has to be kept. The time taken to deal with one does not count as silence.
 * @param {AsyncIterable<Uint8Array>} body
 * @param {ReturnType<typeof silenceLimit>} limit
 * @param {number} idleMs
 * @param {() => void} onCut the connection was lost on the way; what came of the last line is not given then
 */
export async function * linesOf (body, limit, idleMs, onCut) {
  const decoder = new TextDecoder()
  let rest = ''
  try {
    limit.waitFor(idleMs)
    for await (const chunk of body) {
      limit.pause()
      const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n')
      rest = lines.pop() || ''
      yield * lines
      limit.waitFor(idleMs)
    }
  } catch {
    return onCut()
  } finally {
    limit.pause()
  }
  if (rest) yield rest
}
