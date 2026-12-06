import { ipcMain } from 'electron'
import { development } from './util.js'
import http from 'http'

/**
 * YOUTUBE EMBED WORKAROUND SERVER (Temporary)
 *
 * This is a HORRIBLE HACKY FIX that should NOT be used as an example or best practice.
 *
 * THE PROBLEM:
 * - In production, Electron loads files via file:// protocol
 * - The file:// protocol does NOT send HTTP Referer headers (by design for security)
 * - YouTube recently changed their embed requirements to REQUIRE valid Referer headers
 * - Result: YouTube embeds show "Error 153" in production builds but work fine in dev
 *
 * WHY THIS "WORKS":
 * - Creates a local HTTP server that wraps YouTube embeds
 * - Serves content via http://localhost which CAN send Referer headers
 * - Keeps HTTP response open until YouTube's iframe actually loads (via fetch callback)
 * - This makes the outer iframe's onload event wait for YouTube to be ready
 *
 * WHY IT'S TERRIBLE:
 * - Running a full HTTP server just to embed YouTube videos is absurd
 * - Uses fetch() callback hack to signal when iframe loads
 * - Only needed because Electron production uses file:// protocol
 */

const pendingResponses = new Map()
export const youtubeServer = !development ? http.createServer((req, res) => {
  let url
  try {
    url = new URL(req.url || '/', 'http://localhost')
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Invalid URL')
    return
  }
  if (url.pathname === '/loaded') {
    const responseId = url.searchParams.get('id')
    const pendingRes = pendingResponses.get(responseId)
    if (pendingRes) {
      pendingRes.end('</body></html>')
      pendingResponses.delete(responseId)
    }
    res.end('ok')
    return
  }
  const pathParts = url.pathname.split('/').filter(Boolean)
  const videoId = pathParts[pathParts.length - 1]
  if (!videoId || !/^[\w-]{6,20}$/.test(videoId)) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Invalid video ID')
    return
  }
  const params = url.searchParams.toString()
  const responseId = String(Date.now() + Math.random())
  res.writeHead(200, { 'Content-Type': 'text/html', 'Referrer-Policy': 'strict-origin-when-cross-origin' })
  res.write(`<!DOCTYPE html>
<html lang='en'>
<head>
  <meta charset='UTF-8'>
  <meta name='referrer' content='strict-origin-when-cross-origin'>
  <style>
    * { margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; overflow: hidden; }
    iframe { width: 100%; height: 100%; border: 0; display: block; }
  </style>
</head>
<body>
  <iframe
    src='https://www.youtube-nocookie.com/embed/${videoId}?${params}'
    allow='autoplay'
    allowFullScreen
    referrerpolicy='strict-origin-when-cross-origin'
    onload="fetch('/loaded?id=${responseId}')"
  ></iframe>`)
  pendingResponses.set(responseId, res)
  req.on('close', () => pendingResponses.delete(responseId))
  res.on('error', () => {})
}) : {}

const DIRECT = 'https://www.youtube-nocookie.com'

// A workaround that takes the whole app down with it is worse than the problem it solves.
// An `error` event on an http.Server with no listener is thrown, and a port that never bound
// leaves `address()` null, so the handler below would throw across the IPC boundary. Both
// answer with the direct embed host; the renderer also swaps a wrapper frame that never loads
// (`common/modules/lib/youtube.js`).
let serverFailed = false
youtubeServer?.on?.('error', (error) => {
  serverFailed = true
  console.error('YouTube embed server failed, falling back to the direct embed:', error?.message || error)
})
youtubeServer?.listen?.(0, 'localhost', () => console.log(`YouTube server running on http://localhost:${youtubeServer.address().port}`))
ipcMain.handle('electron:getYouTube', () => {
  if (development || serverFailed) return DIRECT
  const address = youtubeServer?.address?.()
  return address?.port ? `http://localhost:${address.port}` : DIRECT
})