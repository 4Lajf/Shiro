/**
 * The running app's side of removedRelease.js: which downloads it holds, how one is stopped, how the viewer is told, and when
 * the catch-up check runs. Loaded lazily (it reaches the torrent engine's lists and the toast), so the AutoGrab code that calls
 * it stays loadable without them.
 */
import { createRemovedReleaseWatch, storedHandled } from './removedRelease.js'

/** First catch-up check after the app starts (the engine has listed its downloads by then), and how often after that. */
const FIRST_CHECK_MS = 2 * 60_000
const CHECK_EVERY_MS = 24 * 60 * 60_000

/** @type {Promise<ReturnType<typeof createRemovedReleaseWatch>> | null} */
let watch = null

function theWatch () {
  watch ??= (async () => {
    const torrent = await import('@/modules/torrent.js')
    const { toast } = await import('svelte-sonner')
    return createRemovedReleaseWatch({
      // What is downloading or shared now: a download that only sits finished and unshared has nothing to stop.
      held: () => [torrent.loadedTorrent.value, ...(torrent.stagingTorrents.value || []), ...(torrent.seedingTorrents.value || [])].filter((entry) => entry?.infoHash),
      // The viewer's own pause: no more downloading, no more sharing, files and place in the list kept, resumable by hand.
      pause: (hash) => torrent.pause(hash),
      tell: ({ title, description }) => toast.warning(title, { description, duration: 60_000 }),
      handled: storedHandled(globalThis.localStorage)
    })
  })()
  return watch
}

/** A removal (or restoration) the server's change file announced. @param {{ btih: string, site: string, restored: boolean }} removed */
export async function onRemovedRelease (removed) {
  return (await theWatch()).onRemoved(removed)
}

let timer = null

/**
 * Start the catch-up checks, once: two minutes after start and then daily, each asking the server's existence check about the
 * held downloads (at most 50, one at a time). With the Shiru source off there is no client and nothing is asked.
 * @param {() => ({ existence: (btih: string, maxAgeSeconds?: number) => Promise<any> } | null)} client the connected release index client, or null
 */
export function startRemovedReleaseChecks (client) {
  if (timer) return
  const run = async () => {
    const index = client()
    if (index) await (await theWatch()).checkHeld({ existence: (btih, maxAge) => index.existence(btih, maxAge) }).catch(() => {})
    timer = setTimeout(run, CHECK_EVERY_MS)
    timer?.unref?.()
  }
  timer = setTimeout(run, FIRST_CHECK_MS)
  timer?.unref?.()
}
