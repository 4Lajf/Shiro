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
 * The run's politeness when one process probes several shows at once (`--concurrency N`, C1 of
 * SPEC-CONCURRENCY.md) over the one direct egress. nyaa/sukebei keep today's budget above (it is
 * already the run's, across every show). feed.animetosho.net gets a bound too: a serial run sends
 * one cascade's 3-route burst at a time (~0.3 req/s); N cascades at once would multiply that, so
 * its attempts start at most one per second, at most 3 in flight (the measured clean sustained
 * rate per IP, 1 req/s; perf REPORT 2026-10-19 §10-11). Every other host keeps today's pacing
 * (none until it fails, then the host-wide back-off). Pacing only changes when an attempt starts.
 */
/**
 * Polite caps for the hosts that are NOT pooled (speed pass S5): they all leave from the laptop's own
 * IP, and with N shows in flight (and P probe processes, which share one budget through their
 * coordinator, `benchmark-processes.mjs`) they were unbounded until they failed: ani.zip reached 8 in
 * flight at N=8 (pooled smoke 50f40783). Each host now has at most `maxInFlight` attempts in flight
 * and `startGapMs` between two attempt starts, per host (each `host:<name>` group keeps its own budget).
 *
 * Chosen from recorded traffic (`.local/determinism-2026-10-19/speed/tools/host-traffic-*.json`):
 * - serial laptop run (smoke-4c59701d, 30 shows): ani.zip 1.07 requests per show, at most 2 in flight,
 *   peak 3 per 10 s; releases.moe 1 per show, never 2 in flight, starts >= 4.7 s apart;
 * - pooled N=8 (smoke-50f40783): ani.zip 8 in flight, peak 10 per 10 s.
 * A fast run (P=2, N=12, K=20) targets about 1.5 shows/s, i.e. about 1.6 ani.zip requests/s: a 250 ms
 * gap (4 starts/s at most) and 4 in flight leave it 2.5x headroom, so the cap bounds bursts without
 * starving the run. Any other direct host (HTTP trackers, GitHub raw, a redirect hop) gets the same
 * in-flight cap and a 100 ms gap. Pacing only changes when an attempt starts, never its answer.
 */
export const STRICT_DIRECT_HOST_CAPS = Object.freeze({
  default: Object.freeze({ maxInFlight: 4, startGapMs: 100 }),
  hosts: Object.freeze(Object.fromEntries([
    'api.ani.zip', 'releases.moe', 'api.tsukihime.org', 'torrentio.strem.fun', 'storage.animetosho.org', 'storage.animetosho.net'
  ].map(host => [host, Object.freeze({ maxInFlight: 4, startGapMs: 250 })])))
})

export const STRICT_CONCURRENT_HOST_PACING = Object.freeze({
  version: STRICT_HOST_PACING_VERSION,
  groups: Object.freeze({
    ...STRICT_HOST_PACING.groups,
    animetosho_feed: Object.freeze({ hosts: Object.freeze(['feed.animetosho.net']), maxInFlight: 3, startGapMs: 1000 })
  }),
  direct: STRICT_DIRECT_HOST_CAPS
})

/**
 * The run's politeness over the benchmark egress pool (`--egress-pool`, C2 of SPEC-CONCURRENCY.md):
 * nyaa/sukebei and Anime Tosho's feed are budgeted PER EGRESS IP (`perEgress`), each IP at the
 * laptop's own politeness of today: nyaa 2 in flight and 600 ms between starts, the feed 3 in flight
 * and 1 s between starts (`STRICT_CONCURRENT_HOST_PACING`). A request that names its egress
 * (`acquire(host, signal, { egress: 'dc-10003' })`) is scheduled in `<group>@<egress>`, so one IP's
 * back-off and Retry-After pause hold only that IP. Every other host is not pooled and keeps the
 * run's one budget, exactly as without the pool.
 */
export const STRICT_EGRESS_HOST_PACING = Object.freeze({
  version: STRICT_HOST_PACING_VERSION,
  groups: STRICT_CONCURRENT_HOST_PACING.groups,
  perEgress: Object.freeze(['nyaa', 'animetosho_feed']),
  direct: STRICT_DIRECT_HOST_CAPS
})

