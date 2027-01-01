/**
 * A time limit that holds on every device. Android's request layer (CapacitorHttp) hands a request that sends something to native code
 * without its AbortSignal and without a limit of its own, so a limit made of the signal alone never ends it there: the waiting
 * itself ends here, and the signal only stops the request where it can.
 * @template T
 * @param {number} ms
 * @param {(signal: AbortSignal) => Promise<T>} run the request and the reading of its answer
 * @returns {Promise<T>}
 */
export function withinTime (ms, run) {
  const controller = new AbortController()
  let timer
  const late = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(Object.assign(new Error('The site took too long to answer'), { name: 'TimeoutError' }))
      controller.abort()
    }, ms)
  })
  return Promise.race([(async () => run(controller.signal))(), late]).finally(() => clearTimeout(timer))
}

/**
 * `fetch` with one limit for the answer and its text: an answer that stops in the middle ends as well.
 * @param {number} ms
 * @param {string} url
 * @param {RequestInit} [options]
 * @param {typeof fetch} [fetchImpl]
 */
export function fetchWithin (ms, url, options = {}, fetchImpl = globalThis.fetch) {
  return withinTime(ms, async (signal) => {
    const res = await fetchImpl(url, { ...options, signal })
    if (typeof res?.text !== 'function') return res // offline: networking.js answers without a page
    const text = await res.text()
    return { ok: res.ok, status: res.status, statusText: res.statusText, headers: res.headers, text: async () => text, json: async () => JSON.parse(text) }
  })
}
