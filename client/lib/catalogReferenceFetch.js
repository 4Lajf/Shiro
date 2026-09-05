import { get } from 'node:https'
import { Readable } from 'node:stream'
import { nyaaCatalogReferenceUrl } from '../../common/modules/seasonal/grab/catalogReference.js'

/** The torrent worker is a BrowserWindow: its global fetch enforces CORS. Use its
 * existing Node capability only for selected public catalog endpoints; never follow redirects.
 * The caller bounds the body and aborts this request on deadline or torrent closure. */
export function fetchCatalogReferencePage (url, { signal } = {}) {
  const animeTosho = typeof url === 'string' && /^https:\/\/feed\.animetosho\.xyz\/json\?show=torrent&hash=[a-f\d]{40}$/.test(url)
  if (!animeTosho && nyaaCatalogReferenceUrl({ guid: url }) !== url) return Promise.reject(new Error('Invalid catalog reference URL'))
  return new Promise((resolve, reject) => {
    const request = get(url, { signal, headers: { Accept: animeTosho ? 'application/json' : 'text/html', 'Accept-Encoding': 'identity' } }, response => {
      resolve({ status: response.statusCode, url, body: Readable.toWeb(response) })
    })
    request.on('error', reject)
  })
}
