// Shiru's own main-process pieces, loaded by util.js (upstream's) with one import line: the wait for the development server, and the
// readers of MyAnimeList's trailer and episode pages and of Syoboi Calendar's programmes (common:malTrailers, common:malEpisodes,
// common:syoboiPrograms). Moved here as they were in util.js; their handlers register when util.js loads, as before.
import { ipcMain, net as electronNet } from 'electron'
import { parseMalTrailers } from '@/modules/anime/showVideos.js'
import { parseMalEpisodePage, MAL_EPISODES_PER_PAGE } from '@/modules/anime/malEpisodePage.js'
import { parseSyoboiPrograms, syoboiProgramsUrl } from '@/modules/seasonal/syoboiPrograms.js'
import net from 'node:net'

const development = process.env.NODE_ENV?.trim() === 'development'

/** Shared wait so main + background windows share one TCP probe. */
let devServerReady = null

/**
 * Resolve once webpack-dev-server is listening on :5000.
 * Does not fetch /app.html (that would spam the first compile) — loadURL waits for the bundle.
 */
export function whenDevServerReady () {
  if (!development) return Promise.resolve()
  if (!devServerReady) {
    devServerReady = new Promise((resolve, reject) => {
      const deadline = Date.now() + 120_000
      const tryConnect = () => {
        const socket = net.connect({ host: 'localhost', port: 5000 }, () => {
          socket.end()
          resolve()
        })
        socket.on('error', () => {
          socket.destroy()
          if (Date.now() > deadline) {
            reject(new Error('webpack-dev-server did not become ready in time'))
            return
          }
          setTimeout(tryConnect, 200)
        })
      }
      tryConnect()
    })
  }
  return devServerReady
}

/**
 * One read of a myanimelist.net page, for the two handlers below. It gives up after 10 s, so a read that hangs cannot hold up
 * the reads queued behind it. MyAnimeList answers 403 or 429 to an address that asks too often: after one, nothing is asked
 * for an hour (or as long as its retry-after says, a day at most), as with Syoboi below. Null when held or refused.
 */
let malBlockedUntil = 0
async function malFetch (url) {
  if (Date.now() < malBlockedUntil) return null
  const res = await electronNet.fetch(url, { headers: { accept: 'text/html' }, signal: AbortSignal.timeout(10_000) })
  if (res.status === 403 || res.status === 429) {
    const after = Number(res.headers.get('retry-after'))
    malBlockedUntil = Date.now() + (Number.isFinite(after) && after > 0 ? Math.min(after, 24 * 3600) : 3600) * 1000
    return null
  }
  return res
}
/**
 * MyAnimeList's trailers for the info page's videos (owner 2026-11-03: "combine them with trailers from MAL"), read from MAL itself
 * (Jikan fails on its own): one page per opened info page, kept 6 hours. The renderer cannot read MAL (no CORS), so this does.
 */
const malTrailerCache = new Map()
ipcMain.handle('common:malTrailers', async (event, idMal) => {
  const id = Number(idMal)
  if (!Number.isSafeInteger(id) || id <= 0) return []
  const hit = malTrailerCache.get(id)
  if (hit && Date.now() - hit.at < 6 * 60 * 60 * 1000) return hit.trailers
  try {
    const res = await malFetch(`https://myanimelist.net/anime/${id}/_/video`)
    if (!res?.ok) return []
    const trailers = parseMalTrailers(await res.text())
    malTrailerCache.set(id, { at: Date.now(), trailers })
    return trailers
  } catch {
    return []
  }
})
/**
 * MyAnimeList's own episode page (filler/recap marks, air dates, the count), the first source of `episodes.js`
 * (`malEpisodesDirect.js`). In Jikan's shape (`parseMalEpisodePage`); null on any failure, and then Jikan is asked. The renderer
 * paces the reads (one a second) and caches them. While MyAnimeList refuses this address the answer is `{ blockedUntil }`, so
 * the renderer stops queueing reads until then.
 */
ipcMain.handle('common:malEpisodes', async (event, idMal, page) => {
  const id = Number(idMal)
  const n = Number(page) || 1
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(n) || n < 1) return null
  try {
    const res = await malFetch(`https://myanimelist.net/anime/${id}/_/episode?offset=${(n - 1) * MAL_EPISODES_PER_PAGE}`)
    if (!res) return Date.now() < malBlockedUntil ? { blockedUntil: malBlockedUntil } : null
    if (!res.ok) return null
    return parseMalEpisodePage(await res.text(), n)
  } catch {
    return null
  }
})
/**
 * Syoboi Calendar's programmes for some titles (`syoboiPrograms.js`), for the seasonal poster's broadcast-break banner. The renderer
 * cannot read cal.syoboi.jp (no CORS), so this does; kept 3 hours per request. Null on any failure.
 */
const syoboiCache = new Map()
// Syoboi answers 429 with a retry-after (2026-11-07: 55,417 s) when an address asks too often; nothing is asked before it passes.
let syoboiBlockedUntil = 0
ipcMain.handle('common:syoboiPrograms', async (event, tids, fromMs, toMs) => {
  const url = syoboiProgramsUrl(tids, Number(fromMs), Number(toMs))
  if (!url) return null
  const hit = syoboiCache.get(url)
  if (hit && Date.now() - hit.at < 3 * 60 * 60 * 1000) return hit.programs
  if (Date.now() < syoboiBlockedUntil) return null
  try {
    const res = await electronNet.fetch(url, { headers: { accept: 'text/xml' } })
    if (res.status === 429 || res.status === 503) {
      const after = Number(res.headers.get('retry-after'))
      syoboiBlockedUntil = Date.now() + (Number.isFinite(after) && after > 0 ? Math.min(after, 24 * 3600) : 3600) * 1000
      return null
    }
    if (!res.ok) return null
    const programs = parseSyoboiPrograms(await res.text())
    if (programs) {
      syoboiCache.set(url, { at: Date.now(), programs })
      for (const [k, v] of syoboiCache) if (Date.now() - v.at > 3 * 60 * 60 * 1000) syoboiCache.delete(k)
    }
    return programs
  } catch {
    return null
  }
})
