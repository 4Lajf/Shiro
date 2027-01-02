/**
 * Live integration selftest for the real Remote Companion client (`common/modules/remoteServer/client.js`)
 * against a live loopback Shiro PC Remote Host (`electron/src/main/remoteHost/server.js`).
 *
 * Covers H7:
 *  1. 6-digit pairing via `pairWithRemoteServer` & live `refreshRemoteLibrary`
 *  2. Automatic primary-down -> fallback URL failover (`remoteServerActiveUrl.usingFallback === true`)
 *  3. Offline progress queue (`queueRemoteProgressPush` + `replayOfflineProgressQueue` + `syncRemoteProgress`)
 *  4. Profile & signed-out `localList` sync (`syncRemoteProfile`)
 *  5. Live Cast command & Playback Handoff over `/remote/v1/handoff` & `/remote/v1/cast`
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/remote-client-selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import 'fake-indexeddb/auto'

// Provide minimal DOM event listener stubs expected by navigation.js when imported in Node.
if (typeof globalThis.window === 'object' && globalThis.window) {
  globalThis.window.addEventListener ??= () => {}
  globalThis.window.removeEventListener ??= () => {}
  globalThis.window.dispatchEvent ??= () => true
}
if (typeof globalThis.document === 'undefined') {
  globalThis.document = {
    addEventListener: () => {},
    removeEventListener: () => {},
    visibilityState: 'visible',
    documentElement: { style: { setProperty: () => {} } }
  }
}

// The phone's storage: `globalThis.__phoneFiles` holds the names of the files in it, and without it nothing can be read.
const { registerHooks: registerPhoneHooks } = await import('node:module')
registerPhoneHooks({
  resolve: (specifier, context, next) => specifier === '@capacitor/filesystem'
    ? {
        url: 'data:text/javascript,' + encodeURIComponent(`
          const files = () => { if (!globalThis.__phoneFiles) throw new Error('no storage'); return globalThis.__phoneFiles }
          export const Directory = { Data: 'DATA' }, Encoding = { UTF8: 'utf8' }
          export const Filesystem = {
            mkdir: async () => {},
            readdir: async () => ({ files: [...files()].map((path) => ({ name: path.split('/').pop() })) }),
            stat: async ({ path }) => { if (!files().has(path)) throw new Error('File does not exist') },
            deleteFile: async ({ path }) => { files().delete(path) },
            writeFile: async ({ path }) => { files().add(path) },
            rename: async ({ from, to }) => { if (!files().delete(from)) throw new Error('File does not exist'); files().add(to) },
            getUri: async ({ path }) => ({ uri: 'file:///data/' + path })
          }`),
        shortCircuit: true
      }
    : next(specifier, context)
})

const { cacheReady } = await import('@/modules/cache.js')
await cacheReady()
const { settings } = await import('@/modules/settings.js')
const { localList } = await import('@/modules/localList/index.js')
const {
  pairWithRemoteServer,
  refreshRemoteLibrary,
  wakeRemoteApp,
  sendDownloadToRemote,
  syncRemoteAccounts,
  testRemoteServerConnection,
  wakeRemotePc,
  updateRemoteNetworkTransport,
  remoteServerState,
  remoteLibraryEpisodes,
  remoteServerActiveUrl,
  remoteHostIndexUrl,
  queueRemoteProgressPush,
  flushRemoteProgressPush,
  replayOfflineProgressQueue,
  syncRemoteProgress,
  syncRemoteProfile,
  applyRemoteSyncedProfile,
  markLocalSyncedSettingsBaseline,
  publishPlaybackHandoff,
  sendCastCommand
} = await import('@/modules/remoteServer/client.js')
import { createRemoteHostServer, deriveIndexProxyToken } from '../electron/src/main/remoteHost/server.js'
import { isManagedRemoteIndexUrl } from '../common/modules/extensions/extensionSetup.js'
import {
  isHandoffActive,
  formatHandoffTime,
  formatHandoffDevice,
  handoffEpisodeProgress,
  buildHandoffCard,
  mergeHandoffIntoCatchUp,
  subtitleSaveEpisodeId,
  HANDOFF_EXPIRY_MS
} from '../common/modules/remoteServer/handoffCard.js'

let passed = 0
async function check (name, fn) {
  await fn()
  passed++
  console.log(`  ok - ${name}`)
}

async function freePort () {
  return new Promise((resolve, reject) => {
    const s = http.createServer()
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port
      s.close(() => resolve(p))
    })
    s.on('error', reject)
  })
}

/** After a server stops: Node still holds its closed connections for a moment, and would ask the next one on that port over them. */
const connectionsGone = () => new Promise((resolve) => setTimeout(resolve, 50))

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-remote-client-test-'))
const videoPath = path.join(tmp, '[SubsPlease] Frieren - 01 (1080p).mkv')
fs.writeFileSync(videoPath, Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'))

const port = await freePort()
const deadPort = await freePort()
let lastProgressUpdate = null
let lastProfileUpdate = null

// Mock PC loopback Local Search Index to verify capability-scoped Remote Host proxying
const mockIndexServer = http.createServer((req, res) => {
  const u = new URL(req.url || '/', 'http://127.0.0.1')
  if (req.method === 'GET' && u.pathname === '/health.json') {
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ ok: true, mode: 'shiro-embedded' }))
  }
  if (req.method === 'GET' && u.pathname === '/anime/anilist/154587/1.json') {
    res.writeHead(200, { 'content-type': 'application/json', 'x-local-stale': '0', 'x-local-source': 'seed' })
    return res.end(JSON.stringify({ anilistId: 154587, episode: 1, results: [{ title: '[SubsPlease] Frieren - 01.mkv' }] }))
  }
  if (req.method === 'POST' && u.pathname === '/requests') {
    res.writeHead(202, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ queued: true }))
  }
  res.writeHead(404, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ error: 'not found' }))
})
await new Promise((resolve) => mockIndexServer.listen(0, '127.0.0.1', resolve))
const mockIndexUrl = `http://127.0.0.1:${mockIndexServer.address().port}`

const host = createRemoteHostServer({
  port,
  getLocalIndexUrl: () => mockIndexUrl,
  exposeMode: 'local',
  enableDiscovery: false,
  serverName: 'Test Shiro PC',
  onProgressUpdate: (entries) => { lastProgressUpdate = entries },
  onProfileUpdate: (profile) => { lastProfileUpdate = profile }
})

await host.start()
host.setLibrarySnapshot({
  episodes: [{
    path: videoPath,
    name: path.basename(videoPath),
    size: 36,
    mtime: Date.now(),
    anilistId: 154587,
    episode: 1,
    title: 'Frieren: Beyond Journey\'s End'
  }],
  activeDownloads: []
})
const baseUrl = `http://127.0.0.1:${port}`
const deadUrl = `http://127.0.0.1:${deadPort}`

