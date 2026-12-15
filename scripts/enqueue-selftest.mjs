// The hand-off of a picked release to the torrent engine or the Usenet client (common/modules/seasonal/grab/enqueue.js): what is
// staged, and what the episode's row says afterwards. The engine, the ledger and the settings are stand-ins; the payload check
// (torrentPayload.js) and the link rules (torrentId.js) are the real ones, over a real .torrent built here.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/enqueue-selftest.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { register } from 'node:module'
import bencode from 'bencode'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const stubs = {
  '/common/modules/cache.js': stub('const t = globalThis.__t; export const cache = { getEntry: () => t.cached, getMedia: () => ({ id: 7 }), requestMedia: async () => ({ id: 7 }) }; export const caches = { GENERAL: "general" }'),
  '/common/modules/settings.js': stub('export const settings = { get value () { return { trackers: ["udp://tracker.example/announce"], torrentPathNew: globalThis.__t.appFolder } } }'),
  '/common/modules/bridge.js': stub('const t = globalThis.__t; export const TORRENT = t.bridge'),
  '/common/modules/bridgeShiru.js': stub('const t = globalThis.__t; export const SEASONAL = t.seasonal'),
  '/common/modules/seasonal/settings.js': stub('export const getSeasonalSettings = () => globalThis.__t.seasonalSettings'),
  '/common/modules/torrent.js': stub('const t = globalThis.__t; export const stage = (...a) => t.stage(...a); export const stagingTorrents = t.lists.staging, seedingTorrents = t.lists.seeding, completedTorrents = t.lists.completed, loadedTorrent = t.lists.loaded'),
  '/common/modules/anime/animehash.js': stub('export const getHash = (...a) => globalThis.__t.localHashes'),
  '/common/modules/seasonal/grab/releaseIndexClient.js': stub('export const releaseIndexClient = () => ({ answer: () => globalThis.__t.answer })'),
  '/common/modules/seasonal/grab/usenetIndexers.js': stub('export const nzbFetchAuth = () => ({})'),
  '/common/modules/seasonal/grab/nzbDelivery.js': stub('export const nzbDownloadUrl = () => globalThis.__t.nzbUrl; export const servedNzbSelection = () => globalThis.__t.nzbSelection || null; export const servedNzbSpan = () => globalThis.__t.nzbSpan || null'),
  '/common/modules/seasonal/grab/notify.js': stub('export const notifyGrabReady = async () => {}'),
  // The Library's own list of files (library/diskMap.js): what it holds, and what the app puts on it.
  '/common/modules/library/diskMap.js': stub('const t = globalThis.__t; export const libraryHasEpisode = (id, episode) => t.inLibrary.some(([i, e]) => i === id && e === episode); export const recordDownloadedFile = (file) => { t.recorded.push(file); return true }'),
  // The rule itself runs for real in scripts/folder-ask-automatic-selftest.mjs; here it is told what to answer, and what it was asked is kept.
  '/common/modules/downloadFolder.js': stub('const t = globalThis.__t; export const automaticDownloadMay = (o) => { t.folderAsked.push(o); return t.folderMay }; export const askForAutomaticDownload = () => { t.questions++ }')
}
register(stub(`
const stubs = ${JSON.stringify(stubs)}
export async function resolve (specifier, context, next) {
  // The test hooks give every module their own stand-in for the settings (scripts/shiru-resolve-hook.mjs); this test needs its own.
  if (specifier === '@/modules/settings.js') return { shortCircuit: true, url: stubs['/common/modules/settings.js'] }
  if (specifier === '@/modules/downloadFolder.js') return { shortCircuit: true, url: stubs['/common/modules/downloadFolder.js'] }
  const resolved = await next(specifier, context)
  for (const [suffix, url] of Object.entries(stubs)) if (resolved.url.endsWith(suffix)) return { shortCircuit: true, url }
  return resolved
}`))

const sha1 = (data) => createHash('sha1').update(data).digest()
const info = { length: 16384, name: 'Show - 03.mkv', 'piece length': 16384, pieces: sha1(Buffer.alloc(16384)) }
const TORRENT_BYTES = new Uint8Array(bencode.encode({ info }))
const HASH = sha1(bencode.encode(info)).toString('hex')
const OTHER = 'b'.repeat(40)
const URL_ = 'https://nyaa.si/download/42.torrent'

