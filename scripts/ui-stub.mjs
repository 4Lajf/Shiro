/** Stand-in for UI-only modules when renderer logic is imported under Node. */
import { writable } from 'simple-store-svelte'

const noop = () => undefined

/** Callable, and every property access returns another callable no-op. */
function makeStub () {
  const fn = function () { return undefined }
  return new Proxy(fn, {
    get (_target, prop) {
      if (prop === 'then') return undefined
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

// ESM named imports from Svelte modules must exist literally for Node's linker.
export const nowPlaying = writable(null)
export const files = writable([])
export const updateState = writable(null)
export const playActive = writable(false)
export const TABS = {}
export const version = '0.0.0-test'
export const platformMap = {}
export const checkForZero = (value) => value
export const sanitiseTerms = (value) => value
export const findInCurrent = () => false
export const playAnime = () => undefined
export const openEpisodePicker = () => undefined
