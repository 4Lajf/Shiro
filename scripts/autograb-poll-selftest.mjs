/**
 * One AutoGrab poll end to end (client.js `checkNow` / `grabShow`) on the index server (owner 2026-11-03 "Finder only
 * in the API"): the app searches, picks and walks nothing itself.
 *
 * - The served answer is taken as served when this viewer's settings pick as the unattended profile does; nothing else is asked.
 * - Settings that pick differently, continuity on another listed group, or a release already tried: POST /rank is asked with the
 *   viewer's preferences (lastUsed, excludeHashes) and its pick is taken; the served hand-off only for the same release.
 * - /rank refused, busy or out of reach: the episode is skipped as `index_unavailable` (asked again next poll); no search of the app's
 *   own runs: no nyaa, Anime Tosho or Electron request at all. 404: `no_result`.
 * - A private-tracker-only pick is refused (owner 2026-11-03); a used-up dead-swarm cap is still never asked again by a poll.
 *
 * No network: the index is a scripted fetch, Electron's `net` records any request (there must be none), the IPC surface is a fake
 * ledger, and the modules that reach the library, AniList or the torrent client (workQueue, listTargets, Helper, enqueue) are
 * stubbed through a resolve hook. IndexedDB is fake-indexeddb.
 *
 * Run: node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/autograb-poll-selftest.mjs
 */
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const electronStub = stub(`
import { EventEmitter } from 'node:events'
export const requests = []
export const net = {
  request: (opts) => {
    requests.push(opts.url)
    const req = new EventEmitter()
    req.setHeader = () => {}
    req.abort = () => {}
    req.end = () => setImmediate(() => req.emit('error', new Error('autograb poll selftest: no network')))
    return req
  }
}
export const ipcMain = { handle () {}, on () {} }
export const app = { getPath: () => globalThis.__ledgerDir }
export default { net, ipcMain, app }
`)
const stubs = {
  '/common/modules/seasonal/grab/workQueue.js': stub(`
export async function buildGrabWorkQueue (opts) {
  globalThis.__queueOpts = opts
  if (globalThis.__queueFails) throw new Error('Failed to load your anime list.')
  return (globalThis.__pollTargets || []).map(t => ({ ...t }))
}`),
  '/common/modules/seasonal/listTargets.js': stub(`
export async function getSeasonalListEntries () { return [] }`),
  '/common/modules/providers/helper.js': stub('export default class Helper { static isAuthorized () { return true } static hasList () { return true } }'),
  '/common/modules/seasonal/grab/enqueue.js': stub(`
export async function enqueueCandidate (args) { (globalThis.__enqueued ||= []).push(args); return globalThis.__enqueueAnswer ? globalThis.__enqueueAnswer(args) : { ok: true } }
export async function isAlreadyLocal () { return false }`),
  '/common/modules/seasonal/grab/notify.js': stub(`
export async function notifyGrabReady (ev) { (globalThis.__notified ||= []).push({ kind: 'ready', ...ev }) }
export async function notifyForeignOnly (ev) { (globalThis.__notified ||= []).push({ kind: 'foreign', ...ev }) }
export async function notifyCanDownload (ev) { (globalThis.__notified ||= []).push({ kind: 'can-download', ...ev }); return true }`),
  // What an installed extension answers AutoGrab with, while the Shiro source is off.
  '/common/modules/extensions/handler.js': stub('export const getExtensionListResults = async () => globalThis.__extensionAnswer'),
  // Waiting for a release has its own selftest (waiting-episodes-selftest.mjs); here a change it would get is only recorded.
  '/common/modules/seasonal/grab/waitingForRelease.js': stub(`
export function startWaitingForRelease () {}
export async function catchUpWaiting () { globalThis.__caughtUp = (globalThis.__caughtUp || 0) + 1; return 0 }
export async function onWaitedChange (ep) { (globalThis.__waited ||= []).push(ep); return 'ignored' }
export function passedOver () { return false }`),
  // The torrent engine's lists, as the download status bridge (statusBridge.js) reads them when the last case starts the client: the
  // real module needs a browser window (navigation.js), and on a slow machine its load outlived this file's checks (open work 10.35).
  '/common/modules/torrent.js': stub(`
const store = (value) => ({ value, subscribe (fn) { globalThis.__bridgeSubscribed = (globalThis.__bridgeSubscribed || 0) + 1; fn(value); return () => {} } })
export const stagingTorrents = store([])
export const seedingTorrents = store([])
export const completedTorrents = store([])
export const loadedTorrent = store(null)
export const loadingSession = store(false)
export const awayTorrents = store([])
export const stagedTargetMemory = { recall: (hash) => globalThis.__stagedFor?.[hash] || null, remember () {}, forget () {}, forgetMany () {} }
export async function pause () {}
export async function untrack () {}`)
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  if (specifier === 'electron') return { shortCircuit: true, url: ${JSON.stringify(electronStub)} }
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))
const untraced = []
globalThis.fetch = async (url) => { untraced.push(String(url)); throw new Error('autograb poll selftest: network disabled') }

const hex = (c) => c.repeat(40)
const HASH_A = hex('a')
const HASH_B = hex('b')
const HASH_E = hex('e')
const TARGET = { anilistId: 4242, anidbEid: 7, anidbAid: 8, titles: ['Boundary Show'], rawSearchTitles: ['Boundary Show'],
  displayTitle: 'Boundary Show', cover: '', nextEpisode: 1, episodes: 12, latestAired: 12, seasonHint: 1, format: 'TV', resolution: '1080', duration: 24 }

// —— The index: the show's id file (with the served answer) and POST /rank ——
const release = (btih, nyaa, group, res = '1080p') => ({ btih, name: `[${group}] Boundary Show - 01 (${res})`, size: 1_000_000_000, nyaa, seeders: 20,
  uploaded: '2026-04-30T20:46:07Z', source: ['nyaa'], nyaaTrusted: true })
const RELEASES = [release(HASH_A, 2104724, 'Group'), release(HASH_B, 2104725, 'Erai-raws'), release(HASH_E, 2104726, 'Erai-raws', '720p')]
const SERVED = { v: 3, pass: true, kind: 'torrent', delivered: { hash: HASH_A, attempt: 0, via: 'torrent' }, group: 'Group',
  pick: { ok: true, winner: { hash: HASH_A, group: 'Group', matchedEpisode: 1 }, ranked: RELEASES.map((r) => ({ hash: r.btih, group: r.name.slice(1, r.name.indexOf(']')), title: r.name })) },
  selectedFiles: [{ index: 0, path: '[Group] Boundary Show - 01 (1080p).mkv' }],
  handoff: { torrentUrl: 'https://nyaa.si/download/2104724.torrent', wantedEpisodes: [1], fileIndexHints: [], seasonHint: null, runtimeProof: null }, privatelyAvailable: [] }
const rankRow = (r, extra = {}) => ({ key: `torrent:${r.btih}`, copyKey: null, hash: r.btih, title: r.name, displayName: r.name, kind: 'torrent', link: `https://nyaa.si/download/${r.nyaa}.torrent`,
  pageUrl: `https://nyaa.si/view/${r.nyaa}`, host: 'nyaa', size: r.size, episodesCovered: 1, seeders: 20, group: r.name.slice(1, r.name.indexOf(']')), stale: false, ...extra })
const rankBody = (pick, extra = {}) => ({ anilistId: TARGET.anilistId, episode: 1, autoplay: null, hiddenRevisions: 0, resolution: null, shiro: { commit: 'c' }, pick,
  sections: { recommended: RELEASES.map((r) => rankRow(r)), usenet: [], private: [], foreign: [], possible: [], unseeded: [], unconfirmed: [], raw: [], ...extra } })
const index = { answer: SERVED, rank: null, listFile: null, asked: [], requests: 0, existence: null, existenceAsked: [], releases: null }
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
/** Every POST /rank of this whole test: each is the automatic download's or a hand grab's, so each says it is for a download. */
const everyRankAsk = []
const indexFetch = async (url, init = {}) => {
  const path = new URL(url).pathname
  if (path === '/site.json') return json(404, { error: 'not found' })
  index.requests++
  // The server's Nyaa check of a release: `index.existence` per hash; unset: the index does not serve it (404).
  const exists = /^\/releases\/([a-f0-9]{40})\/existence$/.exec(path)
  if (exists) {
    index.existenceAsked.push(exists[1])
    const body = index.existence?.[exists[1]]
    return body ? json(200, body) : json(404, { error: 'not found' })
  }
  // The episode's published `.list.json` (p4-4-14): served when `index.listFile` is set, else 404 (fallback to POST /rank).
  if (path === `/anime/anilist/${TARGET.anilistId}/1.list.json`) {
    return index.listFile ? json(200, index.listFile) : json(404, { error: 'not found' })
  }
  // The index's per-episode file (GET /anime/anilist/{id}/{ep}.json): the episode's entry, flattened.
  if (path === `/anime/anilist/${TARGET.anilistId}/1.json`) return json(200, { count: (index.releases || RELEASES).length, releases: index.releases || RELEASES, ...(index.answer ? { answer: index.answer } : {}) })
  if (path === '/rank' && init.method === 'POST') {
    const asked = JSON.parse(String(init.body))
    index.asked.push(asked)
    everyRankAsk.push(asked)
    // A function answers by the request (by the viewer's `prefs.usenet.enabled`).
    const r = (typeof index.rank === 'function' ? index.rank(asked) : index.rank) || { status: 503, body: { error: 'refused' } }
    return json(r.status, r.body, r.headers || {})
  }
  return json(404, { error: 'not found' })
}

// —— The record of automatic downloads and the app's bridge to it ——
// The record is the app's REAL one (electron/src/main/seasonal/ledger.js), kept in a temporary folder; the bridge below answers
// from it the way the app's own does (electron/src/main/seasonal/ipc.js). Before, a stand-in merged rows plainly and its
// "seen" mark did nothing: a reason that the real record clears stayed, no release was marked tried by a download, none was
// un-marked by a failure (half-built audit 2026-11-12, HB10). `ledger` is this test's handle on the real record.
globalThis.__ledgerDir = mkdtempSync(join(tmpdir(), 'shiro-poll-ledger-'))
process.on('exit', () => { try { rmSync(globalThis.__ledgerDir, { recursive: true, force: true }) } catch {} })
const real = await import('../electron/src/main/seasonal/ledger.js')
const book = real.loadLedger()
const emptied = (o) => { for (const k of Object.keys(o)) delete o[k]; return o }
const ledger = {
  /** The rows, by "show:episode" (the real map: a row put here by a case is what the real rules then work on). */
  get grabs () { return book.grabs },
  set grabs (rows) { Object.assign(emptied(book.grabs), rows) },
  /** Releases already tried. `add(hash)`: tried for the test's show and episode, as a download of it marks one. */
  get seen () {
    return {
      add: (hash, at = { anilistId: TARGET.anilistId, episode: TARGET.nextEpisode }) => real.markSeen({ infoHash: hash, ...at }),
      has: (hash) => !!book.seenHashes[hash]
    }
  },
  set seen (hashes) {
    for (const part of [book.seenHashes, book.seenFor, book.stuckHashes, book.seenGuids]) emptied(part)
    for (const hash of hashes || []) real.markSeen({ infoHash: hash, anilistId: TARGET.anilistId, episode: TARGET.nextEpisode })
  },
  /** Episodes the viewer does not want fetched again, by "show:episode". */
  get declined () { return { has: (key) => !!book.declined[key], get size () { return Object.keys(book.declined).length } } },
  set declined (keys) {
    emptied(book.declined)
    for (const key of keys || []) book.declined[key] = { at: Date.now(), reason: 'user' }
  }
}
const jobs = { asked: [], outcome: null }
const events = []
const seasonal = {}
globalThis.window = globalThis
globalThis.seasonal = seasonal
globalThis.torrent = {
  inspectSeasonalCandidate: async () => { throw new Error('the app inspects no candidate itself') },
  // The torrent worker's tracker scrape (`__scrape` per check; unset: the tracker did not answer).
  scrape: async (id, hashes) => { (globalThis.__scraped ||= []).push(hashes); return globalThis.__scrape ? globalThis.__scrape(hashes) : [] }
}
globalThis.__pollTargets = [TARGET]
const searched = []
Object.assign(seasonal, {
  searchNyaa: async (q) => { searched.push(`nyaa:${q}`); return { ok: false, items: [] } },
  searchAnimetosho: async () => { searched.push('animetosho'); return { ok: false, items: [] } },
  searchNewznab: async () => { searched.push('newznab'); return { ok: false, items: [] } },
  toshoByHash: async () => { searched.push('toshoByHash'); return { rows: [] } },
  nzbManifest: async () => { searched.push('nzbManifest'); return { ok: false } },
  nyaaExists: async () => { searched.push('nyaaExists'); return { ok: true, status: 200 } },
  toshoHashRecord: async () => { searched.push('toshoHashRecord'); return { status: 404 } },
  // As ipc.js 'seasonal:ledgerFlags' answers, field for field.
  ledgerFlags: async ({ anilistId, episode, infoHash } = {}) => {
    const named = anilistId != null && episode != null
    const grab = named ? real.getGrab(anilistId, episode) : null
    return {
      seenHash: !!(infoHash && real.isSeenHash(infoHash, named ? { anilistId, episode } : null)),
      claimedEpisode: named ? real.isClaimed(anilistId, episode) : false,
      declined: named ? real.isDeclined(anilistId, episode) : false,
      grabStatus: grab?.status || null,
      grabReason: grab?.reason || null,
      grabHash: grab?.hash || null,
      deadRetries: Number(grab?.deadRetries) || 0,
      grabUpdatedAt: Number(grab?.updatedAt) || 0,
      grabNzbJob: grab?.nzbJob || null,
      nzbFailed: Array.isArray(grab?.nzbFailed) ? grab.nzbFailed : [],
      nzbAside: grab?.nzbAside || null,
      besideLost: grab?.besideLost && typeof grab.besideLost === 'object' ? grab.besideLost : null
    }
  },
  // The Usenet download program's answer about a job (`jobs.outcome`; null: still running).
  nzbJobOutcome: async (opts) => { jobs.asked.push(opts); return jobs.outcome },
  upsertGrab: async (ev) => {
    events.push(structuredClone(ev))
    real.upsertGrab(ev || {})
  },
  markSeen: async (item) => { real.markSeen(item || {}) },
  dismissGrab: async ({ anilistId, episode } = {}) => { real.dismissGrab(anilistId, episode) },
  undeclineGrab: async ({ anilistId, episode } = {}) => { if (anilistId != null && episode != null) real.undeclineGrab(anilistId, episode) },
  getQueue: async () => real.getGrabs().slice(0, 100),
  pruneByProgress: async () => {},
  onQueueUpdated: () => () => {},
  getStatus: async () => ({}),
  getLedger: async () => ({ seenHashes: {}, seenGuids: {}, grabs: ledger.grabs })
})

await import('fake-indexeddb/auto')
globalThis.window.addEventListener ||= () => {}
globalThis.window.removeEventListener ||= () => {}
const { cache, caches } = await import('../common/modules/cache.js')
await cache.isReady
const electron = await import(electronStub)
const client = await import('../common/modules/seasonal/grab/client.js')
const { connectReleaseIndex } = await import('../common/modules/seasonal/grab/releaseIndexClient.js')
const { updateSeasonalSettings, getSeasonalSettings } = await import('../common/modules/seasonal/settings.js')
const { rememberGroup, clearGroup } = await import('../common/modules/seasonal/grab/groupAffinity.js')
const { reasonInfo } = await import('../common/modules/seasonal/grab/reasons.js')
const { settings } = await import('@/modules/settings.js')
settings.value = { ...settings.value, releaseIndexUrl: 'https://index.test' }
// Automatic downloads start off on a new install (coordinator decision #130): this viewer turned them on.
updateSeasonalSettings({ enabled: true, autoGrab: true })

