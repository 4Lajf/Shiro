/**
 * Map Shiro torrent store activity → AutoGrab ledger statuses.
 * Torrent modules are imported lazily to avoid boot-time circular deps.
 */
import { SEASONAL } from '@/modules/bridgeShiro.js'
import Debug from 'debug'

import { createStallClock, deadSwarmVerdict, wantsNoFile, MAX_DEAD_RETRIES, TRICKLE_SECOND_AFTER_MS } from './hashRematch.js'
import { secondDue, raceVerdict, secondTakesOver, silentSince, loserFile } from './besideRace.js'
import { createDiskProofAsks, diskProofKey } from './diskProofAsks.js'
import { noteRefused, refusedAs, refusedRow } from './refusedReleases.js'

const debug = Debug('ui:seasonal:status')

/** Queued with no matching torrent for this long: dismissed as an enqueue that never landed. */
const ORPHAN_QUEUED_MS = 12_000
/**
 * A "queued" record that names no release (the app closed between the record's two writes) is dropped at this age, so the
 * next check looks for the episode again. Nothing in the lists can answer for it, and it stood for good (owner 2026-11-11:
 * nothing final in silence). Longer than fetching a release's file and handing it to the engine takes.
 */
export const QUEUED_NO_RELEASE_MS = 5 * 60_000

/**
 * A download that stands in Downloads unfinished with nothing working on it (`isStopped`) keeps its episode this long: it may go on by
 * itself or be resumed. After that the episode is looked for again.
 */
export const STOPPED_MS = 6 * 60 * 60_000

/** How long a given-up download may take to stop before its episode is looked at again all the same. */
const STOP_WAIT_MS = 60_000

let started = false
let syncTimer = null
let syncInFlight = false
let syncPending = false
let powerSuspended = false
/** The last sync saw a row whose state depends on time (queued, downloading, matched): the quiet tick then runs every 5 s. */
let timeSensitive = true
let lastSyncAt = 0
/** With nothing in flight the quiet tick only re-checks ready rows (files deleted outside the app) this often. */
const IDLE_SYNC_MS = 60_000
/** @type {null | { stagingTorrents: any, seedingTorrents: any, completedTorrents: any, loadedTorrent: any, loadingSession: any, network: any }} */
let stores = null
/** Called with `{ anilistId, episode }` when a download is given up for moving nothing, so the next release is asked for at once. */
let onGaveUp = null
/** Stops a given-up download where it is (its files stay, the viewer can resume it): set at start from torrent.js. */
let pauseStuck = null
/** When the records being moved to another number of their episode have been (ownNumbers.js). @type {null | (() => Promise<any>)} */
let numbersSettled = null
/** Called with `{ anilistId, episode, hash, kept, since }` when an episode's download has kept nothing for three minutes (besideRace.js). */
let onSilent = null
/** Removes a download from the app's lists with what it fetched (the one of two that does not stay): set at start from torrent.js. */
let removeWithFiles = null
/** The episodes a second download is being asked for right now. */
const askingSecond = new Set()
/** Episode -> its second download, as of the last look: a second whose episode's record is gone is removed. */
let secondsSeen = new Map()

/** The bytes a download holds of the files it is wanted for, as the stuck-download clock reads them (hashRematch.js). @param {any} torrent */
function keptOf (torrent) {
  const kept = Number(torrent?.keptBytes)
  return Number.isFinite(kept) ? kept : (Number(torrent?.progress) || 0)
}

/** Stops fetching one file of a download, leaving the rest and what is on disk: set at start from torrent.js. */
let dropFile = null
/** The rows of a download's videos as last reported, for one the engine lists without them (torrent.js `episodeRowMemory`). */
let recallRows = null

/** A download's video rows: the engine's own, else the last ones it reported. @param {any} torrent @param {string} hash @returns {any[]} */
function videoRows (torrent, hash) {
  if (Array.isArray(torrent?.episodes) && torrent.episodes.length) return torrent.episodes
  return recallRows?.(hash)?.rows || []
}

/**
 * Remove the one of an episode's two downloads that does not stay, with its partial file; it is not shared. A pack that also holds
 * finished episodes, or others still wanted, loses only this episode's file (besideRace.js `loserFile`): a finished download is kept (R9).
 * @param {string} hash @param {{ anilistId: number, episode: number }} of the episode @param {any[]} queue the episodes' records
 */
