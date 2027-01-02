// Comprehensive full-stack integration suite for EVERY external service Shiro talks to:
// AniList GraphQL (add/edit/delete/favourite/queue/refusal/cache-key security),
// MyAnimeList REST v2 + OAuth2 (add/edit/empty-body DELETE/401 refresh/pagination/queue),
// Cross-profile sync + playback auto-update (Helper.updateEntry / Helper.entry / Helper.delete),
// Desktop Auto-Updater + Changelog fetcher, AniSkip chapters, Online Subtitle Search (AnimeTosho .net + Jimaku),
// AnimeThemes parser, MAL Episode HTML scraper, Clip Engine Manager download+SHA256, and Discord RPC IPC.
// Runs 100% offline against real local HTTP loopback servers.
// Run: node --experimental-default-type=module scripts/external-services-fullstack-selftest.mjs
import assert from 'node:assert/strict'
import http from 'node:http'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { register } from 'node:module'
import { EventEmitter } from 'node:events'

const watchdog = setTimeout(() => { console.error('external-services-fullstack-selftest: hung'); process.exit(3) }, 240_000)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const commonRoot = pathToFileURL(join(ROOT, 'common') + '/').href

// ---- 1. Real Local HTTP Loopback Server simulating ALL External APIs ----
const reqLog = []
let failNextAniEntry = false
let failNextAniDelete = false
let forceMal401Once = false
let failMalEntryRead = false
let failAniEntryRead = false
let malRefreshCount = 0
let anilistToggleFavCalls = 0
const aniFavourites = new Set()
let failNextToggle = false
/** Set: a list is read at once and its answer kept back until this settles. @type {Promise<void> | null} */
let holdLists = null
const mainAniDb = new Map([
  [154587, { id: 9001, mediaId: 154587, status: 'PLANNING', progress: 0, score: 0, repeat: 0, notes: '', private: false, customLists: [], updatedAt: 1700000000, startedAt: { year: null, month: null, day: null }, completedAt: { year: null, month: null, day: null } }]
])
/** The list of a linked AniList profile (viewer 202), asked for with its own sign-in. */
const LINKED_ANI_TOKEN = 'secret-al-linked-token-67890'
const linkedAniDb = new Map()
const malDb = new Map([
  [52991, { status: 'plan_to_watch', score: 0, num_episodes_watched: 0, is_rewatching: false, num_times_rewatched: 0, comments: '', updated_at: '2026-12-01T00:00:00+00:00' }]
])

const FAKE_CLIP_BIN = Buffer.from('#!/bin/sh\necho shiro-fake-ffmpeg-ok\n')
const FAKE_CLIP_GZ = zlib.gzipSync(FAKE_CLIP_BIN)
const FAKE_CLIP_SHA256 = crypto.createHash('sha256').update(FAKE_CLIP_GZ).digest('hex')

const srv = http.createServer(async (req, res) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const bodyStr = Buffer.concat(chunks).toString('utf8')
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  reqLog.push({ method: req.method, path: url.pathname + url.search, auth: req.headers.authorization || '', body: bodyStr })

  const sendJson = (code, obj) => {
    res.writeHead(code, { 'content-type': 'application/json' })
    res.end(JSON.stringify(obj))
  }

  // --- AniList GraphQL ---
  if (url.pathname === '/anilist') {
    const payload = JSON.parse(bodyStr || '{}')
    const q = String(payload.query || '')
    const v = payload.variables || {}
    const anilistDb = req.headers.authorization === LINKED_ANI_TOKEN ? linkedAniDb : mainAniDb
    if (q.includes('Viewer{')) {
      return sendJson(200, { data: { Viewer: { id: 101, name: 'AniTest', avatar: { medium: 'a.png', large: 'a.png' }, mediaListOptions: { scoreFormat: 'POINT_10', animeList: { customLists: ['Favs'] } } } } })
    }
    if (q.includes('MediaListCollection(')) {
      const entries = [...anilistDb.values()].map((e) => ({
        media: { id: e.mediaId, idMal: 52991, episodes: 28, status: 'FINISHED', title: { userPreferred: 'Sousou no Frieren' }, mediaListEntry: { ...e } }
      }))
      const byStatus = new Map()
      for (const item of entries) {
        const st = item.media.mediaListEntry.status
        if (!byStatus.has(st)) byStatus.set(st, [])
        byStatus.get(st).push(item)
      }
      const lists = [...byStatus.entries()].map(([status, listEntries]) => ({ status, entries: listEntries }))
      const answer = structuredClone({ data: { MediaListCollection: { lists } } })
      await holdLists
      return sendJson(200, answer)
    }
    if (q.includes('SaveMediaListEntry(')) {
      if (failNextAniEntry) {
        failNextAniEntry = false
        return sendJson(403, { data: null, errors: [{ message: 'Simulated AniList save denied', status: 403 }] })
      }
      const prev = anilistDb.get(v.id) || { id: 9000 + Number(v.id || 1), mediaId: v.id, notes: '', private: false, customLists: [] }
      const saved = {
        ...prev,
        status: v.status || prev.status || 'CURRENT',
        progress: v.episode ?? prev.progress ?? 0,
        score: v.score != null ? Math.round(v.score / 10) : (prev.score || 0),
        scoreRaw: v.score ?? ((prev.score || 0) * 10),
        repeat: v.repeat ?? prev.repeat ?? 0,
        notes: v.notes !== undefined ? v.notes : prev.notes,
        private: v.private !== undefined ? v.private : prev.private,
        customLists: v.customLists !== undefined ? v.customLists.map((name) => ({ name, enabled: true })) : prev.customLists,
        startedAt: v.startedAt || prev.startedAt || { year: null, month: null, day: null },
        completedAt: v.completedAt || prev.completedAt || { year: null, month: null, day: null },
        updatedAt: Math.floor(Date.now() / 1000)
      }
      anilistDb.set(v.id, saved)
      return sendJson(200, { data: { SaveMediaListEntry: saved } })
    }
    if (q.includes('DeleteMediaListEntry(')) {
      if (failNextAniDelete) {
        failNextAniDelete = false
        return sendJson(403, { data: null, errors: [{ message: 'Simulated AniList delete denied', status: 403 }] })
      }
      let deleted = false
      for (const [mid, e] of anilistDb.entries()) {
        if (e.id === v.id) { anilistDb.delete(mid); deleted = true; break }
      }
      return sendJson(200, { data: { DeleteMediaListEntry: { deleted } } })
    }
    if (q.includes('ToggleFavourite(')) {
      anilistToggleFavCalls++
      if (failNextToggle) {
        failNextToggle = false
        return sendJson(403, { data: null, errors: [{ message: 'Simulated AniList toggle denied', status: 403 }] })
      }
      if (!aniFavourites.delete(v.id)) aniFavourites.add(v.id)
      return sendJson(200, { data: { ToggleFavourite: { anime: { nodes: [{ id: v.id }] } } } })
    }
    if (/activities\s*\(/.test(q) && /isFollowing:\s*true/.test(q)) {
      return sendJson(200, { data: { Page: { activities: [{ id: 501, status: 'watched episode', progress: '12', createdAt: 1700000200, siteUrl: 'https://anilist.co/activity/501', user: { id: 88, name: 'FriendActivityB', avatar: { medium: 'b.png' } } }] } } })
    }
    if (/isFollowing:\s*true/.test(q) && /mediaList\s*\(/.test(q)) {
      return sendJson(200, { data: { Page: { mediaList: [{ id: 1, status: 'CURRENT', progress: 12, updatedAt: 1700000100, user: { id: 77, name: 'FriendA', avatar: { medium: 'f.png' } } }] } } })
    }
    if (/mediaList\s*\(\s*mediaId:/.test(q)) {
      if (failAniEntryRead) return sendJson(403, { data: null, errors: [{ message: 'Simulated AniList read denied', status: 403 }] })
      const e = anilistDb.get(v.id) || null
      return sendJson(200, { data: { Page: { mediaList: e ? [e] : [] } } })
    }
    if (q.includes('{id,isFavourite}')) return sendJson(200, { data: { Media: { id: v.id, isFavourite: aniFavourites.has(v.id) } } })
    if (/extra:\s*Media\s*\(/.test(q)) {
      return sendJson(200, { data: { extra: { id: v.id, meanScore: 91, favourites: 50000, hashtag: '#frieren', rankings: [], externalLinks: [], studios: { edges: [] }, characters: { edges: [] }, staff: { edges: [] } } } })
    }
    return sendJson(200, { data: {} })
  }

  // --- MyAnimeList OAuth2 Token ---
  if (url.pathname === '/mal-oauth/token') {
    malRefreshCount++
    return sendJson(200, { access_token: `mal-refreshed-${malRefreshCount}`, refresh_token: `mal-ref-${malRefreshCount}`, expires_in: 2592000 })
  }

  // --- MyAnimeList REST v2 ---
  if (url.pathname.startsWith('/mal-api/')) {
    const sub = url.pathname.slice('/mal-api/'.length)
    if (forceMal401Once && sub.includes('my_list_status')) {
      forceMal401Once = false
      return sendJson(401, { error: 'invalid_token', message: 'Expired' })
    }
    if (sub === 'users/@me') {
      return sendJson(200, { id: 6279862, name: 'MalTestUser', picture: '' })
    }
    if (sub === 'users/@me/animelist') {
      const offset = Number(url.searchParams.get('offset') || 0)
      if (offset > 0) return sendJson(200, { data: [], paging: {} })
      const data = [...malDb.entries()].map(([id, st]) => ({
        node: { id, title: 'Sousou no Frieren', num_episodes: 28, status: 'finished_airing', media_type: 'tv', my_list_status: st }
      }))
      const answer = structuredClone({ data, paging: {} })
      await holdLists
      return sendJson(200, answer)
    }
    const one = req.method === 'GET' && sub.match(/^anime\/(\d+)$/)
    if (one) {
      if (failMalEntryRead) return sendJson(403, { error: 'forbidden' })
      const id = Number(one[1])
      return sendJson(200, { id, title: 'Sousou no Frieren', ...(malDb.has(id) ? { my_list_status: malDb.get(id) } : {}) })
    }
    const m = sub.match(/^anime\/(\d+)\/my_list_status$/)
    if (m) {
      const idMal = Number(m[1])
      if (req.method === 'PUT') {
        const params = new URLSearchParams(bodyStr)
        // Guard: URLSearchParams must NEVER receive literal "undefined"
        assert.notEqual(params.get('status'), 'undefined', 'MAL PUT must never send status=undefined')
        assert.notEqual(params.get('is_rewatching'), 'undefined', 'MAL PUT must never send is_rewatching=undefined')
        const prev = malDb.get(idMal) || {}
        const next = {
          status: params.get('status') || prev.status || 'watching',
          score: Number(params.get('score') ?? prev.score ?? 0),
          num_episodes_watched: Number(params.get('num_watched_episodes') ?? prev.num_episodes_watched ?? 0),
          is_rewatching: params.get('is_rewatching') === 'true',
          num_times_rewatched: Number(params.get('num_times_rewatched') ?? prev.num_times_rewatched ?? 0),
          comments: params.has('comments') ? params.get('comments') : (prev.comments || ''),
          start_date: params.get('start_date') || prev.start_date,
          finish_date: params.get('finish_date') || prev.finish_date,
          updated_at: new Date().toISOString()
        }
        malDb.set(idMal, next)
        return sendJson(200, next)
      }
      if (req.method === 'DELETE') {
        if (!malDb.delete(idMal)) return sendJson(404, { error: 'not_found' })
        // Real MyAnimeList API v2 returns HTTP 200 with an EMPTY body on DELETE!
        res.writeHead(200, { 'content-length': '0' })
        res.end('')
        return
      }
    }
    return sendJson(404, { error: 'not_found' })
  }

  // --- AniSkip v2 ---
  if (url.pathname.startsWith('/aniskip/v2/skip-times/')) {
    return sendJson(200, {
      found: true,
      results: [
        { interval: { startTime: 85.0, endTime: 175.0 }, skipType: 'op', episodeLength: 1440 },
        { interval: { startTime: 1320.0, endTime: 1410.0 }, skipType: 'ed', episodeLength: 1440 }
      ]
    })
  }

  // --- GitHub Releases (Changelog / Updater) ---
  if (url.pathname === '/github/releases') {
    return sendJson(200, [
      { tag_name: 'v6.9.0', published_at: '2026-12-10T10:00:00Z', body: '## Highlights\n- Browser OAuth', assets: [], html_url: 'https://github.com/4Lajf/Shiro/releases/tag/v6.9.0', prerelease: false },
      { tag_name: 'v6.9.1-beta.1', published_at: '2026-12-10T12:00:00Z', body: 'Beta build', assets: [], html_url: 'https://github.com/4Lajf/Shiro/releases/tag/v6.9.1-beta.1', prerelease: true }
    ])
  }

  // --- Clip Engine FFmpeg static gz ---
  if (url.pathname === '/clip/ffmpeg.gz') {
    res.writeHead(200, { 'content-type': 'application/gzip', 'content-length': String(FAKE_CLIP_GZ.length) })
    res.end(FAKE_CLIP_GZ)
    return
  }

  // --- Subtitle Search (AnimeTosho .net + Jimaku) ---
  if (url.pathname === '/tosho/json') {
    return sendJson(200, [{ id: 588404, title: '[SubsPlease] Frieren - 01 (1080p)', subtitles_url: `http://127.0.0.1:${srvPort}/subs/frieren01.ass.gz`, total_size: 12000 }])
  }
  if (url.pathname === '/jimaku/entries/search') {
    return sendJson(200, [{ id: 888 }])
  }
  if (url.pathname === '/jimaku/entries/888/files') {
    return sendJson(200, [{ name: 'Frieren.E01.ja.ass', url: `http://127.0.0.1:${srvPort}/subs/frieren01.ja.ass`, size: 400 }])
  }
  if (url.pathname === '/subs/frieren01.ass.gz') {
    const gz = zlib.gzipSync(Buffer.from('[Script Info]\nTitle: Frieren EN\n'))
    res.writeHead(200, { 'content-type': 'application/gzip' })
    res.end(gz)
    return
  }
  if (url.pathname === '/subs/frieren01.ja.ass') {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('[Script Info]\nTitle: Frieren JA\n')
    return
  }

  res.writeHead(404)
  res.end('not found')
})

await new Promise((r) => srv.listen(0, '127.0.0.1', r))
const srvPort = srv.address().port
const base = `http://127.0.0.1:${srvPort}`

const anilistDb = mainAniDb

// ---- 2. Wire Browser Environment + Redirect External Hosts to Local Loopback ----
const memStorage = () => {
  const m = new Map()
  return {
    get length () { return m.size },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)) },
    removeItem: (k) => { m.delete(k) }
  }
}
globalThis.localStorage = memStorage()
globalThis.sessionStorage = memStorage()
globalThis.window = globalThis
globalThis.addEventListener = () => {}
globalThis.location = { reload () {} }