const t = globalThis.__t = {
  rows: [], staged: [], seen: [], nzbs: [],
  cached: [], localHashes: [], answer: null, nzbUrl: null, portReady: true, stageThrows: false,
  seasonalSettings: { downloadPath: '', usenet: { enabled: false } },
  folderMay: 'go', folderAsked: [], questions: 0, records: [],
  inLibrary: [], recorded: [],
  appFolder: 'D:/Downloads', directs: [], directAnswer: { ok: true, path: 'D:/Downloads/Show - 03.mkv', bytes: 5 }, directThrows: false, failedPosts: [],
  lists: { staging: { value: [] }, seeding: { value: [] }, completed: { value: [] }, loaded: { value: {} } },
  seasonal: {
    upsertGrab: async (row) => { t.rows.push(row) },
    getQueue: async () => t.records,
    markSeen: async (seen) => { t.seen.push(seen) },
    enqueueNzb: async (job) => { t.nzbs.push(job); return t.nzbAnswer },
    // The built-in Usenet download (the main process's `seasonal:downloadNzbDirect`) and the episode's record as the page reads it.
    downloadNzbDirect: async (job) => { t.directs.push(job); if (t.directThrows) throw new Error('ipc gone'); return t.directAnswer },
    ledgerFlags: async () => ({ nzbFailed: t.failedPosts })
  },
  bridge: { whenPortReady: async () => { if (!t.portReady) throw new Error('not connected') } },
  // The engine takes it: the release appears in the staging list.
  stage: async (...args) => {
    if (t.stageThrows) throw new Error('engine fault')
    t.staged.push(args)
    t.lists.staging.value = [{ infoHash: args[2] }]
  }
}
let fetched = []
globalThis.fetch = async (url) => { fetched.push(url); return new Response(t.fetchBody ?? TORRENT_BYTES, { status: t.fetchStatus ?? 200 }) }

const { enqueueCandidate, isAlreadyLocal } = await import('../common/modules/seasonal/grab/enqueue.js')
const { reasonInfo, enqueueCauseInfo } = await import('../common/modules/seasonal/grab/reasons.js')
const { pendingDecisions } = await import('../common/modules/seasonal/grab/pendingDecisions.js')

const target = { anilistId: 7, nextEpisode: 3, displayTitle: 'Show', cover: 'cover.jpg' }
const item = { title: '[Group] Show - 03', infoHash: HASH, link: URL_, guid: 'g1' }
const served = { handoff: { wantedEpisodes: [3], seasonHint: 2 }, selectedFiles: [{ index: 0, path: 'Show - 03.mkv' }] }
const event = { group: 'Group' }
const reset = () => {
  Object.assign(t, { rows: [], staged: [], seen: [], nzbs: [], cached: [], localHashes: [], portReady: true, stageThrows: false, fetchBody: undefined, fetchStatus: undefined, nzbUrl: null, nzbAnswer: { ok: true }, folderMay: 'go', folderAsked: [], questions: 0, records: [] })
  t.lists.staging.value = []
  t.lists.seeding.value = []
  t.seasonalSettings = { downloadPath: '', usenet: { enabled: false } }
  fetched = []
}
const lastRow = () => { const { updatedAt, ...row } = t.rows.at(-1); assert.ok(Number.isFinite(updatedAt)); return row }
const failedRow = (cause, extra) => ({ anilistId: 7, episode: 3, status: 'failed', reason: 'enqueue_failed', detail: cause, displayTitle: 'Show', cover: 'cover.jpg', ...extra })
const release = { hash: HASH, title: item.title, link: URL_ }

// Nothing to hand over.
assert.deepEqual(await enqueueCandidate({ item, target }), { ok: false, reason: 'enqueue_failed', detail: { cause: 'missing_candidate' } })
assert.equal(t.rows.length, 0)