let passed = 0
async function ok (name, fn) {
  await fn()
  passed++
  console.log(`  ok ${name}`)
}
function freshPoll ({ answer = SERVED, rank = null, listFile = null } = {}) {
  connectReleaseIndex({ url: 'https://index.test', fetch: indexFetch })
  ledger.grabs = {}
  ledger.seen = new Set()
  events.length = 0
  searched.length = 0
  electron.requests.length = 0
  index.answer = answer
  index.rank = rank
  index.listFile = listFile
  index.asked = []
  index.requests = 0
  index.existence = null
  index.existenceAsked = []
  index.releases = null
  globalThis.__enqueued = []
  globalThis.__notified = []
  // Each scenario is its own round: no show was given an episode a moment ago (byItself.js).
  client.forgetByItselfRound()
}
const poll = () => client.checkNow({ manual: false })
const taken = () => (globalThis.__enqueued || []).map((e) => e.item.infoHash)
const nothingSearched = () => {
  assert.deepEqual(searched, [], 'the app asks no search of its own')
  assert.deepEqual(electron.requests, [], 'and no Electron request')
}

console.log('AutoGrab poll: the index server picks')

await ok('the served answer is this viewer\'s pick: taken as served, with its hand-off, and nothing else is asked', async () => {
  freshPoll()
  const out = await poll()
  assert.equal(out.ok, true, String(out.error))
  assert.deepEqual(taken(), [HASH_A], JSON.stringify({ asked: index.asked }))
  assert.equal(globalThis.__enqueued[0].served.handoff.torrentUrl, SERVED.handoff.torrentUrl)
  assert.deepEqual(globalThis.__enqueued[0].served.selectedFiles, SERVED.selectedFiles)
  assert.equal(globalThis.__enqueued[0].matchedEpisode, 1)
  assert.deepEqual(index.asked, [], 'no POST /rank')
  nothingSearched()
})

await ok('settings that pick differently: POST /rank with them; its pick is taken, the served hand-off is not (another release)', async () => {
  const before = getSeasonalSettings().resolution
  updateSeasonalSettings({ resolution: '720' })
  try {
    freshPoll({ rank: { status: 200, body: rankBody({ btih: HASH_E, pass: true, unknownSwarm: false, reason: null, name: RELEASES[2].name, via: 'shiro', kind: 'torrent',
      selectedFiles: [{ index: 0, path: '[Erai-raws] Boundary Show - 01 (720p).mkv' }] }) } })
    const out = await poll()
    assert.equal(out.ok, true, String(out.error))
    assert.equal(index.asked.length, 1)
    assert.equal(index.asked[0].prefs.resolution, '720', 'the viewer\'s resolution is sent')
    assert.equal(index.asked[0].anilistId, TARGET.anilistId)
    assert.deepEqual(taken(), [HASH_E])
    const enq = globalThis.__enqueued[0]
    assert.equal(enq.served.handoff, null, 'the served hand-off belongs to the served release only')
    assert.deepEqual(enq.served.selectedFiles, [{ index: 0, path: '[Erai-raws] Boundary Show - 01 (720p).mkv' }])
    assert.equal(enq.item.link, 'https://nyaa.si/download/2104726.torrent', 'the served row of that release')
    nothingSearched()
  } finally {
    updateSeasonalSettings({ resolution: before })
  }
})

await ok('continuity on another listed group: POST /rank with lastUsed; a pick of the served release keeps its hand-off', async () => {
  rememberGroup(TARGET.anilistId, 'Erai-raws', 0, { resolution: '1080' })
  try {
    freshPoll({ rank: { status: 200, body: rankBody({ btih: HASH_B, pass: true, unknownSwarm: false, reason: null, via: 'shiro', kind: 'torrent', selectedFiles: [] }) } })
    await poll()
    assert.deepEqual(index.asked[0].prefs.lastUsed, { group: 'Erai-raws', resolution: '1080' })
    assert.deepEqual(taken(), [HASH_B])
    assert.equal(globalThis.__enqueued[0].event.group, 'Erai-raws')
    // The same release the server delivered: its hand-off and proven files come along.
    freshPoll({ rank: { status: 200, body: rankBody({ btih: HASH_A, pass: true, unknownSwarm: false, reason: null, via: 'shiro', kind: 'torrent', selectedFiles: [] }) } })
    await poll()
    assert.deepEqual(taken(), [HASH_A])
    assert.equal(globalThis.__enqueued[0].served.handoff.torrentUrl, SERVED.handoff.torrentUrl)
    assert.deepEqual(globalThis.__enqueued[0].served.selectedFiles, SERVED.selectedFiles)
  } finally {
    clearGroup(TARGET.anilistId)
  }
})

await ok('a release already tried: POST /rank with it excluded; a hand grab may take it again', async () => {
  freshPoll({ rank: { status: 200, body: rankBody({ btih: HASH_B, pass: true, unknownSwarm: false, reason: null, via: 'shiro', kind: 'torrent', selectedFiles: [] }) } })
  ledger.seen.add(HASH_A)
  await poll()
  assert.deepEqual(index.asked[0].prefs.excludeHashes, [HASH_A])
  assert.equal(index.asked[0].for, 'download', "the automatic download's ask says it is for a download")
  assert.deepEqual(taken(), [HASH_B])
  freshPoll()
  ledger.seen.add(HASH_A)
  const manual = await client.grabShow({ anilistId: TARGET.anilistId, episode: 1 })
  assert.equal(manual.ok, true, String(manual.error))
  assert.equal(index.asked.length, 1, 'a hand grab is a hand pick: ranked with userInitiated')
  assert.equal(index.asked[0].prefs.userInitiated, true)
  assert.equal(index.asked[0].for, 'download', 'so does a hand grab\'s')
  assert.equal(index.asked[0].prefs.excludeHashes, undefined, 'nothing excluded by hand')
})

await ok('/rank refused, busy, still looking or unreachable: nothing taken, own transient reason (asked again next poll), no search of the app\'s own', async () => {
  // Busy (429 / 504) and still looking (503 lookingUp) each get their own plain reason, not "unavailable".
  const { reasonInfo } = await import('../common/modules/seasonal/grab/reasons.js')
  const expectedLabel = {
    index_busy: 'Search service busy. Shiro will try again.',
    index_looking: 'Still looking for downloads',
    index_unavailable: 'Search service unavailable. Shiro will try again.'
  }
  for (const [rank, reason, wantRetryAfter] of [
    [{ status: 503, body: { error: 'refused' }, headers: { 'retry-after': '3600' } }, 'index_unavailable', undefined],
    [{ status: 504, body: { error: 'cap', retryAfterSeconds: 30 } }, 'index_busy', 30],
    [{ status: 429, body: {}, headers: { 'retry-after': '20' } }, 'index_busy', 20],
    [{ status: 503, body: { lookingUp: true, retryAfterSeconds: 20 } }, 'index_looking', 20],
    [{ status: 500, body: {} }, 'index_unavailable', undefined]
  ]) {
    freshPoll({ answer: null, rank })
    const out = await poll()
    assert.equal(out.ok, true, String(out.error))
    assert.deepEqual(taken(), [])
    const row = ledger.grabs[`${TARGET.anilistId}:1`]
    assert.equal(row.status, 'skipped')
    assert.equal(row.reason, reason, `HTTP ${rank.status}`)
    assert.equal(out.retryAfterSeconds, wantRetryAfter, `retryAfterSeconds for ${reason}`)
    assert.equal(reasonInfo(reason).label, expectedLabel[reason])
    assert.equal(row.detail.transient, true)
    nothingSearched()
  }
  // No index connected at all: the same, without a request.
  freshPoll({ answer: null })
  connectReleaseIndex({ url: '' })
  await poll()
  assert.equal(ledger.grabs[`${TARGET.anilistId}:1`].reason, 'index_unavailable')
  nothingSearched()
})

await ok('/rank has no target (404): `no_result`; its pick reason stands when it delivers nothing', async () => {
  freshPoll({ answer: null, rank: { status: 404, body: { error: 'no grab target' } } })
  await poll()
  assert.equal(ledger.grabs[`${TARGET.anilistId}:1`].reason, 'no_result')
  freshPoll({ answer: null, rank: { status: 200, body: rankBody({ btih: null, pass: false, unknownSwarm: false, reason: 'no_seeders' }) } })
  await poll()
  assert.deepEqual([ledger.grabs[`${TARGET.anilistId}:1`].status, ledger.grabs[`${TARGET.anilistId}:1`].reason], ['failed', 'no_seeders'])
  assert.deepEqual(taken(), [])
})

await ok('the next poll reuses the /rank answer while the episode file and the preferences are the same (waste audit 2026-11-06 B11)', async () => {
  freshPoll({ answer: null, rank: { status: 200, body: rankBody({ btih: null, pass: false, unknownSwarm: false, reason: 'no_seeders' }) } })
  await poll()
  await poll()
  assert.equal(index.asked.length, 1, 'one POST /rank for two polls')
  assert.equal(ledger.grabs[`${TARGET.anilistId}:1`].reason, 'no_seeders')
  freshPoll({ answer: null, rank: { status: 200, body: rankBody({ btih: null, pass: false, unknownSwarm: false, reason: 'no_seeders' }) } })
  await poll()
  assert.equal(index.asked.length, 1, 'a new connection asks again')
})

await ok('private-tracker-only and dangerous picks are refused (owner 2026-11-03, R32)', async () => {
  const priv = hex('9')
  freshPoll({ answer: null, rank: { status: 200, body: rankBody({ btih: priv, pass: true, unknownSwarm: false, reason: null, name: 'x', via: 'shiro', kind: 'torrent' },
    { private: [{ key: `private:${priv}`, hash: priv, title: 'x', size: 1, episodes: [1], trackerHosts: ['example.org'], private: true }] }) } })
  await poll()
  assert.equal(ledger.grabs[`${TARGET.anilistId}:1`].reason, 'private_tracker_only')
  freshPoll({ answer: null, rank: { status: 200, body: rankBody({ btih: HASH_B, pass: true, unknownSwarm: false, reason: null, via: 'shiro', kind: 'torrent',
    selectedFiles: [{ index: 0, path: 'Boundary Show - 01.mkv' }, { index: 1, path: 'Boundary Show - 01.exe' }] }) } })
  await poll()
  assert.equal(ledger.grabs[`${TARGET.anilistId}:1`].reason, 'unsafe_torrent')
  assert.deepEqual(taken(), [])
})

await ok('a used-up dead-swarm cap: the automatic poll leaves the episode alone for a day, then asks again; a hand grab always does', async () => {
  freshPoll()
  const key = `${TARGET.anilistId}:1`
  ledger.grabs[key] = { anilistId: TARGET.anilistId, episode: 1, status: 'skipped', reason: 'dead_swarm', deadRetries: 3, hash: hex('e'), updatedAt: Date.now() - 60_000 }
  const out = await poll()
  assert.equal(out.ok, true, String(out.error))
  assert.deepEqual(taken(), [], 'nothing enqueued')
  assert.deepEqual(events, [], 'the held row is left as it is, for the banner')
  assert.deepEqual([index.asked, index.requests], [[], 0], 'nothing asked of the server')
  // Given up a day ago (owner 2026-11-11: "doing anything as final is scary"): the episode gets its tries again, its count from none.
  freshPoll({ rank: { status: 200, body: rankBody({ btih: HASH_B, pass: true, unknownSwarm: false, reason: null, via: 'shiro', kind: 'torrent' }) } })
  ledger.grabs[key] = { anilistId: TARGET.anilistId, episode: 1, status: 'skipped', reason: 'dead_swarm', deadRetries: 3, hash: hex('e'), updatedAt: Date.now() - 24 * 60 * 60_000 - 1_000 }
  const later = await poll()
  assert.equal(later.ok, true, String(later.error))
  assert.deepEqual([events[0]?.status, events[0]?.reason, events[0]?.deadRetries], ['failed', 'dead_swarm', 0], 'a day later the count starts over')
  assert.equal(taken().length, 1, 'and the episode is picked again by itself')
  freshPoll({ rank: { status: 200, body: rankBody({ btih: HASH_B, pass: true, unknownSwarm: false, reason: null, via: 'shiro', kind: 'torrent' }) } })
  ledger.grabs[key] = { anilistId: TARGET.anilistId, episode: 1, status: 'skipped', reason: 'dead_swarm', deadRetries: 3, updatedAt: Date.now() }
  const manual = await client.grabShow({ anilistId: TARGET.anilistId, episode: 1 })
  assert.equal(manual.ok, true, String(manual.error))
  assert.equal(taken().length, 1, 'a hand grab still runs')
})

await ok('asked for by hand: any list and a switched-off show are looked at, a check by itself is not; nothing to look at is never "queued"', async () => {
  const media = { id: TARGET.anilistId, title: { userPreferred: 'Boundary Show' }, mediaListEntry: { status: 'COMPLETED', progress: 12 } }
  freshPoll()
  await client.grabShow({ anilistId: TARGET.anilistId, episode: 1, media })
  assert.deepEqual([globalThis.__queueOpts.askedMedia, globalThis.__queueOpts.byHand], [{ [TARGET.anilistId]: media }, true])
  await client.grabShow({ anilistId: TARGET.anilistId, episode: 1 })
  assert.deepEqual([...globalThis.__queueOpts.statuses].sort(), ['COMPLETED', 'CURRENT', 'DROPPED', 'PAUSED', 'PLANNING', 'REPEATING'], 'no data of the show: looked for on every list')
  freshPoll()
  await poll()
  assert.deepEqual([globalThis.__queueOpts.byHand, globalThis.__queueOpts.statuses, globalThis.__queueOpts.askedMedia], [undefined, undefined, undefined])
  const targets = globalThis.__pollTargets
  try {
    globalThis.__pollTargets = []
    const none = await client.grabShow({ anilistId: TARGET.anilistId, episode: 1 })
    assert.deepEqual(none.picker, { anilistId: TARGET.anilistId, episode: 1, reason: 'no_match' })
  } finally {
    globalThis.__pollTargets = targets
    clearGroup(TARGET.anilistId)
  }
})

await ok('the record cannot be read just now: whether an episode is wanted is not known, so the automatic poll takes nothing; a hand grab does', async () => {
  freshPoll({ rank: { status: 200, body: rankBody({ btih: HASH_B, pass: true, unknownSwarm: false, reason: null, via: 'shiro', kind: 'torrent' }) } })
  const flagsNow = seasonal.ledgerFlags
  seasonal.ledgerFlags = async (o) => ({ ...await flagsNow(o), unread: true })
  try {
    await poll()
    assert.deepEqual([taken(), index.requests], [[], 0])
    await client.grabShow({ anilistId: TARGET.anilistId, episode: 1 })
    assert.equal(taken().length, 1)
  } finally {
    seasonal.ledgerFlags = flagsNow
    clearGroup(TARGET.anilistId)
  }
  freshPoll()
  await poll()
  assert.equal(taken().length, 1, 'the next check takes it')
})

await ok('not wanted: the automatic poll leaves the episode alone; a hand grab takes it and makes it wanted again', async () => {
  const key = `${TARGET.anilistId}:1`
  freshPoll({ rank: { status: 200, body: rankBody({ btih: HASH_B, pass: true, unknownSwarm: false, reason: null, via: 'shiro', kind: 'torrent' }) } })
  ledger.declined = new Set([key])
  const out = await poll()
  assert.equal(out.ok, true, String(out.error))
  assert.deepEqual([taken(), index.requests], [[], 0], 'nothing asked, nothing taken')
  const manual = await client.grabShow({ anilistId: TARGET.anilistId, episode: 1 })
  assert.equal(manual.ok, true, String(manual.error))
  assert.equal(taken().length, 1, 'a hand grab still runs')
  assert.equal(ledger.declined.has(key), false, 'and the episode is wanted again (owner 2026-11-11: nothing is final in silence)')
  ledger.declined = new Set()
})

