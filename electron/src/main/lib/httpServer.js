/**
 * Shared HTTP server lifecycle and JSON body reading helpers for Electron embedded
 * servers (`remoteHost/server.js`, `localIndex/server.js`, `lanSync/service.js`).
 */
import http from 'node:http'

/**
 * Start an HTTP server on `bindHost:targetPort` and attach a post-listening runtime
 * error listener so socket/server errors never become unhandled EventEmitter crashes.
 * @param {(req: http.IncomingMessage, res: http.ServerResponse) => void} handler
 * @param {string} bindHost
 * @param {number} targetPort
 * @param {(err: any) => void} [onRuntimeError]
 * @returns {Promise<{ server: http.Server, port: number }>}
 */
export function listenHttpServer (handler, bindHost, targetPort, onRuntimeError = () => {}) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(handler)
    const onError = (err) => {
      srv.removeListener('listening', onListening)
      reject(err)
    }
    const onListening = () => {
      srv.removeListener('error', onError)
      srv.on('error', (err) => {
        try { onRuntimeError(err) } catch {}
      })
      const addr = srv.address()
      resolve({ server: srv, port: typeof addr === 'object' && addr ? addr.port : targetPort })
    }
    srv.once('error', onError)
    srv.once('listening', onListening)
    srv.listen(targetPort, bindHost)
  })
}

/**
 * Gracefully close an HTTP server, dropping keep-alive sockets if supported.
 * @param {http.Server | null | undefined} srv
 */
export async function closeHttpServer (srv) {
  if (!srv) return
  await new Promise((resolve) => {
    try {
      srv.close(() => resolve())
      srv.closeAllConnections?.()
    } catch {
      resolve()
    }
  })
}

/**
 * Read and parse a size-bounded JSON request body.
 * Rejects with `err.status = 413` if `maxBytes` is exceeded or `err.status = 400` on invalid JSON.
 * @param {http.IncomingMessage} req
 * @param {number} maxBytes
 * @param {string} [invalidMessage='Invalid JSON body']
 * @returns {Promise<any>}
 */
export function readJsonBody (req, maxBytes, invalidMessage = 'Invalid JSON body') {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', (chunk) => {
      total += chunk.length
      if (total > maxBytes) {
        const err = new Error('Payload too large')
        err.status = 413
        req.destroy()
        reject(err)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!chunks.length) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        const err = new Error(invalidMessage)
        err.status = 400
        reject(err)
      }
    })
    req.on('error', (err) => reject(err))
  })
}