// The release's .torrent is fetched, proven by its hash and staged as bytes, with the server's plan; the row reads queued.
reset()
let res = await enqueueCandidate({ item, target, event, served, matchedEpisode: 3 })
assert.equal(res.ok, true)
assert.deepEqual(fetched, [URL_])
assert.equal(t.staged.length, 1)
const [id, search, hash, downloadPath, episodes, opts] = t.staged[0]
assert.deepEqual(id, TORRENT_BYTES, 'the proven bytes are what is staged, not the link')
assert.deepEqual([search.media.id, search.episode, hash, downloadPath, episodes], [7, 3, HASH, undefined, [3]])
assert.deepEqual(opts, { unattended: true, targetMediaId: 7, targetEpisode: 3, seasonHint: 2, fileIndexHints: opts.fileIndexHints }, 'the engine is told the app started it')
assert.deepEqual(t.folderAsked, [{ ownFolder: '', holdsDownloads: false }], 'asked once whether it may go, with no folder of its own and nothing held')
assert.equal(t.questions, 0, 'nothing to ask the viewer when it may go')
assert.equal(opts.fileIndexHints.length, 1)
assert.deepEqual(lastRow(), { anilistId: 7, episode: 3, status: 'queued', group: 'Group', hash: HASH, title: item.title, link: URL_, trusted: false, displayTitle: 'Show', cover: 'cover.jpg' })

// A file that holds several episodes (the server's `joined` on the proven file, in the file's own numbering): the hand-over
// carries which CATALOGUE episodes it holds, made from the episode asked (3, the third of five: 1 to 5), not from lo and hi.
reset()
await enqueueCandidate({ item, target, event, served: { handoff: { wantedEpisodes: [33] }, selectedFiles: [{ index: 0, path: 'Show - 07.mkv', joined: { lo: 31, hi: 35, episode: 33, place: 3, episodes: 5 } }] }, matchedEpisode: 3 })
assert.deepEqual(t.staged[0][5].fileIndexHints, [{ index: 0, path: 'Show - 07.mkv', source: 'index', span: { first: 1, last: 5 } }])

// The link answers with something else: the picked hash's magnet is staged, and the row's link is that magnet.
reset()
t.fetchBody = 'an error page'
res = await enqueueCandidate({ item, target, event, served })
assert.equal(res.ok, true)
assert.match(t.staged[0][0], new RegExp(`^magnet:\\?xt=urn:btih:${HASH}&dn=.*&tr=udp`))
assert.equal(lastRow().link, t.staged[0][0])
assert.equal(lastRow().status, 'queued')

// The link answers with ANOTHER release's .torrent (open work 8.40, R132): the download goes on with the picked hash's magnet, and
// the release's row in the release window says so locally.
{
  const { linkMismatches, mismatchOf } = await import('../common/modules/seasonal/grab/linkMismatch.js')
  const { get } = await import('svelte/store')
  reset()
  const otherInfo = { ...info, name: 'Other - 03.mkv' }
  const otherHash = sha1(bencode.encode(otherInfo)).toString('hex')
  t.fetchBody = new Uint8Array(bencode.encode({ info: otherInfo }))
  res = await enqueueCandidate({ item, target, event, served })
  assert.equal(res.ok, true, 'the download is not held back')
  assert.ok(t.staged[0][0].startsWith(`magnet:?xt=urn:btih:${HASH}&`), "the picked release is what downloads")
  const said = mismatchOf({ hash: HASH, link: URL_ }, get(linkMismatches))
  assert.deepEqual(said, { link: URL_, got: otherHash, expected: HASH }, "the release's row carries the line")
}

// AutoGrab's own folder is passed on.
reset()
t.seasonalSettings.downloadPath = ' D:/Anime '
await enqueueCandidate({ item, target, event, served })
assert.equal(t.staged[0][3], 'D:/Anime')

// Already on disk for this very episode: nothing is staged, the row reads ready.
reset()
t.localHashes = [HASH]
res = await enqueueCandidate({ item, target, event, served })
assert.deepEqual([res.ok, res.alreadyLocal, t.staged.length, fetched.length], [true, true, 0, 0])
assert.deepEqual(lastRow(), { anilistId: 7, episode: 3, status: 'ready', reason: 'already_local', group: 'Group', hash: HASH, title: item.title, link: URL_, trusted: false, displayTitle: 'Show', cover: 'cover.jpg' })
assert.deepEqual(t.seen, [{ infoHash: HASH, guid: 'g1', anilistId: 7, episode: 3 }], 'noted for its episode: the same release stays free for another one')
assert.equal(await isAlreadyLocal(7, 3, OTHER), false, 'another release of the episode is not this one')
assert.equal(await isAlreadyLocal(7, 3, HASH.toUpperCase()), true)