const realFetch = globalThis.fetch
const printErrors = []
/** What becomes of the next saves of a list entry (on MyAnimeList removals too), one each: 'lost' never arrives, 'taken' arrives and its answer does not, 503; null is fine. */
const faults = []
globalThis.fetch = async (input, init) => {
  const isSave = ['PUT', 'DELETE'].includes(init?.method) || String(init?.body || '').includes('SaveMediaListEntry')
  const fault = isSave ? faults.shift() : null
  if (fault === 503) return new Response('', { status: 503 })
  if (fault !== 'lost') {
    const res = await siteFetch(input, init)
    if (fault !== 'taken') return res
  }
  throw new DOMException('The site took too long to answer', 'TimeoutError')
}
const siteFetch = (input, init) => {
  let u = String(input)
  if (globalThis.__isOffline?.()) return Promise.reject(new TypeError('Failed to fetch'))
  if (u === 'https://graphql.anilist.co') u = `${base}/anilist`
  else if (u === 'https://myanimelist.net/v1/oauth2/token') u = `${base}/mal-oauth/token`
  else if (u.startsWith('https://api.myanimelist.net/v2/')) u = `${base}/mal-api/${u.slice('https://api.myanimelist.net/v2/'.length)}`
  else if (u.startsWith('https://api.aniskip.com/')) u = `${base}/aniskip/${u.slice('https://api.aniskip.com/'.length)}`
  else if (u.startsWith('https://feed.animetosho.net/json')) u = `${base}/tosho/json` + (u.includes('?') ? u.slice(u.indexOf('?')) : '')
  else if (u.startsWith('https://jimaku.cc/api/')) u = `${base}/jimaku/${u.slice('https://jimaku.cc/api/'.length)}`
  return realFetch(u, init)
}

// Seed primary AniList + synced secondary MAL profile!
const futureSec = Math.floor(Date.now() / 1000) + 86400 * 30
localStorage.setItem('ALviewer', JSON.stringify({
  token: 'secret-al-bearer-token-12345',
  expires_in: futureSec,
  reauth: false,
  viewer: { data: { Viewer: { id: 101, name: 'AniTest', avatar: { medium: 'a.png', large: 'a.png' }, mediaListOptions: { scoreFormat: 'POINT_10' } } } }
}))
const malProfile = {
  token: 'secret-mal-access-token-12345',
  refresh: 'secret-mal-refresh-token-12345',
  refresh_in: futureSec,
  reauth: false,
  viewer: { data: { Viewer: { id: 6279862, name: 'MalTestUser' } } }
}
localStorage.setItem('profiles', JSON.stringify([malProfile]))

const cacheKeysSeen = []
globalThis.__cacheKeysSeen = cacheKeysSeen
globalThis.__printErrors = printErrors
globalThis.__toasts = []
globalThis.__cacheExpiry = {}
// Left waiting by an earlier session: episode 3 of a show on the linked MyAnimeList profile.
globalThis.__keptQueues = { syncQueueMal: [{ type: 'entry', mediaId: 777, variables: { id: 7770, idMal: 777, status: 'CURRENT', episode: 3, tokenUserId: 6279862 }, result: null, progressBefore: null, executed: false, queuedAt: 1 }] }