/**
 * The run-wide ceiling on nyaa / sukebei attempt starts across EVERY egress IP (starts per second).
 * Each IP keeps the laptop's own politeness (2 in flight, 600 ms), but nyaa's search backend is one:
 * live (speed pass, 2026-10-20), at ~4.3 starts/s across 20 IPs 6 of 444 searches got its
 * Elasticsearch timeout (HTTP 400), at ~6.1 starts/s 33 of 450; the pooled smoke at ~3.5/s none.
 * So the pooled queue grants at most this many nyaa starts per second for the whole run (split
 * evenly over its P probe processes). Pacing only changes when attempts start.
 */
export const STRICT_EGRESS_NYAA_STARTS_PER_SECOND = 5

/**
 * The egress pool's pacing for a run of `processes` probe processes: `STRICT_EGRESS_HOST_PACING` plus
 * the run-wide nyaa ceiling (`pooled.nyaa.startGapMs`: the gap between two pooled nyaa grants in one
 * process, so P processes together start at most `nyaaStartsPerSecond`).
 * @param {{ processes?: number, nyaaStartsPerSecond?: number }} [opts]
 */
export function strictEgressHostPacing ({ processes = 1, nyaaStartsPerSecond = STRICT_EGRESS_NYAA_STARTS_PER_SECOND } = {}) {
  const p = Math.max(1, Math.floor(Number(processes) || 1))
  const rate = Number(nyaaStartsPerSecond)
  if (!(Number.isFinite(rate) && rate > 0 && rate <= 100)) throw new Error('strict_host_pacing_nyaa_rate_invalid')
  return Object.freeze({
    ...STRICT_EGRESS_HOST_PACING,
    pooled: Object.freeze({ nyaa: Object.freeze({ startGapMs: Math.ceil(1000 * p / rate), runStartsPerSecond: rate }) })
  })
}

/**
 * Speed pass S1: a pooled attempt is not bound to one IP. It names the egresses it may go out
 * through (`acquire(host, signal, { egress: ['dc-10001', 'dc-10002', ...] })`, or a function that
 * returns them, re-read whenever the pacer looks), waits in ONE first-come queue per pooled group
 * (`nyaa@*`), and is granted on the egress whose own schedule (`nyaa@dc-x`: its in-flight bound,
 * start gap, back-off and Retry-After pause) lets it start soonest; ties go to the earlier label
 * in the list. The grant names the egress (`release.egress`). Which IP carries a request is only
 * the egress label: per-IP politeness still holds per `<group>@<egress>`, and nothing else changes.
 */
export const POOLED_EGRESS_CHOICE = '*'
/*
 * No IP rotation around a throttle (owner's rule). A request that was throttled on one IP names that IP
 * alone for its later attempts (the transport pins it), so it waits out that IP's back-off and pause.
 * And a throttle (a 429 or a Retry-After, `noteOutcome(..., { throttled: true })`) on one IP holds the
 * whole pooled queue of its group until that IP may start again (`holdPooled`): new requests do not
 * move to the other IPs meanwhile, so a throttle lowers the run's total rate instead of shifting it.
 * Attempts pinned to an IP (retries) keep their own IP's schedule.
 */

/** The separator between a group and its egress label in a per-egress schedule group. */
const EGRESS_GROUP_SEPARATOR = '@'
const EGRESS_LABEL_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/

/**
 * The schedule group of one attempt: its host's group, or `<group>@<egress>` when the pacing budgets
 * that group per egress and the attempt names its egress. @param {string} host @param {any} pacing @param {string | null} [egress]
 */
export function egressScheduleGroup (host, pacing = STRICT_HOST_PACING, egress = null) {
  const group = hostScheduleGroup(host, pacing)
  if (!group || egress == null || !Array.isArray(pacing?.perEgress) || !pacing.perEgress.includes(group)) return group
  // S1: a list of egresses (or a function giving one) is a pooled choice, scheduled in `<group>@*`.
  if (Array.isArray(egress) || typeof egress === 'function') return `${group}${EGRESS_GROUP_SEPARATOR}${POOLED_EGRESS_CHOICE}`
  const label = String(egress)
  if (!EGRESS_LABEL_PATTERN.test(label)) throw new Error('strict_host_pacing_egress_label_invalid')
  return `${group}${EGRESS_GROUP_SEPARATOR}${label}`
}

/**
 * Host-wide back-off: while a host's attempts keep failing (429, 5xx, timeouts, network errors)
 * the gap between two attempt starts to it grows from `baseMs`, doubling, up to `maxMs`.
 */