// Each failure writes its cause on the row and stages nothing. Only the cause and the hash are stored.
reset()
res = await enqueueCandidate({ item: { title: 'no link', infoHash: '' }, target, event, served })
assert.deepEqual(res, { ok: false, reason: 'enqueue_failed', detail: { cause: 'missing_torrent_id', hash: undefined } })
assert.deepEqual(lastRow(), failedRow({ cause: 'missing_torrent_id', hash: undefined }, { group: 'Group' }))

reset()
t.portReady = false
res = await enqueueCandidate({ item, target, event, served })
assert.deepEqual(res.detail, { cause: 'webtorrent_unavailable', hash: HASH })
assert.deepEqual(lastRow(), failedRow({ cause: 'webtorrent_unavailable', hash: HASH }, release))
assert.deepEqual([t.staged.length, fetched.length], [0, 0])

// A row whose magnet names another release than its stated hash: what is staged is a magnet of the stated hash, never that one.
reset()
res = await enqueueCandidate({ item: { title: item.title, infoHash: HASH, link: `magnet:?xt=urn:btih:${OTHER}` }, target, event, served })
assert.equal(res.ok, true)
assert.ok(t.staged[0][0].startsWith(`magnet:?xt=urn:btih:${HASH}`))
assert.ok(!t.staged[0][0].includes(OTHER))
// A row with no usable hash at all: nothing is staged.
reset()
res = await enqueueCandidate({ item: { title: item.title, infoHash: 'not-a-hash', link: URL_ }, target, event, served })
assert.deepEqual(res.detail, { cause: 'torrent_metadata_identity_failed', hash: undefined, error: 'expected_infohash_missing' })
assert.deepEqual(lastRow(), failedRow({ cause: 'torrent_metadata_identity_failed', hash: undefined, error: 'expected_infohash_missing' }, { hash: undefined, title: item.title, link: URL_ }))
assert.deepEqual([t.staged.length, fetched.length], [0, 0])

reset()
t.stageThrows = true
res = await enqueueCandidate({ item, target, event, served })
assert.deepEqual(res.detail, { cause: 'stage_exception', hash: HASH, error: 'engine fault' })
assert.deepEqual(lastRow(), failedRow({ cause: 'stage_exception', hash: HASH, error: 'engine fault' }, release))

// Usenet: off, no key for the post's site, the client refusing, and queued.
const nzb = { kind: 'nzb', title: '[Group] Show - 03 (nzb)', infoHash: HASH, nzb: { indexer: 'ExampleNZB', id: '1' } }
reset()
res = await enqueueCandidate({ item: nzb, target, event, served })
assert.deepEqual(lastRow(), failedRow({ cause: 'usenet_disabled' }, { group: 'Group' }))
reset()
t.seasonalSettings.usenet = { enabled: true, client: 'sabnzbd', clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'k' }
res = await enqueueCandidate({ item: nzb, target, event, served })
const keyMissing = { cause: 'usenet_key_missing', message: 'This download is on ExampleNZB. Add your key for that site in Settings → Seasonal → Usenet to download it.' }
assert.deepEqual(res.detail, keyMissing)
assert.deepEqual(lastRow(), failedRow(keyMissing, { group: 'Group' }))
t.nzbUrl = 'https://nzb.example/get/1'
t.nzbAnswer = { ok: false, error: 'refused' }
res = await enqueueCandidate({ item: nzb, target, event, served })
assert.deepEqual(lastRow(), failedRow({ cause: 'nzb_client_error' }, { group: 'Group', title: nzb.title, link: t.nzbUrl }))
t.nzbAnswer = { ok: true }
res = await enqueueCandidate({ item: nzb, target, event, served })
assert.deepEqual([res.ok, res.queuedNzb, lastRow().status, lastRow().detail.cause], [true, true, 'queued_nzb', 'nzb_queued'])
assert.equal(t.nzbs.at(-1).nzbUrl, t.nzbUrl)
// The download program's own number for the job is kept on the record, with the post it was for: the next checks ask the program
// how that job ended (nzbJobRetry.js). A program that gives no number back leaves nothing to ask about.
assert.equal(lastRow().nzbJob, null)
t.nzbAnswer = { ok: true, id: 'SABnzbd_nzo_abc' }
res = await enqueueCandidate({ item: { ...nzb, guid: 'nzb:amenzb:post-9' }, target, event, served })
assert.deepEqual(lastRow().nzbJob, { client: 'sabnzbd', id: 'SABnzbd_nzo_abc', post: 'nzb:amenzb:post-9' })
t.nzbAnswer = { ok: true }
// ---------- a file the torrent engine does not hold (half-built audit HB05) ----------
// The episode lies in a Library folder, or the built-in Usenet downloader saved it: the Library's list holds it, the torrent
// engine does not. It is "already here": nothing is added and nothing is downloaded again.
{
  const { isAlreadyLocal } = await import('../common/modules/seasonal/grab/enqueue.js')
  const heldByTheEngine = t.localHashes
  t.rows.length = 0
  t.localHashes = []
  t.inLibrary = []
  assert.equal(await isAlreadyLocal(7, 3), false, 'with neither the engine nor the Library: not here')
  t.inLibrary = [[7, 3]]
  assert.equal(await isAlreadyLocal(7, 3), true, 'the Library\'s list holds it')
  assert.equal(await isAlreadyLocal(7, 4), false, 'another episode is not')
  assert.equal(await isAlreadyLocal(8, 3), false, 'nor another show')
  // "Is THIS release here" is a question about a torrent: the Library's list does not answer it.
  assert.equal(await isAlreadyLocal(7, 3, HASH), false)
  const stagedBefore = t.staged.length
  res = await enqueueCandidate({ item, target, event, served })
  assert.deepEqual([res.ok, res.alreadyLocal, t.staged.length - stagedBefore, lastRow().status, lastRow().reason], [true, true, 0, 'ready', 'already_local'], 'the automatic download does not fetch it again')
  t.inLibrary = []
  t.localHashes = heldByTheEngine
}