const wStub = `const writable = (v) => { const subs = new Set(); return { get value () { return v }, set value (x) { v = x; for (const f of subs) f(v) }, set (x) { v = x; for (const f of subs) f(v) }, update (fn) { v = fn(v); for (const f of subs) f(v) }, subscribe (fn) { subs.add(fn); fn(v); return () => subs.delete(fn) } } };`
const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/cache.js': stub(`${wStub}
    const storeMap = new Map()
    export const caches = { GENERAL: 'general', USER_LISTS: 'user_lists', QUERY_FOLLOWING: 'following', QUERY_NOTIFICATIONS: 'notif', QUERY_RECOMMENDATIONS: 'recs', QUERY_SEARCH: 'search', QUERY_COMPOUND: 'compound', NOTIFICATIONS: 'notifs' }
    const frieren = { id: 154587, idMal: 52991, episodes: 28, status: 'FINISHED', format: 'TV', isFavourite: false, title: { userPreferred: 'Sousou no Frieren' }, mediaListEntry: { id: 9001, status: 'PLANNING', progress: 0, score: 0, repeat: 0, notes: '' } }
    export const mediaCache = writable({ 154587: frieren })
    export const mapStatus = (s) => ({ CURRENT: 'watching', PLANNING: 'plan_to_watch', COMPLETED: 'completed', PAUSED: 'on_hold', DROPPED: 'dropped', REPEATING: 'watching', watching: 'CURRENT', rewatching: 'REPEATING', plan_to_watch: 'PLANNING', completed: 'COMPLETED', on_hold: 'PAUSED', dropped: 'DROPPED' }[s] || '')
    export const cache = {
      getEntry: (s, k) => (k === 'settings' ? { offlineSync: true, toasts: ['All'], adult: 'none', aniNotify: 'none' } : (k === 'sync' ? ['myanimelist:6279862'] : (globalThis.__keptQueues[k] || []))),
      setEntry () {},
      getMedia: (id) => mediaCache.value[id],
      requestMedia: async (id) => mediaCache.value[id] || frieren,
      updateMedia: (arr) => { for (const m of arr || []) if (m?.id) mediaCache.update((c) => ({ ...c, [m.id]: { ...(c[m.id] || {}), ...m } })) },
      cachedEntry: (s, k) => storeMap.get(s + ':' + k) || null,
      peekEntry: (s, k) => storeMap.get(s + ':' + k) || null,
      entryExpiry: (s, k) => globalThis.__cacheExpiry[s + ':' + k] ?? null,
      cacheEntry: async (s, k, vars, val, expiry) => {
        globalThis.__cacheKeysSeen.push(String(k))
        const resolved = await val
        storeMap.set(s + ':' + k, resolved)
        globalThis.__cacheExpiry[s + ':' + k] = expiry
        // As cache.js: a list read puts its entries on the shows held.
        if (s === caches.USER_LISTS && resolved?.data?.MediaListCollection) cache.updateMedia(resolved.data.MediaListCollection.lists.flatMap((l) => l.entries.map((e) => e.media)))
        return resolved
      },
      fillListEntries: (res) => { for (const { node } of res.data.MediaList) for (const m of Object.values(mediaCache.value)) if (m.idMal === node.id) mediaCache.update((c) => ({ ...c, [m.id]: { ...c[m.id], mediaListEntry: { status: 'CURRENT', progress: node.my_list_status.num_episodes_watched, score: node.my_list_status.score, repeat: node.my_list_status.num_times_rewatched } } })) },
      abandon: async () => {}
    }
  `),
  '/common/modules/networking.js': stub(`${wStub}
    export const status = writable('online')
    export function printError (t, d, e) { globalThis.__printErrors.push({ t, d, e: String(e?.message || e) }) }
  `),
  '/common/modules/bridge.js': stub(`export const COMMON = { onProviderToken () {}, handleProtocol () {}, linkAccount: async () => null }; export const ELECTRON = { showAndFocus () {}, setPresence () {}, setDiscordRPC () {}, setDoH () {}, cacheFlushed () {} }; export const TORRENT = { updateSettings () {}, updateNetwork () {} }`),
  '/common/modules/anime/anime.js': stub(`export const getMediaMaxEp = (m) => m?.episodes || 28; export const hasZeroEpisode = async () => false; export const isSubbedProgress = async () => true; export const getDistanceFromTitle = () => ({ lavenshtein: 0 })`),
  '/common/modules/anime/animedubs.js': stub(`export const malDubs = { dubLists: { value: Promise.resolve({ dubbed: [] }) }, isDubMedia: async () => false }`),
  '/common/modules/anime/animeprogress.js': stub(`export const resetAnimeProgress = () => {}`),
  '/common/modules/notification/manager.js': stub(`export const readNotification = () => {}; export const queueNotification = () => {}`),
  '/common/modules/localList/index.js': stub(`export const localClient = { entry: async () => ({}), delete: async () => ({}) }; export const localList = {}; export const localMediaListEntry = () => null; export const hasList = () => true; export const keepsList = () => true`),
  '/common/modules/providers/anilist/latestAirTimes.js': stub(`export const withLatestAirTimes = async (_c, r) => r; export const mediasOf = () => []`),
  '/common/modules/providers/lib/refusedUpdateNotice.js': stub(`export const tellDroppedUpdate = () => {}`),
  '/common/modules/util.js': stub(`
    export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    export const debounce = (fn) => fn
    export const uniqueStore = (store) => { let last = store.value; return { subscribe: (fn) => store.subscribe((v) => { if (v !== last) { last = v; fn(v) } }) } }
    export const getRandomInt = () => 10
    export const matchKeys = () => true
    export const isValidNumber = (v) => Number.isFinite(Number(v))
    export const normalizeASCII = (s) => String(s || '')
    export const defaults = { offlineSync: true, toasts: ['All'], adult: 'none', aniNotify: 'none', trackers: [], rssFeedsNew: [], customSections: [] }
    export const generalDefaults = { settings: defaults }
    export const historyDefaults = {}
    export const extensionDefaults = {}
    export const notifyDefaults = {}
  `)
}

const loaderSrc = `
const commonRoot = ${JSON.stringify(commonRoot)}
const stubs = ${JSON.stringify(stubs)}
const electronStub = 'data:text/javascript,' + encodeURIComponent(\`
  export const app = { getVersion: () => '6.8.0' }
  export const ipcMain = {
    on: (ch, fn) => { (globalThis.__ipcListeners ||= new Map()).set(ch, fn) },
    handle: (ch, fn) => { (globalThis.__ipcHandlers ||= new Map()).set(ch, fn) }
  }
  export const shell = { openExternal: (u) => { (globalThis.__openedExternals ||= []).push(u) } }
\`)
const updaterStub = 'data:text/javascript,' + encodeURIComponent(\`
  export const autoUpdater = globalThis.__fakeAutoUpdater
\`)
const discordStub = 'data:text/javascript,' + encodeURIComponent(\`
  export const CUSTOM_RPC_ERROR_CODE = { CONNECTION_ENDED: 1, CONNECTION_TIMEOUT: 2 }
  export class Client {
    constructor () { return globalThis.__fakeDiscordClient }
  }
\`)
const electronLogStub = 'data:text/javascript,' + encodeURIComponent(\`export default { info () {}, warn () {}, error () {}, debug () {} }\`)
const electronUtilStub = 'data:text/javascript,' + encodeURIComponent(\`export const development = false\`)
export async function resolve (specifier, context, nextResolve) {
  if (specifier === 'electron') return { url: electronStub, shortCircuit: true }
  if (specifier === 'electron-updater') return { url: updaterStub, shortCircuit: true }
  if (specifier === '@xhayper/discord-rpc') return { url: discordStub, shortCircuit: true }
  if (specifier === 'electron-log') return { url: electronLogStub, shortCircuit: true }
  if (specifier === './util.js' && context.parentURL?.endsWith('/electron/src/main/updater.js')) {
    return { url: electronUtilStub, shortCircuit: true }
  }
  if (specifier === 'svelte-sonner') {
    return { url: 'data:text/javascript,' + encodeURIComponent('export const toast = Object.assign((m,o)=>{globalThis.__toasts.push({type:"msg",m,o})},{success:(m,o)=>globalThis.__toasts.push({type:"success",m,o}),error:(m,o)=>globalThis.__toasts.push({type:"error",m,o}),warning:(m,o)=>globalThis.__toasts.push({type:"warn",m,o}),info:(m,o)=>globalThis.__toasts.push({type:"info",m,o})})'), shortCircuit: true }
  }
  if (specifier === 'debug') {
    return { url: 'data:text/javascript,' + encodeURIComponent('export default () => () => {}'), shortCircuit: true }
  }
  if (specifier.startsWith('@/')) {
    const resolved = new URL(specifier.slice(2), commonRoot).href
    for (const [suffix, target] of Object.entries(stubs)) {
      if (resolved.endsWith(suffix)) return { url: target, shortCircuit: true }
    }
    return nextResolve(resolved, context)
  }
  const r = await nextResolve(specifier, context)
  for (const [suffix, target] of Object.entries(stubs)) {
    if (r.url.endsWith(suffix)) return { url: target, shortCircuit: true }
  }
  return r
}
`
register('data:text/javascript,' + encodeURIComponent(loaderSrc))

try {
  // ---- TEST GROUP A: AniList + MAL + Cross-Profile Sync + Playback Auto-Update ----
  const { anilistClient } = await import(new URL('modules/providers/anilist/anilist.js', commonRoot).href)
  const { malClient } = await import(new URL('modules/providers/myanimelist/myanimelist.js', commonRoot).href)
  const { default: Helper } = await import(new URL('modules/providers/helper.js', commonRoot).href)
  const { mediaCache } = await import(new URL('modules/cache.js', commonRoot).href)
  const { status } = await import(new URL('modules/networking.js', commonRoot).href)
  const { sync, profiles } = await import(new URL('modules/settings.js', commonRoot).href)
  sync.set(['myanimelist:6279862'])
  globalThis.__isOffline = () => status.value === 'offline'
  for (const client of [anilistClient, malClient]) client.mutationQueue.RATE_LIMITS = { AniList: { perMinute: 100, delayMs: 0 }, MyAnimeList: { perMinute: 100, delayMs: 0 } }

  // Wait for initial AniList userLists load
  const initialLists = await anilistClient.userLists.value
  assert.ok(initialLists?.data?.MediaListCollection?.lists?.length >= 1, 'AniList initial userLists fetched')

  // A1. Cache key security: fetching secondary AniList profile lists must NEVER store OAuth token in IndexedDB cacheKey
  await anilistClient.getUserLists({ userID: 202, token: 'SUPER-SECRET-SECONDARY-TOKEN' }, false, true)
  assert.equal(cacheKeysSeen.some((k) => k.includes('SUPER-SECRET-SECONDARY-TOKEN')), false, 'OAuth Bearer token never leaked into USER_LISTS cacheKey')

  // A2. AniList entry add/update (status, progress, score, repeat, notes, private, customLists)
  const saveRes = await Helper.entry(mediaCache.value[154587], {
    id: 154587, idMal: 52991, status: 'CURRENT', episode: 4, score: 90, repeat: 0,
    notes: 'With Sarah', private: true, customLists: ['Favs']
  })
  assert.equal(saveRes?.data?.SaveMediaListEntry?.status, 'CURRENT')
  assert.equal(saveRes?.data?.SaveMediaListEntry?.progress, 4)
  assert.equal(saveRes?.data?.SaveMediaListEntry?.notes, 'With Sarah')
  assert.equal(anilistDb.get(154587).progress, 4, 'AniList server stored progress=4')
  assert.equal(mediaCache.value[154587].mediaListEntry.notes, 'With Sarah')

  // A3. Failed AniList entry must NOT corrupt or wipe local userLists
  failNextAniEntry = true
  const badSave = await anilistClient.entry({ id: 154587, status: 'COMPLETED', episode: 28, score: 100 })
  assert.equal(badSave?.data?.SaveMediaListEntry, undefined)
  const listsAfterBadSave = (await anilistClient.userLists.value).data.MediaListCollection.lists
  assert.equal(listsAfterBadSave.some((l) => l.status === undefined), false, 'Failed AniList save did not create undefined status bucket')
  assert.ok(listsAfterBadSave.some((l) => l.entries.some((e) => e.media.id === 154587)), 'Failed AniList save preserved show in local userLists')

  // A4. Playback auto-update (Helper.updateEntry) syncs to BOTH primary AniList AND secondary synced MAL profile!
  await Helper.updateEntry({ media: { id: 154587 }, episode: 5, failed: false })
  assert.equal(anilistDb.get(154587).progress, 5, 'Auto-update progressed primary AniList to ep 5')
  assert.equal(malDb.get(52991).num_episodes_watched, 5, 'Auto-update cross-synced ep 5 to secondary MAL profile')
  assert.equal(malDb.get(52991).score, 9, 'Auto-update converted AniList score to MAL 0-10 scale (9)')

  // A4b. A linked profile keeps its own rating; and when its entry cannot be read, nothing it has is wiped.
  const malBefore = { ...malDb.get(52991) }
  const rated = { ...malBefore, score: 7, num_times_rewatched: 2 }
  malDb.set(52991, { ...rated })
  await Helper.updateEntry({ media: { id: 154587 }, episode: 6, failed: false })
  assert.deepEqual([malDb.get(52991).num_episodes_watched, malDb.get(52991).score, malDb.get(52991).num_times_rewatched], [6, 7, 2], 'the linked profile keeps its own rating and rewatches')
  const finished = { ...rated, status: 'completed', num_episodes_watched: 28 }
  malDb.set(52991, { ...finished })
  failMalEntryRead = true
  await Helper.updateEntry({ media: { id: 154587 }, episode: 7, failed: false })
  assert.equal(anilistDb.get(154587).progress, 7, 'the main profile still moves on')
  assert.deepEqual(malDb.get(52991), finished, 'an entry that could not be read is not overwritten')
  await Helper.syncLinkedProfiles(mediaCache.value[154587], { id: 154587, status: 'COMPLETED', episode: 28, repeat: 0 })
  assert.deepEqual([malDb.get(52991).score, malDb.get(52991).num_times_rewatched], [7, 2], 'a status set by hand leaves the unread rating and rewatches alone')
  failMalEntryRead = false
  malDb.set(52991, malBefore)

  // A5. Playback auto-update on final episode (28/28) marks COMPLETED on BOTH AniList AND MAL!
  await Helper.updateEntry({ media: { id: 154587 }, episode: 28, failed: false })
  assert.equal(anilistDb.get(154587).status, 'COMPLETED', 'Final ep marked COMPLETED on AniList')
  assert.equal(malDb.get(52991).status, 'completed', 'Final ep cross-synced as completed on MAL')

  const waitFor = async (fn, ms = 3000) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (fn()) return true
      await new Promise((r) => setTimeout(r, 40))
    }
    return Boolean(fn())
  }

  // A6. AniList ToggleFavourite + flush executed mutation queue must NOT double-toggle/undo!
  anilistToggleFavCalls = 0
  anilistClient.favourite({ id: 154587, isFavourite: true })
  await waitFor(() => anilistToggleFavCalls >= 1, 2000)
  assert.equal(anilistToggleFavCalls, 1, 'ToggleFavourite sent once')
  assert.equal(mediaCache.value[154587].isFavourite, true)
  // Trigger flush of already-executed favourite mutation: must ONLY update local cache, NEVER send a 2nd ToggleFavourite!
  await anilistClient.mutationQueue.flush(null, async (m) => {
    if (m.type === 'favourite') {
      // Simulate #flushMutationQueue re-apply check by triggering status reconnect
    }
  }, async () => {})
  // Re-enqueue executed favourite and trigger actual #flushMutationQueue via status change
  anilistClient.mutationQueue.enqueue('favourite', 154587, { id: 154587, isFavourite: true }, true, null, true)
  status.set('offline')
  status.set('online')
  await new Promise((r) => setTimeout(r, 350))
  assert.equal(anilistToggleFavCalls, 1, 'Flushing executed favourite mutation did NOT send a second ToggleFavourite undo mutation!')

  // A6b. Whatever the order of presses made offline and online, AniList ends up with the last one
  {
    const FAV = 154587
    const press = (isFavourite) => anilistClient.favourite({ id: FAV, isFavourite })
    const ends = async (isFavourite, why) => {
      await waitFor(() => aniFavourites.has(FAV) === isFavourite && !anilistClient.mutationQueue.hasPending, 6000)
      await new Promise((r) => setTimeout(r, 900)) // a toggle too many would arrive now
      assert.equal(aniFavourites.has(FAV), isFavourite, `${why}: on AniList`)
      assert.equal(mediaCache.value[FAV].isFavourite, isFavourite, `${why}: in the app`)
      assert.equal(anilistClient.mutationQueue.hasPending, false, `${why}: nothing waits`)
    }
    const startAt = async (isFavourite) => {
      if (isFavourite) aniFavourites.add(FAV)
      else aniFavourites.delete(FAV)
      mediaCache.update((c) => ({ ...c, [FAV]: { ...c[FAV], isFavourite } }))
    }
    await startAt(false)
    status.set('offline')
    press(true)
    status.set('online')
    press(false)
    await ends(false, 'on offline, off as soon as it is back')

    await startAt(false)
    status.set('offline')
    press(true)
    press(false)
    press(true)
    status.set('online')
    await ends(true, 'on, off, on offline')

    await startAt(false)
    status.set('offline')
    press(true)
    aniFavourites.add(FAV)
    status.set('online')
    await ends(true, 'on offline, and on the website meanwhile')

    await startAt(false)
    press(true)
    press(false)
    press(true)
    await ends(true, 'three quick presses online')

    await startAt(true)
    press(false)
    status.set('offline')
    press(true)
    await new Promise((r) => setTimeout(r, 900))
    status.set('online')
    await ends(true, 'off online, on again offline')

    await startAt(false)
    failNextToggle = true
    press(true)
    await waitFor(() => !failNextToggle && mediaCache.value[FAV].isFavourite === false)
    await ends(false, 'a press AniList refuses is taken back')
  }

  // A7. AniList Following, Following Activity, detailsExtra, and listEntry fresh read
  const followRes = await anilistClient.following({ id: 154587 })
  assert.equal(followRes?.data?.Page?.mediaList?.[0]?.user?.name, 'FriendA', 'Following fetched cleanly')
  const followActRes = await anilistClient.followingActivity({ id: 154587 })
  assert.equal(followActRes?.data?.Page?.activities?.[0]?.user?.name, 'FriendActivityB', 'Following Activity fetched cleanly')
  const extraRes = await anilistClient.detailsExtra({ id: 154587 })
  assert.equal(extraRes?.data?.extra?.meanScore, 91, 'detailsExtra fetched cleanly')
  const freshEntry = await anilistClient.listEntry({ id: 154587 })
  assert.equal(freshEntry?.data?.MediaList?.progress, 28, 'listEntry fetched fresh server state')

  // A8. Failed AniList delete must NOT wipe mediaCache or userLists; real delete DOES!
  failNextAniDelete = true
  const failedDel = await Helper.delete(mediaCache.value[154587], { id: 9001, idAni: 154587 })
  assert.ok(failedDel?.errors?.length > 0)
  assert.ok(mediaCache.value[154587].mediaListEntry, 'Failed AniList delete did NOT wipe local mediaListEntry')
  const okDel = await Helper.delete(mediaCache.value[154587], { id: 9001, idAni: 154587 })
  assert.equal(okDel?.data?.DeleteMediaListEntry?.deleted, true)
  assert.equal(anilistDb.has(154587), false, 'AniList server deleted entry')
  assert.equal(mediaCache.value[154587].mediaListEntry, undefined, 'Local mediaListEntry cleared after real delete')

  // A9. Offline AniList mutation queue + automatic replay on reconnect
  status.set('offline')
  await anilistClient.entry({ id: 154587, status: 'CURRENT', episode: 2, score: 80 })
  assert.equal(anilistDb.has(154587), false, 'Offline entry queued locally, not sent while offline')
  status.set('online')
  await waitFor(() => anilistDb.get(154587)?.progress === 2, 3000)
  assert.equal(anilistDb.get(154587)?.progress, 2, 'Queued offline AniList entry replayed automatically on reconnect')

  // A10. Ordinary playback of a show the app does not know to be on the list, which the account finished elsewhere
  const SHOW = 154587
  const asNotListed = () => mediaCache.update((c) => ({ ...c, [SHOW]: { ...c[SHOW], mediaListEntry: undefined } }))
  const idle = (client) => waitFor(() => !client.mutationQueue.hasPending, 8000)
  const finishedAni = { id: 9001, mediaId: SHOW, status: 'COMPLETED', progress: 28, score: 9, scoreRaw: 85, repeat: 1, customLists: [], startedAt: { year: 2024, month: 1, day: 2 }, completedAt: { year: 2024, month: 3, day: 4 } }
  const finishedMal = { status: 'completed', score: 7, num_episodes_watched: 28, is_rewatching: false, num_times_rewatched: 2, comments: 'mine', start_date: '2024-01-02', finish_date: '2024-03-04' }
  anilistDb.set(SHOW, { ...finishedAni })
  malDb.set(52991, { ...finishedMal })
  asNotListed()
  failAniEntryRead = true
  globalThis.__toasts.length = 0
  await Helper.updateEntry({ media: { id: SHOW }, episode: 3, failed: false })
  assert.deepEqual(anilistDb.get(SHOW), finishedAni, 'the list could not be read: nothing is written over it')
  assert.ok(globalThis.__toasts.some((t) => t.type === 'error' && t.m === 'Your list was not updated'), 'and the viewer is told')
  failAniEntryRead = false
  asNotListed()
  status.set('offline')
  await Helper.updateEntry({ media: { id: SHOW }, episode: 3, failed: false })
  assert.ok(anilistClient.mutationQueue.hasPending && malClient.mutationQueue.hasPending, 'offline it waits, for the linked profile too')
  failAniEntryRead = failMalEntryRead = true
  status.set('online')
  await new Promise((r) => setTimeout(r, 1500))
  assert.ok(anilistClient.mutationQueue.hasPending && malClient.mutationQueue.hasPending, 'while the lists cannot be read it keeps waiting')
  failAniEntryRead = failMalEntryRead = false
  status.set('offline')
  status.set('online')
  assert.ok(await idle(anilistClient) && await idle(malClient), 'then it is settled')
  assert.deepEqual(anilistDb.get(SHOW), finishedAni, 'a finished show stays finished on AniList')
  assert.deepEqual(malDb.get(52991), finishedMal, 'and on the linked MyAnimeList profile')
  // An account behind the episode watched offline moves on, and keeps its rating, rewatches and start date.
  anilistDb.set(SHOW, { ...finishedAni, status: 'PAUSED', progress: 1, completedAt: { year: null, month: null, day: null } })
  malDb.set(52991, { ...finishedMal, status: 'watching', num_episodes_watched: 2, finish_date: undefined })
  asNotListed()
  status.set('offline')
  await Helper.updateEntry({ media: { id: SHOW }, episode: 3, failed: false })
  status.set('online')
  assert.ok(await idle(anilistClient) && await idle(malClient))
  const moved = anilistDb.get(SHOW)
  assert.deepEqual([moved.status, moved.progress, moved.repeat, moved.startedAt], ['PAUSED', 3, 1, finishedAni.startedAt])
  assert.equal(reqLog.filter((r) => r.path === '/anilist' && r.body.includes('SaveMediaListEntry')).map((r) => JSON.parse(r.body).variables).at(-1).score, undefined, 'the rating is not sent')
  assert.deepEqual([malDb.get(52991).status, malDb.get(52991).num_episodes_watched, malDb.get(52991).score, malDb.get(52991).num_times_rewatched, malDb.get(52991).start_date], ['watching', 3, 7, 2, '2024-01-02'])

  // A11. Added and taken off again offline: nothing is left on the account, whether or not it got there some other way meanwhile
  for (const onAccount of [false, true]) {
    anilistDb.delete(SHOW)
    asNotListed()
    status.set('offline')
    await Helper.entry(mediaCache.value[SHOW], { id: SHOW, status: 'PLANNING', episode: 0 })
    assert.equal(mediaCache.value[SHOW].mediaListEntry.id, undefined, 'made offline: AniList gave it no id yet')
    await Helper.delete(mediaCache.value[SHOW], { id: mediaCache.value[SHOW].mediaListEntry.id, idAni: SHOW })
    if (onAccount) anilistDb.set(SHOW, { ...finishedAni })
    status.set('online')
    assert.ok(await idle(anilistClient), 'the removal went through')
    assert.equal(anilistDb.has(SHOW), false)
  }

  // A12. A linked AniList profile: its own entry is what is taken off, and a save by hand leaves its rating, rewatches and notes alone
  const linkedAni = { token: LINKED_ANI_TOKEN, viewer: { data: { Viewer: { id: 202, name: 'Linked', avatar: { medium: 'l.png' } } } } }
  profiles.update((list) => [...list, linkedAni])
  sync.set(['anilist:202'])
  anilistDb.set(SHOW, { ...finishedAni })
  linkedAniDb.set(SHOW, { ...finishedAni, id: 9777, status: 'CURRENT', progress: 2, scoreRaw: 60, score: 6, repeat: 0, notes: 'theirs' })
  const answers = []
  await Helper.syncLinkedProfiles(mediaCache.value[SHOW], { id: SHOW, status: 'PAUSED', episode: 4, score: 85, repeat: 1, notes: 'mine' }, { onResult: (res, profile) => answers.push([Boolean(res?.data?.SaveMediaListEntry), profile.viewer.data.Viewer.id]) })
  const theirs = linkedAniDb.get(SHOW)
  assert.deepEqual([theirs.status, theirs.progress, theirs.scoreRaw, theirs.repeat, theirs.notes, answers], ['PAUSED', 4, 60, 0, 'theirs', [[true, 202]]])
  failAniEntryRead = true
  const realLists = anilistClient.getUserLists
  anilistClient.getUserLists = async () => ({ data: null, errors: [{ message: 'no answer' }] })
  assert.equal(await Helper.deleteLinkedEntry(linkedAni, mediaCache.value[SHOW]), null, 'not read: not taken off')
  anilistClient.getUserLists = realLists
  failAniEntryRead = false
  assert.equal((await Helper.deleteLinkedEntry(linkedAni, mediaCache.value[SHOW]))?.data?.DeleteMediaListEntry?.deleted, true)
  assert.deepEqual([linkedAniDb.has(SHOW), anilistDb.has(SHOW)], [false, true])
  assert.equal(await Helper.deleteLinkedEntry(linkedAni, mediaCache.value[SHOW]), undefined, 'not on that list')
  sync.set(['myanimelist:6279862'])

  // A13. A rewatch of a show with only a finish date moves no date
  const datesOf = (entry, status) => JSON.parse(JSON.stringify(Helper.getFuzzyDate({ mediaListEntry: entry }, status)))
  const finish = { year: 2020, month: 5, day: 6 }
  assert.deepEqual(datesOf({ completedAt: finish }, 'REPEATING'), { completedAt: finish })
  assert.deepEqual(datesOf({ startedAt: finish }, 'CURRENT'), { startedAt: finish })
  // A date known only in part is the viewer's own: no today over it
  assert.deepEqual([datesOf({ startedAt: { year: 2019, month: null, day: null } }, 'CURRENT'), datesOf({ completedAt: { year: 2019, month: 5, day: null } }, 'COMPLETED')], [{}, {}])
  assert.ok(datesOf({ startedAt: { year: null, month: null, day: null } }, 'CURRENT').startedAt?.year, 'an empty date is none')
  assert.ok(datesOf({}, 'CURRENT').startedAt?.year && datesOf({}, 'COMPLETED').completedAt?.year, 'a first watch is dated today')

  // What was filled in offline fits the account's own dates: no start after an old finish, by hand or by playback
  {
    const [then, now] = [{ year: 2024, month: 3, day: 4 }, { year: 2027, month: 1, day: 1 }]
    const waited = (entry, change) => { const { startedAt, completedAt } = Helper.waitingNow(entry, { id: SHOW, ...change }); return JSON.parse(JSON.stringify({ startedAt, completedAt })) }
    const began = { status: 'CURRENT', guessedDates: { startedAt: now } }
    const ended = { status: 'COMPLETED', guessedDates: { startedAt: now, completedAt: now } }
    assert.deepEqual(waited({ status: 'PAUSED', completedAt: then }, began), {})
    assert.deepEqual([waited({ status: 'PLANNING' }, began), waited(null, ended), waited({ startedAt: then }, ended)], [{ startedAt: now }, { startedAt: now, completedAt: now }, { completedAt: now }])
    const plays = (entry, progress, dates) => waited(entry, { watched: { progress, totalEpisodes: 12, mediaStatus: 'FINISHED' }, ...dates })
    assert.deepEqual(plays({ status: 'CURRENT', progress: 2, completedAt: then }, 3, { startedAt: now }).startedAt, undefined)
    assert.deepEqual(plays({ status: 'CURRENT', progress: 2 }, 3, { startedAt: then }), { startedAt: then }, 'the day it was watched')
    assert.deepEqual(plays({ status: 'CURRENT', progress: 11, startedAt: then }, 12, { completedAt: now }), { startedAt: then, completedAt: now })
    assert.deepEqual(plays(null, 12, { completedAt: now }), { completedAt: now })
  }

  // A13b. A change by hand sends no date the entry has, and today's only where the account has none; made offline, it is looked at when it is sent
  {
    const syncs = sync.value
    sync.set([])
    const basis = (entry, status, o) => Helper.changeBasis({ id: SHOW, idMal: 52991, mediaListEntry: entry }, status, o)
    const theirs = { year: 2024, month: 1, day: 2 }
    anilistDb.set(SHOW, { ...finishedAni, status: 'CURRENT', progress: 4, repeat: 5, startedAt: theirs, completedAt: null })
    assert.deepEqual((await basis({ status: 'CURRENT', startedAt: finish }, 'CURRENT')).dates, {}, 'an older copy of a date is not put back')
    assert.deepEqual((await basis({ status: 'CURRENT' }, 'CURRENT')).dates, {}, 'the app lacks the date the account has')
    assert.equal((await basis({ status: 'REPEATING', repeat: 1 }, 'COMPLETED', { ask: true })).entry.repeat, 5, 'the rewatches are the account\'s')
    assert.ok((await basis({ status: 'CURRENT' }, 'COMPLETED')).dates.completedAt?.year, 'known to have none')
    failAniEntryRead = true
    const unread = await basis({ status: 'CURRENT' }, 'COMPLETED')
    failAniEntryRead = false
    assert.deepEqual([unread.known, unread.dates.completedAt, !!unread.dates.guessedDates.completedAt.year], [false, undefined, true])
    for (const own of [null, finish]) {
      anilistDb.set(SHOW, { ...finishedAni, status: 'CURRENT', progress: 4, startedAt: theirs, completedAt: own })
      status.set('offline')
      const { dates } = await basis({ status: 'CURRENT', progress: 4 }, 'COMPLETED')
      await Helper.entry(mediaCache.value[SHOW], { id: SHOW, status: 'COMPLETED', episode: 28, ...dates })
      status.set('online')
      assert.ok(await idle(anilistClient))
      const after = anilistDb.get(SHOW)
      assert.deepEqual([after.status, after.startedAt], ['COMPLETED', theirs])
      assert.deepEqual(after.completedAt, own || dates.guessedDates.completedAt)
    }
    // "Rewatch Now" and an episode of it while offline: the account is asked when it is sent, and a rewatch under way elsewhere stays
    for (const [theirEntry, episodes, wanted] of [
      [{ status: 'COMPLETED', progress: 28, repeat: 1 }, [], ['REPEATING', 0, 1]],
      [{ status: 'COMPLETED', progress: 28, repeat: 1 }, [1, 2], ['REPEATING', 2, 1]],
      [{ status: 'REPEATING', progress: 5, repeat: 1 }, [], ['REPEATING', 5, 1]],
      [{ status: 'REPEATING', progress: 5, repeat: 1 }, [1], ['REPEATING', 5, 1]]
    ]) {
      anilistDb.set(SHOW, { ...finishedAni, ...theirEntry })
      const held = { ...mediaCache.value[SHOW], mediaListEntry: { ...finishedAni, status: 'COMPLETED', progress: 28, repeat: 1 } }
      mediaCache.update((medias) => ({ ...medias, [SHOW]: held }))
      status.set('offline')
      await Helper.entry(held, { id: SHOW, idMal: 52991, status: 'REPEATING', episode: 0, watched: { progress: 0 }, isRewatch: true })
      assert.deepEqual([mediaCache.value[SHOW].mediaListEntry.status, mediaCache.value[SHOW].mediaListEntry.progress], ['REPEATING', 0])
      for (const episode of episodes) await Helper.updateEntry({ media: mediaCache.value[SHOW], episode })
      status.set('online')
      assert.ok(await idle(anilistClient))
      const { status: now, progress, repeat } = anilistDb.get(SHOW)
      assert.deepEqual([now, progress, repeat], wanted, `${theirEntry.status}, ${episodes.length} episodes`)
    }
    sync.set(syncs)
  }

  // A14. Taking a completion back takes back the finish date it added, here and on a linked profile; one the profile had itself stays
  const { undoneDates } = await import('../common/modules/providers/listEditor.js')
  const [added, own] = [{ year: 2027, month: 1, day: 1 }, { year: 2020, month: 5, day: 6 }]
  const wasProfiles = profiles.value
  const wasSync = sync.value
  profiles.set([linkedAni])
  sync.set(['anilist:202'])
  for (const [theirs, left] of [[added, null], [own, 2020]]) {
    anilistDb.set(SHOW, { ...anilistDb.get(SHOW), id: 9001, mediaId: SHOW, status: 'COMPLETED', progress: 28, completedAt: added })
    linkedAniDb.set(SHOW, { id: 9100, mediaId: SHOW, status: 'COMPLETED', progress: 28, score: 0, repeat: 0, completedAt: theirs })
    const undo = { id: SHOW, status: 'CURRENT', episode: 27, ...undoneDates({ status: 'CURRENT' }, { completedAt: added }) }
    const undone = await Helper.entry(mediaCache.value[SHOW], undo)
    assert.equal(undone.data.SaveMediaListEntry.completedAt.year, null, 'the date it did not have is gone')
    await Helper.syncLinkedProfiles(mediaCache.value[SHOW], undo, { takenBack: added })
    assert.equal(linkedAniDb.get(SHOW).completedAt.year, left)
  }
  linkedAniDb.delete(SHOW)
  profiles.set(wasProfiles)
  sync.set(wasSync)

  // A15. The entry held is older than the account's: playback goes by the account's, and asks for it only when it is about to write
  sync.set([])
  const entryReads = () => reqLog.filter((r) => r.path === '/anilist' && /mediaList\(mediaId:/.test(r.body)).length
  const saves = () => reqLog.filter((r) => r.path === '/anilist' && r.body.includes('SaveMediaListEntry')).map((r) => JSON.parse(r.body).variables)
  const holds = (entry) => mediaCache.update((c) => ({ ...c, [SHOW]: { ...c[SHOW], mediaListEntry: { id: 9001, status: 'CURRENT', progress: 4, score: 5, scoreRaw: 50, repeat: 0, ...entry } } }))
  const has = (entry) => anilistDb.set(SHOW, { ...finishedAni, status: 'CURRENT', progress: 4, ...entry })
  const plays = (episode) => Helper.updateEntry({ media: { id: SHOW }, episode, failed: false })
  for (const [there, why] of [[{ progress: 6 }, 'further on'], [{ status: 'COMPLETED', progress: 28 }, 'finished']]) {
    has(there)
    holds({})
    const [was, sent] = [{ ...anilistDb.get(SHOW) }, saves().length]
    await plays(5)
    assert.deepEqual([anilistDb.get(SHOW), saves().length], [was, sent], `${why} on another device: not taken back`)
    assert.equal(mediaCache.value[SHOW].mediaListEntry.progress, there.progress, 'and the app knows it now')
  }
  has({ scoreRaw: 90, score: 9, repeat: 3 })
  holds({})
  await plays(5)
  assert.deepEqual([anilistDb.get(SHOW).progress, anilistDb.get(SHOW).scoreRaw, anilistDb.get(SHOW).repeat], [5, 90, 3], 'a rating given elsewhere stays')
  const readsBefore = entryReads()
  await plays(5)
  await plays(3)
  assert.equal(entryReads(), readsBefore, 'nothing to write: nothing is asked')
  // A rewatch counts at its end, by the account's own count; a first watch of the last episode finishes the show.
  has({ status: 'REPEATING', progress: 27, repeat: 2 })
  holds({ status: 'REPEATING', progress: 27, repeat: 0 })
  await plays(28)
  assert.deepEqual([anilistDb.get(SHOW).status, anilistDb.get(SHOW).repeat], ['COMPLETED', 3])
  has({ progress: 27, repeat: 0 })
  holds({ progress: 27 })
  await plays(28)
  assert.deepEqual([anilistDb.get(SHOW).status, anilistDb.get(SHOW).progress, anilistDb.get(SHOW).repeat], ['COMPLETED', 28, 0])
  // Not read is not "not on the list": nothing is written, the viewer is told. Taken off the list elsewhere: put back on it.
  has({ progress: 6 })
  holds({})
  failAniEntryRead = true
  globalThis.__toasts.length = 0
  await plays(5)
  assert.deepEqual([anilistDb.get(SHOW).progress, globalThis.__toasts.some((t) => t.m === 'Your list was not updated')], [6, true])
  failAniEntryRead = false
  anilistDb.delete(SHOW)
  await plays(5)
  assert.deepEqual([anilistDb.get(SHOW).status, anilistDb.get(SHOW).progress], ['CURRENT', 5])

  // A16. An edit made while the whole list is read again stays; one AniList refused is not kept. An edit makes the rest no newer.
  const held = async (run) => {
    let release
    holdLists = new Promise((resolve) => { release = resolve })
    const reading = run()
    await new Promise((r) => setTimeout(r, 150)) // the list was read, its answer is on the way
    return { done: async () => { release(); holdLists = null; await reading; await new Promise((r) => setTimeout(r, 100)) } }
  }
  const shown = async () => [mediaCache.value[SHOW].mediaListEntry?.progress, (await anilistClient.userLists.value).data.MediaListCollection.lists.flatMap((l) => l.entries).find((e) => e.media.id === SHOW)?.media.mediaListEntry.progress]
  for (const refused of [false, true]) {
    has({ progress: 5 })
    holds({ progress: 5 })
    const reading = await held(() => Helper.userLists({ force: true }))
    failNextAniEntry = refused
    await Helper.entry(mediaCache.value[SHOW], { id: SHOW, status: 'CURRENT', episode: 9 })
    await reading.done()
    assert.deepEqual(await shown(), refused ? [5, 5] : [9, 9], refused ? 'a refused edit' : 'a saved edit')
  }
  const listKey = `user_lists:${JSON.stringify({ sort: 'UPDATED_TIME_DESC', id: 101 })}`
  globalThis.__cacheExpiry[listKey] = 12345
  await Helper.entry(mediaCache.value[SHOW], { id: SHOW, status: 'CURRENT', episode: 10 })
  assert.equal(globalThis.__cacheExpiry[listKey], 12345, 'the saved list is asked for again when it was going to be')

  // A17. A show a linked MyAnimeList profile never had is no failure to take it off
  const theirMal = malDb.get(52991)
  malDb.delete(52991)
  const notThere = await Helper.deleteLinkedEntry(malProfile, mediaCache.value[SHOW])
  assert.deepEqual([notThere?.deleted, notThere?.error], [true, undefined])
  malDb.set(52991, theirMal)

  // A18. Saves that got no answer: what this app did itself is never taken for another device's change, and what did not arrive is sent again
  {
    const entry = (change) => Helper.entry(mediaCache.value[SHOW], { id: SHOW, ...change })
    const isSaved = (res) => Boolean(res?.data?.SaveMediaListEntry && !res.errors?.length)
    const later = (ms) => new Promise((r) => setTimeout(r, ms))
    const old = 1_700_000_000
    const begin = (...next) => { has({ progress: 4, updatedAt: old }); holds({ updatedAt: old }); faults.splice(0, Infinity, ...next) }
    begin(null, 'lost')
    const both = await Promise.all([entry({ episode: 5 }), entry({ episode: 6 })])
    assert.deepEqual([both.map(isSaved), anilistDb.get(SHOW).progress], [[true, true], 6], 'the second of two quick saves did not arrive')
    begin('taken')
    const first = entry({ episode: 5 })
    await later(300)
    const second = entry({ status: 'PAUSED' })
    assert.deepEqual([isSaved(await first), isSaved(await second), anilistDb.get(SHOW).progress, anilistDb.get(SHOW).status], [true, true, 5, 'PAUSED'], 'the first one did arrive')
    // The app's copy is older than the account's, which changed before this save and not after it.
    begin('lost')
    has({ progress: 4, updatedAt: old + 500 })
    assert.deepEqual([isSaved(await entry({ episode: 5 })), anilistDb.get(SHOW).progress], [true, 5])
    // Another device did change it meanwhile: its change stays.
    begin('lost')
    const overtaken = entry({ episode: 5 })
    await later(300)
    has({ progress: 9, updatedAt: Math.floor(Date.now() / 1000) + 1 })
    assert.deepEqual([isSaved(await overtaken), anilistDb.get(SHOW).progress], [false, 9])
    // A linked profile, and one whose entry could not be read before.
    const were = profiles.value
    profiles.set([linkedAni])
    sync.set(['anilist:202'])
    const theirs = () => linkedAniDb.set(SHOW, { ...finishedAni, id: 9777, status: 'CURRENT', progress: 2, updatedAt: old })
    for (const go of [() => Helper.syncLinkedProfiles(mediaCache.value[SHOW], { id: SHOW, status: 'PAUSED', episode: 4 }), () => anilistClient.entry({ id: SHOW, status: 'PAUSED', episode: 4, token: LINKED_ANI_TOKEN })]) {
      theirs()
      faults.splice(0, Infinity, 'lost')
      await go()
      assert.deepEqual([linkedAniDb.get(SHOW).status, linkedAniDb.get(SHOW).progress], ['PAUSED', 4])
    }
    // Another device changed the linked profile after it was read and before the save was lost.
    await later(2_100)
    const justNow = Math.floor(Date.now() / 1000)
    faults.splice(0, Infinity, 'lost')
    linkedAniDb.set(SHOW, { ...linkedAniDb.get(SHOW), status: 'COMPLETED', updatedAt: justNow })
    const asked = anilistClient.entry({ id: SHOW, status: 'PAUSED', token: LINKED_ANI_TOKEN }, { heldAt: justNow - 1 })
    assert.deepEqual([isSaved(await asked), linkedAniDb.get(SHOW).status], [false, 'COMPLETED'])
    linkedAniDb.delete(SHOW)
    profiles.set(were)
    sync.set([])

    // A19. An episode whose save fails while the viewer takes the show off the list does not put it back
    begin(503)
    const played = plays(5)
    await later(300)
    assert.equal((await Helper.delete(mediaCache.value[SHOW], { id: 9001, idAni: SHOW }))?.data?.DeleteMediaListEntry?.deleted, true)
    await played
    assert.equal(mediaCache.value[SHOW].mediaListEntry ?? null, null, 'nor on what is shown')
    status.set('offline')
    status.set('online')
    assert.ok(await idle(anilistClient))
    await later(300)
    assert.equal(anilistDb.has(SHOW), false)
    // Nor one whose entry was being read at that moment, and no failure is told: nothing failed.
    begin()
    globalThis.__toasts.length = 0
    const readEntry = anilistClient.listEntry
    anilistClient.listEntry = async (...args) => {
      const read = await readEntry.apply(anilistClient, args)
      anilistClient.listEntry = readEntry
      await later(5)
      assert.equal((await Helper.delete(mediaCache.value[SHOW], { id: 9001, idAni: SHOW }))?.data?.DeleteMediaListEntry?.deleted, true)
      return read
    }
    await plays(5)
    assert.deepEqual([anilistDb.has(SHOW), mediaCache.value[SHOW].mediaListEntry ?? null, globalThis.__toasts.filter((t) => t.type === 'error')], [false, null, []])
    // One that fails for good waits, and is saved later.
    begin(503, 503, 503, 503)
    await plays(5)
    assert.deepEqual([anilistDb.get(SHOW).progress, mediaCache.value[SHOW].mediaListEntry.progress], [4, 5])
    status.set('offline')
    status.set('online')
    assert.ok(await idle(anilistClient))
    assert.equal(anilistDb.get(SHOW).progress, 5)
  }
  sync.set(wasSync)
  console.log('PASS A: AniList full CRUD + Favourite no-double-toggle + Following + Cross-Profile Sync + Offline Queue')

  // B0. What an earlier session left waiting went out at this start, with no drop in the connection
  assert.ok(await waitFor(() => malDb.get(777)?.num_episodes_watched === 3, 3000), 'the waiting MyAnimeList change was sent')
  malDb.delete(777)

  // ---- TEST GROUP B: MyAnimeList REST v2 Full CRUD + Empty-Body DELETE + 401 Refresh + Undefined Guard ----
  malClient.userID = { ...malProfile }
  const malViewer = await malClient.viewer('explicit-mal-token')
  assert.equal(malViewer?.data?.Viewer?.id, 6279862)
  assert.match(malViewer?.data?.Viewer?.picture || '', /kaomoji_mal_white/, 'Default MAL avatar applied when picture empty')

  const malLists = await malClient.getUserLists({ sort: 'list_updated_at' }, true)
  assert.equal(malLists?.data?.MediaList?.length, 1, 'MAL getUserLists loaded real server list')

  // B1. Omitted status must NOT serialize status=undefined or is_rewatching=undefined
  await malClient.entry({ id: 154587, idMal: 52991, episode: 7, score: 8, notes: 'MAL note check' })
  assert.equal(malDb.get(52991).num_episodes_watched, 7)
  assert.equal(malDb.get(52991).comments, 'MAL note check')

  // MyAnimeList cannot clear a date: what is shown stays the date it has
  const keeps = await malClient.entry({ id: 154587, idMal: 52991, status: 'CURRENT', episode: 7, completedAt: { year: null, month: null, day: null }, startedAt: { year: 2019, month: null, day: null } })
  assert.deepEqual([keeps.data.SaveMediaListEntry.completedAt, keeps.data.SaveMediaListEntry.startedAt], [undefined, undefined])

  // Nor is it why a save that arrived, without an answer, would count as refused
  await new Promise((r) => setTimeout(r, 1_100))
  faults.splice(0, Infinity, 'taken')
  const arrived = await malClient.entry({ id: 154587, idMal: 52991, status: 'CURRENT', episode: 8, completedAt: { year: null, month: null, day: null } })
  assert.deepEqual([arrived.refusedBySite, malDb.get(52991).num_episodes_watched, arrived.datesKept], [undefined, 8, ['completedAt']])
  // Two quick saves, the second one lost
  faults.splice(0, Infinity, null, 'lost')
  const quick = await Promise.all([9, 10].map((episode) => malClient.entry({ id: 154587, idMal: 52991, episode })))
  assert.deepEqual([quick.map((res) => res.refusedBySite), malDb.get(52991).num_episodes_watched], [[undefined, undefined], 10])
  await malClient.entry({ id: 154587, idMal: 52991, episode: 7 })

  // B1b. A save that names no dates leaves the ones the app knows
  mediaCache.update((c) => ({ ...c, 154587: { ...c[154587], mediaListEntry: { status: 'CURRENT', progress: 7, startedAt: { year: 2024, month: 1, day: 2 }, notes: 'kept' } } }))
  await malClient.malEntry(mediaCache.value[154587], { id: 154587, status: 'CURRENT', episode: 7, score: 6 })
  assert.deepEqual([mediaCache.value[154587].mediaListEntry.startedAt, mediaCache.value[154587].mediaListEntry.score, mediaCache.value[154587].mediaListEntry.notes], [{ year: 2024, month: 1, day: 2 }, 6, 'kept'])

  // B2. 401 invalid_token triggers POST /v1/oauth2/token refresh_token and retries PUT cleanly
  forceMal401Once = true
  const beforeErrors = printErrors.length
  await malClient.entry({ id: 154587, idMal: 52991, status: 'REPEATING', episode: 9, score: 10, repeat: 1 })
  assert.equal(malRefreshCount, 1, 'MAL 401 triggered automatic OAuth2 token refresh')
  assert.equal(malDb.get(52991).num_episodes_watched, 9, 'MAL retried PUT cleanly after refresh')
  assert.equal(malDb.get(52991).is_rewatching, true)
  assert.equal(malDb.get(52991).num_times_rewatched, 1)

  // B3. MAL DELETE returning HTTP 200 with EMPTY body must succeed with ZERO SyntaxError / Search Failed toast!
  const malDelRes = await malClient.delete({ idMal: 52991 })
  assert.equal(malDelRes?.deleted, true, `MAL empty-body 200 DELETE parsed cleanly: ${JSON.stringify(malDelRes)}`)
  assert.equal(malDb.has(52991), false, 'MAL server deleted entry 52991')
  assert.equal(printErrors.length, beforeErrors, `Zero false "Search Failed" toasts on MAL empty-body DELETE (got ${JSON.stringify(printErrors.slice(beforeErrors))})`)

  // B4. Offline MAL MutationQueue enqueue + automatic replay on reconnect
  status.set('offline')
  await malClient.entry({ id: 154587, idMal: 52991, status: 'CURRENT', episode: 3, score: 8 })
  assert.equal(malDb.has(52991), false, 'Offline MAL entry queued locally, not sent while offline')
  status.set('online')
  await waitFor(() => malDb.get(52991)?.num_episodes_watched === 3, 3000)
  assert.equal(malDb.get(52991)?.num_episodes_watched, 3, 'Queued offline MAL entry replayed automatically on reconnect')

  // B5. The same for a MyAnimeList account: an older held entry takes nothing back, and a list read across an edit does not undo it
  const realAuth = [Helper.isAniAuth, Helper.isMalAuth]
  Helper.isAniAuth = () => null
  Helper.isMalAuth = () => malProfile
  const wasSynced = sync.value
  sync.set([])
  const holdsMal = (entry) => mediaCache.update((c) => ({ ...c, 154587: { ...c[154587], mediaListEntry: { id: 154587, status: 'CURRENT', progress: 3, score: 5, repeat: 0, ...entry } } }))
  malDb.set(52991, { status: 'completed', score: 9, num_episodes_watched: 28, is_rewatching: false, num_times_rewatched: 1, comments: '' })
  holdsMal({})
  await Helper.updateEntry({ media: { id: 154587 }, episode: 4, failed: false })
  assert.deepEqual([malDb.get(52991).status, malDb.get(52991).num_episodes_watched, malDb.get(52991).score], ['completed', 28, 9])
  malDb.set(52991, { status: 'watching', score: 9, num_episodes_watched: 3, is_rewatching: false, num_times_rewatched: 1, comments: '' })
  holdsMal({})
  await Helper.updateEntry({ media: { id: 154587 }, episode: 4, failed: false })
  assert.deepEqual([malDb.get(52991).num_episodes_watched, malDb.get(52991).score, malDb.get(52991).num_times_rewatched], [4, 9, 1])
  let releaseMal
  holdLists = new Promise((resolve) => { releaseMal = resolve })
  const readingMal = malClient.getUserLists({ sort: 'list_updated_at' }, true)
  await new Promise((r) => setTimeout(r, 1500))
  await malClient.malEntry(mediaCache.value[154587], { id: 154587, status: 'CURRENT', episode: 6 })
  releaseMal()
  holdLists = null
  await readingMal
  assert.equal(mediaCache.value[154587].mediaListEntry.progress, 6, 'the edit stays')

  // B6. MyAnimeList failing for good: a save and a removal by hand say so in their answer, as AniList's do. A waiting change stays waiting
  const realTimeout = globalThis.setTimeout
  globalThis.setTimeout = (fn, ms, ...args) => realTimeout(fn, ms / 20, ...args) // the pauses between the tries
  for (const go of [() => Helper.entry(mediaCache.value[154587], { id: 154587, idMal: 52991, status: 'PAUSED', episode: 6 }), () => Helper.delete(mediaCache.value[154587], { idMal: 52991 })]) {
    faults.splice(0, Infinity, 503, 503, 503, 503)
    const failed = await go()
    assert.deepEqual([failed?.data ?? null, failed?.errors?.[0]?.status], [null, 503])
    assert.deepEqual([malDb.get(52991).status, mediaCache.value[154587].mediaListEntry.progress], ['watching', 6])
  }
  status.set('offline')
  await malClient.entry({ id: 154587, idMal: 52991, episode: 7 })
  faults.splice(0, Infinity, 503, 503, 503, 503)
  status.set('online')
  while (faults.length) await new Promise((r) => realTimeout(r, 20))
  await new Promise((r) => realTimeout(r, 300))
  globalThis.setTimeout = realTimeout
  assert.deepEqual([malDb.get(52991).num_episodes_watched, malClient.mutationQueue.hasPending], [6, true])
  for (let i = 0; i < 5 && malClient.mutationQueue.hasPending; i++) { // the round that failed can still be at its last pause
    status.set('offline')
    status.set('online')
    await idle(malClient)
  }
  assert.deepEqual([malDb.get(52991).num_episodes_watched, malClient.mutationQueue.hasPending], [7, false])
  ;[Helper.isAniAuth, Helper.isMalAuth] = realAuth
  sync.set(wasSynced)
  console.log('PASS B: MyAnimeList REST v2 CRUD + Empty-Body DELETE + 401 Auto-Refresh + Undefined Guard + Offline Queue')

  // ---- TEST GROUP C: AniSkip, Online Subtitle Search (.net + Jimaku + gzip), AnimeThemes, MAL Episode HTML, Changelog ----
  const { createChangelogFetcher } = await import(new URL('modules/changelogFetch.js', commonRoot).href)
  const cl = createChangelogFetcher({ url: `${base}/github/releases` })
  const releases = await cl.fetchReleases()
  assert.equal(releases.length, 2)
  assert.equal(releases[0].version, 'v6.9.0')

  const { searchOnlineSubtitles, downloadOnlineSubtitle } = await import(new URL('modules/player/subtitleSearch.js', commonRoot).href)
  const subSearch = await searchOnlineSubtitles({ anilistId: 154587, title: 'Frieren', episode: 1, jimakuApiKey: 'test-key' })
  assert.equal(subSearch.ok, true)
  assert.equal(subSearch.results.length, 2, 'Subtitle search returned both AnimeTosho (.net) and Jimaku results')
  const dlGz = await downloadOnlineSubtitle(subSearch.results.find((r) => r.source === 'AnimeTosho').url)
  assert.equal(dlGz.ok, true)
  assert.match(dlGz.content, /Frieren EN/, 'Gzipped AnimeTosho .ass.gz decompressed cleanly')
  const dlJa = await downloadOnlineSubtitle(subSearch.results.find((r) => r.source === 'Jimaku').url)
  assert.equal(dlJa.ok, true)
  assert.match(dlJa.content, /Frieren JA/)

  const { parseAnimeThemes } = await import(new URL('modules/anime/animeThemes.js', commonRoot).href)
  const parsedThemes = parseAnimeThemes({
    data: {
      findAnimeByExternalSite: [{
        id: 1, slug: 'sousou_no_frieren',
        animethemes: [{
          type: 'OP', sequence: 1, slug: 'OP1',
          song: { title: { romaji: 'Yuusha' }, performances: [{ artist: { name: { main: 'YOASOBI' } } }] },
          animethemeentries: [{ version: 1, episodes: '1-16', videos: { nodes: [{ basename: 'Frieren-OP1-NCBD1080.webm', resolution: 1080, nc: true, source: 'NCBD' }] } }]
        }]
      }]
    }
  })
  assert.equal(parsedThemes.length, 1)
  assert.equal(parsedThemes[0].videoUrl, 'https://v.animethemes.moe/Frieren-OP1-NCBD1080.webm')

  const { parseMalEpisodePage } = await import(new URL('modules/anime/malEpisodePage.js', commonRoot).href)
  const malHtml = `<tr class="episode-list-data"><td class="episode-number nowrap">1</td><td class="episode-title fs12"><a class="fl-l fw-b" href="https://myanimelist.net/anime/1/ep/1">Asteroid Blues</a></td><td class="episode-aired nowrap">Apr 3, 1998</td></tr>`
  const malEps = parseMalEpisodePage(malHtml)
  assert.equal(malEps.data[0].title, 'Asteroid Blues')

  // AniSkip v2 via real Chapters class (common/modules/player/chapters.js)
  const { default: Chapters } = await import(new URL('modules/player/chapters.js', commonRoot).href)
  const ch = new Chapters()
  let latestChapters = []
  const unsubCh = ch.subscribe((v) => { latestChapters = v })
  await ch.load({ media: { media: { idMal: 52991 }, episode: 1 } }, 1440)
  unsubCh()
  assert.ok(latestChapters.some((c) => c.text === 'OP'), `Chapters.load constructed OP chapter from AniSkip: ${JSON.stringify(latestChapters)}`)
  assert.ok(latestChapters.some((c) => c.text === 'ED'), 'Chapters.load constructed ED chapter from AniSkip')
  assert.equal(ch.isChapterSkippable(latestChapters.find((c) => c.text === 'OP')), 'Opening')
  ch.destroy()

  // AniZip air-times & MAL Trailers HTML parser
  const { aniZipAirTimes } = await import(new URL('modules/seasonal/airDates.js', commonRoot).href)
  const zipTimes = aniZipAirTimes({ episodes: { 1: { airDateUtc: '2023-09-29T12:00:00Z' }, 2: { airDate: '2023-10-06' } } })
  assert.equal(zipTimes.length, 2)
  assert.equal(zipTimes[1].dateOnly, true)
  const { parseMalTrailers } = await import(new URL('modules/anime/showVideos.js', commonRoot).href)
  const malTrailers = parseMalTrailers(`<div class="video-block promotional-video"><a class="iframe js-fancybox-video video-list" href="https://www.youtube.com/embed/Iwr1aLEDpe4?enablejsapi=1"><span class="title">PV 1</span></a></div>`)
  assert.ok(malTrailers.some((t) => t.id === 'Iwr1aLEDpe4'), 'MAL Trailers HTML parsed YouTube PV id cleanly')
  console.log('PASS C: Changelog, Subtitle Search (AnimeTosho .net + Jimaku + gzip), AnimeThemes, MAL Scraper/Trailers, AniSkip Chapters, AniZip')

  // ---- TEST GROUP D: Clip Engine Manager Download + SHA-256 Verification + Uninstall ----
  const clipDir = mkdtempSync(join(tmpdir(), 'shiro-clip-e2e-'))
  try {
    const { createClipEngineManager } = await import(pathToFileURL(join(ROOT, 'electron', 'src', 'main', 'mpv', 'clipEngineManager.js')).href)
    const mgr = createClipEngineManager({
      rootDir: clipDir,
      expectedSha256: FAKE_CLIP_SHA256,
      verifyBinaryImpl: () => ({ ok: true }),
      fetchImpl: () => realFetch(`${base}/clip/ffmpeg.gz`)
    })
    const installed = await mgr.install()
    assert.equal(installed.ok, true, `Clip engine installed: ${JSON.stringify(installed)}`)
    assert.equal(mgr.getStatus().installed, true)
    assert.ok(existsSync(mgr.getInstalledBinaryPath()))
    // Bad SHA-256 must be rejected
    const badMgr = createClipEngineManager({
      rootDir: join(clipDir, 'bad'),
      expectedSha256: '0'.repeat(64),
      verifyBinaryImpl: () => ({ ok: true }),
      fetchImpl: () => realFetch(`${base}/clip/ffmpeg.gz`)
    })
    const badRes = await badMgr.install()
    assert.equal(badRes.ok, false, 'Clip engine rejects mismatched SHA-256')
    await mgr.remove()
    assert.equal(mgr.getStatus().installed, false, 'Clip engine uninstalled cleanly from disk')
  } finally {
    rmSync(clipDir, { recursive: true, force: true })
  }
  console.log('PASS D: Clip Engine Manager gzip download + SHA-256 verification + tamper rejection + uninstall')

  // ---- TEST GROUP E: Real Desktop Auto-Updater + Android Updater Core + Discord RPC IPC ----
  const fakeAutoUpdater = new EventEmitter()
  let checkCount = 0
  let downloadCount = 0
  let quitAndInstallArgs = null
  fakeAutoUpdater.checkForUpdates = () => { checkCount++; return Promise.resolve() }
  fakeAutoUpdater.downloadUpdate = () => { downloadCount++; return Promise.resolve() }
  fakeAutoUpdater.quitAndInstall = (...a) => { quitAndInstallArgs = a }
  globalThis.__fakeAutoUpdater = fakeAutoUpdater

  const sentToRenderer = []
  const fakeWin = {
    isDestroyed: () => false,
    close () {},
    webContents: { send: (ch, ...a) => sentToRenderer.push({ ch, a }) }
  }
  const { default: Updater } = await import(pathToFileURL(join(ROOT, 'electron', 'src', 'main', 'updater.js')).href)
  let gateShouldPass = true
  const customGate = {
    downloaded: async () => ({ ok: gateShouldPass }),
    beforeInstall: async () => ({ ok: gateShouldPass })
  }
  const updater = new Updater(fakeWin, () => ({ close () {} }), customGate)
  const checkListener = globalThis.__ipcListeners.get('common:checkForUpdates')
  const setChanListener = globalThis.__ipcListeners.get('common:setUpdateChannel')
  const fakeEvent = { sender: fakeWin.webContents, senderFrame: { parent: null } }

  // E1. Stable channel skips prereleases
  checkListener(fakeEvent, 'stable')
  assert.equal(checkCount, 1)
  fakeAutoUpdater.emit('update-available', { version: '6.9.0-beta.1' })
  assert.equal(downloadCount, 0, 'Stable channel skipped prerelease beta')

  // E2. Nightly channel downloads prerelease, and error resets downloading flag for retry
  setChanListener(fakeEvent, 'nightly')
  assert.equal(checkCount, 2)
  fakeAutoUpdater.emit('update-available', { version: '6.9.0-beta.1' })
  assert.equal(downloadCount, 1, 'Nightly channel started download of beta')
  fakeAutoUpdater.emit('error', new Error('network reset'))
  assert.equal(updater.downloading, false, 'Updater error reset downloading=false so retry works')
  assert.ok(sentToRenderer.some((m) => m.ch === 'common:onUpdateAborted'), 'Updater sent onUpdateAborted on error')

  // E3. Gate refusal emits onUpdateRefused and blocks install; valid download allows install(true) -> quitAndInstall
  gateShouldPass = false
  fakeAutoUpdater.emit('update-available', { version: '6.9.1' })
  fakeAutoUpdater.emit('update-downloaded', { version: '6.9.1' })
  await new Promise((r) => setTimeout(r, 30))
  assert.ok(sentToRenderer.some((m) => m.ch === 'common:onUpdateRefused'), 'Updater refused tampered download via gate')
  assert.equal(updater.hasUpdate, false)

  gateShouldPass = true
  fakeAutoUpdater.emit('update-available', { version: '6.9.2' })
  fakeAutoUpdater.emit('update-downloaded', { version: '6.9.2' })
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(updater.hasUpdate, true)
  assert.equal(await updater.readyToInstall(), true, 'Updater readyToInstall verified gate.beforeInstall')
  assert.equal(updater.install(true), true)
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(quitAndInstallArgs, [true, true], 'Updater invoked quitAndInstall(true, true)')
  updater.destroy()

  // E4. Android Updater Core (GitHub Releases ABI picker + trusted URL check)
  const { isTrustedApkDownloadUrl, selectLatestGithubRelease } = await import(pathToFileURL(join(ROOT, 'capacitor', 'src', 'main', 'updaterCore.js')).href)
  assert.equal(isTrustedApkDownloadUrl('https://github.com/4Lajf/Shiro/releases/download/v6.9.0/Shiro-arm64-v8a.apk'), true)
  assert.equal(isTrustedApkDownloadUrl('https://evil.example.com/Shiro.apk'), false)
  const picked = selectLatestGithubRelease([
    { tag_name: 'v6.9.0', prerelease: false, draft: false, html_url: 'https://github.com/4Lajf/Shiro/releases/tag/v6.9.0', assets: [{ name: 'Shiro-arm64-v8a.apk', browser_download_url: 'https://github.com/4Lajf/Shiro/releases/download/v6.9.0/Shiro-arm64-v8a.apk' }] }
  ], { channel: 'stable', abi: 'arm64-v8a' })
  assert.equal(picked?.version, '6.9.0', 'Android updaterCore selected matching ABI APK from GitHub Releases')

  // E5. Real Discord RPC IPC lifecycle (disabled -> full -> SET_ACTIVITY -> ACTIVITY_JOIN invite -> clearActivity)
  const fakeDiscord = new EventEmitter()
  const rpcCalls = []
  let rpcCleared = 0
  fakeDiscord.isConnected = false
  fakeDiscord.user = null
  fakeDiscord.login = async () => {
    fakeDiscord.isConnected = true
    fakeDiscord.user = { clearActivity: async (pid) => { rpcCleared++; rpcCalls.push({ op: 'clear', pid }) } }
    fakeDiscord.emit('ready')
  }
  fakeDiscord.subscribe = async (ev) => { rpcCalls.push({ op: 'sub', ev }) }
  fakeDiscord.request = async (cmd, data) => { rpcCalls.push({ op: cmd, data }) }
  globalThis.__fakeDiscordClient = fakeDiscord

  const { default: Discord } = await import(pathToFileURL(join(ROOT, 'electron', 'src', 'main', 'discord.js')).href)
  const discord = new Discord(fakeWin)
  globalThis.__ipcListeners.get('electron:setPresence')(fakeEvent, { activity: { details: 'Sousou no Frieren' } })
  assert.equal(rpcCalls.filter((c) => c.op === 'SET_ACTIVITY').length, 0, 'Discord RPC does not send activity while disabled')
  globalThis.__ipcListeners.get('electron:setDiscordRPC')(fakeEvent, 'full')
  await new Promise((r) => setTimeout(r, 20))
  assert.ok(rpcCalls.some((c) => c.op === 'SET_ACTIVITY' && c.data?.activity?.details === 'Sousou no Frieren'), 'Discord RPC sent SET_ACTIVITY after enabling')
  fakeDiscord.emit('ACTIVITY_JOIN', { secret: 'w2g-secret-xyz' })
  assert.ok(sentToRenderer.some((m) => m.ch === 'common:onLobbyInvite' && m.a[0] === 'w2g-secret-xyz'), 'Discord ACTIVITY_JOIN forwarded lobby invite to renderer')
  globalThis.__ipcListeners.get('electron:clearPresence')(fakeEvent)
  assert.equal(rpcCleared, 1, 'Discord clearPresence cleared activity')
  // Discord starts again while the window is hidden: what was taken away stays away, until the page gives it anew.
  const activities = () => rpcCalls.filter((c) => c.op === 'SET_ACTIVITY')
  const before = activities().length
  fakeDiscord.isConnected = false
  fakeDiscord.emit('disconnected')
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(activities().length, before, 'a reconnect shows nothing that was cleared')
  globalThis.__ipcListeners.get('electron:setPresence')(fakeEvent, { activity: { details: 'Played on' } })
  assert.equal(activities().at(-1).data.activity.details, 'Played on', 'the viewer came back: shown again')
  fakeDiscord.isConnected = false
  fakeDiscord.emit('disconnected')
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(activities().length, before + 2, 'and a reconnect then shows it too')
  console.log('PASS E: Real Desktop Auto-Updater + Android UpdaterCore + Discord RPC IPC lifecycle verified')

  console.log('ALL FULL-STACK EXTERNAL SERVICES INTEGRATION TESTS PASSED!')
} finally {
  clearTimeout(watchdog)
  await new Promise((r) => srv.close(r))
}
process.exit(0)