export async function dropLoser (hash, of, queue) {
  if (!hash) return
  const lower = String(hash).toLowerCase()
  const torrent = allTorrents().find((t) => String(t.infoHash || '').toLowerCase() === lower)
  const file = loserFile(videoRows(torrent, lower), of, lower, queue)
  try {
    if (file === 'all') {
      debug('removing the download that does not stay, with its files', hash)
      await removeWithFiles?.(hash, { destroyStore: true, onlyOwn: true }) // nobody was asked: a file that was there before stays
    } else if (file != null) {
      debug(`${of.anilistId}:${of.episode} leaves a download that holds other episodes, file ${file}`, hash)
      dropFile?.(hash, file)
    } else debug('the download that does not stay holds other episodes and is left as it is', hash)
  } catch (e) { debug('removing a download that does not stay failed', e) }
}
/** When each torrent being downloaded last received bytes, as seen while the app runs (hashRematch.js). */
const stallClock = createStallClock()

/** Asks the engine to read a downloaded episode's file (torrent.js `proveOnDisk`); null where the engine cannot be asked. */
let askDisk = null
/** The questions put to the engine while the app runs (diskProofAsks.js). */
const diskAsks = createDiskProofAsks()

/**
 * A download that is held and whole, with no proof of this run that its file is the episode: the proof lives only while the app
 * runs, so after a restart every downloaded, unwatched episode is here. The engine is asked, once, to read the file from the
 * disk (client/lib/diskProof.js); no request leaves the computer. Before, the episode was marked "may not be this episode" at
 * once and the next check handed its release over again (audit row A18, measured 2026-11-12).
 * @param {import('./types.js').GrabEvent} ev @param {string} hash
 * @returns {'wait' | 'no'} 'wait': the engine is reading, the record is left as it is; 'no': not confirmed, or it cannot be asked
 */
function diskProofFor (ev, hash, now = Date.now()) {
  if (!askDisk || !hash || ev?.anilistId == null || ev?.episode == null) return 'no'
  const key = diskProofKey(ev, hash)
  const next = diskAsks.next(key, now)
  if (next !== 'ask') return next
  let sent = false
  try {
    sent = !!askDisk(hash, Number(ev.anilistId), Number(ev.episode))
  } catch (e) {
    debug('asking the engine to read a downloaded file failed', e)
  }
  if (!sent) return 'no'
  debug(`${ev.anilistId}:${ev.episode} asked the engine to confirm its file on disk, hash=${hash}`)
  diskAsks.asked(key, now)
  return 'wait'
}

/**
 * The engine's answer to `diskProofFor` (torrent.js hands it on). A yes arrives after the proof itself; either way the records are
 * looked at again now.
 * @param {{ infoHash?: string, targetMediaId?: number, targetEpisode?: number, proven?: boolean }} detail
 */
export function diskProofAnswered (detail) {
  if (!diskAsks.answered(diskProofKey({ anilistId: detail?.targetMediaId, episode: detail?.targetEpisode }, detail?.infoHash), !!detail?.proven)) return
  debug(`${detail.targetMediaId}:${detail.targetEpisode} file on disk ${detail.proven ? 'confirmed' : 'not confirmed'}, hash=${detail.infoHash}`)
  if (detail.proven) import('./localDisk.js').then(({ scheduleLocalDiskScan }) => scheduleLocalDiskScan()).catch(() => {})
  scheduleSync()
}

function sessionReady () {
  // Avoid false "torrent_removed" while WebTorrent restores / reconnects (stores are empty).
  return !!stores && stores.loadingSession?.value === false
}

/** The downloads whose folder cannot be reached at this start (torrent.js `awayTorrents`), as read with the lists of the look that runs. */
let awayNow = new Set()
/** Whether the engine said this download's folder cannot be reached at this start. @param {string} hash */
function isAway (hash) {
  return !!hash && awayNow.has(String(hash).toLowerCase())
}

function allTorrents () {
  if (!stores) return []
  const list = []
  if (stores.loadedTorrent.value?.infoHash) list.push(stores.loadedTorrent.value)
  for (const t of stores.stagingTorrents.value || []) list.push(t)
  for (const t of stores.seedingTorrents.value || []) list.push(t)
  for (const t of stores.completedTorrents.value || []) list.push(t)
  return list
}

/**
 * Whether a whole pack taken for several episodes at once (`detail.multiEpisodeBatch`, enqueue.js) holds this one. Its files were
 * chosen by their names, so the engine has no proof of any of them: the Library's list says it, or the finished file named as the
 * episode, or, in a pack that counts its episodes another way, a finished file for every episode asked for.
 * @param {import('./types.js').GrabEvent} ev @param {any} torrent a download that is whole
 */
