/**
 * Live integration selftest for the real Remote Companion client (`common/modules/remoteServer/client.js`)
 * against a live loopback Shiru PC Remote Host (`electron/src/main/remoteHost/server.js`).
 *
 * Covers H7:
 *  1. 6-digit pairing via `pairWithRemoteServer` & live `refreshRemoteLibrary`
 *  2. Automatic primary-down -> fallback URL failover (`remoteServerActiveUrl.usingFallback === true`)
 *  3. Offline progress queue (`queueRemoteProgressPush` + `replayOfflineProgressQueue` + `syncRemoteProgress`)
 *  4. Profile & signed-out `localList` sync (`syncRemoteProfile`)
 *  5. Live Cast command & Playback Handoff over `/remote/v1/handoff` & `/remote/v1/cast`
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/remote-client-selftest.mjs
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

const { settings } = await import('@/modules/settings.js')
const { localList } = await import('@/modules/localList/index.js')
const {
  pairWithRemoteServer,
  refreshRemoteLibrary,
  testRemoteServerConnection,
  wakeRemotePc,
  updateRemoteNetworkTransport,
  remoteServerState,
  remoteLibraryEpisodes,
  remoteServerActiveUrl,
  queueRemoteProgressPush,
  flushRemoteProgressPush,
  replayOfflineProgressQueue,
  syncRemoteProgress,
  syncRemoteProfile,
  applyRemoteSyncedProfile,
  publishPlaybackHandoff,
  sendCastCommand
} = await import('@/modules/remoteServer/client.js')
import { createRemoteHostServer } from '../electron/src/main/remoteHost/server.js'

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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-remote-client-test-'))
const videoPath = path.join(tmp, '[SubsPlease] Frieren - 01 (1080p).mkv')
fs.writeFileSync(videoPath, Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'))

const port = await freePort()
const deadPort = await freePort()
let lastProgressUpdate = null
let lastProfileUpdate = null

const host = createRemoteHostServer({
  port,
  exposeMode: 'local',
  enableDiscovery: false,
  serverName: 'Test Shiru PC',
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
    assert.equal(paired.serverName, 'Test Shiru PC')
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

  await check('syncRemoteProfile syncs shared display/release settings by default and respects syncSettings: false opt-out', async () => {
    localList.entry({ id: 154587, status: 'CURRENT', episode: 4, score: 90 })
    settings.value = {
      ...settings.value,
      subtitleLanguage: 'eng',
      rssQuality: '1080',
      chineseAnime: 'popular',
      homeSections: ['Continue Watching', 'Popular This Season'],
      presetTheme: 'default-amoled',
      torrentPort: 45123,
      seasonal: { ...(settings.value.seasonal || {}), resolution: '1080', autoGrab: true, downloadPath: 'D:\\LocalOnly', perShow: { '154587': { whenAvailable: [5] } } }
    }
    const pushed = await syncRemoteProfile({ push: true })
    assert.equal(pushed.ok, true)
    assert.ok(lastProfileUpdate, 'host onProfileUpdate callback fired')
    assert.equal(lastProfileUpdate.settings.subtitleLanguage, 'eng')
    assert.equal(lastProfileUpdate.settings.rssQuality, '1080')
    assert.equal(lastProfileUpdate.settings.chineseAnime, 'popular')
    assert.deepEqual(lastProfileUpdate.settings.homeSections, ['Continue Watching', 'Popular This Season'])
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
        homeSections: ['Continue Watching'],
        seasonal: { resolution: '720', groups: ['SubsPlease'], autoGrab: false, downloadPath: 'Z:\\Ignored' }
      }
    })
    assert.equal(applied, true)
    assert.equal(settings.value.chineseAnime, 'hide')
    assert.equal(settings.value.adult, 'adult')
    assert.equal(settings.value.cards, 'full')
    assert.deepEqual(settings.value.homeSections, ['Continue Watching'])
    assert.equal(settings.value.seasonal.resolution, '720')
    assert.deepEqual(settings.value.seasonal.groups, ['SubsPlease'])
    assert.equal(settings.value.seasonal.autoGrab, true, 'remote profile must not clobber local seasonal.autoGrab')
    assert.equal(settings.value.seasonal.downloadPath, 'D:\\LocalOnly', 'remote profile must not clobber local seasonal.downloadPath')
  })

  await check('publishPlaybackHandoff and live SSE sendCastCommand deliver to connected TV device', async () => {
    const token = settings.value.remoteServer.token
    // Open a real SSE listener acting as a paired Shiru TV so we verify end-to-end event delivery.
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
} finally {
  await host.stop()
  fs.rmSync(tmp, { recursive: true, force: true })
}

console.log(`remote-client-selftest: ok (${passed} checks passed)`)
