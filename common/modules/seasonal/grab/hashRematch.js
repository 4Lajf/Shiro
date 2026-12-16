/**
 * The stuck-download watchdog's rules (pure).
 *
 * A download AutoGrab started is given up when no byte of the file it is wanted for was kept for twelve minutes, so the next
 * release gets a turn. Only the file's own bytes settle it: seeder counts are unreliable in both directions (a live probe found
 * a release advertising 19 seeders that transferred nothing in four minutes, and one advertising 1 seeder that downloaded
 * fine), a connected seeder that sends nothing is no better than none, and the SPEED the download library reports is not the
 * file arriving (below). It holds for a download that never started and for one that started and then stopped.
 *
 * Measured 2026-11-12 on 40 downloads that had 1-2 seeders (fixtures/weakDownloadRecordings.json, replayed by
 * scripts/stuck-download-recordings-selftest.mjs): 15 never got as far as their file list in 15 minutes, yet the library
 * reported a speed above zero at about two thirds of the readings (the chatter of connections that come and go, about 100 KiB
 * in all). The rule before this one ("no progress AND speed 0 for five minutes") gave up none of them: an episode behind such a
 * download waited for good.
 */

/**
 * How long a download may keep nothing of its file before it is given up.
 *
 * Twelve minutes, from the same 40 recordings: three downloads kept their first byte only after 341, 571 and 652 seconds (two
 * of them had no file list for nine and a half and eleven minutes) and then came at a normal pace. Five minutes, the number
 * before, would have dropped all three; ten still drops one; twelve drops none of them, gives up the 15 that sent nothing, and
 * gives up one that kept 23 MiB in its first minutes and nothing for the ten after (a real stall). The cost of waiting is a
 * background download starting late; the cost of being wrong is dropping a working release.
 * Not covered: a download that keeps a little all the time (one of the 40: 15 KB/s on a 6.9 GB file) is not given up.
 */
export const DEAD_SWARM_MS = 720_000

/**
 * How long a download may trickle (sustained kept-byte rate <= TRICKLE_MAX_BPS AND projected remaining ETA >= TRICKLE_MAX_ETA_MS)
 * before it is given up (open work 5.27).
 * Calibrated on the 40 real 1-2 seeder recordings (fixtures/weakDownloadRecordings.json):
 * - 3 working slow downloads (15.5-67.9 KiB/s on 223-735 MiB files; ETA 1.1-3.9 h) stay untouched;
 * - 1 genuine trickler (16.2 KiB/s on a 6.9 GiB file; ETA 121 h = 5 days) is given up at 12 minutes.
 */
export const TRICKLE_WINDOW_MS = 720_000
/** How long a download may trickle before a healthy second download starts beside it (besideRace.js). */
export const TRICKLE_SECOND_AFTER_MS = 360_000
/** Maximum sustained kept-byte rate (32 KiB/s) considered a trickle when paired with an excessive ETA. */
export const TRICKLE_MAX_BPS = 32 * 1024
/** Minimum projected remaining download time (24 hours) required before a slow transfer is given up as trickling. */
export const TRICKLE_MAX_ETA_MS = 24 * 60 * 60_000

/** Give up on an episode after this many stuck picks rather than cycling forever. */
export const MAX_DEAD_RETRIES = 3

/**
 * A given-up episode is looked at again after this long, and a release that moved nothing may be picked again after it (the record's
 * own age for such a release, electron/src/main/seasonal/ledger.js STUCK_MAX_AGE_MS, is the same day). Before, both were for good
 * (45 days for the release): a connection that let nothing through for a quarter of an hour (a VPN, a firewall, the trackers down)
 * ended every release of an episode, and the episode never downloaded by itself again, not even when a new release came (owner
 * 2026-11-11: "doing anything as final is scary maybe we should likmit those cases to minimum, across the whole app?").
 */
export const GIVE_UP_REOPEN_MS = 24 * 60 * 60_000

/**
 * When each download last kept bytes of its file, as seen while the app runs (statusBridge.js notes every staged torrent on
 * each update). A torrent seen for the first time starts its clock then, so a download restored at app start gets its whole
 * wait again. One the engine holds back (queued behind higher-priority downloads) keeps restarting its clock: it is waiting,
 * not stuck.
 */
