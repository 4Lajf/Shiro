/**
 * Stand-in for UI-only modules (`svelte-sonner`, `.svelte` components) when renderer
 * logic is imported under Node.
 *
 * `cascadeSearch` pulls in `@/modules/settings.js`, which reaches a toast helper, which
 * reaches Svelte components. None of that runs in a probe, but Node still has to resolve
 * it. Anything read off this module answers as a callable no-op rather than throwing, so
 * a new UI import in the graph does not break the harness.
 */
import { writable } from 'simple-store-svelte'

const noop = () => undefined

/** Callable, and every property access returns another callable no-op. */
function makeStub () {
  const fn = function () { return undefined }
  return new Proxy(fn, {
    get (_t, prop) {
      if (prop === 'then') return undefined // never look thenable to `await`
      if (prop === Symbol.toPrimitive || prop === Symbol.toStringTag) return undefined
      if (prop === 'subscribe') return () => noop
      return makeStub()
    },
    apply () { return undefined },
    construct () { return {} }
  })
}

export const toast = makeStub()
export const Toaster = makeStub()
export default makeStub()

/**
 * Named exports the renderer imports from `.svelte` modules.
 *
 * These cannot be served by the Proxy above: ESM named exports are resolved statically at
 * link time, so `import { files } from '…MediaHandler.svelte'` fails with "does not provide
 * an export named 'files'" no matter what the module object does at runtime. The names have
 * to exist literally.
 *
 * The cost of missing one is that a whole module becomes unloadable under Node —
 * `common/modules/torrent.js` imports `files`, and that one line kept `client.js`,
 * `torrentSearch.js` and `workQueue.js` out of every probe and every load check.
 *
 * `harness-selfcheck.mjs` re-derives this list from the source and fails if a new named
 * import appears, so the set cannot silently fall behind.
 */
export const nowPlaying = writable(null)
export const files = writable([])
export const updateState = writable(null)
export const playActive = writable(false)

export const TABS = {}
export const version = '0.0.0-probe'
export const platformMap = {}

export const checkForZero = (v) => v
export const sanitiseTerms = (v) => v
export const findInCurrent = () => false
export const playAnime = () => undefined
export const openEpisodePicker = () => undefined
