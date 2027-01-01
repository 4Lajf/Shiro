/**
 * A second download beside a silent one (pure rules; statusBridge.js acts on them).
 *
 * Owner 2026-11-12, on the twelve-minute give-up rule (hashRematch.js): "isint 12 minutes too much", and "yes" to: after three
 * minutes with no byte of the wanted file the next download of the episode starts beside the silent one; the twelve minutes
 * stay for a download that is alone. The wait itself cannot be shortened: of 40 recorded downloads with 1-2 seeders
 * (fixtures/weakDownloadRecordings.json) 25 worked, 22 of them with a first byte within three minutes and three only after
 * 341, 571 and 652 seconds. What changes is that the viewer no longer waits those minutes for the episode.
 *
 * Which one stays (the coordinator's MUST: for a series the download first chosen, the viewer's group and copy, stays
 * preferred):
 * - the FIRST stays when it keeps bytes of its file again before the second has kept any, and at a tie (both within one look);
 *   the second is then removed with what it fetched;
 * - the SECOND stays when it keeps a byte while the first is still silent; the first is removed with its partial file, is not
 *   shared, and is not picked again for this episode for a day;
 * - with both silent the first is given up at its twelve minutes as before, and the second becomes the episode's download.
 * Whichever stays, the group remembered for the series is not changed by a second download: the next episode asks for the
 * series' own group first again.
 *
 * On the episode's record: `beside` `{ hash, title, group, link, trusted, startedAt, firstKept }` while a second runs,
 * `{ none: true, forHash }` when none could be started for that first, null otherwise; `clockFrom`, the moment the record's
 * download went silent as far as the record knows (the record's own `updatedAt` moves with every note on it); `besideLost`
 * `{ [hash]: when }`, the downloads that lost to a second.
 */

/** How long a download may keep nothing of its file before the next one is started beside it. */
export const SECOND_AFTER_MS = 180_000
/** A second download that is in none of the app's lists this long after it was started is gone (removed by the viewer, or it never landed). */
export const SECOND_GONE_MS = 30_000
/** How long a download that lost to a second is left out when the episode is picked again (the same day a stuck one gets). */
export const LOST_FOR_MS = 24 * 60 * 60_000

const lower = (v) => String(v || '').toLowerCase()

/**
 * Since when the record's download has kept nothing of its file: the later of its last kept bytes as seen while the app runs
 * (`idleSince`, hashRematch.js `createStallClock`) and the record's own clock.
 * @param {{ updatedAt?: number, clockFrom?: number | null } | null | undefined} ev @param {number | null | undefined} idleSince
 */
export function silentSince (ev, idleSince) {
  return Math.max(Number(idleSince) || 0, Number(ev?.clockFrom) || Number(ev?.updatedAt) || 0)
}

/** How many bytes a second download must beat a trickling first by (in a trickle race) to take over. */
export const TRICKLE_RACE_LEAD_BYTES = 2 * 1024 * 1024

/**
 * Whether a second download should be asked for now: the episode's download is queued or downloading, not paused by the
 * viewer, has kept nothing for three minutes (or has been trickling at an infeasible pace for 6 minutes, 5.27), and no
 * second runs or was already asked for beside this same download.
 * @param {{ status?: string, reason?: string | null, hash?: string, updatedAt?: number, clockFrom?: number | null, beside?: any } | null | undefined} ev
 * @param {{ now?: number, idleSince?: number | null, afterMs?: number, trickle?: { trickling?: boolean, since?: number } | null, trickleAfterMs?: number }} [o]
 */
export function secondDue (ev, o = {}) {
  if (!ev || (ev.status !== 'queued' && ev.status !== 'downloading') || ev.reason === 'paused' || !ev.hash) return false
  if (ev.beside?.hash) return false
  if (ev.beside?.none && lower(ev.beside.forHash) === lower(ev.hash)) return false
  if (!(Number(o.idleSince) > 0)) return false
  const now = Number(o.now) || Date.now()
  if (now - silentSince(ev, o.idleSince) >= (o.afterMs ?? SECOND_AFTER_MS)) return true
  if (o.trickle?.trickling === true) {
    const trickleSince = Math.max(Number(o.trickle.since) || 0, Number(ev.clockFrom) || Number(ev.updatedAt) || 0)
    if (trickleSince > 0 && now - trickleSince >= (o.trickleAfterMs ?? 360_000)) return true
  }
  return false
}

/**
 * What the two downloads of an episode say now.
 * @param {{ hash?: string, startedAt?: number, firstKept?: number, forTrickle?: boolean } | null | undefined} beside the record's `beside`
 * @param {{ firstKept?: number | null, secondKept?: number | null, secondPresent?: boolean, now?: number }} o
 *   `firstKept` / `secondKept`: the bytes each holds of the files it is wanted for; `secondPresent`: the second is in one of
 *   the app's lists
 * @returns {'first' | 'second' | 'gone' | 'wait'} 'first': the first kept bytes again, the second goes; 'second': the second
 *   kept a byte while the first is silent (or outpaced a trickling first by TRICKLE_RACE_LEAD_BYTES), the first goes;
 *   'gone': the second is no longer there; 'wait': both silent / racing
 */
