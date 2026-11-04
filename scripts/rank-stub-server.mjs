// A local stand-in for the index server's POST /rank, for looking at the torrent modal and AutoGrab without the live index.
// It answers from scripts/rank-stub.fixture.json.gz: real /rank answers recorded 2026-11-04 from index master e2e96e4's own server
// (scripts/vps-server.mjs) on a scratch data dir holding Sousou no Frieren's rows (AniList 154587), crawlers and networking off, so
// no seeder counts. Episodes 1 and 4; episode 4 with `prefs.resolution: '720'` answers the 720p list ranked with Erai-raws last used.
//   node scripts/rank-stub-server.mjs [--port 8799] [--status 200|404|503|504] [--delay-ms 0]
// Then set the app's release index address (`releaseIndexUrl`) to http://127.0.0.1:8799 and open AniList 154587 episode 1 or 4.
// Any other show or episode answers 404 (no grab target); `--status` forces every /rank answer (503 refused, 504 busy) to show the
// modal's outage state. The index's other reads (id files, latest.json, existence) answer 404: the app treats them as "nothing".
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const argv = process.argv.slice(2)
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d }
const PORT = Number(arg('--port', 8799))
const FORCE = arg('--status', null)
const DELAY = Number(arg('--delay-ms', 0))
const fixture = JSON.parse(gunzipSync(readFileSync(new URL('./rank-stub.fixture.json.gz', import.meta.url))).toString('utf8'))

/** The recorded answer for a request, or null. @param {any} b */
function stubAnswer (b) {
  if (Number(b?.anilistId) !== fixture.anilistId) return null
  const ep = Number(b?.episode)
  const want = String(b?.prefs?.resolution ?? '1080')
  return (want === '720' && fixture.answers[`${ep}:720`]?.body) || fixture.answers[String(ep)]?.body || null
}

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', ...headers })
  res.end(JSON.stringify(body))
}

createServer((req, res) => {
  if (req.method === 'OPTIONS') return send(res, 204, {})
  if (req.method === 'POST' && req.url === '/rank') {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => setTimeout(() => {
      let b = null
      try { b = JSON.parse(raw) } catch {}
      if (!Number.isSafeInteger(b?.anilistId) || !Number.isSafeInteger(b?.episode)) return send(res, 400, { error: '{ anilistId, episode, prefs? }: positive whole numbers' })
      const status = FORCE ? Number(FORCE) : 200
      console.log(`[rank-stub] POST /rank ${b.anilistId}:${b.episode} prefs ${Object.keys(b.prefs || {}).join(',') || '-'} -> ${status === 200 ? (stubAnswer(b) ? 200 : 404) : status}`)
      if (status === 503) return send(res, 503, { error: 'lists are ranked only by the Shiru pipeline on a published Shiru-pipeline build' }, { 'retry-after': '3600' })
      if (status === 504) return send(res, 504, { error: 'ranking took longer than the cap', retryAfterSeconds: 30 }, { 'retry-after': '30' })
      const body = status === 404 ? null : stubAnswer(b)
      if (!body) return send(res, 404, { error: `no grab target for anilist ${b.anilistId} episode ${b.episode}` })
      send(res, 200, body)
    }, DELAY))
    return
  }
  send(res, 404, { error: 'not served by the /rank stub' })
}).listen(PORT, '127.0.0.1', () => console.log(`[rank-stub] http://127.0.0.1:${PORT} answers POST /rank for AniList ${fixture.anilistId} episodes ${Object.keys(fixture.answers).join(', ')}${FORCE ? ` (forced ${FORCE})` : ''}`))