async function packHolds (ev, torrent) {
  if (ev.detail?.multiEpisodeBatch !== true) return false
  try {
    const { libraryHasEpisode } = await import('@/modules/library/diskMap.js')
    if (libraryHasEpisode(ev.anilistId, ev.episode)) return true
  } catch {}
  // Of a whole download every wanted file is there, also where the last rows were reported a moment before its end.
  const there = videoRows(torrent, String(ev.hash || '').toLowerCase()).filter((row) => row?.done || row?.wanted)
  if (there.some((row) => row.episode != null && Number(row.episode) === Number(ev.episode))) return true
  return there.length > 0 && there.length >= (Number(ev.detail.wantedEpisodes?.length) || 1)
}

/** Whether nothing works on a download: it is in the finished list alone, not whole, and not because the viewer paused it. @param {any} torrent */
function isStopped (torrent) {
  const hash = String(torrent.infoHash || '').toLowerCase()
  const is = (/** @type {any} */ t) => String(t?.infoHash || '').toLowerCase() === hash
  return !torrent.paused && !isWhole(torrent) && (stores.completedTorrents.value || []).some(is) &&
    !is(stores.loadedTorrent.value) && !(stores.stagingTorrents.value || []).some(is) && !(stores.seedingTorrents.value || []).some(is)
}

/** Whether the engine fetches a download, or will by itself once there is space. @param {any} torrent */
export const isAtWork = (torrent) => !!torrent?.infoHash && (!torrent.paused || !!torrent.noSpace) && !(Number(torrent.progress) >= 1)

/** The given-up downloads the engine still lists as running, by "show:episode". @type {Map<string, { anilistId: number, episode: number, hash: string, until: number }>} */
const stopping = new Map()
/** @param {string} hash */
const stillRuns = (hash) => [stores.loadedTorrent.value, ...(stores.stagingTorrents.value || [])].some((t) => isAtWork(t) && String(t.infoHash).toLowerCase() === hash)
/** @param {{ anilistId: number, episode: number }} of */
const lookAgain = ({ anilistId, episode }) => { Promise.resolve().then(() => onGaveUp?.({ anilistId, episode })).catch((e) => debug('retry after a given-up download failed', e)) }

/**
 * Stop a given-up download and have its episode looked at again once the engine's lists show that it stopped: the pause is only a
 * message, a server's download takes seconds to end, and a check that finds the old one running takes nothing.
 * @param {import('./types.js').GrabEvent} ev @param {string} hash @param {number} now
 */
async function stopAndLookAgain (ev, hash, now) {
  try { await pauseStuck?.(hash) } catch (e) { debug('pausing a given-up download failed', e) }
  if (pauseStuck && stillRuns(hash)) stopping.set(`${ev.anilistId}:${ev.episode}`, { anilistId: ev.anilistId, episode: ev.episode, hash, until: now + STOP_WAIT_MS })
  else lookAgain(ev)
}

/** @param {import('./types.js').GrabEvent[]} queue @param {number} now */
function lookAgainAtStopped (queue, now) {
  for (const [key, of] of stopping) {
    const row = (queue || []).find((ev) => `${ev?.anilistId}:${ev?.episode}` === key)
    const isOurs = row?.status === 'failed' && String(row.hash || '').toLowerCase() === of.hash
    if (isOurs && stillRuns(of.hash) && now < of.until) continue
    stopping.delete(key)
    if (isOurs) lookAgain(of)
  }
}

/** Whether a download is whole: its own done signal, or full progress with no incomplete flag (never a rounded 99.9%). @param {any} torrent */
const isWhole = (torrent) => torrent.done === true || ((Number(torrent.progress) || 0) >= 1 && torrent.incomplete !== true)

/**
 * @param {import('./types.js').GrabEvent} ev
 * @param {any} torrent
 * @returns {Promise<{ status: string, reason?: string | null, detail?: any } | null>}
 */