export function createStallClock () {
  /** @type {Map<string, { progress: number, since: number, samples: Array<{ at: number, bytes: number, wantedBytes: number }> }>} */
  const seen = new Map()
  const inferWanted = (torrent) => {
    const w = Number(torrent?.wantedBytes ?? torrent?.fileBytes)
    return Number.isFinite(w) && w > 0 ? w : 0
  }
  return {
    /**
     * Note a torrent's state now. Bytes of its file were kept when `keptBytes` changed (the bytes held of the files it is wanted
     * for, as the engine reports them); from an engine that does not report them, when its progress changed. The reported speed
     * is NOT read: connections that send nothing of the file still give a speed above zero.
     * @param {string} hash @param {{ progress?: number, keptBytes?: number, wantedBytes?: number, fileBytes?: number }} torrent @param {number} now
     * @param {{ held?: boolean }} [o] `held`: the engine is not downloading it right now
     */
    note (hash, torrent, now, { held = false } = {}) {
      const kept = Number(torrent?.keptBytes)
      const hasKept = Number.isFinite(kept)
      const progress = hasKept ? kept : (Number(torrent?.progress) || 0)
      const prev = seen.get(hash)
      const wantedBytes = hasKept ? inferWanted(torrent, kept) : 0
      const samples = (!prev || held || (hasKept && kept < prev.progress)) ? [] : prev.samples
      if (!held && hasKept && kept > 0 && wantedBytes > 0) {
        const last = samples[samples.length - 1]
        if (!last || now - last.at >= 5_000 || kept !== last.bytes) {
          samples.push({ at: now, bytes: kept, wantedBytes })
          const cutoff = now - TRICKLE_WINDOW_MS - 60_000
          while (samples.length > 2 && samples[1].at < cutoff) samples.shift()
        }
      }
      if (!prev || held || progress !== prev.progress) seen.set(hash, { progress, since: now, samples })
      else prev.samples = samples
    },
    /** Since when the torrent has kept nothing of its file, or null when it was never noted. @param {string} hash */
    idleSince: (hash) => seen.get(hash)?.since ?? null,
    /**
     * Measure sustained trickling over `windowMs` from kept-byte history (5.27).
     * Returns `{ trickling, since, rateBps, etaMs, spanMs }` or null when history is insufficient / download is healthy.
     * @param {string} hash @param {number} [now] @param {number} [windowMs]
     */
    trickleMetrics (hash, now = Date.now(), windowMs = TRICKLE_WINDOW_MS) {
      const entry = seen.get(hash)
      const samples = entry?.samples
      if (!samples || samples.length < 2) return null
      const latest = samples[samples.length - 1]
      if (!latest || !(latest.wantedBytes > latest.bytes)) return null
      const targetAt = now - windowMs
      let anchor = samples[0]
      for (let i = 0; i < samples.length - 1; i++) {
        if (samples[i].at <= targetAt) anchor = samples[i]
        else break
      }
      const spanMs = latest.at - anchor.at
      if (spanMs < windowMs) return null
      const deltaBytes = latest.bytes - anchor.bytes
      if (deltaBytes <= 0) return null
      const rateBps = deltaBytes / (spanMs / 1000)
      const remainingBytes = latest.wantedBytes - latest.bytes
      const etaMs = (remainingBytes / rateBps) * 1000
      const trickling = rateBps <= TRICKLE_MAX_BPS && etaMs >= TRICKLE_MAX_ETA_MS
      return { trickling, since: anchor.at, rateBps, etaMs, spanMs }
    },
    /** Forget every torrent not in `hashes` (removed, finished, paused). @param {Set<string>} hashes */
    keepOnly (hashes) { for (const hash of seen.keys()) if (!hashes.has(hash)) seen.delete(hash) },
    clear () { seen.clear() }
  }
}