// ---------- the built-in Usenet downloader (owner 2026-11-11 "include built in usent edownlaoder"; half-built audit HB03) ----------
// A Usenet account and NO download program: the automatic download goes through the built-in downloader, as the release
// window's does, and the episode is ready when it ends. Nothing is handed to a program that is not there.
{
  const account = { host: 'news.example', user: 'me', pass: 'p' }
  const onlyAccount = { enabled: true, provider: account }
  const handed = () => t.nzbs.length
  const fresh = () => { t.rows.length = 0; t.nzbs.length = 0; t.directs.length = 0; t.seen.length = 0; t.recorded.length = 0; t.questions = 0; t.directAnswer = { ok: true, path: 'D:/Downloads/Show - 03.mkv', bytes: 5 }; t.directThrows = false; t.failedPosts = []; t.appFolder = 'D:/Downloads'; t.seasonalSettings.downloadPath = '' }
  const post = { ...nzb, guid: 'nzb:amenzb:post-9' }
  t.nzbSelection = null
  t.seasonalSettings.usenet = onlyAccount
  fresh()
  res = await enqueueCandidate({ item: post, target, event, served })
  assert.deepEqual([res.ok, res.usenetDownloaded, handed()], [true, true, 0], 'downloaded by the app itself; no program was asked')
  assert.deepEqual(t.directs, [{ nzbUrl: t.nzbUrl, provider: account, destDir: 'D:/Downloads', name: post.title, selection: { automatic: true, episodes: [3], seasonHint: 2 } }], 'with no proven files, passes automatic + target episode + seasonHint so multi-video NZB packs narrow to the target episode')
  assert.deepEqual([lastRow().status, lastRow().reason, lastRow().detail, lastRow().anilistId, lastRow().episode, lastRow().title, lastRow().link, lastRow().nzbJob],
    ['ready', 'usenet_downloaded', { cause: 'usenet_downloaded', path: 'D:/Downloads/Show - 03.mkv' }, 7, 3, post.title, t.nzbUrl, null], 'the episode is ready, and the record says where the file is')
  assert.deepEqual(t.seen.at(-1), { infoHash: HASH, title: post.title, anilistId: 7, episode: 3 })
  // The file is put on the Library's list at once: nothing else knows it is here (half-built audit HB05).
  assert.deepEqual(t.recorded, [{ path: 'D:/Downloads/Show - 03.mkv', mediaId: 7, episode: 3, size: 5, span: null, proven: false }]) // nothing proven: the scan may correct it by its name
  // The files the server proved are the ones asked for; AutoGrab's own folder goes before the app's.
  fresh()
  t.nzbSelection = { files: [{ index: 2, path: 'Show - 03.mkv' }] }
  t.seasonalSettings.downloadPath = 'E:/Anime'
  res = await enqueueCandidate({ item: post, target, event, served })
  assert.deepEqual([t.directs[0].selection, t.directs[0].destDir], [{ files: [{ index: 2, path: 'Show - 03.mkv' }] }, 'E:/Anime'])
  assert.deepEqual(t.recorded, [{ path: 'D:/Downloads/Show - 03.mkv', mediaId: 7, episode: 3, size: 5, span: null, proven: true }], 'a file the server proved is kept as that episode')
  // A proven file of several episodes (5.28): what it holds goes on the Library's list with it (nzbDelivery.js `servedNzbSpan`).
  fresh()
  t.nzbSpan = { first: 1, last: 5 }
  res = await enqueueCandidate({ item: post, target, event, served })
  assert.deepEqual(t.recorded, [{ path: 'D:/Downloads/Show - 03.mkv', mediaId: 7, episode: 3, size: 5, span: { first: 1, last: 5 }, proven: true }])
  t.nzbSpan = null
  t.nzbSelection = null
  // No download folder chosen: nothing is fetched (never a temporary folder), the viewer is asked where downloads go.
  fresh()
  t.appFolder = ''
  res = await enqueueCandidate({ item: post, target, event, served })
  assert.deepEqual([res.ok, t.directs.length, handed(), t.questions], [false, 0, 0, 1])
  assert.deepEqual(lastRow(), failedRow({ cause: 'usenet_no_folder' }, { group: 'Group', title: post.title, link: t.nzbUrl }))
  // What the built-in download says went wrong, with no program to turn to.
  for (const [reason, cause, remembered] of [['incomplete', 'usenet_post_unusable', true], ['corrupt', 'usenet_post_unusable', true], ['needs_extraction', 'usenet_post_unusable', true], ['bad_nzb', 'usenet_post_unusable', true],
    ['no_space', 'usenet_not_saved', false], ['cannot_write', 'usenet_not_saved', false], ['login_refused', 'usenet_server_trouble', false], ['connection', 'usenet_server_trouble', false], ['something new', 'usenet_server_trouble', false]]) {
    fresh()
    t.failedPosts = ['nzb:amenzb:older']
    t.directAnswer = { ok: false, reason, detail: 'for the log' }
    res = await enqueueCandidate({ item: post, target, event, served })
    assert.deepEqual([res.ok, res.detail, handed()], [false, { cause }, 0], reason)
    // A post that cannot be had is remembered for this episode, so the next check picks without it; trouble with the server
    // or the disk is not the post's fault.
    assert.deepEqual(lastRow(), failedRow({ cause }, { group: 'Group', title: post.title, link: t.nzbUrl, ...(remembered ? { nzbFailed: ['nzb:amenzb:older', 'nzb:amenzb:post-9'] } : {}) }), reason)
    assert.notEqual(enqueueCauseInfo(cause).label, enqueueCauseInfo('no such cause').label, `${cause} has its own words`)
  }
  // Host-only provider (missing user) is NOT ready for built-in NNTP, so it falls back to the external Usenet client when configured.
  fresh()
  t.seasonalSettings.usenet = {
    enabled: true,
    provider: { host: 'news.example', user: '', pass: '' },
    client: 'sabnzbd',
    clientUrl: 'http://127.0.0.1:8080',
    clientApiKey: 'secret-key'
  }
  t.nzbAnswer = { ok: true, id: 'sab-99' }
  res = await enqueueCandidate({ item: post, target, event, served })
  assert.deepEqual([res.ok, t.directs.length, handed()], [true, 0, 1], 'host-only NNTP provider skips built-in direct and falls back to SABnzbd')
  t.seasonalSettings.usenet = onlyAccount
  fresh()
  t.directThrows = true
  res = await enqueueCandidate({ item: post, target, event, served })
  assert.deepEqual(res.detail, { cause: 'usenet_server_trouble' }, 'a call that throws is trouble, not a crash')
  // An account AND a program: the built-in downloader first; the program gets what it can do better (missing or damaged
  // parts, an archive), and nothing else.
  t.seasonalSettings.usenet = { enabled: true, provider: account, client: 'sabnzbd', clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'k' }
  t.nzbAnswer = { ok: true, id: 'SABnzbd_nzo_1' }
  fresh()
  res = await enqueueCandidate({ item: post, target, event, served })
  assert.deepEqual([res.usenetDownloaded, handed(), lastRow().status], [true, 0, 'ready'], 'it worked: the program is not asked')
  for (const reason of ['incomplete', 'corrupt', 'needs_extraction']) {
    fresh()
    t.directAnswer = { ok: false, reason }
    res = await enqueueCandidate({ item: post, target, event, served })
    assert.deepEqual([res.ok, res.queuedNzb, handed(), lastRow().status, lastRow().nzbJob?.id], [true, true, 1, 'queued_nzb', 'SABnzbd_nzo_1'], `${reason}: handed to the program`)
  }
  for (const [reason, cause] of [['login_refused', 'usenet_server_trouble'], ['no_space', 'usenet_not_saved'], ['bad_nzb', 'usenet_post_unusable']]) {
    fresh()
    t.directAnswer = { ok: false, reason }
    res = await enqueueCandidate({ item: post, target, event, served })
    assert.deepEqual([res.ok, res.detail, handed()], [false, { cause }, 0], `${reason}: the program could do no better`)
  }
  // No account, a program: the program, as before; the built-in downloader is not tried.
  t.seasonalSettings.usenet = { enabled: true, client: 'sabnzbd', clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'k' }
  fresh()
  res = await enqueueCandidate({ item: post, target, event, served })
  assert.deepEqual([res.queuedNzb, t.directs.length, handed()], [true, 0, 1])
  // Neither (a setting changed since the pick): said so, and nothing is sent to a program's default address.
  t.seasonalSettings.usenet = { enabled: true }
  fresh()
  res = await enqueueCandidate({ item: post, target, event, served })
  assert.deepEqual([res.ok, res.detail, t.directs.length, handed()], [false, { cause: 'usenet_not_set_up' }, 0, 0])
  t.seasonalSettings.usenet = { enabled: true, client: 'sabnzbd', clientUrl: 'http://127.0.0.1:8080', clientApiKey: 'k' }
  t.nzbAnswer = { ok: true }
  fresh()
}
// AutoGrab's own Usenet download is handed over with its repair data whoever posted it (owner 2026-11-12 "bring repair
// everywhere"): nothing in the job asks for the repair files to be left out, vouched for or not.
for (const trust of [{}, { trusted: false, trustedBy: null }, { trusted: true, trustedBy: 'group' }, { trusted: true }, { trusted: true, trustedBy: 'tracker' }, { trusted: true, trustedBy: 'seadex' }, { trusted: false, seadex: true }]) {
  res = await enqueueCandidate({ item: { ...nzb, ...trust }, target, event, served })
  assert.equal(res.ok, true)
  assert.ok(!('noRepairData' in t.nzbs.at(-1)), `${JSON.stringify(trust)}: the job is handed over as any other`)
  assert.deepEqual(Object.keys(t.nzbs.at(-1)).sort(), Object.keys(t.nzbs[0]).sort(), `${JSON.stringify(trust)}: the same job whoever posted it`)
}
// With no files proven by the server the job still says it is an automatic download, so the main process cuts the post to its
// videos and what belongs to them (nzbSelection.js; security audit 2026-11-12: the whole post went over, a program included).
// With proven files it names exactly those.
res = await enqueueCandidate({ item: nzb, target, event, served: {} })
assert.deepEqual(t.nzbs.at(-1).selection, { automatic: true, episodes: [3] })
res = await enqueueCandidate({ item: nzb, target, event, served: { selectedFiles: [] } })
assert.deepEqual(t.nzbs.at(-1).selection, { automatic: true, episodes: [3] })
t.nzbSelection = { files: ['[Group] Show - 03.mkv'], archive: false } // what nzbDelivery.js reads out of the served files (its own test covers the reading)
res = await enqueueCandidate({ item: nzb, target, event, served: { selectedFiles: [{ index: 0, path: 'Show/[Group] Show - 03.mkv' }] } })
assert.deepEqual(t.nzbs.at(-1).selection, { files: ['[Group] Show - 03.mkv'], archive: false })
t.nzbSelection = null
// A post that names no video is not handed over automatically: the record says so in its own words, not "your Usenet app refused it".
// The day's limit for the post's Usenet site: its own words on the record, not "your Usenet app refused it".
t.nzbAnswer = { ok: false, error: 'amenzb daily NZB download limit reached; Shiru waits for 00:00 UTC' }
await enqueueCandidate({ item: nzb, target, event, served })
assert.equal(lastRow().detail.cause, 'usenet_day_limit')
assert.equal(enqueueCauseInfo(lastRow().detail.cause).summary, "Today's limit for that Usenet site is used up. Shiru tries again tomorrow.")
t.nzbAnswer = { ok: false, notAutomatic: true, error: 'This Usenet download names no video file, so it was not downloaded automatically.' }
res = await enqueueCandidate({ item: nzb, target, event, served: {} })
assert.deepEqual(lastRow(), failedRow({ cause: 'usenet_no_video' }, { group: 'Group', title: nzb.title, link: t.nzbUrl }))
assert.deepEqual(enqueueCauseInfo('usenet_no_video'), { label: 'No video in the Usenet download', summary: 'The Usenet download found for this episode lists no video file, so Shiru did not download it by itself.' })
t.nzbAnswer = { ok: true }

