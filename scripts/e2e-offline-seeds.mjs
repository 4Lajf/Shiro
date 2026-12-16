/**
 * Shared 100% Offline Loopback Seed & Fixture Helpers for Shiru Electron E2E & CDP Style-Diff Suites.
 *
 * Extracted from `e2e-app-electron.mjs`, `e2e-sync-electron.mjs`, and `e2e-external-services-electron.mjs`
 * so all real Electron GUI suites share identical zero-internet fixtures and `app.html`-filtered CDP attach.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import WebTorrent from '../client/node_modules/webtorrent/index.js'
import { Server as TrackerServer } from '../client/node_modules/bittorrent-tracker/index.js'
import { encodeMessage, parseBuffer } from '../electron/src/main/syncplay/client.js'
import { createWatchRoomRouter } from '../watch-worker/src/index.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = join(__dirname, '..')

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function until (label, fn, ms = 25000, step = 150) {
  const t0 = Date.now()
  let last
  while (true) {
    last = await fn()
    if (last) return last
    if (Date.now() - t0 > ms) throw new Error(`TIMEOUT: ${label} (last=${JSON.stringify(last)})`)
    await sleep(step)
  }
}

export function freePort () {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(port))
    })
  })
}

export async function findAppCdpTarget (port, label = 'app') {
  return until(`${label} CDP page`, async () => {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`).catch(() => null)
    if (!res?.ok) return null
    const list = await res.json()
    return list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && String(t.url || '').includes('app.html')) || null
  }, 30000, 250)
}

export function ensureTestVideo (workDir, {
  filename = 'shiru-e2e-app-24fps.mkv',
  durationSec = 20,
  withSidecarAss = true
} = {}) {
  const envPath = process.env.SHIRU_E2E_VIDEO
  const out = (envPath && existsSync(envPath)) ? envPath : join(workDir, filename)
  if (!existsSync(out)) {
    execFileSync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=24:duration=${durationSec}`,
      '-f', 'lavfi', '-i', `sine=frequency=440:duration=${durationSec}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '24',
      '-c:a', 'aac', '-b:a', '64k',
      out
    ], { stdio: 'inherit' })
  }
  if (withSidecarAss) {
    const assPath = out.replace(/\.[^.]+$/, '.ass')
    if (!existsSync(assPath)) {
      writeFileSync(assPath, [
        '[Script Info]',
        'Title: Shiru E2E Sidecar',
        'ScriptType: v4.00+',
        '',
        '[V4+ Styles]',
        'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
        'Style: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1',
        '',
        '[Events]',
        'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
        'Dialogue: 0,0:00:00.00,0:00:15.00,Default,,0,0,0,,Shiru E2E Remote Sidecar Subtitle'
      ].join('\n'), 'utf8')
    }
  }
  return out
}

export async function startLocalSeeder (workDir) {
  const tracker = new TrackerServer({ udp: false, http: true, ws: true, stats: false })
  await new Promise((resolve, reject) => {
    tracker.on('error', reject)
    tracker.listen(0, '127.0.0.1', resolve)
  })
  const port = tracker.http.address().port
  const httpUrl = `http://127.0.0.1:${port}/announce`
  const seedDir = join(workDir, 'seed')
  mkdirSync(seedDir, { recursive: true })
  const fileName = '[E2EOffline] Cowboy Bebop - 01 [720p].mkv'
  const filePath = join(seedDir, fileName)
  writeFileSync(filePath, Buffer.alloc(1024 * 1024, 0x33))
  const fileName2 = '[E2EOffline] Sousou no Frieren - 01 [720p].mkv'
  const filePath2 = join(seedDir, fileName2)
  writeFileSync(filePath2, Buffer.alloc(512 * 1024, 0x44))
  const wt = new WebTorrent({ dht: false, lsd: false, webSeeds: false })
  const torrent = await new Promise((resolve, reject) => {
    wt.on('error', reject)
    wt.seed(filePath, { name: fileName, announce: [httpUrl], announceList: [[httpUrl]] }, resolve)
  })
  const torrent2 = await new Promise((resolve, reject) => {
    wt.on('error', reject)
    wt.seed(filePath2, { name: fileName2, announce: [httpUrl], announceList: [[httpUrl]] }, resolve)
  })
  return {
    infoHash: torrent.infoHash,
    magnetURI: torrent.magnetURI,
    infoHash2: torrent2.infoHash,
    magnetURI2: torrent2.magnetURI,
    httpUrl,
    fileName,
    fileName2,
    stop: async () => {
      await new Promise((r) => wt.destroy(r))
      await new Promise((r) => tracker.close(r))
    }
  }
}

export function startLocalW2GRelayServer () {
  const rooms = new Map()
  const relayedPlayerFrames = []
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const roomId = url.pathname.replace(/^\/room\//, '').toLowerCase()
    let room = rooms.get(roomId)
    if (!room) {
      room = createWatchRoomRouter()
      rooms.set(roomId, room)
    }
    const serverSide = {
      readyState: 1,
      send: (raw) => { if (ws.readyState === 1) ws.send(raw) }
    }
    room.addSocket(serverSide)
    ws.on('message', (buf) => {
      const raw = String(buf)
      try {
        const outer = JSON.parse(raw)
        if (outer?.type === 'ice_config') {
          serverSide.send(JSON.stringify({ type: 'ice_config', reqId: outer.reqId, iceServers: [] }))
          return
        }
        if (outer?.type === 'send' && typeof outer.data === 'string') {
          const inner = JSON.parse(outer.data)
          if (inner?.type === 'player') {
            relayedPlayerFrames.push({ at: Date.now(), ...(inner.payload || {}) })
          }
        }
      } catch {}
      room.handleMessage(serverSide, raw)
    })
    ws.on('close', () => {
      serverSide.readyState = 3
      room.dropSocket(serverSide)
    })
  })
  return new Promise((resolve) => wss.once('listening', () => resolve({
    port: wss.address().port,
    relayedPlayerFrames,
    dropAllSockets: () => { for (const c of wss.clients) c.terminate() },
    clientCount: () => wss.clients.size,
    close: () => new Promise((r) => wss.close(r))
  })))
}

export function startLocalSyncplayServer () {
  const clients = new Map()
  let roomState = { position: 0, paused: true, setBy: null, updatedAt: Date.now() }
  const liveRoomState = () => {
    const elapsed = roomState.paused ? 0 : Math.max(0, (Date.now() - roomState.updatedAt) / 1000)
    return { position: Math.round((roomState.position + elapsed) * 1000) / 1000, paused: roomState.paused, setBy: roomState.setBy }
  }
  const stateHistory = []
  const send = (sock, obj) => { if (!sock.destroyed && sock.writable) try { sock.write(encodeMessage(obj)) } catch {} }
  const broadcastRoom = (room, obj, except = null) => {
    for (const [sock, info] of clients) if (info.room === room && sock !== except) send(sock, obj)
  }
  const server = net.createServer((sock) => {
    sock.on('error', () => {})
    const meta = { username: '', room: '', file: null, isReady: true, buf: '' }
    clients.set(sock, meta)
    sock.setEncoding('utf8')
    sock.on('data', (chunk) => {
      meta.buf += chunk
      const { messages, rest } = parseBuffer(meta.buf)
      meta.buf = rest
      for (const msg of messages) {
        if (msg.TLS) send(sock, { TLS: { startTLS: 'false' } })
        else if (msg.Hello) {
          meta.username = msg.Hello.username
          meta.room = msg.Hello.room?.name || 'e2e'
          send(sock, { Hello: { username: meta.username, room: { name: meta.room }, version: '1.7.5', realversion: '1.7.5', motd: '', features: { chat: true, readiness: true, sharedPlaylists: true, managedRooms: true } } })
          broadcastRoom(meta.room, { Set: { user: { [meta.username]: { room: { name: meta.room }, event: { joined: true } } } } }, sock)
          send(sock, { State: { ping: { latencyCalculation: Date.now() / 1000 }, playstate: liveRoomState() } })
        } else if ('List' in msg) {
          const users = {}
          for (const [, info] of clients) if (info.room === meta.room) users[info.username] = { position: roomState.position, file: info.file || {}, isReady: info.isReady, controller: !!info.controller }
          send(sock, { List: { [meta.room]: users } })
        } else if (msg.Set?.file) {
          meta.file = msg.Set.file
          broadcastRoom(meta.room, { Set: { user: { [meta.username]: { room: { name: meta.room }, file: meta.file } } } })
        } else if (msg.Set?.ready) {
          meta.isReady = !!msg.Set.ready.isReady
          broadcastRoom(meta.room, { Set: { ready: { username: meta.username, isReady: meta.isReady, manuallyInitiated: !!msg.Set.ready.manuallyInitiated } } })
        } else if (msg.Set?.room?.name) {
          meta.room = msg.Set.room.name
          broadcastRoom(meta.room, { Set: { user: { [meta.username]: { room: { name: meta.room }, event: { joined: true } } } } }, sock)
          send(sock, { Set: { user: { [meta.username]: { room: { name: meta.room }, event: { joined: true } } } } })
        } else if (msg.Set?.controllerAuth) {
          const ok = msg.Set.controllerAuth.password === 'e2e-secret'
          meta.controller = ok
          send(sock, { Set: { controllerAuth: { user: meta.username, room: msg.Set.controllerAuth.room || meta.room, success: ok } } })
        } else if (msg.Set?.playlistChange) {
          const files = msg.Set.playlistChange.files || []
          broadcastRoom(meta.room, { Set: { playlistChange: { user: meta.username, files } } })
          send(sock, { Set: { playlistChange: { user: meta.username, files } } })
        } else if (msg.Set?.playlistIndex) {
          const idx = msg.Set.playlistIndex.index ?? 0
          broadcastRoom(meta.room, { Set: { playlistIndex: { user: meta.username, index: idx } } })
          send(sock, { Set: { playlistIndex: { user: meta.username, index: idx } } })
        } else if (msg.State) {
          const iotf = msg.State.ignoringOnTheFly || {}
          const ps = msg.State.playstate || {}
          if (iotf.client) {
            roomState = { position: ps.position || 0, paused: !!ps.paused, setBy: meta.username, updatedAt: Date.now() }
            const cur = liveRoomState()
            stateHistory.push({ at: Date.now(), by: meta.username, ...cur, doSeek: !!ps.doSeek })
            send(sock, { State: { ping: { latencyCalculation: Date.now() / 1000, clientLatencyCalculation: msg.State.ping?.clientLatencyCalculation }, playstate: { ...cur, doSeek: !!ps.doSeek }, ignoringOnTheFly: { client: iotf.client } } })
            broadcastRoom(meta.room, { State: { ping: { latencyCalculation: Date.now() / 1000 }, playstate: { ...cur, doSeek: !!ps.doSeek }, ignoringOnTheFly: { server: 1 } } }, sock)
          } else {
            send(sock, { State: { ping: { latencyCalculation: Date.now() / 1000, clientLatencyCalculation: msg.State.ping?.clientLatencyCalculation }, playstate: liveRoomState() } })
          }
        }
      }
    })
    sock.on('close', () => clients.delete(sock))
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    port: server.address().port,
    stateHistory,
    close: () => new Promise((r) => server.close(r))
  })))
}

export const FRIEREN_MEDIA = {
  id: 154587,
  idMal: 52991,
  type: 'ANIME',
  format: 'TV',
  status: 'FINISHED',
  episodes: 28,
  duration: 24,
  season: 'FALL',
  seasonYear: 2023,
  averageScore: 91,
  popularity: 300000,
  isAdult: false,
  isFavourite: false,
  genres: ['Adventure', 'Drama', 'Fantasy'],
  synonyms: ['Frieren'],
  description: 'After a ten-year quest, Frieren embarks on a new journey.',
  title: { userPreferred: 'Sousou no Frieren', english: "Frieren: Beyond Journey's End", romaji: 'Sousou no Frieren', native: '葬送のフリーレン' },
  coverImage: { extraLarge: '', medium: '', color: '#6b8cae' },
  bannerImage: '',
  nextAiringEpisode: null,
  airingSchedule: { pageInfo: { hasNextPage: false }, nodes: [] },
  relations: { edges: [] },
  studios: { nodes: [{ name: 'MADHOUSE' }] },
  startDate: { year: 2023, month: 9, day: 29 },
  endDate: { year: 2024, month: 3, day: 22 }
}

export const BEBOP_MEDIA = {
  id: 1,
  idMal: 1,
  type: 'ANIME',
  format: 'TV',
  status: 'FINISHED',
  episodes: 26,
  duration: 24,
  season: 'SPRING',
  seasonYear: 1998,
  averageScore: 87,
  popularity: 400000,
  isAdult: false,
  isFavourite: false,
  genres: ['Action', 'Sci-Fi'],
  synonyms: ['Cowboy Bebop'],
  description: 'Spike Spiegel and crew hunt bounties across the solar system.',
  title: { userPreferred: 'Cowboy Bebop', english: 'Cowboy Bebop', romaji: 'Cowboy Bebop', native: 'カウボーイビバップ' },
  coverImage: { extraLarge: '', medium: '', color: '#c49b5a' },
  bannerImage: '',
  nextAiringEpisode: null,
  airingSchedule: { pageInfo: { hasNextPage: false }, nodes: [] },
  relations: { edges: [] },
  studios: { nodes: [{ name: 'Sunrise' }] },
  startDate: { year: 1998, month: 4, day: 3 },
  endDate: { year: 1999, month: 4, day: 24 }
}

export function startExternalMockServer ({ githubReleases = null } = {}) {
  const MEDIA_BY_ID = new Map([[154587, { ...FRIEREN_MEDIA }], [1, { ...BEBOP_MEDIA }]])
  const MEDIA_BY_MAL = new Map([[52991, MEDIA_BY_ID.get(154587)], [1, MEDIA_BY_ID.get(1)]])
  const state = {
    anilistDb: new Map([
      [154587, { id: 9001, mediaId: 154587, status: 'PLANNING', progress: 0, score: 0, scoreRaw: 0, repeat: 0, notes: '', private: false, customLists: [{ name: 'Favs', enabled: false }], updatedAt: 1700000000, startedAt: { year: null, month: null, day: null }, completedAt: { year: null, month: null, day: null } }]
    ]),
    malDb: new Map([
      [52991, { status: 'plan_to_watch', score: 0, num_episodes_watched: 0, is_rewatching: false, num_times_rewatched: 0, comments: '', updated_at: '2026-12-01T00:00:00+00:00' }],
      [1, { status: 'watching', score: 8, num_episodes_watched: 2, is_rewatching: false, num_times_rewatched: 0, comments: '', updated_at: '2026-12-02T00:00:00+00:00' }]
    ]),
    toggleFavCalls: 0,
    saveCalls: [],
    deleteCalls: [],
    malPutCalls: [],
    malDeleteCalls: [],
    malRefreshCalls: 0,
    forceNextMalDelete401: false,
    reqLog: []
  }

  const srv = http.createServer(async (req, res) => {
    res.setHeader('access-control-allow-origin', '*')
    res.setHeader('access-control-allow-headers', '*')
    res.setHeader('access-control-allow-methods', 'GET, POST, PUT, DELETE, OPTIONS')
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }
    const chunks = []
    for await (const c of req) chunks.push(c)
    const bodyStr = Buffer.concat(chunks).toString('utf8')
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    state.reqLog.push(`${req.method} ${url.pathname} ${bodyStr.slice(0, 90)}`)
    if (state.reqLog.length > 30) state.reqLog.shift()
    const sendJson = (code, obj) => {
      res.writeHead(code, { 'content-type': 'application/json' })
      res.end(JSON.stringify(obj))
    }

    if (url.pathname === '/anilist') {
      const payload = JSON.parse(bodyStr || '{}')
      const q = String(payload.query || '')
      const v = payload.variables || {}
      if (q.includes('Viewer{')) {
        return sendJson(200, { data: { Viewer: { id: 101, name: 'AniE2E', avatar: { medium: '', large: '' }, mediaListOptions: { scoreFormat: 'POINT_10', animeList: { customLists: ['Favs'] } } } } })
      }
      if (q.includes('MediaListCollection(')) {
        const byStatus = new Map()
        for (const e of state.anilistDb.values()) {
          const baseMedia = MEDIA_BY_ID.get(e.mediaId) || MEDIA_BY_ID.get(154587)
          const item = { media: { ...baseMedia, mediaListEntry: { ...e } } }
          if (!byStatus.has(e.status)) byStatus.set(e.status, [])
          byStatus.get(e.status).push(item)
        }
        const lists = [...byStatus.entries()].map(([status, entries]) => ({ status, entries }))
        return sendJson(200, { data: { MediaListCollection: { lists } } })
      }
      if (q.includes('SaveMediaListEntry(')) {
        state.saveCalls.push({ ...v })
        const prev = state.anilistDb.get(v.id) || { id: 9000 + Number(v.id || 1), mediaId: v.id, notes: '', private: false, customLists: [] }
        const saved = {
          ...prev,
          status: v.status || prev.status || 'CURRENT',
          progress: v.episode ?? prev.progress ?? 0,
          score: v.score != null ? Math.round(v.score / 10) : (prev.score || 0),
          scoreRaw: v.score ?? prev.scoreRaw ?? 0,
          repeat: v.repeat ?? prev.repeat ?? 0,
          notes: v.notes !== undefined ? v.notes : prev.notes,
          private: v.private !== undefined ? v.private : prev.private,
          customLists: v.customLists !== undefined ? v.customLists.map((name) => ({ name, enabled: true })) : prev.customLists,
          startedAt: v.startedAt || prev.startedAt || { year: null, month: null, day: null },
          completedAt: v.completedAt || prev.completedAt || { year: null, month: null, day: null },
          updatedAt: Math.floor(Date.now() / 1000)
        }
        state.anilistDb.set(v.id, saved)
        return sendJson(200, { data: { SaveMediaListEntry: saved } })
      }
      if (q.includes('DeleteMediaListEntry(')) {
        state.deleteCalls.push({ ...v })
        let deleted = false
        for (const [mid, e] of state.anilistDb.entries()) {
          if (e.id === v.id) { state.anilistDb.delete(mid); deleted = true; break }
        }
        return sendJson(200, { data: { DeleteMediaListEntry: { deleted } } })
      }
      if (q.includes('ToggleFavourite(')) {
        state.toggleFavCalls++
        const m = MEDIA_BY_ID.get(v.id)
        if (m) m.isFavourite = !m.isFavourite
        return sendJson(200, { data: { ToggleFavourite: { anime: { nodes: [{ id: v.id }] } } } })
      }
      if (/activities\s*\(/.test(q) && /isFollowing:\s*true/.test(q)) {
        return sendJson(200, { data: { Page: { activities: [{ id: 501, status: 'watched episode', progress: '12', createdAt: Math.floor(Date.now() / 1000) - 3600, siteUrl: 'https://anilist.co/activity/501', user: { id: 88, name: 'FriendActivityB', avatar: { medium: '' } } }] } } })
      }
      if (/isFollowing:\s*true/.test(q) && /mediaList\s*\(/.test(q)) {
        return sendJson(200, { data: { Page: { mediaList: [{ id: 1, status: 'CURRENT', progress: 12, score: 9, updatedAt: Math.floor(Date.now() / 1000) - 1200, user: { id: 77, name: 'FriendA', avatar: { medium: '' } } }] } } })
      }
      if (/mediaList\s*\(\s*mediaId:/.test(q)) {
        const e = state.anilistDb.get(v.id) || null
        return sendJson(200, { data: { Page: { mediaList: e ? [e] : [] } } })
      }
      if (/extra:\s*Media\s*\(/.test(q)) {
        return sendJson(200, { data: { extra: { id: v.id, meanScore: 91, favourites: 50000, hashtag: '#frieren', rankings: [], externalLinks: [], studios: { edges: [] }, characters: { edges: [] }, staff: { edges: [] } } } })
      }
      if (/Media\s*\(\s*id:/.test(q) && q.includes('recommendations') && !q.includes('title{')) {
        const found = MEDIA_BY_ID.get(Number(v.id))
        return sendJson(200, { data: { Media: { id: v.id, idMal: found?.idMal ?? null, studios: { nodes: [] }, recommendations: { edges: [] } } } })
      }
      if (/Media\s*\(\s*id:/.test(q) && !/Page\s*\(/.test(q)) {
        const found = (v.id ? MEDIA_BY_ID.get(Number(v.id)) : null) || (v.idMal ? MEDIA_BY_MAL.get(Number(v.idMal)) : null) || null
        return sendJson(200, { data: { Media: found ? { ...found, tags: [], source: 'ORIGINAL', countryOfOrigin: 'JP', stats: { scoreDistribution: [] }, mediaListEntry: state.anilistDb.get(found.id) || null } : null } })
      }
      if (/Page\s*\(/.test(q) && /media\s*\(/.test(q)) {
        let list = [...MEDIA_BY_ID.values()]
        if (Array.isArray(v.id)) list = v.id.map((id) => MEDIA_BY_ID.get(Number(id))).filter(Boolean)
        else if (v.id) list = [MEDIA_BY_ID.get(Number(v.id))].filter(Boolean)
        else if (Array.isArray(v.idMal)) list = v.idMal.map((id) => MEDIA_BY_MAL.get(Number(id))).filter(Boolean)
        else if (v.idMal) list = [MEDIA_BY_MAL.get(Number(v.idMal))].filter(Boolean)
        list = list.map((m) => ({ ...m, mediaListEntry: state.anilistDb.get(m.id) || null }))
        return sendJson(200, { data: { Page: { pageInfo: { hasNextPage: false, total: list.length }, media: list } } })
      }
      return sendJson(200, { data: { Page: { pageInfo: { hasNextPage: false }, media: [], notifications: [] } } })
    }

    if (url.pathname === '/mal-oauth/token') {
      state.malRefreshCalls++
      return sendJson(200, { access_token: `mal-e2e-refreshed-${state.malRefreshCalls}`, refresh_token: `mal-e2e-ref-${state.malRefreshCalls}`, expires_in: 2592000 })
    }

    if (url.pathname.startsWith('/mal-api/')) {
      const sub = url.pathname.slice('/mal-api/'.length)
      if (sub === 'users/@me') {
        return sendJson(200, { id: 6279862, name: 'MalE2E', picture: '' })
      }
      if (sub === 'users/@me/animelist') {
        const offset = Number(url.searchParams.get('offset') || 0)
        if (offset > 0) return sendJson(200, { data: [], paging: {} })
        const data = [...state.malDb.entries()].map(([idMal, st]) => {
          const m = MEDIA_BY_MAL.get(idMal) || MEDIA_BY_ID.get(1)
          return { node: { id: idMal, title: m.title.userPreferred, num_episodes: m.episodes, status: 'finished_airing', media_type: 'tv', my_list_status: st } }
        })
        return sendJson(200, { data, paging: {} })
      }
      const m = sub.match(/^anime\/(\d+)\/my_list_status$/)
      if (m) {
        const idMal = Number(m[1])
        if (req.method === 'PUT') {
          const params = new URLSearchParams(bodyStr)
          assert.notEqual(params.get('status'), 'undefined', 'MAL PUT must never send status=undefined')
          assert.notEqual(params.get('is_rewatching'), 'undefined', 'MAL PUT must never send is_rewatching=undefined')
          const prev = state.malDb.get(idMal) || {}
          const next = {
            status: params.get('status') || prev.status || 'watching',
            score: Number(params.get('score') ?? prev.score ?? 0),
            num_episodes_watched: Number(params.get('num_watched_episodes') ?? prev.num_episodes_watched ?? 0),
            is_rewatching: params.get('is_rewatching') === 'true',
            num_times_rewatched: Number(params.get('num_times_rewatched') ?? prev.num_times_rewatched ?? 0),
            comments: params.has('comments') ? params.get('comments') : (prev.comments || ''),
            updated_at: new Date().toISOString()
          }
          state.malDb.set(idMal, next)
          state.malPutCalls.push({ idMal, ...next })
          return sendJson(200, next)
        }
        if (req.method === 'DELETE') {
          if (state.forceNextMalDelete401) {
            state.forceNextMalDelete401 = false
            return sendJson(401, { error: 'invalid_token', message: 'Expired' })
          }
          state.malDb.delete(idMal)
          state.malDeleteCalls.push({ idMal })
          res.writeHead(200, { 'content-length': '0' })
          res.end('')
          return
        }
      }
      return sendJson(404, { error: 'not_found' })
    }

    if (url.pathname === '/github/releases') {
      return sendJson(200, githubReleases || [
        { tag_name: 'v6.9.0', name: 'Shiru v6.9.0', published_at: '2026-12-10T10:00:00Z', body: '## External Services E2E\n- Browser OAuth & MAL empty-body DELETE fix', assets: [], html_url: 'https://github.com/4Lajf/Shiru/releases/tag/v6.9.0', prerelease: false }
      ])
    }

    if (url.pathname === '/stub/last-updated') {
      return sendJson(200, { subbed: { episodes: '2026-12-10T00:00:00Z', schedule: '2026-12-10T00:00:00Z' }, dubbed: { episodes: '2026-12-10T00:00:00Z', schedule: '2026-12-10T00:00:00Z' } })
    }
    if (url.pathname === '/stub/dub-info') return sendJson(200, { dubbed: [], incomplete: [] })
    if (url.pathname === '/stub/empty-array') return sendJson(200, [])
    if (url.pathname === '/stub/empty-obj') return sendJson(200, {})
    if (url.pathname === '/stub/anizip') return sendJson(200, { episodes: {} })
    res.writeHead(204)
    res.end()
  })

  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      resolve({ srv, port: srv.address().port, state })
    })
  })
}

export function buildExternalFetchHookSource (baseUrl) {
  return `(() => {
    const BASE = ${JSON.stringify(baseUrl)};
    const origFetch = window.fetch.bind(window);
    window.fetch = function(input, init) {
      let u = typeof input === 'string' ? input : (input && input.url ? input.url : String(input));
      if (u === 'https://graphql.anilist.co') u = BASE + '/anilist';
      else if (u === 'https://myanimelist.net/v1/oauth2/token') u = BASE + '/mal-oauth/token';
      else if (u.startsWith('https://api.myanimelist.net/v2/')) u = BASE + '/mal-api/' + u.slice('https://api.myanimelist.net/v2/'.length);
      else if (u.startsWith('https://api.github.com/repos/') && u.includes('/releases')) u = BASE + '/github/releases';
      else if (u.startsWith('https://api.ani.zip/')) u = BASE + '/stub/anizip';
      else if (u.startsWith('https://raw.githubusercontent.com/')) {
        if (u.includes('last-updated.json')) u = BASE + '/stub/last-updated';
        else if (u.includes('dubInfo.json')) u = BASE + '/stub/dub-info';
        else u = BASE + '/stub/empty-array';
      }
      else if (u.startsWith('https://cp.cloudflare.com/') || u.startsWith('https://cloudflare-dns.com/')) u = BASE + '/stub/ok';
      else if (u.startsWith('https://api.tenrai.org/') || u.startsWith('https://api.jikan.moe/') || u.startsWith('https://kitsu.')) u = BASE + '/stub/empty-obj';
      else if (u.startsWith('https://artwork.anithing.moe/')) u = BASE + '/stub/empty-obj';
      if (typeof input === 'string') return origFetch(u, init);
      return origFetch(new Request(u, input), init);
    };
  })();`
}

export async function patchGeneralSettings (cdp, patch) {
  await cdp.evBlock(`
    const patch = ${JSON.stringify(patch)};
    const dbs = await indexedDB.databases();
    for (const info of dbs) {
      if (!info?.name) continue;
      await new Promise((resolve) => {
        const req = indexedDB.open(info.name);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('general')) { db.close(); return resolve() }
          const tx = db.transaction('general', 'readwrite');
          const store = tx.objectStore('general');
          const g = store.get('settings');
          g.onsuccess = () => {
            const cur = g.result;
            const prevVal = cur && typeof cur === 'object' && 'value' in cur ? (cur.value || {}) : {};
            store.put({ key: 'settings', value: { ...prevVal, ...patch } });
          };
          tx.oncomplete = () => { db.close(); resolve() };
          tx.onerror = () => { db.close(); resolve() };
        };
        req.onerror = () => resolve();
      });
    }
  `)
}

export async function seedOfflineLibrary (cdp) {
  const nowSec = Math.floor(Date.now() / 1000)
  const payload = {
    version: 1,
    entries: {
      '154587': {
        mediaId: 154587,
        status: 'CURRENT',
        progress: 4,
        score: 9,
        repeat: 0,
        notes: 'With Sarah',
        notesAt: nowSec,
        updatedAt: nowSec,
        meta: {
          id: 154587,
          title: { userPreferred: 'Sousou no Frieren', romaji: 'Sousou no Frieren', english: "Frieren: Beyond Journey's End" },
          episodes: 28,
          status: 'FINISHED',
          format: 'TV',
          duration: 24,
          coverImage: { medium: './no_image_cover.jpg', color: '#445566' }
        }
      },
      '130003': {
        mediaId: 130003,
        status: 'PLANNING',
        progress: 0,
        score: 0,
        repeat: 0,
        notes: '',
        updatedAt: nowSec - 60,
        meta: {
          id: 130003,
          title: { userPreferred: 'Bocchi the Rock!', romaji: 'Bocchi the Rock!', english: 'BOCCHI THE ROCK!' },
          episodes: 12,
          status: 'FINISHED',
          format: 'TV',
          duration: 24,
          coverImage: { medium: './no_image_cover.jpg', color: '#554466' }
        }
      },
      '1': {
        mediaId: 1,
        status: 'CURRENT',
        progress: 2,
        score: 8.5,
        repeat: 0,
        notes: '',
        updatedAt: nowSec - 120,
        meta: {
          id: 1,
          title: { userPreferred: 'Cowboy Bebop', romaji: 'Cowboy Bebop', english: 'Cowboy Bebop' },
          episodes: 26,
          status: 'FINISHED',
          format: 'TV',
          duration: 24,
          coverImage: { medium: './no_image_cover.jpg', color: '#334455' }
        }
      }
    },
    deleted: {},
    clearedAt: 0
  }
  await cdp.evBlock(`
    localStorage.setItem('shiru.localList', ${JSON.stringify(JSON.stringify(payload))});
    localStorage.removeItem('shiru-watch-calendar-v1');
    localStorage.removeItem('shiru-schedule-view');
  `)
}

/**
 * Offline fixture helper triggering UpdateModal's disabled/aria-disabled primary CTA state
 * by dispatching the renderer's `update-available` IPC event with an un-downloaded release.
 */
export async function triggerUpdateModalFixture (cdp, { version = '9.9.9', body = '## Offline Update Fixture\n- Verifies disabled/downloading primary CTA focus & opacity' } = {}) {
  await cdp.evBlock(`
    if (window.IPC?.emit) {
      window.IPC.emit('update-available', { version: ${JSON.stringify(version)}, releaseNotes: ${JSON.stringify(body)} });
    }
  `).catch(() => {})
}
