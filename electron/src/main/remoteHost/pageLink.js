import crypto from 'node:crypto'

/**
 * What the server has to tell or ask the app's page. The server answers devices as soon as the app's process runs, seconds before
 * the page listens, and a message sent to a page that does not listen yet is lost without an error: until then they are kept here.
 *
 * @param {(channel: string, payload: any) => boolean} send Hands a message to the page; false when there is no window.
 */
export function createPageLink (send) {
  let isListening = false
  /** @type {Array<{ channel: string, payload: any, jobId?: string }>} */
  let kept = []
  /** @type {Map<string, { resolve: Function, timer: any }>} */
  const asked = new Map()

  function answer (jobId, result) {
    const job = asked.get(jobId)
    if (!job) return
    clearTimeout(job.timer)
    asked.delete(jobId)
    job.resolve(result)
  }

  function deliver ({ channel, payload, jobId }) {
    if (jobId && !asked.has(jobId)) return // the device was already told that it took too long
    if (!send(channel, payload) && jobId) answer(jobId, { ok: false, statusCode: 503, error: 'Shiro desktop window is not ready' })
  }

  function post (message) {
    if (isListening) deliver(message)
    else kept.push(message)
  }

  return {
    /** The page listens (again): it gets what was kept, in order. */
    opened () {
      isListening = true
      const messages = kept
      kept = []
      for (const message of messages) deliver(message)
    },
    /** The page is being loaded (again). */
    closed () { isListening = false },
    tell: (channel, payload) => post({ channel, payload }),
    /** Resolves with the page's answer. The time limit includes the wait for the page. */
    ask: (channel, fields, { timeoutMs, timeoutError }) => new Promise((resolve) => {
      const jobId = crypto.randomUUID()
      const timer = setTimeout(() => answer(jobId, { ok: false, statusCode: 504, error: timeoutError }), timeoutMs)
      timer.unref?.()
      asked.set(jobId, { resolve, timer })
      post({ channel, payload: { jobId, ...fields }, jobId })
    }),
    answer,
    /** The app is closing: whoever still waits is told. */
    destroy () {
      for (const jobId of [...asked.keys()]) answer(jobId, { ok: false, statusCode: 503, error: 'Shiro PC is closing' })
      kept = []
    }
  }
}