// Owner 2026-11-10 (R111): "the user should be asked about the download directory". The app's own download asks before it
// fetches anything (downloadFolder.js; the rule runs for real in scripts/folder-ask-automatic-selftest.mjs).
// An install that holds no download yet: the episode waits, with its own plain line, and nothing is fetched or handed over.
reset()
t.folderMay = 'wait'
res = await enqueueCandidate({ item, target, event, served, matchedEpisode: 3 })
assert.deepEqual(res, { ok: false, reason: 'needs_download_folder' })
assert.deepEqual([fetched.length, t.staged.length], [0, 0], 'nothing is fetched and nothing reaches the engine')
assert.equal(t.questions, 1, 'the viewer is asked')
assert.deepEqual(lastRow(), { anilistId: 7, episode: 3, status: 'skipped', reason: 'needs_download_folder', title: item.title, displayTitle: 'Show', cover: 'cover.jpg' })
assert.deepEqual(reasonInfo('needs_download_folder'), { label: 'Waiting for you to choose where downloads go', summary: 'Automatic downloads start once you choose a download folder.' })
// Not a failure: no "could not download" notice is raised for it.
assert.deepEqual(pendingDecisions([{ ...lastRow(), updatedAt: 0 }], { now: Date.now() + 7 * 86_400_000, airedAt: () => 0 }), [])

