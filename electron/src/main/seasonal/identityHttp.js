/** The largest request body the identity endpoint reads (a pack's file list included). */
const MAX_BODY_BYTES = 2 * 1024 * 1024

/**
 * The identity service's HTTP handler (identityApi.js listens; this answers): `POST /identity` with a JSON request, or
 * `GET /identity?idKind=&id=&episode=&title=`. A request carrying an Origin (a web page) is refused.
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @param {(request: any) => Promise<any>} ask
 */
export function handleHttp (req, res, ask) {
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(body))
  }
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  if (url.pathname !== '/identity') return send(404, { verdict: 'error', error: 'not found: POST /identity or GET /identity?idKind=&id=&episode=&title=' })
  // Browsers send an Origin; a page on another site must not reach the user's local app through it.
  if (req.headers.origin) return send(403, { verdict: 'error', error: 'cross-origin requests are refused' })
  if (req.method === 'GET') {
    const q = url.searchParams
    return ask({ idKind: q.get('idKind') || 'anilist', id: q.get('id'), episode: q.get('episode'), title: q.get('title') || '', infoHash: q.get('infoHash') || undefined })
      .then((answer) => send(answer?.verdict === 'error' ? 400 : 200, answer))
  }
  if (req.method !== 'POST') return send(405, { verdict: 'error', error: 'use GET or POST' })
  let size = 0
  const chunks = []
  req.on('data', (chunk) => {
    size += chunk.length
    if (size > MAX_BODY_BYTES) {
      send(413, { verdict: 'error', error: 'request body too large' })
      req.destroy()
      return
    }
    chunks.push(chunk)
  })
  req.on('end', () => {
    if (res.writableEnded) return
    let request
    try {
      request = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
    } catch {
      return send(400, { verdict: 'error', error: 'body is not JSON' })
    }
    ask(request).then((answer) => send(answer?.verdict === 'error' ? 400 : 200, answer))
  })
}
