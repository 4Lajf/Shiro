/**
 * `anitomyscript` as a warm replay worker sees it: the vendor parser, plus a count of calls.
 *
 * A fresh replay process boots Anitomy's WASM on its first parse, and Emscripten tries the
 * replay's blocked `fetch` for the .wasm file before reading it from disk. That attempt is
 * counted in the row's `blockedRequests`. A worker that serves many rows boots Anitomy once,
 * so to report what a fresh process would have, it needs to know whether a row parsed at
 * all. Only inputs the vendor wrapper accepts (a string or an array) reach the boot, so only
 * those are counted. Loaded only through tv-selection-replay-worker-resolve.mjs.
 */
const { default: parse } = await import(process.env.SHIRU_ANITOMYSCRIPT_URL)
let calls = 0

export default function anitomyscript (file) {
  if (Array.isArray(file) || typeof file === 'string') calls++
  return parse(file)
}

/** Parses that would have booted the WASM in a fresh process, counted since this module loaded. */
export const anitomyCallCount = () => calls

/** Boot the WASM outside any row, uncounted, so no row ever pays the real boot fetch. */
export const bootAnitomy = () => parse('')
