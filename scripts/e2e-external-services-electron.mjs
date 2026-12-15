/**
 * 100% Offline Real Electron GUI E2E Suite for External Services (`pnpm test:e2e:external`).
 *
 * Redirects external API hosts inside Chromium's renderer via CDP `Page.addScriptToEvaluateOnNewDocument`
 * to a real local HTTP loopback server implementing the EXACT AniList GraphQL, MyAnimeList REST v2 +
 * OAuth2 (including empty-body HTTP 200 DELETE & 401 refresh), AniZip, and GitHub Releases protocols.
 *
 * Tests real user GUI interactions in built Electron with ZERO internet access and ZERO modification
 * to real user accounts:
 *   1. AniList primary sign-in + Library render + DetailsModal Following Activity render.
 *   2. DetailsModal Favourite heart click -> real `ToggleFavourite` mutation.
 *   3. ProfilesModal cross-profile sync toggle (`sync` secondary MAL profile) + Scoring inline editor
 *      (Status -> Watching, Score -> 9, Episode -> 4, Note, Private) -> verifies real `SaveMediaListEntry`
 *      on AniList AND cross-synced `PUT /v2/anime/{id}/my_list_status` on MAL (no `undefined` fields, no error toasts).
 *   4. Scoring Delete -> verifies real `DeleteMediaListEntry` on AniList AND empty-body HTTP 200
 *      `DELETE /v2/anime/{id}/my_list_status` on MAL with ZERO false `Search Failed` toasts.
 *   5. ProfilesModal switch to secondary MyAnimeList profile -> clean reload as MAL primary ->
 *      MAL Library render -> Scoring PUT edit -> MAL `401 invalid_token` auto-refresh + empty-body DELETE.
 *   6. Settings -> Changelog tab renders local GitHub Releases payload cleanly.
 *   7. Zero uncaught JS exceptions across the entire run.
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = join(__dirname, '..')
const ELECTRON_MAIN = join(REPO_ROOT, 'electron', 'build', 'main.js')
const ELECTRON_EXE = process.platform === 'win32'
  ? join(REPO_ROOT, 'electron', 'node_modules', 'electron', 'dist', 'electron.exe')
  : join(REPO_ROOT, 'electron', 'node_modules', 'electron', 'dist', 'electron')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function until (label, fn, ms = 25000, step = 150) {
  const t0 = Date.now()
  let last
  while (true) {
    last = await fn()
    if (last) return last
    if (Date.now() - t0 > ms) throw new Error(`TIMEOUT: ${label} (last=${JSON.stringify(last)})`)
    await sleep(step)
  }
}

function freePort () {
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

const FRIEREN_MEDIA = {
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
  title: { userPreferred: 'Sousou no Frieren', english: 'Frieren: Beyond Journey\'s End', romaji: 'Sousou no Frieren', native: '葬送のフリーレン' },
  coverImage: { extraLarge: '', medium: '', color: '#6b8cae' },
  bannerImage: '',
  nextAiringEpisode: null,
  airingSchedule: { pageInfo: { hasNextPage: false }, nodes: [] },
  relations: { edges: [] },
  studios: { nodes: [{ name: 'MADHOUSE' }] },
  startDate: { year: 2023, month: 9, day: 29 },
  endDate: { year: 2024, month: 3, day: 22 }
}

const BEBOP_MEDIA = {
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

const MEDIA_BY_ID = new Map([[154587, FRIEREN_MEDIA], [1, BEBOP_MEDIA]])
const MEDIA_BY_MAL = new Map([[52991, FRIEREN_MEDIA], [1, BEBOP_MEDIA]])

function startExternalMockServer () {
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

    // --- AniList GraphQL ---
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
          const baseMedia = MEDIA_BY_ID.get(e.mediaId) || FRIEREN_MEDIA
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

    // --- MyAnimeList OAuth2 Token ---
    if (url.pathname === '/mal-oauth/token') {
      state.malRefreshCalls++
      return sendJson(200, { access_token: `mal-e2e-refreshed-${state.malRefreshCalls}`, refresh_token: `mal-e2e-ref-${state.malRefreshCalls}`, expires_in: 2592000 })
    }

    // --- MyAnimeList REST v2 ---
    if (url.pathname.startsWith('/mal-api/')) {
      const sub = url.pathname.slice('/mal-api/'.length)
      if (sub === 'users/@me') {
        return sendJson(200, { id: 6279862, name: 'MalE2E', picture: '' })
      }
      if (sub === 'users/@me/animelist') {
        const offset = Number(url.searchParams.get('offset') || 0)
        if (offset > 0) return sendJson(200, { data: [], paging: {} })
        const data = [...state.malDb.entries()].map(([idMal, st]) => {
          const m = MEDIA_BY_MAL.get(idMal) || BEBOP_MEDIA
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
          // Real MAL REST v2 returns HTTP 200 with empty body!
          res.writeHead(200, { 'content-length': '0' })
          res.end('')
          return
        }
      }
      return sendJson(404, { error: 'not_found' })
    }

    // --- GitHub Releases (Changelog) ---
    if (url.pathname === '/github/releases') {
      return sendJson(200, [
        { tag_name: 'v6.9.0', name: 'Shiru v6.9.0', published_at: '2026-12-10T10:00:00Z', body: '## External Services E2E\n- Browser OAuth & MAL empty-body DELETE fix', assets: [], html_url: 'https://github.com/4Lajf/Shiru/releases/tag/v6.9.0', prerelease: false }
      ])
    }

    // --- Stubbed background feeds so offline mode never emits noise ---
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

async function connectCDP (port, label) {
  const target = await until(`${label} CDP page`, async () => {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`).catch(() => null)
    if (!res?.ok) return null
    const list = await res.json()
    return list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && String(t.url || '').includes('app.html')) || null
  }, 30000, 250)

  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })

  let nextId = 1
  const pending = new Map()
  const exceptions = []
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data))
    if (msg.method === 'Runtime.exceptionThrown') {
      const desc = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'Unknown JS exception'
      exceptions.push(`${label}: ${desc}`)
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(`${label} CDP: ${msg.error.message}`))
      else resolve(msg.result)
    }
  })

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
  await send('Runtime.enable')
  await send('Page.enable')

  const ev = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (res.exceptionDetails) throw new Error(`${label} eval failed: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`)
    return res.result?.value
  }
  const evBlock = (body) => ev(`(async () => { ${body} })()`)
  const clickXY = async (x, y) => {
    await send('Page.bringToFront').catch(() => {})
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  }
  const clickSelector = async (sel) => {
    const pt = await evBlock(`
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    `)
    if (!pt) throw new Error(`${label}: selector not visible: ${sel}`)
    await clickXY(pt.x, pt.y)
  }
  const clickText = async (sel, text) => {
    const pt = await evBlock(`
      const want = ${JSON.stringify(text.toLowerCase())};
      const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && (e.textContent || '').trim().toLowerCase().includes(want);
      });
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    `)
    if (!pt) throw new Error(`${label}: text not found: ${sel} "${text}"`)
    await clickXY(pt.x, pt.y)
  }
  const clickSidebar = async (label) => {
    await send('Page.bringToFront').catch(() => {})
    const pt = await evBlock(`
      const want = ${JSON.stringify(label.toLowerCase())};
      const el = [...document.querySelectorAll('.sidebar .nav-link, .sidebar button, .sidebar a, .sidebar [role="button"], nav button, nav [role="button"]')].find((e) => {
        const r = e.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const t = (e.textContent || e.getAttribute('title') || e.getAttribute('aria-label') || e.getAttribute('data-shiru-tip') || '').trim().toLowerCase();
        return t === want || t.includes(want);
      });
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    `)
    if (!pt) throw new Error(`${label}: sidebar item not found`)
    await clickXY(pt.x, pt.y)
    await sleep(400)
  }
  const clickCard = async (title) => {
    const pt = await evBlock(`
      const want = ${JSON.stringify(title.toLowerCase())};
      const root = document.querySelector('.library-page') || document;
      const cands = [...root.querySelectorAll('div, span, article, tr, a, button')].filter((e) => {
        if (e.closest('.details-pane')) return false;
        const r = e.getBoundingClientRect();
        const txt = (e.textContent || '').trim();
        return r.width > 30 && r.height > 12 && r.height < 220 && r.top > 60 && r.left > 50 && r.left < window.innerWidth * 0.7 && txt.toLowerCase().includes(want) && txt.length < 100;
      }).sort((a, b) => (a.getBoundingClientRect().width * a.getBoundingClientRect().height) - (b.getBoundingClientRect().width * b.getBoundingClientRect().height));
      const el = cands[0];
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + Math.min(r.width / 2, 80)), y: Math.round(r.top + r.height / 2) };
    `)
    if (!pt) throw new Error(`${label}: card not found: ${title}`)
    await clickXY(pt.x, pt.y)
  }
  return { send, ev, evBlock, clickXY, clickSelector, clickText, clickCard, clickSidebar, exceptions, close: () => { try { ws.close() } catch {} } }
}

const watchdog = setTimeout(() => {
  console.error('e2e-external-services-electron: timed out after 180s')
  process.exit(3)
}, 180_000)

const workDir = mkdtempSync(join(tmpdir(), 'shiru-e2e-ext-'))
const userDataDir = join(workDir, 'userdata')
mkdirSync(userDataDir, { recursive: true })
writeFileSync(join(userDataDir, 'persist.json'), JSON.stringify({ angle: 'default' }))
mkdirSync(join(userDataDir, 'shiru'), { recursive: true })
writeFileSync(join(userDataDir, 'shiru', 'persist.json'), JSON.stringify({ angle: 'default' }))

let proc = null
let cdp = null
let mock = null

try {
  assert.ok(existsSync(ELECTRON_MAIN), `Missing ${ELECTRON_MAIN} — run pnpm -C electron run web:build first`)
  mock = await startExternalMockServer()
  const base = `http://127.0.0.1:${mock.port}`
  const cdpPort = await freePort()

  const env = { ...process.env, APPDATA: userDataDir, XDG_CONFIG_HOME: userDataDir }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.NODE_OPTIONS

  const args = [ELECTRON_MAIN, `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${userDataDir}`, '--disable-gpu-sandbox']
  if (process.platform === 'linux') args.push('--no-sandbox', '--disable-dev-shm-usage')

  proc = spawn(ELECTRON_EXE, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false })
  cdp = await connectCDP(cdpPort, 'ext-e2e')

  // Install persistent fetch redirector BEFORE reload so every external call goes to our local loopback server!
  const fetchHookSource = `(() => {
    const BASE = ${JSON.stringify(base)};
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

  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: fetchHookSource })

  // Wait for initial boot so IndexedDB exists, then patch settings (firstLaunchDone: true), seed AL + MAL profiles, and reload cleanly!
  await until('Initial app mount', () => cdp.ev(`document.querySelectorAll('.sidebar .nav-link').length > 2`).catch(() => false), 25000, 200)
  await cdp.clickText('button', 'Skip').catch(() => {})
  const futureSec = Math.floor(Date.now() / 1000) + 86400 * 30
  await cdp.evBlock(`
    localStorage.setItem('shiru-fork-notice-seen', '1');
    localStorage.setItem('ALviewer', JSON.stringify({
      token: 'e2e-al-token',
      expires_in: ${futureSec},
      reauth: false,
      viewer: { data: { Viewer: { id: 101, name: 'AniE2E', avatar: { medium: '', large: '' }, mediaListOptions: { scoreFormat: 'POINT_10', animeList: { customLists: ['Favs'] } } } } }
    }));
    localStorage.removeItem('MALviewer');
    localStorage.setItem('profiles', JSON.stringify([{
      token: 'e2e-mal-token',
      refresh: 'e2e-mal-refresh',
      refresh_in: ${futureSec},
      reauth: false,
      viewer: { data: { Viewer: { id: 6279862, name: 'MalE2E', picture: '' } } }
    }]));
    const dbs = (await indexedDB.databases?.()) || [{ name: 'shiru-cache' }];
    for (const info of dbs) {
      if (!info?.name) continue;
      await new Promise((resolve) => {
        const req = indexedDB.open(info.name);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('general')) { db.close(); return resolve(); }
          const tx = db.transaction('general', 'readwrite');
          const store = tx.objectStore('general');
          const g = store.get('settings');
          g.onsuccess = () => {
            const cur = g.result;
            const prevVal = cur && typeof cur === 'object' && 'value' in cur ? (cur.value || {}) : {};
            store.put({ key: 'settings', value: { ...prevVal, firstLaunchDone: true, downloadFolderAsked: true, lanLibrarySync: false } });
          };
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => { db.close(); resolve(); };
        };
        req.onerror = () => resolve();
      });
    }
  `)
  const dismissStartupModals = async () => {
    await sleep(600)
    for (let i = 0; i < 4; i++) {
      const dismissed = await cdp.evBlock(`
        const btn = [...document.querySelectorAll('button')].find((b) => {
          const r = b.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return false;
          const t = (b.textContent || '').trim().toLowerCase();
          return t === 'skip' || t === 'got it' || t === 'continue' || t === 'dismiss' || t === 'not now';
        });
        if (!btn) return false;
        btn.click();
        return true;
      `)
      if (!dismissed) break
      await sleep(350)
    }
  }

  await cdp.send('Page.reload', { ignoreCache: true })
  await until('App rendered after reload', () => cdp.ev(`document.querySelectorAll('.sidebar .nav-link').length > 2`).catch(() => false), 25000, 200)
  await dismissStartupModals()

  const openProfilesModal = async () => {
    await dismissStartupModals()
    for (let attempt = 0; attempt < 4; attempt++) {
      const already = await cdp.ev(`!!document.querySelector('#profiles_modal.show')`)
      if (already) return
      await cdp.clickSidebar('Profiles').catch(() => cdp.clickSidebar('AniE2E')).catch(() => cdp.clickSidebar('MalE2E')).catch(() => cdp.clickSidebar('Sign in')).catch(() => {})
      const opened = await until('ProfilesModal open attempt', () => cdp.ev(`!!document.querySelector('#profiles_modal.show')`), 2500, 150).catch(() => false)
      if (opened) return
    }
    const diag = await cdp.evBlock(`return { modals: [...document.querySelectorAll('.modal.show')].map(m => m.id || m.className), navs: [...document.querySelectorAll('.sidebar .nav-link')].map(e => (e.textContent || e.getAttribute('title') || e.getAttribute('data-shiru-tip') || '').trim()) }`)
    throw new Error(`ProfilesModal did not open: ${JSON.stringify(diag)}`)
  }

  const openShowDetailsFromLibrary = async (title) => {
    await cdp.clickCard(title)
    await until(`LibraryDetailsPanel showing ${title}`, () => cdp.ev(`Boolean(document.querySelector('.details-pane button[aria-label="Details"]'))`), 10000, 200)
    await cdp.clickSelector('.details-pane button[aria-label="Details"]')
    await until(`DetailsModal open for ${title}`, () => cdp.ev(`Boolean(document.querySelector('.modal.show .details-title')) && (document.querySelector('.modal.show .details-title').textContent || '').toLowerCase().includes(${JSON.stringify(title.toLowerCase())})`), 15000, 200)
  }

  // Step 1: Open Profiles modal & turn ON cross-profile sync for MalE2E
  await openProfilesModal()
  await until('ProfilesModal lists MalE2E', () => cdp.ev(`(document.querySelector('#profiles_modal')?.textContent || '').includes('MalE2E')`), 10000)
  await cdp.clickSelector('label[for="sync-myanimelist:6279862"]')
  await until('Cross-profile sync switch checked', () => cdp.ev(`Boolean(document.getElementById('sync-myanimelist:6279862')?.checked)`), 5000, 100)
  await cdp.clickSelector('#profiles_modal button[aria-label="Close"]')
  console.log('PASS 1: AniList primary loaded + Cross-profile sync enabled for secondary MAL profile')

  // Step 2: Navigate to Library -> verify Sousou no Frieren rendered from local AniList server
  await cdp.clickSidebar('Library')
  await until('Sousou no Frieren card in AniList Library', () => cdp.ev(`Boolean(document.querySelector('.library-page')) && (document.querySelector('.library-page')?.textContent || '').includes('Frieren')`), 20000)

  // Open DetailsModal on Frieren via LibraryDetailsPanel -> Details button
  await openShowDetailsFromLibrary('Frieren')

  // Verify Following rendered FriendA from local AniList GraphQL
  await until('Following FriendA rendered in DetailsModal', () => cdp.ev(`(document.querySelector('.modal.show')?.textContent || '').includes('FriendA')`), 15000)

  // Step 2 & 3: Open Scoring inline editor -> toggle Favourite inside Edit menu, then set Status: Watching, Score: 9, Episode: 4, Note: With Friends, Private: ON -> Save!
  await cdp.clickSelector('.modal.show .scoring-labeled')
  await until('Inline Scoring editor open', () => cdp.ev(`Boolean(document.querySelector('.editor-card.scoring'))`), 10000)

  // Click Favourite button inside the Edit menu -> verify real ToggleFavourite hit local server
  await cdp.clickSelector('.editor-card.scoring button:has(.favourite)')
  await until('ToggleFavourite sent to local AniList server', () => mock.state.toggleFavCalls === 1, 10000)
  const favTitleAfter = await cdp.ev(`(() => { const b = document.querySelector('.editor-card.scoring button:has(.favourite)'); return b?.getAttribute('title') || b?.getAttribute('data-shiru-tip') || ''; })()`)
  assert.equal(favTitleAfter, 'Unfavourite', 'Favourite heart flipped to Unfavourite in UI')
  console.log('PASS 2: DetailsModal Following Activity + ToggleFavourite mutation (inside Edit menu) verified in live Electron GUI')

  // Select Status -> Watching
  await cdp.clickSelector('#le-status')
  await until('Status dropdown options open', () => cdp.ev(`[...document.querySelectorAll('[role="option"]')].some((e) => (e.textContent || '').trim() === 'Watching')`), 5000)
  await cdp.clickText('[role="option"]', 'Watching')

  // Set Score = 9, Episode = 4, Note = "With Friends", Private = ON
  await cdp.evBlock(`
    const setVal = (sel, val) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error('Missing ' + sel);
      el.focus();
      el.value = String(val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
    };
    setVal('#le-score', 9);
    setVal('#le-episode', 4);
    setVal('#le-notes', 'With Friends');
  `)
  await cdp.clickSelector('.editor-card.scoring button[role="switch"]')
  await sleep(150)
  const preSaveDiag = await cdp.evBlock(`
    const btn = document.querySelector('.editor-card.scoring .ed-btn.primary');
    const st = document.querySelector('#le-status')?.textContent?.trim();
    const sc = document.querySelector('#le-score')?.value;
    const ep = document.querySelector('#le-episode')?.value;
    const nt = document.querySelector('#le-notes')?.value;
    return { disabled: btn?.disabled, statusText: st, scoreVal: sc, epVal: ep, noteVal: nt };
  `)
  await sleep(180)
  await cdp.clickSelector('.editor-card.scoring .ed-btn.primary')

  await until('AniList SaveMediaListEntry + MAL cross-sync PUT completed', () => (
    mock.state.saveCalls.length >= 1 && mock.state.malPutCalls.length >= 1
  ), 15000).catch(async (e) => {
    const postDiag = await cdp.evBlock(`
      return {
        editorOpen: Boolean(document.querySelector('.editor-card.scoring')),
        toasts: [...document.querySelectorAll('[data-sonner-toast]')].map((t) => t.textContent?.trim())
      };
    `).catch(() => ({}))
    throw new Error(`${e.message} preSave=${JSON.stringify(preSaveDiag)} post=${JSON.stringify(postDiag)} saveCalls=${JSON.stringify(mock.state.saveCalls)} malPutCalls=${JSON.stringify(mock.state.malPutCalls)}`)
  })

  const alSaved = mock.state.anilistDb.get(154587)
  const malSynced = mock.state.malDb.get(52991)
  assert.equal(alSaved.status, 'CURRENT', 'AniList saved status=CURRENT')
  assert.equal(alSaved.progress, 4, 'AniList saved progress=4')
  assert.equal(alSaved.score, 9, 'AniList saved score=9 (scoreRaw=90)')
  assert.equal(alSaved.notes, 'With Friends', 'AniList saved notes')
  assert.equal(alSaved.private, true, 'AniList saved private=true')
  assert.equal(malSynced.status, 'watching', 'MAL cross-synced status=watching')
  assert.equal(malSynced.num_episodes_watched, 4, 'MAL cross-synced progress=4')
  assert.equal(malSynced.score, 9, 'MAL cross-synced score=9')
  assert.equal(malSynced.comments, '', 'AniList private note NOT leaked into secondary MAL profile')
  console.log('PASS 3: Scoring Save updated AniList AND cross-synced cleanly to secondary MAL profile')

  // Step 4: Wait for Save to finish closing editor, then reopen -> click Delete -> verify AniList delete + MAL empty-body 200 delete + ZERO error toasts!
  await until('Scoring editor closed after save', () => cdp.ev(`!document.querySelector('.editor-card.scoring')`), 8000, 100)
  await sleep(250)
  await cdp.clickSelector('.modal.show .scoring-labeled')
  await until('Scoring editor reopened with Delete button', () => cdp.ev(`Boolean(document.querySelector('.editor-card.scoring .ed-btn.danger'))`), 8000, 150).catch(async (e) => {
    const diag = await cdp.evBlock(`
      const btn = document.querySelector('.modal.show .scoring-labeled');
      const r = btn?.getBoundingClientRect();
      const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
      return {
        editorOpen: Boolean(document.querySelector('.editor-card.scoring')),
        editorText: (document.querySelector('.editor-card.scoring')?.textContent || '').slice(0, 120),
        btnText: btn?.textContent?.trim(),
        btnDisabled: btn?.disabled,
        btnClass: btn?.className,
        hitTag: hit?.tagName,
        hitClass: hit?.className,
        hitText: (hit?.textContent || '').trim().slice(0, 40)
      };
    `).catch(() => ({}))
    throw new Error(`${e.message} diag=${JSON.stringify(diag)} reqs=${JSON.stringify(mock.state.reqLog.slice(-10))}`)
  })
  await sleep(180)
  await cdp.clickSelector('.editor-card.scoring .ed-btn.danger')

  await until('AniList DeleteMediaListEntry + MAL DELETE completed', () => (
    mock.state.deleteCalls.length >= 1 && mock.state.malDeleteCalls.length >= 1
  ), 15000)
  assert.equal(mock.state.anilistDb.has(154587), false, 'AniList entry deleted on server')
  assert.equal(mock.state.malDb.has(52991), false, 'MAL entry cross-deleted on server with empty-body 200 OK')
  await sleep(400)
  const errorToastsAfterDelete = await cdp.ev(`[...document.querySelectorAll('[data-sonner-toast][data-type="error"]')].map((e) => (e.textContent || '').trim())`)
  assert.equal(errorToastsAfterDelete.length, 0, `Zero error toasts on AniList+MAL delete (got: ${JSON.stringify(errorToastsAfterDelete)})`)
  // Close DetailsModal
  await cdp.clickSelector('.modal.show .details-close')
  console.log('PASS 4: Scoring Delete removed entry on AniList + empty-body 200 DELETE on MAL with zero error toasts')

  // Step 5: Switch Profile in ProfilesModal to secondary MyAnimeList (MalE2E) -> verify MAL primary CRUD + 401 refresh + empty-body DELETE!
  await openProfilesModal()
  await until('ProfilesModal open for switch', () => cdp.ev(`(document.querySelector('#profiles_modal')?.textContent || '').includes('MalE2E')`), 10000)
  await cdp.clickText('#profiles_modal .profile-item p', 'MalE2E')

  // Wait for reload into MAL primary
  await until('Reloaded with MALviewer active', () => cdp.ev(`Boolean(localStorage.getItem('MALviewer')) && !localStorage.getItem('ALviewer') && document.querySelectorAll('.sidebar .nav-link').length > 2`).catch(() => false), 25000, 250)
  await dismissStartupModals()
  await sleep(300)

  // Go to Library -> verify Cowboy Bebop loaded from MAL REST v2
  await cdp.clickSidebar('Library')
  await until('Cowboy Bebop card in MAL Library', () => cdp.ev(`Boolean(document.querySelector('.library-page')) && (document.querySelector('.library-page')?.textContent || '').includes('Cowboy Bebop')`), 20000)
  await openShowDetailsFromLibrary('Cowboy Bebop')

  // Edit Cowboy Bebop directly as MAL primary
  await cdp.clickSelector('.modal.show .scoring-labeled')
  await until('MAL Scoring editor open', () => cdp.ev(`Boolean(document.querySelector('.editor-card.scoring'))`), 10000)
  const malPutBefore = mock.state.malPutCalls.length
  await cdp.evBlock(`
    const setVal = (sel, val) => {
      const el = document.querySelector(sel);
      el.focus();
      el.value = String(val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
    };
    setVal('#le-score', 10);
    setVal('#le-episode', 6);
    setVal('#le-notes', 'MAL Direct Note');
  `)
  await sleep(180)
  await cdp.clickSelector('.editor-card.scoring .ed-btn.primary')
  await until('MAL primary PUT saved', () => mock.state.malPutCalls.length > malPutBefore, 15000)
  assert.equal(mock.state.malDb.get(1).num_episodes_watched, 6, 'MAL primary saved progress=6')
  assert.equal(mock.state.malDb.get(1).score, 10, 'MAL primary saved score=10')
  assert.equal(mock.state.malDb.get(1).comments, 'MAL Direct Note', 'MAL primary saved comments')

  // Force 401 invalid_token on next MAL DELETE -> verify automatic OAuth2 refresh + retry + empty-body 200 DELETE!
  await until('MAL Scoring editor closed after save', () => cdp.ev(`!document.querySelector('.editor-card.scoring')`), 8000, 100)
  await sleep(250)
  mock.state.forceNextMalDelete401 = true
  const malDelBefore = mock.state.malDeleteCalls.length
  await cdp.clickSelector('.modal.show .scoring-labeled')
  await until('MAL Scoring editor reopened for delete', () => cdp.ev(`Boolean(document.querySelector('.editor-card.scoring .ed-btn.danger'))`), 8000, 150).catch(async (e) => {
    const diag = await cdp.evBlock(`
      const btn = document.querySelector('.modal.show .scoring-labeled');
      return {
        editorOpen: Boolean(document.querySelector('.editor-card.scoring')),
        editorText: (document.querySelector('.editor-card.scoring')?.textContent || '').slice(0, 140),
        btnText: btn?.textContent?.trim(),
        btnClass: btn?.className
      };
    `).catch(() => ({}))
    throw new Error(`${e.message} diag=${JSON.stringify(diag)} reqs=${JSON.stringify(mock.state.reqLog.slice(-10))}`)
  })
  await sleep(180)
  await cdp.clickSelector('.editor-card.scoring .ed-btn.danger')
  await until('MAL 401 auto-refresh + DELETE retry completed', () => mock.state.malRefreshCalls >= 1 && mock.state.malDeleteCalls.length > malDelBefore, 15000)
  assert.equal(mock.state.malDb.has(1), false, 'MAL primary deleted Cowboy Bebop cleanly after 401 auto-refresh')
  await sleep(400)
  const malErrToasts = await cdp.ev(`[...document.querySelectorAll('[data-sonner-toast][data-type="error"]')].map((e) => (e.textContent || '').trim())`)
  assert.equal(malErrToasts.length, 0, `Zero error toasts on MAL 401 refresh + empty-body DELETE (got: ${JSON.stringify(malErrToasts)})`)
  await cdp.clickSelector('.modal.show .details-close')
  console.log('PASS 5: Profile switch to MAL primary + MAL Library + MAL PUT + 401 OAuth2 refresh + empty-body DELETE verified')

  // Step 6: Settings -> Changelog tab renders local GitHub Releases cleanly
  await cdp.clickSidebar('Settings')
  await until('Settings page open', () => cdp.ev(`(document.body.textContent || '').includes('Settings')`), 10000)
  // Switch to Advanced if currently on Simple view so Changelog tab is clickable
  await cdp.evBlock(`
    const adv = [...document.querySelectorAll('button')].find((e) => /show all|advanced|all settings/i.test((e.textContent || '').trim()) && e.getBoundingClientRect().width > 0);
    if (adv) adv.click();
  `)
  await sleep(300)
  await cdp.clickText('.tab-label, [role="tab"], .settings-nav button, .settings-tabs button, button', 'Changelog')
  await until('Changelog rendered v6.9.0 from local GitHub Releases server', () => cdp.ev(`(document.body.textContent || '').includes('6.9.0')`), 15000)
  console.log('PASS 6: Settings -> Changelog rendered local GitHub Releases payload cleanly')

  assert.equal(cdp.exceptions.length, 0, `Expected 0 uncaught JS exceptions, got: ${JSON.stringify(cdp.exceptions)}`)
  console.log('ALL REAL ELECTRON EXTERNAL SERVICES E2E TESTS PASSED (0 uncaught JS exceptions)!')
} finally {
  clearTimeout(watchdog)
  try { cdp?.close() } catch {}
  try { proc?.kill('SIGKILL') } catch {}
  if (mock?.srv) await new Promise((r) => mock.srv.close(r))
  await sleep(300)
  try { rmSync(workDir, { recursive: true, force: true }) } catch {}
}
process.exit(0)
