/**
 * The engine's video server is for this computer only (security audit 2026-11-11, second pass, row 37). It listened on every
 * network interface and answered any web page: anyone on the same network could list what is loaded and read the files, and so
 * could a web page open in the viewer's browser.
 *
 * - It listens on 127.0.0.1 only, and every stream address the engine hands out names that host (`streamAddress`).
 * - It answers only requests addressed to 127.0.0.1 and its port: a web page that points its own name at this computer gets no
 *   answer (the library's `hostname` option).
 * - Only the app's own page may read an answer from script. The player needs that permission: its video element loads the
 *   stream as a cross-origin file so that frames can be drawn for thumbnails and screenshots. The app's page is a local file on
 *   the desktop (its origin is sent as "null") and a localhost page on Android and in development; those get the permission, any
 *   other page gets none. A request with no page behind it (an outside player such as mpv or VLC) needs no permission and is
 *   served as before.
 * Left open, stated plainly: on the desktop the app's page and a locked-down frame on a web page both present themselves as
 * "null", so such a frame that also finds the port can still read. A secret piece in the address would close that.
 *
 * No imports: the selftest runs this against a real WebTorrent client.
 */
export const STREAM_HOST = '127.0.0.1'

const LOCAL_PAGE = /^(?:https?|capacitor):\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i

/**
 * Whether the page with this origin may read the stream from script: the app's own page, in each form it takes.
 * @param {unknown} origin the request's Origin header
 */
export function streamOriginAllowed (origin) {
  return typeof origin === 'string' && (origin === 'null' || origin === 'file://' || LOCAL_PAGE.test(origin))
}

/**
 * Creates and starts the client's video server.
 * @param {{ createServer: (options: object, force?: string) => any }} client the WebTorrent client
 * @param {unknown} controller the service worker registration, for the in-browser kind
 * @param {string} serverMode 'node' in the desktop app and on Android
 */
export function openStreamServer (client, controller, serverMode) {
  if (serverMode !== 'node') {
    // The in-browser kind has no network side: it answers its own page through a service worker.
    const server = client.createServer({ controller }, serverMode)
    server.listen(0, () => {})
    return server
  }
  // `origin` is anything but '*': the library then repeats the asking page's origin, and only when `isOriginAllowed` says yes.
  const server = client.createServer({ controller, hostname: STREAM_HOST, origin: 'app' }, serverMode)
  server.isOriginAllowed = (req) => streamOriginAllowed(req?.headers?.origin)
  server.listen(0, STREAM_HOST, () => {})
  return server
}

/**
 * The address a player opens for a file.
 * @param {{ address: () => { port: number } }} server
 * @param {string} streamURL the file's path on the server (WebTorrent's `file.streamURL`)
 */
export function streamAddress (server, streamURL) {
  return `http://${STREAM_HOST}:${server.address().port}${streamURL}`
}
