/**
 * End-to-end selftest for:
 *  1. Offline library access without AniList/MAL sign-in (LibraryPage + loadLibraryLists + metadata fallback)
 *  2. Zero app-settings sync guarantee (settings are stripped and never overwritten across devices)
 *  3. Automatic LAN Library Sync (`SHIRO-LIBSYNC-V1`) across multiple live peers:
 *     - Instant UDP multicast/broadcast delta for library entries (episodes, status, score, notes, meta)
 *     - Instant UDP broadcast for per-episode playback progress (minutes/seconds) & resets
 *     - Automatic HTTP snapshot convergence when a new peer joins the network later
 *     - Large batch update fallback via `changed` + HTTP snapshot exchange
 *     - Strict LAN-only IP filtering (public IPs rejected)
 *  4. "My calendar" watch schedules (`watchCalendar`): validation, limits, tombstones, register merges, compact deltas,
 *     and live delivery between peers
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/lan-library-sync-selftest.mjs
 */
import assert from 'node:assert/strict'
import http from 'node:http'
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
  emptyLibrarySyncSnapshot,
  parseLanSyncPacket,
  sanitizeWatchPlan,
  sanitizeWatchCalendar,
  mergeWatchCalendars,
  diffWatchCalendarSnapshots,
  sanitizeLocalNotes,
  mergeLocalNotes,
  diffLocalNotesSnapshots,
  detectWatchCalendarConflicts,
  MAX_CALENDAR_PLANS,
  MAX_CALENDAR_EXCEPTIONS,
  MAX_CALENDAR_DELETED,
  LAN_SYNC_MAGIC
} = await import('../common/modules/lanSync/protocol.js')
const { nextPlanTimestamp, nextFieldTimestamp, deleteTimestamp } = await import('../common/modules/seasonal/watchCalendarCore.js')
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

await check('a synced position never lands on another episode that was saved under the same name', () => {
  const name = 'Same Name - 1'
  setAnimeProgress({ name, mediaId: 88801, episode: 1, currentTime: 300, safeduration: 1440 })
  assert.equal(mergeRemoteAnimeProgress([{ name, mediaId: 88802, episode: 1, currentTime: 900, safeduration: 1440, updatedAt: Date.now() + 1000 }]), 1)
  assert.equal(getAnimeProgress({ mediaId: 88801, episode: 1 }).currentTime, 300, 'the other show keeps its own')
  assert.equal(getAnimeProgress({ mediaId: 88802, episode: 1 })?.currentTime, 900, 'and the synced one is kept')
  assert.equal(getAnimeProgress({ name, mediaId: 88803, episode: 1 }), undefined, 'nor is it read for a third')
  // A file saved before its show was known is still the same file.
  setAnimeProgress({ name: 'Unknown.mkv', currentTime: 10, safeduration: 1440 })
  mergeRemoteAnimeProgress([{ name: 'Unknown.mkv', mediaId: 88804, episode: 2, currentTime: 50, safeduration: 1440, updatedAt: Date.now() + 1000 }])
  assert.equal(getAnimeProgress({ name: 'Unknown.mkv' }).mediaId, 88804)
  for (const id of [88801, 88802, 88804]) resetAnimeProgress(id)
})

