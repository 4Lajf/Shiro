/**
 * Per-host politeness of a strict benchmark run (transport v11, requirement R5).
 *
 * The cascade paces its own nyaa ladder (2 in flight, a 600 ms start gap), but lanes overlap
 * the post-cascade work of other rows (nyaa view existence checks, delivery-walk metadata), and
 * retries add attempts. This pacer bounds every NETWORK attempt the transport makes to a paced
 * host, across all lanes of a run: at most `maxInFlight` attempts in flight and at least
 * `startGapMs` between two attempt starts. Answers served from the response store never wait.
 *
 * In a lane run the coordinator owns the one pacer (benchmark-lanes.mjs) and workers ask it
 * over IPC; a single-process run uses a local pacer with the same policy. Pacing only changes
 * WHEN an attempt starts, never which requests are sent or which answers are used.
 *
 * A grant is not yet a start: a lane worker busy with a cascade may act on its grant late, and
 * two grants a gap apart could then start closer together. A caller that reports its start
 * (`acquire(host, signal, { reportsStart: true })`, then `release.started()` as it sends) holds
 * the next grant until that report, and the gap counts from the later of the grant and the
 * report, so the gap holds between actual starts.
 *
 * Nothing here is used by the Electron app.
 */

export const STRICT_HOST_PACING_VERSION = 'strict-host-pacing-v1'
/** nyaa.si and sukebei.nyaa.si are one operator: one shared budget, today's cascade pacing. */
export const STRICT_HOST_PACING = Object.freeze({
  version: STRICT_HOST_PACING_VERSION,
  groups: Object.freeze({
    nyaa: Object.freeze({ hosts: Object.freeze(['nyaa.si', 'sukebei.nyaa.si']), maxInFlight: 2, startGapMs: 600 })
  })
})

/**
 * The pacing group of a hostname, or null for an unpaced host.
 * @param {string} host @param {{ groups: Record<string, { hosts: readonly string[] }> }} [pacing]
 */
export function hostPacingGroup (host, pacing = STRICT_HOST_PACING) {
  const name = String(host || '').toLowerCase().replace(/\.$/, '')
  for (const [group, config] of Object.entries(pacing.groups || {})) {
    if (config.hosts.some(entry => name === entry || name.endsWith(`.${entry}`))) return group
  }
  return null
}

/** Hostname of a URL (lower-case), or '' when it does not parse. */
export function pacingHostOf (url) {
  try { return new URL(String(url)).hostname.toLowerCase() } catch (_) { return '' }
}

const abortReason = signal => signal?.reason instanceof Error
  ? signal.reason
  : Object.assign(new Error('host_slot_aborted'), { name: 'AbortError' })

/**
 * A FIFO pacer per group. `acquire(host, signal)` resolves to a `release()` function once the
 * attempt may start; an unpaced host resolves at once. A waiter whose signal aborts leaves the
 * queue and rejects with the signal's reason.
 * @param {typeof STRICT_HOST_PACING} [pacing]
 * @param {{ now?: () => number, setTimer?: (fn: () => void, ms: number) => any, onGrant?: (group: string, at: number, inFlight: number) => void }} [opts]
 *   `onGrant` observes every grant (tests and request accounting).
 */
export function createHostPacer (pacing = STRICT_HOST_PACING, { now = Date.now, setTimer = setTimeout, onGrant = () => {} } = {}) {
  /** @type {Map<string, { inFlight: number, lastStart: number, queue: any[], timer: any, granted: number, maxSeen: number, awaitingStart: number }>} */
  const state = new Map()
  const groupState = (group) => {
    let entry = state.get(group)
    if (!entry) state.set(group, entry = { inFlight: 0, lastStart: -Infinity, queue: [], timer: null, granted: 0, maxSeen: 0, awaitingStart: 0 })
    return entry
  }
  const pump = (group) => {
    const config = pacing.groups[group]
    const entry = groupState(group)
    if (entry.timer != null) return
    while (entry.queue.length && entry.inFlight < config.maxInFlight && entry.awaitingStart === 0) {
      const wait = entry.lastStart + config.startGapMs - now()
      if (wait > 0) {
        entry.timer = setTimer(() => { entry.timer = null; pump(group) }, wait)
        entry.timer?.unref?.()
        return
      }
      const waiter = entry.queue.shift()
      waiter.cleanup()
      entry.inFlight++
      entry.granted++
      entry.maxSeen = Math.max(entry.maxSeen, entry.inFlight)
      entry.lastStart = now()
      onGrant(group, entry.lastStart, entry.inFlight)
      let released = false
      let pendingStart = waiter.reportsStart === true
      if (pendingStart) entry.awaitingStart++
      const started = () => {
        if (!pendingStart) return
        pendingStart = false
        entry.awaitingStart--
        entry.lastStart = Math.max(entry.lastStart, now())
        pump(group)
      }
      const release = () => {
        if (released) return
        released = true
        started()
        entry.inFlight--
        pump(group)
      }
      release.started = started
      waiter.resolve(release)
    }
  }
  return {
    pacing,
    /**
     * @param {string} host
     * @param {AbortSignal | null} [signal]
     * @param {{ reportsStart?: boolean }} [opts] the caller calls `release.started()` when it sends
     * @returns {Promise<(() => void) & { started?: () => void }>}
     */
    acquire (host, signal = null, { reportsStart = false } = {}) {
      const group = hostPacingGroup(host, pacing)
      if (!group) return Promise.resolve(Object.assign(() => {}, { started: () => {} }))
      if (signal?.aborted) return Promise.reject(abortReason(signal))
      return new Promise((resolve, reject) => {
        const entry = groupState(group)
        const waiter = { resolve, reportsStart, cleanup: () => signal?.removeEventListener?.('abort', onAbort) }
        function onAbort () {
          const index = entry.queue.indexOf(waiter)
          if (index >= 0) entry.queue.splice(index, 1)
          reject(abortReason(signal))
        }
        signal?.addEventListener?.('abort', onAbort, { once: true })
        entry.queue.push(waiter)
        pump(group)
      })
    },
    stats: () => Object.fromEntries([...state].map(([group, entry]) => [group,
      { inFlight: entry.inFlight, queued: entry.queue.length, granted: entry.granted, maxInFlight: entry.maxSeen }]))
  }
}
