import { get } from 'node:https'
import { Readable } from 'node:stream'
import { nyaaCatalogReferenceUrl } from '../../common/modules/seasonal/grab/catalogReference.js'

/** The torrent worker is a BrowserWindow: its global fetch enforces CORS. Use its
 * existing Node capability only for the selected public Nyaa page; never follow redirects. */
export function fetchCatalogReferencePage (url, { signal } = {}) {
  if (nyaaCatalogReferenceUrl({ guid: url }) !== url) return Promise.reject(new Error('Invalid catalog reference URL'))
  return new Promise((resolve, reject) => {
    const request = get(url, { signal, headers: { Accept: 'text/html', 'Accept-Encoding': 'identity' } }, response => {
      resolve({ status: response.statusCode, url, body: Readable.toWeb(response) })
    })
    request.on('error', reject)
  })
}