await check('progress resets: years of rewatches reach a device that joins late, a wave of them made at once does not', () => {
  const day = 24 * 60 * 60_000
  const now = Date.now()
  const old = (id) => ({ name: `s${id}`, mediaId: id, episode: 1, currentTime: 1400, safeduration: 1440, updatedAt: now - 500 * day })
  const phone = { ...emptyLibrarySyncSnapshot(), progress: Array.from({ length: 40 }, (_, i) => old(i + 1)) }
  const years = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [String(i + 1), now - (i + 2) * 5 * day]))
  const joined = mergeLibrarySyncPayloads(phone, { progressResets: years })
  assert.equal(Object.keys(joined.snapshot.progressResets).length, 40)
  assert.equal(joined.snapshot.progress.length, 0, 'the old positions are gone')
  const wave = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [String(i + 1), now - i * 60_000]))
  const refused = mergeLibrarySyncPayloads(phone, { progressResets: { ...wave, 30: now - 30 * day } })
  assert.deepEqual(Object.keys(refused.snapshot.progressResets), ['30'], 'the wave is refused, the one beside it is taken')
  assert.equal(refused.snapshot.progress.length, 39)
  // Dates in the future are taken as now, so they are a wave too.
  const ahead = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [String(i + 1), now + (i + 1) * 30 * day]))
  assert.equal(mergeLibrarySyncPayloads(phone, { progressResets: ahead }).snapshot.progress.length, 40)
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

    // A page open in a browser on this network neither reads the library nor writes to it; the other apps send no such headers.
    {
      const at = `http://127.0.0.1:${peerA.getStatus().syncPort}/lansync/v1`
      const ask = (path, method, headers) => new Promise((resolve, reject) => {
        const req = http.request(`${at}/${path}`, { method, headers }, (res) => { res.resume(); resolve(res.statusCode) })
        req.on('error', reject)
        req.end(method === 'POST' ? '{}' : undefined)
      })
      const json = { 'content-type': 'application/json' }
      for (const web of [{ origin: 'https://example.com' }, { 'sec-fetch-site': 'cross-site' }]) {
        assert.equal(await ask('snapshot', 'GET', web), 403)
        assert.equal(await ask('merge', 'POST', { ...json, ...web }), 403)
      }
      assert.equal(await ask('merge', 'POST', { 'content-type': 'text/plain' }), 415)
      assert.equal(await ask('snapshot', 'GET', {}), 200)
    }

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

// ---------------------------------------------------------------------------------------------------------------------
// "My calendar" watch schedules (`watchCalendar`)
// ---------------------------------------------------------------------------------------------------------------------

/** A valid watch schedule; `o` overrides fields (undefined removes one). */
function calPlan (o = {}) {
  const plan = {
    id: 'local:101',
    mediaId: 101,
    owner: 'local',
    kind: 'weekly',
    weekdays: [2, 5],
    time: '20:00',
    episodesPerSession: 2,
    progressMode: 'plan',
    nextEpisode: 5,
    nextEpisodeUpdatedAt: 1000,
    startDate: '2026-11-30',
    exceptions: {},
    meta: { title: { userPreferred: 'Alpha' }, episodes: 12 },
    createdAt: 1000,
    updatedAt: 1000,
    ...o
  }
  for (const k of Object.keys(plan)) if (plan[k] === undefined) delete plan[k]
  return plan
}
const cal = (...plans) => ({ version: 1, plans: Object.fromEntries(plans.map((p) => [p.id, p])), deleted: {} })

await check('watchCalendar: permanent id validated against the show, owner may differ after a rebind', () => {
  assert.ok(sanitizeWatchPlan(calPlan()))
  assert.ok(sanitizeWatchPlan(calPlan({ id: 'ani:5:101' })))
  assert.ok(sanitizeWatchPlan(calPlan({ id: 'mal:9:101', owner: 'mal:9' })))
  assert.equal(sanitizeWatchPlan(calPlan({ owner: 'ani:7' })).id, 'local:101', 'a rebound schedule keeps its first id')
  assert.equal(sanitizeWatchPlan(calPlan({ id: 'local:102' })), null, 'the id names another show')
  assert.equal(sanitizeWatchPlan(calPlan({ id: 'ani:x:101' })), null)
  assert.equal(sanitizeWatchPlan(calPlan({ id: '__proto__' })), null)
  assert.equal(sanitizeWatchPlan(calPlan({ owner: 'google:1' })), null)
  assert.equal(sanitizeWatchPlan(calPlan({ weekdays: [] })), null)
  assert.equal(sanitizeWatchPlan(calPlan({ kind: 'once', date: '2026-02-30' })), null)
  assert.equal(sanitizeWatchPlan(calPlan({ time: '25:00' })), null)
  assert.equal(sanitizeWatchPlan(calPlan({ startDate: undefined })), null)
  assert.equal(sanitizeWatchPlan(calPlan({ createdAt: 0 })), null)
  assert.equal(sanitizeWatchPlan(calPlan({ progressMode: 'other' })), null)
  const clean = sanitizeWatchPlan(calPlan({ episodesPerSession: 40, weekdays: [5, 2, 9, 2], time: null, extra: 'x', exceptions: { bad: { action: 'skip', updatedAt: 5 }, '2026-12-08': { action: 'skip', updatedAt: 1500 }, '2026-12-11': { action: 'nope', updatedAt: 5 } } }))
  assert.equal(clean.episodesPerSession, 12)
  assert.deepEqual(clean.weekdays, [2, 5])
  assert.equal(clean.time, null)
  assert.equal('extra' in clean, false)
  assert.deepEqual(Object.keys(clean.exceptions), ['2026-12-08'])
  const anyPlan = sanitizeWatchPlan(calPlan({ episodesPerSession: null, exceptions: { 'add:2026-12-10': { action: 'add', episodes: null, updatedAt: 1500 } } }))
  assert.equal(anyPlan.episodesPerSession, null)
  assert.equal(anyPlan.exceptions['add:2026-12-10'].episodes, null)
  assert.equal(sanitizeWatchPlan(calPlan({ progressMode: 'list' })).nextEpisode, undefined, 'list schedules carry no next episode')
})