await ok('foreign only (the app\'s rule until 7204aa49, now the server\'s word): recorded as foreign_only and notified once', async () => {
  // The served answer says so: `failureReason: 'foreign_only'` with its `foreign[]`.
  const foreign = [{ hash: hex('f'), title: '[Fan] Boundary Show - 01 [Spanish]', languageLabel: 'Spanish', seeders: 4 }, { hash: hex('9'), title: '[Raw] Boundary Show - 01', languageLabel: 'RAW', seeders: 1 }]
  freshPoll({ answer: { v: 3, pass: false, delivered: null, failureReason: 'foreign_only', foreign, retry: { transient: false }, privatelyAvailable: [] } })
  const out = await poll()
  const row = ledger.grabs[`${TARGET.anilistId}:1`]
  assert.deepEqual([row.status, row.reason, row.title], ['skipped', 'foreign_only', foreign[0].title])
  assert.deepEqual(globalThis.__notified.map((n) => [n.kind, n.episode, n.languageLabel, n.sampleTitle, n.count]), [['foreign', 1, 'Spanish', foreign[0].title, 2]])
  assert.equal(out.ok, true, String(out.error))
  assert.deepEqual(index.asked, [], 'the served answer stands')
  // POST /rank says so: no pick, and its only rows are Other language.
  const otherRow = rankRow(release(hex('8'), 2104799, 'Fan'), { language: { foreign: true, label: 'Portuguese (BR)' } })
  freshPoll({ answer: null, rank: { status: 200, body: { ...rankBody({ btih: null, pass: false, unknownSwarm: false, reason: 'no_match' }), sections: { recommended: [], usenet: [], private: [], foreign: [otherRow], possible: [], unseeded: [], unconfirmed: [], raw: [otherRow] } } } })
  await poll()
  assert.deepEqual([ledger.grabs[`${TARGET.anilistId}:1`].reason, globalThis.__notified[0]?.languageLabel], ['foreign_only', 'Portuguese (BR)'])
  // Foreign rows beside listed English ones are no foreign-only miss: the server's reason stands.
  freshPoll({ answer: null, rank: { status: 200, body: { ...rankBody({ btih: null, pass: false, unknownSwarm: false, reason: 'no_seeders' }), sections: { ...rankBody(null).sections, foreign: [otherRow] } } } })
  await poll()
  assert.deepEqual([ledger.grabs[`${TARGET.anilistId}:1`].reason, globalThis.__notified.length], ['no_seeders', 0])
})

await ok('private-tracker-only copies the server lists are kept on the grab record (the poster\'s and the modal\'s "Also on" note)', async () => {
  const { privatelyAvailableFor, privatelyAvailableNote } = await import('../common/modules/seasonal/grab/privateAvailability.js')
  const priv = { key: `private:${hex('6')}`, hash: hex('6'), title: '[Kametsu] Boundary Show - 01 (BD 1080p)', size: 900, episodes: [1], trackerHosts: ['bakabt.me'], private: true }
  clearGroup(TARGET.anilistId)
  freshPoll({ answer: { ...SERVED, privatelyAvailable: [priv] } })
  const out = await poll()
  const row = ledger.grabs[`${TARGET.anilistId}:1`]
  assert.deepEqual(taken(), [HASH_A], JSON.stringify(out))
  assert.deepEqual(row.privatelyAvailable.map((r) => [r.infoHash, r.trackerHosts, r.totalBytes, r.episodes]), [[hex('6'), ['bakabt.me'], 900, [1]]])
  assert.equal(privatelyAvailableNote(privatelyAvailableFor(Object.values(ledger.grabs), TARGET.anilistId, 1)), 'Also on bakabt.me (private)')
  // From POST /rank's Private section on a refusal too; no announce URL or passkey is ever kept.
  freshPoll({ answer: null, rank: { status: 200, body: rankBody({ btih: null, pass: false, unknownSwarm: false, reason: 'private_tracker_only' }, { private: [{ ...priv, trackerHosts: ['tracker.example.org'] }] }) } })
  await poll()
  const refused = ledger.grabs[`${TARGET.anilistId}:1`]
  assert.deepEqual([refused.reason, refused.privatelyAvailable[0].trackerHosts], ['private_tracker_only', ['tracker.example.org']])
  assert.ok(!/announce|passkey/.test(JSON.stringify(refused)))
})

await ok('the pick is taken as the server picked it: no tracker is asked for seeders, whatever it would say', async () => {
  try {
    freshPoll()
    globalThis.__scraped = []
    globalThis.__scrape = (hashes) => hashes.map((hash) => ({ hash, complete: 0, incomplete: 2, downloaded: 9 }))
    const out = await poll()
    assert.equal(out.ok, true, String(out.error))
    assert.deepEqual(globalThis.__scraped, [], 'no tracker scrape before a download')
    assert.deepEqual(taken(), [HASH_A], 'a release a tracker would count at 0 is still taken; a download that moves nothing is replaced later')
    nothingSearched()
  } finally {
    delete globalThis.__scrape
  }
})

await ok('whether the pick is still on Nyaa is read from the episode\'s own rows: deleted is not taken, present or unknown is, and the server is not asked', async () => {
  const withExistence = (existence) => RELEASES.map((r) => (r.btih === HASH_A ? { ...r, existence } : r))
  freshPoll()
  index.releases = withExistence({ status: 'deleted', checkedAt: '2026-11-05T00:00:00Z' })
  await poll()
  const row = ledger.grabs[`${TARGET.anilistId}:1`]
  assert.deepEqual([row.status, row.reason, row.detail.cause, row.detail.transient], ['failed', 'nyaa_deleted', 'served_existence_gone', true])
  assert.deepEqual(taken(), [])
  assert.deepEqual(index.existenceAsked, [], 'the rows said so: nothing asked')
  for (const existence of [{ status: 'present', checkedAt: '2026-11-05T00:00:00Z' }, { status: null, checkedAt: '2026-11-05T00:00:00Z' }]) {
    freshPoll()
    index.releases = withExistence(existence)
    await poll()
    assert.deepEqual(taken(), [HASH_A], JSON.stringify(existence))
    assert.deepEqual(index.existenceAsked, [], 'the rows said so: nothing asked')
  }
  nothingSearched()
})

await ok('a pick Nyaa confirmed deleted does not hold its episode: the next check asks /rank without it and takes its pick', async () => {
  freshPoll({ rank: { status: 200, body: rankBody({ btih: HASH_B, pass: true, unknownSwarm: false, reason: null, via: 'shiro', kind: 'torrent', selectedFiles: [] }) } })
  index.existence = { [HASH_A]: { nyaa: 2104724, status: 'deleted', checkedAt: '2026-11-05T00:00:00Z' } }
  await poll()
  const row = ledger.grabs[`${TARGET.anilistId}:1`]
  assert.deepEqual([row.status, row.reason, row.hash], ['failed', 'nyaa_deleted', HASH_A], 'the deleted release is on the record')
  assert.deepEqual(taken(), [])
  // The next check, the server still serving the deleted release as its pick.
  index.asked = []
  try {
    await poll()
    assert.deepEqual(index.asked.map((a) => a.prefs.excludeHashes), [[HASH_A]], 'asked without the deleted release')
    assert.deepEqual(taken(), [HASH_B])
    nothingSearched()
  } finally {
    // Taking B remembered its group for the show; the next cases start without it.
    clearGroup(TARGET.anilistId)
  }
})

await ok('rows that say nothing about the pick: the server is asked (G3); gone is not taken and asked again; unknown is taken', async () => {
  freshPoll()
  index.existence = { [HASH_A]: { nyaa: 2104724, status: 'deleted', checkedAt: '2026-11-05T00:00:00Z' } }
  await poll()
  assert.deepEqual(index.existenceAsked, [HASH_A], 'the served release is asked about')
  const row = ledger.grabs[`${TARGET.anilistId}:1`]
  assert.deepEqual([row.status, row.reason, row.detail.cause, row.detail.transient], ['failed', 'nyaa_deleted', 'served_existence_gone', true])
  assert.deepEqual(taken(), [])
  nothingSearched()
  // Still listed: taken.
  freshPoll()
  index.existence = { [HASH_A]: { nyaa: 2104724, status: 'present', checkedAt: '2026-11-05T00:00:00Z' } }
  await poll()
  assert.deepEqual(taken(), [HASH_A])
  // The server could not ask Nyaa (stale), or does not serve the release (404): unknown, taken.
  for (const existence of [{ [HASH_A]: { status: 'deleted', stale: true } }, null]) {
    freshPoll()
    index.existence = existence
    await poll()
    assert.deepEqual(taken(), [HASH_A], JSON.stringify(existence))
  }
})

await ok('a POST /rank pick gets the same check (port audit 8 N2): gone from Nyaa is not taken; no tracker is asked', async () => {
  const before = getSeasonalSettings().resolution
  updateSeasonalSettings({ resolution: '720' })
  const rank = { status: 200, body: rankBody({ btih: HASH_E, pass: true, unknownSwarm: false, reason: null, name: RELEASES[2].name, via: 'shiro', kind: 'torrent', selectedFiles: [] }) }
  try {
    freshPoll({ rank })
    globalThis.__scraped = []
    globalThis.__scrape = (hashes) => hashes.map((hash) => ({ hash, complete: 0, incomplete: 1 }))
    index.existence = { [HASH_E]: { status: 'deleted', checkedAt: '2026-11-05T00:00:00Z' } }
    await poll()
    assert.equal(index.asked.length, 1, 'the pick came from POST /rank')
    assert.deepEqual(index.existenceAsked, [HASH_E], 'the picked release is asked about')
    const row = ledger.grabs[`${TARGET.anilistId}:1`]
    assert.deepEqual([row.status, row.reason], ['failed', 'nyaa_deleted'])
    assert.deepEqual(taken(), [])
    freshPoll({ rank })
    index.existence = { [HASH_E]: { status: 'present', checkedAt: '2026-11-05T00:00:00Z' } }
    await poll()
    assert.deepEqual(taken(), [HASH_E], 'still listed: taken')
    assert.deepEqual(globalThis.__scraped, [], 'no tracker scrape before a download')
    nothingSearched()
  } finally {
    delete globalThis.__scrape
    updateSeasonalSettings({ resolution: before })
    // The take remembered its group (continuity); the next tests start without it.
    clearGroup(TARGET.anilistId)
  }
})

await ok('a download that moved nothing: the next check asks for a pick without that release, also when the episode\'s rows do not list it', async () => {
  const outside = hex('d')
  // The stuck release is one of the episode's rows.
  freshPoll({ rank: { status: 200, body: rankBody({ btih: HASH_B, pass: true, unknownSwarm: false, reason: null, via: 'shiro', kind: 'torrent', selectedFiles: [] }) } })
  ledger.grabs[`${TARGET.anilistId}:1`] = { anilistId: TARGET.anilistId, episode: 1, status: 'failed', reason: 'dead_swarm', deadRetries: 1, hash: HASH_A }
  ledger.seen.add(HASH_A)
  await poll()
  assert.deepEqual(index.asked[0].prefs.excludeHashes, [HASH_A])
  assert.deepEqual(taken(), [HASH_B], 'the next release is taken')
  // The stuck release came from POST /rank and is not among the episode's rows (the served one had been tried before it).
  freshPoll({ rank: { status: 200, body: rankBody({ btih: HASH_B, pass: true, unknownSwarm: false, reason: null, via: 'shiro', kind: 'torrent', selectedFiles: [] }) } })
  ledger.grabs[`${TARGET.anilistId}:1`] = { anilistId: TARGET.anilistId, episode: 1, status: 'failed', reason: 'dead_swarm', deadRetries: 2, hash: outside }
  ledger.seen.add(HASH_A)
  ledger.seen.add(outside)
  await poll()
  assert.deepEqual(index.asked[0].prefs.excludeHashes, [HASH_A, outside])
  assert.deepEqual(taken(), [HASH_B])
})

// —— Usenet answers and the viewer's Usenet state, the NZB's source on Nyaa, the loading 503 ——
const HASH_S = hex('5')
const NZB_NAME = '[Group] Boundary Show - 01 (1080p) [NZB]'
const NZB_FILES = ['[Group] Boundary Show - 01 (1080p).mkv']
const nzbRow = (indexer, id) => ({
  btih: HASH_S,
  name: NZB_NAME,
  size: 1_000_000_000,
  nyaa: null,
  uploaded: '2026-04-30T20:46:07Z',
  nzb: { indexer, id },
  files: NZB_FILES
})
const servedNzb = (indexer, id) => ({
  v: 3,
  pass: true,
  kind: 'nzb',
  delivered: { hash: HASH_S, via: 'usenet' },
  group: 'Group',
  pick: { ok: true, winner: { hash: HASH_S, group: 'Group', matchedEpisode: 1 }, ranked: [] },
  selectedFiles: [],
  usenet: { delivered: { nzb: { indexer, id }, nzbSelectedFiles: NZB_FILES } },
  handoff: null,
  privatelyAvailable: []
})
const nzbSection = (indexer, id) => ({ key: `nzb:${indexer}:${id}`, kind: 'nzb', hash: HASH_S, title: NZB_NAME, nzb: { indexer, id }, size: 1_000_000_000 })
const nzbPickOf = (indexer, id) => ({ btih: HASH_S, pass: true, unknownSwarm: false, reason: null, name: NZB_NAME, via: 'usenet', kind: 'nzb', nzb: { indexer, id }, nzbSelectedFiles: NZB_FILES })
const nzbPick = (indexer, id) => ({ status: 200, body: rankBody(nzbPickOf(indexer, id), { usenet: [nzbSection(indexer, id)] }) })
const torrentPick = { status: 200, body: rankBody({ btih: HASH_B, pass: true, unknownSwarm: false, reason: null, name: RELEASES[1].name, via: 'shiro', kind: 'torrent', selectedFiles: [] }) }
const enqueuedKinds = () => (globalThis.__enqueued || []).map((e) => `${e.item.kind || 'torrent'}:${e.item.infoHash}`)
/** Usenet set up with a download client (and, when given, an ameNZB key) for `fn`, then the settings as they were. */
async function withUsenet (extra, fn) {
  const before = getSeasonalSettings().usenet
  updateSeasonalSettings({ usenet: { ...before, enabled: true, clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'client-key', ...extra } })
  try { await fn() } finally { updateSeasonalSettings({ usenet: before }) }
}

await ok('G1: Usenet off and the served answer is an NZB: not taken; POST /rank says usenet off and its torrent is taken', async () => {
  assert.equal(getSeasonalSettings().usenet.enabled, false, 'the default viewer has no Usenet')
  freshPoll({ answer: servedNzb('animetosho', '664474'), rank: (asked) => (asked.prefs?.usenet?.enabled === false ? torrentPick : nzbPick('animetosho', '664474')) })
  index.releases = [...RELEASES, nzbRow('animetosho', '664474')]
  const out = await poll()
  assert.equal(out.ok, true, String(out.error))
  assert.equal(index.asked.length, 1, 'the served NZB is not this viewer\'s pick: POST /rank is asked')
  assert.equal(index.asked[0].prefs.usenet.enabled, false, 'the viewer\'s Usenet state reaches the server')
  assert.deepEqual(enqueuedKinds(), [`torrent:${HASH_B}`], 'the torrent the server can give is taken, no NZB')
  nothingSearched()
  // No torrent at all: the server's reason stands; still no NZB, nothing stuck in enqueue.
  freshPoll({ answer: servedNzb('animetosho', '664474'), rank: { status: 200, body: rankBody({ btih: null, pass: false, unknownSwarm: false, reason: 'no_seeders' }) } })
  index.releases = [...RELEASES, nzbRow('animetosho', '664474')]
  await poll()
  assert.deepEqual(enqueuedKinds(), [])
  assert.equal(ledger.grabs[`${TARGET.anilistId}:1`].reason, 'no_seeders')
  // A server that ignores `usenet.enabled: false` (before index 003180c): the NZB is never handed to enqueue; plain reason, asked again.
  freshPoll({ answer: servedNzb('animetosho', '664474'), rank: nzbPick('animetosho', '664474') })
  index.releases = [...RELEASES, nzbRow('animetosho', '664474')]
  await poll()
  assert.deepEqual(enqueuedKinds(), [])
  const row = ledger.grabs[`${TARGET.anilistId}:1`]
  assert.deepEqual([row.status, row.reason, row.detail.transient], ['failed', 'usenet_not_ready', true])
  // Usenet switched on but no download client: the same (enqueue would fail every poll).
  const before = getSeasonalSettings().usenet
  updateSeasonalSettings({ usenet: { ...before, enabled: true, clientUrl: '', clientApiKey: '' } })
  try {
    freshPoll({ answer: servedNzb('animetosho', '664474'), rank: (asked) => (asked.prefs?.usenet?.enabled === false ? torrentPick : nzbPick('animetosho', '664474')) })
    index.releases = [...RELEASES, nzbRow('animetosho', '664474')]
    await poll()
    assert.equal(index.asked[0].prefs.usenet.enabled, false)
    assert.deepEqual(enqueuedKinds(), [`torrent:${HASH_B}`])
  } finally { updateSeasonalSettings({ usenet: before }) }
  clearGroup(TARGET.anilistId)
})