async function nextState (ev, torrent) {
  if (!torrent) return null
  const hasExactDelivery = async () => {
    try {
      const { isAlreadyLocal } = await import('./enqueue.js')
      return await isAlreadyLocal(ev.anilistId, ev.episode, ev.hash)
    } catch (e) {
      debug('exact delivery lookup failed', e)
      return false
    }
  }
  if (await hasExactDelivery()) return { status: 'ready', reason: null }
  const progress = Number(torrent.progress) || 0
  // A rounded 99.9% UI progress value is not torrent completion. Only the torrent's own
  // done signal or a full progress value with no incomplete flag may produce an unverified
  // completion failure.
  const done = isWhole(torrent)
  if (done) {
    // File-done mapping and activity updates cross separate MessagePort messages.  A short
    // retry prevents their ordinary ordering race from turning a newly proven child into a
    // permanent false failure; failed delivery rows stay eligible for later reconciliation.
    await new Promise((resolve) => setTimeout(resolve, 250))
    if (await hasExactDelivery()) return { status: 'ready', reason: null }
    if (await packHolds(ev, torrent)) return { status: 'ready', reason: null }
    // Whole, and no proof of this run: the engine reads the file from the disk first. The record stays as it is until it answers.
    if (diskProofFor(ev, String(ev.hash || '').toLowerCase()) === 'wait') return null
    return {
      status: 'failed',
      reason: 'delivery_unverified',
      detail: { cause: 'delivery_unverified' }
    }
  }

  const incomplete = !done && (!!torrent.incomplete || progress < 1)
  // Soft-paused downloads stay in completedTorrents with paused:true
  if (torrent.paused && incomplete) {
    return { status: 'downloading', reason: 'paused' }
  }
  if (torrent.relay && torrent.waiting) return { status: 'queued', reason: 'waiting_for_server' }
  if (isStopped(torrent)) return { status: 'queued', reason: 'waiting_to_continue' }
  if (progress > 0.01 || torrent.incomplete) {
    return { status: 'downloading', reason: null }
  }
  return { status: 'queued', reason: null }
}

/**
 * @param {import('./types.js').GrabEvent} ev
 * @param {{ status: string, reason?: string | null, detail?: any }} next
 */
function needsUpdate (ev, next) {
  if (ev.status !== next.status) return true
  const prevReason = ev.reason || null
  const nextReason = next.reason || null
  if (prevReason !== nextReason) return true
  return String(ev.detail?.cause || '') !== String(next.detail?.cause || '')
}

/**
 * The Download Server refused one of an episode's downloads and nothing else may fetch it: the record says so, and the next pick leaves
 * it out (refusedReleases.js).
 * @param {import('./types.js').GrabEvent & { beside?: any }} ev @param {string} hash @param {unknown} why
 */
async function recordRefused (ev, hash, why) {
  debug(`${ev.anilistId}:${ev.episode} refused by the download server (${why}), hash=${hash}`)
  const row = refusedRow(ev, hash, why)
  const second = String(ev.beside?.hash || '').toLowerCase()
  const of = { anilistId: ev.anilistId, episode: ev.episode }
  if (second === hash) await SEASONAL.upsertGrab({ ...of, beside: { none: true, forHash: ev.hash }, ...(row.besideLost ? { besideLost: row.besideLost } : {}) })
  else if (second) await SEASONAL.upsertGrab({ ...ev, ...secondTakesOver(ev) })
  else await SEASONAL.upsertGrab({ ...ev, ...row })
}

/**
 * The engine's word that the Download Server refused a release and that it does nothing more for it (torrent.js hands it on).
 * @param {string} infoHash @param {unknown} why relayServerConfig.js `relayRefusalReason`
 */
export async function releaseRefused (infoHash, why) {
  const hash = String(infoHash || '').toLowerCase()
  if (!hash) return
  noteRefused(hash, why)
  const queue = await SEASONAL.getQueue() || []
  for (const ev of queue) {
    if (!['queued', 'downloading', 'matched'].includes(ev?.status)) continue
    if (String(ev.hash || '').toLowerCase() === hash || String(ev.beside?.hash || '').toLowerCase() === hash) await recordRefused(ev, hash, why)
  }
}

async function dismissGone (ev, why = 'torrent gone') {
  // Gone because it was refused, read from lists older than the word about it: the record keeps what it says.
  const refused = refusedAs(ev.hash)
  if (refused) return recordRefused(ev, String(ev.hash).toLowerCase(), refused)
  debug(`${why} dismiss ${ev.anilistId}:${ev.episode} hash=${ev.hash || '-'}`)
  await SEASONAL.dismissGrab({ anilistId: ev.anilistId, episode: ev.episode })
}

/**
 * Drop "ready" ledger rows when the torrent and local files are both gone
 * (keeps catch-up / Incoming from showing ghost ready eps).
 * Not one the viewer's own Usenet app finished (client.js `nzbJobDone`, `detail.by`): its file lies in that app's folder, which
 * nothing here can look into, and with its row gone the next check handed the same post over again.
 * @param {import('./types.js').GrabEvent[]} queue
 * @param {Map<string, any>} byHash
 */