await check('watchCalendar: limits (200 schedules, 60 exceptions by day then key, 500 tombstones)', () => {
  const plans = []
  for (let i = 1; i <= MAX_CALENDAR_PLANS + 5; i++) plans.push(calPlan({ id: `local:${i}`, mediaId: i, updatedAt: 1000 + i }))
  const big = sanitizeWatchCalendar({ plans })
  assert.equal(Object.keys(big.plans).length, MAX_CALENDAR_PLANS)
  assert.equal(big.plans['local:1'], undefined, 'the oldest schedules go first')
  assert.ok(big.plans[`local:${MAX_CALENDAR_PLANS + 5}`])

  const exceptions = {}
  for (let d = 1; d <= 31; d++) {
    const day = `2026-12-${String(d).padStart(2, '0')}`
    exceptions[day] = { action: 'skip', updatedAt: 2000 + d }
    exceptions[`add:${day}`] = { action: 'add', updatedAt: 3000 + d }
    if (d <= 8) exceptions[`2026-11-${String(d + 10).padStart(2, '0')}`] = { action: 'move', toDate: '2027-01-0' + (d % 9 || 1), updatedAt: 4000 + d }
  }
  const pruned = sanitizeWatchPlan(calPlan({ exceptions }))
  const keys = Object.keys(pruned.exceptions)
  assert.equal(keys.length, MAX_CALENDAR_EXCEPTIONS)
  assert.ok(keys.includes('2026-11-11'), 'a move into January is kept by its new day')
  assert.ok(!keys.includes('2026-12-01') && !keys.includes('add:2026-12-01'), 'the oldest days go')
  const effective = (k) => pruned.exceptions[k].toDate || k.replace(/^add:/, '')
  const minKept = keys.map(effective).sort()[0]
  assert.ok(Object.keys(exceptions).filter((k) => !keys.includes(k)).every((k) => (exceptions[k].toDate || k.replace(/^add:/, '')) <= minKept))
  // The same 60 on every device, whichever order they arrive in.
  const reversed = Object.fromEntries(Object.entries(exceptions).reverse())
  assert.deepEqual(Object.keys(sanitizeWatchPlan(calPlan({ exceptions: reversed })).exceptions).sort(), keys.slice().sort())
  const viaMerge = mergeWatchCalendars(cal(calPlan({ exceptions: Object.fromEntries(Object.entries(exceptions).slice(0, 40)) })), cal(calPlan({ exceptions: Object.fromEntries(Object.entries(exceptions).slice(40)) })))
  assert.deepEqual(Object.keys(viaMerge.watchCalendar.plans['local:101'].exceptions).sort(), keys.slice().sort(), 'a merge prunes the same way')

  const deleted = {}
  for (let i = 1; i <= MAX_CALENDAR_DELETED + 20; i++) deleted[`local:${i}`] = 5000 + i
  const tombs = sanitizeWatchCalendar({ plans: {}, deleted })
  assert.equal(Object.keys(tombs.deleted).length, MAX_CALENDAR_DELETED)
  assert.equal(tombs.deleted['local:1'], undefined, 'the oldest tombstones are evicted')
  assert.equal(tombs.deleted[`local:${MAX_CALENDAR_DELETED + 20}`], 5000 + MAX_CALENDAR_DELETED + 20)
})