await ok('G3: an ameNZB post for a viewer with no ameNZB key: asked again with Usenet off, its torrent taken; with a key the post is taken', async () => {
  const rank = (asked) => (asked.prefs?.usenet?.enabled === false ? torrentPick : nzbPick('amenzb', 'post-42'))
  await withUsenet({ amenzbApiKey: '' }, async () => {
    freshPoll({ answer: servedNzb('amenzb', 'post-42'), rank })
    index.releases = [...RELEASES, nzbRow('amenzb', 'post-42')]
    await poll()
    assert.deepEqual(index.asked.map((a) => a.prefs.usenet.enabled), [true, false], 'first with the viewer\'s Usenet, then without')
    assert.ok(!JSON.stringify(index.asked).includes('amenzbApiKey'), 'no key, and no key name, is sent')
    assert.deepEqual(enqueuedKinds(), [`torrent:${HASH_B}`])
    // The second answer has no torrent either: its reason stands, nothing enqueued.
    freshPoll({ answer: servedNzb('amenzb', 'post-42'), rank: (asked) => (asked.prefs?.usenet?.enabled === false ? { status: 200, body: rankBody({ btih: null, pass: false, unknownSwarm: false, reason: 'no_seeders' }) } : nzbPick('amenzb', 'post-42')) })
    await poll()
    assert.deepEqual(enqueuedKinds(), [])
    assert.equal(ledger.grabs[`${TARGET.anilistId}:1`].reason, 'no_seeders')
    clearGroup(TARGET.anilistId)
  })
  await withUsenet({ amenzbApiKey: 'viewer-key' }, async () => {
    freshPoll({ answer: servedNzb('amenzb', 'post-42'), rank })
    index.releases = [...RELEASES, nzbRow('amenzb', 'post-42')]
    await poll()
    assert.equal(index.asked.length, 1)
    assert.deepEqual(enqueuedKinds(), [`nzb:${HASH_S}`], 'the post is taken with the viewer\'s own key')
    assert.ok(!JSON.stringify(index.asked).includes('viewer-key'), 'the key never reaches the server')
    clearGroup(TARGET.anilistId)
  })
})

// Owner 2026-11-06: "Usenet should still answer but the app failing every check is a bug becuase that cant be downloaded without creds and
// app should know about it but it should not impede the display of such media". The server lists the Usenet post for every viewer and
// holds it back from a Usenet-off viewer's pick (`pick.usenetHeld`, the server's src/live/pipeline.mjs): a torrent is taken when there is one; with none,
// the plain reason is recorded (never the walk's), transient, and the post stays in the Usenet section.
await ok('a Usenet post held back from the pick: the torrent is taken when there is one; with none, "only on Usenet" or "needs your key" is recorded', async () => {
  const listed = (pick, indexer, id) => ({ status: 200, body: rankBody(pick, { usenet: [nzbSection(indexer, id)], raw: [nzbSection(indexer, id)] }) })
  const nothing = { btih: null, pass: false, unknownSwarm: false, reason: 'no_seeders', usenetHeld: true }
  const grab = () => ledger.grabs[`${TARGET.anilistId}:1`]
  // The default viewer (no Usenet): only the post exists.
  freshPoll({ answer: servedNzb('animetosho', '664474'), rank: (asked) => (asked.prefs?.usenet?.enabled === false ? listed(nothing, 'animetosho', '664474') : nzbPick('animetosho', '664474')) })
  index.releases = [...RELEASES, nzbRow('animetosho', '664474')]
  await poll()
  assert.equal(index.asked.length, 1)
  assert.equal(index.asked[0].prefs.usenet.enabled, false)
  assert.deepEqual(enqueuedKinds(), [], 'nothing handed to enqueue')
  assert.deepEqual([grab().status, grab().reason, grab().detail.transient, grab().detail.cause], ['failed', 'usenet_not_ready', true, 'ranked_usenet_held_usenet_not_ready'])
  const { reasonInfo } = await import('../common/modules/seasonal/grab/reasons.js')
  assert.equal(reasonInfo('usenet_not_ready').label, 'Only on Usenet, which is not set up')
  // A torrent besides the held post: the torrent is the pick and is taken.
  freshPoll({ answer: servedNzb('animetosho', '664474'), rank: (asked) => (asked.prefs?.usenet?.enabled === false ? listed({ ...torrentPick.body.pick, usenetHeld: true }, 'animetosho', '664474') : nzbPick('animetosho', '664474')) })
  index.releases = [...RELEASES, nzbRow('animetosho', '664474')]
  await poll()
  assert.deepEqual(enqueuedKinds(), [`torrent:${HASH_B}`])
  clearGroup(TARGET.anilistId)
  // An ameNZB post for a viewer with Usenet set up and no ameNZB key: asked again with Usenet off, held there: "needs your key".
  await withUsenet({ amenzbApiKey: '' }, async () => {
    freshPoll({ answer: servedNzb('amenzb', 'post-42'), rank: (asked) => (asked.prefs?.usenet?.enabled === false ? listed(nothing, 'amenzb', 'post-42') : nzbPick('amenzb', 'post-42')) })
    index.releases = [...RELEASES, nzbRow('amenzb', 'post-42')]
    await poll()
    assert.deepEqual(index.asked.map((a) => a.prefs.usenet.enabled), [true, false])
    assert.deepEqual(enqueuedKinds(), [])
    assert.deepEqual([grab().reason, grab().detail.transient], ['usenet_key_missing', true])
    clearGroup(TARGET.anilistId)
  })
  // The rule alone: nothing held, no reason; held, the first block wins, then the listed post's own, then "not set up".
  const { heldUsenetReason } = client
  const body = (usenetHeld, usenet = []) => ({ pick: { btih: null, usenetHeld }, sections: { usenet } })
  assert.equal(heldUsenetReason(body(false, [nzbSection('amenzb', 'x')]), null, () => 'usenet_key_missing'), null)
  assert.equal(heldUsenetReason(body(true), 'usenet_key_missing', () => null), 'usenet_key_missing')
  assert.equal(heldUsenetReason(body(true, [nzbSection('amenzb', 'x')]), null, (item) => (item.nzb?.indexer === 'amenzb' ? 'usenet_key_missing' : null)), 'usenet_key_missing')
  assert.equal(heldUsenetReason(body(true), null, () => null), 'usenet_not_ready')
})

await ok('G2: an NZB whose source torrent Nyaa confirms deleted is not taken; unknown existence is taken', async () => {
  await withUsenet({}, async () => {
    for (const [existence, want] of [[{ status: 'deleted', checkedAt: '2026-11-06T00:00:00Z' }, []], [null, [`nzb:${HASH_S}`]],
      [{ status: 'deleted', stale: true }, [`nzb:${HASH_S}`]], [{ status: 'present', checkedAt: '2026-11-06T00:00:00Z' }, [`nzb:${HASH_S}`]]]) {
      freshPoll({ answer: null, rank: nzbPick('animetosho', '664474') })
      index.existence = existence ? { [HASH_S]: existence } : null
      await poll()
      assert.deepEqual(index.existenceAsked, [HASH_S], 'the post\'s source torrent is asked about')
      assert.deepEqual(enqueuedKinds(), want, JSON.stringify(existence))
      if (!want.length) {
        const row = ledger.grabs[`${TARGET.anilistId}:1`]
        assert.deepEqual([row.status, row.reason, row.detail.cause, row.detail.transient], ['failed', 'nyaa_deleted', 'served_nzb_source_gone', true])
      }
      clearGroup(TARGET.anilistId)
    }
  })
})

await ok('G7: a 503 "build loading" with retry-after 30 is busy and brings the next poll to ~30 s; the guard\'s hour stays unavailable', async () => {
  freshPoll({ answer: null, rank: { status: 503, body: { error: 'the served build is loading', retryAfterSeconds: 30 }, headers: { 'retry-after': '30' } } })
  const pollBegan = Date.now()
  const out = await poll()
  const pollEnded = Date.now()
  const row = ledger.grabs[`${TARGET.anilistId}:1`]
  assert.deepEqual([row.status, row.reason, row.detail.retryAfterSeconds], ['skipped', 'index_busy', 30])
  assert.equal(out.retryAfterSeconds, 30)
  assert.equal(client.nextPollDelaySec(300, out.retryAfterSeconds), 30)
  const { grabMeta } = client
  // 30 s from some moment of the poll itself, however long the poll and this check took (it was "within 5 s of now").
  const nextIn = [grabMeta.value.nextPollAt - pollEnded, grabMeta.value.nextPollAt - pollBegan]
  assert.ok(nextIn[0] <= 30_000 && nextIn[1] >= 30_000, `next poll 30 s after the poll, not ${nextIn.map((ms) => Math.round(ms / 1000))} s`)
  freshPoll({ answer: null, rank: { status: 503, body: { error: 'refused', reasons: ['parity'] }, headers: { 'retry-after': '3600' } } })
  const refused = await poll()
  assert.equal(ledger.grabs[`${TARGET.anilistId}:1`].reason, 'index_unavailable')
  assert.equal(refused.retryAfterSeconds, undefined)
  assert.equal(client.nextPollDelaySec(300, null), 300)
  assert.equal(client.nextPollDelaySec(300, 3600), 300, 'never later than the interval')
  assert.equal(client.nextPollDelaySec(300, 2), 15, 'never under 15 s')
})

await ok('Retry that fails again keeps the episode among the failed ones, as old as it was, and says so', async () => {
  const { pendingDecisions, decisionClock } = await import('../common/modules/seasonal/grab/pendingDecisions.js')
  const { retryWords } = await import('../common/modules/seasonal/grab/retryWords.js')
  freshPoll({ answer: null, rank: { status: 503, body: { error: 'refused' } } })
  const since = Date.now() - 3 * 24 * 60 * 60_000
  const key = `${TARGET.anilistId}:1`
  ledger.grabs = { [key]: { anilistId: TARGET.anilistId, episode: 1, status: 'skipped', reason: 'no_result', displayTitle: TARGET.displayTitle, firstAttemptAt: since, updatedAt: since } }
  await client.refreshGrabQueue()
  const waiting = () => pendingDecisions(client.grabQueue.value, { now: Date.now(), airedAt: (ev) => decisionClock(ev, { status: 'FINISHED' }) }).length
  assert.equal(waiting(), 1)
  const res = await client.retryGrab({ anilistId: TARGET.anilistId, episode: 1, media: { id: TARGET.anilistId } })
  assert.deepEqual([ledger.grabs[key].reason, ledger.grabs[key].firstAttemptAt], ['index_unavailable', since])
  assert.equal(waiting(), 1, 'it did not vanish as if it had worked')
  const tried = { title: 'Boundary Show', episode: 1, res }
  const said = retryWords([tried])
  assert.deepEqual([said.kind, said.title, said.description], ['message', 'Boundary Show · Episode 1', reasonInfo('index_unavailable').label])
  const taken = { title: 'Boundary Show', episode: 2, res: { ok: true, enqueued: 1, matched: 1 } }
  assert.equal(retryWords([taken]).kind, 'success')
  assert.deepEqual([retryWords([tried, taken]).kind, retryWords([tried, taken]).title], ['warning', '1 download started'])
  assert.equal(retryWords([{ ...tried, res: { ok: true, cancelled: true } }]), null)
  // The check itself broke: the row is put back as it was.
  ledger.grabs = { [key]: { anilistId: TARGET.anilistId, episode: 1, status: 'failed', reason: 'no_result', firstAttemptAt: since, updatedAt: since } }
  await client.refreshGrabQueue()
  globalThis.__queueFails = true
  try { await client.retryGrab({ anilistId: TARGET.anilistId, episode: 1 }) } finally { globalThis.__queueFails = false }
  assert.deepEqual([ledger.grabs[key]?.status, ledger.grabs[key]?.reason, ledger.grabs[key]?.firstAttemptAt], ['failed', 'no_result', since])
})

await ok('the Shiro source off (owner 2026-11-04 15:45): "Shiro\'s own search is turned off" on the record, and nothing asked or taken', async () => {
  // The app settings client.js reads (the Node runs' stand-in for `@/modules/settings.js`).
  const { settings: appSettings } = await import('@/modules/settings.js')
  const { reasonInfo } = await import('../common/modules/seasonal/grab/reasons.js')
  const { pendingDecisions } = await import('../common/modules/seasonal/grab/pendingDecisions.js')
  const before = appSettings.value
  appSettings.value = { ...before, extensionsNew: { ...(before?.extensionsNew || {}), shiro: { enabled: false } } }
  try {
    // Even with a client still connected (the switch just flipped), AutoGrab asks it nothing.
    freshPoll()
    const out = await poll()
    assert.equal(out.ok, true, String(out.error))
    const row = ledger.grabs[`${TARGET.anilistId}:1`]
    assert.deepEqual([row.status, row.reason], ['skipped', 'needs_shiro_source'])
    assert.deepEqual([taken(), index.asked, index.requests], [[], [], 0], 'no release taken, no /rank, no request at all')
    nothingSearched()
    // One plain sentence for the poster and the log (owner UI rules: no technical wording).
    const info = reasonInfo('needs_shiro_source')
    assert.equal(info.label, "Shiro's own search is turned off")
    for (const text of [info.label, info.summary]) assert.doesNotMatch(text, /\b(index|server|API|HTTP|rank|request)\b/i, text)
    // Not a pending decision: the user turned it off.
    assert.deepEqual(pendingDecisions([{ ...row, updatedAt: 0 }], { now: Date.now() + 7 * 86400_000 }), [])
  } finally {
    appSettings.value = before
  }
  // Back on: the next check picks as usual.
  freshPoll()
  await poll()
  assert.deepEqual(taken(), [HASH_A])
})

await ok('an installed extension that did not answer is said as that and asked again, never as a search the viewer turned off', async () => {
  const { settings: appSettings } = await import('@/modules/settings.js')
  const before = appSettings.value
  appSettings.value = { ...before, extensionsNew: { ...(before?.extensionsNew || {}), shiro: { enabled: false } } }
  globalThis.document = {}
  const reasonFor = async (answer) => {
    freshPoll()
    globalThis.__extensionAnswer = answer
    const out = await poll()
    return [ledger.grabs[`${TARGET.anilistId}:1`].reason, out.searched]
  }
  try {
    assert.deepEqual(await reasonFor({ hasListSource: true, list: null, errors: [{ message: 'timeout' }] }), ['index_unavailable', 1])
    assert.deepEqual(await reasonFor({ hasListSource: true, list: null, errors: [] }), ['no_result', 1], 'it answered, with nothing')
    assert.deepEqual(await reasonFor({ hasListSource: false, list: null, errors: [] }), ['needs_shiro_source', 0])
  } finally {
    delete globalThis.document
    appSettings.value = before
  }
})