// An install that already downloads (a download in its lists): asked, not blocked; stage() is told what was found.
reset()
t.folderMay = 'go-and-ask'
t.lists.seeding.value = [{ infoHash: OTHER }]
res = await enqueueCandidate({ item, target, event, served, matchedEpisode: 3 })
assert.equal(res.ok, true)
assert.equal(t.folderAsked.at(-1).holdsDownloads, true, 'a download in the lists counts as held')
assert.equal(t.questions, 1)
assert.equal(t.staged.at(-1)[5].holdsDownloads, true)
assert.equal(t.staged.at(-1)[5].unattended, true)
// The lists are empty (they load a moment after start), but AutoGrab's own record shows a download: the same.
reset()
t.folderMay = 'go-and-ask'
t.records = [{ anilistId: 1, episode: 1, status: 'ready', hash: OTHER }, { anilistId: 1, episode: 2, status: 'skipped' }]
res = await enqueueCandidate({ item, target, event, served, matchedEpisode: 3 })
assert.equal(res.ok, true)
assert.equal(t.folderAsked.at(-1).holdsDownloads, true, 'a recorded download counts as held')
// A record of an episode that was never downloaded does not.
reset()
t.records = [{ anilistId: 1, episode: 2, status: 'skipped' }, { anilistId: 1, episode: 3, status: 'failed', hash: OTHER }]
await enqueueCandidate({ item, target, event, served, matchedEpisode: 3 })
assert.equal(t.folderAsked.at(-1).holdsDownloads, false)
// AutoGrab's own folder is passed to the rule.
reset()
t.seasonalSettings = { downloadPath: 'E:/AutoGrab', usenet: { enabled: false } }
await enqueueCandidate({ item, target, event, served, matchedEpisode: 3 })
assert.equal(t.folderAsked.at(-1).ownFolder, 'E:/AutoGrab')

// A download the viewer asked for by hand (Retry, "download now") is not the app's own: the rule is not consulted here (stage()
// asks the viewer as for any download by hand), and the engine is not told the app started it.
reset()
t.folderMay = 'wait'
res = await enqueueCandidate({ item, target: { ...target, userInitiated: true }, event, served, matchedEpisode: 3 })
assert.equal(res.ok, true)
assert.equal(t.folderAsked.length, 0)
assert.equal(t.staged.at(-1)[5].unattended, false)
reset()

console.log('enqueue selftest: ok')
process.exit(0)