export const STRICT_HOST_BACKOFF = Object.freeze({ baseMs: 1_000, maxMs: 60_000 })
/**
 * A host without a configured group gets its own: no in-flight bound and no gap until it fails, unless
 * the pacing caps direct hosts (`pacing.direct`, S5: `STRICT_DIRECT_HOST_CAPS`).
 */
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
  now = Date.now, setTimer = setTimeout, onGrant = () => {}, backoff = STRICT_HOST_BACKOFF, pausedUntil = {}, onPause = () => {},
  onPooledHold = () => {}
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
  /** S1: the pooled-choice queue of one per-egress base group (`nyaa` for `nyaa@*`). */
  const pooledQueues = new Map()
  const pooledState = (base) => {
    let entry = pooledQueues.get(base)
    if (!entry) pooledQueues.set(base, entry = { queue: [], timer: null, granted: 0, heldUntil: -Infinity, lastGrant: -Infinity })
    return entry
  }
  /** The run-wide gap between two pooled grants of `base` (the run's nyaa ceiling), 0 without one. */
  const pooledGapOf = base => Math.max(0, Number(pacing.pooled?.[base]?.startGapMs) || 0)
  /** A per-egress group (`nyaa@dc-10003`) takes its base group's budget. */
  const baseGroup = group => {
    const at = group.indexOf(EGRESS_GROUP_SEPARATOR)
    return at > 0 ? group.slice(0, at) : group
  }
  const egressOf = group => {
    const at = group.indexOf(EGRESS_GROUP_SEPARATOR)
    return at > 0 ? group.slice(at + 1) : null
  }
  /** A configured group's budget; a `host:<name>` group takes the direct caps (S5) when the pacing has them. */
  const configOf = (group) => {
    const configured = pacing.groups?.[baseGroup(group)]
    if (configured) return configured
    if (pacing.direct && group.startsWith('host:')) return pacing.direct.hosts?.[group.slice(5)] || pacing.direct.default || UNPACED
    return UNPACED
  }
  const gapOf = (config, entry) => config.startGapMs + entry.backoffMs
  /** Whether the group can take one more attempt now or later (in-flight bound, held for a start report). */
  const canGrant = (config, entry) => entry.inFlight < config.maxInFlight && (gapOf(config, entry) === 0 || entry.awaitingStart === 0)
  /** The earliest time (pacer clock) the group's next attempt may start. */
  const readyAt = (config, entry) => Math.max(entry.lastStart + gapOf(config, entry), entry.pausedUntil)

  /** Grant one slot of `group` to `waiter` (it is already out of its queue). */
  const grant = (group, waiter, chosenEgress = null) => {
    const config = configOf(group)
    const entry = groupState(group)
    const gap = gapOf(config, entry)
    waiter.cleanup()
    entry.inFlight++
    entry.granted++
    entry.maxSeen = Math.max(entry.maxSeen, entry.inFlight)
    entry.lastStart = now()
    if (pacing.groups?.[baseGroup(group)]) onGrant(group, entry.lastStart, entry.inFlight)
    // The earliest recorded millisecond this attempt may start (see the header): every earlier
    // attempt of this schedule group (one egress's, or the direct one) that reported its recorded
    // start has, with the reported-start hold above.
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
      changed(group)
    }
    /** @param {number} [endMs] the end the caller recorded */
    const release = (endMs) => {
      if (released) return
      released = true
      if (Number.isFinite(endMs)) entry.lastRecordedEnd = Math.max(entry.lastRecordedEnd, Number(endMs))
      started()
      entry.inFlight--
      changed(group)
    }
    release.started = started
    release.notBefore = Number.isFinite(notBefore) ? notBefore : null
    if (chosenEgress != null) release.egress = chosenEgress
    waiter.resolve(release)
  }

  const pump = (group) => {
    const config = configOf(group)
    const entry = groupState(group)
    if (entry.timer != null) return
    // A gap holds between actual starts: the next grant waits for the last one's send report.
    while (entry.queue.length && canGrant(config, entry)) {
      const wait = readyAt(config, entry) - now()
      if (wait > 0) {
        // Not unref'd: a queued attempt is work the process is waiting for. When every in-flight
        // request waits on a gap, a back-off or a pause, an unref'd timer let the event loop drain
        // and the probe exit mid-run (code 0) with its shows unfinished. The timer is cleared
        // when its group's queue empties (an aborted waiter), so it never holds an idle process.
        entry.timer = setTimer(() => { entry.timer = null; pump(group) }, wait)
        return
      }
      grant(group, entry.queue.shift())
    }
  }

  /**
   * S1: grant the head of a pooled queue on the egress that can start it soonest (ties: the earlier
   * label in its list). An egress with attempts of its own queued (pinned to it) serves those first.
   */
  const pumpPooled = (base) => {
    const pooled = pooledQueues.get(base)
    if (!pooled) return
    if (pooled.timer != null) { clearTimeout(pooled.timer); pooled.timer = null }
    while (pooled.queue.length) {
      const waiter = pooled.queue[0]
      let labels = []
      try { labels = waiter.choices() } catch (_) { labels = [] }
      if (!labels.length) labels = waiter.fallback
      let best = null
      for (const label of labels) {
        const group = `${base}${EGRESS_GROUP_SEPARATOR}${label}`
        const config = configOf(group)
        const entry = groupState(group)
        if (entry.queue.length || !canGrant(config, entry)) continue
        const at = readyAt(config, entry)
        if (!best || at < best.at) best = { label, group, at }
      }
      // Every egress is full (or holds for a start report): a release or a report pumps again.
      if (!best) return
      // A throttle on one IP holds the whole pooled queue (no rotation); the run-wide ceiling spaces grants.
      const wait = Math.max(best.at, pooled.heldUntil, pooled.lastGrant + pooledGapOf(base)) - now()
      if (wait > 0) {
        pooled.timer = setTimer(() => { pooled.timer = null; pumpPooled(base) }, wait)
        return
      }
      pooled.queue.shift()
      pooled.granted++
      pooled.lastGrant = now()
      grant(best.group, waiter, best.label)
    }
  }

  /** A group's state changed (a release, a start report, an outcome, a pause): pump it and its pooled queue. */
  const changed = (group) => {
    pump(group)
    if (egressOf(group) != null) pumpPooled(baseGroup(group))
  }
  /** Re-arm a group's timer after its gap or pause changed. */
  const repump = (group) => {
    const entry = groupState(group)
    if (entry.timer != null) { clearTimeout(entry.timer); entry.timer = null }
    changed(group)
  }
  const pause = (group, until) => {
    const entry = groupState(group)
    const bounded = Math.min(until, now() + MAX_HOST_PAUSE_MS)
    if (!(bounded > entry.pausedUntil)) return false
    entry.pausedUntil = bounded
    repump(group)
    return true
  }
  /** Hold every new pooled request of `base` (`nyaa@*`) until `until` (pacer clock), on every IP. */
  const holdPooled = (base, until) => {
    const pooled = pooledState(base)
    const bounded = Math.min(Number(until), now() + MAX_HOST_PAUSE_MS)
    if (!(bounded > pooled.heldUntil)) return false
    pooled.heldUntil = bounded
    pumpPooled(base)
    return true
  }
  return {
    pacing,
    /**
     * @param {string} host
     * @param {AbortSignal | null} [signal]
     * @param {{ reportsStart?: boolean, egress?: string | string[] | (() => string[]) | null }} [opts] the caller
     *   calls `release.started()` when it sends; `egress` names the pool egress the attempt goes out through
     *   (per-egress budgets), or (S1) the egresses it may go out through: the grant's `release.egress` names
     *   the one chosen
     * @returns {Promise<(() => void) & { started?: () => void, notBefore?: number | null, egress?: string }>}
     */
    acquire (host, signal = null, { reportsStart = false, egress = null } = {}) {
      const group = egressScheduleGroup(host, pacing, egress)
      if (!group) return Promise.resolve(Object.assign(() => {}, { started: () => {} }))
      if (signal?.aborted) return Promise.reject(abortReason(signal))
      if (egressOf(group) === POOLED_EGRESS_CHOICE) {
        const base = baseGroup(group)
        const listed = typeof egress === 'function' ? egress() : egress
        const fallback = (Array.isArray(listed) ? listed : []).map(String)
        if (!fallback.length) return Promise.reject(new Error('strict_host_pacing_no_egress'))
        for (const label of fallback) if (!EGRESS_LABEL_PATTERN.test(label)) return Promise.reject(new Error('strict_host_pacing_egress_label_invalid'))
        const choices = typeof egress === 'function'
          ? () => { const list = egress(); return Array.isArray(list) ? list.map(String).filter(label => EGRESS_LABEL_PATTERN.test(label)) : [] }
          : () => fallback
        return new Promise((resolve, reject) => {
          const pooled = pooledState(base)
          const waiter = { resolve, reportsStart, choices, fallback, cleanup: () => signal?.removeEventListener?.('abort', onAbort) }
          function onAbort () {
            const index = pooled.queue.indexOf(waiter)
            if (index >= 0) pooled.queue.splice(index, 1)
            if (!pooled.queue.length && pooled.timer != null) { clearTimeout(pooled.timer); pooled.timer = null }
            reject(abortReason(signal))
          }
          signal?.addEventListener?.('abort', onAbort, { once: true })
          pooled.queue.push(waiter)
          pumpPooled(base)
        })
      }
      return new Promise((resolve, reject) => {
        const entry = groupState(group)
        const waiter = { resolve, reportsStart, cleanup: () => signal?.removeEventListener?.('abort', onAbort) }
        function onAbort () {
          const index = entry.queue.indexOf(waiter)
          if (index >= 0) entry.queue.splice(index, 1)
          if (!entry.queue.length && entry.timer != null) { clearTimeout(entry.timer); entry.timer = null }
          reject(abortReason(signal))
          // A pinned waiter that left lets the egress serve the pooled queue again.
          if (egressOf(group) != null) pumpPooled(baseGroup(group))
        }
        signal?.addEventListener?.('abort', onAbort, { once: true })
        entry.queue.push(waiter)
        pump(group)
      })
    },
    /**
     * One network attempt's outcome at `host`: a failure (429, 5xx, timeout, network error)
     * grows the host's start gap, anything else resets it (a `neutral` outcome does neither); a `Retry-After`
     * pauses the host.
     * @param {string} host @param {{ failed?: boolean, neutral?: boolean, retryAfterMs?: number | null, egress?: string | null }} outcome
     *   `egress`: the attempt's pool egress; a per-egress group backs off and pauses for that IP only
     */
    noteOutcome (host, { failed = false, neutral = false, retryAfterMs = null, egress = null, throttled = false } = {}) {
      const group = egressScheduleGroup(host, pacing, egress)
      if (!group) return
      const entry = groupState(group)
      // `neutral` (fix pass 2, F1): an attempt of a window-bounded tracker operation that got no reply (a
      // refused connection, a timeout, a lost packet). Its window, not this back-off, bounds how often the
      // tracker is asked, so the back-off would only queue rows: it stays as it was (neither grown nor reset).
      if (neutral) {
        // nothing: neither grown nor reset
      } else if (failed) {
        entry.failures++
        entry.backoffMs = Math.min(backoff.maxMs, backoff.baseMs * 2 ** Math.min(entry.failures - 1, 30))
      } else {
        entry.failures = 0
        entry.backoffMs = 0
      }
      if (Number.isFinite(retryAfterMs) && retryAfterMs > 0 && pause(group, now() + retryAfterMs)) {
        onPause(group, entry.pausedUntil)
      }
      // A throttle (429 / Retry-After) on one egress holds its group's pooled queue until that egress may
      // start again: the other IPs take no new work meanwhile (no rotation around a rate limit).
      const label = egressOf(group)
      if (failed && throttled && label != null && label !== POOLED_EGRESS_CHOICE) {
        const base = baseGroup(group)
        const until = readyAt(configOf(group), entry)
        if (holdPooled(base, until)) onPooledHold(base, until)
      }
      repump(group)
    },
    /** Hold a pooled group's new requests until `until` (epoch ms): a throttle another process saw. */
    holdPooled (base, until) {
      if (typeof base !== 'string' || !base || !Number.isFinite(until)) return
      holdPooled(base, until)
    },
    /** Pause a group until `until` (epoch ms): another lane's, or an earlier pass's, Retry-After. */
    pauseUntil (group, until) {
      if (typeof group !== 'string' || !group || !Number.isFinite(until)) return
      pause(group, until)
    },
    stats: () => Object.fromEntries([
      ...[...state].map(([group, entry]) => [group,
        { inFlight: entry.inFlight, queued: entry.queue.length, granted: entry.granted, maxInFlight: entry.maxSeen,
          backoffMs: entry.backoffMs, pausedUntil: Number.isFinite(entry.pausedUntil) ? entry.pausedUntil : null }]),
      ...[...pooledQueues].map(([base, pooled]) => [`${base}${EGRESS_GROUP_SEPARATOR}${POOLED_EGRESS_CHOICE}`,
        { queued: pooled.queue.length, granted: pooled.granted, heldUntil: Number.isFinite(pooled.heldUntil) ? pooled.heldUntil : null }])
    ]),
    /** Pauses still ahead (epoch ms per group), for the run to carry into its next pass. */
    pauses: () => Object.fromEntries([...state].filter(([, entry]) => entry.pausedUntil > now()).map(([group, entry]) => [group, entry.pausedUntil]))
  }
}