await ok('a Usenet post its site did not give is left out for some hours, and another copy is taken meanwhile', async () => {
  const key = `${TARGET.anilistId}:1`
  const POST = 'nzb:animetosho:664475'
  const rank = (asked) => (asked.prefs?.usenet?.enabled === false ? torrentPick : nzbPick('animetosho', '664475'))
  await withUsenet({}, async () => {
    for (const [hoursAgo, times, taken] of [[1, 2, `nzb:${HASH_S}`], [1, 3, `torrent:${HASH_B}`], [25, 3, `nzb:${HASH_S}`]]) {
      freshPoll({ answer: servedNzb('animetosho', '664475'), rank })
      index.releases = [...RELEASES, nzbRow('animetosho', '664475')]
      ledger.grabs[key] = { anilistId: TARGET.anilistId, episode: 1, status: 'failed', reason: 'enqueue_failed', nzbAside: { [POST]: { at: Date.now() - hoursAgo * 60 * 60_000, times } } }
      await poll()
      assert.deepEqual(enqueuedKinds(), [taken], `${times} times, ${hoursAgo} h ago`)
      clearGroup(TARGET.anilistId)
    }
  })
})
await ok('a Usenet post that names no video is refused once for good: over three checks its NZB is asked for once, and the next candidate is taken', async () => {
  const key = `${TARGET.anilistId}:1`
  const POST = 'nzb:animetosho:664474'
  const rank = (asked) => (asked.prefs?.usenet?.enabled === false ? torrentPick : nzbPick('animetosho', '664474'))
  await withUsenet({}, async () => {
    freshPoll({ answer: servedNzb('animetosho', '664474'), rank })
    index.releases = [...RELEASES, nzbRow('animetosho', '664474')]
    // What enqueue.js answers and records for such a post (its own test: scripts/enqueue-selftest.mjs).
    // The post's NZB is fetched in one place only, inside the hand-over (the main process's `seasonal:enqueueNzb`, ipc.js): every
    // hand-over of the post is one fetch at its Usenet site, which counts them (ameNZB: 100 a day).
    let nzbFetches = 0
    searched.length = 0
    globalThis.__enqueueAnswer = async ({ item, target }) => {
      if (item.kind !== 'nzb') return { ok: true }
      nzbFetches++
      await seasonal.upsertGrab({ anilistId: target.anilistId, episode: target.nextEpisode, status: 'failed', reason: 'enqueue_failed', detail: { cause: 'usenet_no_video' } })
      return { ok: false, reason: 'enqueue_failed', detail: { cause: 'usenet_no_video' } }
    }
    try {
      await poll()
      assert.deepEqual(enqueuedKinds(), [`nzb:${HASH_S}`], 'the served post was tried once')
      assert.deepEqual(ledger.grabs[key].nzbFailed, [POST], 'and is remembered')
      assert.deepEqual([ledger.grabs[key].status, ledger.grabs[key].detail.cause], ['failed', 'usenet_no_video'])
      // The next check: the post is not tried again; the server is asked without Usenet and its torrent is taken.
      globalThis.__enqueued = []
      await poll()
      assert.deepEqual(enqueuedKinds(), [`torrent:${HASH_B}`])
      assert.deepEqual(ledger.grabs[key].nzbFailed, [POST])
      // A third check with no torrent to take (the second one's download is put aside): the post stays refused, whatever is found.
      const nothing = { btih: null, pass: false, unknownSwarm: false, reason: 'no_seeders', usenetHeld: true }
      freshPoll({ answer: servedNzb('animetosho', '664474'), rank: (asked) => (asked.prefs?.usenet?.enabled === false ? { status: 200, body: rankBody(nothing, { usenet: [nzbSection('animetosho', '664474')] }) } : nzbPick('animetosho', '664474')) })
      index.releases = [...RELEASES, nzbRow('animetosho', '664474')]
      ledger.grabs[key] = { anilistId: TARGET.anilistId, episode: 1, status: 'failed', reason: 'enqueue_failed', detail: { cause: 'usenet_no_video' }, nzbFailed: [POST] }
      await poll()
      assert.deepEqual(enqueuedKinds(), [], 'nothing is handed over at the third check')
      assert.deepEqual(ledger.grabs[key].nzbFailed, [POST])
      assert.equal(nzbFetches, 1, 'over three checks the post was handed over, and so its NZB fetched, once')
      assert.ok(!searched.includes('nzbManifest'), 'and the checks themselves read no NZB')
    } finally {
      globalThis.__enqueueAnswer = null
      clearGroup(TARGET.anilistId)
    }
  })
})

await ok('a post marked "Not this Usenet post" for the episode is never taken: the server is asked without Usenet and its torrent is taken (R471); unmarked, the same check takes the post', async () => {
  const { markNotThisPost, notThisPostsFor } = await import('../common/modules/seasonal/grab/notThisPost.js')
  const rank = (asked) => (asked.prefs?.usenet?.enabled === false ? torrentPick : nzbPick('animetosho', '664474'))
  const store = new Map()
  const hadStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)) } } })
  await withUsenet({}, async () => {
    try {
      freshPoll({ answer: servedNzb('animetosho', '664474'), rank })
      index.releases = [...RELEASES, nzbRow('animetosho', '664474')]
      await poll()
      assert.deepEqual(enqueuedKinds(), [`nzb:${HASH_S}`], 'unmarked: the served post is taken')
      assert.equal(markNotThisPost({ post: 'nzb:animetosho:664474', mediaId: TARGET.anilistId, episode: 1 }), true)
      assert.deepEqual(notThisPostsFor(TARGET.anilistId, 1), ['nzb:animetosho:664474'])
      freshPoll({ answer: servedNzb('animetosho', '664474'), rank })
      index.releases = [...RELEASES, nzbRow('animetosho', '664474')]
      await poll()
      assert.deepEqual(enqueuedKinds(), [`torrent:${HASH_B}`], 'marked: the torrent is taken instead')
      // The mark is that episode's only: another episode of the show still takes its post.
      assert.deepEqual(notThisPostsFor(TARGET.anilistId, 2), [])
    } finally {
      clearGroup(TARGET.anilistId)
      if (hadStorage) Object.defineProperty(globalThis, 'localStorage', hadStorage)
      else delete globalThis.localStorage
    }
  })
})

// What the viewer started by hand has no automatic record, and still counts: the episode is not downloaded a second time.
await ok('an episode the viewer is downloading by hand, over Usenet or as a torrent, is not taken by a check; asked for by hand it is under way', async () => {
  const { openUsenetJob } = await import('../common/modules/seasonal/grab/usenetJobs.js')
  const { stagingTorrents } = await import('../common/modules/torrent.js')
  try {
    freshPoll()
    const job = openUsenetJob({ anilistId: TARGET.anilistId, episode: 1 })
    await poll()
    assert.deepEqual(taken(), [])
    const asked = await client.grabShow({ anilistId: TARGET.anilistId, episode: 1, media: { id: TARGET.anilistId } })
    assert.deepEqual([taken(), asked.enqueued, asked.picker], [[], 1, undefined])
    job.close()
    globalThis.__stagedFor = { [HASH_E]: { mediaId: TARGET.anilistId, episode: 1 } }
    stagingTorrents.value = [{ infoHash: HASH_E, progress: 0.3 }]
    await poll()
    assert.deepEqual(taken(), [])
    // Paused, it holds nothing back (one that automatic downloads gave up is paused as well).
    stagingTorrents.value = [{ infoHash: HASH_E, progress: 0.3, paused: true }]
    await poll()
    assert.deepEqual(taken(), [HASH_A])
  } finally {
    stagingTorrents.value = []
    globalThis.__stagedFor = null
    clearGroup(TARGET.anilistId)
  }
})

await ok('automatic downloads, or those of one show, switched off while a check runs: nothing more starts; what was asked for by hand goes on', async () => {
  const other = { ...TARGET, anilistId: 4343, displayTitle: 'Another Show' }
  const targets = globalThis.__pollTargets
  const key = `${TARGET.anilistId}:1`
  const off = { all: () => updateSeasonalSettings({ autoGrab: false }), show: () => updateSeasonalSettings({ perShow: { [TARGET.anilistId]: { enabled: false } } }) }
  const on = () => updateSeasonalSettings({ autoGrab: true, perShow: {}, resolution: '1080' })
  const pick = (then) => (asked) => { then(asked); return { status: 200, body: rankBody({ btih: HASH_E, pass: true, unknownSwarm: false, reason: null, name: RELEASES[2].name, via: 'shiro', kind: 'torrent', selectedFiles: [] }) } }
  try {
    // Between two shows: the second is not even looked at.
    globalThis.__pollTargets = [TARGET, other]
    freshPoll()
    globalThis.__enqueueAnswer = () => { off.all(); return { ok: true } }
    await poll()
    assert.deepEqual([taken(), !!ledger.grabs['4343:1']], [[HASH_A], false])
    globalThis.__enqueueAnswer = null
    on()
    globalThis.__pollTargets = [TARGET]
    for (const which of ['all', 'show']) {
      // While the release is looked for.
      updateSeasonalSettings({ resolution: '720' })
      freshPoll({ rank: pick(off[which]) })
      await poll()
      assert.deepEqual([index.asked.length, taken(), ledger.grabs[key]], [1, [], undefined], which)
      on()
      // Just before it starts: the hand-over asks, and puts the episode's record back.
      freshPoll()
      ledger.grabs[key] = { anilistId: TARGET.anilistId, episode: 1, status: 'failed', reason: 'no_result', nzbFailed: ['nzb:a:1'], updatedAt: Date.now() - 60_000 }
      globalThis.__enqueueAnswer = async ({ target }) => {
        assert.deepEqual([ledger.grabs[key].status, target.isWanted()], ['queued', true])
        off[which]()
        assert.equal(target.isWanted(), false)
        await target.takeBack()
        return { ok: false, reason: 'disabled' }
      }
      await poll()
      assert.deepEqual([ledger.grabs[key].status, ledger.grabs[key].reason, ledger.grabs[key].nzbFailed, ledger.grabs[key].hash], ['failed', 'no_result', ['nzb:a:1'], undefined])
      globalThis.__enqueueAnswer = null
      on()
    }
    // By hand.
    updateSeasonalSettings({ resolution: '720' })
    freshPoll({ rank: pick(() => { off.all(); off.show() }) })
    await client.grabShow({ anilistId: TARGET.anilistId, episode: 1, media: { id: TARGET.anilistId } })
    assert.deepEqual([taken(), globalThis.__enqueued[0]?.target.isWanted], [[HASH_E], undefined])
  } finally {
    on()
    globalThis.__enqueueAnswer = null
    globalThis.__pollTargets = targets
    clearGroup(TARGET.anilistId)
  }
})

await ok('a download server that takes nothing now: its episode is asked about again after an hour, not at every check', async () => {
  const key = `${TARGET.anilistId}:1`
  freshPoll()
  ledger.grabs[key] = { anilistId: TARGET.anilistId, episode: 1, status: 'failed', reason: 'server_pass_refused', updatedAt: Date.now() - 50 * 60_000 }
  await poll()
  assert.deepEqual(taken(), [])
  ledger.grabs[key].updatedAt = Date.now() - 61 * 60_000
  await poll()
  assert.deepEqual(taken(), [HASH_A])
  clearGroup(TARGET.anilistId)
})

// A post handed to the viewer's Usenet download program (nzbJobRetry.js). The hand-off itself is stubbed here, so each case
// writes the record the real one leaves (enqueue.js: `queued_nzb` with the program's job number).
await ok('a post with the Usenet download program: nothing is handed over again while it runs; a failed job is remembered and the torrent is taken', async () => {
  const key = `${TARGET.anilistId}:1`
  const POST = 'nzb:animetosho:664474'
  const job = { client: 'sabnzbd', id: 'SABnzbd_nzo_1', post: POST }
  const handedOver = () => { ledger.grabs[key] = { ...ledger.grabs[key], anilistId: TARGET.anilistId, episode: 1, status: 'queued_nzb', nzbJob: { ...job } } }
  const rank = (asked) => (asked.prefs?.usenet?.enabled === false ? torrentPick : nzbPick('animetosho', '664474'))
  const start = (r = rank) => {
    freshPoll({ answer: servedNzb('animetosho', '664474'), rank: r })
    index.releases = [...RELEASES, nzbRow('animetosho', '664474')]
    jobs.asked.length = 0
    jobs.outcome = null
  }
  await withUsenet({}, async () => {
    start()
    await poll()
    assert.deepEqual(enqueuedKinds(), [`nzb:${HASH_S}`], 'the served post is taken')
    handedOver()
    // The program is still at it: it is asked on each check, and nothing else happens.
    globalThis.__enqueued = []
    index.asked = []
    await poll()
    await poll()
    assert.deepEqual(enqueuedKinds(), [], 'the same post is not handed over a second time')
    assert.deepEqual(jobs.asked.map((a) => [a.client, a.url, a.apiKey, a.id]), [['sabnzbd', 'http://127.0.0.1:8080', 'client-key', 'SABnzbd_nzo_1'], ['sabnzbd', 'http://127.0.0.1:8080', 'client-key', 'SABnzbd_nzo_1']])
    assert.deepEqual(index.asked, [], 'and the server is not asked')
    assert.equal(ledger.grabs[key].status, 'queued_nzb')

    // The program says the job failed: the post is remembered, the server is asked without Usenet and its torrent is taken.
    jobs.outcome = { ok: false, reason: 'missing_articles' }
    await poll()
    assert.deepEqual(enqueuedKinds(), [`torrent:${HASH_B}`])
    // The server's Usenet-on answer is the first check's, reused: the one new question is the Usenet-off one.
    assert.deepEqual(index.asked.map((a) => a.prefs.usenet.enabled), [false])
    assert.deepEqual(ledger.grabs[key].nzbFailed, [POST])
    assert.equal(ledger.grabs[key].nzbJob, null, 'the finished job is not asked about again')
    clearGroup(TARGET.anilistId)

    // No torrent to take: the reason is recorded in plain words, asked again next check, and the failed post is never handed over again.
    const nothing = { btih: null, pass: false, unknownSwarm: false, reason: 'no_seeders', usenetHeld: true }
    const onlyThePost = (asked) => (asked.prefs?.usenet?.enabled === false
      ? { status: 200, body: rankBody(nothing, { usenet: [nzbSection('animetosho', '664474')] }) }
      : nzbPick('animetosho', '664474'))
    start(onlyThePost)
    handedOver()
    jobs.outcome = { ok: false, reason: 'client_failed' }
    await poll()
    const row = ledger.grabs[key]
    assert.deepEqual([row.status, row.reason, row.detail.transient, row.nzbFailed], ['failed', 'nzb_failed', true, [POST]])
    assert.deepEqual(enqueuedKinds(), [])
    assert.equal(reasonInfo('nzb_failed').label, 'Usenet download failed')
    jobs.asked.length = 0
    await poll()
    assert.deepEqual(enqueuedKinds(), [], 'still not handed over on the next check')
    assert.deepEqual(jobs.asked, [], 'and the program is not asked about a job that already ended')
    assert.equal(ledger.grabs[key].reason, 'nzb_failed')
    // Later the server answers with another post of the episode (another site's): a different copy, taken.
    const failedRecord = structuredClone(ledger.grabs[key])
    await withUsenet({ amenzbApiKey: 'viewer-key' }, async () => {
      freshPoll({ answer: servedNzb('amenzb', 'post-77'), rank: nzbPick('amenzb', 'post-77') })
      index.releases = [...RELEASES, nzbRow('amenzb', 'post-77')]
      ledger.grabs[key] = failedRecord
      await poll()
      assert.deepEqual(globalThis.__enqueued.map((e) => e.item.guid), ['nzb:amenzb:post-77'])
    })
    clearGroup(TARGET.anilistId)

    // The program finished the job: the episode is READY (it stayed "queued" for good before: half-built audit HB04), the
    // "ready" note is sent once, and the program is asked no more.
    start()
    handedOver()
    jobs.outcome = { ok: true, repaired: false }
    globalThis.__notified = []
    await poll()
    assert.deepEqual([ledger.grabs[key].status, ledger.grabs[key].reason, ledger.grabs[key].nzbJob.ended], ['ready', 'usenet_downloaded', 'done'])
    assert.deepEqual(globalThis.__notified.map((n) => [n.kind, n.anilistId, n.episode, n.status]), [['ready', TARGET.anilistId, 1, 'ready']], 'the viewer is told it is ready, once')
    jobs.asked.length = 0
    await poll()
    assert.deepEqual([jobs.asked.length, enqueuedKinds().length, index.asked.length, globalThis.__notified.length, ledger.grabs[key].status], [0, 0, 0, 1, 'ready'])
    // A record the old rule left "queued" with a finished job: ready from the next check on, with no late note.
    start()
    ledger.grabs[key] = { anilistId: TARGET.anilistId, episode: 1, status: 'queued_nzb', nzbJob: { ...job, ended: 'done' } }
    globalThis.__notified = []
    await poll()
    assert.deepEqual([ledger.grabs[key].status, jobs.asked.length, globalThis.__notified.length], ['ready', 0, 0])

    // A record with no job number (the program gave none back, or it was written before this): taken, nothing handed over again.
    start()
    ledger.grabs[key] = { anilistId: TARGET.anilistId, episode: 1, status: 'queued_nzb' }
    await poll()
    assert.deepEqual([jobs.asked.length, enqueuedKinds().length], [0, 0])
  })
  // The viewer has since set up another program: the one that took the job is not asked through it.
  const { nzbJobState, withFailedPost, postOf, nzbJobOf } = await import('../common/modules/seasonal/grab/nzbJobRetry.js')
  const never = async () => { throw new Error('not asked') }
  assert.equal(await nzbJobState({ job, usenet: { client: 'nzbget', clientUrl: 'http://127.0.0.1:6789' }, ask: never }), 'running')
  assert.equal(await nzbJobState({ job, usenet: { client: 'sabnzbd', clientUrl: '' }, ask: never }), 'running')
  assert.equal(await nzbJobState({ job, usenet: { client: 'sabnzbd', clientUrl: 'http://x' }, ask: async () => { throw new Error('no answer') } }), 'running')
  assert.deepEqual(withFailedPost(['nzb:a:1', 'nzb:b:2'], 'nzb:a:1'), ['nzb:b:2', 'nzb:a:1'])
  assert.equal(withFailedPost(Array.from({ length: 30 }, (_, i) => `nzb:a:${i}`), 'nzb:z:1').length, 20)
  assert.deepEqual([postOf({ guid: 'nzb:amenzb:7' }), postOf({ guid: 'https://nyaa.si/view/1' }), postOf(null)], ['nzb:amenzb:7', '', ''])
  assert.deepEqual([nzbJobOf({ client: 'nzbget', id: 42, post: POST }), nzbJobOf({ id: '' })], [{ client: 'nzbget', id: '42', post: POST }, null])
})

