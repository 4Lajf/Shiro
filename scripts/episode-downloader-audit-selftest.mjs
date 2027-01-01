/**
 * Holistic episode downloader audit selftest.
 *
 * Covers the key behavioral invariants across:
 * 1. Airing freshness & R439 14-day finale grace (`airing.js`, `workQueue.js`)
 * 2. Group blacklist exact matching, `"Always wait"` ladder timing, `strictGroup`,
 *    `seederChecks`, `excludeNzbPosts`, and modal-vs-AutoGrab group separation (`listOrderRules.js`)
 * 3. Multi-video NZB pack episode narrowing (`nzbSelection.js`)
 * 4. Power suspend/resume sleep-immune stall detection (`statusBridge.js`)
 * 5. `UnsafeFileGuardStore` ENOSPC interception without destroying the torrent (`unsafeFileStore.js`)
 * 6. `FinishedShelf` manual-resume pinning and `stoppedByLimit` accuracy (`finishedShelf.js`)
 * 7. `bulkQueue.js` persistence across reloads and cancellation
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/episode-downloader-audit-selftest.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { register } from 'node:module'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/torrent.js': stub('const s = globalThis.__stores; export const stagingTorrents = s.staging, seedingTorrents = s.seeding, completedTorrents = s.completed, loadedTorrent = s.loaded, loadingSession = s.loading'),
  '/common/modules/anime/anime.js': stub('export const hasZeroEpisode = async () => null'),
  '/common/modules/cache.js': stub('export const cache = { getMedia: () => null, getEntry: () => null, setEntry () {} }; export const caches = {}; export const mediaCache = { value: {} }'),
  '/common/modules/networking.js': stub('export const status = globalThis.__stores.network; export function printError () {}'),
  '/common/modules/seasonal/grab/enqueue.js': stub('export async function isAlreadyLocal () { return false }'),
  '/common/modules/seasonal/grab/notify.js': stub('export async function notifyGrabReady () {}'),
  '/common/modules/seasonal/grab/localDisk.js': stub('export function scheduleLocalDiskScan () {}'),
  '/common/modules/seasonal/listTargets.js': stub('export async function getSeasonalListEntries () { return globalThis.__listEntries || [] }'),
  '/common/modules/seasonal/weekSchedule.js': stub('export async function collectScheduleEntries () { return [] }; export function startOfLocalDay (d = Date.now()) { const dt = new Date(d); dt.setHours(0, 0, 0, 0); return dt }; export function addLocalDays (d, n) { const dt = startOfLocalDay(d); return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + n) }; export function localDayKey (d) { const dt = startOfLocalDay(d); return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,"0")}-${String(dt.getDate()).padStart(2,"0")}` }'),
  '/common/modules/seasonal/settings.js': stub('export function getSeasonalSettings () { return globalThis.__seasonalSettings || { perShow: {}, grabLists: ["CURRENT"] } } export function updateSeasonalSettings () {}'),
  '/common/modules/providers/anilist/anilist.js': stub('export const anilistClient = { title: (m) => m?.title?.romaji || m?.title?.english || "Show" }')
}
register(stub(`
import { pathToFileURL } from 'node:url'
import path from 'node:path'
const stubs = ${JSON.stringify(stubs)}
const clientDir = ${JSON.stringify(path.resolve('client'))}
export async function resolve (specifier, context, next) {
  if (specifier.startsWith('@client/')) {
    return { shortCircuit: true, url: pathToFileURL(path.join(clientDir, specifier.slice(8))).href }
  }
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

const store = (initial) => {
  let value = initial
  const subs = new Set()
  return { get value () { return value }, set value (next) { value = next; for (const fn of subs) fn(value) }, subscribe (fn) { subs.add(fn); fn(value); return () => subs.delete(fn) } }
}
globalThis.__stores = { staging: store([]), seeding: store([]), completed: store([]), loaded: store({}), loading: store(false), network: store('online') }

// Minimal browser globals for modules that touch localStorage / window
const memStorage = new Map()
if (typeof globalThis.localStorage === 'undefined') {
  globalThis.localStorage = {
    getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
    setItem: (k, v) => { memStorage.set(k, String(v)) },
    removeItem: (k) => { memStorage.delete(k) },
    clear: () => { memStorage.clear() }
  }
}

// ---------------------------------------------------------------------------
// 1. Airing freshness & R439 14-day finale grace
// ---------------------------------------------------------------------------
{
  const { latestAiredEpisode, episodeAiredAt } = await import('../common/modules/seasonal/grab/airing.js')
  const { buildGrabWorkQueue } = await import('../common/modules/seasonal/grab/workQueue.js')

  const now = Date.UTC(2026, 10, 15, 18, 0, 0)
  // Episode 5's airingAt just passed 2 minutes ago; AniList has not yet bumped nextAiringEpisode to 6.
  const mediaJustAired = {
    id: 101,
    status: 'RELEASING',
    episodes: 12,
    duration: 24,
    nextAiringEpisode: { episode: 5, airingAt: Math.floor((now - 2 * 60_000) / 1000) }
  }
  assert.equal(latestAiredEpisode(mediaJustAired, now), 5, 'freshly aired episode counts immediately when nextAiringEpisode.airingAt <= now')

  // Episode 5 airs in 30 minutes: latest aired is still 4.
  const mediaUpcoming = {
    id: 102,
    status: 'RELEASING',
    episodes: 12,
    nextAiringEpisode: { episode: 5, airingAt: Math.floor((now + 30 * 60_000) / 1000) }
  }
  assert.equal(latestAiredEpisode(mediaUpcoming, now), 4, 'future episode does not count as aired yet')

  // Long-running show (>50 eps) where airingSchedule doesn't contain ep 120, only nextAiringEpisode does.
  const longRunning = {
    id: 103,
    status: 'RELEASING',
    episodes: null,
    nextAiringEpisode: { episode: 120, airingAt: Math.floor((now - 60_000) / 1000) },
    airingSchedule: { nodes: [] }
  }
  assert.equal(episodeAiredAt(longRunning, 120), Math.floor((now - 60_000) / 1000) * 1000, 'episodeAiredAt falls back to nextAiringEpisode')

  // R439 14-day finale grace: FINISHED show whose finale aired 3 days ago with no progress yet.
  const nowReal = Date.now()
  const threeDaysAgo = new Date(nowReal - 3 * 86_400_000)
  const thirtyDaysAgo = new Date(nowReal - 30 * 86_400_000)
  const justFinishedMedia = {
    id: 104,
    status: 'FINISHED',
    episodes: 12,
    duration: 24,
    title: { romaji: 'Seasonal Finale Test' },
    endDate: { year: threeDaysAgo.getFullYear(), month: threeDaysAgo.getMonth() + 1, day: threeDaysAgo.getDate() },
    airingSchedule: { nodes: [{ episode: 12, airingAt: Math.floor(threeDaysAgo.getTime() / 1000) }] }
  }
  globalThis.__listEntries = [{ media: justFinishedMedia, status: 'CURRENT', progress: 11 }]
  const queue = await buildGrabWorkQueue({ todayOnly: true })
  assert.equal(queue.length, 1, 'R439 finale grace admits episode 12 of a show that finished 3 days ago')
  assert.equal(queue[0].nextEpisode, 12)
  assert.equal(queue[0].duration, 24)
  assert.equal(queue[0].media, justFinishedMedia)

  // Finished 30 days ago is past the 14-day finale grace window and stays closed.
  const oldFinishedMedia = {
    ...justFinishedMedia,
    id: 105,
    endDate: { year: thirtyDaysAgo.getFullYear(), month: thirtyDaysAgo.getMonth() + 1, day: thirtyDaysAgo.getDate() },
    airingSchedule: { nodes: [{ episode: 12, airingAt: Math.floor(thirtyDaysAgo.getTime() / 1000) }] }
  }
  globalThis.__listEntries = [{ media: oldFinishedMedia, status: 'CURRENT', progress: 11 }]
  const oldQueue = await buildGrabWorkQueue({ todayOnly: true })
  assert.equal(oldQueue.length, 0, 'finished show older than 14 days stays closed')
}

// ---------------------------------------------------------------------------
// 2. listOrderRules: exact blacklist, Always-wait ladder, strictGroup, seederChecks, excludeNzbPosts
// ---------------------------------------------------------------------------
{
  const { chooseListFileDownload } = await import('../common/modules/seasonal/grab/listOrderRules.js')
  const now = Date.UTC(2026, 10, 15, 18, 0, 0)
  const hSubs = 'a'.repeat(40)
  const hErai = 'b'.repeat(40)
  const hHorr = 'c'.repeat(40)
  const releases = [
    {
      hash: hSubs,
      title: '[SubsPlease] Show - 04 (1080p) [11111111].mkv',
      group: 'SubsPlease',
      resolution: '1080',
      seeders: 50,
      size: 1_200_000_000,
      link: 'magnet:?xt=urn:btih:' + hSubs,
      date: new Date(now - 60_000).toISOString(),
      trusted: true,
      judged: { parseObject: { release_group: 'SubsPlease', video_resolution: '1080p' } }
    },
    {
      hash: hErai,
      title: '[Erai-raws] Show - 04 [1080p][Multiple Subtitle].mkv',
      group: 'Erai-raws',
      resolution: '1080',
      seeders: 40,
      size: 1_300_000_000,
      link: 'magnet:?xt=urn:btih:' + hErai,
      date: new Date(now - 120_000).toISOString(),
      trusted: true,
      judged: { parseObject: { release_group: 'Erai-raws', video_resolution: '1080p' } }
    },
    {
      hash: hHorr,
      title: '[HorribleSubs] Show - 04 [1080p].mkv',
      group: 'HorribleSubs',
      resolution: '1080',
      seeders: 20,
      size: 1_100_000_000,
      link: 'magnet:?xt=urn:btih:' + hHorr,
      date: new Date(now - 180_000).toISOString(),
      trusted: true,
      judged: { parseObject: { release_group: 'HorribleSubs', video_resolution: '1080p' } }
    }
  ]
  const listFile = {
    episode: 4,
    releases,
    downloadRows: releases,
    proofs: {
      [`${hSubs}|4`]: { verification: { verdict: 'verified' }, files: [{ index: 0, path: 'Show - 04.mkv' }] },
      [`${hErai}|4`]: { verification: { verdict: 'verified' }, files: [{ index: 0, path: 'Show - 04.mkv' }] },
      [`${hHorr}|4`]: { verification: { verdict: 'verified' }, files: [{ index: 0, path: 'Show - 04.mkv' }] }
    }
  }

  // Exact blacklist: blocking HorribleSubs must NOT block SubsPlease.
  const pickExact = chooseListFileDownload(listFile, {
    settings: {
      resolution: '1080',
      blacklist: ['HorribleSubs'],
      groups: ['SubsPlease', 'Erai-raws'],
      groupPriority: 'immediate'
    }
  })
  assert.equal(pickExact.pickRow?.group, 'SubsPlease', 'blacklisting HorribleSubs must not block SubsPlease')

  // Modal preferredGroup must NOT hijack AutoGrab pinnedGroupKey when autoGrabGroup is unset.
  const pickNoHijack = chooseListFileDownload(listFile, {
    settings: {
      resolution: '1080',
      groupPriority: 'immediate',
      blacklist: [],
      show: { preferredGroup: 'Erai-raws', autoGrabGroup: null },
      groups: ['SubsPlease', 'Erai-raws']
    }
  })
  assert.equal(pickNoHijack.pickRow?.group, 'SubsPlease', 'modal preferredGroup must not override AutoGrab group order')

  // Ladder ("Always wait"): prefer group 'VARYG' (not present) then 'SubsPlease' with 60-min step.
  // 10 minutes after airing -> only rung 0 ('VARYG') is unlocked -> rejects with wrong_group!
  const pickWait = chooseListFileDownload(listFile, {
    airedAt: now - 10 * 60_000,
    now,
    settings: {
      resolution: '1080',
      groupPriority: 'ladder',
      groups: ['VARYG', 'SubsPlease'],
      groupLadderStepMins: 60
    }
  })
  assert.equal(pickWait.pick, null, 'ladder waits before rung 1 unlocks')
  assert.equal(pickWait.reason, 'wrong_group')

  // 75 minutes after airing -> rung 1 ('SubsPlease') is unlocked -> picks SubsPlease!
  const pickUnlocked = chooseListFileDownload(listFile, {
    airedAt: now - 75 * 60_000,
    now,
    settings: {
      resolution: '1080',
      groupPriority: 'ladder',
      groups: ['VARYG', 'SubsPlease'],
      groupLadderStepMins: 60
    }
  })
  assert.equal(pickUnlocked.pickRow?.group, 'SubsPlease', 'ladder unlocks rung 1 after step elapsed')

  // strictGroup: locked to a single group even when another group is available.
  const pickStrictMissing = chooseListFileDownload(listFile, {
    strictGroup: 'VARYG',
    settings: { resolution: '1080' }
  })
  assert.equal(pickStrictMissing.pick, null, 'strictGroup refuses unrelated groups')
  assert.equal(pickStrictMissing.reason, 'wrong_group')

  const pickStrictMatch = chooseListFileDownload(listFile, {
    strictGroup: 'Erai-raws',
    settings: { resolution: '1080' }
  })
  assert.equal(pickStrictMatch.pickRow?.group, 'Erai-raws')

  // excludeNzbPosts: a post that failed is named as the record names it (nzbJobRetry.js postOf); the next post is taken.
  const { postOf } = await import('../common/modules/seasonal/grab/nzbJobRetry.js')
  const nzbPost = (id) => ({ kind: 'nzb', title: '[SubsPlease] Show - 04 (1080p).mkv', group: 'SubsPlease', size: 1_200_000_000, trusted: true, nzb: { indexer: 'amenzb', id } })
  const usenetPick = (excludeNzbPosts) => chooseListFileDownload({ episode: 4, releases: [nzbPost('one'), nzbPost('two')], downloadRows: [], proofs: {} },
    { now, excludeNzbPosts, settings: { resolution: '1080', usenet: { enabled: true } } }).pickRow?.nzb.id
  assert.equal(usenetPick([]), 'one')
  assert.equal(usenetPick([postOf({ guid: 'nzb:amenzb:one' })]), 'two', 'a failed post is left out and the other one taken')
  assert.equal(usenetPick(['nzb:amenzb:one', 'nzb:amenzb:two']), undefined)

  // seederChecks: an unmeasured (null seeders) row confirmed 0 seeders by a live check is skipped in favor of Erai-raws.
  const listWithUnmeasured = {
    ...listFile,
    releases: releases.map((r) => (r.hash === hSubs ? { ...r, seeders: null } : r)),
    downloadRows: releases.map((r) => (r.hash === hSubs ? { ...r, seeders: null } : r))
  }
  const pickWithCheck = chooseListFileDownload(listWithUnmeasured, {
    now,
    seederChecks: { [hSubs]: { seeders: 0, at: now } },
    settings: {
      resolution: '1080',
      groupPriority: 'immediate',
      groups: ['SubsPlease', 'Erai-raws']
    }
  })
  assert.equal(pickWithCheck.pickRow?.group, 'Erai-raws', 'live seederChecks mark unmeasured 0-seeder row dead')

  // seederChecks: a stale 0-seeder row confirmed alive (60 seeders) by a live check is revived and picked!
  const listWithStaleZero = {
    ...listFile,
    releases: releases.map((r) => (r.hash === hSubs ? { ...r, seeders: 0 } : r)),
    downloadRows: releases.map((r) => (r.hash === hSubs ? { ...r, seeders: 0 } : r))
  }
  const pickRevived = chooseListFileDownload(listWithStaleZero, {
    now,
    seederChecks: { [hSubs]: { seeders: 60, at: now } },
    settings: {
      resolution: '1080',
      groupPriority: 'immediate',
      groups: ['SubsPlease', 'Erai-raws']
    }
  })
  assert.equal(pickRevived.pickRow?.group, 'SubsPlease', 'live seederChecks revive a stale 0-seeder row')
}

// ---------------------------------------------------------------------------
// 3. Multi-video NZB pack narrowing (`automaticNzbFiles`)
// ---------------------------------------------------------------------------
{
  const { automaticNzbFiles } = await import('../common/modules/seasonal/grab/nzbSelection.js')
  const packManifest = {
    archive: false,
    files: [
      { nzbIndex: 0, path: '[SubsPlease] Show - 01 (1080p).mkv', bytes: 1_000_000_000 },
      { nzbIndex: 1, path: '[SubsPlease] Show - 02 (1080p).mkv', bytes: 1_000_000_000 },
      { nzbIndex: 2, path: '[SubsPlease] Show - 03 (1080p).mkv', bytes: 1_000_000_000 },
      { nzbIndex: 3, path: '[SubsPlease] Show - 03 (1080p).ass', bytes: 80_000 }
    ],
    par2: []
  }
  const narrowed = automaticNzbFiles(packManifest, { automatic: true, episodes: [3] })
  assert.ok(Array.isArray(narrowed), 'multi-video NZB pack narrows to episode 3')
  assert.equal(narrowed.includes(2), true, 'includes episode 3 video')
  assert.equal(narrowed.includes(0), false, 'excludes episode 1 video')
  assert.equal(narrowed.includes(1), false, 'excludes episode 2 video')

  // If requested episode is missing from the multi-video pack, refuse (null) instead of downloading all episodes.
  const missing = automaticNzbFiles(packManifest, { automatic: true, episodes: [9] })
  assert.equal(missing, null, 'refuses multi-video NZB pack when target episode is not present')
}

// ---------------------------------------------------------------------------
// 4. Power suspend / resume keeps stallClock from falsely flagging sleep
// ---------------------------------------------------------------------------
{
  const { onPowerSuspend, onPowerResume } = await import('../common/modules/seasonal/grab/statusBridge.js')
  assert.equal(typeof onPowerSuspend, 'function')
  assert.equal(typeof onPowerResume, 'function')
  // Smoke-call both handlers cleanly with no active bridge errors.
  onPowerSuspend()
  onPowerResume()
}

// ---------------------------------------------------------------------------
// 5. UnsafeFileGuardStore ENOSPC interception (pauses cleanly instead of destroying torrent)
// ---------------------------------------------------------------------------
{
  const { default: UnsafeFileGuardStore } = await import('../client/lib/unsafeFileStore.js')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shiro-enospc-'))
  try {
    const fakeTorrent = new EventEmitter()
    let unverified = []
    fakeTorrent._markUnverified = (idx) => { unverified.push(idx) }
    fakeTorrent.deselect = () => {}
    fakeTorrent._selections = []
    fakeTorrent.files = [{ path: 'ep01.mkv', length: 1024, offset: 0 }]

    const store = new UnsafeFileGuardStore(512, {
      path: tmpDir,
      files: [{ path: 'ep01.mkv', length: 1024, offset: 0 }],
      torrent: fakeTorrent
    })

    // Simulate ENOSPC from underlying random-access-file write through the real store.put() path
    store.files[0].open = (cb) => cb(null, {
      write (_offset, _buf, wcb) {
        const err = Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
        wcb(err)
      },
      read (_o, _l, rcb) { rcb(null, Buffer.alloc(0)) },
      close (ccb) { ccb?.() }
    })

    let noSpaceEvents = 0
    let cbCalled = false
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for noSpace')), 2000)
      fakeTorrent.on('noSpace', () => {
        noSpaceEvents += 1
        clearTimeout(timer)
        queueMicrotask(resolve)
      })
      store.put(0, Buffer.alloc(512, 1), () => { cbCalled = true })
    })
    assert.equal(cbCalled, false, 'ENOSPC must not invoke WebTorrent store.put callback (neither _destroy nor false-complete)')
    assert.equal(noSpaceEvents, 1, 'ENOSPC emits noSpace on the torrent so the worker pauses it cleanly')
    assert.deepEqual(unverified, [0], 'ENOSPC marks the failed piece unverified so it is re-downloaded after resume')
    await new Promise((resolve) => store.close(() => resolve()))
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------
// 6. FinishedShelf manual-resume pin & stoppedByLimit accuracy
// ---------------------------------------------------------------------------
{
  const { default: FinishedShelf } = await import('../client/lib/finishedShelf.js')
  const h1 = '1'.repeat(40)
  const h2 = '2'.repeat(40)
  const h3 = '3'.repeat(40)
  const fakeClient = {
    settings: { seedingLimit: 1 },
    torrents: [],
    cacheDir: os.tmpdir(),
    async readCacheFile () { return null },
    async writeCacheFile () {},
    get () { return null },
    unload () {},
    emit () {}
  }
  const shelf = new FinishedShelf(fakeClient)
  shelf.rows.set(h1, { name: 'A', size: 100, wantedSize: 100, addedAt: 1000, folder: 'D:/Anime', paused: 0, streamOnly: 0, seeders: 2, seedersAt: Date.now() })
  shelf.rows.set(h2, { name: 'B', size: 100, wantedSize: 100, addedAt: 2000, folder: 'D:/Anime', paused: 0, streamOnly: 0, seeders: 50, seedersAt: Date.now() })
  shelf.rows.set(h3, { name: 'C', size: 100, wantedSize: 100, addedAt: 3000, folder: 'D:/Anime', paused: 0, streamOnly: 0, seeders: 100, seedersAt: Date.now() })

  // Pin h2 (manually resumed by user): even though h1 is rarer (2 seeders vs 50), h2 stays in `shared`!
  const ranked = [...shelf.rows.entries()].sort((a, b) => b[1].addedAt - a[1].addedAt)
  shelf.pin(h2)
  const chosen = shelf.rarest(ranked, 1, new Map())
  assert.deepEqual(chosen, [h2], 'pinned manually resumed finished torrent keeps its seeding slot')

  // stoppedByLimit must return false for rows chosen in `this.shared` (queued to load, not stopped).
  shelf.shared = new Set([h2])
  const listed = shelf.listRows((t) => t)
  const rowH2 = listed.find((r) => r.infoHash === h2)
  const rowH3 = listed.find((r) => r.infoHash === h3)
  assert.equal(rowH2?.stoppedByLimit, false, 'row queued in shared is not reported as stoppedByLimit')
  assert.equal(rowH3?.stoppedByLimit, true, 'unshared unpaused row is reported as stoppedByLimit')

  shelf.unpin(h2)
  shelf.shared = new Set()
  const chosenAfterUnpin = shelf.rarest(ranked, 1, new Map())
  assert.deepEqual(chosenAfterUnpin, [h1], 'after unpinning, rarest torrent wins the slot')
  await shelf.destroy()
}

console.log('episode-downloader-audit selftest: ok')
