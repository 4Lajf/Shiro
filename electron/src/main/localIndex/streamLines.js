/** No list comes near this: a line that goes on for longer is not one, and would take all the memory there is. */
const MAX_LINE = 32e6

/**
 * For answers that come bit by bit and can take minutes: given up when nothing comes for a while, not after a fixed time.
 * @param {number} totalMs how long all of it may take at most
 */
export function silenceLimit (totalMs) {
  const ends = new AbortController()
  const until = Date.now() + totalMs // real time, like the timers
  let timer = null
  const pause = () => clearTimeout(timer)
  const giveUp = () => ends.abort(new DOMException('No answer in time', 'TimeoutError'))
  return {
    signal: ends.signal,
    /** From now on something has to come within `ms`. */
    waitFor (ms) {
      pause()
      const left = until - Date.now()
      if (left <= 0) return giveUp() // at once: with something always there to read a timer would never get its turn
      timer = setTimeout(giveUp, Math.max(0, Math.min(ms, left)))
    },
    /** It is not the server that is waited for now. */
    pause,
    /** Nobody waits for it any more. */
    giveUp,
    /** All the time there was is used up, also when it went on bringing something. */
    isOver: () => Date.now() >= until
  }
}

/**
 * All of an answer, however long it takes on a slow connection, as long as something of it keeps coming.
 * @param {Response} res
 * @param {ReturnType<typeof silenceLimit>} limit
 * @param {number} idleMs how long it may be silent
 * @returns {Promise<any>}
 */
export async function jsonOf (res, limit, idleMs) {
  if (!res.body?.[Symbol.asyncIterator]) return res.json()
  const decoder = new TextDecoder()
  let text = ''
  limit.waitFor(idleMs)
  try {
    for await (const chunk of res.body) {
      limit.waitFor(idleMs)
      text += decoder.decode(chunk, { stream: true })
      if (text.length > MAX_LINE) throw new Error('The answer is too long')
    }
    limit.signal.throwIfAborted()
  } finally { limit.pause() }
  return JSON.parse(text + decoder.decode())
}

/**
 * The lines of an answer as they come, so that no more than one has to be kept. The time taken to deal with one does not count as silence.
 * @param {AsyncIterable<Uint8Array>} body
 * @param {ReturnType<typeof silenceLimit>} limit
 * @param {number} idleMs how long it may be silent; 0 when whoever takes the lines sees to that
 * @param {() => void} onCut the connection was lost on the way; what came of the last line is not given then
 */
export async function * linesOf (body, limit, idleMs, onCut, { maxLine = MAX_LINE, onChunk = () => {} } = {}) {
  const decoder = new TextDecoder()
  /** @type {string[]} the pieces of a line that has not ended yet */
  let pieces = []
  let length = 0
  try {
    if (idleMs) limit.waitFor(idleMs)
    for await (const chunk of body) {
      if (idleMs) limit.pause()
      onChunk() // a long line can take a while on a slow connection
      const [first, ...others] = decoder.decode(chunk, { stream: true }).split('\n')
      pieces.push(first)
      length += first.length
      if (length > maxLine) return onCut()
      if (others.length) {
        const rest = others.pop() || ''
        yield pieces.join('')
        for (const line of others) {
          if (line.length > maxLine) return onCut()
          yield line
        }
        pieces = [rest]
        length = rest.length
        if (length > maxLine) return onCut()
      }
      if (idleMs) limit.waitFor(idleMs)
      limit.signal.throwIfAborted()
    }
  } catch {
    return onCut()
  } finally {
    limit.pause()
  }
  pieces.push(decoder.decode()) // what is left of a letter
  const last = pieces.join('')
  if (last) yield last
}
