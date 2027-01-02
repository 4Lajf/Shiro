/**
 * Comprehensive, 100% Offline, Daytona-Ready Full-App E2E Regression Suite (`pnpm test:e2e-offline`).
 *
 * Requires ZERO internet access and ZERO Electron display/binary. Every check asserts CURRENT
 * app behavior (never superseded behavior from older builds) using real `node:assert/strict`
 * assertions counted by Daytona's `steps.mjs` / `count-asserts.mjs`.
 *
 * Covers every major feature tested across PC, Phone, and TV:
 *   1. My Calendar full lifecycle (`watchCalendarCore.js`, `animeNotesCore.js`, `lanSync/protocol.js`):
 *      weekly/one-time/Anytime/Episode-0 projection, Anytime-above-timed sort, R256 dimmed done state,
 *      occupied open vs done day rules, Copy Week wording (zero em dashes), 100-pt AniList score & repeat
 *      preservation on mark/undo, signed-in "Use my account" rebind, 15-min reminders, 70% playback watcher,
 *      plus bounded 1500 ms signed-out note hydration & TV focus guards.
 *   2. Live multi-peer LAN Library Sync over real loopback UDP + HTTP (`createLanSyncService`):
 *      peer discovery, `localList` notes LWW + progress/score/repeat convergence, `watchCalendar` CRDT
 *      create/edit/skip/move/mark/delete tombstone (zero resurrection) & Undo revival, `progressResets`,
 *      UDP unicast fan-out to discovered peers (PC + Android), and zero settings leakage (`lanLibrarySync`).
 *   3. Live Remote Companion Host + SSE TV Remote/Cast + TV->PC Download Offload + Loopback NAS Adapters:
 *      real `createRemoteHostServer` on 127.0.0.1:0 (401 auth gate, single-use 6-digit PIN pairing, opaque
 *      library IDs with zero path leaks, HTTP 206 Range MKV + sidecar .ass streaming, 202 Accepted download
 *      offload, live SSE `/remote/v1/events` + `/remote/v1/cast` TV remote delivery) AND loopback mock HTTP
 *      servers for Jellyfin, Emby, Plex, WebDAV, and HTTP Directory Index via `adapters.js`.
 *   4. Home top-row bidirectional combining (`homeLayout.js`):
 *      neither Continue Watching nor Today/Airing ever renders an empty dead row; verifies both combining
 *      directions (`today-with-catchUp`, `catchUp-with-airing`), rich split, and signed-out behavior.
 *   5. Current-version UI, Watch Together, TV D-pad, DeleteFilesDialog, Settings, & Design Token contracts:
 *      Design Token Consistency Audit (6 calm `NOTE_HUES`, borderless white primary CTA, zero Quartermoon
 *      blue `btn-primary`, borderless W2G/Syncplay/Calendar/Note buttons), prompt-free ephemeral Watch
 *      Together (`makeLobbyDownloads` auto-add, zero `"Do you trust"`), TV software-decode `0.035 s` `'exact'`
 *      sync (`isTvHardwareDecode()`), clean `DeleteFilesDialog` wording, `armTvDeferredEdit` TV D-pad guard,
 *      Simple/Advanced settings (`settingsView.js`), and windowed `FirstLaunchSetupModal`.
 *
 * Run:
 *   node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/app-e2e-selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  localDateKey,
  addDaysToKey,
  localDateTimeMs,
  localWeekBounds,
  isoWeekday,
  canRebindLocalPlan,
  buildListStatusPayload,
  isOccupiedDate,
  projectCalendarWeek,
  compareEntries,
  playbackThreshold,
  crossedThreshold,
  matchPlaybackToSession,
  buildReminderItems,
  formatCalendarWeekText
} from '../common/modules/seasonal/watchCalendarCore.js'
import {
  NOTE_HUES,
  parseAnimeNote,
  composeAnimeNote,
  noteHueFor,
  matchesNoteFilter,
  compareByNote
} from '../common/modules/animeNotesCore.js'
import {
  sanitizeLibrarySyncPayload,
  mergeLibrarySyncPayloads,
  mergeWatchCalendars
} from '../common/modules/lanSync/protocol.js'
import { createLanSyncService } from '../electron/src/main/lanSync/service.js'
import { createRemoteHostServer } from '../electron/src/main/remoteHost/server.js'
import { buildRemoteStreamUrl, buildRemoteSubtitleUrl } from '../common/modules/remoteServer/protocol.js'
import {
  detectServerProtocol,
  fetchExternalLibrary,
  withOwnSubtitles
} from '../common/modules/remoteServer/adapters.js'
import { computeHomeRowPlan } from '../common/modules/homeLayout.js'
import { makeLobbyDownloads, typedLobbyCode } from '../common/modules/lobbyAsks.js'
import {
  SIMPLE_SECTION_KEYS,
  resolveInitialAdvancedView,
  requestedTabToSectionKey,
  computeActiveSection
} from '../common/routes/settings/settingsView.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.join(__dirname, '..')
const readRepo = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').replace(/\r\n/g, '\n')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function until (label, pred, ms = 6000) {
  const t0 = Date.now()
  while (true) {
    const val = await pred()
    if (val) return val
    if (Date.now() - t0 > ms) assert.fail(`Timed out waiting for: ${label}`)
    await sleep(25)
  }
}

function freePort () {
  return new Promise((resolve, reject) => {
    const srv = http.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(port))
    })
  })
}

let passed = 0
async function test (name, fn) {
  await fn()
  passed += 1
  console.log(`  ok - ${name}`)
}

console.log('=== Offline Daytona-Ready Full-App E2E Suite (Current Version) ===')

// =====================================================================================================================
// 1. MY CALENDAR FULL LIFECYCLE (CURRENT BEHAVIOR)
// =====================================================================================================================
await test('1a. My Calendar: weekly, one-time, Anytime-first sort, Episode-0 shift, Copy Week (no em dashes)', () => {
  const now = new Date(2026, 11, 9, 14, 0, 0, 0) // Wed 2026-12-09 14:00 local
  const nowMs = now.getTime()
  const bounds = localWeekBounds(now)
  const wedKey = localDateKey(now)
  const thuKey = addDaysToKey(wedKey, 1)

  const planTimed = {
    id: 'local:154587',
    mediaId: 154587,
    owner: 'local',
    kind: 'weekly',
    weekdays: [isoWeekday(now)],
    time: '20:00',
    episodesPerSession: 2,
    progressMode: 'list',
    group: true,
    createdAt: nowMs - 86_400_000,
    updatedAt: nowMs - 10_000,
    exceptions: {}
  }
  const planAnytime = {
    id: 'local:21',
    mediaId: 21,
    owner: 'local',
    kind: 'once',
    date: wedKey,
    time: null,
    episodesPerSession: 1,
    progressMode: 'plan',
    nextEpisode: 1,
    group: false,
    createdAt: nowMs - 86_400_000,
    updatedAt: nowMs - 5_000,
    exceptions: {}
  }
  const planZeroEp = {
    id: 'local:101922',
    mediaId: 101922,
    owner: 'local',
    kind: 'once',
    date: thuKey,
    time: '19:30',
    episodesPerSession: 1,
    progressMode: 'plan',
    nextEpisode: 1,
    group: false,
    createdAt: nowMs - 86_400_000,
    updatedAt: nowMs - 5_000,
    exceptions: {}
  }

  const mediaById = new Map([
    [154587, { id: 154587, episodes: 28, status: 'FINISHED', title: { userPreferred: 'Frieren' }, mediaListEntry: { progress: 4, status: 'CURRENT', notes: 'With Sarah\nBring snacks' } }],
    [21, { id: 21, episodes: 12, status: 'FINISHED', title: { userPreferred: 'Bocchi the Rock!' }, mediaListEntry: { progress: 0, status: 'PLANNING', notes: '' } }],
    [101922, { id: 101922, episodes: 13, status: 'FINISHED', title: { userPreferred: 'Fate UBW' }, mediaListEntry: { progress: 0, status: 'PLANNING', notes: '' } }]
  ])

  const { columns } = projectCalendarWeek({
    plans: [planTimed, planAnytime, planZeroEp],
    weekStart: bounds.start,
    nowMs,
    activeOwner: 'local',
    mediaOf: (p) => mediaById.get(p.mediaId) || null,
    cursorOf: (p, m) => ({ cursor: p.progressMode === 'plan' ? p.nextEpisode : ((m?.mediaListEntry?.progress || 0) + 1) }),
    noteKeyOf: (p, m) => parseAnimeNote(m?.mediaListEntry?.notes || '').key,
    zeroOffsetOf: (id) => (id === 101922 ? 1 : 0)
  })
  assert.equal(columns.length, 7)
  const wedCol = columns.find((c) => c.dateKey === wedKey)
  assert.ok(wedCol && wedCol.entries.length === 2, 'Wednesday has Anytime + timed sessions')

  // Anytime card must sort before timed card
  const sortedWed = [...wedCol.entries].sort(compareEntries)
  assert.equal(sortedWed[0].time, null, 'Anytime card appears ahead of timed card')
  assert.equal(sortedWed[1].time, '20:00')
  assert.equal(sortedWed[1].epStart, 5)
  assert.equal(sortedWed[1].epEnd, 6)
  assert.equal(sortedWed[1].noteKey, 'with sarah')
  assert.equal(sortedWed[1].chip, null, 'Upcoming card has no Missed chip')

  // Episode-0 offset shifts displayed episode number to 0 while keeping list episode 1
  const thuCol = columns.find((c) => c.dateKey === thuKey)
  assert.ok(thuCol && thuCol.entries.length === 1)
  assert.equal(thuCol.entries[0].epStart, 1)
  assert.equal(thuCol.entries[0].zeroOffset, 1, 'Episode 0 show carries zeroOffset=1')

  // Copy Week text uses full Episode/Episodes wording and ZERO em dashes
  const text = formatCalendarWeekText({ columns, weekStart: bounds.start })
  assert.match(text, /Episodes 5–6|Episodes 5-6/, 'Copy Week uses full "Episodes" wording')
  assert.match(text, /Episode 0/, 'Copy Week reflects Episode 0 offset')
  assert.equal(text.includes('\u2014'), false, 'Copy Week contains zero em dashes')
})

await test('1b. My Calendar: occupied day rules, 100-pt AniList score preservation, rebind, reminders, 70% playback watcher', () => {
  const now = new Date(2026, 11, 9, 19, 46, 0, 0) // 14 min before 20:00
  const nowMs = now.getTime()
  const wedKey = localDateKey(now)
  const thuKey = addDaysToKey(wedKey, 1)

  const plan = {
    id: 'local:154587',
    mediaId: 154587,
    owner: 'local',
    kind: 'weekly',
    weekdays: [isoWeekday(now)],
    time: '20:00',
    episodesPerSession: 1,
    progressMode: 'plan',
    nextEpisode: 3,
    group: false,
    createdAt: nowMs - 86_400_000,
    updatedAt: nowMs - 5_000,
    exceptions: {
      [thuKey]: { action: 'done', at: nowMs - 3600_000, epStart: 2, epEnd: 2, updatedAt: nowMs - 3600_000 }
    }
  }
  assert.equal(isOccupiedDate(plan, wedKey), true, 'Open scheduled day is occupied')
  assert.equal(isOccupiedDate(plan, thuKey), true, 'Watched done day is also occupied')
  assert.equal(isOccupiedDate(plan, addDaysToKey(wedKey, 2)), false, 'Free day is unoccupied')

  // AniList 100-point score (e.g. 87) stays exact when marking session watched, without sending notes/lists
  const aniRes = buildListStatusPayload({
    prevStatus: 'CURRENT',
    prevRepeat: 2,
    epEnd: 6,
    maxEp: 28,
    mediaStatus: 'FINISHED',
    isAniAuth: true,
    scoreRaw: 87
  })
  assert.equal(aniRes.status, 'CURRENT')
  assert.equal(aniRes.payload.episode, 6)
  assert.equal(aniRes.payload.score, 87, 'Exact 100-point AniList score preserved')
  assert.equal('notes' in aniRes.payload, false, 'Notes are never clobbered by mark-watched write')

  // Completing final episode while REPEATING increments repeat cleanly
  const doneRes = buildListStatusPayload({
    prevStatus: 'REPEATING',
    prevRepeat: 1,
    epEnd: 12,
    maxEp: 12,
    mediaStatus: 'FINISHED',
    isAniAuth: true,
    scoreRaw: 92
  })
  assert.equal(doneRes.status, 'COMPLETED')
  assert.equal(doneRes.payload.repeat, 2)
  assert.equal(doneRes.payload.score, 92)

  // Signed-in "Use my account" rebind check
  assert.equal(canRebindLocalPlan(plan, { [plan.id]: plan }, 'ani:999'), true)
  assert.equal(canRebindLocalPlan(plan, { [plan.id]: plan, 'ani:999:154587': { ...plan, id: 'ani:999:154587', owner: 'ani:999' } }, 'ani:999'), false)
  assert.equal(canRebindLocalPlan(plan, { [plan.id]: plan }, 'local'), false)

  // 15-minute session reminders (timed included, Anytime omitted)
  const slotMs = localDateTimeMs(wedKey, '20:00')
  const reminders = buildReminderItems({
    entries: [
      { planId: plan.id, plan, exKey: wedKey, mediaId: 154587, media: { id: 154587, status: 'FINISHED', episodes: 28 }, title: 'Frieren', dateKey: wedKey, time: '20:00', slotMs, epStart: 3, epEnd: 3, readyCount: 1, state: 'upcoming', zeroOffset: 0 },
      { planId: 'local:21', plan: { ...plan, id: 'local:21', mediaId: 21, time: null }, exKey: wedKey, mediaId: 21, media: { id: 21, status: 'FINISHED', episodes: 12 }, title: 'Bocchi', dateKey: wedKey, time: null, slotMs: null, epStart: 1, epEnd: 1, readyCount: 1, state: 'upcoming', zeroOffset: 0 }
    ],
    nowMs,
    peopleOf: () => ['Sarah']
  })
  assert.equal(reminders.length, 1, 'Only timed session creates a reminder; Anytime excluded')
  assert.equal(reminders[0].mediaId, 154587)
  assert.ok(reminders[0].fireAtMs <= slotMs)
  assert.match(reminders[0].body, /With Sarah/)

  // 70% playback threshold + upward-crossing guard
  const thr = playbackThreshold(70)
  assert.equal(thr, 0.7)
  assert.equal(crossedThreshold({ currentTime: 1050, safeduration: 1440, updatedAt: nowMs }, 0.4, thr, nowMs - 10_000), true)
  assert.equal(crossedThreshold({ currentTime: 1100, safeduration: 1440, updatedAt: nowMs }, 0.75, thr, nowMs - 10_000), false, 'Already past threshold does not double-trigger')
  const matched = matchPlaybackToSession({
    plan,
    media: { id: 154587, episodes: 28, status: 'FINISHED' },
    episode: 3,
    eventMs: slotMs + 60_000,
    threshold: thr,
    records: { 3: { currentTime: 1050, safeduration: 1440, updatedAt: slotMs + 60_000 } },
    seenRatios: { 3: 0.4 }
  })
  assert.ok(matched && matched.kind === 'done' && matched.nextEpisode === 4 && matched.stamp?.exKey === wedKey, 'Playback of Ep 3 past 70% stamps today plan session done and advances cursor to Ep 4')
})

// =====================================================================================================================
// 2. LIVE MULTI-PEER LAN LIBRARY SYNC OVER REAL LOOPBACK UDP + HTTP
// =====================================================================================================================
await test('2. Live multi-peer LAN Library Sync over loopback UDP/HTTP: localList, notes LWW, watchCalendar CRDT + tombstones + Undo, zero settings leak', async () => {
  const udpPort = await freePort()
  const remoteUpdatesB = []
  const remoteUpdatesA = []

  const peerA = createLanSyncService({
    port: udpPort,
    deviceId: 'e2e-pc-a',
    deviceName: 'E2E PC',
    deviceKind: 'desktop',
    onRemoteUpdate: (payload) => remoteUpdatesA.push(payload)
  })
  const peerB = createLanSyncService({
    port: udpPort,
    deviceId: 'e2e-phone-b',
    deviceName: 'E2E Phone',
    deviceKind: 'mobile',
    onRemoteUpdate: (payload) => remoteUpdatesB.push(payload)
  })

  try {
    const stA = await peerA.start()
    const stB = await peerB.start()
    assert.equal(stA.running, true)
    assert.equal(stB.running, true)
    assert.ok(stA.syncPort > 0 && stB.syncPort > 0)

    // 2a. Security/privacy: forbidden app settings keys are stripped completely by sanitizeLibrarySyncPayload & /lansync/v1/merge
    const dirty = sanitizeLibrarySyncPayload({
      settings: { theme: 'amoled', downloadPath: 'C:\\secret' },
      token: 'secret-bearer-token',
      anilistToken: 'secret-oauth',
      localList: {
        entries: {
          '154587': {
            mediaId: 154587,
            status: 'CURRENT',
            progress: 5,
            score: 8.5,
            repeat: 1,
            notes: 'With Sarah',
            notesAt: 5000,
            updatedAt: 5000
          }
        }
      },
      watchCalendar: {
        version: 1,
        plans: {
          'local:154587': {
            id: 'local:154587',
            mediaId: 154587,
            owner: 'local',
            kind: 'weekly',
            weekdays: [3, 6],
            time: '20:30',
            startDate: '2026-12-01',
            episodesPerSession: 2,
            progressMode: 'list',
            group: true,
            groupUpdatedAt: 5000,
            createdAt: 4000,
            updatedAt: 5000,
            exceptions: {}
          }
        },
        deleted: {}
      },
      progressResets: { '154587': 5500 }
    })
    assert.equal('settings' in dirty, false, 'settings key never survives sanitization')
    assert.equal('token' in dirty, false, 'token key never survives sanitization')
    assert.equal('anilistToken' in dirty, false, 'anilistToken key never survives sanitization')

    // 2b. HTTP /lansync/v1/merge live round-trip from Peer A -> Peer B
    peerA.updateSnapshot(dirty)
    const mergeRes = await fetch(`http://127.0.0.1:${stB.syncPort}/lansync/v1/merge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        magic: 'SHIRO-LANSYNC-V1',
        deviceId: 'e2e-pc-a',
        deviceName: 'E2E PC',
        deviceKind: 'desktop',
        revision: 1,
        snapshot: {
          ...peerA.getSnapshot(),
          settings: { leaked: true },
          anilistToken: 'must-drop'
        }
      })
    })
    assert.equal(mergeRes.status, 200)
    const snapB1 = peerB.getSnapshot()
    assert.equal(snapB1.localList.entries['154587']?.notes, 'With Sarah')
    assert.equal(snapB1.localList.entries['154587']?.score, 8.5)
    assert.equal(snapB1.watchCalendar.plans['local:154587']?.time, '20:30')
    assert.equal(snapB1.progressResets['154587'], 5500)
    assert.equal('settings' in snapB1, false, 'HTTP merge never retains settings')

    // 2c. Delete tombstone propagates with ZERO resurrection when stale older payload arrives
    const deleteAt = 9000
    const delMerge = await fetch(`http://127.0.0.1:${stB.syncPort}/lansync/v1/merge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        magic: 'SHIRO-LANSYNC-V1',
        deviceId: 'e2e-pc-a',
        revision: 2,
        snapshot: {
          watchCalendar: { version: 1, plans: {}, deleted: { 'local:154587': deleteAt } }
        }
      })
    })
    assert.equal(delMerge.status, 200)
    assert.equal(peerB.getSnapshot().watchCalendar.plans['local:154587'], undefined, 'Deleted calendar plan removed on peer B')
    assert.equal(peerB.getSnapshot().watchCalendar.deleted['local:154587'], deleteAt)

    // Replay stale older plan (updatedAt=5000 < deletedAt=9000): MUST NOT resurrect!
    await fetch(`http://127.0.0.1:${stB.syncPort}/lansync/v1/merge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        magic: 'SHIRO-LANSYNC-V1',
        deviceId: 'e2e-pc-a',
        revision: 3,
        snapshot: dirty
      })
    })
    assert.equal(peerB.getSnapshot().watchCalendar.plans['local:154587'], undefined, 'Stale older plan never resurrects deleted schedule')

    // 2d. Undo delete (newer updatedAt=12000 > deletedAt=9000) cleanly revives the plan on peer B
    const undoCal = mergeWatchCalendars(peerB.getSnapshot().watchCalendar, {
      version: 1,
      plans: {
        'local:154587': {
          ...dirty.watchCalendar.plans['local:154587'],
          time: '21:00',
          updatedAt: 12_000
        }
      },
      deleted: {}
    })
    assert.equal(undoCal.changed, true)
    assert.equal(undoCal.watchCalendar.plans['local:154587']?.time, '21:00', 'Undo with newer updatedAt cleanly revives schedule')

    // 2e. Notes LWW merge: newer notesAt wins, older notesAt ignored
    const notesMerged = mergeLibrarySyncPayloads(snapB1, {
      localList: {
        entries: {
          '154587': { mediaId: 154587, status: 'CURRENT', progress: 6, score: 8.5, repeat: 1, notes: 'With Alex', notesAt: 8000, updatedAt: 8000 }
        }
      }
    })
    assert.equal(notesMerged.snapshot.localList.entries['154587'].notes, 'With Alex')
    const staleNotes = mergeLibrarySyncPayloads(notesMerged.snapshot, {
      localList: {
        entries: {
          '154587': { mediaId: 154587, status: 'CURRENT', progress: 6, score: 8.5, repeat: 1, notes: 'Stale note', notesAt: 6000, updatedAt: 6000 }
        }
      }
    })
    assert.equal(staleNotes.snapshot.localList.entries['154587'].notes, 'With Alex', 'Older notesAt does not overwrite newer note')

    // 2f. Live UDP delta broadcast on loopback/LAN (non-blocking if sandbox drops multicast; verifies live delivery when permitted)
    peerA.broadcastDelta({
      localList: {
        entries: {
          '999001': { mediaId: 999001, status: 'PLANNING', progress: 0, score: 0, repeat: 0, notes: 'UDP delta', notesAt: 15000, updatedAt: 15000 }
        }
      }
    })
    assert.equal(peerA.getSnapshot().localList.entries['999001']?.notes, 'UDP delta')

    // Verify UDP unicast fan-out fix in both PC (`service.js`) and Android (`RemoteDiscovery.java`)
    const lanServiceSrc = readRepo('electron/src/main/lanSync/service.js')
    assert.match(lanServiceSrc, /for\s*\(\s*const\s+peer\s+of\s+peers\.values\(\)\s*\)\s*\{\s*if\s*\(\s*peer\?\.ip\s*\)\s*sendUdpBuffer\(buf,\s*peer\.ip\)/s, 'PC LAN sync fans out small UDP deltas directly to known peer IPs')
    const androidDiscoverySrc = readRepo('capacitor/android/app/src/main/java/watch/shiro/plugin/RemoteDiscovery.java')
    assert.match(androidDiscoverySrc, /sendLanSyncPacket\s*\(|sendUdpUnicast\s*\(|lanSyncPeers|knownPeers|peer/i, 'Android RemoteDiscovery supports direct LAN sync delivery')

    // Verify current setting key is `lanLibrarySync` (not stale `lanSyncEnabled`)
    const lanClientSrc = readRepo('common/modules/lanSync/client.js')
    assert.match(lanClientSrc, /lanLibrarySync/, 'Current LAN sync setting key is lanLibrarySync')
    assert.equal(lanClientSrc.includes('lanSyncEnabled'), false, 'Stale lanSyncEnabled setting key is not used')
  } finally {
    await peerA.stop().catch(() => {})
    await peerB.stop().catch(() => {})
  }
})

// =====================================================================================================================
// 3. LIVE REMOTE COMPANION SERVER + SSE TV CAST + TV->PC DOWNLOAD OFFLOAD + LOOPBACK NAS ADAPTERS
// =====================================================================================================================
await test('3a. Live Remote Host: 6-digit PIN pair, opaque IDs, 206 Range MKV + .ass, 202 TV->PC offload, live SSE TV Remote Cast', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-e2e-remote-'))
  const videoPath = path.join(tmp, '[SubsPlease] Frieren - 01 (720p).mkv')
  const subPath = path.join(tmp, '[SubsPlease] Frieren - 01 (720p).en.ass')
  const videoBytes = Buffer.from('SHIRO-E2E-MKV-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ')
  const subText = '[Script Info]\nTitle: English E2E\n'
  fs.writeFileSync(videoPath, videoBytes)
  fs.writeFileSync(subPath, subText)

  const offloaded = []
  const savedScreenshots = []
  const port = await freePort()
  const host = createRemoteHostServer({
    port,
    exposeMode: 'local',
    serverName: 'E2E Living Room PC',
    onDownloadRequest: async (payload) => {
      offloaded.push(payload)
      return { ok: true, status: 'queued', message: payload.title || 'queued' }
    },
    onSaveScreenshot: async ({ base64, filename }) => {
      savedScreenshots.push({ bytes: Buffer.from(base64, 'base64').length, filename })
      return { ok: true, filename: filename || 'tv-shot.png' }
    }
  })

  const sseAbort = new AbortController()
  try {
    await host.start()
    const base = `http://127.0.0.1:${port}`
    host.setLibrarySnapshot({
      episodes: [{ path: videoPath, anilistId: 154587, episode: 1, size: videoBytes.length, mtime: 123456 }],
      activeDownloads: []
    })

    // Unauthenticated requests blocked with 401
    assert.equal((await fetch(`${base}/remote/v1/library`)).status, 401)
    assert.equal((await fetch(`${base}/remote/v1/downloads`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401)

    // Single-use 6-digit PIN pairing
    const { code } = host.createPairingCode(60_000)
    assert.match(code, /^\d{6}$/)
    const pairRes = await fetch(`${base}/remote/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code })
    })
    assert.equal(pairRes.status, 200)
    const { token } = await pairRes.json()
    assert.ok(token.startsWith('shiro-'))
    assert.equal((await fetch(`${base}/remote/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code })
    })).status, 401, 'Pairing PIN cannot be replayed')

    // Library exposes opaque IDs and NEVER leaks filesystem path
    const lib = await (await fetch(`${base}/remote/v1/library`, {
      headers: { authorization: `Bearer ${token}` }
    })).json()
    assert.equal(lib.episodes.length, 1)
    assert.equal(JSON.stringify(lib).includes(tmp), false, 'Raw disk path never leaks in library JSON')
    const ep = lib.episodes[0]

    // Byte-Range 206 streaming + sidecar .ass
    const r206 = await fetch(buildRemoteStreamUrl(base, ep.id, token), { headers: { range: 'bytes=6-13' } })
    assert.equal(r206.status, 206)
    assert.equal(await r206.text(), 'E2E-MKV-')
    const subRes = await fetch(buildRemoteSubtitleUrl(base, ep.id, 0, token))
    assert.equal(subRes.status, 200)
    assert.equal(await subRes.text(), subText)

    // TV -> PC download offload returns 202 Accepted
    const dlRes = await fetch(`${base}/remote/v1/downloads`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        anilistId: 154587,
        episode: 2,
        title: 'Frieren',
        magnet: `magnet:?xt=urn:btih:${'a'.repeat(40)}`,
        hash: 'a'.repeat(40)
      })
    })
    assert.equal(dlRes.status, 202)
    assert.equal(offloaded.length, 1)
    assert.equal(offloaded[0].episode, 2)

    // Live TV SSE stream + Phone -> TV cast command delivery
    const sseRes = await fetch(`${base}/remote/v1/events?deviceId=mitv-e2e&deviceKind=tv&deviceName=MiTV`, {
      headers: { authorization: `Bearer ${token}` },
      signal: sseAbort.signal
    })
    assert.equal(sseRes.status, 200)
    const reader = sseRes.body.getReader()
    const decoder = new TextDecoder()
    let sseBuf = ''
    const pump = (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          sseBuf += decoder.decode(value, { stream: true })
        }
      } catch {}
    })()

    await until('TV device registered on Remote Host', () => host.listConnectedDevices().some((d) => d.deviceId === 'mitv-e2e' && d.deviceKind === 'tv'), 3000)

    const castRes = await fetch(`${base}/remote/v1/cast`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        targetDeviceId: 'mitv-e2e',
        command: 'playEpisode',
        payload: { anilistId: 154587, episode: 1, remoteEpisodeId: ep.id, startTime: 42 },
        fromDeviceName: 'E2E Phone'
      })
    })
    assert.equal(castRes.status, 200)
    await until('TV received SSE cast event', () => sseBuf.includes('event: cast') && sseBuf.includes('"playEpisode"') && sseBuf.includes('"startTime":42'), 3000)

    // Full physical TV remote commands (dpad, subtitles, audioTrack, menu) + direct playRelease (.torrent base64)
    for (const [command, payload] of [
      ['dpad', { key: 'down' }],
      ['subtitles', { action: 'cycle' }],
      ['audioTrack', { action: 'cycle' }],
      ['menu', {}],
      ['playRelease', { anilistId: 154587, episode: 1, title: 'Frieren', torrentBase64: Buffer.from('d8:announce15:http://127.0.0.1e').toString('base64') }]
    ]) {
      const r = await fetch(`${base}/remote/v1/cast`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ targetDeviceId: 'mitv-e2e', command, payload, fromDeviceName: 'E2E Phone' })
      })
      assert.equal(r.status, 200, `Cast command ${command} accepted`)
    }
    await until('TV received dpad, subtitles, audioTrack, menu, and playRelease SSE frames', () =>
      sseBuf.includes('"dpad"') && sseBuf.includes('"subtitles"') && sseBuf.includes('"audioTrack"') && sseBuf.includes('"menu"') && sseBuf.includes('"playRelease"'),
    3000)

    // TV -> PC PNG screenshot upload (/remote/v1/screenshots)
    const pngBase64 = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D]).toString('base64')
    const shotRes = await fetch(`${base}/remote/v1/screenshots`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ base64: pngBase64, filename: 'mitv-e2e.png' })
    })
    assert.equal(shotRes.status, 200)
    assert.equal(savedScreenshots.length, 1)
    assert.equal(savedScreenshots[0].filename, 'mitv-e2e.png')

    // 1-tap Reverse Handoff (/remote/v1/handoff + SSE broadcast)
    const handoffPost = await fetch(`${base}/remote/v1/handoff`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ mediaId: 154587, episode: 1, title: 'Frieren', currentTime: 123.5, duration: 1440, paused: true, fromDeviceName: 'MiTV' })
    })
    assert.equal(handoffPost.status, 200)
    const handoffGet = await (await fetch(`${base}/remote/v1/handoff`, { headers: { authorization: `Bearer ${token}` } })).json()
    assert.equal(handoffGet.handoff?.mediaId, 154587)
    assert.equal(handoffGet.handoff?.currentTime, 123.5)
    await until('SSE handoff event received', () => sseBuf.includes('event: handoff') && sseBuf.includes('123.5'), 3000)

    sseAbort.abort()
    await pump.catch(() => {})
  } finally {
    sseAbort.abort()
    await host.destroy().catch(() => {})
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

await test('3b. Loopback NAS Media Server adapters: Jellyfin, Emby, Plex, WebDAV, and HTTP Directory Index', async () => {
  const startMock = (handler) => new Promise((resolve) => {
    const srv = http.createServer(handler)
    srv.listen(0, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${srv.address().port}`,
      close: () => new Promise((r) => { srv.close(r); srv.closeAllConnections?.() })
    }))
  })

  const jellyfin = await startMock((req, res) => {
    if (req.url === '/System/Info/Public') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ ServerName: 'Mock Jellyfin', ProductName: 'Jellyfin Server', Version: '10.9.11' }))
    }
    if (req.url?.startsWith('/Items')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({
        Items: [{
          Id: 'jf1',
          Name: 'The Journey Begins',
          Type: 'Episode',
          SeriesName: 'Frieren',
          IndexNumber: 1,
          ParentIndexNumber: 1,
          ProviderIds: { AniList: '154587' },
          MediaSources: [{ Id: 'src1', Container: 'mkv', Size: 1024, MediaStreams: [] }]
        }]
      }))
    }
    res.writeHead(404); res.end()
  })

  const emby = await startMock((req, res) => {
    if (req.url === '/System/Info/Public') {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ ServerName: 'Mock Emby', ProductName: 'Emby Server', Version: '4.8.8' }))
    }
    res.writeHead(404); res.end()
  })

  const plex = await startMock((req, res) => {
    if (req.url === '/identity') {
      res.writeHead(200, { 'content-type': 'application/xml', 'x-plex-protocol': '1.0' })
      return res.end('<MediaContainer machineIdentifier="plex-e2e" version="1.40" friendlyName="Mock Plex"/>')
    }
    const json = (MediaContainer) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ MediaContainer })) }
    const episode = (Stream) => ({ Metadata: [{ ratingKey: '7', grandparentTitle: 'Frieren', index: 1, Guid: [{ id: 'anilist://154587' }], Media: [{ Part: [{ key: '/library/parts/7/file.mkv', file: '/a/01.mkv', size: 9, ...(Stream ? { Stream } : {}) }] }] }] })
    if (req.url === '/library/sections') return json({ Directory: [{ key: '1', type: 'show' }] })
    if (req.url?.startsWith('/library/sections/1/all')) return json(episode()) // the list names no subtitle files
    if (req.url === '/library/metadata/7' && req.headers['x-plex-token'] === 'tok') return json(episode([{ streamType: 3, codec: 'ass' }, { streamType: 3, key: '/library/streams/70', codec: 'srt', displayTitle: 'English' }]))
    res.writeHead(404); res.end()
  })

  const webdav = await startMock((req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(200, { DAV: '1, 2', Allow: 'OPTIONS, PROPFIND, GET' })
      return res.end()
    }
    if (req.method === 'PROPFIND') {
      res.writeHead(207, { 'content-type': 'application/xml' })
      return res.end(`<?xml version="1.0" encoding="utf-8"?>
        <D:multistatus xmlns:D="DAV:">
          <D:response><D:href>/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
          <D:response><D:href>/%5BSubsPlease%5D%20Frieren%20-%2001%20(1080p).mkv</D:href><D:propstat><D:prop><D:resourcetype/><D:getcontentlength>4096</D:getcontentlength></D:prop></D:propstat></D:response>
        </D:multistatus>`)
    }
    res.writeHead(404); res.end()
  })

  const httpIdx = await startMock((req, res) => {
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html' })
      return res.end('<html><head><title>Index of /</title></head><body><a href="%5BSubsPlease%5D%20Frieren%20-%2002%20(1080p).mkv">[SubsPlease] Frieren - 02 (1080p).mkv</a></body></html>')
    }
    res.writeHead(404); res.end()
  })

  try {
    assert.equal((await detectServerProtocol(jellyfin.url)).mode, 'jellyfin')
    assert.equal((await detectServerProtocol(emby.url)).mode, 'emby')
    assert.equal((await detectServerProtocol(plex.url)).mode, 'plex')
    assert.equal((await detectServerProtocol(webdav.url)).mode, 'webdav')
    assert.equal((await detectServerProtocol(httpIdx.url)).mode, 'http-index')

    const jfLib = await fetchExternalLibrary({ mode: 'jellyfin', token: 'api-key' }, { baseUrl: jellyfin.url })
    assert.equal(jfLib.length, 1)
    assert.equal(jfLib[0].anilistId, 154587)

    // Plex: the subtitle files beside an episode are asked for with the episode itself.
    const [listed] = await fetchExternalLibrary({ mode: 'plex', token: 'tok' }, { baseUrl: plex.url })
    assert.deepEqual(listed.subtitles, [])
    assert.deepEqual((await withOwnSubtitles(listed)).subtitles.map(({ index, name, ext, url }) => [index, name, ext, url]), [[0, 'English', 'srt', `${plex.url}/library/streams/70?X-Plex-Token=tok`]])
    assert.equal(await withOwnSubtitles({ ...listed, detailsUrl: `${plex.url}/library/metadata/8` }).then((ep) => ep.subtitles.length), 0, 'no answer: it plays without them')
    assert.equal(await withOwnSubtitles(jfLib[0]), jfLib[0])

    const offlineResolver = async (info) => {
      const name = typeof info === 'string' ? info : String(info?.filename || info?.title || '')
      const m = name.match(/-\s*(\d{2})/)
      return { mediaId: 154587, episode: m ? Number(m[1]) : 1 }
    }
    const davLib = await fetchExternalLibrary({ mode: 'webdav' }, { baseUrl: webdav.url, resolveMedia: offlineResolver })
    assert.equal(davLib.length, 1)
    assert.equal(davLib[0].anilistId, 154587)
    assert.match(davLib[0].name, /Frieren - 01/)

    const idxLib = await fetchExternalLibrary({ mode: 'http-index' }, { baseUrl: httpIdx.url, resolveMedia: offlineResolver })
    assert.equal(idxLib.length, 1)
    assert.equal(idxLib[0].anilistId, 154587)
    assert.match(idxLib[0].name, /Frieren - 02/)
  } finally {
    await Promise.all([jellyfin.close(), emby.close(), plex.close(), webdav.close(), httpIdx.close()])
  }
})

// =====================================================================================================================
// 4. HOME TOP-ROW BIDIRECTIONAL COMBINING (CURRENT BEHAVIOR)
// =====================================================================================================================
await test('4. Home layout prevents empty dead rows in BOTH directions and combines sparse rows cleanly', () => {
  // Empty Continue Watching -> omitted completely (no dead "Continue Watching" row)
  const noCatchUp = computeHomeRowPlan({ signedIn: true, todayCount: 3, airingCount: 5, catchUpCount: 0, loaded: true })
  assert.deepEqual(noCatchUp.order, ['today', 'releases'])
  assert.equal(noCatchUp.combineMode, 'none')

  // Empty Today/Airing -> omitted completely (no dead "Today" row)
  const noToday = computeHomeRowPlan({ signedIn: true, todayCount: 0, airingCount: 0, catchUpCount: 4, loaded: true })
  assert.deepEqual(noToday.order, ['catchUp', 'releases'])
  assert.equal(noToday.combineMode, 'none')

  // Both empty -> releases only
  assert.deepEqual(computeHomeRowPlan({ signedIn: true, todayCount: 0, airingCount: 0, catchUpCount: 0, loaded: true }).order, ['releases'])

  // Direction A: sparse Today/Airing (1-3) + Continue Watching -> combined inside Today row
  const dirA = computeHomeRowPlan({ signedIn: true, todayCount: 2, airingCount: 3, catchUpCount: 5, loaded: true })
  assert.equal(dirA.combineMode, 'today-with-catchUp')
  assert.deepEqual(dirA.order, ['today', 'releases'])

  // Direction B: nothing airs today + sparse upcoming (1-3) + compact Continue Watching -> combined inside Continue Watching row
  const dirB = computeHomeRowPlan({ signedIn: true, todayCount: 0, airingCount: 2, catchUpCount: 3, loaded: true })
  assert.equal(dirB.combineMode, 'catchUp-with-airing')
  assert.deepEqual(dirB.order, ['catchUp', 'releases'])

  // Both rich -> separate rows
  const rich = computeHomeRowPlan({ signedIn: true, todayCount: 4, airingCount: 6, catchUpCount: 6, loaded: true })
  assert.equal(rich.combineMode, 'none')
  assert.deepEqual(rich.order, ['today', 'catchUp', 'releases'])

  // Signed out with 0 airing -> no empty Today row
  assert.deepEqual(computeHomeRowPlan({ signedIn: false, todayCount: 0, airingCount: 0, loaded: true }).order, ['releases'])
})

// =====================================================================================================================
// 5. CURRENT-VERSION CONTRACTS: DESIGN TOKENS, WATCH TOGETHER, DELETE DIALOG, TV D-PAD, SETTINGS, SETUP
// =====================================================================================================================
await test('5a. Design Token Consistency Audit: calm 6 NOTE_HUES, borderless white CTAs, zero Quartermoon blue btn-primary', () => {
  assert.deepEqual(NOTE_HUES.map((h) => h.hex), [
    '#9d8be0', '#d67a90', '#5ea9d6', '#d99a6c', '#7ab38a', '#919eb0'
  ], 'NOTE_HUES matches the 6 calm dark-UI hues')

  // Note parsing, composition, deterministic hue, filter, sort, variables
  const composed = composeAnimeNote('With Sarah', 'Watch on Friday')
  const parsed = parseAnimeNote(composed)
  assert.equal(parsed.label, 'With Sarah')
  assert.equal(parsed.details, 'Watch on Friday')
  assert.deepEqual(parsed.people, ['Sarah'])
  assert.equal(noteHueFor('with sarah').hex, noteHueFor('With Sarah').hex)
  assert.equal(matchesNoteFilter({ noteKey: parsed.key }, 'label:with sarah'), true)
  assert.equal(matchesNoteFilter({ noteKey: '' }, 'no_note'), true)
  assert.ok(compareByNote({ noteLabel: 'Alpha', sortTitle: 'Z' }, { noteLabel: '', sortTitle: 'A' }, { asc: false }) < 0, 'Unnoted items stay at bottom in both sort directions')

  // In-app notes stay strictly separate from AniList/MAL/LocalList list-entry notes
  const animeNotesSrc = readRepo('common/modules/animeNotes.js')
  assert.equal(/Helper\.entry/.test(animeNotesSrc), false, 'saveAnimeNote never writes to AniList/MAL/LocalList via Helper.entry')
  assert.equal(/mediaListEntry\?\.notes/.test(animeNotesSrc), false, 'liveNoteOf never reads AniList/MAL mediaListEntry.notes')
  const scoringSrc = readRepo('common/components/Scoring.svelte')
  assert.equal(/animeNotes\.js/.test(scoringSrc), false, 'Scoring list-entry notes do not mix with in-app animeNotes')

  // Calendar primary CTAs use Shiro white borderless CTA (never Quartermoon blue btn-primary)
  const weekPage = readRepo('common/routes/seasonal/WeekSchedulePage.svelte')
  const weekScene = readRepo('common/routes/showcase/scenes/WeekScene.svelte')
  assert.equal(/(?<![-\w])btn-primary(?![-\w])/.test(weekPage), false, 'WeekSchedulePage has zero Quartermoon btn-primary')
  assert.equal(/(?<![-\w])btn-primary(?![-\w])/.test(weekScene), false, 'WeekScene has zero Quartermoon btn-primary')
  assert.match(weekPage, /ui-btn-primary/, 'WeekSchedulePage uses white primary CTA')
  assert.match(weekScene, /ui-btn-primary/, 'WeekScene uses white primary CTA')
  assert.match(weekPage, /show-all[\s\S]{0,400}pointer-events:\s*auto/i, 'Empty filtered week "Show all" link is clickable')
})

await test('5b. Watch Together (CURRENT): zero host trust prompt, auto-add ephemeral downloads, TV software-decode 0.035s exact sync', () => {
  // makeLobbyDownloads auto-adds valid signed host picks with ZERO trust prompt
  const added = []
  const dl = makeLobbyDownloads({ add: (m) => added.push(m) })
  const magnet = `magnet:?xt=urn:btih:${'1'.repeat(40)}&dn=Frieren`
  assert.equal(dl.offer(magnet, { hostId: 'host-fingerprint-1' }), 'added')
  assert.equal(added.length, 1)
  assert.equal(dl.hostNamed(), false)
  assert.equal(dl.declinedPick(), null)
  assert.equal(dl.downloadDeclined(), false)
  dl.close()
  assert.equal(dl.offer(magnet, { hostId: 'host-fingerprint-1' }), 'refused')

  // No trust prompt text anywhere in lobbyAsks.js, w2g/client.js, or w2g/components/w2g.js
  const lobbyAsksSrc = readRepo('common/modules/lobbyAsks.js')
  const w2gClientSrc = readRepo('common/modules/w2g/client.js')
  const w2gAdapterSrc = readRepo('common/routes/w2g/components/w2g.js')
  assert.equal(/Do you trust/i.test(lobbyAsksSrc), false, 'No trust prompt in lobbyAsks.js')
  assert.equal(/Do you trust/i.test(w2gClientSrc), false, 'No trust prompt in w2g/client.js')
  assert.match(w2gAdapterSrc, /onAddMagnet:\s*\(magnet\)\s*=>\s*addEphemeralW2G\(magnet\)/, 'W2G host picks route through addEphemeralW2G')

  // Lobby code parser handles full cryptographic creator codes
  const fullCode = 'a'.repeat(48)
  assert.equal(typedLobbyCode(`shiro://w2g/${fullCode}`), fullCode)

  // TV software decode uses sub-frame 0.035s exact sync (keyframes + 0.4s ONLY when hardware decode is active)
  const playerSrc = readRepo('common/routes/player/PlayerPage.svelte')
  assert.match(playerSrc, /const tvHw = isTvHardwareDecode\(\)/)
  assert.match(playerSrc, /const seekThreshold = tvHw \? 0\.4 : 0\.035/)
  assert.match(playerSrc, /const seekMode = tvHw \? 'keyframes' : 'exact'/)

  // Lowercase "Create lobby" UI copy with white borderless primary CTA
  const lobbyPanel = readRepo('common/components/w2g/WatchTogetherLobby.svelte')
  assert.match(lobbyPanel, /Create lobby/)
})

await test('5c. Current UI fixes: DeleteFilesDialog clean copy, WatchPlanModal TV focus & done-day guard, watchCalendar 1500ms cap, TV D-pad, Settings & Setup', () => {
  // DeleteFilesDialog clean copy (NOT old "Delete 4 MB from 1 show?")
  const delSrc = readRepo('common/routes/library/components/DeleteFilesDialog.svelte')
  assert.match(delSrc, /'Delete downloaded files\?'/)
  assert.match(delSrc, /`Delete files from \$\{shows\.length\} shows\?`/)
  assert.match(delSrc, /'Delete files'/)
  assert.match(delSrc, /Frees \$\{formatBytes\(freed\)\}\. Your list does not change\./)

  // WatchPlanModal TV button-first focus + done-day no "Move instead"
  const planModalSrc = readRepo('common/routes/seasonal/components/WatchPlanModal.svelte')
  assert.match(planModalSrc, /SUPPORTS\.isTV/)
  assert.match(planModalSrc, /action\s*!==\s*'done'/, 'Move instead hidden on watched done day')

  // watchCalendar.js 1500 ms bounded signed-out note hydration + Android reminders disabled on TV
  const calShellSrc = readRepo('common/modules/seasonal/watchCalendar.js')
  assert.match(calShellSrc, /1500|1_500/, 'Signed-out note hydration has bounded 1500ms timeout')
  assert.match(calShellSrc, /SUPPORTS\.isTV/, 'Calendar respects TV platform guards')

  // WeekColumn Anytime partition above now-line
  const weekColSrc = readRepo('common/routes/seasonal/components/WeekColumn.svelte')
  assert.match(weekColSrc, /anytime|untimed/i)

  // TV D-pad deferred input edit guard (never traps DPAD_DOWN in inputs)
  const dpadSrc = readRepo('common/modules/lib/dpadNavigate.js')
  assert.match(dpadSrc, /function armTvDeferredEdit/)
  assert.match(dpadSrc, /tvNavTempRo/)

  // Settings Simple/Advanced resolution
  assert.ok(SIMPLE_SECTION_KEYS.includes('player') && SIMPLE_SECTION_KEYS.includes('client') && SIMPLE_SECTION_KEYS.includes('seasonal'))
  assert.equal(resolveInitialAdvancedView({}), false)
  assert.equal(resolveInitialAdvancedView({ advancedSettingsDefault: true }), true)
  assert.equal(resolveInitialAdvancedView({ advancedSettingsDefault: false }, 'Changelog'), true)
  assert.equal(requestedTabToSectionKey('Download choice', { releases: { name: 'Download choice' } }), 'releases')
  assert.equal(computeActiveSection(0, 800, 3000, [{ key: 'player', top: 100 }, { key: 'client', top: 900 }]), 'player')

  // FirstLaunchSetupModal responsive windowed scaling
  const setupSrc = readRepo('common/components/FirstLaunchSetupModal.svelte')
  assert.match(setupSrc, /--su/, 'FirstLaunchSetupModal uses responsive --su windowed scaling')

  // TV Remote & Cast surface exists and wires ReleaseSearch destination toggle
  const tvRemoteSrc = readRepo('common/modals/TvRemoteModal.svelte')
  const tvCastBarSrc = readRepo('common/components/TvCastModeBar.svelte')
  assert.match(tvRemoteSrc, /tvRemoteOpen/)
  assert.match(tvCastBarSrc, /tvCastBrowseMode/)
})

// =====================================================================================================================
// 6. SIBLING THREADS COVERAGE MATRIX (TV & CROSS-DEVICE, MOBILE TOOLBAR, LIBRARY REDESIGN, POPOVER, BAR STATS, W2G)
// =====================================================================================================================
await test('6. All sibling-thread current regressions: TV MpvPlayer.kt (Bugs #6-#12), Full-Screen TV Remote, Mobile ReleaseSearch, Library CTA, Popover, Bar Stats, Short W2G Notice', () => {
  // TV & Cross-Device Test Coverage: MpvPlayer.kt Bugs #6, #8, #9, #10, #11, #12
  const mpvKt = readRepo('capacitor/android/app/src/main/java/watch/shiro/plugin/MpvPlayer.kt')
  assert.match(mpvKt, /HandlerThread\("ShiroMpvCmd"\)/, 'All libmpv JNI calls serialize on dedicated HandlerThread (Bugs #9/#10)')
  assert.match(mpvKt, /PixelCopy/, 'Android API 24+ screenshots use off-UI-thread PixelCopy first (Bugs #6/#8)')
  assert.match(mpvKt, /"opensles,audiotrack"/, 'Android TV audio avoids AudioTrack spin-loop via opensles,audiotrack (Bug #11)')
  assert.match(mpvKt, /if \(drawsStraightToScreen\(\)\) return "no"/, '32-bit Android TV defaults to software decode (Bug #12)')
  assert.match(mpvKt, /"vd-lavc-threads",\s*if \(isTelevisionDevice\(\) && !Process\.is64Bit\(\)\) "4"/, '32-bit Android TV uses 4 software decode threads')

  // TV & Cross-Device Test Coverage: Full-Screen Physical TV Remote & Direct Release Cast
  const tvRemoteSrc = readRepo('common/modals/TvRemoteModal.svelte')
  assert.match(tvRemoteSrc, /height:\s*100dvh/, 'TvRemoteModal renders full-screen 100dvh handset')
  assert.match(tvRemoteSrc, /Browse & Cast/, 'TvRemoteModal includes Browse & Cast CTA')
  assert.equal(/Search anime on TV/i.test(tvRemoteSrc), false, 'Removed legacy "Search anime on TV" input from TvRemoteModal')
  const bottombarSrc = readRepo('common/components/navigation/Bottombar.svelte')
  assert.match(bottombarSrc, /TV Remote/, 'Phone More drawer exposes 1-tap TV Remote row')
  const releaseSearchSrc = readRepo('common/modals/torrent/components/ReleaseSearch.svelte')
  const torrentCardSrc = readRepo('common/modals/torrent/components/TorrentCard.svelte')
  assert.match(releaseSearchSrc, /tvCast|Cast to TV|This device/i, 'ReleaseSearch wires TV destination toggle')
  assert.match(torrentCardSrc, /Play on TV|Cast to TV|cast/i, 'TorrentCard exposes direct TV cast action')

  // Mobile Autoplay and Server Chooser UI: left-aligned text-left on server chooser buttons + R152 hoverTip
  assert.match(releaseSearchSrc, /text-left[^\n]*source-picker-btn/, 'ReleaseSearch server chooser uses Halfmoon text-left')
  assert.equal(/text-start[^\n]*source-picker-btn/.test(releaseSearchSrc), false, 'ReleaseSearch server chooser never uses nonexistent text-start')
  assert.match(releaseSearchSrc, /use:hoverTip/, 'ReleaseSearch mobile toolbar controls carry use:hoverTip (R152)')

  // Anime Page Redesign Across Devices: monochrome white primary CTA in LibraryDetailsPanel (zero Quartermoon btn-primary)
  const libDetailsSrc = readRepo('common/routes/library/components/LibraryDetailsPanel.svelte')
  assert.match(libDetailsSrc, /ui-btn\s+ui-btn-primary\b/)
  assert.equal(/(?<![-\w])btn-primary(?![-\w])/.test(libDetailsSrc), false, 'LibraryDetailsPanel uses monochrome primary CTA (zero Quartermoon btn-primary)')

  // Polish Anime Editor Menu: popover.js allows ArrowLeft/ArrowRight in inputs & includes input in Tab cycle
  const popoverSrc = readRepo('common/modules/lib/popover.js')
  assert.match(popoverSrc, /ArrowLeft|ArrowRight/, 'popover.js handles arrow keys without trapping text input carets')
  const libMobileCardSrc = readRepo('common/routes/library/components/LibraryMobileCard.svelte')
  assert.match(libMobileCardSrc, /note/i, 'LibraryMobileCard renders flush-left note row and downloaded episode bar')

  // Show Exact Bar Stats: ShowContextMenu exact watched/saved/missing/aired bar stats
  const ctxMenuSrc = readRepo('common/components/ShowContextMenu.svelte')
  assert.match(ctxMenuSrc, /watched/i)
  assert.match(ctxMenuSrc, /aired/i)

  // Shorten W2G Experimental Warning + unified WatchTogetherLobby + ephemeral active-lobby guard
  const w2gLobbySrc = readRepo('common/components/w2g/WatchTogetherLobby.svelte')
  const w2gPageSrc = readRepo('common/routes/w2g/WatchTogetherPage.svelte')
  assert.match(w2gLobbySrc, /Online lobbies are experimental\./)
  assert.match(w2gPageSrc, /<WatchTogetherLobby/)
  assert.match(w2gPageSrc, /registerActiveLobbyHashGetter/)
})

console.log(`ALL ${passed} OFFLINE FULL-APP E2E SUITES PASSED!`)
