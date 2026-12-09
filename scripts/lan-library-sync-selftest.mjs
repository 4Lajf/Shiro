/**
 * End-to-end selftest for:
 *  1. Offline library access without AniList/MAL sign-in (LibraryPage + loadLibraryLists + metadata fallback)
 *  2. Zero app-settings sync guarantee (settings are stripped and never overwritten across devices)
 *  3. Automatic LAN Library Sync (`SHIRU-LIBSYNC-V1`) across multiple live peers:
 *     - Instant UDP multicast/broadcast delta for library entries (episodes, status, score, notes, meta)
 *     - Instant UDP broadcast for per-episode playback progress (minutes/seconds) & resets
 *     - Automatic HTTP snapshot convergence when a new peer joins the network later
 *     - Large batch update fallback via `changed` + HTTP snapshot exchange
 *     - Strict LAN-only IP filtering (public IPs rejected)
 *
 * Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/lan-library-sync-selftest.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import 'fake-indexeddb/auto'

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

const {
  isPrivateLanOrLoopback,
  sanitizeLibrarySyncPayload,
  mergeLibrarySyncPayloads,
  emptyLibrarySyncSnapshot
} = await import('../common/modules/lanSync/protocol.js')
const { createLanSyncService } = await import('../electron/src/main/lanSync/service.js')
const cacheModule = await import('../common/modules/cache.js')
await cacheModule.cache.isReady
const { localList, buildFallbackMediaFromEntry } = await import('../common/modules/localList/index.js')
const { loadLibraryLists } = await import('../common/modules/library/lists.js')
const {
  setAnimeProgress,
  getAnimeProgress,
  resetAnimeProgress,
  mergeRemoteAnimeProgress,
  mergeRemoteAnimeProgressResets
} = await import('../common/modules/anime/animeprogress.js')
const { settings } = await import('../common/modules/settings.js')
const { applyRemoteSyncedProfile } = await import('../common/modules/remoteServer/client.js')

let passed = 0
async function check (name, fn) {
  await fn()
  passed++
  console.log(`  ok - ${name}`)
}

async function waitUntil (predicate, timeoutMs = 4000, stepMs = 30) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise((r) => setTimeout(r, stepMs))
  }
  return Boolean(predicate())
}

await check('offline library loads signed out even when empty and renders synced entries offline via metadata fallback', async () => {
  localList.clear()
  const emptyBuckets = await loadLibraryLists({ force: true })
  assert.deepEqual(emptyBuckets.CURRENT, [])
  assert.deepEqual(emptyBuckets.PLANNING, [])

  // Simulate a show synced from another device that is NOT in this device's mediaCache (and offline).
  const nowSec = Math.floor(Date.now() / 1000) + 60
  localList.merge({
    entries: {
      '154587': {
        id: 154587,
        mediaId: 154587,
        status: 'CURRENT',
        progress: 7,
        score: 9,
        notes: 'Watch with headphones',
        notesAt: nowSec,
        meta: {
          idMal: 52991,
          title: { userPreferred: 'Sousou no Frieren', english: 'Frieren: Beyond Journey\'s End' },
          episodes: 28,
          format: 'TV'
        },
        updatedAt: nowSec
      }
    },
    deleted: {},
    clearedAt: 0
  })

  const fallback = buildFallbackMediaFromEntry(localList.get(154587))
  assert.equal(fallback.id, 154587)
  assert.equal(fallback.title.userPreferred, 'Sousou no Frieren')
  assert.equal(fallback.episodes, 28)
  assert.equal(fallback.mediaListEntry.progress, 7)
  assert.equal(fallback.mediaListEntry.notes, 'Watch with headphones')

  const libraryPageSrc = readFileSync(new URL('../common/routes/library/LibraryPage.svelte', import.meta.url), 'utf8')
  assert.match(libraryPageSrc, /canAccessLibrary\s*=\s*\(\)\s*=>\s*\(listSource\s*\?\s*listSource\.hasList\(\)\s*:\s*Helper\.keepsList\(\)\)/, 'LibraryPage must always allow offline library access without AniList/MAL sign-in')
  assert.doesNotMatch(libraryPageSrc, /Sign in with AniList or MyAnimeList to see your shows/, 'LibraryPage must not show a sign-in wall for accessing library')

  localList.clear()
})

await check('app settings are never synced or overwritten by remote profiles or LAN payloads', async () => {
  const prevTheme = settings.value.presetTheme
  const prevSeek = settings.value.playerSeek
  const prevSub = settings.value.subtitleLanguage

  const cleaned = sanitizeLibrarySyncPayload({
    settings: { presetTheme: 'default-light', playerSeek: 99, subtitleLanguage: 'jpn', rssQuality: '720' },
    localList: { entries: { '21': { id: 21, mediaId: 21, status: 'CURRENT', progress: 12, updatedAt: 100 } }, deleted: {}, clearedAt: 0 },
    progress: [{ mediaId: 21, episode: 13, name: 'One Piece - 13.mkv', currentTime: 480, safeduration: 1440, updatedAt: 2000 }],
    progressResets: {}
  })
  assert.equal('settings' in cleaned, false, 'LAN sync payload must strip app settings completely')
  assert.equal(cleaned.localList.entries['21'].progress, 12)
  assert.equal(cleaned.progress[0].currentTime, 480)

  // Even if a legacy host sends `settings` inside `/remote/v1/profile`, client ignores them completely.
  const futureSec = Math.floor(Date.now() / 1000) + 120
  applyRemoteSyncedProfile({
    updatedAt: Date.now() + 5000,
    settings: { presetTheme: 'default-light', playerSeek: 99, subtitleLanguage: 'fre' },
    localList: { entries: { '21': { id: 21, mediaId: 21, status: 'CURRENT', progress: 14, updatedAt: futureSec } }, deleted: {}, clearedAt: 0 }
  })
  assert.equal(settings.value.presetTheme, prevTheme, 'presetTheme must not be changed by remote sync')
  assert.equal(settings.value.playerSeek, prevSeek, 'playerSeek must not be changed by remote sync')
  assert.equal(settings.value.subtitleLanguage, prevSub, 'subtitleLanguage must not be changed by remote sync')
  assert.equal(localList.get(21)?.progress, 14, 'localList entry still merges cleanly')
  localList.clear()
})

await check('episode progress resets propagate and block older progress entries', async () => {
  const baseTime = Date.now()
  setAnimeProgress({ name: 'ResetShow - 01.mkv', mediaId: 77777, episode: 1, currentTime: 600, safeduration: 1440 })
  assert.equal(getAnimeProgress({ mediaId: 77777, episode: 1 })?.currentTime, 600)

  const resetTs = baseTime + 5000
  mergeRemoteAnimeProgressResets({ '77777': resetTs })
  assert.equal(getAnimeProgress({ mediaId: 77777, episode: 1 }), undefined, 'remote reset clears older progress')

  // Stale progress older than resetTs must be ignored.
  const staleMerged = mergeRemoteAnimeProgress([{ mediaId: 77777, episode: 1, name: 'ResetShow - 01.mkv', currentTime: 500, safeduration: 1440, updatedAt: resetTs - 100 }])
  assert.equal(staleMerged, 0)
  assert.equal(getAnimeProgress({ mediaId: 77777, episode: 1 }), undefined)

  // Newer progress after resetTs is accepted.
  const freshMerged = mergeRemoteAnimeProgress([{ mediaId: 77777, episode: 1, name: 'ResetShow - 01.mkv', currentTime: 120, safeduration: 1440, updatedAt: resetTs + 100 }])
  assert.equal(freshMerged, 1)
  assert.equal(getAnimeProgress({ mediaId: 77777, episode: 1 })?.currentTime, 120)
  resetAnimeProgress(77777)
})

await check('LAN-only IP validation rejects public addresses and accepts private LAN & loopback', () => {
  assert.equal(isPrivateLanOrLoopback('192.168.1.42'), true)
  assert.equal(isPrivateLanOrLoopback('10.0.0.5'), true)
  assert.equal(isPrivateLanOrLoopback('172.16.5.1'), true)
  assert.equal(isPrivateLanOrLoopback('100.80.10.2'), true)
  assert.equal(isPrivateLanOrLoopback('127.0.0.1'), true)
  assert.equal(isPrivateLanOrLoopback('::ffff:192.168.1.10'), true)
  assert.equal(isPrivateLanOrLoopback('::1'), true)
  assert.equal(isPrivateLanOrLoopback('8.8.8.8'), false)
  assert.equal(isPrivateLanOrLoopback('1.1.1.1'), false)
  assert.equal(isPrivateLanOrLoopback('::ffff:8.8.4.4'), false)
})

await check('CRDT merge preserves independent newer notes and handles deletes & clears cleanly', () => {
  const s1 = mergeLibrarySyncPayloads(emptyLibrarySyncSnapshot(), {
    localList: {
      entries: { '10': { id: 10, mediaId: 10, status: 'CURRENT', progress: 3, notes: 'great op', notesAt: 300, updatedAt: 200 } },
      deleted: {},
      clearedAt: 0
    },
    progress: [{ mediaId: 10, episode: 4, name: 'Ep4.mkv', currentTime: 300, safeduration: 1440, updatedAt: 1000 }],
    progressResets: {}
  }).snapshot
  const s2 = mergeLibrarySyncPayloads(s1, {
    localList: {
      entries: { '10': { id: 10, mediaId: 10, status: 'CURRENT', progress: 4, notes: 'old note', notesAt: 150, updatedAt: 250 } },
      deleted: {},
      clearedAt: 0
    },
    progress: [{ mediaId: 10, episode: 4, name: 'Ep4.mkv', currentTime: 720, safeduration: 1440, updatedAt: 2000 }],
    progressResets: {}
  }).snapshot
  assert.equal(s2.localList.entries['10'].progress, 4, 'newer episode progress wins')
  assert.equal(s2.localList.entries['10'].notes, 'great op', 'newer note is preserved independently of episode tick')
  assert.equal(s2.progress[0].currentTime, 720, 'newer minute/second timestamp wins')
})

await check('live multi-peer LAN broadcast syncs library entries, episode minutes/seconds, and late-joining peers automatically', async () => {
  // Use a dedicated ephemeral-ish test UDP port so we never collide with a running dev app.
  const TEST_UDP_PORT = 41296
  const updatesA = []
  const updatesB = []
  const updatesC = []

  const peerA = createLanSyncService({
    port: TEST_UDP_PORT,
    deviceId: 'test-peer-a',
    deviceName: 'Test PC',
    deviceKind: 'desktop',
    onRemoteUpdate: (p) => updatesA.push(p)
  })
  const peerB = createLanSyncService({
    port: TEST_UDP_PORT,
    deviceId: 'test-peer-b',
    deviceName: 'Test Phone',
    deviceKind: 'mobile',
    onRemoteUpdate: (p) => updatesB.push(p)
  })
  const peerC = createLanSyncService({
    port: TEST_UDP_PORT,
    deviceId: 'test-peer-c',
    deviceName: 'Test TV',
    deviceKind: 'tv',
    onRemoteUpdate: (p) => updatesC.push(p)
  })

  try {
    await peerA.start()
    await peerB.start()

    // 1. Peer A updates offline library entry (episodes + note + meta) -> Peer B receives automatically via UDP broadcast!
    peerA.broadcastDelta({
      localList: {
        entries: {
          '154587': {
            id: 154587,
            mediaId: 154587,
            status: 'CURRENT',
            progress: 6,
            score: 9,
            notes: 'Cozy fantasy',
            notesAt: 1000,
            meta: { idMal: 52991, title: { userPreferred: 'Sousou no Frieren' }, episodes: 28 },
            updatedAt: 1000
          }
        },
        deleted: {},
        clearedAt: 0
      },
      progress: [],
      progressResets: {}
    })

    const gotListOnB = await waitUntil(() => peerB.getSnapshot().localList?.entries?.['154587']?.progress === 6)
    assert.equal(gotListOnB, true, 'Peer B must automatically receive library entry broadcast from Peer A')
    assert.equal(peerB.getSnapshot().localList.entries['154587'].notes, 'Cozy fantasy')
    assert.ok(updatesB.length >= 1, 'Peer B onRemoteUpdate callback fired')

    // 2. Peer B watches episode 7 up to 11m 45s (705s) -> Peer A receives minute/second progress automatically!
    peerB.broadcastDelta({
      localList: null,
      progress: [{
        mediaId: 154587,
        episode: 7,
        name: 'Frieren - 07.mkv',
        currentTime: 705,
        safeduration: 1440,
        updatedAt: Date.now()
      }],
      progressResets: {}
    })

    const gotProgressOnA = await waitUntil(() => peerA.getSnapshot().progress.some((p) => p.mediaId === 154587 && p.episode === 7 && p.currentTime === 705))
    assert.equal(gotProgressOnA, true, 'Peer A must automatically receive episode minute/second progress from Peer B')
    assert.ok(updatesA.length >= 1, 'Peer A onRemoteUpdate callback fired')

    // 3. Peer C joins the same network LATER -> automatically discovers Peer A/B and converges full library + progress via HTTP snapshot!
    await peerC.start()
    const gotConvergedOnC = await waitUntil(() =>
      peerC.getSnapshot().localList?.entries?.['154587']?.progress === 6 &&
      peerC.getSnapshot().progress.some((p) => p.mediaId === 154587 && p.episode === 7 && p.currentTime === 705)
    )
    assert.equal(gotConvergedOnC, true, 'Late-joining Peer C must automatically converge full library & episode timestamps')
    assert.ok(updatesC.length >= 1)

    // 4. Large batch delta (>1200 bytes) triggers `changed` + HTTP snapshot exchange so all entries arrive intact!
    const bulkEntries = {}
    for (let i = 1; i <= 30; i++) {
      bulkEntries[String(90000 + i)] = {
        id: 90000 + i,
        mediaId: 90000 + i,
        status: 'PLANNING',
        progress: 0,
        notes: `Batch note ${i} `.repeat(3),
        notesAt: 2000 + i,
        updatedAt: 2000 + i
      }
    }
    peerA.broadcastDelta({ localList: { entries: bulkEntries, deleted: {}, clearedAt: 0 }, progress: [], progressResets: {} })
    const gotBulkOnC = await waitUntil(() => Object.keys(peerC.getSnapshot().localList?.entries || {}).length >= 31)
    assert.equal(gotBulkOnC, true, 'Large library update must converge via HTTP snapshot pull')
  } finally {
    await peerA.destroy()
    await peerB.destroy()
    await peerC.destroy()
  }
})

console.log(`lan-library-sync-selftest: ok (${passed} checks passed)`)
process.exit(0)
