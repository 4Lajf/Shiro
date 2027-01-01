/**
 * The running app's side of removedRelease.js: which downloads it holds, how one is stopped, how the viewer is told, and when
 * the catch-up check runs. Loaded lazily (it reaches the torrent engine's lists and the toast), so the AutoGrab code that calls
 * it stays loadable without them.
 */
import { createRemovedReleaseWatch, storedHandled, storedPlace, pauseAndSee } from './removedRelease.js'

/** First catch-up check after the app starts (the engine has listed its downloads by then), and how often after that. */
const FIRST_CHECK_MS = 2 * 60_000
const CHECK_EVERY_MS = 24 * 60 * 60_000
/** After a check that left some downloads out (no answer from the server, or a pause that did not happen). */
const CHECK_AGAIN_MS = 30 * 60_000
/** The rest between two rounds of one check (removedRelease.js `CHECK_ROUND` downloads a round). */
const ROUND_REST_MS = 30_000

/** @type {Promise<ReturnType<typeof createRemovedReleaseWatch>> | null} */
let watch = null

function theWatch () {
  if (watch == null) watch = (async () => {
    const torrent = await import('@/modules/torrent.js')
    const { toast } = await import('svelte-sonner')
    const { storedMarks } = await import('./removedMarks.js')
    // What is downloading or shared now can be stopped. A download that only sits finished and unshared (or paused) has nothing
    // to stop: it is asked about all the same (`idle`), told about and its row marked (security audit 2026-11-12: such a
    // download got no word and played like any other).
    const running = () => [torrent.loadedTorrent.value, ...(torrent.stagingTorrents.value || []), ...(torrent.seedingTorrents.value || [])].filter((entry) => entry?.infoHash)
    const held = () => {
      const active = running()
      const hashes = new Set(active.map((entry) => String(entry.infoHash).toLowerCase()))
      const idle = (torrent.completedTorrents.value || []).filter((entry) => entry?.infoHash && !hashes.has(String(entry.infoHash).toLowerCase())).map((entry) => ({ ...entry, idle: true }))
      return [...active, ...idle]
    }
    return createRemovedReleaseWatch({
      held,
      // The viewer's own pause: no more downloading, no more sharing, files and place in the list kept, resumable by hand. The
      // engine answers nothing to it, so its lists are read afterwards; a download they still show running was not stopped.
      pause: (hash) => pauseAndSee({ ask: () => torrent.pause(hash), running: () => running().some((entry) => String(entry.infoHash).toLowerCase() === hash && !entry.paused) }),
      tell: ({ title, description }) => toast.warning(title, { description, duration: 60_000 }),
      handled: storedHandled(globalThis.localStorage),
      marks: storedMarks,
      place: storedPlace(globalThis.localStorage)
    })
  })()
  return watch
}

/** A removal (or restoration) the server's change file announced. @param {{ btih: string, site: string, restored: boolean }} removed */
export async function onRemovedRelease (removed) {
  const outcome = await (await theWatch()).onRemoved(removed)
  if (outcome === 'stopped' && removed?.btih) {
    // If AutoGrab was actively downloading this removed release, unblock the episode as `nyaa_deleted`
    // (preserving the hash so `stuck` excludes it) and trigger a replacement pick.
    try {
      const h = String(removed.btih).toLowerCase()
      const { SEASONAL } = await import('@/modules/bridgeShiro.js')
      const queue = await SEASONAL.getQueue()
      const matching = (Array.isArray(queue) ? queue : []).filter((row) =>
        String(row?.hash || '').toLowerCase() === h && ['queued', 'downloading'].includes(row?.status)
      )
      for (const row of matching) {
        await SEASONAL.upsertGrab({
          anilistId: row.anilistId,
          episode: row.episode,
          status: 'failed',
          reason: 'nyaa_deleted',
          hash: h,
          updatedAt: Date.now()
        })
      }
      if (matching.length) {
        const { checkNow } = await import('./client.js')
        const { cache } = await import('@/modules/cache.js')
        for (const row of matching) {
          checkNow({ manual: false, anilistId: row.anilistId, episode: row.episode, askedMedia: cache.getMedia(row.anilistId) || null, recovery: true }).catch(() => {})
        }
      }
    } catch {}
  }
  return outcome
}

let timer = null

/**
 * The downloads AutoGrab's records say came from a trusted uploader (enqueue.js writes `trusted` beside the hash). A download
 * with no record, or an older record without the mark, is not in it and is asked about first.
 * @returns {Promise<Set<string>>}
 */
async function trustedDownloads () {
  try {
    const { SEASONAL } = await import('@/modules/bridgeShiro.js')
    const records = await SEASONAL.getQueue()
    return new Set((Array.isArray(records) ? records : []).filter((record) => record?.trusted === true && record.hash).map((record) => String(record.hash).toLowerCase()))
  } catch {
    return new Set()
  }
}

/**
 * Start the catch-up checks, once: two minutes after start and then daily, each asking the server's existence check about
 * every held download (one at a time, 50 and then a rest). A check that left some out comes again in half an hour. With the
 * Shiro source off there is no client and nothing is asked.
 * @param {() => ({ existence: (btih: string, maxAgeSeconds?: number, o?: { unreached?: 'null' | 'throw' }) => Promise<any> } | null)} client the connected release index client, or null
 */
export function startRemovedReleaseChecks (client) {
  if (timer) return
  const run = async () => {
    const index = client()
    let left = 0
    if (index) {
      const trusted = await trustedDownloads()
      const result = await (await theWatch()).checkHeld({
        // No answer from the server rejects here, so it is not taken for "the server has nothing on this one".
        existence: (btih, maxAge) => index.existence(btih, maxAge, { unreached: 'throw' }),
        rest: () => new Promise((resolve) => setTimeout(resolve, ROUND_REST_MS)),
        isTrusted: (btih) => trusted.has(btih)
      }).catch(() => null)
      left = result ? result.left : 1
    }
    timer = setTimeout(run, left ? CHECK_AGAIN_MS : CHECK_EVERY_MS)
    timer?.unref?.()
  }
  timer = setTimeout(run, FIRST_CHECK_MS)
  timer?.unref?.()
}

export function stopRemovedReleaseChecks () {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
}
