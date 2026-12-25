import { createHash } from 'node:crypto'

/** How long an address it keeps refusing is still counted on to bring new episodes. */
const REFUSAL_GRACE_MS = 30 * 60_000
/** After so long without an answer this device looks for new episodes itself. */
const OUTAGE_TAKEOVER_MS = 6 * 3600_000
/** One failed title is forgotten after this: longer than an episode, or a server that hangs would never be noticed while watching. */
const FAILED_MEMORY_MS = 60 * 60_000

/**
 * The index answers a missing episode with JSON; the gate in front of it answers a wrong private address with a bare 404.
 * Without this the app took a changed address for "nothing found" and quietly served ever older data.
 * @param {Response | null | undefined} res
 */
export function isRefusedAddress (res) {
  const type = String(res?.headers?.get?.('content-type') || '')
  // A page with a sign-in form instead of an answer is a gate as well, whatever status it comes with.
  if (res?.ok && /\bhtml\b/i.test(type)) return true
  return res?.status === 401 || res?.status === 403 || (res?.status === 404 && !/\bjson\b/i.test(type))
}

/**
 * What is known of the private index server: whether it can be asked now, and whether it can be counted on. All of it in one place:
 *
 * | what happened                                          | status            | asked again            |
 * | ------------------------------------------------------ | ----------------- | ---------------------- |
 * | an answer (`ok`)                                       | ok                | at once                |
 * | no connection (`down`)                                 | degraded          | after the pause        |
 * | one title: no answer in time, 5xx, 429 (`failed`)      | as it was         | at once                |
 * | the same for a second title within an hour             | degraded          | after the pause        |
 * | refused, never worked (`refused`)                      | refused           | after the pause        |
 * | refused, has worked (`refused`)                        | degraded          | after the pause        |
 * | refused again after the pause                          | refused           | after the pause        |
 * | a page for an answer, has worked (`refused`)           | degraded          | after the pause        |
 *
 * A server that never worked, or is known to be down, is given no second title. A refusal is only taken back by an answer, not by a lost connection. What an address no longer in use said changes nothing.
 *
 * @param {{
 *   nowFn: () => number,
 *   pauseMs: number,
 *   getUrl: () => string,
 *   isActive: () => boolean,
 *   memory: { address: any, lastSyncAt: number, broughtAt?: number, cursorMs?: number },
 *   save: () => void,
 *   onChange: () => void
 * }} o `memory` is kept over a restart, `save` writes it down
 */