/**
 * Whether a download should be given up for the next release: it is queued or downloading, not paused by the viewer, and has
 * kept nothing of its file for `deadAfterMs` (or kept trickling at <= TRICKLE_MAX_BPS with ETA >= TRICKLE_MAX_ETA_MS over
 * `trickleAfterMs`, 5.27). The wait counts from the later of the last bytes (`idleSince`) and the episode's own last
 * change (`updatedAt`: a retry of the same release gets a full wait again).
 *
 * @param {{ status?: string, reason?: string | null, updatedAt?: number, deadRetries?: number } | null | undefined} ev the episode's record
 * @param {{ now?: number, idleSince?: number | null, deadAfterMs?: number, maxRetries?: number, trickle?: { trickling?: boolean, since?: number } | null, trickleAfterMs?: number }} [opts]
 * @returns {{ dead: boolean, exhausted: boolean, cause?: 'dead_swarm' | 'trickling' }}
 */
export function deadSwarmVerdict (ev, opts = {}) {
  const no = { dead: false, exhausted: false }
  if (!ev || (ev.status !== 'queued' && ev.status !== 'downloading') || ev.reason === 'paused') return no
  const idleSince = Number(opts.idleSince) || 0
  if (!idleSince) return no

  const now = Number(opts.now) || Date.now()
  const since = Math.max(idleSince, Number(ev.updatedAt) || 0)
  const retries = Number(ev.deadRetries) || 0
  const exhausted = retries + 1 >= (opts.maxRetries ?? MAX_DEAD_RETRIES)

  if (now - since >= (opts.deadAfterMs ?? DEAD_SWARM_MS)) {
    return { dead: true, exhausted, cause: 'dead_swarm' }
  }
  if (opts.trickle?.trickling === true) {
    const trickleSince = Math.max(Number(opts.trickle.since) || 0, Number(ev.updatedAt) || 0)
    if (trickleSince > 0 && now - trickleSince >= (opts.trickleAfterMs ?? TRICKLE_WINDOW_MS)) {
      return { dead: true, exhausted, cause: 'trickling' }
    }
  }
  return no
}

/**
 * Whether a download wants no file at all because none of the release's several videos could be matched to the episode
 * (torrentSelection.js `wantedFiles`: none is taken then). Nothing will ever arrive for it, so it is given up at once and not
 * after twelve minutes, and its record says the true reason (reasons.js `no_file_for_episode`).
 * @param {{ wholePackFallback?: boolean, episodes?: Array<{ wanted?: boolean }> } | null | undefined} torrent the engine's report of it
 */
export function wantsNoFile (torrent) {
  const rows = Array.isArray(torrent?.episodes) ? torrent.episodes : []
  return torrent?.wholePackFallback === true && rows.length > 1 && !rows.some((row) => row?.wanted)
}

/**
 * Whether this ledger row is an episode whose stuck-download tries are used up.
 *
 * `deadSwarmVerdict` marks the last allowed stuck pick `skipped`. A row this answers true for is held: no
 * unattended sweep searches it again, and it waits on the pending-decisions banner for the
 * user. An explicit retry dismisses the row, which clears the count.
 *
 * @param {{ status?: string, reason?: string, deadRetries?: number } | null | undefined} ev
 * @param {{ maxRetries?: number }} [opts]
 */
export function deadRetriesExhausted (ev, opts = {}) {
  if (ev?.status !== 'skipped' || ev?.reason !== 'dead_swarm') return false
  return (Number(ev.deadRetries) || 0) >= (opts.maxRetries ?? MAX_DEAD_RETRIES)
}

/**
 * Whether a given-up episode gets its tries again: a day has passed since it was given up, or the server says there is something
 * new for it (a new release, or an answer that changed). Its count of stuck picks starts over then.
 *
 * @param {{ status?: string, reason?: string, deadRetries?: number, updatedAt?: number } | null | undefined} ev the episode's record
 * @param {{ now?: number, event?: boolean, reopenMs?: number, maxRetries?: number }} [opts] `event`: the check was started by the server's change file
 */
export function giveUpReopens (ev, opts = {}) {
  if (!deadRetriesExhausted(ev, opts)) return false
  if (opts.event) return true
  const since = Number(ev.updatedAt) || 0
  return (Number(opts.now) || Date.now()) - since >= (opts.reopenMs ?? GIVE_UP_REOPEN_MS)
}