await check('watchCalendar: delete-only deltas travel and remove the schedule', () => {
  const delta = { version: 1, plans: {}, deleted: { 'local:101': 1500 } }
  assert.deepEqual(sanitizeWatchCalendar(delta), delta, 'kept although it has no schedules')
  assert.equal(sanitizeWatchCalendar({ version: 1, plans: {}, deleted: {} }), null)
  const pkt = parseLanSyncPacket(JSON.stringify({ magic: LAN_SYNC_MAGIC, type: 'delta', deviceId: 'p', delta: { localList: null, progress: [], progressResets: {}, watchCalendar: delta } }))
  assert.deepEqual(pkt.delta.watchCalendar, delta)
  const base = { ...emptyLibrarySyncSnapshot(), watchCalendar: cal(calPlan({ updatedAt: 1400 })) }
  const res = mergeLibrarySyncPayloads(base, { watchCalendar: delta })
  assert.equal(res.changed, true)
  assert.deepEqual(res.snapshot.watchCalendar, delta)
  assert.equal(mergeLibrarySyncPayloads(res.snapshot, { watchCalendar: delta }).changed, false, 'idempotent')
  assert.equal(emptyLibrarySyncSnapshot().watchCalendar, null)
  assert.equal('settings' in sanitizeLibrarySyncPayload({ settings: { a: 1 }, watchCalendar: delta }), false)
})

await check('watchCalendar: only plan.updatedAt decides against a tombstone; clearing one is a change on both sides', () => {
  const plan = calPlan({ updatedAt: 1400, exceptions: { '2026-12-08': { action: 'skip', updatedAt: 9000 }, '2026-12-11': { action: 'skip', updatedAt: 1200 } } })
  // A tombstone as new as updatedAt wins even though an exception is newer.
  const gone = mergeWatchCalendars(cal(plan), { version: 1, plans: {}, deleted: { 'local:101': 1400 } })
  assert.equal(gone.watchCalendar.plans['local:101'], undefined)
  assert.equal(gone.changed, true)
  // A schedule newer than the tombstone (Undo of the delete) clears it, on this side...
  const undone = calPlan({ updatedAt: 1501, exceptions: { '2026-12-08': { action: 'skip', updatedAt: 1501 }, '2026-12-11': { action: 'skip', updatedAt: 1200 } } })
  const tombOnly = { version: 1, plans: {}, deleted: { 'local:101': 1500 } }
  const a = mergeWatchCalendars(tombOnly, cal(undone))
  assert.equal(a.changed, true)
  assert.equal(a.watchCalendar.deleted['local:101'], undefined)
  assert.deepEqual(Object.keys(a.watchCalendar.plans['local:101'].exceptions), ['2026-12-08'], 'exceptions no newer than the tombstone are dropped')
  // ...and on the side that holds both the schedule and an old tombstone.
  const both = { version: 1, plans: { 'local:101': undone }, deleted: { 'local:101': 1500 } }
  const b = mergeWatchCalendars(both, cal(undone))
  assert.equal(b.changed, true, 'clearing a tombstone this side held is a change')
  assert.equal(b.watchCalendar.deleted['local:101'], undefined)
  // Delete timestamps stay newer than every register.
  assert.equal(deleteTimestamp(plan, 0), 9001)
})

