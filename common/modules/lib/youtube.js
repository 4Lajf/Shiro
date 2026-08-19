import { ELECTRON } from '@/modules/bridge.js'

/**
 * Where a YouTube embed is loaded from, and what to do when that place does not answer.
 *
 * Production Electron serves the embed through a local HTTP wrapper so the frame carries a
 * `Referer` — see `electron/src/main/youtube.js`, which says at length how much of a hack that
 * is. Being a hack, it has two ways to leave a caller with nothing:
 *
 *   1. the server never bound a port, so `getYouTube()` throws inside `address()` and the
 *      `{#await … then}` block it feeds simply never renders a frame;
 *   2. the server binds and serves, but holds the response open waiting for the inner frame to
 *      call `/loaded`. If that call never comes the outer `load` event never fires, and every
 *      caller here gates its reveal on `load` — so the poster image stays up forever.
 *
 * Both have the same answer: `https://www.youtube-nocookie.com` directly, which is what shipped
 * before the wrapper existed and still works everywhere except production `file://`. The
 * wrapper is worth trying first; it is not worth a blank player.
 */

/** The plain embed host — the fallback, and what the web and Android builds use anyway. */
export const YOUTUBE_DIRECT = 'https://www.youtube-nocookie.com'

/** How long the wrapper gets to fire `load` before the direct embed replaces it. */
const LOAD_TIMEOUT = 8000

/**
 * Embed origin to build a `src` from — the local wrapper when it is up, the direct host when
 * it is not. Never rejects: a caller awaiting this in markup would render nothing if it did.
 *
 * @returns {Promise<string>}
 */
export async function youTubeEmbedOrigin () {
  try {
    return (await ELECTRON.getYouTube()) || YOUTUBE_DIRECT
  } catch (error) {
    return YOUTUBE_DIRECT
  }
}

/**
 * Rewrite an embed URL to point at the direct host, keeping the video id and every parameter.
 *
 * Both forms are `<origin>/embed/<id>?<params>`, so the path from `/embed/` on is portable.
 *
 * @param {string} src
 * @returns {string | null} null when `src` is already direct, or is not an embed URL
 */
function directSrc (src) {
  const at = String(src || '').indexOf('/embed/')
  if (at < 0) return null
  const rest = src.slice(at)
  const direct = YOUTUBE_DIRECT + rest
  return direct === src ? null : direct
}

/**
 * `use:youTubeFallback` — swap a stalled wrapper embed for the direct one.
 *
 * Applied to the `<iframe>` itself rather than handled at each call site because the failure is
 * silent: nothing errors, the frame just never loads, and the three places that embed a trailer
 * would each have to grow the same timer. One `load` is enough to disarm it, and the swap is
 * attempted once — if the direct host does not load either, there is nothing left to try.
 *
 * @param {HTMLIFrameElement} node
 */
export function youTubeFallback (node) {
  let swapped = false
  let timer = null

  const arm = () => { timer = setTimeout(fire, LOAD_TIMEOUT) }

  function fire () {
    timer = null
    if (swapped) return
    // A frame with no box has not been given a chance to fail — `loading='lazy'` and a
    // card that is still off-screen both look exactly like a stall from here. Wait again.
    const box = node.getBoundingClientRect?.()
    if (box && box.width * box.height === 0) return arm()
    const direct = directSrc(node.src)
    if (!direct) return
    swapped = true
    node.src = direct
  }

  arm()

  const loaded = () => {
    if (timer) clearTimeout(timer)
    timer = null
  }
  node.addEventListener('load', loaded)

  return {
    destroy () {
      if (timer) clearTimeout(timer)
      node.removeEventListener('load', loaded)
    }
  }
}
