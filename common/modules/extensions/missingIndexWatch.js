/** How often a device that still has no search index looks whether it can download it. */
export const MISSING_INDEX_RECHECK_MS = 10 * 60_000
const LONGEST_WAIT_MS = 24 * 3600_000

/**
 * A first start without a network, or on mobile data, leaves the device without an index. Nothing asked for it again until
 * the next start, so it is asked for when the network comes back and every now and then (Wi-Fi after mobile data gives no
 * such sign). A download that fails (a damaged file, a full disk) would fail the same way ten minutes later and fetch
 * everything again, so each failed download doubles the wait, up to a day. A look that started nothing (still on mobile data)
 * is no failure: the next look comes at the usual time. Once the index is there, nothing is asked.
 *
 * @param {{
 *   network: { subscribe: (fn: (value: string) => void) => (() => void) },
 *   isReady: () => boolean,
 *   isBusy: () => boolean,
 *   failedDownloads: () => number,
 *   download: (o: { networkBack: boolean }) => void,
 *   every?: number
 * }} o `isBusy`: a download runs; `failedDownloads`: how many have failed since the start
 * @returns {() => void} stops watching
 */
export function watchMissingIndex ({ network, isReady, isBusy, failedDownloads, download, every = MISSING_INDEX_RECHECK_MS }) {
  let last = ''
  let failures = 0
  let looksToSkip = 0
  let counted = failedDownloads()
  const look = (networkBack) => {
    if (last === 'offline' || isBusy()) return
    if (isReady() || networkBack) {
      failures = 0
      looksToSkip = 0
      counted = failedDownloads()
      if (isReady()) return
    }
    if (failedDownloads() > counted) {
      counted = failedDownloads()
      failures++
      looksToSkip = Math.min(2 ** failures, Math.ceil(LONGEST_WAIT_MS / every)) - 1
    }
    if (looksToSkip > 0) {
      looksToSkip--
      return
    }
    download({ networkBack })
  }
  const unsubscribe = network.subscribe((value) => {
    const networkBack = last === 'offline' && value !== 'offline'
    last = value
    if (networkBack) look(true)
  })
  const timer = setInterval(() => look(false), every)
  timer.unref?.()
  return () => { clearInterval(timer); unsubscribe() }
}