await check('watchCalendar: lagging clock edits still win; registers merge independently of the core', () => {
  const older = calPlan({ updatedAt: 5000, time: '20:00' })
  const lagging = { ...older, time: '21:00', updatedAt: nextPlanTimestamp(older, 3000) }
  assert.equal(lagging.updatedAt, 5001)
  assert.equal(mergeWatchCalendars(cal(older), cal(lagging)).watchCalendar.plans['local:101'].time, '21:00')
  assert.equal(mergeWatchCalendars(cal(lagging), cal(older)).watchCalendar.plans['local:101'].time, '21:00')
  // Owner-only group register: the owner's later write wins even when the other copy has the newer core.
  const owner = calPlan({ owner: 'ani:1', id: 'ani:1:101', group: true, groupUpdatedAt: 7000, updatedAt: 5000 })
  const otherCore = calPlan({ owner: 'ani:1', id: 'ani:1:101', group: false, groupUpdatedAt: 6000, updatedAt: 8000, time: '19:00' })
  const m1 = mergeWatchCalendars(cal(owner), cal(otherCore)).watchCalendar.plans['ani:1:101']
  const m2 = mergeWatchCalendars(cal(otherCore), cal(owner)).watchCalendar.plans['ani:1:101']
  assert.deepEqual([m1.group, m1.groupUpdatedAt, m1.time, m1.updatedAt], [true, 7000, '19:00', 8000])
  assert.deepEqual(m1, m2, 'same result in either order')
  // nextEpisode register: newest wins; exceptions per key.
  const p1 = calPlan({ nextEpisode: 7, nextEpisodeUpdatedAt: 4000, exceptions: { '2026-12-08': { action: 'done', epStart: 5, epEnd: 6, updatedAt: 4000 } } })
  const p2 = calPlan({ nextEpisode: 6, nextEpisodeUpdatedAt: 3000, updatedAt: 6000, exceptions: { '2026-12-11': { action: 'skip', updatedAt: nextFieldTimestamp(p1, 0, 3500) } } })
  const m = mergeWatchCalendars(cal(p1), cal(p2)).watchCalendar.plans['local:101']
  assert.equal(m.nextEpisode, 7)
  assert.deepEqual(Object.keys(m.exceptions).sort(), ['2026-12-08', '2026-12-11'])
})

await check('watchCalendar: a winning list-mode core strips the plan-only next episode', () => {
  const planMode = calPlan({ nextEpisode: 9, nextEpisodeUpdatedAt: 9000, updatedAt: 2000 })
  const listMode = calPlan({ progressMode: 'list', nextEpisode: undefined, nextEpisodeUpdatedAt: undefined, updatedAt: 3000 })
  const m = mergeWatchCalendars(cal(planMode), cal(listMode)).watchCalendar.plans['local:101']
  assert.equal(m.progressMode, 'list')
  assert.equal('nextEpisode' in m, false)
  assert.equal('nextEpisodeUpdatedAt' in m, false)
  const back = mergeWatchCalendars(cal(listMode), cal({ ...planMode, updatedAt: 4000 })).watchCalendar.plans['local:101']
  assert.equal(back.nextEpisode, 9)
})

await check('watchCalendar: a recreated schedule purges only strictly older exceptions and registers', () => {
  const old = calPlan({ createdAt: 1000, updatedAt: 1200, group: true, groupUpdatedAt: 1100, exceptions: { '2026-12-08': { action: 'skip', updatedAt: 1999 }, '2026-12-11': { action: 'skip', updatedAt: 2000 } } })
  const fresh = calPlan({ createdAt: 2000, updatedAt: 2000, group: false, groupUpdatedAt: 2000, nextEpisode: 1, nextEpisodeUpdatedAt: 2000 })
  const m = mergeWatchCalendars(cal(old), cal(fresh)).watchCalendar.plans['local:101']
  assert.equal(m.createdAt, 2000)
  assert.deepEqual(Object.keys(m.exceptions), ['2026-12-11'], 'equal to createdAt survives (strict <)')
  assert.deepEqual([m.group, m.groupUpdatedAt, m.nextEpisode], [false, 2000, 1])
})

await check('watchCalendar: compact deltas leave out unchanged meta and exceptions, and merge back whole', () => {
  const prev = cal(calPlan({ exceptions: { '2026-12-08': { action: 'skip', updatedAt: 1100 } } }), calPlan({ id: 'local:202', mediaId: 202 }))
  const next = cal(calPlan({ exceptions: { '2026-12-08': { action: 'skip', updatedAt: 1100 }, '2026-12-11': { action: 'move', toDate: '2026-12-12', updatedAt: 1300 } } }))
  next.deleted['local:202'] = 1400
  const delta = diffWatchCalendarSnapshots(prev, next)
  assert.deepEqual(Object.keys(delta.plans), ['local:101'])
  assert.equal('meta' in delta.plans['local:101'], false)
  assert.deepEqual(Object.keys(delta.plans['local:101'].exceptions), ['2026-12-11'])
  assert.deepEqual(delta.deleted, { 'local:202': 1400 })
  assert.ok(JSON.stringify({ localList: null, progress: [], progressResets: {}, watchCalendar: delta }).length < 1200)
  const applied = mergeWatchCalendars(prev, delta).watchCalendar
  assert.deepEqual(applied, sanitizeWatchCalendar(next), 'the peer ends where the sender is (meta kept from its own copy)')
  assert.equal(diffWatchCalendarSnapshots(next, next), null)
  const fresh = diffWatchCalendarSnapshots(null, next)
  assert.ok(fresh.plans['local:101'].meta, 'a new schedule travels with its meta')
})