async function cleanupReadyOrphans (queue, byHash) {
  if (!sessionReady()) return
  const readyEvents = (queue || []).filter((ev) => ev?.status === 'ready' && ev.anilistId != null && ev.episode != null &&
    !(ev.reason === 'usenet_downloaded' && ev.detail?.by))
  if (!readyEvents.length) return

  const { isAlreadyLocal } = await import('./enqueue.js')
  let dismissed = 0
  for (const ev of readyEvents) {
    const hash = String(ev.hash || '').toLowerCase()
    let local = false
    try {
      // A file the built-in Usenet downloader saved is on the Library's list, never with the torrent engine, whatever hash its row names.
      local = await isAlreadyLocal(ev.anilistId, ev.episode, ev.reason === 'usenet_downloaded' ? undefined : hash || undefined)
    } catch (e) {
      debug('isAlreadyLocal failed', e)
      continue
    }
    if (local) continue
    // Its folder cannot be reached at this start: the download is not gone, and the episode is not fetched a second time.
    if (isAway(hash)) continue
    if (hash && byHash.has(hash)) {
      if (isWhole(byHash.get(hash)) && await packHolds(ev, byHash.get(hash))) continue
      // After a restart no downloaded episode has its proof: the engine is asked to read the file before the record is touched.
      if (diskProofFor(ev, hash) === 'wait') continue
      // The swarm is still present, but its root hash is not proof for this target.  Downgrade
      // stale/legacy ready rows instead of preserving an attractive but false completion.
      await SEASONAL.upsertGrab({
        ...ev,
        status: 'failed',
        reason: 'delivery_unverified',
        detail: { cause: 'delivery_unverified' },
        updatedAt: Date.now()
      })
      continue
    }
    await dismissGone(ev, 'ready orphan')
    dismissed++
  }
  if (dismissed) {
    try {
      const { scheduleLocalDiskScan } = await import('./localDisk.js')
      scheduleLocalDiskScan()
    } catch (_) {}
  }
}