// —— A job with the Usenet app for a show that is not among today's (half-built audit HB24) ——
await ok('every job still with the Usenet app is asked about at each automatic check, whatever day its show airs: ready with its note, or failed and picked again; twenty a check at most', async () => {
  const OTHER = 778899 // a show the work queue does not hold today
  const key = `${OTHER}:5`
  const job = { client: 'sabnzbd', id: 'SABnzbd_nzo_other', post: 'nzb:animetosho:900001' }
  const handedOver = (at = 1) => { ledger.grabs[key] = { anilistId: OTHER, episode: 5, status: 'queued_nzb', nzbJob: { ...job }, displayTitle: 'Another show', updatedAt: at } }
  await withUsenet({}, async () => {
    // Still running: asked once in the check, the record untouched.
    freshPoll()
    jobs.asked.length = 0
    jobs.outcome = null
    handedOver()
    await poll()
    assert.deepEqual(jobs.asked.map((a) => a.id), ['SABnzbd_nzo_other'], 'asked, though its show is not among today\'s')
    assert.equal(ledger.grabs[key].status, 'queued_nzb')
    // Finished: ready, the note sent once, and asked no more.
    jobs.outcome = { ok: true }
    globalThis.__notified = []
    await poll()
    assert.deepEqual([ledger.grabs[key].status, ledger.grabs[key].reason, ledger.grabs[key].nzbJob.ended], ['ready', 'usenet_downloaded', 'done'])
    assert.deepEqual(globalThis.__notified.map((n) => [n.kind, n.anilistId, n.episode]), [['ready', OTHER, 5]])
    jobs.asked.length = 0
    await poll()
    assert.deepEqual([jobs.asked.length, globalThis.__notified.length], [0, 1])
    // Failed: remembered on the record, and that episode is checked on its own right after this check (not on the day its
    // show next airs).
    freshPoll()
    jobs.asked.length = 0
    jobs.outcome = { ok: false, reason: 'articles missing' }
    handedOver()
    await poll()
    assert.deepEqual([ledger.grabs[key].status, ledger.grabs[key].reason, ledger.grabs[key].nzbJob, ledger.grabs[key].nzbFailed], ['failed', 'nzb_failed', null, ['nzb:animetosho:900001']])
    const looked = async () => { for (let waited = 0; waited < 300; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20)) }
    for (let waited = 0; waited < 5000 && globalThis.__queueOpts?.forceEpisode?.[OTHER] !== 5; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(globalThis.__queueOpts.forceEpisode, { [OTHER]: 5 }, 'its episode was looked at again at once')
    // A post the viewer handed over by hand (usenetJobs.js `recordHandedOver`): held and asked about the same, but no other one is
    // taken in its place on the spot.
    freshPoll()
    handedOver()
    ledger.grabs[key] = { ...ledger.grabs[key], byHand: true }
    globalThis.__queueOpts = null
    await poll()
    await looked()
    assert.deepEqual([ledger.grabs[key].status, ledger.grabs[key].byHand, globalThis.__queueOpts?.forceEpisode], ['failed', null, undefined])
    // One episode's own check asks about no other episode's job.
    freshPoll()
    jobs.asked.length = 0
    jobs.outcome = null
    handedOver()
    await client.checkNow({ manual: false, anilistId: TARGET.anilistId, episode: 1 })
    assert.deepEqual(jobs.asked, [], 'only a list check asks about them all')
    // Automatic downloads held for a long backlog: a job handed over before or by hand is still followed to its end, and a failed
    // one is only said to have failed; nothing is looked up or downloaded in its place.
    const { applyHeavyBacklog, normalizeBacklogState } = await import('../common/modules/seasonal/grab/behindBacklog.js')
    cache.setEntry(caches.GENERAL, 'autoGrabBacklog', applyHeavyBacklog(normalizeBacklogState(null), { behindShows: [], totalMissing: 9, showsBehind: 1 }))
    try {
      freshPoll()
      jobs.outcome = { ok: true }
      globalThis.__notified = []
      handedOver()
      assert.equal((await poll()).reason, 'backlog_paused')
      assert.deepEqual([ledger.grabs[key].status, globalThis.__notified.map((n) => [n.kind, n.episode])], ['ready', [['ready', 5]]])
      freshPoll()
      jobs.outcome = { ok: false, reason: 'articles missing' }
      handedOver()
      globalThis.__queueOpts = null
      assert.equal((await poll()).reason, 'backlog_paused')
      await new Promise((resolve) => setTimeout(resolve, 50))
      assert.deepEqual([ledger.grabs[key].status, ledger.grabs[key].reason], ['failed', 'nzb_failed'])
      assert.deepEqual([globalThis.__queueOpts, taken()], [null, []], 'nothing is picked while paused')
    } finally {
      cache.setEntry(caches.GENERAL, 'autoGrabBacklog', null)
    }
    delete ledger.grabs[key]
  })
  // The bound, and who goes first: the longest-waiting; a job with no number, an ended one and other states are not asked.
  const { handedOverJobs, MOST_JOBS_ASKED } = await import('../common/modules/seasonal/grab/nzbJobRetry.js')
  assert.equal(MOST_JOBS_ASKED, 20)
  const open = Array.from({ length: 30 }, (_, i) => ({ anilistId: 1000 + i, episode: 1, status: 'queued_nzb', nzbJob: { id: 'job' + i }, updatedAt: 100 - i }))
  const picked = handedOverJobs([...open,
    { anilistId: 1, episode: 1, status: 'queued_nzb', nzbJob: null, updatedAt: 0 },
    { anilistId: 2, episode: 1, status: 'queued_nzb', nzbJob: { id: ' ' }, updatedAt: 0 },
    { anilistId: 3, episode: 1, status: 'queued_nzb', nzbJob: { id: 'x', ended: 'done' }, updatedAt: 0 },
    { anilistId: 4, episode: 1, status: 'ready', nzbJob: { id: 'y' }, updatedAt: 0 },
    { anilistId: 5, episode: 1, status: 'failed', nzbJob: { id: 'z' }, updatedAt: 0 }])
  assert.equal(picked.length, 20)
  assert.deepEqual(picked.slice(0, 3).map((row) => row.nzbJob.id), ['job29', 'job28', 'job27'], 'the longest-waiting first')
  assert.ok(picked.every((row) => /^job\d+$/.test(row.nzbJob.id)))
  assert.deepEqual(handedOverJobs(null), [])
  assert.deepEqual(handedOverJobs(open, { most: 2 }).length, 2)
})

// —— An episode's record holds it only while the record is within its age (audit row A38; rowAge.js). The record's own answer
//    ("is this episode taken") had the 60 days since 11-12; the check's second hold read the row's status alone, so in an app
//    left running an old row kept its episode until the next start. ——
await ok('a record nothing touched for 60 days no longer holds its episode while the app runs; a younger one holds', async () => {
  const { GRAB_ROW_MAX_AGE_MS } = await import('../common/modules/seasonal/grab/rowAge.js')
  assert.equal(real.GRAB_ROW_MAX_AGE_MS, GRAB_ROW_MAX_AGE_MS, 'the record and the check read one number')
  const key = `${TARGET.anilistId}:1`
  const row = (status, age) => ({ anilistId: TARGET.anilistId, episode: 1, status, hash: HASH_B, updatedAt: Date.now() - age })
  for (const status of ['queued', 'downloading', 'ready']) {
    // Within its age: held.
    freshPoll()
    ledger.grabs[key] = row(status, GRAB_ROW_MAX_AGE_MS - 60_000)
    await poll()
    assert.deepEqual([taken(), index.asked], [[], []], `a ${status} row within its age holds its episode`)
    // Past it, with the record still loaded (the app was not restarted): the episode is looked at like any other.
    freshPoll()
    ledger.grabs[key] = row(status, GRAB_ROW_MAX_AGE_MS + 60_000)
    await poll()
    assert.deepEqual(taken(), [HASH_A], `a ${status} row past its age no longer holds its episode`)
  }
})

// —— Home's "Download missing episodes" (half-built audit HB06): every show with an episode waiting, not only today's; said ——
await ok('"Download missing episodes" looks at every show with an episode waiting (not only shows airing today), with automatic downloads off too, and leaves a running download alone', async () => {
  freshPoll()
  await poll()
  assert.equal(globalThis.__queueOpts.todayOnly, true, 'the automatic check: shows on today\'s schedule')
  freshPoll()
  let out = await client.checkMissingNow()
  assert.equal(globalThis.__queueOpts.todayOnly, undefined, 'the press: every show of the list')
  assert.deepEqual([out.ok, out.enqueued], [true, 1])
  assert.deepEqual(taken(), [HASH_A])
  // With automatic downloads off the press still runs (it is the viewer asking); the automatic check does not.
  updateSeasonalSettings({ autoGrab: false })
  try {
    freshPoll()
    assert.equal((await poll()).reason, 'disabled')
    out = await client.checkMissingNow()
    assert.deepEqual([out.ok, out.enqueued], [true, 1])
  } finally {
    updateSeasonalSettings({ autoGrab: true })
  }
  // An episode that is already downloading is not taken a second time, and one the viewer removed stays removed.
  freshPoll()
  ledger.grabs[`${TARGET.anilistId}:1`] = { anilistId: TARGET.anilistId, episode: 1, status: 'downloading', hash: HASH_A, updatedAt: Date.now() }
  out = await client.checkMissingNow()
  assert.deepEqual([out.ok, out.enqueued, taken()], [true, 0, []])
  freshPoll()
  ledger.declined = new Set([`${TARGET.anilistId}:1`])
  out = await client.checkMissingNow()
  assert.deepEqual([out.enqueued, taken(), ledger.declined.size], [0, [], 1], 'not fetched again, and still marked as removed')
  ledger.declined = new Set()
  // What Home says.
  const { missingCheckWords } = await import('../common/modules/seasonal/grab/missingCheckWords.js')
  assert.deepEqual(missingCheckWords({ ok: true, enqueued: 1, searched: 1 }), { kind: 'success', text: 'Downloading 1 episode.' })
  assert.deepEqual(missingCheckWords({ ok: true, enqueued: 3, searched: 5 }), { kind: 'success', text: 'Downloading 3 episodes.' })
  assert.deepEqual(missingCheckWords({ ok: true, enqueued: 8, searched: 8 }, { limit: client.DOWNLOADS_PER_CHECK }), { kind: 'success', text: 'Downloading 8 episodes. Press again for more.' })
  assert.deepEqual(missingCheckWords({ ok: true, enqueued: 0, searched: 0, matched: 0, skipped: 0 }), { kind: 'message', text: 'No show on your list has an episode waiting.' })
  assert.deepEqual(missingCheckWords({ ok: true, enqueued: 0, searched: 2, skipped: 2 }), { kind: 'message', text: "Nothing new to download right now. Each show's card says why." })
  assert.equal(missingCheckWords({ ok: false, reason: 'unauthorized' }).kind, 'message')
  assert.deepEqual(missingCheckWords({ ok: false, error: 'TypeError: x is undefined' }), { kind: 'error', text: 'Shiro could not check for missing episodes. Try again in a moment.' })
  assert.equal(missingCheckWords(null).kind, 'error')
  assert.equal(client.DOWNLOADS_PER_CHECK, 8)
})
// Owner 2026-11-12 ("just re-ranked and filter the complete rsults"; coordinator's ruling): the server tells a download's ask from
// a list's by this mark. Every one of this test's asks is the automatic download's or a hand grab's.
assert.ok(everyRankAsk.length >= 15, `the test asked ${everyRankAsk.length} times`)
assert.deepEqual(everyRankAsk.filter((a) => a.for !== 'download'), [], 'every ask for a download says so')

// —— Quiet hours hold nothing back for good (half-built audit HB07) ——
await ok('a check that quiet hours stopped is made when they end, with the catch-up of the waited-for episodes; nothing is taken while they last', async () => {
  const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
  const { msUntilQuietEnds, inQuietHours } = await import('../common/modules/seasonal/grab/grabPrefs.js')
  const quiet = { start: hhmm(Date.now() - 60 * 60_000), end: hhmm(Date.now() + 60 * 60_000) }
  freshPoll()
  globalThis.__caughtUp = 0
  updateSeasonalSettings({ quietHours: quiet })
  try {
    // The server says a release appeared (one episode's check), and the timer's own check: both stopped.
    assert.equal((await client.checkNow({ manual: false, anilistId: TARGET.anilistId, episode: 1, event: true })).reason, 'quiet_hours')
    assert.equal((await poll()).reason, 'quiet_hours')
    assert.deepEqual(taken(), [])
    assert.equal(await client.quietHoursEnded(), 0, 'still quiet: nothing is checked, it waits for the end')
    assert.deepEqual([taken(), globalThis.__caughtUp], [[], 0])
  } finally {
    updateSeasonalSettings({ quietHours: null })
  }
  // They end: the stopped check is made, and the waited-for episodes are caught up.
  assert.equal(await client.quietHoursEnded(), 1)
  assert.deepEqual([taken(), globalThis.__caughtUp], [[HASH_A], 1])
  assert.equal(await client.quietHoursEnded(), 0, 'once: nothing is checked a second time')
  assert.deepEqual(taken(), [HASH_A])
  // How long until they end, for the timer.
  const at = (h, m, s = 0) => new Date(2026, 10, 12, h, m, s).getTime()
  assert.equal(msUntilQuietEnds(at(1, 20), { start: '01:00', end: '08:00' }), (6 * 60 + 40) * 60_000)
  assert.equal(msUntilQuietEnds(at(23, 30, 30), { start: '22:00', end: '06:00' }), (6 * 60 + 30) * 60_000 - 30_000, 'over midnight')
  assert.equal(msUntilQuietEnds(at(7, 59, 59), { start: '01:00', end: '08:00' }), 1000)
  assert.equal(msUntilQuietEnds(at(9, 0), { start: '01:00', end: '08:00' }), 0, 'outside them')
  assert.equal(msUntilQuietEnds(at(9, 0), null), 0)
  assert.equal(inQuietHours(at(1, 20) + msUntilQuietEnds(at(1, 20), { start: '01:00', end: '08:00' }), { start: '01:00', end: '08:00' }), false, 'at that moment they are over')
})

