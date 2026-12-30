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

const watchdog = setTimeout(() => { console.error('external-services-fullstack-selftest: hung'); process.exit(3) }, 120_000)
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const commonRoot = pathToFileURL(join(ROOT, 'common') + '/').href

// ---- 1. Real Local HTTP Loopback Server simulating ALL External APIs ----
const reqLog = []
let failNextAniEntry = false
let failNextAniDelete = false
let forceMal401Once = false
let malRefreshCount = 0
let anilistToggleFavCalls = 0
const anilistDb = new Map([
  [154587, { id: 9001, mediaId: 154587, status: 'PLANNING', progress: 0, score: 0, repeat: 0, notes: '', private: false, customLists: [], updatedAt: 1700000000, startedAt: { year: null, month: null, day: null }, completedAt: { year: null, month: null, day: null } }]
])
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
      return sendJson(200, { data: { MediaListCollection: { lists } } })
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
      return sendJson(200, { data: { ToggleFavourite: { anime: { nodes: [{ id: v.id }] } } } })
    }
    if (/activities\s*\(/.test(q) && /isFollowing:\s*true/.test(q)) {
      return sendJson(200, { data: { Page: { activities: [{ id: 501, status: 'watched episode', progress: '12', createdAt: 1700000200, siteUrl: 'https://anilist.co/activity/501', user: { id: 88, name: 'FriendActivityB', avatar: { medium: 'b.png' } } }] } } })
    }
    if (/isFollowing:\s*true/.test(q) && /mediaList\s*\(/.test(q)) {
      return sendJson(200, { data: { Page: { mediaList: [{ id: 1, status: 'CURRENT', progress: 12, updatedAt: 1700000100, user: { id: 77, name: 'FriendA', avatar: { medium: 'f.png' } } }] } } })
    }
    if (/mediaList\s*\(\s*mediaId:/.test(q)) {
      const e = anilistDb.get(v.id) || null
      return sendJson(200, { data: { Page: { mediaList: e ? [e] : [] } } })
    }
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
      return sendJson(200, { data, paging: {} })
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
        malDb.delete(idMal)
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
globalThis.fetch = (input, init) => {
  let u = String(input)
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

const wStub = `const writable = (v) => { const subs = new Set(); return { get value () { return v }, set value (x) { v = x; for (const f of subs) f(v) }, set (x) { v = x; for (const f of subs) f(v) }, update (fn) { v = fn(v); for (const f of subs) f(v) }, subscribe (fn) { subs.add(fn); fn(v); return () => subs.delete(fn) } } };`
const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/cache.js': stub(`${wStub}
    const storeMap = new Map()
    export const caches = { GENERAL: 'general', USER_LISTS: 'user_lists', QUERY_FOLLOWING: 'following', QUERY_NOTIFICATIONS: 'notif', QUERY_RECOMMENDATIONS: 'recs', QUERY_SEARCH: 'search', QUERY_COMPOUND: 'compound', NOTIFICATIONS: 'notifs' }
    const frieren = { id: 154587, idMal: 52991, episodes: 28, status: 'FINISHED', format: 'TV', isFavourite: false, title: { userPreferred: 'Sousou no Frieren' }, mediaListEntry: { id: 9001, status: 'PLANNING', progress: 0, score: 0, repeat: 0, notes: '' } }
    export const mediaCache = writable({ 154587: frieren })
    export const mapStatus = (s) => ({ CURRENT: 'watching', PLANNING: 'plan_to_watch', COMPLETED: 'completed', PAUSED: 'on_hold', DROPPED: 'dropped', REPEATING: 'watching' }[s] || '')
    export const cache = {
      getEntry: (s, k) => (k === 'settings' ? { offlineSync: true, toasts: ['All'], adult: 'none', aniNotify: 'none' } : (k === 'sync' ? ['myanimelist:6279862'] : [])),
      setEntry () {},
      getMedia: (id) => mediaCache.value[id],
      requestMedia: async (id) => mediaCache.value[id] || frieren,
      updateMedia: (arr) => { for (const m of arr || []) if (m?.id) mediaCache.update((c) => ({ ...c, [m.id]: { ...(c[m.id] || {}), ...m } })) },
      cachedEntry: (s, k) => storeMap.get(s + ':' + k) || null,
      peekEntry: (s, k) => storeMap.get(s + ':' + k) || null,
      cacheEntry: async (s, k, vars, val) => {
        globalThis.__cacheKeysSeen.push(String(k))
        const resolved = await val
        storeMap.set(s + ':' + k, resolved)
        return resolved
      },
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
  '/common/modules/localList/index.js': stub(`export const localClient = { entry: async () => ({}), delete: async () => ({}) }; export const localList = {}; export const hasList = () => true; export const keepsList = () => true`),
  '/common/modules/providers/anilist/latestAirTimes.js': stub(`export const withLatestAirTimes = async (_c, r) => r`),
  '/common/modules/providers/lib/refusedUpdateNotice.js': stub(`export const tellDroppedUpdate = () => {}`),
  '/common/modules/providers/lib/mutationqueue.js': stub(`
    export class MutationQueue {
      isFetchingList = false
      items = []
      get hasPending () { return this.items.length > 0 }
      getProgressBefore () { return null }
      enqueue (type, mediaId, variables, result, _pb, executed = true) { this.items.push({ type, mediaId, variables, result, executed }) }
      async flush (_lists, onExecuted, onPending) {
        const snap = this.items.splice(0)
        for (const m of snap) {
          if (m.executed) await onExecuted(m)
          else await onPending(m)
        }
      }
    }
  `),
  '/common/modules/util.js': stub(`
    export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    export const debounce = (fn) => fn
    export const uniqueStore = (s) => s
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
  const { sync } = await import(new URL('modules/settings.js', commonRoot).href)
  sync.set(['myanimelist:6279862'])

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
  console.log('PASS A: AniList full CRUD + Favourite no-double-toggle + Following + Cross-Profile Sync + Offline Queue')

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
  console.log('PASS E: Real Desktop Auto-Updater + Android UpdaterCore + Discord RPC IPC lifecycle verified')

  console.log('ALL FULL-STACK EXTERNAL SERVICES INTEGRATION TESTS PASSED!')
} finally {
  clearTimeout(watchdog)
  await new Promise((r) => srv.close(r))
}
process.exit(0)
