/** Finite provider plumbing audit, never a torrent-discovery sweep or payload download. */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
const output = path.resolve(process.argv[2] || '.local/provider-endpoint-diagnostic.json')
if (fs.existsSync(output)) throw new Error('diagnostic_output_already_exists')
const urls = [
  'https://api.tsukihime.org/v1/swagger.json',
  'https://api.tsukihime.org/v1/animes/anilist/384',
  'https://api.tsukihime.org/v1/animes/anilist/1',
  'https://api.tsukihime.org/v1/animes/2020/episodes/1',
  'https://www.tokyotosho.info/rss.php?terms=Cowboy%20Bebop&type=1'
]
const observations = []
for (const url of urls) {
  const startedAt = new Date().toISOString()
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) })
    const reader = response.body.getReader()
    const chunks = []; let length = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.length
      if (length > 2 * 1024 * 1024) { await reader.cancel(); throw new Error('response_too_large') }
      chunks.push(value)
    }
    const bytes = Buffer.concat(chunks)
    observations.push({ url, startedAt, finishedAt: new Date().toISOString(), status: response.status, bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'), body: bytes.toString() })
    console.log(`${response.status} ${url} (${bytes.length} bytes)`)
  } catch (error) {
    observations.push({ url, startedAt, finishedAt: new Date().toISOString(), error: String(error.message) })
    console.log(`${error.message} ${url}`)
  }
}
fs.mkdirSync(path.dirname(output), { recursive: true })
fs.writeFileSync(output, JSON.stringify({ version: 'provider-endpoint-diagnostic-v1', observations }, null, 2), { flag: 'wx' })
