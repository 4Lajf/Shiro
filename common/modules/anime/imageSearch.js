/** Which show a picture is from: the request to trace.moe, and the viewer's words for each way it can fail. */
import { withinTime } from '../timeLimit.js'

export const NO_MATCH = 'Couldn\'t find anime for specified image! Try to remove black bars, or use a more detailed image.'
const BUSY = 'The image search is busy. Try again in a few minutes.'
const NOT_REACHED = 'The image search could not be reached. Check your connection and try again.'
/** Long enough for a large picture on a slow line. */
const LIMIT_MS = 60_000

/** An error whose message is meant for the viewer. @param {string} message */
const said = (message) => Object.assign(new Error(message), { forViewer: true })

/** What the pop-up says about a failed image search. @param {any} error */
export const imageSearchFailed = (error) => error?.forViewer ? error.message : NO_MATCH

/**
 * @param {Blob | string} image the picture, or its address
 * @param {{ fetchImpl?: typeof fetch, limitMs?: number }} [o]
 * @returns {Promise<any[]>} what matched, best first; throws an error that says why there is none
 */
export async function searchByImage (image, { fetchImpl = globalThis.fetch, limitMs = LIMIT_MS } = {}) {
  const isFile = image instanceof Blob
  let res, body
  try {
    ({ res, body } = await withinTime(limitMs, async (signal) => {
      const res = isFile
        ? await fetchImpl('https://api.trace.moe/search', { method: 'POST', body: image, headers: { 'Content-type': image.type }, signal })
        : await fetchImpl(`https://api.trace.moe/search?cutBorders&url=${encodeURIComponent(image)}`, { signal })
      return { res, body: res?.ok ? await res.json() : null }
    }))
  } catch {
    throw said(NOT_REACHED)
  }
  // 402: trace.moe's own "used up for now"; 503: its queue is full.
  if ([402, 429, 503].includes(res?.status)) throw said(BUSY)
  if (!res?.status || res.status >= 500) throw said(NOT_REACHED)
  if (!body?.result?.length) throw said(NO_MATCH) // also a picture it could not read
  return body.result
}
