/**
 * Per-host politeness of a strict benchmark run (transport v11, requirement R5).
 *
 * The cascade paces its own nyaa ladder (2 in flight, a 600 ms start gap), but lanes overlap
 * the post-cascade work of other rows (nyaa view existence checks, delivery-walk metadata), and
 * retries add attempts. This pacer bounds every NETWORK attempt the transport makes to a paced
 * host, across all lanes of a run: at most `maxInFlight` attempts in flight and at least
 * `startGapMs` between two attempt starts. Answers served from the response store never wait.
 *
 * Every host, paced or not, also backs off as a whole while it keeps failing: the gap between
 * two attempt starts to it grows 1 s, 2 s, 4 s ... up to 60 s, a success resets it, and a
 * `Retry-After` pauses the whole host (every request, every lane) until then.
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
 * The gap and the in-flight bound hold in the clock the trace records, not only in the pacer's.
 * A lane worker records its attempt's start and end in its own process's millisecond clock, which
 * can run a millisecond or two apart from the coordinator's (V8 on Windows resyncs each process's
 * clock on its own): a grant timed exactly a gap after a start the coordinator heard of was
 * recorded 599 ms after it (4 of 3,336 nyaa starts in the first live arm). So a caller reports the
 * start and end it RECORDED (`release.started(atMs)`, `release(endMs)`), and each grant carries
 * `notBefore`: the earliest recorded millisecond the attempt may start, the last recorded start
 * plus the gap and, for a group with an in-flight bound, no earlier than any recorded end of an
 * attempt released before it. The caller waits on its own clock until then before it records
 * its start.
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
 * Host-wide back-off: while a host's attempts keep failing (429, 5xx, timeouts, network errors)
 * the gap between two attempt starts to it grows from `baseMs`, doubling, up to `maxMs`.
 */
export const STRICT_HOST_BACKOFF = Object.freeze({ baseMs: 1_000, maxMs: 60_000 })
/** A host without a configured group gets its own: no in-flight bound and no gap until it fails. */
const UNPACED = Object.freeze({ maxInFlight: Infinity, startGapMs: 0 })
/** A `Retry-After` (or a seeded pause) never holds a host longer than this. */
export const MAX_HOST_PAUSE_MS = 60 * 60_000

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