await check('watchCalendar: Undo of a delete and Undo of an exception converge on every peer', () => {
  const plan = calPlan({ updatedAt: 1000, exceptions: { '2026-12-08': { action: 'skip', updatedAt: 1100 } } })
  const del = deleteTimestamp(plan, 0)
  const peerB = mergeWatchCalendars(cal(plan), { version: 1, plans: {}, deleted: { 'local:101': del } }).watchCalendar
  assert.equal(peerB.plans['local:101'], undefined)
  const restored = { ...plan, updatedAt: del + 1, exceptions: { '2026-12-08': { action: 'skip', updatedAt: del + 1 } } }
  const peerA = { version: 1, plans: { 'local:101': restored }, deleted: {} }
  const b2 = mergeWatchCalendars(peerB, peerA).watchCalendar
  const a2 = mergeWatchCalendars(peerA, peerB).watchCalendar
  assert.deepEqual(b2, a2)
  assert.equal(b2.plans['local:101'].createdAt, 1000, 'creation time kept')
  assert.equal(b2.plans['local:101'].exceptions['2026-12-08'].action, 'skip')
  // Undo of a skip: an open slot stamped newer than the skip.
  const skipped = calPlan({ exceptions: { '2026-12-11': { action: 'skip', updatedAt: 3000 } } })
  const undoSkip = calPlan({ exceptions: { '2026-12-11': { action: 'cleared', updatedAt: 3001 } } })
  assert.equal(mergeWatchCalendars(cal(skipped), cal(undoSkip)).watchCalendar.plans['local:101'].exceptions['2026-12-11'].action, 'cleared')
  assert.equal(mergeWatchCalendars(cal(undoSkip), cal(skipped)).watchCalendar.plans['local:101'].exceptions['2026-12-11'].action, 'cleared')
})

await check('watchCalendar: live peers exchange schedules, deletes and late joins over the network', async () => {
  const TEST_UDP_PORT = 41297
  const peerA = createLanSyncService({ port: TEST_UDP_PORT, deviceId: 'cal-peer-a', deviceName: 'Cal PC', deviceKind: 'desktop', onRemoteUpdate: () => {} })
  const peerB = createLanSyncService({ port: TEST_UDP_PORT, deviceId: 'cal-peer-b', deviceName: 'Cal Phone', deviceKind: 'mobile', onRemoteUpdate: () => {} })
  const peerC = createLanSyncService({ port: TEST_UDP_PORT, deviceId: 'cal-peer-c', deviceName: 'Cal TV', deviceKind: 'tv', onRemoteUpdate: () => {} })
  try {
    await peerA.start()
    await peerB.start()
    const plan = calPlan({ id: 'local:154587', mediaId: 154587, updatedAt: 2000, nextEpisodeUpdatedAt: 2000 })
    peerA.broadcastDelta({ localList: null, progress: [], progressResets: {}, watchCalendar: cal(plan) })
    assert.equal(await waitUntil(() => Boolean(peerB.getSnapshot().watchCalendar?.plans?.['local:154587'])), true, 'Peer B receives the schedule')
    assert.equal(peerB.getSnapshot().watchCalendar.plans['local:154587'].nextEpisode, 5)

    const skip = { version: 1, plans: { 'local:154587': { ...plan, meta: undefined, exceptions: { '2026-12-11': { action: 'skip', updatedAt: 2100 } } } }, deleted: {} }
    peerB.broadcastDelta({ localList: null, progress: [], progressResets: {}, watchCalendar: skip })
    assert.equal(await waitUntil(() => peerA.getSnapshot().watchCalendar?.plans?.['local:154587']?.exceptions?.['2026-12-11']?.action === 'skip'), true, 'Peer A receives the skip')
    assert.ok(peerA.getSnapshot().watchCalendar.plans['local:154587'].meta, 'meta kept from its own copy')

    await peerC.start()
    assert.equal(await waitUntil(() => peerC.getSnapshot().watchCalendar?.plans?.['local:154587']?.exceptions?.['2026-12-11']?.action === 'skip'), true, 'a late peer converges')

    peerA.broadcastDelta({ localList: null, progress: [], progressResets: {}, watchCalendar: { version: 1, plans: {}, deleted: { 'local:154587': 2200 } } })
    assert.equal(await waitUntil(() => !peerB.getSnapshot().watchCalendar?.plans?.['local:154587'] && !peerC.getSnapshot().watchCalendar?.plans?.['local:154587']), true, 'the delete reaches every peer')
    assert.equal(peerB.getSnapshot().watchCalendar.deleted['local:154587'], 2200)
  } finally {
    await peerA.destroy()
    await peerB.destroy()
    await peerC.destroy()
  }
})