// —— NZBGet's user name (half-built audit HB08): every hand-over, and asking how a job ended, sign in the same way ——
await ok('NZBGet is signed in to with the user name from the settings and the key as its password; SABnzbd with its key alone', async () => {
  const { usenetAppSignIn } = await import('../common/modules/seasonal/grab/usenetAppSignIn.js')
  const { nzbJobState } = await import('../common/modules/seasonal/grab/nzbJobRetry.js')
  const nzbget = { client: 'nzbget', clientUrl: 'http://127.0.0.1:6789', clientApiKey: 'secret', clientUsername: ' nzbget ' }
  assert.deepEqual(usenetAppSignIn(nzbget), { client: 'nzbget', url: 'http://127.0.0.1:6789', apiKey: 'secret', username: 'nzbget', password: 'secret' })
  assert.deepEqual(usenetAppSignIn({ ...nzbget, clientUsername: undefined }).username, '', 'none set: none sent, never a guessed one')
  assert.deepEqual(usenetAppSignIn({ client: 'sabnzbd', clientUrl: 'http://x', clientApiKey: 'k', clientUsername: 'left over' }), { client: 'sabnzbd', url: 'http://x', apiKey: 'k', username: '', password: 'k' }, 'SABnzbd is sent no user name')
  assert.equal(usenetAppSignIn(null).client, 'sabnzbd')
  // Asking the app how a job ended carries the same sign-in.
  const asked = []
  await nzbJobState({ job: { client: 'nzbget', id: '42', post: 'nzb:a:1' }, usenet: nzbget, ask: async (o) => { asked.push(o); return null } })
  assert.deepEqual(asked, [{ client: 'nzbget', url: 'http://127.0.0.1:6789', apiKey: 'secret', username: 'nzbget', password: 'secret', id: '42' }])
})

// —— A run of several episodes (bulkQueue.js) whose pick is a pack ——
await ok('a pack taken for a run of episodes: a torrent delivers them all, in the numbers its files carry; a Usenet post is one episode a hand-over and never counts as the run', async () => {
  const wantedEpisodes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
  const grab = () => client.grabShow({ anilistId: TARGET.anilistId, episode: 1, wantedEpisodes })
  const pack = (file, covered, pick = {}) => ({ status: 200, body: { ...rankBody({ btih: HASH_B, pass: true, unknownSwarm: false, reason: null, via: 'shiro', kind: 'torrent', selectedFiles: [{ index: 0, path: file }], ...pick }),
    sections: { ...rankBody(null).sections, recommended: [rankRow(RELEASES[1], { episodesCovered: covered })] } } })
  try {
    freshPoll({ answer: null, rank: pack('Show/Show - 01.mkv', 12) })
    let res = await grab()
    assert.deepEqual(globalThis.__enqueued[0].served.handoff.wantedEpisodes, wantedEpisodes)
    assert.deepEqual([res.batch, res.episodesCovered], [true, 12], 'the whole run is in this one pack')
    // A sequel whose pack counts on from the season before: its first episode is file 13 of 24.
    freshPoll({ answer: null, rank: pack('Show/Show - 13.mkv', 24) })
    res = await grab()
    assert.deepEqual(globalThis.__enqueued[0].served.handoff.wantedEpisodes, wantedEpisodes.map((n) => n + 12), 'never the season before')
    assert.equal(res.batch, true)
    // A pack of files that hold several episodes each: the numbers say nothing, so only the proven file is taken.
    freshPoll({ answer: null, rank: pack('Show/Show - 01.mkv', 12, { selectedFiles: [{ index: 0, path: 'Show/Show - 01.mkv', joined: { lo: 1, hi: 5 } }] }) })
    res = await grab()
    assert.deepEqual([globalThis.__enqueued[0].served.handoff, globalThis.__enqueued[0].served.selectedFiles.length, res.batch], [null, 1, false])
    await withUsenet({}, async () => {
      const nzb = nzbSection('animetosho', '664474')
      const files = [{ index: 0, path: 'Show - 01.mkv' }]
      freshPoll({ answer: null, rank: { status: 200, body: { ...rankBody({ btih: HASH_S, pass: true, unknownSwarm: false, reason: null, name: 'Show (01-12)', via: 'usenet', kind: 'nzb', nzb: nzb.nzb, nzbSelectedFiles: files, selectedFiles: files }, { usenet: [{ ...nzb, episodesCovered: 12 }] }) } } })
      res = await grab()
      assert.equal(globalThis.__enqueued[0].item.kind, 'nzb')
      assert.deepEqual(globalThis.__enqueued[0].served.selectedFiles.map((f) => f.path), ['Show - 01.mkv'], "the episode's own proven file")
      assert.deepEqual([res.enqueued, res.batch], [1, false], 'episodes 2 to 12 stay wanted')
    })
  } finally {
    clearGroup(TARGET.anilistId)
  }
})

await ok('a found release whose download did not start is no download: the viewer is asked to choose, and a closed folder question asks nothing', async () => {
  const taken = (answer) => { globalThis.__enqueueAnswer = async () => answer }
  const grab = () => client.grabShow({ anilistId: TARGET.anilistId, episode: 1 })
  const rank = { status: 200, body: rankBody({ btih: HASH_B, pass: true, unknownSwarm: false, reason: null, via: 'shiro', kind: 'torrent' }) }
  try {
    taken({ ok: false, reason: 'enqueue_failed', detail: { cause: 'stage_timeout' } })
    freshPoll({ rank })
    let res = await grab()
    assert.deepEqual([res.matched, res.enqueued, res.picker?.episode, !!res.engineAway], [0, 0, 1, false])
    taken({ ok: false, reason: 'enqueue_failed', detail: { cause: 'webtorrent_unavailable' } })
    freshPoll({ rank })
    res = await grab()
    assert.deepEqual([res.matched, res.picker?.episode, res.engineAway], [0, 1, true])
    taken({ ok: false, cancelled: true, reason: 'cancelled' })
    freshPoll({ rank })
    res = await grab()
    assert.deepEqual([res.matched, res.picker, res.cancelled], [0, undefined, true])
    taken({ ok: true, alreadyLocal: true })
    freshPoll({ rank })
    res = await grab()
    assert.deepEqual([res.matched, res.picker], [1, undefined], 'an episode that was here already counts')
  } finally {
    globalThis.__enqueueAnswer = null
    clearGroup(TARGET.anilistId)
  }
})

// —— A second download beside a silent one (besideRace.js; owner 2026-11-12 "yes": after three minutes with no byte the next
//    download starts beside the silent one) ——
const pickB = { btih: HASH_B, pass: true, unknownSwarm: false, reason: null, name: RELEASES[1].name, via: 'shiro', kind: 'torrent', selectedFiles: [{ index: 0, path: 'b.mkv' }] }
const silentFirst = () => { ledger.grabs[`${TARGET.anilistId}:1`] = { anilistId: TARGET.anilistId, episode: 1, status: 'queued', hash: HASH_A, title: 'the first', group: 'Group', updatedAt: 5 } }

await ok('a second download: the next pick is asked for without the silent one and without Usenet, started, and noted beside the episode\'s own download', async () => {
  freshPoll({ rank: { status: 200, body: rankBody(pickB) } })
  silentFirst()
  rememberGroup(TARGET.anilistId, 'Group', 1)
  try {
    await client.secondBeside({ anilistId: TARGET.anilistId, episode: 1, hash: HASH_A.toUpperCase(), kept: 0, since: 1234 })
    assert.equal(index.asked.length, 1, 'POST /rank')
    assert.ok(index.asked[0].prefs.excludeHashes.includes(HASH_A), 'the silent download is left out')
    assert.equal(index.asked[0].for, 'download', 'the ask says it is for a download')
    assert.equal(index.asked[0].prefs.usenet.enabled, false, 'a second download is a torrent')
    assert.equal(index.asked[0].prefs.lastUsed.group, 'Group', "asked with the series' own group, as any pick")
    assert.deepEqual(taken(), [HASH_B])
    assert.equal(globalThis.__enqueued[0].target.beside.hash, HASH_A, 'the hand-off knows it is a second download (it leaves the record alone)')
    const row = ledger.grabs[`${TARGET.anilistId}:1`]
    assert.equal(row.hash, HASH_A, "the episode's own download is still the first")
    assert.equal(row.status, 'queued')
    assert.equal(row.title, 'the first')
    assert.equal(row.beside.hash, HASH_B)
    assert.equal(row.beside.group, 'Erai-raws')
    assert.equal(row.beside.firstKept, 0)
    assert.equal(row.clockFrom, 1234, 'the first is silent since when it was, not since this note')
    assert.equal(events.length, 1, 'one note on the record: the second')
    const { lastGroupFor } = await import('../common/modules/seasonal/grab/groupAffinity.js')
    assert.equal(lastGroupFor(TARGET.anilistId).group, 'Group', 'the group remembered for the series is not changed by a second download')
    nothingSearched()
  } finally {
    clearGroup(TARGET.anilistId)
  }
})

await ok('a second download beside a trickling one: the record says so, and the first one\'s next few bytes do not end the race', async () => {
  const { raceVerdict } = await import('../common/modules/seasonal/grab/besideRace.js')
  freshPoll({ rank: { status: 200, body: rankBody(pickB) } })
  silentFirst()
  await client.secondBeside({ anilistId: TARGET.anilistId, episode: 1, hash: HASH_A, kept: 5_000_000, since: 1234, forTrickle: true })
  const { beside } = ledger.grabs[`${TARGET.anilistId}:1`]
  assert.equal(beside.hash, HASH_B)
  const now = beside.startedAt + 5_000
  assert.equal(raceVerdict(beside, { firstKept: 5_050_000, secondKept: 0, secondPresent: true, now }), 'wait')
  assert.equal(raceVerdict(beside, { firstKept: 5_050_000, secondKept: 9_000_000, secondPresent: true, now }), 'second')
})

await ok('a second download: nothing else to take, the server out of reach, or only the same release again: noted once as "none", and nothing else on the record changes', async () => {
  for (const rank of [{ status: 404, body: { error: 'not found' } }, { status: 503, body: { error: 'refused' } }, { status: 200, body: rankBody({ btih: null, pass: false, unknownSwarm: false, reason: 'no_seeders' }) },
    { status: 200, body: rankBody({ btih: HASH_A, pass: true, unknownSwarm: false, reason: null, name: RELEASES[0].name, via: 'shiro', kind: 'torrent', selectedFiles: [] }) }]) {
    freshPoll({ rank })
    silentFirst()
    await client.secondBeside({ anilistId: TARGET.anilistId, episode: 1, hash: HASH_A, kept: 77, since: 1234 })
    const row = ledger.grabs[`${TARGET.anilistId}:1`]
    assert.deepEqual(taken(), [], JSON.stringify(rank))
    assert.deepEqual(row.beside, { none: true, forHash: HASH_A }, JSON.stringify(rank))
    assert.equal(row.clockFrom, 1234)
    assert.deepEqual([row.status, row.hash, row.reason, row.title], ['queued', HASH_A, undefined, 'the first'], 'the record says nothing of a failure')
    assert.equal(events.length, 1)
  }
})

await ok('a second download: the episode\'s own download finished or went meanwhile: nothing is noted', async () => {
  freshPoll({ rank: { status: 404, body: { error: 'not found' } } })
  ledger.grabs[`${TARGET.anilistId}:1`] = { anilistId: TARGET.anilistId, episode: 1, status: 'ready', hash: HASH_A }
  await client.secondBeside({ anilistId: TARGET.anilistId, episode: 1, hash: HASH_A, kept: 0, since: 1 })
  assert.deepEqual(events, [])
  freshPoll({ rank: { status: 404, body: { error: 'not found' } } })
  await client.secondBeside({ anilistId: TARGET.anilistId, episode: 1, hash: HASH_A, kept: 0, since: 1 })
  assert.deepEqual(events.filter((e) => 'beside' in e), [], 'no record is made for an episode that has none')
})

await ok('a download that lost to a second one is left out of the next pick for a day', async () => {
  freshPoll({ rank: { status: 200, body: rankBody(pickB) } })
  ledger.grabs[`${TARGET.anilistId}:1`] = { anilistId: TARGET.anilistId, episode: 1, status: 'failed', reason: 'enqueue_failed', hash: HASH_E, besideLost: { [HASH_A]: Date.now() - 60_000, [hex('9')]: Date.now() - 25 * 60 * 60_000 } }
  await poll()
  assert.deepEqual(index.asked[0].prefs.excludeHashes, [HASH_A], 'the one from a minute ago, not the one from yesterday')
  assert.deepEqual(taken(), [HASH_B])
  const row = ledger.grabs[`${TARGET.anilistId}:1`]
  assert.equal(row.beside, null, 'a new download of the episode starts with no second beside it')
  assert.equal(row.clockFrom, null)
})

await ok('a download that finished without the episode in it is left out for a day, also once the record says something else', async () => {
  const groups = globalThis.localStorage.getItem('shiro:lastGroupByMedia')
  freshPoll({ rank: { status: 200, body: rankBody({ btih: null, pass: false, unknownSwarm: false, reason: 'no_match' }) } })
  const key = `${TARGET.anilistId}:1`
  ledger.grabs[key] = { anilistId: TARGET.anilistId, episode: 1, status: 'failed', reason: 'delivery_unverified', detail: { cause: 'delivery_unverified' }, hash: HASH_A }
  await poll()
  await poll()
  assert.deepEqual(index.asked.map((a) => a.prefs.excludeHashes), [[HASH_A]], 'the second check has the same question, and its answer')
  assert.deepEqual(taken(), [])
  assert.deepEqual([ledger.grabs[key].reason, Object.keys(ledger.grabs[key].besideLost)], ['no_match', [HASH_A]])
  // Another release gets its turn.
  freshPoll({ rank: { status: 200, body: rankBody(pickB) } })
  ledger.grabs[key] = { anilistId: TARGET.anilistId, episode: 1, status: 'failed', reason: 'delivery_unverified', hash: HASH_A }
  await poll()
  assert.deepEqual(taken(), [HASH_B])
  clearGroup(TARGET.anilistId)
  // A day later it may be tried again.
  freshPoll()
  ledger.grabs[key] = { anilistId: TARGET.anilistId, episode: 1, status: 'failed', reason: 'no_match', hash: HASH_A, besideLost: { [HASH_A]: Date.now() - 25 * 60 * 60_000 } }
  await poll()
  assert.deepEqual(taken(), [HASH_A])
  if (groups == null) globalThis.localStorage.removeItem('shiro:lastGroupByMedia')
  else globalThis.localStorage.setItem('shiro:lastGroupByMedia', groups)
})

// —— What a check does with what the real record says (the cases a stand-in record with its own rules could not carry) ——
await ok('an episode that is being downloaded is not taken again by a check; once its try has failed, it is', async () => {
  freshPoll()
  await seasonal.upsertGrab({ anilistId: TARGET.anilistId, episode: 1, hash: HASH_B, status: 'downloading' })
  await poll()
  assert.deepEqual(taken(), [], 'nothing is taken for an episode whose download runs')
  assert.deepEqual(index.asked, [], 'and no pick is asked for it')
  freshPoll({ rank: { status: 200, body: rankBody({ btih: HASH_A, pass: true, unknownSwarm: false, reason: null, via: 'shiro', kind: 'torrent', selectedFiles: [] }) } })
  await seasonal.upsertGrab({ anilistId: TARGET.anilistId, episode: 1, hash: HASH_B, status: 'downloading' })
  await seasonal.upsertGrab({ anilistId: TARGET.anilistId, episode: 1, hash: HASH_B, status: 'failed', reason: 'enqueue_failed' })
  await poll()
  assert.equal(index.asked.length, 1, 'after the failed try the check asks for a pick again')
  assert.deepEqual(taken(), [HASH_A], 'and the episode is taken')
})