try {
  await check('pairWithRemoteServer pairs with 6-digit code and populates settings + library stores', async () => {
    const { code } = host.createPairingCode(60_000)
    assert.match(code, /^\d{6}$/)
    const paired = await pairWithRemoteServer(baseUrl, code)
    assert.equal(paired.ok, true, `pairing failed: ${paired.error}`)
    assert.equal(paired.serverName, 'Test Shiro PC')
    assert.ok(settings.value?.remoteServer?.token?.length >= 16, 'pairing stores token in settings')
    assert.equal(settings.value.remoteServer.enabled, true)
    assert.equal(remoteLibraryEpisodes.value.length, 1)
    assert.equal(remoteLibraryEpisodes.value[0].anilistId, 154587)
    assert.equal(remoteServerActiveUrl.value.url, baseUrl)
    assert.equal(remoteServerActiveUrl.value.usingFallback, false)
  })

  await check('primary-down fails over automatically to fallbackUrl and marks usingFallback', async () => {
    const currentToken = settings.value.remoteServer.token
    settings.value = {
      ...settings.value,
      remoteServer: {
        ...settings.value.remoteServer,
        url: deadUrl,
        fallbackUrl: baseUrl,
        token: currentToken
      }
    }
    // Primary port has nothing listening (immediate ECONNREFUSED); client must fall back cleanly.
    const res = await refreshRemoteLibrary({ quiet: true })
    assert.equal(res?.ok, true, 'fallback URL must succeed when primary is unreachable')
    assert.equal(remoteServerActiveUrl.value.url, baseUrl)
    assert.equal(remoteServerActiveUrl.value.usingFallback, true)

    // Restore primary URL for subsequent checks.
    settings.value = {
      ...settings.value,
      remoteServer: {
        ...settings.value.remoteServer,
        url: baseUrl,
        fallbackUrl: ''
      }
    }
  })

  await check('offline progress queue buffers while unreachable and replays cleanly when host returns', async () => {
    const savedToken = settings.value.remoteServer.token
    // Point to dead host while queuing offline progress.
    settings.value = {
      ...settings.value,
      remoteServer: { ...settings.value.remoteServer, url: deadUrl, fallbackUrl: '', token: savedToken }
    }
    queueRemoteProgressPush({
      mediaId: 154587,
      episode: 1,
      currentTime: 420,
      duration: 1440,
      completed: false,
      updatedAt: Date.now()
    })
    const offlineFlush = await flushRemoteProgressPush()
    assert.equal(offlineFlush.ok, false)
    assert.equal(offlineFlush.queuedOffline, 1, 'failed push must persist entry to offline queue')
    // Now restore live host and replay the offline queue.
    settings.value = {
      ...settings.value,
      remoteServer: { ...settings.value.remoteServer, url: baseUrl, fallbackUrl: '', token: savedToken }
    }
    const replay = await replayOfflineProgressQueue()
    assert.equal(replay.ok, true)
    assert.equal(replay.replayed, 1, 'offline queue must replay persisted entry on reconnect')
    const synced = await syncRemoteProgress({ mediaId: 154587 })
    assert.equal(synced.ok, true)
    const serverProgress = await fetch(`${baseUrl}/remote/v1/progress`, {
      headers: { authorization: `Bearer ${savedToken}` }
    }).then((r) => r.json())
    assert.ok(Array.isArray(serverProgress.entries) && serverProgress.entries.length >= 1, 'host must persist replayed progress entry')
    assert.equal(serverProgress.entries[0].mediaId, 154587)
    assert.equal(serverProgress.entries[0].currentTime, 420)
    assert.ok(lastProgressUpdate, 'host onProgressUpdate callback fired')
  })

  await check('syncRemoteProfile keeps shared settings off by default and syncs them when syncSettings: true is enabled', async () => {
    localList.entry({ id: 154587, status: 'CURRENT', episode: 4, score: 90 })
    settings.value = {
      ...settings.value,
      subtitleLanguage: 'eng',
      rssQuality: '1080',
      chineseAnime: 'popular',
      homeSections: [['Continue Watching', 'UPDATED_TIME_DESC', []], ['Popular This Season', 'N/A', ['TV']]],
      presetTheme: 'default-amoled',
      torrentPort: 45123,
      seasonal: { ...(settings.value.seasonal || {}), resolution: '1080', autoGrab: true, downloadPath: 'D:\\LocalOnly', perShow: { '154587': { whenAvailable: [5] } } }
    }
    const pushedDefaultOff = await syncRemoteProfile({ push: true })
    assert.equal(pushedDefaultOff.ok, true)
    assert.ok(lastProfileUpdate, 'host onProfileUpdate callback fired')
    assert.equal(lastProfileUpdate.settings?.rssQuality, undefined, 'syncSettings defaults to off and must not push shared settings before opt-in')
    assert.equal(lastProfileUpdate.localList?.entries?.['154587']?.progress, 4)

    settings.value = {
      ...settings.value,
      remoteServer: { ...settings.value.remoteServer, syncSettings: true }
    }
    const pushed = await syncRemoteProfile({ push: true })
    assert.equal(pushed.ok, true)
    assert.ok(lastProfileUpdate, 'host onProfileUpdate callback fired')
    assert.equal(lastProfileUpdate.settings.subtitleLanguage, 'eng')
    assert.equal(lastProfileUpdate.settings.rssQuality, '1080')
    assert.equal(lastProfileUpdate.settings.chineseAnime, 'popular')
    assert.deepEqual(lastProfileUpdate.settings.homeSections, [['Continue Watching', 'UPDATED_TIME_DESC', []], ['Popular This Season', 'N/A', ['TV']]])
    assert.equal(lastProfileUpdate.settings.presetTheme, 'default-amoled')
    assert.equal(lastProfileUpdate.settings.torrentPort, undefined, 'device-local torrentPort must not be synced')
    assert.equal(lastProfileUpdate.settings.seasonal?.resolution, '1080')
    assert.equal(lastProfileUpdate.settings.seasonal?.autoGrab, undefined, 'device-local autoGrab must not be synced')
    assert.equal(lastProfileUpdate.settings.seasonal?.downloadPath, undefined, 'device-local downloadPath must not be synced')
    assert.equal(lastProfileUpdate.settings.seasonal?.perShow, undefined, 'device-local seasonal.perShow must not be synced or wiped')
    assert.equal(lastProfileUpdate.localList?.entries?.['154587']?.progress, 4)

    settings.value = {
      ...settings.value,
      rssQuality: '720',
      remoteServer: { ...settings.value.remoteServer, syncSettings: false }
    }
    const optedOut = await syncRemoteProfile({ push: true })
    assert.equal(optedOut.ok, true)
    assert.equal(lastProfileUpdate.settings.rssQuality, '1080', 'syncSettings: false must not push local setting changes to host')
    settings.value = {
      ...settings.value,
      rssQuality: '1080',
      remoteServer: { ...settings.value.remoteServer, syncSettings: true }
    }

    // Verify applying a remote host profile updates shared settings while preserving device-local seasonal keys.
    const applied = applyRemoteSyncedProfile({
      updatedAt: Date.now() + 60_000,
      settings: {
        chineseAnime: 'hide',
        adult: 'adult',
        cards: 'full',
        homeSections: [['Continue Watching', 'UPDATED_TIME_DESC', []]],
        seasonal: { resolution: '720', groups: ['SubsPlease'], autoGrab: false, downloadPath: 'Z:\\Ignored' }
      }
    })
    assert.equal(applied, true)
    assert.equal(settings.value.chineseAnime, 'hide')
    assert.equal(settings.value.adult, 'adult')
    assert.equal(settings.value.cards, 'full')
    assert.deepEqual(settings.value.homeSections, [['Continue Watching', 'UPDATED_TIME_DESC', []]])
    assert.equal(settings.value.seasonal.resolution, '720')
    assert.deepEqual(settings.value.seasonal.groups, ['SubsPlease'])
    assert.equal(settings.value.seasonal.autoGrab, true, 'remote profile must not clobber local seasonal.autoGrab')
    assert.equal(settings.value.seasonal.downloadPath, 'D:\\LocalOnly', 'remote profile must not clobber local seasonal.downloadPath')
  })

  await check('publishPlaybackHandoff and live SSE sendCastCommand deliver to connected TV device', async () => {
    const token = settings.value.remoteServer.token
    // Open a real SSE listener acting as a paired Shiro TV so we verify end-to-end event delivery.
    const sseAbort = new AbortController()
    const sseRes = await fetch(`${baseUrl}/remote/v1/events?deviceId=tv-test-1&deviceName=Living+Room+TV&deviceKind=tv`, {
      headers: { authorization: `Bearer ${token}` },
      signal: sseAbort.signal
    })
    assert.equal(sseRes.status, 200)
    const reader = sseRes.body.getReader()
    const decoder = new TextDecoder()
    let sseBuffer = ''
    const pump = (async () => {
      try {
        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          sseBuffer += decoder.decode(value, { stream: true })
        }
      } catch {}
    })()
    const waitForSseMatch = async (regex, timeoutMs = 4000) => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        if (regex.test(sseBuffer)) return sseBuffer
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      return sseBuffer
    }

    try {
      // Wait for initial SSE connected handshake so host knows tv-test-1 is online.
      await waitForSseMatch(/event:\s*connected/i)

      const handoff = await publishPlaybackHandoff({
        mediaId: 154587,
        episode: 1,
        title: 'Frieren',
        currentTime: 300,
        duration: 1440,
        paused: false
      })
      assert.equal(handoff.ok, true)

      const cast = await sendCastCommand({
        command: 'pause',
        payload: {},
        targetDeviceId: 'tv-test-1',
        targetKind: 'tv'
      })
      assert.equal(cast.ok, true, `cast delivery failed: ${cast.error}`)

      const received = await waitForSseMatch(/event:\s*cast[\s\S]*"command"\s*:\s*"pause"/i)
      assert.match(received, /event:\s*cast/i, 'TV SSE stream must receive live cast event')
      assert.match(received, /"command"\s*:\s*"pause"/i, 'TV SSE stream must receive pause command payload')
      assert.match(received, /event:\s*handoff/i, 'TV SSE stream must receive live playback handoff event')
    } finally {
      sseAbort.abort()
      await reader.cancel().catch(() => {})
      await pump
    }
  })

  await check('cellular transport without Wi-Fi marks LAN-only server as away instead of offline/error and blocks LAN WoL', async () => {
    const saved = { ...settings.value.remoteServer }
    try {
      settings.value = {
        ...settings.value,
        remoteServer: {
          ...saved,
          url: 'http://192.168.1.50:8789',
          fallbackUrl: '',
          mac: 'AA:BB:CC:DD:EE:FF',
          wakeUrl: ''
        }
      }
      updateRemoteNetworkTransport({
        known: true,
        connected: true,
        wifi: false,
        ethernet: false,
        cellular: true,
        vpn: false,
        tailscaleConnected: false,
        metered: true
      })

      const testRes = await testRemoteServerConnection()
      assert.equal(testRes.ok, false)
      assert.equal(testRes.away, true)
      assert.equal(remoteServerState.value.status, 'away')
      assert.equal(remoteServerState.value.awayReason, 'cellular_lan_only')

      const libRes = await refreshRemoteLibrary({ quiet: true })
      assert.equal(libRes.ok, false)
      assert.equal(libRes.away, true)
      assert.equal(remoteServerState.value.status, 'away')

      const wakeRes = await wakeRemotePc()
      assert.equal(wakeRes.ok, false)
      assert.equal(wakeRes.away, true)
      assert.match(wakeRes.error, /home Wi-Fi/i)

      // Returning to Wi-Fi with the live loopback host restores connected state immediately.
      settings.value = { ...settings.value, remoteServer: saved }
      updateRemoteNetworkTransport({
        known: true,
        connected: true,
        wifi: true,
        ethernet: false,
        cellular: false,
        vpn: false,
        tailscaleConnected: false,
        metered: false
      })
      const backRes = await refreshRemoteLibrary({ quiet: true })
      assert.equal(backRes.ok, true)
      assert.equal(remoteServerState.value.status, 'connected')
    } finally {
      settings.value = { ...settings.value, remoteServer: saved }
      updateRemoteNetworkTransport({ known: false })
    }
  })

  await check('7. Handoff card helper pins active handoff as #1 Continue Watching element and deduplicates', async () => {
    const now = 1_700_000_000_000
    const handoff = {
      mediaId: 154587,
      episode: 4,
      currentTime: 512,
      duration: 1440,
      paused: true,
      deviceName: 'DESKTOP-PC',
      deviceKind: 'desktop',
      title: 'Frieren',
      updatedAt: now - 10_000
    }
    assert.equal(isHandoffActive(handoff, { configured: true, dismissedAt: 0, now }), true)
    // A subtitle for the TV is saved on the PC only beside what that TV plays from there.
    assert.equal(subtitleSaveEpisodeId({ deviceId: 'tv-a', remoteEpisodeId: 'ep-a' }, 'tv-a', 'ep-here'), 'ep-a')
    assert.equal(subtitleSaveEpisodeId({ deviceId: 'tv-a' }, 'tv-a', 'ep-here'), '', 'the TV plays something the PC does not have')
    assert.equal(subtitleSaveEpisodeId({ deviceId: 'tv-a', remoteEpisodeId: 'ep-a' }, 'tv-b', 'ep-here'), '', 'another TV plays it')
    assert.equal(subtitleSaveEpisodeId(null, 'tv-a', 'ep-here'), 'ep-here')
    assert.equal(isHandoffActive(handoff, { configured: false, dismissedAt: 0, now }), false)
    assert.equal(isHandoffActive(handoff, { configured: true, dismissedAt: handoff.updatedAt, now }), false)
    assert.equal(isHandoffActive(handoff, { configured: true, dismissedAt: 0, now: handoff.updatedAt + HANDOFF_EXPIRY_MS + 1 }), false)
    for (const at of [1440, 1428, 1360]) assert.equal(isHandoffActive({ ...handoff, currentTime: at, duration: 1440 }, { now }), false, 'an episode at its end is not offered')
    assert.equal(isHandoffActive({ ...handoff, currentTime: 1360, duration: 0 }, { now }), true, 'its length is not known')
    assert.equal(formatHandoffTime(512), '8:32')
    assert.equal(formatHandoffTime(3665), '1:01:05')
    assert.equal(formatHandoffDevice({ deviceName: '', deviceKind: 'tv' }), 'TV')
    assert.equal(Math.round(handoffEpisodeProgress(handoff) * 100), 36)

    const existing = [
      { media: { id: 101, title: { userPreferred: 'Other Show' } }, nextEpisode: 2 },
      { media: { id: 154587, title: { userPreferred: 'Sousou no Frieren' }, coverImage: { extraLarge: 'https://img/frieren.jpg' } }, nextEpisode: 3, behind: 5 }
    ]
    const card = buildHandoffCard(handoff, existing[1], null)
    assert.equal(card.media.id, 154587)
    assert.equal(card.nextEpisode, 4)
    assert.equal(card.handoff.deviceName, 'DESKTOP-PC')
    assert.equal(card.handoff.paused, true)

    const merged = mergeHandoffIntoCatchUp(existing, card)
    assert.equal(merged.length, 2)
    assert.equal(merged[0].media.id, 154587)
    assert.equal(Boolean(merged[0].handoff), true)
    assert.equal(merged[1].media.id, 101)

    // Synthetic card when the show is not in catchUpCards
    const synth = buildHandoffCard({ ...handoff, mediaId: 99999, title: 'Movie Night' }, null, null)
    assert.equal(synth.media.id, 99999)
    assert.equal(synth.media.title.userPreferred, 'Movie Night')
    assert.equal(synth.nextEpisode, 4)
    const mergedSynth = mergeHandoffIntoCatchUp(existing, synth)
    assert.equal(mergedSynth.length, 3)
    assert.equal(mergedSynth[0].media.id, 99999)
  })

  await check('8. PC Remote Host exposes capability-scoped Local Index proxy for TV without leaking admin token', async () => {
    const statusRes = await testRemoteServerConnection()
    assert.equal(statusRes.ok, true)
    assert.equal(statusRes.data?.capabilities?.localIndex, true)
    assert.equal(statusRes.data?.localIndex?.available, true)
    const proxyPath = statusRes.data?.localIndex?.proxyPath || ''
    const expectedTok = deriveIndexProxyToken(settings.value.remoteServer.token)
    assert.equal(proxyPath, `/remote/v1/index/${expectedTok}`)
    assert.notEqual(expectedTok, settings.value.remoteServer.token, 'Scoped index token must never equal master admin token')

    const proxyBase = remoteHostIndexUrl.value
    assert.equal(proxyBase, `http://127.0.0.1:${port}${proxyPath}`)
    assert.equal(isManagedRemoteIndexUrl(proxyBase), true)
    assert.equal(isManagedRemoteIndexUrl('https://custom.example.com'), false)
    assert.equal(isManagedRemoteIndexUrl('http://127.0.0.1:8787'), false)

    // Scoped proxy forwards health, episode results (preserving x-local-stale), and POST /requests
    const health = await fetch(`${proxyBase}/health.json`)
    assert.equal(health.status, 200)
    assert.equal((await health.json()).ok, true)

    const epRes = await fetch(`${proxyBase}/anime/anilist/154587/1.json`)
    assert.equal(epRes.status, 200)
    assert.equal(epRes.headers.get('x-local-stale'), '0')
    assert.equal(epRes.headers.get('x-local-source'), 'seed')
    assert.equal((await epRes.json()).results.length, 1)

    const postReq = await fetch(`${proxyBase}/requests`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ anilistId: 154587, episode: 2 })
    })
    assert.equal(postReq.status, 202)

    // Privilege isolation: scoped index token MUST fail on admin endpoints, wrong token -> 401, disallowed path -> 403
    const escalRes = await fetch(`http://127.0.0.1:${port}/remote/v1/library`, {
      headers: { authorization: `Bearer ${expectedTok}` }
    })
    assert.equal(escalRes.status, 401, 'Scoped index token must never authenticate to admin endpoints')

    const badTokRes = await fetch(`http://127.0.0.1:${port}/remote/v1/index/00000000000000000000000000000000/health.json`)
    assert.equal(badTokRes.status, 401)

    const blockedPath = await fetch(`${proxyBase}/secret.json`)
    assert.equal(blockedPath.status, 403)
  })

  await check('9. Standalone anime-release-index server auto-populates remoteHostIndexUrl at root base URL', async () => {
    const standalone = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1')
      if (u.pathname === '/remote/v1/status') {
        res.writeHead(200, { 'content-type': 'application/json' })
        return res.end(JSON.stringify({
          ok: true,
          protocol: 1,
          serverKind: 'anime-release-index',
          serverName: 'Home NAS Index',
          capabilities: { download: true, stream: true }
        }))
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
    })
    await new Promise((r) => standalone.listen(0, '127.0.0.1', r))
    const saPort = standalone.address().port
    const saBase = `http://127.0.0.1:${saPort}`
    const saved = { ...settings.value.remoteServer }
    try {
      settings.value = {
        ...settings.value,
        remoteServer: {
          ...saved,
          mode: 'custom',
          url: saBase,
          fallbackUrl: '',
          serverKind: 'anime-release-index',
          serverName: 'Home NAS Index',
          token: 'sa-token'
        }
      }
      const res = await testRemoteServerConnection()
      assert.equal(res.ok, true)
      assert.equal(remoteHostIndexUrl.value, saBase, 'Standalone anime-release-index server must wire root base URL automatically')
    } finally {
      settings.value = { ...settings.value, remoteServer: saved }
      await testRemoteServerConnection().catch(() => {})
      try { standalone.close() } catch {}
    }
  })

  await check('10. Worker LAN index fetch allowlist & .localhost bridge permit only configured index search endpoints and block SSRF', async () => {
    const { isAllowedExtensionIndexRequest, toWorkerBridgedIndexUrl, resolveWorkerBridgedIndexUrl, WORKER_INDEX_BRIDGE_ORIGIN } = await import('@/modules/extensions/extensionSetup.js')
    const pcProxy = 'http://192.168.1.15:8789/remote/v1/index/0123456789abcdef0123456789abcdef'
    const standalone = 'http://192.168.1.50:8787'

    // Bridge URL mapping for Release Matcher 1.2.69 compatibility
    assert.equal(toWorkerBridgedIndexUrl(pcProxy), WORKER_INDEX_BRIDGE_ORIGIN)
    assert.equal(toWorkerBridgedIndexUrl(standalone), WORKER_INDEX_BRIDGE_ORIGIN)
    assert.equal(toWorkerBridgedIndexUrl('http://127.0.0.1:8787'), 'http://127.0.0.1:8787')
    assert.equal(toWorkerBridgedIndexUrl('https://index.example.com'), 'https://index.example.com')

    assert.equal(
      resolveWorkerBridgedIndexUrl(`${WORKER_INDEX_BRIDGE_ORIGIN}/anime/anilist/1/6.rank.json?cachedOnly=1`, [pcProxy], 'GET'),
      `${pcProxy}/anime/anilist/1/6.rank.json?cachedOnly=1`
    )
    assert.equal(
      resolveWorkerBridgedIndexUrl(`${WORKER_INDEX_BRIDGE_ORIGIN}/anime/anilist/154587/1.rank.json`, [standalone], 'GET'),
      `${standalone}/anime/anilist/154587/1.rank.json`
    )
    // Custom standalone server listed before paired PC proxy must win rather than being hijacked by PC proxy
    assert.equal(
      resolveWorkerBridgedIndexUrl(`${WORKER_INDEX_BRIDGE_ORIGIN}/anime/anilist/154587/1.rank.json`, [standalone, pcProxy], 'GET'),
      `${standalone}/anime/anilist/154587/1.rank.json`
    )
    assert.equal(resolveWorkerBridgedIndexUrl(`${WORKER_INDEX_BRIDGE_ORIGIN}/remote/v1/library`, [pcProxy], 'GET'), null)
    assert.equal(resolveWorkerBridgedIndexUrl(`${WORKER_INDEX_BRIDGE_ORIGIN}/../../../remote/v1/library`, [pcProxy], 'GET'), null)

    // Allowed PC proxy search endpoints
    assert.equal(isAllowedExtensionIndexRequest(`${pcProxy}/health.json`, [pcProxy], 'GET'), true)
    assert.equal(isAllowedExtensionIndexRequest(`${pcProxy}/site.json`, [pcProxy], 'GET'), true)
    assert.equal(isAllowedExtensionIndexRequest(`${pcProxy}/anime/anilist/1/6.rank.json?refresh=1`, [pcProxy], 'GET'), true)
    assert.equal(isAllowedExtensionIndexRequest(`${pcProxy}/requests`, [pcProxy], 'POST'), true)

    // Allowed standalone anime-release-index endpoints
    assert.equal(isAllowedExtensionIndexRequest(`${standalone}/anime/anilist/154587/1.rank.json`, [standalone], 'GET'), true)
    assert.equal(isAllowedExtensionIndexRequest(`${standalone}/requests`, [standalone], 'POST'), true)

    // Blocked SSRF / privilege-escalation / traversal / non-search requests
    assert.equal(isAllowedExtensionIndexRequest('http://192.168.1.15:8789/remote/v1/library', [pcProxy], 'GET'), false)
    assert.equal(isAllowedExtensionIndexRequest(`${pcProxy}/../../../remote/v1/library`, [pcProxy], 'GET'), false)
    assert.equal(isAllowedExtensionIndexRequest(`${pcProxy}/%2e%2e/library`, [pcProxy], 'GET'), false)
    assert.equal(isAllowedExtensionIndexRequest('http://192.168.1.15:8789/remote/v1/index/ffffffffffffffffffffffffffffffff/health.json', [pcProxy], 'GET'), false)
    assert.equal(isAllowedExtensionIndexRequest('http://192.168.1.1/admin', [pcProxy, standalone], 'GET'), false)
    assert.equal(isAllowedExtensionIndexRequest(`${standalone}/remote/v1/library`, [standalone], 'GET'), false)
    assert.equal(isAllowedExtensionIndexRequest(`${pcProxy}/anime/anilist/1/6.rank.json`, [pcProxy], 'DELETE'), false)
    assert.equal(isAllowedExtensionIndexRequest('http://user:pass@192.168.1.15:8789/remote/v1/index/0123456789abcdef0123456789abcdef/health.json', [pcProxy], 'GET'), false)
  })

  await check('a PC that is still starting is waited for, and its library is not taken for empty', async () => {
    const before = settings.value
    const received = []
    const slowPort = await freePort()
    // The same PC before its Shiro was restarted: this is what is known of it.
    const earlier = createRemoteHostServer({ port: slowPort, exposeMode: 'local', enableDiscovery: false, serverName: 'Slow PC', token: 'tok-slow-client' })
    const slow = createRemoteHostServer({
      port: slowPort,
      exposeMode: 'local',
      enableDiscovery: false,
      serverName: 'Slow PC',
      token: 'tok-slow-client',
      waitsForPage: true,
      libraryWaitMs: 50,
      onDownloadRequest: async (payload) => { received.push(payload); return { ok: true, status: 'queued' } }
    })
    try {
      await earlier.start()
      earlier.setLibrarySnapshot({ episodes: [{ path: videoPath, size: 36, mtime: 1, anilistId: 6, episode: 3 }] })
      settings.value = { ...before, remoteServer: { ...before.remoteServer, enabled: true, mode: 'pc', url: `http://127.0.0.1:${slowPort}`, fallbackUrl: '', token: 'tok-slow-client' } }
      await refreshRemoteLibrary({ quiet: true, force: true })
      await earlier.stop()
      await connectionsGone()
      await slow.start()
      const known = remoteLibraryEpisodes.value
      assert.deepEqual(known.map((e) => e.anilistId), [6])
      const early = await refreshRemoteLibrary({ quiet: true, force: true })
      assert.equal(early.starting, true)
      assert.deepEqual(remoteLibraryEpisodes.value, known, 'what was known stays')
      assert.equal(remoteServerState.value.status, 'checking')

      let isTested = false
      const test = testRemoteServerConnection().then((res) => { isTested = true; return res })
      await new Promise((resolve) => setTimeout(resolve, 300))
      assert.equal(isTested, false)
      assert.equal(remoteServerState.value.status, 'checking')
      slow.setLibrarySnapshot({ episodes: [{ path: videoPath, size: 36, mtime: 1, anilistId: 7, episode: 4 }] })
      assert.equal((await test).ok, true)
      assert.equal(remoteServerState.value.status, 'connected')
      await refreshRemoteLibrary({ quiet: true, force: true })
      assert.deepEqual(remoteLibraryEpisodes.value.map((e) => e.anilistId), [7])
      assert.equal((await sendDownloadToRemote({ anilistId: 7, episode: 5 }, { quiet: true })).ok, true)
      assert.equal(received.length, 1)
    } finally {
      settings.value = before
      await slow.stop()
      await refreshRemoteLibrary({ quiet: true, force: true })
    }
  })

  await check('waking: Shiro on the PC counts as started only when it has its library; an older one as soon as it runs', async () => {
    const before = settings.value
    let states = []
    const libraryAskedAt = []
    const pc = http.createServer((req, res) => {
      const route = new URL(req.url, 'http://127.0.0.1').pathname.split('/').pop()
      if (route === 'library') libraryAskedAt.push(states[0])
      const body = route === 'status' ? { ok: true, serverName: 'PC', appState: states.length > 1 ? states.shift() : states[0] } : { ok: true, episodes: [], activeDownloads: [] }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    })
    await new Promise((resolve) => pc.listen(0, '127.0.0.1', resolve))
    try {
      settings.value = { ...before, remoteServer: { ...before.remoteServer, enabled: true, mode: 'pc', url: `http://127.0.0.1:${pc.address().port}`, fallbackUrl: '', token: 'tok-wake' } }
      states = ['standby', 'starting', 'starting', 'starting', 'starting', 'starting', 'running']
      assert.equal((await wakeRemoteApp({ quiet: true })).connected, true)
      assert.deepEqual([...new Set(libraryAskedAt)], ['running'], 'its library is asked for only then')
      states = ['running']
      assert.equal((await wakeRemoteApp({ quiet: true })).connected, true)
    } finally {
      settings.value = before
      pc.closeAllConnections()
      pc.close()
      await testRemoteServerConnection()
      await refreshRemoteLibrary({ quiet: true, force: true })
    }
  })

  await check('Shiro opened on the PC by hand while a device still takes it for closed: a download is sent, also to an older one', async () => {
    const before = settings.value
    for (const isOlder of [false, true]) {
      const received = []
      const pcPort = await freePort()
      const pc = createRemoteHostServer({ port: pcPort, exposeMode: 'local', enableDiscovery: false, serverName: 'PC', token: 'tok-opened', onDownloadRequest: async (payload) => { received.push(payload); return { ok: true, status: 'queued' } } })
      const realFetch = globalThis.fetch
      try {
        await pc.start()
        if (isOlder) globalThis.fetch = (url, opts) => realFetch(String(url).replace('/wake-app', '/unknown'), opts)
        settings.value = { ...before, remoteServer: { ...before.remoteServer, enabled: true, mode: 'pc', url: `http://127.0.0.1:${pcPort}`, fallbackUrl: '', token: 'tok-opened' } }
        remoteServerState.update((s) => ({ ...s, status: 'standby' }))
        assert.deepEqual(await sendDownloadToRemote({ anilistId: 7, episode: 5 }, { quiet: true }).then((res) => [res.ok, res.error]), [true, undefined], `older: ${isOlder}`)
        assert.equal(received.length, 1)
      } finally {
        globalThis.fetch = realFetch
        settings.value = before
        await pc.stop()
      }
    }
    await testRemoteServerConnection()
    await refreshRemoteLibrary({ quiet: true, force: true })
  })

  await check('accounts asked for while the PC starts: its "still starting" is waited for, not taken for an unreachable PC', async () => {
    const before = settings.value
    const slowPort = await freePort()
    const slow = createRemoteHostServer({ port: slowPort, exposeMode: 'local', enableDiscovery: false, serverName: 'Slow PC', token: 'tok-accounts', waitsForPage: true })
    try {
      await slow.start()
      settings.value = { ...before, remoteServer: { ...before.remoteServer, enabled: true, mode: 'pc', url: `http://127.0.0.1:${slowPort}`, fallbackUrl: '', token: 'tok-accounts' } }
      const res = await syncRemoteAccounts()
      assert.equal(res.ok, false)
      assert.match(res.error, /still starting/)
    } finally {
      settings.value = before
      await slow.stop()
      await testRemoteServerConnection()
      await refreshRemoteLibrary({ quiet: true, force: true })
    }
  })

  await check('a show that could not be looked up: its episodes stay, and the library is not taken for whole', async () => {
    const { registerHooks } = await import('node:module')
    const hooks = registerHooks({ resolve: (specifier, context, next) => specifier.endsWith('/anime/animeresolver.js') ? { url: 'data:text/javascript,export default {}', shortCircuit: true } : next(specifier, context) })
    const { default: AnimeResolver } = await import('@/modules/anime/animeresolver.js')
    const { status } = await import('@/modules/networking.js')
    const before = settings.value
    const realStatus = status.value
    let files = ['Known - 01.mkv', 'Other - 02.mkv', 'Home video - 03.mkv', '04.mkv']
    const nas = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(files.map((name) => `<a href="${encodeURIComponent(name)}">${name}</a>`).join(''))
    })
    await new Promise((resolve) => nas.listen(0, '127.0.0.1', resolve))
    let isAnswered = true
    const asked = []
    AnimeResolver.resolveFileAnime = async (name) => {
      asked.push(name)
      if (name === '04.mkv') throw new TypeError("Cannot read properties of undefined (reading 'replace')") // no title in the name
      if (!isAnswered) { AnimeResolver.lookupsUnanswered = (AnimeResolver.lookupsUnanswered || 0) + 1; return [{ failed: true }] }
      const id = { Known: 1, Other: 2, New: 5 }[name.split(' - ')[0]]
      return [id ? { media: { id }, episode: Number(name.match(/(\d+)\.mkv$/)[1]) } : { failed: true }]
    }
    const load = async () => {
      const res = await refreshRemoteLibrary({ quiet: true, force: true })
      return [res.ok, remoteLibraryEpisodes.value.map((e) => e.anilistId).sort()]
    }
    try {
      status.value = 'online'
      settings.value = { ...before, remoteServer: { ...before.remoteServer, enabled: true, mode: 'http-index', url: `http://127.0.0.1:${nas.address().port}/anime`, fallbackUrl: '', token: '' } }
      assert.deepEqual(await load(), [true, [1, 2]], 'files of no show are left out of a whole library')
      isAnswered = false
      files = [...files, 'New - 05.mkv']
      assert.deepEqual(await load(), [false, [1, 2]], 'the new file got no answer')
      isAnswered = true
      assert.deepEqual(await load(), [true, [1, 2, 5]])
      asked.length = 0
      await load()
      assert.ok(!asked.some((name) => /Known|Other|New/.test(name)), 'an answer is remembered')
      // What the app finds by itself while AniList is down is a guess: shown, and looked up again afterwards.
      AnimeResolver.resolveFileAnime = async (name) => [name.startsWith('Guess') ? { media: { id: status.value === 'online' ? 9 : 8 }, episode: 6 } : { failed: true }]
      files = ['Guess - 06.mkv']
      status.value = 'offline'
      assert.deepEqual(await load(), [true, [8]])
      status.value = 'online'
      assert.deepEqual(await load(), [true, [9]])
    } finally {
      hooks.deregister()
      status.value = realStatus
      settings.value = before
      nas.closeAllConnections()
      nas.close()
      await testRemoteServerConnection()
      await refreshRemoteLibrary({ quiet: true, force: true })
    }
  })

  await check('a list of groups cut by a PC with an older Shiro does not replace the whole one', async () => {
    const before = settings.value
    const names = (n) => Array.from({ length: n }, (_, i) => `Group ${i}`)
    const take = (local, incoming) => {
      settings.value = { ...before, remoteServer: { ...before.remoteServer, syncSettings: true }, seasonal: { ...before.seasonal, blacklistGroups: local } }
      applyRemoteSyncedProfile({ updatedAt: Date.now() + 1e6, settings: { seasonal: { blacklistGroups: incoming, resolution: '720' } } }, { forceApplySettings: true })
      assert.equal(settings.value.seasonal.resolution, '720', 'the other settings are taken')
      return settings.value.seasonal.blacklistGroups.length
    }
    try {
      assert.equal(take(names(150), names(100)), 150)
      assert.equal(take(names(1500), names(300)), 1500, 'one too long to sync stays as well')
      assert.equal(take(names(150), names(149)), 149, 'a group taken off elsewhere is taken off here')
      assert.equal(take(names(3), names(400)), 400)
    } finally {
      settings.value = before
    }
  })

  await check('a library still being read from a server that was turned off or replaced is not shown', async () => {
    const before = settings.value
    let answer = null
    let asked = null
    const nas = http.createServer(async (req, res) => {
      const isAnswered = new Promise((resolve) => { answer = resolve })
      asked()
      await isAnswered
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<a href="a.mkv">a.mkv</a>')
    })
    await new Promise((resolve) => nas.listen(0, '127.0.0.1', resolve))
    const start = async () => {
      const isAsked = new Promise((resolve) => { asked = resolve })
      settings.value = { ...before, remoteServer: { ...before.remoteServer, enabled: true, mode: 'http-index', url: `http://127.0.0.1:${nas.address().port}`, fallbackUrl: '', token: '' } }
      const reading = refreshRemoteLibrary({ quiet: true })
      await isAsked
      return { reading } // in an object: an async function would wait for the reading itself
    }
    try {
      const off = await start()
      settings.value = { ...settings.value, remoteServer: { ...settings.value.remoteServer, enabled: false } }
      remoteLibraryEpisodes.set([])
      remoteServerState.update((s) => ({ ...s, status: 'idle' }))
      answer()
      assert.equal((await off.reading).ok, false)
      assert.deepEqual(remoteLibraryEpisodes.value, [])
      assert.equal(remoteServerState.value.status, 'idle', 'a server turned off is not shown as connected')

      answer = null
      const replaced = await start()
      settings.value = before
      // The new server is asked at once, not after the old one is done.
      assert.equal((await testRemoteServerConnection()).ok, true)
      assert.equal((await refreshRemoteLibrary({ quiet: true })).ok, true)
      const shown = remoteLibraryEpisodes.value
      assert.ok(shown.length)
      answer()
      await replaced.reading
      assert.deepEqual(remoteLibraryEpisodes.value, shown)
      assert.equal(remoteServerState.value.serverKind, 'shiro-pc')
      assert.equal(remoteServerState.value.capabilities.events, true, 'what the PC can do is not replaced by what the old server could')
    } finally {
      answer?.()
      settings.value = before
      nas.closeAllConnections()
      nas.close()
    }
  })

  await check('the library of another server is taken over although its last change is older; its preferences are not', async () => {
    const { cache, caches } = await import('@/modules/cache.js')
    const before = settings.value
    const now = Date.now()
    const entry = (id, progress, updatedAt) => ({ [id]: { id, mediaId: id, status: 'CURRENT', progress, repeat: 0, score: 0, updatedAt } })
    const profile = (ids, updatedAt, rssQuality) => ({ updatedAt, settings: { rssQuality }, localList: { entries: ids, deleted: {} } })
    const sec = Math.floor(now / 1000)
    const use = (url) => { settings.value = { ...settings.value, remoteServer: { ...settings.value.remoteServer, url, syncSettings: true } } }
    const forget = () => { cache.setEntry(caches.GENERAL, 'remoteProfileSync', undefined); cache.setEntry(caches.GENERAL, 'remoteSyncedSettingsJson', '') }
    try {
      forget()
      cache.setEntry(caches.GENERAL, 'remoteProfileSyncedAt', 0)
      use('http://server-a.test')
      settings.value = { ...settings.value, rssQuality: '720' }
      markLocalSyncedSettingsBaseline()
      assert.equal(applyRemoteSyncedProfile(profile(entry(801, 5, sec), now, '1080')), true)
      use('http://server-b.test')
      applyRemoteSyncedProfile(profile({ ...entry(801, 2, sec - 90_000), ...entry(802, 7, sec - 90_000) }, now - 86_400_000, '480'))
      assert.equal(localList.get(802)?.progress, 7, 'a show only the other server has arrives')
      assert.equal(localList.get(801)?.progress, 5, 'what is newer here stays')
      assert.equal(settings.value.rssQuality, '1080', 'older preferences do not replace newer ones')
      // Back on the first server its older profile is not applied a second time.
      use('http://server-a.test')
      assert.equal(applyRemoteSyncedProfile(profile(entry(803, 1, sec), now, '480')), false)
      assert.equal(localList.get(803), null)

      // An install that has only the one time of before.
      forget()
      cache.setEntry(caches.GENERAL, 'remoteProfileSyncedAt', now)
      applyRemoteSyncedProfile(profile({ ...entry(801, 1, sec - 90_000), ...entry(804, 3, sec - 90_000) }, now - 1000, '480'))
      assert.equal(localList.get(801)?.progress, 5)
      assert.equal(localList.get(804)?.progress, 3)
      assert.equal(settings.value.rssQuality, '1080')
    } finally {
      settings.value = before
    }
  })

  await check('the answer to a push is taken over: what the pull before it missed arrives', async () => {
    const before = settings.value
    const sec = Math.floor(Date.now() / 1000)
    const pc = http.createServer((req, res) => {
      const isPush = req.method === 'POST'
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(isPush
        ? { ok: true, applied: true, profile: { updatedAt: Date.now(), settings: {}, localList: { entries: { 805: { id: 805, mediaId: 805, status: 'CURRENT', progress: 9, updatedAt: sec } }, deleted: {} } } }
        : { ok: true, profile: { updatedAt: 0, settings: {} } }))
    })
    await new Promise((resolve) => pc.listen(0, '127.0.0.1', resolve))
    try {
      settings.value = { ...before, remoteServer: { ...before.remoteServer, enabled: true, mode: 'pc', url: `http://127.0.0.1:${pc.address().port}`, fallbackUrl: '', token: 'tok-push' } }
      assert.equal((await syncRemoteProfile({ push: true })).ok, true)
      assert.equal(localList.get(805)?.progress, 9)
    } finally {
      settings.value = before
      pc.closeAllConnections()
      pc.close()
    }
  })

  await check('copies saved on the phone under a server\'s bare item number stay with the server they came from', async () => {
    const { SUPPORTS } = await import('@/modules/support.js')
    const { cache, caches } = await import('@/modules/cache.js')
    const { adoptOfflineEpisodes, getOfflineEpisodeById, getOfflineEpisode, offlineEpisodes } = await import('@/modules/remoteServer/offlineCache.js')
    const real = { isAndroid: SUPPORTS.isAndroid, isTV: SUPPORTS.isTV }
    const saved = (id, more = {}) => ({ id, anilistId: 1, episode: 2, name: 'Show A - 02.mkv', size: 500, relPath: `ShiroOffline/${id}.mkv`, localPath: `/data/${id}.mkv`, savedAt: 1, ...more })
    const onA = { id: 'px_aaaaaaaaaaaaaaaa_1234', anilistId: 1, episode: 2, name: 'Show A - 02.mkv', size: 500 }
    const onB = { id: 'px_bbbbbbbbbbbbbbbb_1234', anilistId: 7, episode: 9, name: 'Show B - 09.mkv', size: 900 }
    try {
      Object.assign(SUPPORTS, { isAndroid: true, isTV: false })
      const jellyfin = saved('jf_abc', { anilistId: 3 })
      cache.setEntry(caches.GENERAL, 'offlineRemoteEpisodes', { px_1234: saved('px_1234'), jf_abc: jellyfin })
      offlineEpisodes.set({ px_1234: saved('px_1234'), jf_abc: jellyfin })
      await adoptOfflineEpisodes([onB])
      assert.equal(getOfflineEpisodeById(onB.id), null, 'another server\'s item 1234 is not this copy')
      assert.equal(getOfflineEpisode(1, 2)?.localPath, '/data/px_1234.mkv', 'the copy is still found by its show')
      assert.equal(await adoptOfflineEpisodes([onA]), 1)
      assert.equal(getOfflineEpisodeById(onA.id)?.localPath, '/data/px_1234.mkv', 'its own server finds it by the new ID, in the file it has')
      assert.equal(getOfflineEpisodeById(onA.id).relPath, 'ShiroOffline/px_1234.mkv')
      assert.equal(Object.keys(cache.getEntry(caches.GENERAL, 'offlineRemoteEpisodes')).length, 2, 'no copy is lost')
      // The same server at a new address.
      const moved = { ...onA, id: 'px_cccccccccccccccc_1234' }
      assert.equal(await adoptOfflineEpisodes([moved]), 1)
      assert.equal(getOfflineEpisodeById(moved.id)?.localPath, '/data/px_1234.mkv')
      assert.deepEqual(getOfflineEpisodeById('jf_abc'), jellyfin)
    } finally {
      Object.assign(SUPPORTS, real)
      cache.setEntry(caches.GENERAL, 'offlineRemoteEpisodes', {})
      offlineEpisodes.set({})
    }
  })

  await check('"Continue here" plays an episode the server does not have; an imported font is kept by its family', async () => {
    const { registerHooks } = await import('node:module')
    const played = []
    globalThis.__playAnime = (media, episode) => { played.push([media.id, episode]) }
    const media = { id: 4242, duration: 24, title: { userPreferred: 'Not on the server' } }
    globalThis.__handoffMedia = media
    const module = (code) => 'data:text/javascript,' + encodeURIComponent(code)
    const standIns = [
      [/^svelte-sonner$/, module('export const toast = Object.assign(() => {}, { success () {}, info () {}, message () {}, warning () {}, error: (title) => { globalThis.__castTold?.push(title) } })')],
      [/remoteServer\/hostBridge\.js$|^\.\/hostBridge\.js$/, module('const s = { value: null, subscribe: (fn) => { fn(null); return () => {} } }; export const remoteHostStatus = s')],
      [/TorrentModal\.svelte$/, module('export const playAnime = (...args) => globalThis.__playAnime(...args)')],
      [/providers\/anilist\/anilist\.js$/, module('export const anilistClient = { searchIDSingle: async () => ({ data: { Media: globalThis.__handoffMedia } }) }')]
    ]
    const hooks = registerHooks({
      resolve: (specifier, context, next) => {
        const found = standIns.find(([rx]) => rx.test(specifier))
        return found ? { url: found[1], shortCircuit: true } : next(specifier, context)
      }
    })
    const before = settings.value
    try {
      const { resumeFromRemoteHandoff } = await import('@/modules/remoteServer/tvCast.js')
      const { getAnimeProgress } = await import('@/modules/anime/animeprogress.js')
      const handoff = (episode, currentTime, updatedAt) => ({ mediaId: 4242, episode, currentTime, duration: 1440, updatedAt })
      assert.equal((await resumeFromRemoteHandoff(handoff(3, 600, Date.now()))).ok, true)
      assert.deepEqual(played, [[4242, 3]])
      assert.equal(getAnimeProgress({ mediaId: 4242, episode: 3 })?.currentTime, 600, 'from where the other device was')
      // Watched further here since then: that place stays.
      assert.equal((await resumeFromRemoteHandoff(handoff(3, 60, Date.now() - 60_000))).ok, true)
      assert.equal(getAnimeProgress({ mediaId: 4242, episode: 3 }).currentTime, 600)
      // Ended on the other device: what is known here of it stays finished, and no place to go on from is made up.
      const { setAnimeProgress } = await import('@/modules/anime/animeprogress.js')
      const isFinished = ({ currentTime, safeduration }) => safeduration - currentTime <= 15
      setAnimeProgress({ mediaId: 4242, episode: 5, currentTime: 1420, safeduration: 1420 })
      assert.equal((await resumeFromRemoteHandoff({ ...handoff(5, 1420, Date.now() + 1000), duration: 1420 })).ok, true)
      assert.equal(isFinished(getAnimeProgress({ mediaId: 4242, episode: 5 })), true)
      assert.equal((await resumeFromRemoteHandoff({ ...handoff(6, 1420, Date.now() + 1000), duration: 1420 })).ok, true)
      assert.equal(getAnimeProgress({ mediaId: 4242, episode: 6 }), undefined)
      assert.equal((await resumeFromRemoteHandoff({ ...handoff(7, 1350, Date.now() + 1000), duration: 1420 })).ok, true)
      assert.equal(getAnimeProgress({ mediaId: 4242, episode: 7 }).safeduration, 1420, 'the length it has')
      played.length = 0
      // A show that is not found is said, and the card stays to be tried again.
      const { remoteHandoffState } = await import('@/modules/remoteServer/client.js')
      const told = globalThis.__castTold = []
      try {
        globalThis.__handoffMedia = null
        const lost = handoff(3, 600, Date.now())
        remoteHandoffState.set(lost)
        assert.equal((await resumeFromRemoteHandoff(lost)).ok, false)
        assert.equal(told.length, 1)
        assert.equal(remoteHandoffState.value, lost)
      } finally {
        delete globalThis.__castTold
        remoteHandoffState.set(null)
      }
    } finally {
      hooks.deregister()
      settings.value = before
      delete globalThis.__playAnime
      delete globalThis.__handoffMedia
    }
    const { fontSettingByFamily } = await import('@/modules/remoteServer/androidFontSetting.js')
    const fonts = [{ name: 'comic.ttf', family: 'Comic Sans MS' }, { name: 'My.Font.otf', family: 'My Font' }]
    assert.equal(fontSettingByFamily('comic', fonts), 'Comic Sans MS')
    assert.equal(fontSettingByFamily('My.Font', fonts), 'My Font')
    for (const kept of ['', 'Comic Sans MS', 'Gabarito Medium', 'deleted-font']) assert.equal(fontSettingByFamily(kept, fonts), kept)
    assert.equal(fontSettingByFamily('comic', undefined), 'comic', 'no list, no change')
  })

  await check('the PC tells its server which files of the library are only a guess', async () => {
    const { registerHooks } = await import('node:module')
    const sent = []
    globalThis.__syncLibrary = async (snapshot) => { sent.push(snapshot); return !(snapshot.sameLibrary && globalThis.__hostForgot) }
    globalThis.__hostStores = {}
    // One that can be given another value from here, by its first key or its value's.
    const store = (value, name = '') => `(() => { const fns = new Set(); const s = { value: ${JSON.stringify(value)}, subscribe: (fn) => { fns.add(fn); fn(s.value); return () => {} }, set: (v) => { s.value = v; for (const fn of fns) fn(v) } }; if ('${name}') globalThis.__hostStores['${name}'] = s; return s })()`
    const nothing = (...names) => names.map((name) => `export const ${name} = () => {}`).join('\n')
    const files = { '/t/guess - 01.mkv': { mediaId: 1, episode: 1, unsure: true }, '/t/sure - 01.mkv': { mediaId: 2, episode: 1 } }
    const standIns = {
      '@/modules/bridge.js': `const quiet = new Proxy({ supported: true, syncLibrary: (s) => globalThis.__syncLibrary(s), getStatus: async () => ({ running: false }), onStatus: (fn) => { globalThis.__hostStatus = fn } }, { get: (t, k) => t[k] ?? (() => Object.assign(() => {}, { catch: () => {} })) })
        export const REMOTE_HOST = quiet, ELECTRON = quiet, TORRENT = quiet`,
      '@/modules/settings.js': `export const settings = ${store({})}, profiles = ${store([])}, sync = ${store([])}\n${nothing('buildLocalAccountsSnapshot')}`,
      '@/modules/library/diskMap.js': `export const libraryDiskMap = ${store(files, 'files')}\n${nothing('loadDiskMap', 'removeDiskPaths')}`,
      '@/modules/library/sidecarAudio.js': `export const libraryAudioMap = ${store({})}\n${nothing('loadAudioMap')}`,
      '@/modules/torrent.js': `export const stagingTorrents = ${store([], 'downloads')}, loadedTorrent = ${store(null)}, stagedTargetMemory = {}\n${nothing('stage', 'pause', 'resume', 'untrack')}`,
      '@/modules/navigation.js': `export const files = ${store([])}`,
      '@/modules/anime/animehash.js': nothing('getId'),
      '@/modules/cache.js': 'export const cache = {}, mediaCache = { value: {} }',
      '@/modules/anime/animeprogress.js': nothing('getAllAnimeProgress', 'mergeRemoteAnimeProgress', 'onAnimeProgressSaved', 'onAnimeProgressReset'),
      '@/modules/localList/index.js': 'export const localList = {}',
      '@/modules/seasonal/watchCalendarStore.js': 'export const calendarSyncBridge = {}',
      '@/modules/animeNotes.js': nothing('onLocalNotesChange'),
      '@/modules/storageCleanup.js': nothing('handleDeletedPathsForShelvedTorrents'),
      './client.js': `export const OWN_HOST = 'this-pc'\n${nothing('buildLocalSyncedProfile', 'applyRemoteSyncedProfile', 'isApplyingRemoteProfile', 'syncedSettingsFingerprint', 'markLocalSyncedSettingsBaseline', 'sharesWatchProgress', 'takeRemoteHandoff')}`
    }
    const hooks = registerHooks({
      resolve: (specifier, context, next) => standIns[specifier] && String(context.parentURL).includes('/remoteServer/hostBridge.js')
        ? { url: 'data:text/javascript,' + encodeURIComponent(standIns[specifier]), shortCircuit: true }
        : next(specifier, context)
    })
    try {
      const { initRemoteHostBridge } = await import('../common/modules/remoteServer/hostBridge.js')
      initRemoteHostBridge()
      const { files: list, downloads } = globalThis.__hostStores
      const next = async () => { for (let i = 0; i < 100 && !sent.length; i++) await new Promise((resolve) => setTimeout(resolve, 50)); return sent.splice(0) }
      const report = (progress) => downloads.set([{ infoHash: 'a'.repeat(40), name: 'x', progress }])
      const pathsOf = (snapshot) => snapshot?.episodes?.map((e) => e.path)

      report(0.1)
      list.set({ ...list.value })
      await new Promise((resolve) => setTimeout(resolve, 1500))
      assert.deepEqual(sent, [], 'switched off, nothing is sent')

      globalThis.__hostStatus({ running: true })
      assert.deepEqual((await next())[0]?.episodes.map((e) => [e.path, e.unsure]), [['/t/guess - 01.mkv', true], ['/t/sure - 01.mkv', undefined]], 'switched on, all of it')
      report(0.2)
      const [{ sameLibrary, episodes, activeDownloads }] = await next()
      assert.deepEqual([sameLibrary, episodes, activeDownloads[0].progress], [true, undefined, 0.2], 'a download that goes on does not send the library again')
      list.set({ ...list.value, '/t/new - 01.mkv': { mediaId: 3, episode: 1 } })
      assert.deepEqual(pathsOf((await next())[0]), ['/t/guess - 01.mkv', '/t/sure - 01.mkv', '/t/new - 01.mkv'], 'a file that came does')

      globalThis.__hostForgot = true // it has started again, or other folders are allowed
      report(0.3)
      await next()
      await new Promise((resolve) => setTimeout(resolve, 20))
      globalThis.__hostForgot = false
      report(0.4)
      assert.equal((await next())[0].sameLibrary, true)

      globalThis.__hostStatus({ running: false })
      report(0.5)
      await new Promise((resolve) => setTimeout(resolve, 1500))
      assert.deepEqual(sent, [])
      globalThis.__hostStatus({ running: true })
      assert.equal(pathsOf((await next())[0])?.length, 3, 'on again, all of it again')
    } finally {
      hooks.deregister()
      delete globalThis.__syncLibrary
      delete globalThis.__hostStores
      delete globalThis.__hostForgot
      delete globalThis.__hostStatus
    }
  })

  await check('with "Sync watch progress & library" off no position leaves or enters; turned on again, what was watched meanwhile is sent', async () => {
    const client = await import('@/modules/remoteServer/client.js')
    const { setAnimeProgress, getAnimeProgress, getAllAnimeProgress } = await import('@/modules/anime/animeprogress.js')
    const { files } = await import('@/modules/navigation.js')
    const before = settings.value
    const sync = (isOn) => { settings.value = { ...settings.value, remoteServer: { ...settings.value.remoteServer, syncProfile: isOn } } }
    const onPc = async (mediaId) => (await (await fetch(`${baseUrl}/remote/v1/progress?mediaId=${mediaId}`, { headers: { authorization: `Bearer ${before.remoteServer.token}` } })).json()).entries
    const watch = (mediaId, currentTime) => {
      setAnimeProgress({ name: `Show ${mediaId}`, mediaId, episode: 1, currentTime, safeduration: 1400 })
      queueRemoteProgressPush(getAnimeProgress({ mediaId, episode: 1 }))
    }
    const fromOther = (mediaId, updatedAt = Date.now()) => host.setProgressSnapshot([{ mediaId, episode: 1, name: `Show ${mediaId}`, currentTime: 700, safeduration: 1400, updatedAt }])
    try {
      watch(9001, 100) // not sent yet when the switch goes off
      sync(false)
      await flushRemoteProgressPush()
      watch(9002, 200)
      await flushRemoteProgressPush()
      await replayOfflineProgressQueue()
      assert.deepEqual([await onPc(9001), await onPc(9002)], [[], []], 'nothing leaves')

      fromOther(9003)
      await syncRemoteProgress()
      await syncRemoteProgress({ mediaId: 9003, episode: 1 })
      assert.equal(getAnimeProgress({ mediaId: 9003, episode: 1 }), undefined, 'nothing enters, also not for an episode played from elsewhere')
      files.set([{ name: 'a.mkv', remoteEpisodeId: 'abc' }])
      await syncRemoteProgress({ mediaId: 9003, episode: 1 })
      assert.equal(getAnimeProgress({ mediaId: 9003, episode: 1 })?.currentTime, 700, 'an episode played from the PC continues where the PC says')
      files.set([])

      const handoffBefore = host.getStatus().handoff?.updatedAt
      await publishPlaybackHandoff({ mediaId: 9002, episode: 1, currentTime: 200, duration: 1400 })
      assert.equal(host.getStatus().handoff?.updatedAt, handoffBefore, 'nor as "continue on another device"')

      // Merged from an unpaired device nearby: it is not this viewer's and is not sent on as if it were.
      getAllAnimeProgress().push({ name: 'Near', mediaId: 9005, episode: 1, currentTime: 5, safeduration: 1400, updatedAt: Date.now(), unauthenticatedLan: true })
      fromOther(9004)
      fromOther(9002, 1000) // older than what was watched here
      sync(true)
      await client.resumeProgressSharing?.()
      assert.equal((await onPc(9001))[0]?.currentTime, 100)
      assert.equal((await onPc(9002))[0]?.currentTime, 200, 'newest wins')
      assert.deepEqual(await onPc(9005), [])
      assert.equal(getAnimeProgress({ mediaId: 9004, episode: 1 })?.currentTime, 700)
    } finally {
      files.set([])
      settings.value = before
    }
  })

  await check('a preference changed while the one before it is being sent is not taken for sent', async () => {
    const { cache, caches } = await import('@/modules/cache.js')
    const before = settings.value
    let whileSending = () => {}
    const pc = http.createServer((req, res) => {
      let text = ''
      req.on('data', (chunk) => { text += chunk })
      req.on('end', () => {
        const isPush = req.method === 'POST'
        if (isPush) whileSending()
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(isPush ? { ok: true, applied: true, profile: { updatedAt: Date.now(), settings: JSON.parse(text).profile.settings } } : { ok: true, profile: { updatedAt: 0, settings: {} } }))
      })
    })
    await new Promise((resolve) => pc.listen(0, '127.0.0.1', resolve))
    try {
      cache.setEntry(caches.GENERAL, 'remoteProfileSync', undefined)
      settings.value = { ...before, rssQuality: '720', playerSeek: 5, seasonal: { resolution: '720' }, remoteServer: { ...before.remoteServer, enabled: true, mode: 'pc', url: `http://127.0.0.1:${pc.address().port}`, fallbackUrl: '', token: 'tok-race', syncSettings: true } }
      markLocalSyncedSettingsBaseline()
      settings.value = { ...settings.value, rssQuality: '1080' }
      whileSending = () => {
        settings.value = { ...settings.value, playerSeek: 30 }
        settings.value.seasonal.resolution = '480' // a settings page changes the object in place
      }
      assert.equal((await syncRemoteProfile({ push: true })).ok, true)
      // Something else changed on the PC: its newer profile still holds the old values.
      applyRemoteSyncedProfile({ updatedAt: Date.now() + 1000, settings: { rssQuality: '480', playerSeek: 5, seasonal: { resolution: '720' } } })
      assert.deepEqual([settings.value.playerSeek, settings.value.seasonal.resolution], [30, '480'], 'the change made meanwhile stays')
      assert.equal(settings.value.rssQuality, '480', 'what was sent follows the PC again')
    } finally {
      settings.value = before
      pc.closeAllConnections()
      pc.close()
    }
  })

  await check('a PC whose profile cannot be read is sent nothing, and gets the change once it can be', async () => {
    const { cache, caches } = await import('@/modules/cache.js')
    const { retryUnsentProfile } = await import('@/modules/remoteServer/client.js')
    const before = settings.value
    let canRead = false
    let onPc = {}
    const pushed = []
    const pc = http.createServer((req, res) => {
      let text = ''
      req.on('data', (chunk) => { text += chunk })
      req.on('end', () => {
        if (!req.url.endsWith('/profile')) {
          res.writeHead(200, { 'content-type': 'application/json' })
          return res.end(JSON.stringify({ ok: true, token: 'tok-unread', serverKind: 'shiro-pc', episodes: [] }))
        }
        const isPush = req.method === 'POST'
        if (isPush) {
          pushed.push(JSON.parse(text).profile.settings)
          onPc = { ...onPc, ...pushed.at(-1) }
        }
        res.writeHead(isPush || canRead ? 200 : 500, { 'content-type': 'application/json' })
        res.end(JSON.stringify(isPush || canRead ? { ok: true, applied: true, profile: { updatedAt: Date.now(), settings: onPc } } : { ok: false }))
      })
    })
    await new Promise((resolve) => pc.listen(0, '127.0.0.1', resolve))
    const start = (more) => {
      canRead = false
      pushed.length = 0
      cache.setEntry(caches.GENERAL, 'remoteProfileSync', undefined)
      cache.setEntry(caches.GENERAL, 'remoteProfileDirty', false)
      settings.value = { ...before, ...more, remoteServer: { ...before.remoteServer, enabled: true, mode: 'pc', url: `http://127.0.0.1:${pc.address().port}`, fallbackUrl: '', token: 'tok-unread', syncSettings: true } }
    }
    try {
      // Synced before; then the PC got another quality and this device another seek step.
      start({ rssQuality: '720', playerSeek: 5 })
      markLocalSyncedSettingsBaseline()
      onPc = { rssQuality: '1080', playerSeek: 5 }
      settings.value = { ...settings.value, playerSeek: 30 }
      assert.equal((await syncRemoteProfile({ push: true })).ok, false)
      assert.deepEqual(pushed, [], 'the older quality from here would replace the newer one there')
      canRead = true
      await retryUnsentProfile?.()
      assert.deepEqual([onPc.rssQuality, onPc.playerSeek], ['1080', 30])
      assert.deepEqual([settings.value.rssQuality, settings.value.playerSeek], ['1080', 30])
      pushed.length = 0
      await retryUnsentProfile?.()
      assert.deepEqual(pushed, [], 'sent once')

      // Never synced before: nothing tells yet what was changed here. Read late, the PC's own come first, what it lacks goes there.
      start({ rssQuality: '480', playerSkip: 77 })
      const { url } = settings.value.remoteServer
      settings.value = { ...settings.value, remoteServer: { ...settings.value.remoteServer, url: '', token: '' } }
      assert.equal((await pairWithRemoteServer(url, '123456')).ok, true)
      onPc = { rssQuality: '1080' }
      assert.equal((await syncRemoteProfile({ push: false })).ok, false)
      assert.equal((await syncRemoteProfile({ push: true })).ok, false)
      assert.deepEqual(pushed, [])
      canRead = true
      await syncRemoteProfile({ push: false }) // also when the device connects again before the next try
      assert.deepEqual([onPc.rssQuality, onPc.playerSkip], ['1080', 77])
      assert.equal(settings.value.rssQuality, '1080')
    } finally {
      settings.value = before
      pc.closeAllConnections()
      pc.close()
    }
  })

  await check('a list edited while it is being sent still counts as not sent', async () => {
    const { cache, caches } = await import('@/modules/cache.js')
    const client = await import('@/modules/remoteServer/client.js')
    const before = settings.value
    let edit = null
    const pc = http.createServer((req, res) => {
      req.resume()
      req.on('end', () => {
        if (req.method === 'POST') edit?.()
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, applied: true, profile: { updatedAt: Date.now(), settings: {} } }))
      })
    })
    await new Promise((resolve) => pc.listen(0, '127.0.0.1', resolve))
    const isUnsent = () => cache.getEntry(caches.GENERAL, 'remoteProfileDirty') === true
    const change = () => { client.markLocalProfileDirty ? client.markLocalProfileDirty(true) : cache.setEntry(caches.GENERAL, 'remoteProfileDirty', true) }
    try {
      settings.value = { ...before, remoteServer: { ...before.remoteServer, url: `http://127.0.0.1:${pc.address().port}`, fallbackUrl: '', token: 'tok-list' } }
      change()
      await syncRemoteProfile({ push: true })
      assert.equal(isUnsent(), false)
      edit = change
      await syncRemoteProfile({ push: true })
      assert.equal(isUnsent(), true)
    } finally {
      settings.value = before
      cache.setEntry(caches.GENERAL, 'remoteProfileDirty', false)
      pc.closeAllConnections()
      pc.close()
    }
  })

  await check('another server that cannot be read does not leave the episodes of the one before on show', async () => {
    const { SUPPORTS } = await import('@/modules/support.js')
    const { getOfflineEpisode, offlineEpisodes } = await import('@/modules/remoteServer/offlineCache.js')
    const before = settings.value
    const real = { isAndroid: SUPPORTS.isAndroid, isTV: SUPPORTS.isTV }
    try {
      assert.equal((await refreshRemoteLibrary({ quiet: true })).ok, true)
      assert.ok(remoteLibraryEpisodes.value.length)
      // The same server, which is off for a moment: what is known stays.
      await host.stop()
      assert.equal((await refreshRemoteLibrary({ quiet: true })).ok, false)
      assert.ok(remoteLibraryEpisodes.value.length)
      Object.assign(SUPPORTS, { isAndroid: true, isTV: false })
      offlineEpisodes.set({ own: { id: 'own', anilistId: 77, episode: 1, localPath: '/data/own.mkv' } })
      settings.value = { ...before, remoteServer: { ...before.remoteServer, url: deadUrl, fallbackUrl: '', token: 'another' } }
      assert.equal((await refreshRemoteLibrary({ quiet: true })).ok, false)
      assert.deepEqual(remoteLibraryEpisodes.value, [])
      assert.equal(getOfflineEpisode(77, 1)?.localPath, '/data/own.mkv', 'a copy on the phone stays')
    } finally {
      Object.assign(SUPPORTS, real)
      offlineEpisodes.set({})
      await host.start()
      settings.value = before
      await refreshRemoteLibrary({ quiet: true })
    }
  })

  await check('a PC that was closed and is opened again can do everything it could before', async () => {
    const before = settings.value
    let isClosed = true
    const pc = http.createServer((req, res) => {
      const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
      const isStatus = req.url.startsWith('/remote/v1/status')
      if (isClosed) return json(isStatus ? 200 : 503, { ok: isStatus, appState: 'standby', serverKind: 'shiro-pc', serverName: 'PC' })
      json(200, isStatus ? { ok: true, serverKind: 'shiro-pc', serverName: 'PC', streamToken: 'watch-only', capabilities: { stream: true, transcode: true, delete: true } } : { ok: true, episodes: [], activeDownloads: [] })
    })
    await new Promise((resolve) => pc.listen(0, '127.0.0.1', resolve))
    try {
      settings.value = { ...before, remoteServer: { ...before.remoteServer, mode: 'pc', url: `http://127.0.0.1:${pc.address().port}`, fallbackUrl: '', token: 'tok-closed' } }
      assert.equal((await refreshRemoteLibrary({ quiet: true })).standby, true)
      assert.equal(remoteServerState.value.capabilities.transcode, undefined)
      isClosed = false
      assert.equal((await refreshRemoteLibrary({ quiet: true })).ok, true)
      assert.equal(remoteServerState.value.status, 'connected')
      assert.equal(remoteServerState.value.capabilities.transcode, true)
      assert.equal(remoteServerState.value.capabilities.delete, true)
      assert.equal(remoteServerState.value.streamToken, 'watch-only')
    } finally {
      settings.value = before
      pc.closeAllConnections()
      pc.close()
      await refreshRemoteLibrary({ quiet: true })
    }
  })

  await check('a page that is not Shiro is no answer: the library stays, progress is kept to be sent, the backup address is used', async () => {
    const { cache, caches } = await import('@/modules/cache.js')
    const before = settings.value
    let answer = '<!doctype html><title>Sign in</title>'
    const page = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(answer) })
    await new Promise((resolve) => page.listen(0, '127.0.0.1', resolve))
    const pageUrl = `http://127.0.0.1:${page.address().port}`
    const queued = () => (cache.getEntry(caches.GENERAL, 'offlineRemoteProgressQueue') || []).some((e) => e.mediaId === 9191)
    try {
      await refreshRemoteLibrary({ quiet: true })
      const known = remoteLibraryEpisodes.value
      assert.ok(known.length)
      // The PC's own address, which the page has taken.
      await host.stop()
      await connectionsGone()
      const taken = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(answer) })
      await new Promise((resolve) => taken.listen(port, '127.0.0.1', resolve))
      try {
        for (const text of [answer, '', '{"hello":1}']) {
          answer = text
          assert.equal((await refreshRemoteLibrary({ quiet: true })).ok, false, text)
          assert.deepEqual(remoteLibraryEpisodes.value, known, text)
          assert.equal((await testRemoteServerConnection()).ok, false, text)
        }
        answer = '<title>Sign in</title>'
        queueRemoteProgressPush({ name: 'x', mediaId: 9191, episode: 1, currentTime: 60, safeduration: 1400, updatedAt: Date.now() })
        assert.equal((await flushRemoteProgressPush()).ok, false)
        assert.equal(queued(), true)
        assert.equal((await replayOfflineProgressQueue()).ok, false)
        assert.equal(queued(), true)
        // A server that takes them and says nothing has taken them.
        answer = ''
        assert.equal((await replayOfflineProgressQueue()).ok, true)
        assert.equal(queued(), false)
      } finally {
        taken.closeAllConnections()
        await new Promise((resolve) => taken.close(resolve))
        await connectionsGone()
        await host.start()
      }
      answer = '<title>Sign in</title>'
      settings.value = { ...before, remoteServer: { ...before.remoteServer, url: pageUrl, fallbackUrl: baseUrl } }
      const res = await refreshRemoteLibrary({ quiet: true })
      assert.equal(res.ok, true)
      assert.equal(res.episodes.length, known.length)
      assert.equal(remoteServerActiveUrl.value.usingFallback, true)
    } finally {
      settings.value = before
      page.closeAllConnections()
      page.close()
      await refreshRemoteLibrary({ quiet: true })
    }
  })

  await check('saving an episode: what did not come is named, kept from before and asked for later; "stop all" stops the next ones too', async () => {
    const { SUPPORTS } = await import('@/modules/support.js')
    const { ANDROID } = await import('@/modules/bridge.js')
    const { cache, caches } = await import('@/modules/cache.js')
    const { saveRemoteEpisodeOffline, completeOfflineEpisodes, smartPrefetchNextEpisodes, cancelAllOfflineDownloads, getOfflineEpisodeById, offlineEpisodes } = await import('@/modules/remoteServer/offlineCache.js')
    const KEY = 'offlineRemoteEpisodes'
    const before = settings.value
    const real = { isAndroid: SUPPORTS.isAndroid, isTV: SUPPORTS.isTV, fetch: ANDROID.mediaServerFetch, download: ANDROID.mediaServerDownloadFile, cancel: ANDROID.cancelMediaServerDownload, now: Date.now }
    const videos = []
    let failing = new Set()
    let onVideo = null
    const ep = { id: 'side_1', anilistId: 77, episode: 1, name: 'Show - 01.mkv', size: 100, subtitles: [{ index: 0, name: 'English.ass', ext: 'ass' }, { index: 1, name: 'Polish.ass', ext: 'ass' }], audioTracks: [{ index: 0, name: 'Dub.mka', ext: 'mka' }] }
    try {
      Object.assign(SUPPORTS, { isAndroid: true, isTV: false })
      settings.value = { ...before, smartPrefetchOffline: true }
      ANDROID.mediaServerFetch = async ({ url }) => [...failing].some((part) => url.endsWith(part)) ? { ok: false, status: 0 } : { ok: true, base64: btoa('text') }
      ANDROID.mediaServerDownloadFile = async ({ url, relativePath }) => {
        if ([...failing].some((part) => url.endsWith(part))) return { ok: false, error: 'connection lost' }
        if (!relativePath.includes('.aud')) { videos.push(url); await onVideo?.() }
        globalThis.__phoneFiles.add(relativePath)
        return { ok: true, size: 100, totalBytes: 100 }
      }
      ANDROID.cancelMediaServerDownload = () => {}
      globalThis.__phoneFiles = new Set()
      cache.setEntry(caches.GENERAL, KEY, {})
      offlineEpisodes.set({})
      const has = (...names) => assert.deepEqual([...globalThis.__phoneFiles].sort(), names.map((name) => `ShiroOffline/side_1.${name}`).sort())

      failing = new Set(['/subtitles/1', '/audio/0'])
      const saved = await saveRemoteEpisodeOffline(ep)
      has('mkv', 'sub0.ass')
      assert.deepEqual(saved.record?.missing?.map((m) => m.name), ['Polish.ass', 'Dub.mka'])

      // Later, from the library the server sent: only what is missing.
      failing = new Set(['/audio/0'])
      await completeOfflineEpisodes([ep])
      has('mkv', 'sub0.ass', 'sub1.ass')
      assert.deepEqual(getOfflineEpisodeById('side_1').missing.map((m) => m.kind), ['aud'])
      failing = new Set()
      await completeOfflineEpisodes([ep])
      has('mkv', 'sub0.ass', 'sub1.ass')
      Date.now = () => real.now() + 3 * 60_000
      await completeOfflineEpisodes([ep])
      Date.now = real.now
      has('mkv', 'sub0.ass', 'sub1.ass', 'aud0.mka')
      const whole = getOfflineEpisodeById('side_1')
      assert.deepEqual([whole.missing, whole.size, whole.subtitles.length, whole.audioTracks.length, videos.length], [undefined, 200, 2, 1, 1])

      // Saved again on a bad line: the parts from before are not lost, in the list or on the disk.
      failing = new Set(['/subtitles/0', '/subtitles/1', '/audio/0'])
      assert.equal((await saveRemoteEpisodeOffline(ep)).ok, true)
      has('mkv', 'sub0.ass', 'sub1.ass', 'aud0.mka')
      const again = getOfflineEpisodeById('side_1')
      assert.deepEqual([again.subtitles.map((s) => s.name), again.audioTracks.length, again.missing.length], [['English.ass', 'Polish.ass'], 1, 3])

      // Asked to be quiet, it answers what there is to tell: parts that are missing, a file that did not come, one larger than the limit.
      const quiet = async (episode) => { const { ok, said } = await saveRemoteEpisodeOffline(episode, { quiet: true }); return [ok, said] }
      const one = { ...ep, id: 'quiet_1', subtitles: ep.subtitles.slice(0, 1), audioTracks: [] }
      assert.deepEqual(await quiet(one), [true, 'Could not be saved: English.ass. Shiro will try again later.'])
      failing = new Set()
      assert.deepEqual(await quiet(one), [true, undefined])
      // Plex names the subtitles beside an episode only when it is asked for that one: saved, and asked for again when one did not come.
      const answer = ANDROID.mediaServerFetch
      const plex = { ...one, id: 'px_1', subtitles: [], streamUrl: 'http://plex.test/file.mkv', detailsUrl: 'http://plex.test/library/metadata/1', headers: { 'X-Plex-Token': 'tok' } }
      const Stream = ['English', 'Polish'].map((displayTitle, i) => ({ streamType: 3, key: `/library/streams/${i}`, codec: 'ass', displayTitle }))
      ANDROID.mediaServerFetch = async (asked) => asked.url === plex.detailsUrl ? { ok: true, status: 200, text: JSON.stringify({ MediaContainer: { Metadata: [{ Media: [{ Part: [{ Stream }] }] }] } }) } : answer({ url: asked.url.split('?')[0] })
      failing = new Set(['/streams/1'])
      assert.deepEqual((await saveRemoteEpisodeOffline(plex, { quiet: true })).record.missing.map((m) => m.name), ['Polish'])
      failing = new Set()
      await completeOfflineEpisodes([plex])
      assert.deepEqual(getOfflineEpisodeById('px_1').subtitles.map((sub) => sub.name), ['English', 'Polish'])
      ANDROID.mediaServerFetch = answer

      failing = new Set(['/stream/quiet_2'])
      const [isSaved, why] = await quiet({ ...one, id: 'quiet_2' })
      assert.ok(!isSaved && why)
      videos.length = 0
      const [isBigSaved, tooBig] = await quiet({ ...one, id: 'quiet_3', size: 6 * 1024 ** 3 })
      assert.match(tooBig, /larger than your offline storage limit \(5 GB\)/)
      assert.deepEqual([isBigSaved, videos.length], [false, 0])

      failing = new Set()
      videos.length = 0
      onVideo = () => cancelAllOfflineDownloads()
      const next = [2, 3, 4].map((episode) => ({ id: `next_${episode}`, anilistId: 77, episode, name: `Show - 0${episode}.mkv`, size: 100 }))
      assert.equal((await smartPrefetchNextEpisodes({ anilistId: 77, afterEpisode: 1, episodes: next, maxCount: 3 })).queued, 0)
      assert.equal(videos.length, 1, 'the ones after it are not started')
    } finally {
      Date.now = real.now
      Object.assign(ANDROID, { mediaServerFetch: real.fetch, mediaServerDownloadFile: real.download, cancelMediaServerDownload: real.cancel })
      Object.assign(SUPPORTS, { isAndroid: real.isAndroid, isTV: real.isTV })
      settings.value = before
      cache.setEntry(caches.GENERAL, KEY, {})
      offlineEpisodes.set({})
      delete globalThis.__phoneFiles
    }
  })

  await check('a saved episode\'s file stays while another account lists it, and one whose file is gone is played from the PC', async () => {
    const { registerHooks } = await import('node:module')
    const { SUPPORTS } = await import('@/modules/support.js')
    const { cache, caches } = await import('@/modules/cache.js')
    const { playRemoteEpisode } = await import('@/modules/remoteServer/client.js')
    const { removeOfflineEpisode, cleanupWatchedOfflineEpisode, enforceOfflineStorageCap, getOfflineEpisodeById, offlineEpisodes } = await import('@/modules/remoteServer/offlineCache.js')
    const KEY = 'offlineRemoteEpisodes'
    const real = { isAndroid: SUPPORTS.isAndroid, isTV: SUPPORTS.isTV }
    const before = settings.value
    const realDatabases = indexedDB.databases
    const rec = (id, more = {}) => ({ id, anilistId: 4000, episode: 1, name: `${id}.mkv`, size: 10, relPath: `ShiroOffline/${id}.mkv`, localPath: `/data/${id}.mkv`, subtitles: [{ relPath: `ShiroOffline/${id}.sub0.ass` }], savedAt: 1, ...more })
    const files = (...ids) => new Set(ids.flatMap((id) => [`ShiroOffline/${id}.mkv`, `ShiroOffline/${id}.sub0.ass`]))
    const lists = (...recs) => {
      const map = Object.fromEntries(recs.map((r) => [r.id, r]))
      cache.setEntry(caches.GENERAL, KEY, map)
      offlineEpisodes.set(map)
    }
    const player = { files: null }
    globalThis.__player = player
    const hooks = registerHooks({
      resolve: (specifier, context, next) => /MediaHandler\.svelte$/.test(specifier)
        ? { url: 'data:text/javascript,' + encodeURIComponent('export const nowPlaying = { set: (v) => { globalThis.__player.now = v }, get value () { return globalThis.__player.now } }, files = { set: (f) => { globalThis.__player.files = f } }'), shortCircuit: true }
        : next(specifier, context)
    })
    try {
      Object.assign(SUPPORTS, { isAndroid: true, isTV: false })
      globalThis.__phoneFiles = files('both', 'mine')
      lists(rec('both'), rec('mine'))
      await new Promise((resolve, reject) => {
        const open = indexedDB.open('another-account', 1)
        open.onupgradeneeded = () => open.result.createObjectStore('general', { keyPath: 'key' }).put({ key: KEY, value: { both: rec('both') } })
        open.onsuccess = () => { open.result.close(); resolve() }
        open.onerror = reject
      })
      assert.equal(await removeOfflineEpisode('both'), true)
      assert.equal(getOfflineEpisodeById('both'), null)
      assert.deepEqual(globalThis.__phoneFiles, files('both', 'mine'), 'the other account still has it')
      assert.equal(await removeOfflineEpisode('mine'), true)
      assert.deepEqual(globalThis.__phoneFiles, files('both'), 'nobody else has it')

      // A watched one goes when the viewer wants that, but not while it is the file that plays.
      lists(rec('watched'))
      assert.equal(await cleanupWatchedOfflineEpisode(4000, 1), false, 'the setting is off')
      settings.value = { ...before, autoDeleteOfflineWatched: true }
      assert.equal(await cleanupWatchedOfflineEpisode(4000, 1, '/data/watched.mkv'), false)
      assert.equal(await cleanupWatchedOfflineEpisode(4000, 1, '/data/next.mkv'), true)
      assert.equal(getOfflineEpisodeById('watched'), null)
      settings.value = before

      // Making room takes only what this account alone has.
      globalThis.__phoneFiles = files('both', 'mine')
      const huge = 200 * 1024 ** 3
      lists(rec('both', { size: huge, autoPrefetched: true }), rec('mine', { size: huge, autoPrefetched: true, savedAt: 2 }))
      await enforceOfflineStorageCap('', { autoOnly: true })
      assert.deepEqual(globalThis.__phoneFiles, files('both'))

      // The other lists cannot be read: the file stays.
      globalThis.__phoneFiles = files('mine')
      lists(rec('mine'))
      indexedDB.databases = async () => { throw new Error('not here') }
      await removeOfflineEpisode('mine')
      assert.deepEqual(globalThis.__phoneFiles, files('mine'))
      indexedDB.databases = realDatabases

      // Listed here, but deleted from the other account by an older version.
      const onPc = remoteLibraryEpisodes.value[0]
      const gone = rec(onPc.id, { anilistId: onPc.anilistId, episode: onPc.episode })
      const media = { id: onPc.anilistId }
      for (const asked of [null, onPc, gone]) {
        globalThis.__phoneFiles = files('other')
        lists(gone)
        assert.equal((await playRemoteEpisode(asked, { media, episode: onPc.episode, navigate: false })).ok, true)
        assert.equal(player.files[0].remoteEpisodeId, onPc.id, 'from the PC')
        assert.equal(getOfflineEpisodeById(onPc.id), null)
      }
      globalThis.__phoneFiles = files(onPc.id)
      lists(gone)
      assert.equal((await playRemoteEpisode(onPc, { media, episode: onPc.episode, navigate: false })).offline, true)
      delete globalThis.__phoneFiles // the storage does not answer: nothing is forgotten
      assert.equal((await playRemoteEpisode(onPc, { media, episode: onPc.episode, navigate: false })).offline, true)

      // A player gets a key that reads episodes and nothing else.
      lists()
      const playFromPc = () => playRemoteEpisode(onPc, { media, episode: onPc.episode, navigate: false })
      assert.equal((await playFromPc()).ok, true)
      const [played] = player.files
      const key = played.headers.Authorization
      assert.notEqual(key, `Bearer ${settings.value.remoteServer.token}`)
      assert.equal((await fetch(played.url, { headers: { authorization: key } })).status, 200)
      assert.equal((await fetch(`${baseUrl}/remote/v1/accounts`, { headers: { authorization: key } })).status, 401)
      const { streamToken } = remoteServerState.value
      remoteServerState.update((s) => ({ ...s, streamToken: undefined }))
      await playFromPc()
      assert.equal(player.files[0].headers.Authorization, `Bearer ${settings.value.remoteServer.token}`, 'a PC that gives no such key')
      remoteServerState.update((s) => ({ ...s, streamToken }))

      // While the PC starts, the viewer opens something else, or asks for another episode of it.
      const standby = () => remoteServerState.update((s) => ({ ...s, status: 'standby' }))
      player.now = {}
      player.files = null
      standby()
      const waiting = playFromPc()
      await new Promise((resolve) => setTimeout(resolve, 100))
      player.now = { media: { id: 77 }, episode: 3 }
      assert.equal((await waiting).cancelled, true)
      assert.equal(player.files, null)
      assert.equal(player.now.media.id, 77)
      standby()
      const [first, second] = await Promise.all([playFromPc(), new Promise((resolve) => setTimeout(resolve, 50)).then(playFromPc)])
      assert.deepEqual([first.cancelled, second.ok], [true, true])
    } finally {
      hooks.deregister()
      indexedDB.databases = realDatabases
      Object.assign(SUPPORTS, real)
      delete globalThis.__phoneFiles
      delete globalThis.__player
      lists()
      settings.value = before
    }
  })

  await check('a PC that only shares offers what it plays to its devices, and says why it does not delete', async () => {
    const { REMOTE_HOST } = await import('@/modules/bridge.js')
    const { deleteRemoteEpisode } = await import('@/modules/remoteServer/client.js')
    const before = settings.value
    const real = { supported: REMOTE_HOST.supported, sendCast: REMOTE_HOST.sendCast }
    const refused = await deleteRemoteEpisode(remoteLibraryEpisodes.value[0].id)
    assert.equal(refused.ok, false)
    assert.doesNotMatch(refused.error, /access key/i)
    assert.match(refused.error, /turned off/i)
    const sent = []
    try {
      Object.assign(REMOTE_HOST, { supported: true, sendCast: async (msg) => { sent.push(msg); return { ok: true } } })
      settings.value = { ...before, remoteServer: { ...before.remoteServer, enabled: false } }
      assert.equal((await publishPlaybackHandoff({ mediaId: 5, episode: 2, currentTime: 60, duration: 1400 })).ok, true)
      assert.deepEqual(sent.map((m) => [m.command, m.payload.mediaId, m.payload.episode, m.payload.currentTime]), [['handoff', 5, 2, 60]])
    } finally {
      Object.assign(REMOTE_HOST, real)
      settings.value = before
    }
  })

  await check('the sharing PC: the switch covers its progress, its preferences count as sent when they were, a TV\'s playback reaches its Home', async () => {
    const { registerHooks } = await import('node:module')
    const { writable } = await import('simple-store-svelte')
    const HASH = 'b'.repeat(40)
    const x = globalThis.__bridge = { answers: [], staged: [], signIns: [], asked: [], applied: [], sentAccounts: 0, grabbed: {}, calls: [], merged: [], marked: [], taken: [], declined: [], targets: { [HASH]: { mediaId: 5, episode: 2 } }, on: {}, settings: writable({ remoteServer: { syncSettings: true }, rssQuality: '720' }) }
    const store = (value) => `{ value: ${JSON.stringify(value)}, subscribe: (fn) => { fn(${JSON.stringify(value)}); return () => {} } }`
    const nothing = (...names) => names.map((name) => `export const ${name} = () => {}`).join('\n')
    x.host = new Proxy({
      supported: true,
      getStatus: async () => ({ running: true }),
      syncProgress: async (entries) => { x.calls.push(entries) },
      syncAccounts: async () => { x.sentAccounts++ },
      onProfileUpdate: (fn) => { x.on.profile = fn },
      syncProfile: async (profile) => { x.asked.push([!!profile?.isQuestion, profile?.account]); if (!profile.isQuestion) { x.settings.value = { ...x.settings.value, rssQuality: '1080' }; return { updatedAt: profile.updatedAt } } return null },
      onStatus: (fn) => { x.on.status = fn },
      onDownloadRequest: (fn) => { x.on.download = fn },
      sendDownloadResult: (answer) => { x.answers.push(answer.result) },
      onDownloadAction: (fn) => { x.on.action = fn },
      onProgressUpdate: (fn) => { x.on.progress = fn }
    }, { get: (t, k) => t[k] ?? (() => Object.assign(() => {}, { catch: () => {} })) })
    const standIns = {
      '@/modules/bridge.js': 'export const REMOTE_HOST = globalThis.__bridge.host, ELECTRON = REMOTE_HOST, TORRENT = REMOTE_HOST',
      '@/modules/settings.js': `export const settings = globalThis.__bridge.settings, profiles = ${store([])}, sync = ${store([])}\n${nothing('buildLocalAccountsSnapshot')}`,
      '@/modules/library/diskMap.js': `export const libraryDiskMap = ${store({})}\n${nothing('loadDiskMap', 'removeDiskPaths')}`,
      '@/modules/library/sidecarAudio.js': `export const libraryAudioMap = ${store({})}\n${nothing('loadAudioMap')}`,
      '@/modules/torrent.js': `export const stagingTorrents = ${store([{ infoHash: HASH }])}, loadedTorrent = ${store(null)}, stagedTargetMemory = { recall: (hash) => globalThis.__bridge.targets[hash] || null }, stage = async (...args) => { globalThis.__bridge.staged.push(args.at(-1)); return { queued: true } }, untrack = async (hash) => { delete globalThis.__bridge.targets[hash] }\n${nothing('pause', 'resume')}`,
      '@/modules/seasonal/grab/client.js': 'export const grabShow = async () => globalThis.__bridge.grabbed, declineGrabs = async (items) => { globalThis.__bridge.declined.push(...items) }, declineRemovedTorrent = async (infoHash) => { globalThis.__bridge.declined.push({ infoHash }) }',
      '@/modules/navigation.js': `export const files = ${store([])}`,
      '@/modules/anime/animehash.js': nothing('getId'),
      '@/modules/cache.js': 'export const cache = { cacheID: "anilist:1" }, mediaCache = { value: { 5: { id: 5 } } }',
      './signInNews.js': 'export const signInNews = { onRenewed: (fn) => { globalThis.__bridge.on.renewed = fn }, take: async (account) => { globalThis.__bridge.signIns.push(account) } }',
      '@/modules/anime/animeprogress.js': `export const getAllAnimeProgress = () => ['all'], mergeRemoteAnimeProgress = (e) => { globalThis.__bridge.merged.push(e) }, onAnimeProgressSaved = (fn) => { globalThis.__bridge.on.saved = fn }\n${nothing('onAnimeProgressReset')}`,
      '@/modules/localList/index.js': 'export const localList = {}',
      '@/modules/seasonal/watchCalendarStore.js': 'export const calendarSyncBridge = {}',
      '@/modules/animeNotes.js': nothing('onLocalNotesChange'),
      '@/modules/storageCleanup.js': nothing('handleDeletedPathsForShelvedTorrents'),
      './client.js': `const x = globalThis.__bridge
        export const OWN_HOST = 'this-pc'
        export const sharesWatchProgress = () => x.settings.value.remoteServer.syncProfile !== false
        export const buildLocalSyncedProfile = () => ({ updatedAt: 1, settings: { rssQuality: x.settings.value.rssQuality } })
        export const markLocalSyncedSettingsBaseline = (sent) => { x.marked.push(sent?.rssQuality) }
        export const takeRemoteHandoff = (h) => { x.taken.push(h?.mediaId ?? null) }
        export const applyRemoteSyncedProfile = (profile) => { x.applied.push(profile.progressResets) }
        ${nothing('isApplyingRemoteProfile', 'syncedSettingsFingerprint')}`
    }
    const hooks = registerHooks({
      resolve: (specifier, context, next) => standIns[specifier] && String(context.parentURL).includes('/remoteServer/hostBridge.js?switch')
        ? { url: 'data:text/javascript,' + encodeURIComponent(standIns[specifier]), shortCircuit: true }
        : next(specifier, context)
    })
    const until = async (cond) => { for (let i = 0; i < 100 && !cond(); i++) await new Promise((resolve) => setTimeout(resolve, 30)) }
    const sync = (isOn) => { x.settings.value = { ...x.settings.value, remoteServer: { ...x.settings.value.remoteServer, syncProfile: isOn } } }
    try {
      const { initRemoteHostBridge } = await import('../common/modules/remoteServer/hostBridge.js?switch')
      initRemoteHostBridge()
      await until(() => x.calls.length && x.marked.length)
      assert.deepEqual(x.calls.at(-1), ['all'])
      assert.deepEqual(x.marked, ['720'], 'the value that was sent, not the one it was changed to meanwhile')

      assert.deepEqual(x.asked, [[true, 'anilist:1'], [false, 'anilist:1']], 'the server is told whose history this is')
      for (const account of ['anilist:1', 'anilist:2']) x.on.profile({ account, progressResets: { 21: 5000 } })
      assert.deepEqual(x.applied, [{ 21: 5000 }, null], 'the marks of the account before are not taken')
      const sentAccounts = x.sentAccounts
      x.on.renewed()
      assert.equal(x.sentAccounts, sentAccounts + 1, 'a renewed sign-in is handed out at once')
      x.on.profile({ renewedSignIn: { refresh: 'new' } })
      assert.deepEqual([x.signIns, x.applied.length], [[{ refresh: 'new' }], 2], 'one the TV renewed is kept here')

      const handoff = { mediaId: 31, updatedAt: 1000 }
      x.on.status({ running: true, handoff })
      x.on.status({ running: true, handoff })
      assert.deepEqual(x.taken.filter(Boolean), [31], 'taken once: the viewer may have continued it already')

      sync(false)
      await until(() => x.calls.at(-1) === null)
      assert.equal(x.calls.at(-1), null, 'the server is told to share none')
      const count = x.calls.length
      x.on.saved({ mediaId: 1 })
      x.on.progress([{ mediaId: 2 }])
      await new Promise((resolve) => setTimeout(resolve, 50))
      assert.equal(x.calls.length, count)
      assert.deepEqual(x.merged, [])

      sync(true)
      await until(() => x.calls.at(-1)?.[0] === 'all')
      assert.deepEqual(x.calls.at(-1), ['all'], 'everything watched meanwhile')
      x.on.progress([{ mediaId: 2 }])
      assert.equal(x.merged.length, 1)

      // A release picked on a phone: nobody at the PC answers a question, and still it is a viewer's own wish.
      await x.on.download({ jobId: 'a', payload: { magnet: `magnet:?xt=urn:btih:${'a'.repeat(40)}`, anilistId: 5, episode: 2 } })
      await until(() => x.answers.length)
      assert.deepEqual([x.staged[0].unattended, x.staged[0].askedByViewer, x.answers[0].status], [true, true, 'queued'])
      // An episode only named: what is there already is not said to be on its way.
      for (const [grabbed, status] of [[{ ok: true, matched: 1, enqueued: 0 }, 'on_disk'], [{ ok: true, matched: 1, enqueued: 1 }, 'queued']]) {
        x.grabbed = grabbed
        x.answers.length = 0
        await x.on.download({ jobId: 'b', payload: { anilistId: 5, episode: 2 } })
        await until(() => x.answers.length)
        assert.equal(x.answers[0].status, status)
      }

      // A download cancelled on a phone: its episode is not wanted, also when it was started by hand, and is said once.
      await x.on.action({ jobId: 'c', hash: HASH, action: 'cancel' })
      await until(() => x.declined.length)
      assert.deepEqual(x.declined, [{ infoHash: HASH, reason: 'removed', target: { anilistId: 5, episode: 2 } }])
      assert.deepEqual(x.targets, {}, 'and it was removed')
    } finally {
      hooks.deregister()
      delete globalThis.__bridge
    }
  })

  await check('pairing keeps the address that worked when the PC names two others; a wake signal that was not sent is not called sent', async () => {
    const before = settings.value
    let answer = {}
    const pc = http.createServer((req, res) => {
      req.resume()
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(req.url === '/wake' ? answer : { ok: true, token: 'tok-nets', serverKind: 'shiro-pc', episodes: [], ...answer }))
      })
    })
    await new Promise((resolve) => pc.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${pc.address().port}`
    const [hotspot, tailscale] = ['http://192.168.137.1:8789', 'http://100.101.102.103:8789']
    try {
      for (const [told, kept] of [
        [{ lanUrl: hotspot, tailscaleUrl: tailscale }, [url, tailscale]],
        [{ lanUrl: hotspot }, [hotspot, url]],
        [{ lanUrl: url, tailscaleUrl: tailscale }, [url, tailscale]]
      ]) {
        settings.value = { ...before, remoteServer: {} }
        answer = told
        assert.equal((await pairWithRemoteServer(url, '123456')).ok, true)
        assert.deepEqual([settings.value.remoteServer.url, settings.value.remoteServer.fallbackUrl], kept)
      }
      updateRemoteNetworkTransport({ known: true, connected: true, wifi: true })
      settings.value = { ...before, remoteServer: { ...before.remoteServer, mac: '' } }
      answer = { ok: false, sent: 0 }
      assert.equal((await wakeRemotePc('', `${url}/wake`)).ok, false, 'an older TV says so with a success')
      answer = { ok: true, sent: 2 }
      assert.equal((await wakeRemotePc('', `${url}/wake`)).ok, true)
    } finally {
      settings.value = before
      pc.closeAllConnections()
      pc.close()
    }
  })

  await check('the same PC at a new address keeps its Remote Wake address; another PC never gets it, also at the old address', async () => {
    const before = settings.value
    let answer = {}
    const pc = http.createServer((req, res) => {
      req.resume()
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: true, serverKind: 'shiro-pc', episodes: [], ...answer }))
      })
    })
    await new Promise((resolve) => pc.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${pc.address().port}`
    const [old, tailscale, wakeUrl, mac, otherMac] = ['http://192.168.1.50:8789', 'http://100.101.102.103:8789', 'http://100.80.1.3:8790/wake', 'AA:BB:CC:00:11:22', 'AA:BB:CC:00:11:33']
    try {
      for (const [what, had, told, isSame] of [
        ['its key', { url: old, mac: otherMac }, { token: 'key-before', mac }, true],
        ['its network card', { url: old, mac }, { token: 'key-new', mac }, true],
        ['its Tailscale address', { url: old, fallbackUrl: tailscale, mac: otherMac }, { token: 'key-new', mac, tailscaleUrl: tailscale }, true],
        ['only the address is known', { url }, { token: 'key-new' }, true],
        ['another PC', { url: old, mac: otherMac }, { token: 'key-new', mac }, false],
        ['another PC that says nothing of itself', { url: old, mac }, { token: 'key-new' }, false],
        ['another PC that got the old address', { url, mac: otherMac }, { token: 'key-new', mac }, false]
      ]) {
        settings.value = { ...before, remoteServer: { enabled: true, mode: 'pc', token: 'key-before', wakeUrl, ...had } }
        answer = told
        assert.equal((await pairWithRemoteServer(url, '123456')).ok, true)
        assert.equal(settings.value.remoteServer.wakeUrl, isSame ? wakeUrl : '', what)
      }
      // The found PC was taken in Settings: the old key is out of the settings by then, and is only compared with the PC's own answer.
      const asked = []
      pc.on('request', (req) => asked.push(req.headers.authorization || ''))
      const { handlePairingLink } = await import('@/modules/remoteServer/client.js')
      const former = { enabled: true, mode: 'pc', token: 'key-before', url: old, fallbackUrl: 'http://192.168.9.9:8789', mac, wakeUrl }
      const ways = [() => pairWithRemoteServer(url, '123456'), () => handlePairingLink(`shiro://pair?url=${encodeURIComponent(url)}&code=123456`, { fromApp: true })]
      for (const pair of ways)
      for (const [told, kept] of [[{ token: 'key-new', mac }, wakeUrl], [{ token: 'key-new', mac: otherMac }, '']]) {
        settings.value = { ...before, remoteServer: former }
        settings.value = { ...before, remoteServer: { enabled: true, mode: 'pc', url, token: '' } }
        answer = told
        assert.equal((await pair()).ok, true)
        assert.equal(settings.value.remoteServer.wakeUrl, kept)
        assert.equal(settings.value.remoteServer.fallbackUrl, '', 'an old address at home may be another device by now')
      }
      assert.ok(asked.length && asked.every((header) => !header.includes('key-before')), 'the old key was sent nowhere')
      const { wakeUrlFor } = await import('@/modules/remoteServer/protocol.js')
      assert.equal(wakeUrlFor({ url, wakeUrl }, `${url}/`), wakeUrl)
      assert.equal(wakeUrlFor({ url: old, wakeUrl }, url), '')
      assert.equal(wakeUrlFor({ url: '', wakeUrl }, ''), '')
    } finally {
      settings.value = before
      pc.closeAllConnections()
      pc.close()
    }
  })

  await check('a TV brings back the sign-in it renewed, and asks for the PC\'s newer one; a phone does neither', async () => {
    const { SUPPORTS } = await import('@/modules/support.js')
    const { signInNews } = await import('../common/modules/remoteServer/signInNews.js')
    const { exchangeSignIns } = await import('@/modules/remoteServer/client.js')
    const real = { isTV: SUPPORTS.isTV, kept: signInNews.kept, take: signInNews.take }
    const now = Math.floor(Date.now() / 1000)
    const mal = (refresh, days, more = {}) => ({ token: `acc-${refresh}`, refresh, refresh_in: now + days * 86400, reauth: false, viewer: { data: { Viewer: { id: 5, name: 'n' } } }, ...more })
    const onPc = () => host.getAccountsSnapshot().malToken.refresh
    let kept = [mal('tv', 14)]
    const taken = []
    Object.assign(signInNews, { kept: () => kept, take: async (one) => { taken.push(one.refresh); return true } })
    try {
      host.setAccountsSnapshot({ malToken: mal('pc', 0), profiles: [], sync: [] })
      SUPPORTS.isTV = false
      signInNews.renewed(kept[0])
      await exchangeSignIns()
      assert.equal(onPc(), 'pc')
      assert.equal(await signInNews.askNewer(mal('older', -1)), null)

      SUPPORTS.isTV = true
      const { remoteServer } = settings.value
      settings.value = { ...settings.value, remoteServer: { ...remoteServer, url: deadUrl, fallbackUrl: '' } } // the PC is off when it is renewed
      signInNews.renewed(kept[0])
      await exchangeSignIns().catch(() => {})
      settings.value = { ...settings.value, remoteServer }
      assert.equal(onPc(), 'pc')
      await exchangeSignIns()
      assert.equal(onPc(), 'tv', 'brought when the PC is back')
      host.setAccountsSnapshot({ malToken: mal('pc', 0), profiles: [], sync: [] })
      await exchangeSignIns()
      assert.equal(onPc(), 'pc', 'once')

      // Two renewed while the PC is off: both are brought.
      const second = (refresh, days) => mal(refresh, days, { viewer: { data: { Viewer: { id: 6, name: 'm' } } } })
      kept = [mal('tv-a', 14), second('tv-b', 14)]
      settings.value = { ...settings.value, remoteServer: { ...remoteServer, url: deadUrl, fallbackUrl: '' } }
      for (const one of kept) signInNews.renewed(one)
      await exchangeSignIns().catch(() => {})
      const { error } = await syncRemoteProfile({ push: true })
      settings.value = { ...settings.value, remoteServer }
      host.setAccountsSnapshot({ malToken: mal('pc', 0), profiles: [second('pc-b', 0)], sync: [] })
      await exchangeSignIns()
      assert.deepEqual([onPc(), host.getAccountsSnapshot().profiles[0].refresh], ['tv-a', 'tv-b'])

      // An older PC takes none: its newer one for an account refused here is asked for all the same.
      host.setAccountsSnapshot({ malToken: mal('pc', 0), profiles: [second('pc-b-newer', 20)], sync: [] })
      kept = [mal('tv-a2', 14), second('tv-b', 14)]
      const realFetch = globalThis.fetch
      globalThis.fetch = async (url, init) => init?.method === 'POST' && String(url).endsWith('/accounts') ? new Response('{"ok":false}', { status: 404, headers: { 'content-type': 'application/json' } }) : realFetch(url, init)
      try {
        signInNews.renewed(kept[0])
        kept[1].reauth = true
        await exchangeSignIns().catch(() => {})
      } finally { globalThis.fetch = realFetch }
      assert.deepEqual([onPc(), ...new Set(taken)], ['pc', 'pc-b-newer'])
      await exchangeSignIns()
      assert.equal(onPc(), 'tv-a2', 'offered again')
      assert.match(error, /^Could not reach Shiro PC/, 'a PC that is off, in plain words')
      taken.length = 0

      host.setAccountsSnapshot({ malToken: mal('pc-newer', 20), profiles: [], sync: [] })
      kept = [mal('tv', 14, { reauth: true })]
      await exchangeSignIns()
      assert.deepEqual(taken, ['pc-newer'], 'one refused here is asked for there')
    } finally {
      SUPPORTS.isTV = real.isTV
      Object.assign(signInNews, { kept: real.kept, take: real.take })
    }
  })

  await check('"System notifications" off: an episode finished on the PC is told inside the app alone', async () => {
    const { SUPPORTS } = await import('@/modules/support.js')
    const { ANDROID } = await import('@/modules/bridge.js')
    const before = settings.value
    const real = { isAndroid: SUPPORTS.isAndroid, notify: ANDROID.notifyNewRemoteEpisode }
    const shown = []
    let episodes = [{ id: 'one', anilistId: 1, episode: 1, name: 'a.mkv' }]
    const pc = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, episodes }))
    })
    await new Promise((resolve) => pc.listen(0, '127.0.0.1', resolve))
    try {
      SUPPORTS.isAndroid = true
      ANDROID.notifyNewRemoteEpisode = async ({ title }) => { shown.push(title) }
      settings.value = { ...before, remoteNotifyNewEpisodes: true, systemNotify: false, remoteServer: { ...before.remoteServer, enabled: true, mode: 'pc', url: `http://127.0.0.1:${pc.address().port}`, fallbackUrl: '', token: 'tok-notify' } }
      await refreshRemoteLibrary({ force: true })
      const arrives = async (id) => { episodes = [...episodes, { ...episodes[0], id }]; await refreshRemoteLibrary({ force: true }) }
      await arrives('two')
      assert.deepEqual(shown, [])
      settings.value = { ...settings.value, systemNotify: true }
      await arrives('three')
      assert.equal(shown.length, 1)
    } finally {
      SUPPORTS.isAndroid = real.isAndroid
      ANDROID.notifyNewRemoteEpisode = real.notify
      settings.value = before
      pc.closeAllConnections()
      pc.close()
    }
  })

  await check('"Sync app preferences": the rows of both devices stay, and a later choice of notifications is not sent over the PC\'s', async () => {
    const { cache, caches } = await import('@/modules/cache.js')
    const before = settings.value
    const own = (title) => [title, ['Action'], [], [], []]
    const line = (title) => [title, 'TRENDING_DESC', ['TV']]
    const titles = (list) => list.map(([title]) => title).sort()
    try {
      cache.setEntry(caches.GENERAL, 'remoteProfileSync', undefined)
      settings.value = { ...before, rssNotify: ['CURRENT'], homeSections: [line('Trending Now'), line('Isekai')], customSections: [own('Isekai')], rssFeedsNew: [['Key', 'https://t.example/rss?passkey=0123456789abcdef0123']], remoteServer: { ...before.remoteServer, syncSettings: true } }
      markLocalSyncedSettingsBaseline({ homeSections: settings.value.homeSections }) // from a version that knew no more
      host.setProfileSnapshot({ updatedAt: Date.now(), settings: { rssNotify: ['PLANNING'], homeSections: [line('Comedy night'), line('Trending Now')], customSections: [own('Comedy night')] } })
      assert.equal((await syncRemoteProfile()).ok, true)
      assert.deepEqual(settings.value.rssNotify, ['PLANNING'])
      assert.deepEqual(titles(settings.value.customSections), ['Comedy night', 'Isekai'])
      const onPc = host.getProfileSnapshot().settings
      assert.deepEqual(titles(onPc.customSections), ['Comedy night', 'Isekai'])
      assert.deepEqual(titles(settings.value.homeSections), ['Comedy night', 'Isekai', 'Trending Now'])
      assert.ok(!JSON.stringify(onPc).includes('passkey'))
      assert.equal(settings.value.rssFeedsNew.length, 1)
    } finally { settings.value = before }
  })

  await check('the phone as a remote: OK turns a switch, left and right move a slider, Menu opens the menu', async () => {
    const { registerHooks } = await import('node:module')
    const names = ['remoteConnectedDevices', 'remoteLibraryEpisodes', 'remoteServerEnabled', 'remoteHandoffState']
    const clientStandIn = `import { writable } from 'simple-store-svelte'
      export const ${names.map((name) => `${name} = writable(null)`).join(', ')}
      export const onRemoteCastCommand = (fn) => { globalThis.__cast = fn }
      ${['refreshRemoteLibrary', 'playRemoteEpisode', 'sendCastCommand', 'flushRemoteProgressPush', 'publishPlaybackHandoff'].map((name) => `export const ${name} = () => {}`).join('\n')}`
    const hooks = registerHooks({
      resolve: (specifier, context, next) => {
        if (specifier === './client.js' && String(context.parentURL).endsWith('tvCast.js?remote')) return next(`data:text/javascript,${encodeURIComponent(clientStandIn.replace("'simple-store-svelte'", `'${import.meta.resolve('simple-store-svelte')}'`))}`, context)
        if (specifier === 'svelte-sonner') return { url: 'data:text/javascript,' + encodeURIComponent('export const toast = Object.assign(() => {}, { success () {}, info () {}, message () {}, warning () {}, error: (title) => { globalThis.__castTold?.push(title) } })'), shortCircuit: true }
        if (/hostBridge\.js$/.test(specifier)) return { url: 'data:text/javascript,' + encodeURIComponent('export const remoteHostStatus = { subscribe: (fn) => { fn(null); return () => {} } }'), shortCircuit: true }
        return next(specifier, context)
      }
    })
    const real = Object.fromEntries(['document', 'HTMLElement', 'KeyboardEvent', 'Event'].map((name) => [name, globalThis[name]]))
    class Control extends EventTarget {
      constructor (fields) { super(); Object.assign(this, { tagName: 'INPUT', isConnected: true, getAttribute: () => null, clicks: 0, changes: 0, ...fields }); this.addEventListener('change', () => { this.changes++ }) }
      click () { this.clicks++ }
    }
    try {
      globalThis.HTMLElement = Control
      globalThis.Event = real.Event
      globalThis.KeyboardEvent = class extends real.Event { constructor (type, init) { super(type, init); this.key = init.key; this.code = init.code } }
      const { initTvCastReceiver } = await import('../common/modules/remoteServer/tvCast.js?remote')
      initTvCastReceiver()
      const press = async (key) => { globalThis.__cast({ command: 'dpad', payload: { key } }); await new Promise((resolve) => setTimeout(resolve, 5)) }
      const focus = (control) => { globalThis.document = { ...real.document, activeElement: control, body: {} }; return control }

      const toggle = focus(new Control({ type: 'checkbox' }))
      await press('ok')
      assert.equal(toggle.clicks, 1)
      const slider = focus(new Control({ type: 'range', min: '0', max: '10', step: '2', value: '8' }))
      for (const key of ['right', 'right', 'left']) await press(key)
      assert.deepEqual([slider.value, slider.changes], ['8', 2], 'not past its end')
      // One that an older version sends at its end, without its length: it stays finished here.
      const { setAnimeProgress, getAnimeProgress } = await import('@/modules/anime/animeprogress.js')
      const withShow = registerHooks({
        resolve: (specifier, context, next) => {
          if (/TorrentModal\.svelte$/.test(specifier)) return { url: 'data:text/javascript,' + encodeURIComponent('export const playAnime = () => {}'), shortCircuit: true }
          return /anilist\/anilist\.js$/.test(specifier) ? { url: 'data:text/javascript,' + encodeURIComponent('export const anilistClient = { searchIDSingle: async () => ({ data: { Media: { id: 5151, duration: 24, title: {} } } }) }'), shortCircuit: true } : next(specifier, context)
        }
      })
      try {
        setAnimeProgress({ mediaId: 5151, episode: 1, currentTime: 1420, safeduration: 1420 })
        for (const episode of [1, 2]) {
          globalThis.__cast({ command: 'playEpisode', payload: { anilistId: 5151, episode, startTime: 1420 }, fromDeviceName: 'My phone' })
          await new Promise((resolve) => setTimeout(resolve, 20))
        }
        assert.equal(getAnimeProgress({ mediaId: 5151, episode: 1 }).safeduration, 1420)
        assert.equal(getAnimeProgress({ mediaId: 5151, episode: 2 }), undefined)
      } finally { withShow.deregister() }
      // An episode sent here that cannot be found is said on this screen: the phone only knows that it arrived.
      const told = globalThis.__castTold = []
      try {
        for (const command of ['playEpisode', 'openShow', 'playRelease']) {
          globalThis.__cast({ command, payload: { title: 'Show', episode: 2 }, fromDeviceName: 'My phone' })
          await new Promise((resolve) => setTimeout(resolve, 20))
        }
      } finally { delete globalThis.__castTold }
      assert.equal(told.length, 3)
      assert.ok(told.every((title) => title.includes('My phone')))
      // In the player: with its controls hidden an arrow seeks and moves nothing, with them shown it only moves.
      const { page } = await import('@/modules/navigation.js')
      const seen = { seeks: 0, moves: 0, hidden: true }
      const player = focus(new Control({ tagName: 'DIV' }))
      player.addEventListener('keydown', (e) => {
        if (e.code === 'ArrowLeft') queueMicrotask(() => { if (seen.hidden) { e.preventDefault(); seen.seeks++ } }) // svelte-keybinds
        if (e.key === 'ArrowLeft') { e.preventDefault(); seen.moves++ } // click.js
      })
      const pageBefore = page.value
      try {
        page.set(page.PLAYER)
        await press('left')
        await new Promise((resolve) => setTimeout(resolve, 20))
        assert.deepEqual([seen.seeks, seen.moves], [1, 0])
        seen.hidden = false
        await press('left')
        await new Promise((resolve) => setTimeout(resolve, 20))
        assert.deepEqual([seen.seeks, seen.moves], [1, 1])
      } finally { page.set(pageBefore) }
      let menus = 0
      globalThis.window.__shiroOpenContextMenu = () => { menus++; return true }
      await press('menu')
      assert.equal(menus, 1)
    } finally {
      hooks.deregister()
      Object.assign(globalThis, real)
      delete globalThis.window.__shiroOpenContextMenu
      delete globalThis.__cast
    }
  })

  await check('QR scan: a refused camera is told to the viewer, a closed scanner is not', async () => {
    const { registerHooks } = await import('node:module')
    const told = []
    globalThis.__scanToast = { error: (title, opts) => { told.push(`${title} ${opts?.description || ''}`) } }
    // The PC side is not needed to scan, and does not load with the small settings module these tests run with.
    const standIns = {
      '@/modules/remoteServer/hostBridge.js': 'data:text/javascript,export const autoConfigureWol = async () => null',
      'svelte-sonner': 'data:text/javascript,export const toast = globalThis.__scanToast'
    }
    const hooks = registerHooks({
      resolve: (specifier, context, next) => standIns[specifier]
        ? { url: standIns[specifier], shortCircuit: true }
        : next(specifier, context)
    })
    const { ANDROID } = await import('@/modules/bridge.js')
    const { scanShiroPairingQr } = await import('@/modules/remoteServer/setupActions.js')
    hooks.deregister()
    const realScan = ANDROID.scanQrCode
    try {
      ANDROID.scanQrCode = async () => ({ cancelled: true, content: '' })
      assert.equal(await scanShiroPairingQr(), false)
      assert.equal(told.length, 0)
      ANDROID.scanQrCode = async () => ({ cancelled: true, error: 'Camera permission denied' })
      assert.equal(await scanShiroPairingQr(), false)
      assert.equal(told.length, 1)
      assert.match(told[0], /camera/i)
    } finally {
      ANDROID.scanQrCode = realScan
      delete globalThis.__scanToast
    }
  })
} finally {
  await host.stop()
  try { mockIndexServer.close() } catch {}
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`remote-client-selftest: ok (${passed} checks passed)`)
process.exit(0) // the app's own hourly timers, loaded by these checks, would keep it open