await check('localNotes: LAN sync merges listed & unlisted notes with LWW clear tombstones across live peers', async () => {
  const a = sanitizeLocalNotes({ entries: { '154587': { text: 'With Sarah', updatedAt: 100 }, '999999': { text: 'Unlisted gem', updatedAt: 110 } } })
  const b = sanitizeLocalNotes({ entries: { '154587': { text: 'With Sarah & Alex', updatedAt: 120 }, '999999': { text: '', updatedAt: 130 } } })
  const merged = mergeLocalNotes(a, b)
  assert.equal(merged.changed, true)
  assert.equal(merged.localNotes.entries['154587'].text, 'With Sarah & Alex')
  assert.equal(merged.localNotes.entries['999999'].text, '', 'newer empty clear tombstone wins over older note')
  assert.equal(mergeLocalNotes(merged.localNotes, a).changed, false, 'older note never resurrects cleared note')
  const delta = diffLocalNotesSnapshots(a, merged.localNotes)
  assert.deepEqual(Object.keys(delta.entries).sort(), ['154587', '999999'])

  const TEST_UDP_PORT = 41298
  const peerA = createLanSyncService({ port: TEST_UDP_PORT, deviceId: 'notes-peer-a', deviceName: 'Notes PC', deviceKind: 'desktop', onRemoteUpdate: () => {} })
  const peerB = createLanSyncService({ port: TEST_UDP_PORT, deviceId: 'notes-peer-b', deviceName: 'Notes Phone', deviceKind: 'mobile', onRemoteUpdate: () => {} })
  try {
    await peerA.start()
    await peerB.start()
    peerA.broadcastDelta({ localList: null, progress: [], progressResets: {}, localNotes: { entries: { '777123': { text: 'With Kai (unlisted)', updatedAt: 500 } } } })
    assert.equal(await waitUntil(() => peerB.getSnapshot().localNotes?.entries?.['777123']?.text === 'With Kai (unlisted)'), true, 'Peer B receives unlisted in-app note')
    peerB.broadcastDelta({ localList: null, progress: [], progressResets: {}, localNotes: { entries: { '777123': { text: '', updatedAt: 505 } } } })
    assert.equal(await waitUntil(() => peerA.getSnapshot().localNotes?.entries?.['777123']?.text === ''), true, 'Peer A receives clear tombstone')
  } finally {
    await peerA.destroy()
    await peerB.destroy()
  }

  const cLocal = calPlan({ createdAt: 1000, updatedAt: 1500, time: '20:00' })
  const cRemote = calPlan({ createdAt: 1000, updatedAt: 1600, time: '21:30' })
  const conflicts = detectWatchCalendarConflicts(cal(cLocal), cal(cRemote))
  assert.equal(conflicts.length, 1)
  assert.equal(conflicts[0].kind, 'edit')
  assert.equal(conflicts[0].winner, 'remote')
})