/** The group a host's attempts are scheduled in: its configured group, else its own (`host:<name>`). */
export function hostScheduleGroup (host, pacing = STRICT_HOST_PACING) {
  const group = hostPacingGroup(host, pacing)
  if (group) return group
  const name = String(host || '').toLowerCase().replace(/\.$/, '')
  return name ? `host:${name}` : null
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
 * attempt may start. A waiter whose signal aborts leaves the queue and rejects with the
 * signal's reason. `noteOutcome(host, { failed, retryAfterMs })` feeds the host-wide back-off
 * and pause; `pauseUntil(group, epochMs)` relays a pause another process saw.
 * @param {typeof STRICT_HOST_PACING} [pacing]
 * @param {{ now?: () => number, setTimer?: (fn: () => void, ms: number) => any,
 *   onGrant?: (group: string, at: number, inFlight: number) => void,
 *   backoff?: { baseMs: number, maxMs: number },
 *   pausedUntil?: Record<string, number>,
 *   onPause?: (group: string, until: number) => void }} [opts]
 *   `onGrant` observes every grant of a configured group (tests and request accounting).
 *   `pausedUntil` seeds pauses (epoch ms per group) an earlier pass recorded; `onPause` sees each new one.
 */
export function createHostPacer (pacing = STRICT_HOST_PACING, {
  now = Date.now, setTimer = setTimeout, onGrant = () => {}, backoff = STRICT_HOST_BACKOFF, pausedUntil = {}, onPause = () => {}
} = {}) {
  /** @type {Map<string, any>} */
  const state = new Map()
  const groupState = (group) => {
    let entry = state.get(group)
    if (!entry) {
      const seeded = Number(pausedUntil?.[group])
      state.set(group, entry = {
        inFlight: 0, lastStart: -Infinity, queue: [], timer: null, granted: 0, maxSeen: 0, awaitingStart: 0,
        // The latest start and end the callers recorded (their clock, integer ms), when they report them.
        lastRecordedStart: -Infinity, lastRecordedEnd: -Infinity,
        failures: 0, backoffMs: 0, pausedUntil: Number.isFinite(seeded) ? Math.min(seeded, now() + MAX_HOST_PAUSE_MS) : -Infinity
      })
    }
    return entry
  }
  const configOf = group => pacing.groups?.[group] || UNPACED
  const pump = (group) => {
    const config = configOf(group)
    const entry = groupState(group)
    if (entry.timer != null) return
    const gap = config.startGapMs + entry.backoffMs
    // A gap holds between actual starts: the next grant waits for the last one's send report.
    while (entry.queue.length && entry.inFlight < config.maxInFlight && (gap === 0 || entry.awaitingStart === 0)) {
      const wait = Math.max(entry.lastStart + gap, entry.pausedUntil) - now()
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
      if (pacing.groups?.[group]) onGrant(group, entry.lastStart, entry.inFlight)
      // The earliest recorded millisecond this attempt may start (see the header): every earlier
      // attempt that reported its recorded start has, with the reported-start hold above.
      const notBefore = Math.max(gap > 0 ? entry.lastRecordedStart + gap : -Infinity,
        Number.isFinite(config.maxInFlight) ? entry.lastRecordedEnd : -Infinity)
      let released = false
      let pendingStart = waiter.reportsStart === true
      if (pendingStart) entry.awaitingStart++
      /** @param {number} [atMs] the start the caller recorded */
      const started = (atMs) => {
        if (Number.isFinite(atMs)) entry.lastRecordedStart = Math.max(entry.lastRecordedStart, Number(atMs))
        if (!pendingStart) return
        pendingStart = false
        entry.awaitingStart--
        entry.lastStart = Math.max(entry.lastStart, now())
        pump(group)
      }
      /** @param {number} [endMs] the end the caller recorded */
      const release = (endMs) => {
        if (released) return
        released = true
        if (Number.isFinite(endMs)) entry.lastRecordedEnd = Math.max(entry.lastRecordedEnd, Number(endMs))
        started()
        entry.inFlight--
        pump(group)
      }
      release.started = started
      release.notBefore = Number.isFinite(notBefore) ? notBefore : null
      waiter.resolve(release)
    }
  }
  /** Re-arm a group's timer after its gap or pause changed. */
  const repump = (group) => {
    const entry = groupState(group)
    if (entry.timer != null) { clearTimeout(entry.timer); entry.timer = null }
    pump(group)
  }
  const pause = (group, until) => {
    const entry = groupState(group)
    const bounded = Math.min(until, now() + MAX_HOST_PAUSE_MS)
    if (!(bounded > entry.pausedUntil)) return false
    entry.pausedUntil = bounded
    repump(group)
    return true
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
      const group = hostScheduleGroup(host, pacing)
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
    /**
     * One network attempt's outcome at `host`: a failure (429, 5xx, timeout, network error)
     * grows the host's start gap, anything else resets it; a `Retry-After` pauses the host.
     * @param {string} host @param {{ failed?: boolean, retryAfterMs?: number | null }} outcome
     */
    noteOutcome (host, { failed = false, retryAfterMs = null } = {}) {
      const group = hostScheduleGroup(host, pacing)
      if (!group) return
      const entry = groupState(group)
      if (failed) {
        entry.failures++
        entry.backoffMs = Math.min(backoff.maxMs, backoff.baseMs * 2 ** Math.min(entry.failures - 1, 30))
      } else {
        entry.failures = 0
        entry.backoffMs = 0
      }
      if (Number.isFinite(retryAfterMs) && retryAfterMs > 0 && pause(group, now() + retryAfterMs)) {
        onPause(group, entry.pausedUntil)
      }
      repump(group)
    },
    /** Pause a group until `until` (epoch ms): another lane's, or an earlier pass's, Retry-After. */
    pauseUntil (group, until) {
      if (typeof group !== 'string' || !group || !Number.isFinite(until)) return
      pause(group, until)
    },
    stats: () => Object.fromEntries([...state].map(([group, entry]) => [group,
      { inFlight: entry.inFlight, queued: entry.queue.length, granted: entry.granted, maxInFlight: entry.maxSeen,
        backoffMs: entry.backoffMs, pausedUntil: Number.isFinite(entry.pausedUntil) ? entry.pausedUntil : null }])),
    /** Pauses still ahead (epoch ms per group), for the run to carry into its next pass. */
    pauses: () => Object.fromEntries([...state].filter(([, entry]) => entry.pausedUntil > now()).map(([group, entry]) => [group, entry.pausedUntil]))
  }
}