export function createUpstreamHealth ({ nowFn, pauseMs, getUrl, isActive, memory, save, onChange }) {
  let pausedUntil = 0
  /** @type {{ title: string, at: number } | null} the one title that got no answer, or an error */
  let failure = null

  /** What is known of the address in use. The address is a key, so only its fingerprint is written down. */
  function address () {
    const id = createHash('sha256').update(getUrl()).digest('hex').slice(0, 16)
    if (memory.address?.id !== id) {
      memory.lastSyncAt = memory.broughtAt = 0 // the last sync was with another address
      if (memory.address) memory.cursorMs = 0 // and what it brought says nothing of what this one has
      memory.address = { id, since: nowFn(), worked: false, refused: false, refusedSince: 0, downSince: 0 }
    }
    // A clock that was ahead and is right again: what it wrote down did not happen in the future.
    for (const at of ['since', 'refusedSince', 'downSince', 'unsyncedSince']) if (memory.address[at] > nowFn()) memory.address[at] = nowFn()
    return memory.address
  }

  /** Before the server is asked in this session: an address it refused last time is still refused. */
  const first = () => (!isActive() ? 'off' : address().refused ? 'refused' : 'ready')
  let status = first()

  function ok (asked) {
    if (asked !== getUrl()) return
    pausedUntil = 0
    failure = null
    const known = address()
    if (!known.worked || known.refusedSince || known.downSince) {
      Object.assign(known, { worked: true, refused: false, refusedSince: 0, downSince: 0 })
      save()
    }
    if (status === 'ok') return
    status = 'ok'
    onChange()
  }

  function down (asked) {
    if (asked !== getUrl()) return
    pausedUntil = nowFn() + pauseMs
    if (status !== 'refused') status = 'degraded'
    const known = address()
    if (!known.downSince) {
      known.downSince = nowFn()
      save()
    }
    onChange()
  }

  /**
   * No list for a title: an error, or no answer in time. That can be the one title, which the server has to look for first or cannot
   * look up now, however often it is asked for, and what was asked at the same moment. A server known to work is only left out once
   * another title gets none either.
   * @param {string} title @param {number} askedAt
   */
  function failed (asked, title, askedAt) {
    if (asked !== getUrl()) return
    const known = address()
    if (known.worked && !known.downSince) {
      if (!failure || nowFn() - failure.at > FAILED_MEMORY_MS) failure = { title, at: nowFn() }
      if (failure.title === title || askedAt <= failure.at) return
    }
    down(asked)
  }

  /** @param {Response} res the answer it was refused with */
  function refused (asked, res) {
    if (asked !== getUrl()) return { ok: false, degraded: true }
    const known = address()
    // A page in place of an answer, from an address that has worked: the network asks for a sign-in (a hotel, a train), not the server.
    if (known.worked && res?.ok) {
      down(asked)
      return { ok: false, degraded: true }
    }
    const isAgain = known.refusedSince > 0 && nowFn() - known.refusedSince >= pauseMs
    if (!known.refusedSince) {
      known.refusedSince = nowFn()
      save()
    }
    pausedUntil = nowFn() + pauseMs
    if (status !== 'refused') status = known.worked && !isAgain ? 'degraded' : 'refused'
    if (status === 'refused' && !known.refused) {
      known.refused = true
      memory.lastSyncAt = 0 // today's sync no longer says that all is well
      save()
    }
    onChange()
    return { ok: false, degraded: true, refused: true }
  }

  /** Whether the server can be synced with: one that cannot brings no episode before it is asked for. @param {boolean} knows */
  function knowsSync (asked, knows) {
    if (asked !== getUrl() || !!address().hasNoSync === !knows) return
    address().hasNoSync = !knows || undefined
    save()
    onChange()
  }

  /**
   * How a sync ended. That is remembered by itself: lists can come all the while from a server whose sync never works, and each of
   * them says that the server is there.
   * @param {boolean} isDone
   */
  function synced (asked, isDone) {
    if (asked !== getUrl() || !!address().unsyncedSince === !isDone) return
    address().unsyncedSince = isDone ? undefined : nowFn()
    save()
    onChange()
  }

  const isPaused = () => nowFn() < pausedUntil && pausedUntil - nowFn() <= pauseMs // longer than that and the clock was set back
  const isDownForLong = () => address().downSince > 0 && nowFn() - address().downSince >= OUTAGE_TAKEOVER_MS
  const isUnsyncedForLong = () => address().unsyncedSince > 0 && nowFn() - address().unsyncedSince >= OUTAGE_TAKEOVER_MS

  return {
    /** Since when this address is in use: what was brought before came from another. */
    since: () => (isActive() ? address().since || 0 : 0),
    ok,
    down,
    failed,
    refused,
    knowsSync,
    synced,
    isPaused,
    isRefused: () => status === 'refused',
    /** It did not answer the last time: not worth a long wait. */
    isDoubtful: () => address().downSince > 0,
    /** Another address, or the same one given again: asked at once. */
    reset () {
      pausedUntil = 0
      failure = null
      status = first()
    },
    /** The server is away for a while. A refused address or one silent for hours does not just pass: then the local lists must keep renewing. */
    inOutage: () => isActive() && status !== 'refused' && isPaused() && !isDownForLong(),
    /**
     * Whether new episodes come from the server, so this device need not look for them itself. An address it keeps refusing brings
     * none, nor does one that has not answered, or not been synced with, for hours; one refusal or a short outage passes and is no reason to rebuild days of
     * lists here.
     */
    bringsEpisodes: () => isActive() && !address().hasNoSync && !isDownForLong() && !isUnsyncedForLong() && !(address().refusedSince > 0 && nowFn() - address().refusedSince >= REFUSAL_GRACE_MS),
    shown: () => ({
      status: !isActive() ? 'off' : (status !== 'refused' && isPaused() ? 'degraded' : status),
      /** It has sent no new episodes for hours, whatever it says to a question. */
      isBehind: isActive() && (isDownForLong() || isUnsyncedForLong()),
      degradedUntil: isPaused() ? new Date(pausedUntil).toISOString() : null
    })
  }
}