await check('an edit made just before something arrives, or the Library is drawn again, is still sent at once', async () => {
  const { LAN_SYNC } = await import('../common/modules/bridge.js')
  const { settings } = await import('@/modules/settings.js')
  // The calendar loads Home's rows, which need more than the small settings module these tests run with.
  const { registerHooks } = await import('node:module')
  const hooks = registerHooks({
    resolve: (specifier, context, next) => specifier === '@/modules/seasonal/watchCalendar.js' && String(context.parentURL).includes('/lanSync/client.js')
      ? { url: 'data:text/javascript,' + ['getWatchCalendarSnapshot', 'applyRemoteWatchCalendar', 'markWatchCalendarSynced', 'onWatchCalendarChange', 'clearSeenEpisodeRatiosForResets'].map((name) => `export const ${name} = () => null;`).join(''), shortCircuit: true }
      : next(specifier, context)
  })
  const { initLanLibrarySync } = await import('../common/modules/lanSync/client.js')
  hooks.deregister()
  const before = settings.value
  const { saveAnimeNote } = await import('../common/modules/animeNotes.js')
  const sent = []
  let arrives = () => {}
  Object.assign(LAN_SYNC, {
    supported: true,
    configure: async () => ({ running: true, peers: [] }),
    syncSnapshot: async () => true,
    broadcastDelta: async (delta) => { sent.push(delta) },
    onRemoteUpdate: (fn) => { arrives = (payload) => fn({ payload }) },
    onPeersChange: () => {}
  })
  const now = Math.floor(Date.now() / 1000)
  const fromOther = (mediaId) => ({ localList: { entries: { [mediaId]: { mediaId, status: 'CURRENT', progress: 1, updatedAt: now } }, deleted: {} } })
  try {
    settings.value = { ...settings.value, lanLibrarySync: true }
    initLanLibrarySync()
    for (const [id, meanwhile] of [[880001, () => localList.showsArrived()], [880002, () => arrives(fromOther(880009))]]) {
      sent.length = 0
      localList.entry({ id, status: 'CURRENT', episode: 3 })
      meanwhile()
      assert.equal(await waitUntil(() => sent.some((delta) => delta.localList?.entries?.[id]?.progress === 3)), true)
    }
    sent.length = 0
    await saveAnimeNote({ id: 880003 }, 'With Kai')
    arrives({ localNotes: { entries: { 880004: { text: 'From there', updatedAt: now } } } })
    assert.equal(await waitUntil(() => sent.some((delta) => delta.localNotes?.entries?.[880003]?.text === 'With Kai')), true)

    sent.length = 0
    arrives(fromOther(880010))
    localList.showsArrived()
    await new Promise((resolve) => setTimeout(resolve, 400))
    assert.deepEqual(sent, [], 'what only arrived is not sent back')
    assert.ok(!('events' in localList.snapshot()), 'what is sent holds no history of changes, as in every version')
  } finally { settings.value = before }
})

await check('a note this device cannot store is taken back, and the next one is kept', async () => {
  const { saveAnimeNote, liveNoteOf, applyRemoteLocalNotes } = await import('../common/modules/animeNotes.js')
  const show = { id: 880020 }
  assert.equal((await saveAnimeNote(show, 'With Kai')).ok, true)
  const storage = globalThis.localStorage
  const full = { getItem: (key) => storage.getItem(key), removeItem: (key) => storage.removeItem(key), setItem: () => { throw new Error('QuotaExceededError') } }
  Object.defineProperty(globalThis, 'localStorage', { value: full, configurable: true, writable: true })
  try {
    const res = await saveAnimeNote(show, 'With Sarah')
    assert.deepEqual([res.ok, liveNoteOf(show)], [false, 'With Kai'])
    assert.equal(applyRemoteLocalNotes({ entries: { 880021: { text: 'From there', updatedAt: 500 } } }), false)
    assert.equal(liveNoteOf({ id: 880021 }), '')
  } finally { Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true }) }
  assert.equal((await saveAnimeNote(show, 'With Sarah')).ok, true)
  assert.equal(liveNoteOf(show), 'With Sarah')
})

console.log(`lan-library-sync-selftest: ok (${passed} checks passed)`)
process.exit(0)
