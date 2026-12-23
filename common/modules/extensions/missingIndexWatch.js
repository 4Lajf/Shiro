/** How often a device that still has no search index looks whether it can download it. */
export const MISSING_INDEX_RECHECK_MS = 10 * 60_000

/**
 * A first start without a network, or on mobile data, leaves the device without an index. Nothing asked for it again until
 * the next start, so it is asked for when the network comes back and every now and then (Wi-Fi after mobile data gives no
 * such sign). Once the index is there, both do nothing.
 *
 * @param {{ network: { subscribe: (fn: (value: string) => void) => (() => void) }, isMissing: () => boolean, download: (o: { networkBack: boolean }) => void, every?: number }} o
 * @returns {() => void} stops watching
 */
export function watchMissingIndex ({ network, isMissing, download, every = MISSING_INDEX_RECHECK_MS }) {
  let last = ''
  const look = (networkBack) => { if (last !== 'offline' && isMissing()) download({ networkBack }) }
  const unsubscribe = network.subscribe((value) => {
    const networkBack = last === 'offline' && value !== 'offline'
    last = value
    if (networkBack) look(true)
  })
  const timer = setInterval(() => look(false), every)
  timer.unref?.()
  return () => { clearInterval(timer); unsubscribe() }
}