await ok('a release tried for another episode is not "tried" for this one', async () => {
  freshPoll()
  await seasonal.markSeen({ infoHash: HASH_A, anilistId: TARGET.anilistId, episode: 2 })
  await poll()
  assert.deepEqual(index.asked, [], 'the served release is taken as served: nothing is left out, no pick is asked')
  assert.deepEqual(taken(), [HASH_A])
  // Tried for this episode: left out, as the case further up shows with the test's own handle on the record.
  freshPoll({ rank: { status: 200, body: rankBody({ btih: HASH_B, pass: true, unknownSwarm: false, reason: null, via: 'shiro', kind: 'torrent', selectedFiles: [] }) } })
  await seasonal.markSeen({ infoHash: HASH_A, anilistId: TARGET.anilistId, episode: 1 })
  await poll()
  assert.deepEqual(index.asked[0].prefs.excludeHashes, [HASH_A])
  assert.deepEqual(taken(), [HASH_B])
})

await ok('the record follows the app\'s own rules: a running download marks its release tried, a failed try takes the mark off, a reason does not outlive the write that gave it', async () => {
  freshPoll()
  const about = () => seasonal.ledgerFlags({ anilistId: TARGET.anilistId, episode: 1, infoHash: HASH_B })
  await seasonal.upsertGrab({ anilistId: TARGET.anilistId, episode: 1, hash: HASH_B, status: 'queued' })
  assert.deepEqual([(await about()).seenHash, (await about()).claimedEpisode], [false, true], 'handed over and not yet moving: the episode is taken, the release not yet "tried"')
  await seasonal.upsertGrab({ anilistId: TARGET.anilistId, episode: 1, hash: HASH_B, status: 'downloading' })
  assert.equal((await about()).seenHash, true, 'a download that runs marks its release')
  await seasonal.upsertGrab({ anilistId: TARGET.anilistId, episode: 1, hash: HASH_B, status: 'failed', reason: 'enqueue_failed' })
  assert.deepEqual([(await about()).seenHash, (await about()).claimedEpisode, (await about()).grabReason], [false, false, 'enqueue_failed'], 'a failed try opens the episode and the release again')
  await seasonal.upsertGrab({ anilistId: TARGET.anilistId, episode: 1, hash: HASH_B, status: 'downloading' })
  assert.equal((await about()).grabReason, null, 'the failure\'s reason is gone with the next write')
  assert.ok(ledger.grabs[`${TARGET.anilistId}:1`].firstAttemptAt > 0 && ledger.grabs[`${TARGET.anilistId}:1`].updatedAt > 0, 'and the row carries when it was first tried and last written')
})

console.log('AutoGrab poll: one episode per show per check; the start\'s read and a server notice only report')
// The server's pick for the show's episode, whatever this file's earlier scenarios left in the settings.
const ROUND = { rank: { status: 200, body: rankBody({ btih: HASH_A, pass: true, unknownSwarm: false, reason: null, via: 'shiro', kind: 'torrent', selectedFiles: [] }) } }

await ok('a show given an episode waits for the next timed check: a second check right after takes nothing for it and asks the server nothing', async () => {
  freshPoll(ROUND)
  await poll()
  assert.deepEqual(taken(), [HASH_A])
  // The show's next episode in order is episode 2 now (the work queue passes over the one it has).
  globalThis.__pollTargets = [{ ...TARGET, nextEpisode: 2 }]
  try {
    globalThis.__enqueued = []
    const requestsBefore = index.requests
    const out = await poll()
    assert.equal(out.ok, true, String(out.error))
    assert.deepEqual(taken(), [], 'no second episode within one round')
    assert.equal(index.requests, requestsBefore, 'the show was not even asked about')
  } finally { globalThis.__pollTargets = [TARGET] }
  // The episode it was given is still looked after within the round: its download failed, the check takes it again.
  ledger.grabs = {}
  ledger.seen = new Set()
  globalThis.__enqueued = []
  await poll()
  assert.deepEqual(taken(), [HASH_A], 'the same episode is not held back')
  // A hand grab is the viewer asking: it never waits.
  ledger.grabs = {}
  ledger.seen = new Set()
  globalThis.__enqueued = []
  await client.grabShow({ anilistId: TARGET.anilistId, episode: 1 })
  assert.deepEqual(taken(), [HASH_A], 'a hand grab is not held back')
})

await ok('a reported show is looked at at once when it got nothing lately, and the check picks the episode (none is named)', async () => {
  freshPoll(ROUND)
  assert.equal(await client.reportShow(TARGET.anilistId), 'checked')
  assert.deepEqual(taken(), [HASH_A], 'the check took the show\'s next episode')
  assert.deepEqual(globalThis.__queueOpts.alsoShows, [TARGET.anilistId], 'the reported show is looked at whatever day it airs')
  assert.equal(globalThis.__queueOpts.forceEpisode, undefined, 'no episode is named by the report')
  assert.equal(typeof globalThis.__queueOpts.taken, 'function', 'the check passes over what the app already has')
})

await ok('a show reported right after it was given an episode waits: nothing is taken until the next timed check, which then looks at it', async () => {
  freshPoll(ROUND)
  await poll()
  assert.deepEqual(taken(), [HASH_A])
  ledger.grabs = {}
  ledger.seen = new Set()
  globalThis.__enqueued = []
  assert.equal(await client.reportShow(TARGET.anilistId), 'waits')
  assert.deepEqual(taken(), [], 'episodes 1 and 2 are not started within one round')
  // The next timed check carries the reported show along with the day's own.
  client.forgetByItselfRound()
  assert.equal(await client.reportShow(TARGET.anilistId), 'checked')
  assert.deepEqual(taken(), [HASH_A])
  assert.equal(await client.reportShow('not a show'), 'ignored')
})

await ok('published .list.json (p4-4-14): AutoGrab picks locally for non-default settings with ZERO POST /rank, and falls back on 404', async () => {
  const before = getSeasonalSettings().resolution
  updateSeasonalSettings({ resolution: '720' })
  try {
    const publishedList = {
      v: 2,
      anilistId: TARGET.anilistId,
      episode: 1,
      releases: RELEASES.map((r) => rankRow(r, { trusted: true, trustedBy: 'nyaa' })),
      downloadTarget: { anilistId: TARGET.anilistId, nextEpisode: 1, episodes: 12, duration: 24, format: 'TV', isAdult: false, genres: [] },
      downloadRows: RELEASES.map((r) => rankRow(r, { trusted: true, trustedBy: 'nyaa' })),
      resolutions: ['1080', '720'],
      downloadRowsBy: { 720: [2] },
      proofs: {
        [`${HASH_E}|1`]: { verification: { verdict: 'verified' }, files: [{ index: 0, path: '[Erai-raws] Boundary Show - 01 (720p).mkv' }] }
      },
      existence: { [HASH_E]: 'present' },
      facts: { [HASH_E]: { seeders: 20, trusted: true, swarm: { status: 'measured_live', ownTrackerZero: false, asked: true } } },
      answer: { rows: [], pass: false, unknownSwarm: false, reason: null, privatelyAvailable: [] }
    }
    freshPoll({ listFile: publishedList })
    const out = await poll()
    assert.equal(out.ok, true, String(out.error))
    assert.deepEqual(index.asked, [], 'ZERO POST /rank calls when .list.json is served')
    assert.deepEqual(taken(), [HASH_E], 'picked 720p release directly from .list.json')
    assert.deepEqual(globalThis.__enqueued[0].served.selectedFiles, [{ index: 0, path: '[Erai-raws] Boundary Show - 01 (720p).mkv' }])
    nothingSearched()
  } finally {
    updateSeasonalSettings({ resolution: before })
  }
})

connectReleaseIndex({ url: '' })

console.log('AutoGrab poll: a show found to have an episode 0')
await ok('what was recorded by the count is moved once, before whoever learned it goes on, and a restart still knows the show', async () => {
  const { cache, caches } = await import('@/modules/cache.js')
  const { settings: appSettings } = await import('@/modules/settings.js')
  const { noteEpisodeZero, hasEpisodeZero } = await import('@/modules/anime/nextEpisode.js')
  const numbers = await import('../common/modules/seasonal/grab/ownNumbers.js?next-start')
  const settingsBefore = appSettings.value
  const pruneBefore = seasonal.pruneByProgress
  const sent = []
  seasonal.pruneByProgress = async (map) => { sent.push(map) }
  appSettings.value = { ...settingsBefore, seasonal: { ...(settingsBefore?.seasonal || {}), perShow: { 777: { whenAvailable: { from: 6 } } } } }
  cache.setEntry(caches.GENERAL, 'episodeZeroShows', { 555: Date.now(), 556: Date.now() - 31 * 24 * 60 * 60_000 })
  cache.setEntry(caches.GENERAL, 'waitingEpisodes', { episodes: [{ anilistId: 777, episode: 6, since: 1 }], dropped: [] })
  try {
    numbers.startOwnNumbers()
    assert.deepEqual([555, 556, 777].map(hasEpisodeZero), [true, false, false])
    const read = () => [cache.getEntry(caches.GENERAL, 'waitingEpisodes').episodes[0].episode, appSettings.value.seasonal.perShow[777].whenAvailable.from]
    assert.deepEqual(read(), [6, 6])
    noteEpisodeZero(777, true)
    assert.deepEqual(read(), [5, 5], 'at once')
    noteEpisodeZero(778, true)
    await numbers.numbersSettled()
    assert.deepEqual([read(), sent.flatMap((map) => map.fromZero.ids)], [[5, 5], [777]], 'once')
    assert.ok(cache.getEntry(caches.GENERAL, 'episodeZeroShows')[777])
  } finally {
    seasonal.pruneByProgress = pruneBefore
    appSettings.value = settingsBefore
    cache.setEntry(caches.GENERAL, 'waitingEpisodes', undefined)
  }
})
await ok('the lists every account shares are moved once, whichever account, window or restart comes next', async () => {
  const { cache, caches } = await import('@/modules/cache.js')
  const { noteEpisodeZero } = await import('@/modules/anime/nextEpisode.js')
  const ENTRY = 'episodeZeroShows'
  const QUEUE = 'shiro.bulkDownloadQueue'
  const POSTS = 'shiro.notThisPost'
  const MARK = 'shiro.ownNumbers'
  const entryBefore = cache.getEntry(caches.GENERAL, ENTRY)
  const storageBefore = globalThis.localStorage
  const pruneBefore = seasonal.pruneByProgress
  seasonal.pruneByProgress = async () => {}
  const kept = new Map()
  let writesLeft = Infinity
  globalThis.localStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { if (writesLeft-- <= 0) throw new Error('closed'); kept.set(key, String(value)) }, removeItem: (key) => { kept.delete(key) } }
  const job = (episodes) => ({ id: 'a', anilistId: 901, episodes, remaining: episodes })
  const fill = (episodes) => { kept.clear(); kept.set(QUEUE, JSON.stringify([job(episodes)])); kept.set(POSTS, JSON.stringify({ '901:5': { posts: ['nzb:a:1'], at: 1 } })) }
  const queue = () => JSON.parse(kept.get(QUEUE))[0].remaining
  let run = 0
  const start = async (marked) => {
    cache.setEntry(caches.GENERAL, ENTRY, marked)
    const numbers = await import(`../common/modules/seasonal/grab/ownNumbers.js?shared-${++run}`)
    numbers.startOwnNumbers()
    await numbers.numbersSettled()
  }
  noteEpisodeZero(901, true)
  cache.setEntry(caches.GENERAL, 'waitingEpisodes', { episodes: [{ anilistId: 901, episode: 6, since: 1 }], dropped: [] })
  try {
    fill([5, 6])
    await start({})
    assert.deepEqual(queue(), [4, 5])
    await start({})
    assert.deepEqual(queue(), [4, 5], 'another account, which has not met the show')
    // Closed after each write in turn: the next start finishes it, and none moves it twice.
    for (let writes = 0; writes < 5; writes++) {
      fill([5, 6])
      writesLeft = writes
      await start({})
      writesLeft = Infinity
      await start({})
      await start({})
      assert.deepEqual(queue(), [4, 5], `closed after ${writes} writes`)
    }
    // Closed before the move was noted as done, and the queue has gone on since: what it says now stays.
    fill([5, 6])
    writesLeft = 3
    await start({})
    writesLeft = Infinity
    kept.set(QUEUE, JSON.stringify([job([5])]))
    await start({})
    assert.deepEqual(queue(), [5])
    assert.ok(JSON.parse(kept.get(MARK)).shows[901])
  } finally {
    globalThis.localStorage = storageBefore
    seasonal.pruneByProgress = pruneBefore
    cache.setEntry(caches.GENERAL, ENTRY, entryBefore)
    cache.setEntry(caches.GENERAL, 'waitingEpisodes', undefined)
  }
})

console.log('AutoGrab poll: the poll timer')
await ok('the poll timer follows pollRetry.js: a failed check is tried again after RETRY_SEC, at most RETRY_MAX times in a row, then the usual 5 min; a check that did not fail resets it', async () => {
  const { RETRY_SEC, RETRY_MAX } = await import('../common/modules/seasonal/grab/pollRetry.js')
  const { settings: appSettings } = await import('@/modules/settings.js')
  const { grabMeta } = client
  // The Shiro source off: starting the client opens no event stream to the real server. It stays off: this is the file's last case.
  appSettings.value = { ...appSettings.value, extensionsNew: { ...(appSettings.value?.extensionsNew || {}), shiro: { enabled: false } } }
  // The poll timer is the one set for the moment grabMeta's nextPollAt names; it is fired here, not by the clock.
  const realSetTimeout = globalThis.setTimeout
  const realClearTimeout = globalThis.clearTimeout
  const timers = []
  globalThis.setTimeout = (fn, ms, ...args) => {
    const at = grabMeta.value.nextPollAt
    if (ms >= 10_000 && typeof at === 'number' && Math.abs(at - Date.now() - ms) < 1_000) {
      const handle = { pollTimer: true }
      timers.push({ sec: ms / 1000, fire: () => fn(...args) })
      return handle
    }
    return realSetTimeout(fn, ms, ...args)
  }
  globalThis.clearTimeout = (handle) => (handle?.pollTimer ? undefined : realClearTimeout(handle))
  const setAgain = async (n) => {
    for (let waited = 0; waited < 5_000 && timers.length < n; waited += 10) await new Promise((resolve) => realSetTimeout(resolve, 10))
    assert.equal(timers.length, n, `the poll timer was set again after check ${n - 1}`)
  }
  const targetsBefore = globalThis.__pollTargets
  try {
    globalThis.__pollTargets = []
    globalThis.__queueFails = true
    client.startGrabClient()
    // The download status bridge it starts in the background has started (it subscribed to the engine's five lists) before the
    // checks go on, so nothing of it is still loading when this file ends.
    for (let waited = 0; waited < 5_000 && (globalThis.__bridgeSubscribed || 0) < 5; waited += 10) await new Promise((resolve) => realSetTimeout(resolve, 10))
    assert.equal(globalThis.__bridgeSubscribed, 5, "the status bridge started on the engine's lists")
    await setAgain(1)
    // Every check fails (the list is not loaded): RETRY_MAX quick tries, then the usual interval.
    for (let n = 1; n <= RETRY_MAX + 1; n++) {
      timers[n - 1].fire()
      await setAgain(n + 1)
    }
    // A check that did not fail (it found nothing): the usual interval, and the count starts over.
    globalThis.__queueFails = false
    timers.at(-1).fire()
    await setAgain(RETRY_MAX + 3)
    globalThis.__queueFails = true
    timers.at(-1).fire()
    await setAgain(RETRY_MAX + 4)
    assert.deepEqual(timers.map((t) => t.sec), [10, ...Array(RETRY_MAX).fill(RETRY_SEC), 300, 300, RETRY_SEC])
  } finally {
    globalThis.setTimeout = realSetTimeout
    globalThis.clearTimeout = realClearTimeout
    globalThis.__queueFails = false
    globalThis.__pollTargets = targetsBefore
  }
})

// The relations table refresh (ensureRelations, not a release search) may try GitHub; no release source is ever asked.
assert.deepEqual(untraced.filter((url) => /nyaa|animetosho|newznab|index\.test|\/rank/.test(url)), [], 'no release source and no index request bypasses the scripted index')
console.log(`autograb poll selftest ok (${passed} checks)`)
process.exit(0)