async function syncOnce () {
  // During restore/reconnect the stores are deliberately empty. Do not transition a ledger
  // row based on a half-restored worker or a stale volatile proof witness.
  if (!sessionReady()) {
    // Torrents coming back after a restore start their stuck-download clock again.
    stallClock.clear()
    return
  }
  // A record and its file's proof being moved to another number of the episode would not know each other.
  await numbersSettled?.()
  let queue = []
  try {
    queue = await SEASONAL.getQueue()
  } catch (e) {
    debug('getQueue failed', e)
    return
  }

  const torrents = allTorrents()
  // Read with the lists, in one go: a look never judges a download by old lists and a newer "away" set.
  awayNow = new Set(stores.awayTorrents?.value || [])
  const byHash = new Map(torrents.map((t) => [String(t.infoHash || '').toLowerCase(), t]))
  const now = Date.now()
  const ready = sessionReady()
  lookAgainAtStopped(queue, now)
  // Only what the engine is downloading can be stuck: the staging list. A paused download sits in the completed list, a playing
  // one is the loaded torrent, and one queued behind higher-priority downloads (`priorityPaused`) is waiting, not stuck. With the
  // computer offline nothing can arrive for any release, so nothing is judged and every wait starts again once it is back.
  const offline = stores.network?.value === 'offline' || powerSuspended
  const staged = new Map((stores.stagingTorrents.value || []).map((t) => [String(t.infoHash || '').toLowerCase(), t]))
  // `waiting`: held back while an episode is being watched ("Streamed Download" gives the watched file the whole connection).
  // `paused` / `noSpace`: a paused staging download (by the user or for low disk space) is not actively fetching; holding its
  // stall clock ensures it gets a fresh 12-minute window when resumed instead of tripping `dead_swarm` on the first tick.
  for (const [hash, t] of staged) stallClock.note(hash, t, now, { held: offline || !!t.priorityPaused || !!t.waiting || !!t.paused || !!t.noSpace })
  stallClock.keepOnly(new Set(staged.keys()))

  const active = (queue || []).filter((ev) =>
    ev?.hash && (
      ['queued', 'downloading', 'matched'].includes(ev.status) ||
      (ev.status === 'failed' && ev.reason === 'delivery_unverified')
    )
  )
  lastSyncAt = now
  timeSensitive = active.some((ev) => ev.status !== 'failed')

  for (const ev of active) {
    const hash = String(ev.hash || '').toLowerCase()
    const torrent = byHash.get(hash)
    if (torrent) {
      let next = await nextState(ev, torrent)
      if (!next) continue
      // The mapping bridge can revoke a proof while this run awaited a status lookup. Read it
      // once more immediately before any ready upsert, then let the serialized scheduler
      // reconcile the newer state instead of allowing an old snapshot to win the race.
      if (next.status === 'ready') {
        next = await nextState(ev, torrent)
        if (!next || !sessionReady()) return
      }
      // A second download beside a silent one (besideRace.js). Every note on the record ends this look of the episode: the next
      // look reads the record again.
      const watched = !offline && staged.has(hash) && !staged.get(hash).priorityPaused && !staged.get(hash).waiting
      const second = String(ev.beside?.hash || '').toLowerCase()
      if (second && next.status === 'ready') {
        // The episode's own download delivered: the second is not needed.
        await SEASONAL.upsertGrab({ anilistId: ev.anilistId, episode: ev.episode, beside: null })
        await dropLoser(second, ev, queue)
        continue
      }
      if (second && watched && next.reason !== 'paused') {
        const secondTorrent = byHash.get(second)
        const verdict = raceVerdict(ev.beside, { firstKept: keptOf(staged.get(hash)), secondKept: keptOf(secondTorrent), secondPresent: !!secondTorrent, now })
        if (verdict === 'first') {
          debug(`${ev.anilistId}:${ev.episode} the first download kept bytes again: it stays, the second goes`)
          await SEASONAL.upsertGrab({ anilistId: ev.anilistId, episode: ev.episode, beside: null })
          await dropLoser(second, ev, queue)
          continue
        }
        if (verdict === 'second') {
          debug(`${ev.anilistId}:${ev.episode} the second download kept a byte first: it stays, the first goes`)
          // The record names the second before the first is removed: a removed download whose record still names it reads as deleted.
          await SEASONAL.upsertGrab({ ...ev, ...secondTakesOver(ev, { now, kept: true }) })
          await dropLoser(hash, ev, queue)
          continue
        }
        if (verdict === 'gone') {
          await SEASONAL.upsertGrab({ anilistId: ev.anilistId, episode: ev.episode, beside: { none: true, forHash: hash } })
          continue
        }
      }
      const key = `${ev.anilistId}:${ev.episode}`
      const trickleSecond = watched ? stallClock.trickleMetrics(hash, now, TRICKLE_SECOND_AFTER_MS) : null
      if (!second && watched && onSilent && !askingSecond.has(key) && next.status !== 'ready' && next.status !== 'failed' && next.reason !== 'paused' &&
        secondDue(ev, { now, idleSince: stallClock.idleSince(hash), trickle: trickleSecond, trickleAfterMs: TRICKLE_SECOND_AFTER_MS })) {
        askingSecond.add(key)
        const silent = { anilistId: ev.anilistId, episode: ev.episode, hash, kept: keptOf(staged.get(hash)), since: silentSince(ev, stallClock.idleSince(hash)), ...(trickleSecond?.trickling ? { forTrickle: true } : {}) }
        Promise.resolve().then(() => onSilent(silent)).catch((e) => debug('asking for a second download failed', e)).finally(() => { askingSecond.delete(key); scheduleSync() })
      }
      // A download that has kept nothing of its file for twelve minutes (hashRematch.js DEAD_SWARM_MS), or kept trickling at an
      // infeasible pace for twelve minutes (5.27), is given up so the next release gets a turn.
      if (!offline && next.status !== 'ready' && next.status !== 'failed' && next.reason !== 'paused' && staged.has(hash) && !staged.get(hash).priorityPaused && !staged.get(hash).waiting) {
        // By the record's own clock (`clockFrom`): a note about a second download does not start the twelve minutes again.
        // A release none of whose videos could be matched to the episode wants no file: nothing will arrive, so it is given up
        // at once, with its own reason on the record.
        const noFile = wantsNoFile(staged.get(hash))
        const { dead, exhausted, cause } = noFile
          ? { dead: true, exhausted: (Number(ev.deadRetries) || 0) + 1 >= MAX_DEAD_RETRIES, cause: 'no_file_for_episode' }
          : deadSwarmVerdict({ ...ev, updatedAt: Number(ev.clockFrom) || ev.updatedAt }, { now, idleSince: stallClock.idleSince(hash), trickle: stallClock.trickleMetrics(hash, now) })
        if (dead) {
          const deadRetries = (Number(ev.deadRetries) || 0) + 1
          if (second && !exhausted && byHash.has(second)) {
            // Both silent: the first is given up as before, and the second is the episode's download from here on.
            debug(`${ev.anilistId}:${ev.episode} ${cause === 'trickling' ? 'trickling' : 'nothing of the file'} for 12 min (try ${deadRetries}) → the second download takes over`)
            await SEASONAL.upsertGrab({ ...ev, ...secondTakesOver(ev, { now }), deadRetries })
            await dropLoser(hash, ev, queue)
            continue
          }
          // The episode's tries are used up: its second download goes with it.
          if (second) await dropLoser(second, ev, queue)
          debug(`${ev.anilistId}:${ev.episode} ${cause === 'trickling' ? 'trickling' : 'nothing of the file'} for 12 min (try ${deadRetries}) → ${exhausted ? 'skipped' : 'failed'}`)
          await SEASONAL.upsertGrab({
            ...ev,
            // `skipped` stops the cycle; `failed` leaves the episode retriable with a
            // different release. Either way the dead hash stays burned in the ledger.
            status: exhausted ? 'skipped' : 'failed',
            reason: 'dead_swarm',
            // Why it was given up, when it was not pure silence (reasons.js words it).
            detail: noFile ? { cause: 'no_file_for_episode' } : (cause === 'trickling' ? { cause: 'trickling' } : undefined),
            deadRetries,
            beside: null,
            updatedAt: now
          })
          // Left running, it could wake up later and download the episode a second time beside the next release.
          // (One that wants no file holds nothing: it is removed, so no empty row is left in the downloads list.)
          if (noFile) await dropLoser(hash, ev, queue)
          else if (exhausted) try { await pauseStuck?.(hash) } catch (e) { debug('pausing a stuck download failed', e) }
          if (!exhausted) noFile ? lookAgain(ev) : await stopAndLookAgain(ev, hash, now)
          continue
        }
      }
      if (next.reason === 'waiting_to_continue' && ev.reason === next.reason && !offline && now - Number(ev.updatedAt || 0) >= STOPPED_MS) {
        debug(`${ev.anilistId}:${ev.episode} nothing worked on its download for hours: it is looked for again`)
        await SEASONAL.upsertGrab({ ...ev, status: 'failed', reason: 'enqueue_failed', detail: { cause: 'download_stopped' }, beside: null, updatedAt: now })
        // It must not wake up beside the next one.
        await stopAndLookAgain(ev, hash, now)
        continue
      }
      if (!needsUpdate(ev, next)) continue
      debug(`${ev.anilistId}:${ev.episode} ${ev.status}/${ev.reason || '-'} → ${next.status}/${next.reason || '-'}`)
      /** @type {import('./types.js').GrabEvent} */
      const updated = {
        ...ev,
        status: next.status,
        updatedAt: now,
        reason: next.reason || null,
        // A pack taken for several episodes stays marked as one: that is how it is told to hold this episode once it is whole.
        ...(next.reason == null ? { detail: ev.detail?.multiEpisodeBatch ? ev.detail : undefined } : (next.detail ? { detail: next.detail } : {})),
        // A download that arrived: earlier stuck picks of this episode no longer count against a later one.
        ...(next.status === 'ready' && ev.deadRetries ? { deadRetries: 0 } : {})
      }
      await SEASONAL.upsertGrab(updated)
      if (next.status === 'ready') {
        try {
          const { notifyGrabReady } = await import('./notify.js')
          await notifyGrabReady(updated)
        } catch (e) {
          debug('notify failed', e)
        }
        try {
          const { scheduleLocalDiskScan } = await import('./localDisk.js')
          scheduleLocalDiskScan()
        } catch (_) {}
      }
      continue
    }

    // Stores empty during restore/crash — never treat as deleted yet.
    if (!ready) continue
    // Its folder cannot be reached at this start (a drive not plugged in): not deleted, so nothing is fetched again.
    if (isAway(hash)) continue

    const age = now - Number(ev.updatedAt || 0)

    // The episode's download is gone and a second runs beside it: the second is the episode's download now. (One the viewer
    // removed by hand took the episode's record with it, and is not seen here.)
    const beside = String(ev.beside?.hash || '').toLowerCase()
    if (beside && byHash.has(beside) && (ev.status === 'downloading' || age >= ORPHAN_QUEUED_MS)) {
      await SEASONAL.upsertGrab({ ...ev, ...secondTakesOver(ev, { now, kept: keptOf(byHash.get(beside)) > 0 }) })
      continue
    }

    // Active download / match disappeared → deleted; clear badge, no fail state.
    if (ev.status === 'downloading' || ev.status === 'matched') {
      await dismissGone(ev, 'active removed')
      continue
    }

    // Queued never landed, or was removed before first byte.
    if (ev.status === 'queued' && age >= ORPHAN_QUEUED_MS) {
      await dismissGone(ev, 'queued orphan')
    }
  }

  for (const ev of queue || []) {
    // (A built-in Usenet download has none for as long as it runs: usenetJobs.js.)
    if (ev?.status === 'queued' && !ev.hash && !ev.usenetJob && now - Number(ev.updatedAt || 0) >= QUEUED_NO_RELEASE_MS) await dismissGone(ev, 'queued without a release')
  }

  // A second download whose episode's record is gone (the viewer removed the episode's download, or dismissed the episode):
  // removed too, with what it fetched.
  const seconds = new Map((queue || []).filter((ev) => ev?.beside?.hash).map((ev) => [`${ev.anilistId}:${ev.episode}`, String(ev.beside.hash).toLowerCase()]))
  for (const [key, hash] of secondsSeen) {
    if (seconds.has(key) || !byHash.has(hash)) continue
    const [anilistId, episode] = key.split(':').map(Number)
    let flags = null
    try { flags = await SEASONAL.ledgerFlags({ anilistId, episode }) } catch (e) { debug('ledgerFlags failed', e); continue }
    if (!flags?.grabStatus && !flags?.unread) await dropLoser(hash, { anilistId, episode }, queue)
  }
  secondsSeen = seconds

  await cleanupReadyOrphans(queue, byHash)
}

