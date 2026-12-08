// Shiru's own main-process pieces, loaded by util.js (upstream's) with one import line: the wait for the development server, and the
// readers of MyAnimeList's trailer and episode pages and of Syoboi Calendar's programmes (common:malTrailers, common:malEpisodes,
// common:syoboiPrograms). Moved here as they were in util.js; their handlers register when util.js loads, as before.
import { ipcMain, net as electronNet } from 'electron'
import { parseMalTrailers } from '@/modules/anime/showVideos.js'
import { ANIMETHEMES_GRAPHQL_URL, ANIMETHEMES_GRAPHQL_QUERY, parseAnimeThemes } from '@/modules/anime/animeThemes.js'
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
    const devPort = Number(process.env.SHIRU_DEV_PORT) || 5000
    devServerReady = new Promise((resolve, reject) => {
      const deadline = Date.now() + 120_000
      const tryConnect = () => {
        const socket = net.connect({ host: 'localhost', port: devPort }, () => {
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
const MAL_TRAILER_TTL_MS = 6 * 60 * 60 * 1000
const MAL_TRAILER_404_TTL_MS = 60 * 60 * 1000
const MAIN_CACHE_MAX = 200
const malTrailerCache = new Map()
const malTrailerInFlight = new Map()
function setCapped (map, key, value, max = MAIN_CACHE_MAX) {
  map.delete(key)
  map.set(key, value)
  if (map.size > max) map.delete(map.keys().next().value)
}
ipcMain.handle('common:malTrailers', async (event, idMal) => {
  const id = Number(idMal)
  if (!Number.isSafeInteger(id) || id <= 0) return []
  const hit = malTrailerCache.get(id)
  if (hit && Date.now() < hit.until) return hit.trailers
  if (malTrailerInFlight.has(id)) return malTrailerInFlight.get(id)
  const job = (async () => {
    try {
      const res = await malFetch(`https://myanimelist.net/anime/${id}/_/video`)
      if (res?.status === 404) {
        setCapped(malTrailerCache, id, { until: Date.now() + MAL_TRAILER_404_TTL_MS, trailers: [] })
        for (const [k, v] of malTrailerCache) if (Date.now() >= v.until) malTrailerCache.delete(k)
        return []
      }
      if (!res?.ok) return null
      const trailers = parseMalTrailers(await res.text())
      setCapped(malTrailerCache, id, { until: Date.now() + MAL_TRAILER_TTL_MS, trailers })
      for (const [k, v] of malTrailerCache) if (Date.now() >= v.until) malTrailerCache.delete(k)
      return trailers
    } catch {
      return null
    } finally {
      malTrailerInFlight.delete(id)
    }
  })()
  malTrailerInFlight.set(id, job)
  return job
})

/**
 * AnimeThemes openings and endings (`graphql.animethemes.moe`), kept 6 hours per show. Queries by AniList id first,
 * falling back to MyAnimeList id when AniList returns nothing. Backs off politely on 429/503.
 */
const animeThemesCache = new Map()
const animeThemesInFlight = new Map()
let animeThemesBlockedUntil = 0
async function animeThemesQuery (site, externalId) {
  if (Date.now() < animeThemesBlockedUntil) return { ok: false, data: null }
  const res = await electronNet.fetch(ANIMETHEMES_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': 'Shiru (+https://github.com/RockinChaos/Shiru)'
    },
    body: JSON.stringify({ query: ANIMETHEMES_GRAPHQL_QUERY, variables: { site, id: [externalId] } }),
    signal: AbortSignal.timeout(10_000)
  })
  if (res.status === 429 || res.status === 503) {
    const after = Number(res.headers.get('retry-after'))
    const fallbackSeconds = res.status === 429 ? 3600 : 300
    animeThemesBlockedUntil = Date.now() + (Number.isFinite(after) && after > 0 ? Math.min(after, 24 * 3600) : fallbackSeconds) * 1000
    return { ok: false, data: null }
  }
  if (!res.ok) return { ok: false, data: null }
  const json = await res.json()
  if ((Array.isArray(json?.errors) && json.errors.length) || !json?.data) return { ok: false, data: null }
  return { ok: true, data: json }
}
ipcMain.handle('common:animeThemes', async (event, idAnilist, idMal) => {
  const ani = Number(idAnilist)
  const mal = Number(idMal)
  const validAni = Number.isSafeInteger(ani) && ani > 0 ? ani : 0
  const validMal = Number.isSafeInteger(mal) && mal > 0 ? mal : 0
  if (!validAni && !validMal) return []
  const key = `${validAni}:${validMal}`
  const hit = animeThemesCache.get(key)
  if (hit && Date.now() - hit.at < 6 * 60 * 60 * 1000) return hit.themes
  if (animeThemesInFlight.has(key)) return animeThemesInFlight.get(key)
  const job = (async () => {
    try {
      let themes = []
      let hadFailure = false
      if (validAni) {
        const res = await animeThemesQuery('ANILIST', validAni)
        if (!res.ok) hadFailure = true
        else if (res.data) themes = parseAnimeThemes(res.data)
      }
      if (!themes.length && validMal) {
        const res = await animeThemesQuery('MAL', validMal)
        if (!res.ok) hadFailure = true
        else if (res.data) themes = parseAnimeThemes(res.data)
      }
      const answeredCleanly = themes.length > 0 || (!hadFailure && Date.now() >= animeThemesBlockedUntil)
      if (answeredCleanly) {
        setCapped(animeThemesCache, key, { at: Date.now(), themes })
        for (const [k, v] of animeThemesCache) if (Date.now() - v.at > 6 * 60 * 60 * 1000) animeThemesCache.delete(k)
        return themes
      }
      return null
    } catch {
      return null
    } finally {
      animeThemesInFlight.delete(key)
    }
  })()
  animeThemesInFlight.set(key, job)
  return job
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
const syoboiInFlight = new Map()
// Syoboi answers 429 with a retry-after (2026-11-07: 55,417 s) when an address asks too often; nothing is asked before it passes.
let syoboiBlockedUntil = 0
ipcMain.handle('common:syoboiPrograms', async (event, tids, fromMs, toMs) => {
  const url = syoboiProgramsUrl(tids, Number(fromMs), Number(toMs))
  if (!url) return null
  const hit = syoboiCache.get(url)
  if (hit && Date.now() - hit.at < 3 * 60 * 60 * 1000) return hit.programs
  if (Date.now() < syoboiBlockedUntil) return null
  if (syoboiInFlight.has(url)) return syoboiInFlight.get(url)
  const job = (async () => {
    try {
      const res = await electronNet.fetch(url, { headers: { accept: 'text/xml' }, signal: AbortSignal.timeout(10_000) })
      if (res.status === 429 || res.status === 503) {
        const after = Number(res.headers.get('retry-after'))
        syoboiBlockedUntil = Date.now() + (Number.isFinite(after) && after > 0 ? Math.min(after, 24 * 3600) : 3600) * 1000
        return null
      }
      if (!res.ok) return null
      const programs = parseSyoboiPrograms(await res.text())
      if (programs) {
        setCapped(syoboiCache, url, { at: Date.now(), programs })
        for (const [k, v] of syoboiCache) if (Date.now() - v.at > 3 * 60 * 60 * 1000) syoboiCache.delete(k)
      }
      return programs
    } catch {
      return null
    } finally {
      syoboiInFlight.delete(url)
    }
  })()
  syoboiInFlight.set(url, job)
  return job
})
