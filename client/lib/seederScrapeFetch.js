import { get } from 'node:http'
import { Readable } from 'node:stream'

/** Native worker adapter for the two known tracker endpoints; no arbitrary URL or redirect. */
export function fetchSeederScrapeResponse (url, { signal } = {}) {
  if (!/^http:\/\/(?:nyaa\.tracker\.wf:7777|sukebei\.tracker\.wf:8888)\/scrape\?info_hash=(?:%[A-F\d]{2}){20}(?:&info_hash=(?:%[A-F\d]{2}){20})*$/.test(url)) {
    return Promise.reject(new Error('Invalid seeder scrape URL'))
  }
  return new Promise((resolve, reject) => {
    const request = get(url, { signal, headers: { 'Accept-Encoding': 'identity' } }, response => {
      resolve({ status: response.statusCode, url, body: Readable.toWeb(response) })
    })
    request.on('error', reject)
  })
}