function scheduleSync () {
  if (syncInFlight) {
    syncPending = true
    return
  }
  if (syncTimer) return
  syncTimer = setTimeout(() => {
    syncTimer = null
    runScheduledSync().catch((e) => debug('sync failed', e))
  }, 400)
}

async function runScheduledSync () {
  if (syncInFlight) {
    syncPending = true
    return
  }
  syncInFlight = true
  try {
    do {
      syncPending = false
      await syncOnce()
    } while (syncPending)
  } finally {
    syncInFlight = false
    if (syncPending) scheduleSync()
  }
}

/** Request a serialized status reconciliation after an exact-file proof changes. */
export function requestStatusBridgeSync () {
  scheduleSync()
}

/** Freeze stall clocks while the PC is suspended so sleep time never counts toward 3-min/12-min stall timeouts. */
export function onPowerSuspend () {
  powerSuspended = true
  stallClock.clear()
}

/** Resume stall clocks cleanly from the wake timestamp and trigger a sync. */
export function onPowerResume () {
  powerSuspended = false
  stallClock.clear()
  scheduleSync()
}

/**
 * Start watching torrent stores. Idempotent.
 * @param {{ onGaveUp?: (t: { anilistId: number, episode: number }) => any,
 *   onSilent?: (t: { anilistId: number, episode: number, hash: string, kept: number, since: number }) => any, settled?: () => Promise<any> }} [o]
 *   `onGaveUp`: asked to look at an episode again when its download is given up for moving nothing; `onSilent`: asked to start
 *   the next download beside one that has kept nothing for three minutes (besideRace.js)
 */