export function raceVerdict (beside, o = {}) {
  if (!beside?.hash) return 'wait'
  const now = Number(o.now) || Date.now()
  if (beside.forTrickle === true) {
    const firstGain = Math.max(0, (Number(o.firstKept) || 0) - (Number(beside.firstKept) || 0))
    const secondGain = Math.max(0, Number(o.secondKept) || 0)
    if (o.secondPresent === false) return now - (Number(beside.startedAt) || 0) >= SECOND_GONE_MS ? 'gone' : 'wait'
    if (secondGain >= TRICKLE_RACE_LEAD_BYTES && secondGain >= firstGain * 2) return 'second'
    if (firstGain >= TRICKLE_RACE_LEAD_BYTES && firstGain >= secondGain * 2) return 'first'
    return 'wait'
  }
  // The first choice is asked first: at a tie it stays.
  if ((Number(o.firstKept) || 0) > (Number(beside.firstKept) || 0)) return 'first'
  if (o.secondPresent === false) return now - (Number(beside.startedAt) || 0) >= SECOND_GONE_MS ? 'gone' : 'wait'
  if ((Number(o.secondKept) || 0) > 0) return 'second'
  return 'wait'
}

/**
 * The record's fields when the second becomes the episode's download.
 * @param {{ hash?: string, beside?: any, besideLost?: Record<string, number> } | null | undefined} ev
 * @param {{ now?: number, kept?: boolean }} [o] `kept`: the second has kept bytes (it is downloading, not only queued)
 */
export function secondTakesOver (ev, o = {}) {
  const b = ev?.beside
  if (!b?.hash) return null
  const now = Number(o.now) || Date.now()
  return {
    hash: lower(b.hash),
    title: b.title ?? undefined,
    group: b.group ?? undefined,
    link: b.link ?? undefined,
    trusted: b.trusted === true,
    status: o.kept ? 'downloading' : 'queued',
    reason: null,
    // What was noted of the first release (a pack taken for several episodes) is not true of the second.
    detail: undefined,
    beside: null,
    // Its own silence counts from its own start, not from this note.
    clockFrom: Number(b.startedAt) || now,
    besideLost: withLost(ev, ev.hash, now)
  }
}

/**
 * What goes when a download does not stay for an episode: 'all' of it, one file (its index), or null for nothing. A pack can hold
 * finished episodes and others still wanted; those stay.
 * @param {Array<{ index?: number | null, episode?: number | null, done?: boolean, wanted?: boolean }> | null | undefined} rows its videos (episodeFiles.js)
 * @param {{ anilistId?: number, episode?: number }} of the episode @param {string} hash
 * @param {Array<{ anilistId?: number, episode?: number, hash?: string, status?: string, beside?: any }> | null | undefined} records the episodes' records
 * @returns {'all' | number | null}
 */
export function loserFile (rows, of, hash, records) {
  const h = lower(hash)
  const others = (records || []).filter((r) => (lower(r?.hash) === h || lower(r?.beside?.hash) === h) && !['failed', 'skipped'].includes(r.status) &&
    !(Number(r.anilistId) === Number(of.anilistId) && Number(r.episode) === Number(of.episode)))
  const videos = rows || []
  if (videos.length <= 1) return others.length ? null : 'all'
  const held = videos.filter((r) => r?.done || r?.wanted)
  const named = held.filter((r) => r.episode != null && Number(r.episode) === Number(of.episode))
  const running = held.filter((r) => !r.done)
  const namedRunning = named.filter((r) => !r.done)
  // By its name; a pack that counts its episodes another way names none, and the one file still running is then the episode's.
  const mine = namedRunning.length === 1 ? namedRunning[0]
    : !named.length && running.length === 1 && !others.some((r) => r.status !== 'ready') ? running[0]
      : held.length === 1 && named.length === 1 ? named[0] : null
  if (!others.length && held.every((r) => r === mine)) return 'all'
  return mine && !mine.done && Number.isInteger(mine.index) ? mine.index : null
}

/** The record's `besideLost` with `hash` added and entries older than a day dropped. @param {any} ev @param {string | undefined} hash @param {number} now */
export function withLost (ev, hash, now) {
  /** @type {Record<string, number>} */
  const out = {}
  for (const [h, at] of Object.entries(ev?.besideLost || {})) if (now - (Number(at) || 0) < LOST_FOR_MS) out[lower(h)] = Number(at)
  if (hash) out[lower(hash)] = now
  return out
}

/**
 * What the downloads list says on each of an episode's two downloads while both run: one plain line, so two rows for one
 * episode are never unexplained (rules audit 2026-11-12).
 */
export const BESIDE_WORDS = Object.freeze({
  first: 'Nothing has arrived for 3 minutes, so Shiro is also trying another download of this episode. The first one to get data stays and the other is removed.',
  second: "Shiro started this download because nothing arrived from this episode's first one for 3 minutes. The first one to get data stays and the other is removed."
})

/**
 * Which of an episode's two downloads this one is, by the episodes' records: 'first' (a second runs beside it), 'second', or
 * null (the usual case: the episode has one download).
 * @param {string | null | undefined} hash @param {Array<{ hash?: string, beside?: any }> | null | undefined} records
 * @returns {'first' | 'second' | null}
 */
export function besideRole (hash, records) {
  const h = lower(hash)
  if (!h) return null
  for (const r of Array.isArray(records) ? records : []) {
    if (!r?.beside?.hash) continue
    if (lower(r.beside.hash) === h) return 'second'
    if (lower(r.hash) === h) return 'first'
  }
  return null
}

/** The downloads that lost to a second within the last day: left out when the episode is picked again. @param {any} ev @param {number} [now] */
export function lostHashes (ev, now = Date.now()) {
  return Object.entries(ev?.besideLost || {}).filter(([, at]) => now - (Number(at) || 0) < LOST_FOR_MS).map(([h]) => lower(h))
}