export async function startStatusBridge ({ onGaveUp: gaveUp = null, onSilent: silent = null, settled = null } = {}) {
  if (started) return
  started = true
  onGaveUp = gaveUp
  onSilent = silent
  numbersSettled = settled
  try {
    const [mod, net] = await Promise.all([import('@/modules/torrent.js'), import('@/modules/networking.js')])
    pauseStuck = mod.pause
    removeWithFiles = mod.untrack
    dropFile = mod.dropEpisode
    recallRows = (hash) => mod.episodeRowMemory?.recall(hash)
    askDisk = typeof mod.proveOnDisk === 'function' ? mod.proveOnDisk : null
    stores = {
      network: net.status,
      stagingTorrents: mod.stagingTorrents,
      seedingTorrents: mod.seedingTorrents,
      completedTorrents: mod.completedTorrents,
      loadedTorrent: mod.loadedTorrent,
      loadingSession: mod.loadingSession,
      awayTorrents: mod.awayTorrents
    }
    mod.onRefusedDownload?.((refused) => { releaseRefused(refused.infoHash, refused.reason).catch((e) => debug('recording a refused download failed', e)) })
    stores.stagingTorrents.subscribe(scheduleSync)
    stores.seedingTorrents.subscribe(scheduleSync)
    stores.completedTorrents.subscribe(scheduleSync)
    stores.loadedTorrent.subscribe(scheduleSync)
    stores.loadingSession.subscribe(scheduleSync)
    scheduleSync()
    // Periodic orphan / dead-swarm sweep even if torrent stores are quiet: every 5 s while a grab is in flight, else once a minute
    // (every sync is a queue IPC plus a file lookup per ready row; the stores already wake it on every torrent change).
    const orphanTick = setInterval(() => {
      if (timeSensitive || stopping.size || Date.now() - lastSyncAt >= IDLE_SYNC_MS) scheduleSync()
    }, 5_000)
    orphanTick.unref?.()
  } catch (e) {
    started = false
    debug('status bridge failed to start', e)
  }
}
