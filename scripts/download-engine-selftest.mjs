// What the torrent engine does with the viewer's disk and connection: which files of a release download, what a pause, a restart
// and "Remove from disk" leave behind. A local swarm of synthetic bytes drives the real torrent worker (client/core/webtorrent.js)
// through the same messages the app sends it. No public tracker, DHT, LSD, NAT mapping or media download.
//
// One scenario by name: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/download-engine-selftest.mjs <name>
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, lstat, stat, rename, utimes, appendFile, chmod } from 'node:fs/promises'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import bencode from 'bencode'
import { Server as TrackerServer } from 'bittorrent-tracker'
import WebTorrent from '../client/node_modules/webtorrent/index.js'

register(new URL('./torrent-worker-node-hook.mjs', import.meta.url))
const { default: TorrentClient } = await import('../client/core/webtorrent.js')
const { default: Cache } = await import('../client/lib/torrentcache.js')
const { readSavedEntry } = await import('../client/lib/placeState.js')

const root = await mkdtemp(path.join(tmpdir(), 'shiru-engine-test-'))
const localOnly = { dht: false, tracker: false, lsd: false, utp: false, natUpnp: false, natPmp: false }
const seeder = new WebTorrent(localOnly)
/** Each running client with its own way to shut down (the worker's `destroy` takes no callback). */
const clients = new Map([[seeder, () => new Promise(resolve => seeder.destroy(resolve))]])
let rejectFailure
const failure = new Promise((resolve, reject) => { rejectFailure = reject })
seeder.on('error', error => rejectFailure(error))

const PIECE = 16 * 1024
// Sizes that are no multiple of the piece length: every episode shares its first and last piece with its neighbours, as in a real pack.
const EPISODE_SIZES = [1_000_003, 1_300_007, 1_500_011]
let releases = 0

/** Seed a three-episode pack. @param {string} name @param {string[]} [fileNames] paths inside the pack's folder */
async function seedPack (name, fileNames = [1, 2, 3].map(n => `${name} - 0${n}.mkv`)) {
  const fill = 0x21 + (releases++ * 3)
  const dir = path.join(root, 'seed', name)
  await mkdir(dir, { recursive: true })
  const content = {}
  for (const [index, fileName] of fileNames.entries()) {
    content[fileName] = Buffer.alloc(EPISODE_SIZES[index] ?? 200_003 + index * 1_009, fill + index)
    await mkdir(path.dirname(path.join(dir, fileName)), { recursive: true })
    await writeFile(path.join(dir, fileName), content[fileName])
  }
  const seed = await new Promise(resolve => seeder.seed(dir, { announce: [], pieceLength: PIECE }, resolve))
  seed.on('error', error => rejectFailure(error))
  return { infoHash: seed.infoHash, torrentFile: seed.torrentFile, name, content, paths: seed.files.map(file => file.path) }
}

/** Seed a single episode. @param {string} name @param {string[]} [announce] the release's own trackers @param {{ private?: boolean }} [flags] */
async function seedSingle (name, announce = [], flags = {}) {
  const fill = 0x21 + (releases++ * 3)
  await mkdir(path.join(root, 'seed'), { recursive: true })
  const file = path.join(root, 'seed', `${name}.mkv`)
  const content = Buffer.alloc(900_001, fill)
  await writeFile(file, content)
  const seed = await new Promise(resolve => seeder.seed(file, { announce, pieceLength: PIECE, ...flags }, resolve))
  seed.on('error', error => rejectFailure(error))
  return { infoHash: seed.infoHash, torrentFile: seed.torrentFile, name, content, paths: seed.files.map(file => file.path) }
}

/**
 * The real worker, with the settings the app would hand it.
 * @param {{ dir: string, streamed?: boolean, persist?: boolean, seedingLimit?: number, freeSpace?: () => Promise<number>, trackers?: string[], proofSession?: string, data?: string }} opts
 *   `data`: the folder of the app's own data
 */
function makeWorker ({ dir, data = `${dir}-data`, streamed = true, persist = true, seedingLimit = 0, freeSpace = async () => Infinity, trackers = [], proofSession = '' }) {
  const ipc = new EventEmitter()
  ipc.send = () => {}
  const messages = []
  const worker = new TorrentClient(ipc, freeSpace, 'node', {
    dht: false, torrentUTP: false, torrentPeX: false, maxConns: 20, downloadLimit: -1, uploadLimit: -1, torrentPort: 0, dhtPort: 0,
    // A player path makes "play in an external player" the path taken, so no media is parsed out of the synthetic bytes.
    torrentPersist: persist, torrentStreamedDownload: streamed, torrentPathNew: dir, trackers, allowPrivateTrackers: true, seedingLimit, playerPath: 'player',
    // The proof run of this start of the app, as the app's own settings carry it (torrent.js `clientSettings`).
    seasonalProofSessionId: proofSession
  }, null, null, data)
  worker.lsd = false
  ipc.emit('torrent:port', { ports: [{ postMessage: message => messages.push(message) }] })
  worker.on('error', error => rejectFailure(error))
  // The list reports the worker sends because something changed (at once, or a moment later for a burst). Its regular report
  // every 5 s goes out by a timer of its own and is not counted here.
  let prompt = 0
  const report = worker.reportActivity
  worker.reportActivity = (...args) => { prompt++; return report(...args) }
  const destroy = async () => {
    clients.delete(worker)
    const done = once(ipc, 'destroyed')
    worker.destroy()
    await done
  }
  clients.set(worker, destroy)
  /** A message from the app, as preload.js posts it. */
  const send = (type, data) => worker.handleMessage({ data: { type, data } })
  /** The torrent once the worker has loaded it and knows its files. */
  const loaded = async (release) => {
    await until(() => worker.torrents.find(torrent => torrent.infoHash === release.infoHash)?.ready, `${release.name} is loaded`)
    await pause(50)
    return worker.torrents.find(torrent => torrent.infoHash === release.infoHash)
  }
  /** Queue a release for download, as the release list and AutoGrab do. */
  const stage = async (release, data = {}) => {
    await send('stage', { id: release.torrentFile, hash: release.infoHash, ...data })
    return loaded(release)
  }
  /** Play a release, as the release list does: the play, then the player choosing its file. */
  const play = async (release, wanted, fileIndex) => {
    await send('torrent', { id: release.torrentFile, hash: release.infoHash, ...(wanted ? { wanted } : {}) })
    const torrent = await loaded(release)
    await send('current', { current: { infoHash: release.infoHash, path: torrent.files[fileIndex].path }, external: true })
    return torrent
  }
  return { worker, messages, destroy, send, loaded, stage, play, promptReports: () => prompt }
}

/**
 * Finished downloads without a swarm: small all-zero files with matching torrent metadata, and their saved entries in the shape
 * the worker writes (`saveTorrent`), oldest first. For what the worker does at start with many finished downloads.
 * @param {string} dir the download folder @param {number} count @param {string} label
 * @param {string} [entriesDir] where the saved entries go when not beside the files (the download folder from Settings, with `dir` a
 *   download's own folder elsewhere)
 */
async function fabricateFinished (dir, count, label, entriesDir = dir, onDisk = name => name) {
  const size = 200_003
  const pieceCount = Math.ceil(size / PIECE)
  const sha1 = bytes => createHash('sha1').update(bytes).digest()
  const pieces = Buffer.concat([...Array(pieceCount - 1).fill(sha1(Buffer.alloc(PIECE))), sha1(Buffer.alloc(size - (pieceCount - 1) * PIECE))])
  const bitfield = new Uint8Array(Math.ceil(pieceCount / 8))
  for (let i = 0; i < pieceCount; i++) bitfield[i >> 3] |= 0x80 >> (i & 7)
  await mkdir(dir, { recursive: true })
  const cache = new Cache(entriesDir)
  const content = Buffer.alloc(size)
  const base = Date.now() - count * 60_000
  const made = []
  for (let n = 1; n <= count; n++) {
    const name = `${label} - ${String(n).padStart(2, '0')}.mkv`
    await writeFile(path.join(dir, onDisk(name)), content)
    const info = { length: size, name, 'piece length': PIECE, pieces }
    const infoHash = sha1(bencode.encode(info)).toString('hex')
    await cache.set(infoHash, { info, 'url-list': [], 'announce-list': [], _bitfield: bitfield.buffer, streamOnly: 0, downloadPath: dir, cachedAt: base + n * 60_000, updatedAt: base + n * 60_000 })
    made.push({ infoHash, name, content, file: path.join(dir, onDisk(name)) })
  }
  return made
}

/**
 * A pack that TorBox has: a server that sends its files, and engines that ask it. `pace.ms` is how long it takes over each 100 KB: slow
 * (`SLOW_MS`) where something has to happen while a file loads, so that a busy machine does not miss that while. `pace.fails`: the files
 * it has not, by number. @param {string[]} [fileNames]
 * @param {string} name
 */
const SLOW_MS = 400
async function torboxRelease (name, fileNames) {
  const pace = { ms: 40, fails: [] }
  const release = await seedPack(name, fileNames)
  const names = release.paths.map(name => path.basename(name))
  const asked = []
  const server = createServer((req, res) => {
    if (pace.fails.includes(Number(req.url.slice(1)))) return res.writeHead(404).end()
    const content = release.content[names[Number(req.url.slice(1))]]
    const [, from = 0, to = content.length - 1] = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '')?.map(one => (one ? Number(one) || 0 : undefined)) || []
    res.writeHead(req.headers.range ? 206 : 200, { 'accept-ranges': 'bytes', 'content-length': to - from + 1, ...(req.headers.range ? { 'content-range': `bytes ${from}-${to}/${content.length}` } : {}) })
    if (req.method === 'HEAD') return res.end()
    // In pieces, so that there is a while in which it loads.
    let at = from
    const more = setInterval(() => { res.write(content.subarray(at, Math.min(to + 1, at + 100_000))); at += 100_000; if (at > to) { clearInterval(more); res.end() } }, pace.ms)
    res.on('close', () => clearInterval(more))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  clients.set(server, () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve) }))
  const makeBoxed = async (label, opts = {}) => {
    const dir = path.join(root, label)
    await mkdir(dir, { recursive: true })
    const made = makeWorker({ dir, ...opts })
    Object.assign(made.worker.torbox, {
      isConfigured: () => true,
      resolveCachedTorrent: async () => { await pause(60); return { kind: 'torrent', itemId: 1, infoHash: release.infoHash, name: release.name, size: 1, files: release.paths.map((file, id) => ({ id, name: names[id], path: file.replaceAll('\\', '/'), size: release.content[names[id]].length, md5: '' })) } },
      lookupAnimeToshoNzb: async () => null,
      requestDownloadUrl: async (kind, itemId, id) => { asked.push(id); return `http://127.0.0.1:${server.address().port}/${id}` }
    })
    const send = data => made.send('stage', { id: release.torrentFile, hash: release.infoHash, ...data })
    const listed = () => made.worker._torboxStages.get(release.infoHash)?.stats
    const isThere = async n => { const file = path.join(dir, release.paths[n - 1]); return existsSync(file) && (await readFile(file)).equals(release.content[names[n - 1]]) }
    return { ...made, dir, send, listed, isThere }
  }
  return { release, asked, makeBoxed, pace }
}

/** A tracker on this machine that remembers every announce it gets, by info hash. */
async function startTracker ({ interval } = {}) {
  // `interval`: how often the tracker asks its clients to announce again (it says so in every answer, to a stop too).
  const server = new TrackerServer({ udp: false, http: true, ws: false, stats: false, ...(interval ? { interval } : {}) })
  const heard = new Map()
  for (const event of ['start', 'complete', 'update', 'stop']) {
    server.on(event, (addr, params) => heard.set(params.info_hash, [...(heard.get(params.info_hash) || []), event]))
  }
  server.on('error', error => rejectFailure(error))
  server.on('warning', () => {})
  await new Promise(resolve => server.listen(0, { http: '127.0.0.1' }, resolve))
  clients.set(server, () => new Promise(resolve => server.close(resolve)))
  return { url: `http://127.0.0.1:${server.http.address().port}/announce`, heard, events: release => heard.get(release.infoHash) || [] }
}

/** The summary of finished downloads the worker keeps beside its saved entries, once it holds `count` rows. */
const summarySaved = (dir, count) => {
  try {
    return Object.keys(JSON.parse(readFileSync(path.join(dir, 'shiru-cache', 'finished.json'), 'utf8'))).length === count
  } catch {
    return false
  }
}
/** The finished rows of the last list the worker sent the app. */
const finishedRows = messages => messages.filter(message => message.type === 'activity').at(-1)?.data.seeding || []

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
// The limits of a wait and of a scenario are no times a check depends on: they only end a run in which the awaited thing never
// happens, and name it. As 20 s a wait and 4 minutes a scenario they were times a busy machine did not keep: with every core in use,
// "restart-keeps-folder" (11 s alone) took over 3 minutes and one of 8 copies ran out of its 20 s on a download (2026-11-10).
const WAIT_LIMIT_MS = 10 * 60_000
const SCENARIO_LIMIT_MS = 30 * 60_000
async function until (check, label, ms = WAIT_LIMIT_MS) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return
    await pause(25)
  }
  throw new Error(`Timed out waiting: ${label}`)
}
const connect = torrent => torrent.addPeer(`127.0.0.1:${seeder.torrentPort}`)
/** An episode that was not wanted: not complete, and at most a few stray pieces of it fetched. */
const untouched = file => !file.done && file.downloaded < file.length / 2
const onDisk = async (dir, release, fileName) => (await readFile(path.join(dir, release.name, fileName))).equals(release.content[fileName])
/** A release's row in the lists the worker last sent the app (`list`: staging, seeding). */
const listed = (messages, list, release) => messages.filter(message => message.type === 'activity').at(-1)?.data[list].find(entry => entry.infoHash === release.infoHash)
/** The worker told the app this release moved to the finished list. */
const listedFinished = (messages, release) => messages.some(message => message.type === 'completed' && message.data?.infoHash === release.infoHash)

const scenarios = {
  // Finding 1: one episode queued out of a pack arrives whole (its last piece is shared with the next episode) and nothing else does.
  async 'wanted-episode' () {
    const dir = path.join(root, 'wanted-episode')
    const pack = await seedPack('Pack One')
    const { stage, destroy } = makeWorker({ dir })
    const torrent = await stage(pack, { episodes: [2] })
    connect(torrent)
    await until(() => torrent.files[1].done, 'episode 2 of the pack finishes')
    await pause(1_000)
    assert.ok(untouched(torrent.files[0]) && untouched(torrent.files[2]), 'episodes 1 and 3 were not downloaded')
    assert.ok(await onDisk(dir, pack, 'Pack One - 02.mkv'), 'episode 2 is on disk byte for byte')
    await destroy()
  },

  // Finding 1: with "Streamed Download" on, a queued download waits while a file is watched, and the watched file finishing lets
  // it fetch what it was queued for: not every file of every torrent.
  async 'watching-holds-downloads' () {
    const dir = path.join(root, 'watching')
    const pack = await seedPack('Pack Two')
    const single = await seedSingle('Solo One - 01')
    const { stage, play, destroy, worker, messages } = makeWorker({ dir })
    // The watched episode has no peer yet, so it stays unfinished.
    const watched = await play(single, { episodes: [1] }, 0)
    const queued = await stage(pack, { episodes: [1] })
    connect(queued)
    await pause(1_500)
    assert.ok(queued.downloaded < 4 * PIECE, `the queued pack waits while an episode is watched (${queued.downloaded} bytes fetched)`)
    // Its row says it waits its turn ("Queued"); with nothing said it read "Stalled" (walk in the app, 2026-11-10).
    worker.reportActivity()
    await until(() => listed(messages, 'staging', pack), 'the queued pack is listed')
    assert.equal(listed(messages, 'staging', pack).waiting, true, 'the app is told the queued pack waits for the watched episode')
    connect(watched)
    await until(() => watched.files[0].done, 'the watched episode finishes')
    await until(() => queued.files[0].done, 'the queued episode downloads once the watched one is whole')
    worker.reportActivity()
    await pause(100)
    assert.ok(!listed(messages, 'staging', pack)?.waiting, 'and no longer waits once the watched episode is whole')
    await pause(1_000)
    assert.ok(untouched(queued.files[1]) && untouched(queued.files[2]), 'the rest of the queued pack was not downloaded')
    await destroy()
  },

  // Finding 1, the owner's case: an episode played from the release list out of a pack, then something else is played. The pack
  // keeps the episode that was watched and never downloads the rest.
  async 'played-episode-then-moving-on' () {
    const dir = path.join(root, 'moving-on')
    const pack = await seedPack('Pack Three')
    const single = await seedSingle('Solo Two - 01')
    const { worker, play, destroy } = makeWorker({ dir })
    const first = await play(pack, { episodes: [3] }, 2)
    connect(first)
    await until(() => first.files[2].done, 'the watched episode of the pack finishes')
    const next = await play(single, { episodes: [1] }, 0)
    connect(next)
    await until(() => next.files[0].done, 'the next release plays')
    await pause(1_500)
    assert.ok(worker.torrents.includes(first) && !first.destroyed, 'the pack is still loaded')
    assert.ok(untouched(first.files[0]) && untouched(first.files[1]), 'the episodes of the pack that were never watched were not downloaded')
    assert.ok(await onDisk(dir, pack, 'Pack Three - 03.mkv'), 'the watched episode is on disk byte for byte')
    await destroy()
  },

  // Walk in the app, 2026-11-10: half a minute into an episode played from a pack, with the episode whole and no peer connected,
  // the viewer was told "No peers found, try using a different torrent." (now "Nobody who has this file is online.") The check looked at the whole pack, which is never
  // whole when one episode is wanted. A torrent with everything it is wanted for needs no peer.
  async 'watched-episode-needs-no-peers' () {
    const dir = path.join(root, 'no-peers')
    const pack = await seedPack('Pack Thirteen')
    const { play, messages, destroy } = makeWorker({ dir })
    const torrent = await play(pack, { episodes: [3] }, 2)
    // Counted from here, after the torrent is loaded: the worker's own 30 s began no later, so on any machine it has looked by
    // the time this test's 31.5 s are over. (Counted from before the load, a load of over 1.5 s let the checks run first.)
    const started = Date.now()
    connect(torrent)
    await until(() => torrent.files[2].done, 'the watched episode of the pack finishes')
    // The only seeder leaves the swarm.
    await new Promise(resolve => seeder.remove(pack.infoHash, { destroyStore: false }, resolve))
    for (const wire of [...torrent.wires]) wire.destroy()
    await until(() => torrent.numPeers === 0, 'no peer is connected')
    // The worker looks 30 s after the torrent is loaded.
    await pause(Math.max(0, 31_500 - (Date.now() - started)))
    assert.equal(torrent.numPeers, 0, 'still no peer when the worker looks')
    const said = messages.filter(message => message.type === 'error' || message.type === 'info').map(message => String(message.data))
    assert.ok(!said.some(text => /No peers found|Nobody who has this file is online/.test(text)), `a watched episode that is whole is no "Nobody who has this file is online" (${JSON.stringify(said)})`)
    assert.ok(!said.some(text => /Availability Warning/.test(text)), 'nor a warning that the release is poorly seeded')
    await destroy()
  },

  // Finding 1: a download is checked against the free space before it starts, by the size of what is wanted from it. One that
  // does not fit is paused with nothing fetched; one whose wanted episode fits downloads, however large the pack around it.
  async 'free-space' () {
    const pack = await seedPack('Pack Ten')
    const other = await seedPack('Pack Eleven')
    const tight = makeWorker({ dir: path.join(root, 'space-tight'), freeSpace: async () => 200_000 })
    const refused = await tight.stage(pack, { episodes: [1] })
    connect(refused)
    await pause(1_000)
    assert.equal(refused.downloaded, 0, 'an episode larger than the free space is not started')
    assert.equal(listed(tight.messages, 'staging', pack)?.paused, true, 'it is listed as paused')
    assert.ok(tight.messages.some(message => message.type === 'error'), 'and the viewer is told')
    await tight.destroy()

    // 2 MB free: less than the pack (3.8 MB), more than its first episode (1 MB).
    const roomy = makeWorker({ dir: path.join(root, 'space-roomy'), freeSpace: async () => 2_000_000 })
    const fits = await roomy.stage(pack, { episodes: [1] })
    // A second download into the same folder: with the first still to fetch, its 1.3 MB episode no longer fits.
    const second = await roomy.stage(other, { episodes: [2] })
    assert.equal(listed(roomy.messages, 'staging', other)?.paused, true, 'what the first download still needs counts against the free space')
    assert.ok(!listed(roomy.messages, 'staging', pack)?.paused, 'the first download is not paused')
    assert.equal(roomy.messages.filter(message => message.type === 'error').length, 1, 'one message, for the download that does not fit')
    connect(fits)
    connect(second)
    await until(() => fits.files[0].done, 'the episode that fits downloads')
    assert.equal(second.downloaded, 0, 'the one that does not fit fetched nothing')
    await roomy.destroy()
  },

  // Owner 2026-11-11: "doing anything as final is scary". A download paused for lack of space was stored as the viewer's own pause:
  // after freeing space it never went on, across restarts, until Resume was pressed. Now it is the app's pause: looked at again at
  // every start and every few minutes while the app runs. The viewer's own pause stays theirs.
  async 'space-pause-comes-back' () {
    const pack = await seedPack('Pack Space Back')
    const dir = path.join(root, 'space-back')
    let free = 200_000
    const tight = makeWorker({ dir, freeSpace: async () => free })
    const refused = await tight.stage(pack, { episodes: [1] })
    connect(refused)
    await pause(800)
    assert.equal(refused.downloaded, 0, 'it does not fit: nothing is fetched')
    assert.equal(listed(tight.messages, 'staging', pack)?.paused, true)
    assert.equal(listed(tight.messages, 'staging', pack)?.noSpace, true, 'the row says the pause is for lack of space')
    assert.equal(tight.messages.filter(message => message.type === 'error').length, 1, 'the viewer is told once')
    // Still no room when the app looks again: it stays paused and nothing is said a second time.
    await tight.worker.recheckNoSpace()
    assert.equal(listed(tight.messages, 'staging', pack)?.paused, true)
    assert.equal(tight.messages.filter(message => message.type === 'error').length, 1, 'nothing is said twice')
    // Room is made while the app runs: the next look lets it go on, without the viewer.
    free = 50_000_000
    await tight.worker.recheckNoSpace()
    connect(refused)
    await until(() => refused.files[0].done, 'with room, the episode downloads by itself')
    assert.ok(!listed(tight.messages, 'staging', pack)?.noSpace)
    await tight.destroy()

    // The same across a restart: paused for space in one run, room at the next start.
    const other = await seedPack('Pack Space Restart')
    const dir2 = path.join(root, 'space-restart')
    const before = makeWorker({ dir: dir2, freeSpace: async () => 200_000 })
    await before.stage(other, { episodes: [2] })
    await until(() => listed(before.messages, 'staging', other)?.noSpace === true, 'paused for lack of space')
    await before.destroy()
    const after = makeWorker({ dir: dir2, freeSpace: async () => 50_000_000 })
    await after.send('stage_all', [other.infoHash])
    const resumed = await after.loaded(other)
    connect(resumed)
    await until(() => resumed.files[1].done, 'after a restart with room, it goes on by itself')
    await after.destroy()

    // The viewer's own pause is theirs: room or not, a restart and a look leave it paused.
    const third = await seedPack('Pack Own Pause')
    const dir3 = path.join(root, 'space-own-pause')
    const own = makeWorker({ dir: dir3, freeSpace: async () => 50_000_000 })
    await own.stage(third, { episodes: [1] })
    await own.send('pause', third.infoHash)
    await until(() => listed(own.messages, 'staging', third)?.paused === true, 'paused by the viewer')
    assert.ok(!listed(own.messages, 'staging', third)?.noSpace)
    await own.destroy()
    const ownAfter = makeWorker({ dir: dir3, freeSpace: async () => 50_000_000 })
    await ownAfter.send('stage_all', [third.infoHash])
    const stillPaused = await ownAfter.loaded(third)
    await ownAfter.worker.recheckNoSpace()
    connect(stillPaused)
    await until(() => listed(ownAfter.messages, 'staging', third)?.paused === true, "the viewer's own pause stays across a restart")
    await pause(1_000)
    assert.ok(!listed(ownAfter.messages, 'staging', third)?.noSpace, 'and is not taken for a pause for lack of space')
    assert.equal(stillPaused.downloaded, 0, 'nothing is fetched')
    await ownAfter.destroy()
  },

  // A file the viewer dropped from a pack was never fetched from it again; a request by hand for that episode now lifts the
  // drop (owner 2026-11-11: "doing anything as final is scary"). One the app makes by itself lifts nothing: the drop is the
  // viewer's own word about that file.
  async 'dropped-file-comes-back-by-hand' () {
    const dir = path.join(root, 'dropped-comes-back')
    const pack = await seedPack('Pack Drop')
    const at = (torrent, name) => torrent.files.findIndex(file => file.path.replace(/\\/g, '/').endsWith(name))
    const { stage, send, destroy } = makeWorker({ dir })
    const torrent = await stage(pack, { episodes: [1] })
    await stage(pack, { episodes: [2] })
    const second = at(torrent, 'Pack Drop - 02.mkv')
    assert.ok(torrent._wantedFileIndexes.has(second), 'episode 2 is wanted once asked for')
    await send('drop_episode', { hash: pack.infoHash, index: second })
    assert.ok(!torrent._wantedFileIndexes.has(second), 'the viewer dropped it')
    // The app asks for episode 2 again by itself (AutoGrab): the viewer's drop stands.
    await stage(pack, { episodes: [2], unattended: true })
    assert.ok(!torrent._wantedFileIndexes.has(second), 'a request the app makes by itself does not bring a dropped file back')
    // The viewer asks for it by hand: wanted again, and it downloads.
    await stage(pack, { episodes: [2] })
    assert.ok(torrent._wantedFileIndexes.has(second), 'a request by hand lifts the drop')
    assert.ok(torrent._wantedFileIndexes.has(at(torrent, 'Pack Drop - 01.mkv')), 'episode 1 was wanted throughout')
    assert.ok(!torrent._wantedFileIndexes.has(at(torrent, 'Pack Drop - 03.mkv')), 'and nothing else joined')
    connect(torrent)
    await until(() => torrent.files[second].done, 'the file the viewer asked for again downloads')
    await destroy()
  },

  // Finding 1: a restart keeps a narrow request narrow. The file the server proved is still the only one after the app restarts,
  // here in a pack whose file names state no episode.
  async 'restart-keeps-proven-file' () {
    const dir = path.join(root, 'restart-narrow')
    const pack = await seedPack('Pack Four', ['Pack Four - Alpha.mkv', 'Pack Four - Beta.mkv', 'Pack Four - Gamma.mkv'])
    const first = makeWorker({ dir })
    await first.stage(pack, { episodes: [2], fileIndexHints: [{ index: 1, path: pack.paths[1], source: 'index' }] })
    await first.destroy()
    const second = makeWorker({ dir })
    await second.send('stage_all', [pack.infoHash])
    const torrent = await second.loaded(pack)
    connect(torrent)
    await until(() => torrent.files[1].done, 'the proven file downloads after the restart')
    await pause(1_000)
    assert.ok(untouched(torrent.files[0]) && untouched(torrent.files[2]), 'the other files were not downloaded after the restart')
    await second.destroy()
  },

  // Owner 2026-11-11: "by default you should only download the episode and thats it / But if the release has other files than
  // they should be visible in the downloads tab ... with option to bring them in too". A pack queued for episode 1 brings that
  // episode, its subtitle and the font; the other episodes, the archive and episode 2's subtitle stay out and are listed; the
  // picture downloads once the viewer brings it in, and stays brought in after a restart; the archive comes only after the viewer
  // confirmed it.
  async 'download-brings-the-episode-only' () {
    const names = ['Pack Media - 01.mkv', 'Pack Media - 02.mkv', 'Pack Media - 03.mkv', 'Pack Media - 01.ass', 'Fonts/Sans.ttf', 'Extras.zip', 'Pack Media - 02.ass', 'Scans/cover.jpg', 'Booklet.pdf']
    const leftOut = ['Pack Media - 02.mkv', 'Pack Media - 03.mkv', 'Extras.zip', 'Pack Media - 02.ass', 'Scans/cover.jpg', 'Booklet.pdf']
    const dir = path.join(root, 'episode-only')
    const pack = await seedPack('Pack Media', names)
    const at = (torrent, name) => torrent.files.findIndex(file => file.path.replace(/\\/g, '/').endsWith(name))
    const others = (worker, torrent) => Object.fromEntries(worker.otherFiles(torrent).otherFiles.map(row => [row.name, `${row.state}${row.withEpisode ? ' with the episode' : ''}${row.broughtIn ? ' brought in' : ''}`]))
    const first = makeWorker({ dir })
    const torrent = await first.stage(pack, { episodes: [1] })
    connect(torrent)
    await until(() => ['Pack Media - 01.mkv', 'Pack Media - 01.ass', 'Fonts/Sans.ttf'].every(name => torrent.files[at(torrent, name)].done), 'the episode, its subtitle and the font download')
    await until(() => first.worker.wantedDone(torrent), 'and the download counts as finished without the rest')
    await pause(1_000)
    for (const name of leftOut) assert.ok(untouched(torrent.files[at(torrent, name)]), `${name} was not downloaded`)
    assert.deepEqual(others(first.worker, torrent), {
      'Pack Media - 01.ass': 'downloaded with the episode',
      'Sans.ttf': 'downloaded with the episode',
      'Extras.zip': 'ask',
      'Pack Media - 02.ass': 'not_downloaded',
      'cover.jpg': 'not_downloaded',
      'Booklet.pdf': 'ask'
    }, 'the Downloads list is told what came with the episode and what was left out')
    // The viewer brings the picture in; asking for the archive does nothing.
    await first.send('bring_file', { hash: pack.infoHash, index: at(torrent, 'Extras.zip') })
    await first.send('bring_file', { hash: pack.infoHash, index: at(torrent, 'Scans/cover.jpg') })
    await until(() => torrent.files[at(torrent, 'Scans/cover.jpg')].done, 'a file the viewer brings in downloads')
    assert.equal(others(first.worker, torrent)['cover.jpg'], 'downloaded brought in')
    await pause(500)
    assert.ok(untouched(torrent.files[at(torrent, 'Extras.zip')]), 'an archive is not downloaded when asked for without the confirmation')
    assert.equal(others(first.worker, torrent)['Extras.zip'], 'ask')
    // The viewer was asked and said yes.
    await first.send('bring_file', { hash: pack.infoHash, index: at(torrent, 'Extras.zip'), confirmed: true })
    await until(() => torrent.files[at(torrent, 'Extras.zip')].done, 'the archive downloads once confirmed')
    assert.equal(others(first.worker, torrent)['Extras.zip'], 'downloaded brought in')
    // Any type outside media files, pictures and plain text is asked about the same way (security audit 2026-11-12): without the
    // viewer's yes the engine does nothing, with it the file comes.
    await first.send('bring_file', { hash: pack.infoHash, index: at(torrent, 'Booklet.pdf') })
    await first.send('bring_file', { hash: pack.infoHash, index: at(torrent, 'Booklet.pdf'), confirmed: 'yes' })
    await pause(500)
    assert.ok(untouched(torrent.files[at(torrent, 'Booklet.pdf')]), 'a document is not downloaded without the confirmation')
    assert.equal(others(first.worker, torrent)['Booklet.pdf'], 'ask')
    await first.send('bring_file', { hash: pack.infoHash, index: at(torrent, 'Booklet.pdf'), confirmed: true })
    await until(() => torrent.files[at(torrent, 'Booklet.pdf')].done, 'the document downloads once confirmed')
    assert.equal(others(first.worker, torrent)['Booklet.pdf'], 'downloaded brought in')
    assert.ok(untouched(torrent.files[at(torrent, 'Pack Media - 02.mkv')]), 'bringing one file in brings nothing else')
    await first.destroy()
    // After a restart: still only the episode, and the archive is still the viewer's own choice.
    const second = makeWorker({ dir })
    await second.send('stage_all', [pack.infoHash])
    const again = await second.loaded(pack)
    connect(again)
    await pause(1_500)
    for (const name of ['Pack Media - 02.mkv', 'Pack Media - 03.mkv', 'Pack Media - 02.ass']) assert.ok(untouched(again.files[at(again, name)]), `${name} was not downloaded after the restart`)
    assert.match(others(second.worker, again)['cover.jpg'], /brought in$/, 'the brought-in file is remembered')
    // Leaving it out again forgets the choice and deletes nothing.
    await second.send('leave_file', { hash: pack.infoHash, index: at(again, 'Scans/cover.jpg') })
    assert.doesNotMatch(others(second.worker, again)['cover.jpg'], /brought in/)
    assert.ok(await onDisk(dir, pack, 'Scans/cover.jpg'), 'the file is still on disk')
    // "Stop Seeding": the download leaves the engine for the finished list, and its row there still lists the other files.
    const listOf = (row) => Object.fromEntries((row?.otherFiles || []).map(file => [file.name, file.state]))
    const expected = { 'Pack Media - 01.ass': 'downloaded', 'Sans.ttf': 'downloaded', 'Extras.zip': 'downloaded', 'Pack Media - 02.ass': 'not_downloaded', 'cover.jpg': 'downloaded', 'Booklet.pdf': 'downloaded' }
    await second.send('complete', pack.infoHash)
    await until(() => listedFinished(second.messages, pack), 'the download is in the finished list')
    const finishedRow = second.messages.filter(message => message.type === 'completed' && message.data?.infoHash === pack.infoHash).at(-1).data
    assert.deepEqual(listOf(finishedRow), expected, 'the finished row lists the other files')
    // Not loaded any more: the same list, read from what is saved, on the row the app asks for at its next start.
    await until(() => !second.worker.torrents.some(torrent => torrent.infoHash === pack.infoHash), 'it is no longer loaded')
    assert.deepEqual(listOf(await second.worker.savedOtherFiles(pack.infoHash)), expected, 'the saved entry gives the same list')
    assert.deepEqual(await second.worker.savedOtherFiles('0'.repeat(40)), { otherFiles: [] }, 'nothing saved: no list')
    await second.destroy()
  },

  // Finding 2: "Remove from disk" on a finished download deletes its files and the folders that held them, and nothing else:
  // not the viewer's own file beside them, not what a link inside the folder points at.
  async 'remove-from-disk' () {
    const dir = path.join(root, 'remove')
    const outside = path.join(root, 'remove-outside')
    const nested = ['Pack Five - 01.mkv', 'Pack Five - 02.mkv', 'Extras/Pack Five - NCOP.mkv']
    const pack = await seedPack('Pack Five', nested)
    const clean = await seedPack('Pack Six', nested.map(name => name.replace('Five', 'Six')))
    const { stage, send, messages, destroy } = makeWorker({ dir })
    for (const release of [pack, clean]) {
      const torrent = await stage(release)
      connect(torrent)
      await until(() => torrent.done, `${release.name} finishes`)
      // "Stop Seeding": it leaves the engine for the finished list.
      await send('complete', release.infoHash)
      await until(() => listedFinished(messages, release), `${release.name} is in the finished list`)
    }
    assert.ok(await onDisk(dir, pack, 'Pack Five - 01.mkv') && await onDisk(dir, pack, 'Extras/Pack Five - NCOP.mkv'), 'the pack was downloaded')
    // The viewer's own files: one inside the release's folder, one beside it, and one behind a link that replaced a subfolder.
    await writeFile(path.join(dir, 'Pack Five', 'notes.txt'), 'mine')
    await writeFile(path.join(dir, 'other.txt'), 'mine')
    await mkdir(outside)
    await writeFile(path.join(outside, 'Pack Five - NCOP.mkv'), 'mine')
    const extras = path.join(dir, 'Pack Five', 'Extras')
    assert.equal(path.dirname(path.dirname(extras)), dir)
    await rm(extras, { recursive: true })
    await symlink(outside, extras, 'junction')

    await send('untrack', pack.infoHash)
    assert.ok(!existsSync(path.join(dir, 'Pack Five', 'Pack Five - 01.mkv')) && !existsSync(path.join(dir, 'Pack Five', 'Pack Five - 02.mkv')), 'the episodes are deleted')
    assert.equal(await readFile(path.join(dir, 'Pack Five', 'notes.txt'), 'utf8'), 'mine', 'a file of the viewer\'s in the same folder stays')
    assert.equal(await readFile(path.join(dir, 'other.txt'), 'utf8'), 'mine', 'a file beside the release stays')
    assert.equal(await readFile(path.join(outside, 'Pack Five - NCOP.mkv'), 'utf8'), 'mine', 'a link is not followed')
    assert.ok((await lstat(extras)).isSymbolicLink(), 'and the link itself stays')

    await send('untrack', clean.infoHash)
    assert.ok(!existsSync(path.join(dir, 'Pack Six')), 'with nothing else in it, the release\'s folder is gone too')
    assert.ok(existsSync(dir), 'the download folder stays')
    assert.equal(messages.filter(message => message.type === 'untrack').length, 2, 'both left the list')
    await destroy()

    // The same for a download that is still loaded.
    const loadedDir = path.join(root, 'remove-loaded')
    const second = makeWorker({ dir: loadedDir })
    const torrent = await second.stage(clean)
    connect(torrent)
    await until(() => torrent.done, 'the pack finishes while loaded')
    await second.send('untrack', clean.infoHash)
    assert.ok(!existsSync(path.join(loadedDir, 'Pack Six')), 'a loaded download\'s files and folders are gone')
    await second.destroy()
  },

  // Finding 2: a download saved to its own folder (AutoGrab's) is found there after a restart: a finished one stays listed and
  // an unfinished one resumes in that folder, not in the download location from Settings.
  async 'restart-keeps-folder' () {
    const dir = path.join(root, 'folder-settings')
    const own = path.join(root, 'folder-own')
    const finished = await seedSingle('Solo Three - 01')
    const unfinished = await seedPack('Pack Seven')
    const first = makeWorker({ dir })
    const done = await first.stage(finished, { path: own })
    connect(done)
    await until(() => done.done, 'the download in its own folder finishes')
    await first.stage(unfinished, { path: own, episodes: [1] })
    await first.destroy()

    const second = makeWorker({ dir })
    await second.send('complete_all', [finished.infoHash])
    assert.ok(second.messages.some(message => message.type === 'completedStats' && message.data.some(entry => entry.infoHash === finished.infoHash && !entry.incomplete)),
      'the finished download is still listed after the restart')
    await second.send('seed_all', [finished.infoHash])
    await second.send('stage_all', [unfinished.infoHash])
    assert.ok(!second.messages.some(message => message.type === 'untrack'), 'nothing was dropped from the lists')
    const again = await second.loaded(finished)
    assert.equal(path.resolve(again.path), path.resolve(own), 'the finished download is loaded from its own folder')
    await until(() => again.done, 'and is complete from disk, with no peer')
    const resumed = await second.loaded(unfinished)
    assert.equal(path.resolve(resumed.path), path.resolve(own), 'the unfinished download resumes in its own folder')
    connect(resumed)
    await until(() => resumed.files[0].done, 'and finishes there')
    assert.ok(await onDisk(own, unfinished, 'Pack Seven - 01.mkv'), 'in its own folder, byte for byte')
    assert.ok(!existsSync(path.join(dir, 'Pack Seven')), 'nothing of it was downloaded again into the Settings folder')
    await second.destroy()
  },

  // Finding 2 (owner 2026-11-10: "make no seeding limit by default"): with the app's default settings every finished download
  // stays listed and shared, however many there are.
  async 'no-seeding-limit-by-default' () {
    const { defaults } = await import('../common/modules/util.js')
    const dir = path.join(root, 'limit-default')
    const releases = []
    for (let n = 1; n <= 6; n++) releases.push(await seedSingle(`Solo Default - 0${n}`))
    const { stage, messages, destroy } = makeWorker({ dir, persist: defaults.torrentPersist, seedingLimit: defaults.seedingLimit })
    for (const release of releases) {
      const torrent = await stage(release)
      connect(torrent)
      await until(() => torrent.done, `${release.name} finishes`)
    }
    await until(() => releases.every(release => listed(messages, 'seeding', release)), 'all six are listed as seeding')
    assert.ok(releases.every(release => !listed(messages, 'seeding', release).stopped), 'and all six are shared')
    assert.ok(!messages.some(message => message.type === 'completed' || message.type === 'untrack'), 'none left its list')
    for (const release of releases) assert.ok((await readFile(path.join(dir, `${release.name}.mkv`))).equals(release.content), `${release.name} is on disk`)
    await destroy()
  },

  // Finding 2 (owner 2026-11-10: "just seed only newest added torrents when limit hit"): with a seeding limit of 2 the two most
  // recently added finished downloads share. Older ones leave the engine and keep their files and their row in the list; a
  // newer download rotates which ones share. Nothing is deleted, with "Persist Files" off too.
  async 'seeding-limit-rotates' () {
    const dir = path.join(root, 'limit-rotates')
    const [a, b, c, d] = [await seedSingle('Solo Limit - 01'), await seedSingle('Solo Limit - 02'), await seedSingle('Solo Limit - 03'), await seedSingle('Solo Limit - 04')]
    const { stage, send, messages, worker, destroy } = makeWorker({ dir, persist: false, seedingLimit: 2 })
    const finish = async (release) => {
      const torrent = await stage(release)
      connect(torrent)
      await until(() => torrent.done, `${release.name} finishes`)
      await until(() => listed(messages, 'seeding', release), `${release.name} is listed as seeding`)
      return torrent
    }
    const stopped = release => listed(messages, 'seeding', release)?.stopped === true
    const shared = release => listed(messages, 'seeding', release)?.stopped === false
    const oldest = await finish(a)
    await finish(b)
    assert.ok(shared(a) && shared(b), 'two finished downloads, a limit of two: both are shared')
    await finish(c)
    await until(() => stopped(a), 'a third finishes: the oldest stops sharing')
    assert.ok(shared(b) && shared(c), 'the two newest are shared')
    await until(() => !worker.torrents.includes(oldest), 'the stopped one leaves the engine, so it holds no connection and announces nothing')
    assert.ok(listed(messages, 'seeding', a), 'and keeps its row in the list')
    await finish(d)
    await until(() => stopped(b), 'a fourth finishes: the next oldest stops sharing')
    assert.ok(stopped(a) && shared(c) && shared(d), 'the two newest are shared, the two oldest are not')
    for (const release of [a, b, c, d]) assert.ok((await readFile(path.join(dir, `${release.name}.mkv`))).equals(release.content), `${release.name} is still on disk`)
    assert.ok(!messages.some(message => message.type === 'completed' || message.type === 'untrack'), 'none left its list')
    // The newest is removed from the list (its file kept): the next older one is shared again.
    await send('untrack', { hash: d.infoHash, destroyStore: false })
    await until(() => shared(b), 'with the newest gone, the one before it is shared again')
    assert.ok(stopped(a) && shared(c), 'and the rest are as they were')
    assert.ok((await readFile(path.join(dir, `${d.name}.mkv`))).equals(d.content), 'the removed download kept its file')
    await destroy()
  },

  // Walk in the app, 2026-11-10: a setting changed in Settings reaches the worker while the app runs. The app sends the change
  // as 'updateSettings' (electron and capacitor preload.js); the worker knew only 'settings', so a new seeding limit did nothing
  // until the next start.
  async 'settings-apply-while-running' () {
    const dir = path.join(root, 'settings-live')
    const [a, b, c] = [await seedSingle('Solo Live - 01'), await seedSingle('Solo Live - 02'), await seedSingle('Solo Live - 03')]
    const { stage, send, messages, worker, destroy, promptReports } = makeWorker({ dir })
    for (const release of [a, b, c]) {
      const torrent = await stage(release)
      connect(torrent)
      await until(() => torrent.done, `${release.name} finishes`)
      await until(() => listed(messages, 'seeding', release), `${release.name} is listed as seeding`)
    }
    assert.ok([a, b, c].every(release => listed(messages, 'seeding', release).stopped === false), 'no limit: all three are shared')
    // The message the app sends when a setting changes.
    // Each change is reported because it happened. (A limit of 4 s on these two waits used to show that, by luck: the regular
    // report comes every 5 s.)
    let told = promptReports()
    await send('updateSettings', { ...worker.settings, seedingLimit: 2 })
    await until(() => listed(messages, 'seeding', a)?.stopped === true, 'a seeding limit of 2 set while the app runs stops the oldest')
    await until(() => promptReports() > told, 'and the app is told then, not only by the next regular report')
    assert.ok(listed(messages, 'seeding', b).stopped === false && listed(messages, 'seeding', c).stopped === false, 'the two newest are still shared')
    told = promptReports()
    await send('updateSettings', { ...worker.settings, seedingLimit: 0 })
    await until(() => listed(messages, 'seeding', a)?.stopped === false, 'the limit taken away again, all three are shared')
    await until(() => promptReports() > told, 'and the app is told then, not only by the next regular report')
    for (const release of [a, b, c]) assert.ok((await readFile(path.join(dir, `${release.name}.mkv`))).equals(release.content), `${release.name} is still on disk`)
    await destroy()
  },

  // App start with 30 finished downloads and no seeding limit: all 30 are listed within a second, from the summary, before
  // anything is loaded; then they are loaded to be shared, the newest first and a few a second, and the list never reorders.
  // Each download is announced twice per tracker (started, completed), not three times.
  async 'finished-list-at-start' () {
    const dir = path.join(root, 'shelf-start')
    const releases = await fabricateFinished(dir, 30, 'Shelf')
    const hashes = releases.map(release => release.infoHash)
    const newestFirst = [...hashes].reverse()
    const perSecond = (await import('../client/lib/finishedShelf.js').catch(() => ({}))).FINISHED_LOADS_PER_SECOND ?? 4
    // An earlier run of the app, which leaves the summary behind.
    const first = makeWorker({ dir })
    await first.send('seed_all', hashes)
    await until(() => summarySaved(dir, 30), 'the summary is saved')
    await first.destroy()

    const tracker = await startTracker()
    const { worker, send, messages, destroy } = makeWorker({ dir, trackers: [tracker.url] })
    // When the engine took each one in, noted as it happens. (A look every 10 ms noted them late on a busy machine, and two
    // loads a quarter of a second apart could read as one moment.)
    const taken = []
    worker.on('add', torrent => taken.push({ torrent, at: Date.now() }))
    // The saved entries of single downloads the engine has read, as counted at the moment it sends the list of all 30.
    let entriesRead = 0
    let readForList = null
    const readEntry = worker.torrentCache.get.bind(worker.torrentCache)
    worker.torrentCache.get = (...args) => { entriesRead++; return readEntry(...args) }
    const noteMessage = messages.push
    messages.push = function (message) {
      if (readForList == null && message.type === 'activity' && message.data.seeding.length === 30) readForList = entriesRead
      return noteMessage.call(this, message)
    }
    await send('seed_all', hashes)
    // "Within a second" without a clock: the list is sent while the engine handles the app's message, before it has loaded
    // anything. Measured against the clock (under 1,000 ms) this failed on a busy machine, 1,238 and 1,410 ms in 2 of 6 copies.
    assert.equal(finishedRows(messages).length, 30, 'all 30 finished downloads are listed as soon as the engine has handled the message')
    assert.ok(taken.length <= 2, `the list is on screen with at most 2 of them loaded (${taken.length} are)`)
    // What the bar of one second stood for, counted and not timed: the list is made from the one summary file. Reading every
    // download's saved entry for it is the slow way, and it passed the second with 30 small entries.
    assert.equal(readForList, 0, `the list comes from the summary alone (${readForList} saved entries were read for it)`)
    // About 10 s on an idle machine.
    await until(() => new Set(taken.map(({ torrent }) => torrent.infoHash)).size === 30 && finishedRows(messages).every(row => !row.stopped), 'all 30 are loaded and shared').catch(error => {
      throw new Error(`${error.message} (${taken.length} were loaded, ${finishedRows(messages).filter(row => row.stopped).length} of ${finishedRows(messages).length} rows read as not shared)`)
    })
    const firstSeen = new Map()
    for (const { torrent, at } of taken) if (!firstSeen.has(torrent.infoHash)) firstSeen.set(torrent.infoHash, at)
    assert.deepEqual([...firstSeen.keys()], newestFirst, 'they are loaded the newest first')
    // A lower bound the engine keeps by waiting between loads: a busy machine only makes the gaps longer.
    const times = [...firstSeen.values()]
    for (let i = 0; i + perSecond < times.length; i++) {
      assert.ok(times[i + perSecond] - times[i] >= 900, `no more than ${perSecond} are loaded in a second (${times[i + perSecond] - times[i]} ms for ${perSecond + 1})`)
    }
    for (const message of messages.filter(message => message.type === 'activity' && message.data.seeding.length === 30)) {
      assert.deepEqual(message.data.seeding.map(row => row.infoHash), newestFirst, 'the rows keep their order while they load')
    }
    await until(() => releases.every(release => tracker.events(release).length >= 2), 'every one is announced as started and as completed')
    await pause(1_500)
    for (const release of releases) assert.deepEqual([...tracker.events(release)].sort(), ['complete', 'start'], `${release.name} is announced twice, not three times`)
    await destroy()
  },

  // Owner 2026-11-11: "doing anything as final is scary". A download folder that cannot be reached at start (a drive that is not
  // plugged in) said "no" to every "is it there?", and each download kept there was dropped from the app's lists for good. Now:
  // nothing is forgotten, the app is told which downloads are away, the viewer is told once, and with the folder back they are
  // listed again. A download whose files are gone from a folder that IS there still leaves the list, as it always did.
  async 'folder-away-at-start' () {
    const untracked = messages => messages.filter(message => message.type === 'untrack').map(message => message.data)
    const dir = path.join(root, 'away-drive')
    const releases = await fabricateFinished(dir, 3, 'Away')
    const hashes = releases.map(release => release.infoHash)
    const earlier = makeWorker({ dir })
    await earlier.send('seed_all', hashes)
    await until(() => summarySaved(dir, 3), 'the summary is saved')
    await earlier.destroy()

    // The drive is unplugged: the folder is not there and cannot be made (something else stands at its place).
    const unplugged = `${dir}-unplugged`
    await rename(dir, unplugged)
    await writeFile(dir, 'not a folder')
    const away = makeWorker({ dir })
    await away.send('stage_all', [hashes[0]])
    await away.send('seed_all', [hashes[1]])
    await away.send('complete_all', [hashes[2]])
    await until(() => away.messages.some(message => message.type === 'info' && /can't be reached/.test(String(message.data))), 'the viewer is told')
    assert.deepEqual(untracked(away.messages), [], 'no download is dropped from the lists while its folder cannot be reached')
    assert.deepEqual([...(away.messages.filter(message => message.type === 'away').at(-1)?.data || [])].sort(), [...hashes].sort(), 'the app is told which downloads are away')
    const notices = away.messages.filter(message => message.type === 'info' && /can't be reached/.test(String(message.data)))
    assert.equal(notices.length, 1, 'the viewer is told once')
    assert.equal(String(notices[0].data), "3 downloads aren't listed: their folder can't be reached. They will be back when the folder can be reached again.")
    assert.equal(away.worker.torrents.length, 0, 'nothing is loaded from a folder that is not there')
    await away.destroy()

    // Plugged in again: everything is back.
    await rm(dir)
    await rename(unplugged, dir)
    const back = makeWorker({ dir })
    await back.send('seed_all', hashes)
    assert.equal(finishedRows(back.messages).length, 3, 'with the folder back, all three are listed again')
    await pause(500)
    assert.deepEqual(untracked(back.messages), [])
    assert.ok(!back.messages.some(message => message.type === 'away'), 'nothing is away any more')
    await back.destroy()

    // The saved entries are reachable, the downloads' own folder is not: each keeps a row, marked, and is not loaded.
    const settingsDir = path.join(root, 'away-entries')
    const ownDir = path.join(root, 'away-own-folder')
    const own = await fabricateFinished(ownDir, 2, 'Own', settingsDir)
    await rename(ownDir, `${ownDir}-unplugged`)
    const marked = makeWorker({ dir: settingsDir })
    await marked.send('seed_all', [own[0].infoHash])
    await marked.send('complete_all', [own[1].infoHash])
    await until(() => finishedRows(marked.messages).length === 1 && marked.messages.some(message => message.type === 'completedStats'), 'both are listed')
    assert.equal(finishedRows(marked.messages)[0].away, true, 'a finished download whose folder cannot be reached keeps its row, marked')
    assert.equal(marked.messages.filter(message => message.type === 'completedStats').at(-1).data.find(row => row.infoHash === own[1].infoHash)?.away, true)
    await pause(2_500)
    assert.equal(marked.worker.torrents.length, 0, 'and is not loaded to be shared')
    assert.deepEqual(untracked(marked.messages), [])
    await marked.destroy()
    await rename(`${ownDir}-unplugged`, ownDir)

    // As it always was: a saved entry that is not there, and files gone from a folder that is, take the download off the lists.
    await rm(own[1].file)
    const gone = makeWorker({ dir: settingsDir })
    await gone.send('stage_all', ['f'.repeat(40)])
    await gone.send('complete_all', [own[1].infoHash])
    await until(() => untracked(gone.messages).length === 2, 'both leave the lists')
    assert.deepEqual(untracked(gone.messages).sort(), [own[1].infoHash, 'f'.repeat(40)].sort())
    assert.ok(!gone.messages.some(message => message.type === 'away'))
    await gone.destroy()

    // A download kept in a subfolder of its own inside the download folder, and that subfolder is gone (deleted, or never made):
    // the download folder is there, so this is gone, not away. It leaves the lists and a rescan forgets its record (coordinator
    // 2026-11-12, with scripts/rescan-own-folder-selftest.mjs).
    const subDir = path.join(settingsDir, 'Sub - 01 (separate copy 0123abcd)')
    const [sub] = await fabricateFinished(subDir, 1, 'Sub', settingsDir)
    await rm(subDir, { recursive: true, force: true })
    const subGone = makeWorker({ dir: settingsDir, persist: false })
    await subGone.send('complete_all', [sub.infoHash])
    await until(() => untracked(subGone.messages).includes(sub.infoHash), 'a download whose own subfolder is missing under a reachable download folder leaves the lists')
    assert.ok(!subGone.messages.some(message => message.type === 'away'), 'it is not taken for away')
    assert.ok(existsSync(path.join(settingsDir, 'shiru-cache', sub.infoHash)), 'its record is still there before a rescan')
    await subGone.send('rescan')
    await until(() => subGone.messages.some(message => message.type === 'rescan_done'), 'the rescan ends')
    assert.ok(!existsSync(path.join(settingsDir, 'shiru-cache', sub.infoHash)), 'and a rescan forgets its record')
    assert.ok(!existsSync(subDir), 'nothing was made in its place')
    await subGone.destroy()
  },

  // Security audit 2026-11-12 (tool secaudit-place-state.mjs). The file store writes a release of one file under a cleaned name
  // (without ? * : < > | " and control characters), and the "is it there?" look asked for the release's raw name. So an honest
  // one-file release with a colon or a question mark in its name ("Re: ...", "...?") was "gone" at the next start: it left the
  // lists and its saved entry was deleted, with its file still on disk. The look now asks where the store writes.
  async 'cleaned-name-is-there' () {
    const untracked = messages => messages.filter(message => message.type === 'untrack').map(message => message.data)
    const dir = path.join(root, 'cleaned-names')
    const cleaned = name => name.replace(/[<>:"|?*\u0000-\u001f]/g, '')
    const [colon] = await fabricateFinished(dir, 1, 'Re: Show', dir, cleaned)
    const [question] = await fabricateFinished(dir, 1, 'Is It Wrong?', dir, cleaned)
    assert.equal(path.basename(colon.file), 'Re Show - 01.mkv', 'on disk under the cleaned name')
    assert.equal(path.basename(question.file), 'Is It Wrong - 01.mkv')
    const hashes = [colon.infoHash, question.infoHash]
    const entry = hash => path.join(dir, 'shiru-cache', hash)
    const earlier = makeWorker({ dir })
    await earlier.send('seed_all', hashes)
    await until(() => summarySaved(dir, 2), 'the summary is saved')
    await earlier.destroy()

    // The next start: one from the finished list, one from the saved list.
    const again = makeWorker({ dir })
    await again.send('seed_all', [colon.infoHash])
    await again.send('complete_all', [question.infoHash])
    await until(() => finishedRows(again.messages).length === 1 && again.messages.some(message => message.type === 'completedStats'), 'both are listed')
    await pause(1_500)
    assert.deepEqual(untracked(again.messages), [], 'neither leaves the lists')
    assert.ok(!finishedRows(again.messages)[0].away, 'and neither is taken for away')
    assert.ok(again.messages.filter(message => message.type === 'completedStats').at(-1).data.some(row => row.infoHash === question.infoHash), 'the saved one is still listed')
    for (const hash of hashes) assert.ok(existsSync(entry(hash)), 'its saved entry is kept')
    // A rescan forgets nothing of theirs either.
    await again.send('rescan')
    await until(() => again.messages.some(message => message.type === 'rescan_done'), 'the rescan ends')
    for (const hash of hashes) assert.ok(existsSync(entry(hash)), 'a rescan keeps its saved entry')
    assert.ok(existsSync(colon.file) && existsSync(question.file), 'nothing was deleted')
    assert.deepEqual(untracked(again.messages), [])
    await again.destroy()

    // And as before: with its file really gone, such a download does leave the lists.
    await rm(question.file)
    const gone = makeWorker({ dir })
    await gone.send('complete_all', [question.infoHash])
    await until(() => untracked(gone.messages).includes(question.infoHash), 'a download whose file is gone leaves the lists')
    await gone.destroy()
  },

  // A virus scan or a backup holds a file for a moment, also right at the start: every open of it fails until it lets go. A finished
  // download was then taken for a damaged one: it left the finished list and was fetched again. (A file that may only be read gives
  // the same answer on Windows, where this can happen.)
  async 'held-file-stays-finished' () {
    if (process.platform !== 'win32') return
    const untracked = messages => messages.filter(message => message.type === 'untrack').map(message => message.data)
    const dir = path.join(root, 'held-file')
    const [release] = await fabricateFinished(dir, 1, 'Held')
    const entry = path.join(dir, 'shiru-cache', release.infoHash)
    const start = async (list = 'seed_all') => {
      const made = makeWorker({ dir })
      await made.send(list, [release.infoHash])
      return made
    }
    const shared = made => made.worker.torrents.some(torrent => torrent.infoHash === release.infoHash && torrent.seeding)

    // Held for the first moment only.
    await chmod(release.file, 0o444)
    const moment = await start()
    await until(() => moment.worker.torrents.length === 1, 'it is being loaded')
    await pause(400)
    await chmod(release.file, 0o666)
    await until(() => shared(moment), 'it is shared once its file is free')
    assert.equal(finishedRows(moment.messages).length, 1)
    assert.ok(!moment.messages.some(message => message.type === 'staging'), 'and was never a download again')
    await moment.destroy()

    // Held all the time: it stays listed as it is, and the next start shares it.
    await chmod(release.file, 0o444)
    const held = await start()
    await until(() => finishedRows(held.messages)[0]?.away, 'it is listed and marked')
    await pause(500)
    assert.deepEqual(finishedRows(held.messages).map(row => row.away), ['held'], 'it keeps its row, which says why')
    assert.equal(held.worker.torrents.length, 0, 'and is not loaded')
    assert.ok(!held.messages.some(message => message.type === 'staging'))
    await held.destroy()
    await chmod(release.file, 0o666)
    const free = await start()
    await until(() => shared(free), 'with its file free it is shared again')

    // The same for the saved entry: what is to be remembered is written once the entry is free, not lost.
    await chmod(entry, 0o444)
    const pausing = free.send('pause', release.infoHash)
    await pause(300)
    await chmod(entry, 0o666)
    await pausing
    await until(async () => (await new Cache(dir).get(release.infoHash))?.paused, 'the pause is written down')
    await free.destroy()

    // And a saved entry that could not be read at first is not a deleted one.
    for (const list of ['seed_all', 'stage_all', 'complete_all']) {
      await mkdir(path.join(root, `held-${list}`))
      const made = makeWorker({ dir: path.join(root, `held-${list}`) })
      const { get } = made.worker.torrentCache
      await writeFile(path.join(root, `held-${list}`, release.name), release.content)
      const cache = await new Cache(dir).get(release.infoHash)
      await made.worker.torrentCache.set(release.infoHash, { info: { name: release.name, length: release.content.length, 'piece length': PIECE, pieces: Buffer.concat(cache.pieces.map(piece => Buffer.from(piece, 'hex'))) }, _bitfield: Buffer.from(cache._bitfield) })
      let first = true
      made.worker.torrentCache.get = function (key) {
        if (!first) return get.call(this, key)
        first = false
        return Promise.resolve(null)
      }
      await made.send(list, [release.infoHash])
      assert.equal(first, false)
      assert.deepEqual(untracked(made.messages), [], `${list}: it does not leave the lists`)
      // Readable a moment later, it is listed like any other.
      await until(() => list === 'stage_all' ? made.worker.torrents.length === 1 : list === 'seed_all' ? finishedRows(made.messages).length === 1 : made.messages.some(message => message.type === 'completedStats' && message.data.length === 1), `${list}: it is listed`)
      assert.ok(!made.messages.some(message => message.type === 'away'), `${list}: and is not away`)
      await made.destroy()
    }

    // Held for longer: kept for the next start, and the viewer is told what is the matter.
    const kept = makeWorker({ dir: path.join(root, 'held-long') })
    await kept.worker.torrentCache.set(release.infoHash, { any: 1 })
    const { state } = await readSavedEntry({ cacheFolder: kept.worker.torrentCache.cacheFolder, get: async () => null }, release.infoHash)
    assert.equal(state, 'gone', 'what can be read and is no torrent is gone')
    // A folder in its place cannot be read either (EISDIR), and says nothing about the entry.
    await mkdir(path.join(root, 'held-long', 'shiru-cache', 'e'.repeat(40)))
    await kept.send('stage_all', ['e'.repeat(40)])
    await until(() => kept.messages.some(message => message.type === 'info' && /another program is using its files/.test(String(message.data))), 'the viewer is told')
    assert.deepEqual(untracked(kept.messages), [])
    await kept.send('resume', 'e'.repeat(40))
    assert.ok(kept.messages.some(message => message.type === 'error' && /another program is using its files/.test(JSON.stringify(message.data))), 'also when it is to be resumed')
    await kept.destroy()
  },

  // App start with 30 finished downloads and a seeding limit of 2: exactly the two newest are loaded and announced. The other
  // 28 keep their row and their file and the tracker never hears of them. One of them plays at once when asked, and "Remove
  // from disk" on one deletes its file, without loading it.
  async 'limit-loads-only-newest' () {
    const dir = path.join(root, 'shelf-limit')
    const releases = await fabricateFinished(dir, 30, 'Limit')
    const hashes = releases.map(release => release.infoHash)
    const newest = hashes.slice(-2).sort()
    const first = makeWorker({ dir, seedingLimit: 2 })
    await first.send('seed_all', hashes)
    await until(() => summarySaved(dir, 30), 'the summary is saved')
    await first.destroy()

    const tracker = await startTracker()
    const { worker, send, messages, loaded, destroy } = makeWorker({ dir, seedingLimit: 2, trackers: [tracker.url] })
    await send('seed_all', hashes)
    await until(() => worker.torrents.filter(torrent => torrent.seeding).length >= 2, 'the two newest are loaded')
    await until(() => releases.slice(-2).every(release => tracker.events(release).length >= 2), 'both are announced as started and as completed')
    await pause(2_500)
    assert.deepEqual(worker.torrents.map(torrent => torrent.infoHash).sort(), newest, 'exactly the two newest are in the engine')
    assert.deepEqual([...tracker.heard.keys()].sort(), newest, 'the tracker hears of those two only')
    for (const release of releases.slice(-2)) assert.deepEqual([...tracker.events(release)].sort(), ['complete', 'start'], 'each announced twice, not three times')
    assert.equal(finishedRows(messages).length, 30, 'all 30 are listed')
    await until(() => String(finishedRows(messages).filter(row => !row.stopped).map(row => row.infoHash).sort()) === String(newest), 'the two newest as shared, the other 28 as not')
    for (const release of releases) assert.ok(existsSync(release.file), `${release.name} is on disk`)

    const asked = releases[3]
    assert.ok(!worker.torrents.some(torrent => torrent.infoHash === asked.infoHash), 'an older one is not loaded')
    await send('torrent', { id: asked.infoHash, hash: asked.infoHash })
    // "At once" without a clock: it is in the engine by the time the engine has handled the click, not waiting in a queue behind
    // anything. Measured against the clock (under 3 s to the file read back) this failed on a busy machine, 5 of 6 copies.
    assert.ok(worker.torrents.some(torrent => torrent.infoHash === asked.infoHash), 'asked for, it is taken into the engine at once')
    const playing = await loaded(asked)
    await send('current', { current: { infoHash: asked.infoHash, path: playing.files[0].path }, external: true })
    assert.ok(playing.current && playing.files[0].done, 'played, it is loaded with its file complete')
    assert.ok(Buffer.from(await playing.files[0].arrayBuffer()).equals(asked.content), 'and the file reads back')

    const removed = releases[5]
    await send('untrack', removed.infoHash)
    assert.ok(!existsSync(removed.file), '"Remove from disk" on one that is not loaded deletes its file')
    assert.ok(messages.some(message => message.type === 'untrack' && message.data === removed.infoHash), 'and it leaves the list')
    await until(() => !finishedRows(messages).some(row => row.infoHash === removed.infoHash), 'its row is gone')
    assert.ok(!tracker.heard.has(removed.infoHash), 'without ever being loaded')
    await destroy()
  },

  // Owner 2026-11-10: with a seeding limit, the downloads that keep sharing are the ones the fewest others share, not the newest.
  // Five finished downloads counted 1, 14, 0, 1 and never (oldest to newest), limit 2. A count stands in for a tracker's answer:
  // it is written where the engine keeps it and handed to the same call the tracker's answer makes. The clock of the two rules
  // against flipping is this scenario's own, and every choice is read from the engine, so nothing here waits a fixed time.
  async 'limit-shares-rarest' () {
    const dir = path.join(root, 'shelf-rarest')
    const releases = await fabricateFinished(dir, 5, 'Rare')
    const [a, b, c, d, e] = releases
    const hashes = releases.map(release => release.infoHash)
    const newestFirst = [...hashes].reverse()
    const first = makeWorker({ dir })
    await first.send('seed_all', hashes)
    await until(() => summarySaved(dir, 5), 'the summary is saved')
    await first.destroy()
    // The counts of an earlier run: 1, 14, 0, 1, and the newest never counted.
    const summaryFile = path.join(dir, 'shiru-cache', 'finished.json')
    const summary = JSON.parse(await readFile(summaryFile, 'utf8'))
    let clock = Date.now()
    for (const [release, others] of [[a, 1], [b, 14], [c, 0], [d, 1]]) Object.assign(summary[release.infoHash], { seeders: others, seedersAt: clock })
    await writeFile(summaryFile, JSON.stringify(summary))

    const { worker, send, messages, destroy } = makeWorker({ dir, seedingLimit: 2 })
    const shelf = worker.finished
    shelf.now = () => clock
    const sharing = () => worker.torrents.filter(torrent => torrent.seeding && !torrent.destroyed).map(torrent => torrent.infoHash).sort()
    const chosen = () => [...shelf.shared].sort()
    const names = chosenHashes => chosenHashes.map(hash => releases.find(release => release.infoHash === hash).name.slice(7, 9)).join(' ')
    const pair = (x, y) => [x.infoHash, y.infoHash].sort()
    await send('seed_all', hashes)
    await until(() => String(sharing()) === String(pair(c, d)), 'the one nobody else shares and the newer of the two that one other shares are loaded').catch(error => {
      throw new Error(`${error.message} (chosen: ${names(chosen())}; in the engine: ${names(sharing())})`)
    })
    assert.deepEqual(finishedRows(messages).map(row => row.infoHash), newestFirst, 'the rows are listed the newest first, as before')
    const notShared = () => finishedRows(messages).filter(row => row.stopped).map(row => row.infoHash).sort()
    await until(() => String(notShared()) === String([a, b, e].map(release => release.infoHash).sort()), 'the other three read as not shared')
    assert.ok(finishedRows(messages).filter(row => row.stopped).every(row => row.stoppedByLimit === true), 'because of the limit')

    // A tracker's answer about a download that is sharing: `others` besides this app.
    const counted = (release, others) => {
      const torrent = worker.torrents.find(entry => entry.infoHash === release.infoHash)
      torrent.trackerUrl = 'stand-in'
      torrent.seeders = others + 1
      shelf.noteSeeders(torrent)
    }
    const choiceMade = async () => { await until(() => !shelf.rebalanceTimer, 'the choice is re-made') }
    // The same answer, the way the engine receives one: from the tracker client it bound to the download (bindTracker). A stand-in
    // client, since a real tracker on this machine would count only this app.
    const trackerSays = (release, others) => {
      const client = new EventEmitter()
      worker.bindTracker({ infoHash: release.infoHash, destroyed: false, seeding: true, done: true, wires: [], discovery: { tracker: client }, on () {} })
      client.emit('update', { announce: 'stand-in', complete: others + 1, incomplete: 0 })
    }
    // One more shares it (1 -> 2): the other download with 1 is rarer by one only. No swap.
    counted(d, 2)
    assert.ok(shelf.rebalanceTimer, 'a changed count re-makes the choice')
    await choiceMade()
    assert.deepEqual(chosen(), pair(c, d), 'a difference of one changes nothing')
    // Now many share it (2 -> 14), a moment later: the choice was just re-made for a count, so not yet again.
    clock += 60_000
    counted(d, 14)
    assert.equal(shelf.rebalanceTimer, null, 'a count alone re-makes the choice at most once in ten minutes')
    assert.deepEqual(chosen(), pair(c, d))
    // Ten minutes on, the next answer: the download one other shares takes the place of the one fourteen share.
    clock += 10 * 60_000
    trackerSays(d, 15)
    await choiceMade()
    assert.deepEqual(chosen(), pair(c, a), `the rarer download takes the place (chosen: ${names(chosen())})`)
    await until(() => String(sharing()) === String(pair(c, a)), 'it is loaded and the other leaves the engine')
    await until(() => String(notShared()) === String([b, d, e].map(release => release.infoHash).sort()), 'and the rows say so')
    for (const message of messages.filter(message => message.type === 'activity' && message.data.seeding.length === 5)) {
      assert.deepEqual(message.data.seeding.map(row => row.infoHash), newestFirst, 'no row moved: each changed where it is')
    }
    // The never-counted one counts as rare: it goes before the one fourteen share. With a third place it is the one that joins.
    await send('updateSettings', { ...worker.settings, seedingLimit: 3 })
    await until(() => String(sharing()) === String([c, a, e].map(release => release.infoHash).sort()), 'with a third place, the never-counted one joins before the well-shared ones')
    // No limit: all five share.
    await send('updateSettings', { ...worker.settings, seedingLimit: 0 })
    await until(() => sharing().length === 5, 'the limit taken away, all five are shared')
    assert.ok(finishedRows(messages).length === 5)
    await until(() => finishedRows(messages).every(row => !row.stopped), 'and none reads as not shared')
    // A limit never deletes anything.
    for (const release of releases) assert.ok((await readFile(release.file)).equals(release.content), `${release.name} is on disk, untouched`)
    assert.ok(!messages.some(message => message.type === 'untrack'), 'nothing left the list')
    await destroy()
  },

  // A download past the seeding limit is loaded when something is asked of it: queuing another episode of its pack downloads
  // that episode; paused and resumed while unloaded, it is shared again and the other one makes room.
  async 'unloaded-download-on-demand' () {
    const dir = path.join(root, 'shelf-demand')
    const pack = await seedPack('Pack Fourteen')
    const single = await seedSingle('Solo Seven - 01')
    const { stage, send, messages, worker, destroy } = makeWorker({ dir, seedingLimit: 1 })
    const inEngine = release => worker.torrents.some(torrent => torrent.infoHash === release.infoHash && !torrent.destroyed)
    const first = await stage(pack, { episodes: [1] })
    connect(first)
    await until(() => first.files[0].done, 'the first episode of the pack downloads')
    await until(() => listed(messages, 'seeding', pack), 'the pack is listed as finished')
    const newer = await stage(single)
    connect(newer)
    await until(() => newer.done, 'a newer download finishes')
    await until(() => !inEngine(pack), 'with a limit of 1 the older download leaves the engine')
    await until(() => listed(messages, 'seeding', pack)?.stopped === true, 'and keeps its row')

    const again = await stage(pack, { episodes: [2] })
    connect(again)
    await until(() => again.files[1].done, 'queuing another episode of it loads it and downloads that episode')
    // Read at once: finished again, the pack leaves the engine (its file list goes with it) while the disk is being read below
    // (seen once under full load, 2026-11-11: `again.files[2]` was gone by the next line).
    const firstDone = again.files[0].done
    const thirdUntouched = untouched(again.files[2])
    assert.ok(firstDone && await onDisk(dir, pack, 'Pack Fourteen - 01.mkv'), 'the first episode is still there')
    assert.ok(thirdUntouched, 'and the third was not downloaded')
    await until(() => !inEngine(pack), 'finished again, it leaves the engine again')

    await send('pause', pack.infoHash)
    assert.equal(listed(messages, 'seeding', pack)?.paused, true, 'paused while unloaded, its row says so')
    await send('resume', pack.infoHash)
    await until(() => worker.torrents.some(torrent => torrent.infoHash === pack.infoHash && torrent.seeding), 'resumed, it is loaded and shared')
    await until(() => !inEngine(single), 'and with a limit of 1 the other one makes room')
    assert.ok((await readFile(path.join(dir, `${single.name}.mkv`))).equals(single.content), 'keeping its file')
    await destroy()
  },

  // A download announces itself once per tracker: "started" when it is added, "completed" when it finishes. A second tracker
  // client of ours used to send every announce twice.
  async 'one-tracker-client' () {
    const dir = path.join(root, 'one-client')
    const single = await seedSingle('Solo Nine - 01')
    const tracker = await startTracker()
    const { stage, destroy } = makeWorker({ dir, trackers: [tracker.url] })
    const torrent = await stage(single)
    connect(torrent)
    await until(() => torrent.done, 'the download finishes')
    await until(() => tracker.events(single).includes('complete'), 'the tracker hears it finished')
    await pause(1_000)
    assert.deepEqual(tracker.events(single), ['start', 'complete'], 'one "started" and one "completed"')
    await destroy()
  },

  // Ten downloads finishing together make a few list reports, not one each.
  async 'one-report-per-burst' () {
    const dir = path.join(root, 'burst')
    const releases = await fabricateFinished(dir, 10, 'Burst')
    const { worker, send, messages, destroy } = makeWorker({ dir })
    const before = messages.filter(message => message.type === 'activity').length
    const started = Date.now()
    // Restored as downloads, all at once: each is found complete on disk.
    await send('stage_all', releases.map(release => release.infoHash))
    await until(() => worker.torrents.length === 10 && worker.torrents.every(torrent => torrent.seeding), 'all ten are found complete')
    const took = Date.now() - started
    const reports = messages.filter(message => message.type === 'activity').length - before
    // One report per 150 ms of the burst at most, however long this machine takes over the ten.
    assert.ok(reports <= Math.floor(took / 150) + 3, `${reports} list reports for ten downloads finishing within ${took} ms`)
    await until(() => finishedRows(messages).length === 10, 'and the list ends up with all ten')
    await destroy()
  },

  // A paused download stops announcing itself: the tracker is told it stopped, and told again when it is resumed.
  async 'paused-stops-announcing' () {
    const dir = path.join(root, 'pause-announce')
    const single = await seedSingle('Solo Eight - 01')
    const tracker = await startTracker()
    const { stage, send, destroy } = makeWorker({ dir, trackers: [tracker.url] })
    const torrent = await stage(single)
    connect(torrent)
    await until(() => torrent.done, 'the download finishes')
    await until(() => tracker.events(single).includes('complete'), 'the tracker hears it finished')
    await send('pause', single.infoHash)
    await until(() => tracker.events(single).includes('stop'), 'paused, the tracker is told it stopped')
    await send('resume', single.infoHash)
    await until(() => tracker.events(single).filter(event => event === 'start').length === 2, 'resumed, it announces itself again')
    await destroy()

    // Paused for longer than the tracker's interval (walk 2026-11-10: the tracker's answer to the stop named its interval, the
    // regular announce started again from it, and a paused download announced itself every interval as if it were sharing).
    const often = await startTracker({ interval: 1_000 })
    const other = await seedSingle('Solo Eight B - 01')
    const second = makeWorker({ dir: path.join(root, 'pause-announce-interval'), trackers: [often.url] })
    const again = await second.stage(other)
    connect(again)
    await until(() => again.done, 'the second download finishes')
    await until(() => often.events(other).includes('update'), 'while it shares it announces itself at the tracker\'s interval')
    await second.send('pause', other.infoHash)
    await until(() => often.events(other).includes('stop'), 'paused, the tracker is told it stopped')
    await pause(3_500)
    const afterStop = often.events(other).slice(often.events(other).lastIndexOf('stop') + 1)
    assert.deepEqual(afterStop, [], 'paused for three intervals, it announces nothing more')
    await second.send('resume', other.infoHash)
    await until(() => often.events(other).filter(event => event === 'start').length === 2, 'resumed, it announces itself again')
    await until(() => often.events(other).slice(often.events(other).lastIndexOf('start') + 1).includes('update'), 'and at the tracker\'s interval again')
    await second.destroy()
  },

  // A piece counts toward a download's progress from its last byte, and is held a moment later, once it is checked and
  // written. The regular save looked at progress alone, so a save that fell between the two was the last one while paused:
  // the piece was held, was not in the saved entry, and was fetched again after a restart (walk 2026-11-10, Sintel: 21 pieces
  // held, 20 in the saved entry 7 s into the pause, 20 after the restart).
  async 'paused-saves-every-piece' () {
    const dir = path.join(root, 'pause-saves')
    const single = await seedSingle('Solo Nine - 01')
    const { stage, send, destroy } = makeWorker({ dir })
    const torrent = await stage(single)
    const held = () => { let n = 0; for (let i = 0; i < torrent.pieces.length; i++) if (torrent.bitfield.get(i)) n++; return n }
    // A piece waits here between "received" and "written" until it is let through.
    const waiting = []
    const put = torrent.store.put.bind(torrent.store)
    let hold = true
    torrent.store.put = (index, buf, cb) => { if (hold) waiting.push(() => put(index, buf, cb)); else put(index, buf, cb) }
    connect(torrent)
    // (The engine asks for the next piece once this one is written, so one piece waits and the rest have not come.)
    await until(() => waiting.length === 1, 'a piece arrives')
    await send('pause', single.infoHash)
    // A regular save (every 5 s) passes: progress counts the received pieces, the entry holds none of them yet.
    await pause(6_000)
    assert.equal(held(), 0, 'nothing is held while the piece waits to be written')
    // It is written now. The download is paused and far from finished (finishing saves by itself).
    hold = false
    for (const write of waiting.splice(0)) write()
    await until(() => held() === 1, 'the piece is checked and written')
    await pause(6_000)
    assert.equal(held(), 1, 'paused, nothing more arrives')
    const savedPieces = async () => {
      const entry = bencode.decode(await readFile(path.join(dir, 'shiru-cache', single.infoHash)))
      let saved = 0
      for (const byte of entry._bitfield) for (let bits = byte; bits; bits >>= 1) saved += bits & 1
      return saved
    }
    // The regular save comes every 5 s; on a busy machine it may not have come within the 6 s above. An entry caught half
    // written reads as not there yet.
    await until(async () => await savedPieces().catch(() => -1) === 1, 'paused, the piece it holds is in its saved entry at the next regular save')
    await destroy()
  },

  // Finding 3: a paused download stays loaded and in its list, fetches nothing, is still paused after a restart, and resumes
  // where it is.
  async 'pause-in-place' () {
    const dir = path.join(root, 'pause')
    const pack = await seedPack('Pack Eight')
    const first = makeWorker({ dir })
    const torrent = await first.stage(pack, { episodes: [1] })
    await first.send('pause', pack.infoHash)
    assert.ok(first.worker.torrents.includes(torrent) && !torrent.destroyed, 'a paused download stays loaded')
    assert.equal(listed(first.messages, 'staging', pack)?.paused, true, 'and the app is told at once that it is paused, in the downloading list')
    assert.ok(!listedFinished(first.messages, pack), 'it did not move to the finished list')
    connect(torrent)
    await pause(1_000)
    assert.equal(torrent.downloaded, 0, 'nothing is fetched while it is paused')
    await first.destroy()

    const second = makeWorker({ dir })
    await second.send('stage_all', [pack.infoHash])
    const again = await second.loaded(pack)
    connect(again)
    await until(() => listed(second.messages, 'staging', pack)?.paused === true, 'after a restart it is listed as paused')
    assert.equal(again.downloaded, 0, 'and still fetches nothing')
    await second.send('resume', pack.infoHash)
    assert.equal(listed(second.messages, 'staging', pack)?.paused, false, 'resumed, the app is told at once')
    connect(again)
    await until(() => again.files[0].done, 'and it downloads what it was queued for')
    await second.destroy()
  },

  // Walk in the app, 2026-11-10: a peer that connects to a paused download is turned away, and the worker throws nothing. Other
  // clients open the connection encrypted, as this seeder does by default; WebTorrent destroyed such a peer and then finished its
  // encrypted handshake on it, which threw in the worker for every attempt ("Cannot read properties of null (reading 'private')").
  async 'paused-turns-peers-away' () {
    const dir = path.join(root, 'paused-peers')
    const pack = await seedPack('Pack Twelve')
    const { stage, send, messages, worker, destroy } = makeWorker({ dir })
    const torrent = await stage(pack, { episodes: [1] })
    await send('pause', pack.infoHash)
    const thrown = []
    const onThrown = error => thrown.push(error)
    process.prependListener('uncaughtException', onThrown)
    try {
      const seed = seeder.torrents.find(candidate => candidate.infoHash === pack.infoHash)
      await until(() => worker.torrentPort, 'the worker listens for peers')
      for (let attempt = 0; attempt < 3; attempt++) {
        seed.addPeer(`127.0.0.1:${worker.torrentPort}`)
        await pause(700)
      }
      assert.deepEqual(thrown.map(error => error?.message), [], 'a peer turned away from a paused download throws nothing in the worker')
      assert.ok(!messages.some(message => message.type === 'error'), 'and the viewer is shown no error')
      assert.equal(torrent.downloaded, 0, 'nothing is fetched while it is paused')
      assert.equal(torrent.wires.length, 0, 'and no connection stays open')
      await send('resume', pack.infoHash)
      seed.addPeer(`127.0.0.1:${worker.torrentPort}`)
      await until(() => torrent.files[0].done, 'resumed, the same peer is let in and the episode downloads')
      assert.deepEqual(thrown.map(error => error?.message), [], 'and still nothing was thrown')
    } finally {
      process.removeListener('uncaughtException', onThrown)
    }
    await destroy()
  },

  // Finding 3: a pack taken for one episode is finished when that episode is. It is listed as finished (100%), the download
  // waiting behind it by priority starts, and after a restart it is still listed as complete.
  async 'pack-episode-shows-done' () {
    const dir = path.join(root, 'pack-done')
    const pack = await seedPack('Pack Nine')
    const single = await seedSingle('Solo Six - 01')
    const first = makeWorker({ dir })
    const torrent = await first.stage(pack, { episodes: [2] })
    await first.send('set_priority', { hash: pack.infoHash, priority: 'high' })
    const behind = await first.stage(single)
    connect(behind)
    await pause(1_000)
    assert.equal(behind.downloaded, 0, 'a normal-priority download waits behind a high-priority one')
    connect(torrent)
    await until(() => torrent.files[1].done, 'the wanted episode of the pack finishes')
    await until(() => listed(first.messages, 'seeding', pack)?.progress === 1, 'the pack is listed as finished at 100%')
    assert.ok(!listed(first.messages, 'staging', pack), 'and no longer as downloading')
    assert.ok(torrent.progress < 0.5, 'though most of the pack was never fetched')
    connect(behind)
    await until(() => behind.done, 'the download that waited behind it starts and finishes')
    await first.destroy()

    const second = makeWorker({ dir })
    await second.send('complete_all', [pack.infoHash])
    const entry = second.messages.find(message => message.type === 'completedStats')?.data.find(item => item.infoHash === pack.infoHash)
    assert.ok(entry && !entry.incomplete && entry.progress === 1, `after a restart the finished list shows it complete (${JSON.stringify(entry)})`)
    await second.destroy()

    // Stopped from seeding, it moves to the finished list as complete, not as an unfinished download.
    const third = makeWorker({ dir: path.join(root, 'pack-done-stopped') })
    const again = await third.stage(pack, { episodes: [2] })
    connect(again)
    await until(() => again.files[1].done, 'the wanted episode finishes')
    await third.send('complete', pack.infoHash)
    await until(() => listedFinished(third.messages, pack), 'the pack moves to the finished list')
    const moved = third.messages.find(message => message.type === 'completed' && message.data.infoHash === pack.infoHash).data
    assert.ok(!moved.incomplete && moved.progress === 1, 'as complete')
    await third.destroy()
  },

  // A not-wanted neighbour of a played episode holds only the few bytes of the piece the two share, and takes about that much
  // room on disk: not its whole length (2026-11-10 walk: 9,474,102 bytes on disk for 5,879 bytes held).
  async 'neighbour-file-stays-small' () {
    const dir = path.join(root, 'neighbour')
    const pack = await seedPack('Pack Fifteen')
    const { play, stage, destroy } = makeWorker({ dir })
    const torrent = await play(pack, { episodes: [3] }, 2)
    connect(torrent)
    await until(() => torrent.files[2].done, 'the watched episode finishes')
    await pause(500)
    assert.ok(await onDisk(dir, pack, 'Pack Fifteen - 03.mkv'), 'the watched episode is on disk byte for byte')
    const shared = torrent.files[2].offset % PIECE
    const neighbour = path.join(dir, pack.name, 'Pack Fifteen - 02.mkv')
    assert.ok(shared > 0 && (await readFile(neighbour)).subarray(-shared).equals(pack.content['Pack Fifteen - 02.mkv'].subarray(-shared)), 'the episode before it holds the end of the piece they share')
    // What a file takes on disk: `blocks` counts 512-byte units really allocated (on Windows the same figure Explorer shows as
    // "Size on disk"). A file system keeps a file with gaps in units of up to 64 KiB.
    const UNIT = 64 * 1024
    for (const index of [0, 1]) {
      const file = torrent.files[index]
      assert.ok(untouched(file), `episode ${index + 1} was not wanted`)
      const info = await stat(path.join(dir, file.path)).catch(() => null)
      if (!info) continue
      let held = 0
      for (let piece = file._startPiece; piece <= file._endPiece; piece++) if (torrent.bitfield.get(piece)) held++
      const allocated = info.blocks * 512
      assert.ok(allocated <= (held + 1) * UNIT, `episode ${index + 1} holds ${file.downloaded} bytes in ${held} piece(s) and takes ${allocated} bytes on disk (its length is ${file.length})`)
    }
    // Wanted later, the same file fills up and is whole.
    await stage(pack, { episodes: [2] })
    connect(torrent)
    await until(() => torrent.files[1].done, 'the episode before it finishes once it is queued')
    await pause(500)
    assert.ok(await onDisk(dir, pack, 'Pack Fifteen - 02.mkv') && await onDisk(dir, pack, 'Pack Fifteen - 03.mkv'), 'both are on disk byte for byte')
    await destroy()
  },

  // Persist Files off: a release that was only played is deleted once the viewer moves on, and so are the folders it leaves empty.
  // By the rules of "Remove from disk": only the release's own files, no link followed, a folder holding anything else stays, the
  // download folder stays.
  async 'played-only-release-leaves-nothing' () {
    const dir = path.join(root, 'played-only')
    const outside = path.join(root, 'played-only-outside')
    const nested = n => [`Season 1/Pack ${n} - 01.mkv`, `Season 1/Pack ${n} - 02.mkv`, `Extras/Pack ${n} - NCOP.mkv`]
    const shared = await seedPack('Pack Sixteen', nested('Sixteen'))
    const clean = await seedPack('Pack Seventeen', nested('Seventeen'))
    // A torrent lists its files by path, so the first episode is not the first file.
    const episode = release => release.paths.findIndex(file => file.endsWith('- 01.mkv'))
    const { play, send, worker, destroy } = makeWorker({ dir, persist: false })
    const first = await play(shared, { episodes: [1] }, episode(shared))
    connect(first)
    await until(() => first.files[episode(shared)].done, 'the first episode plays to its end')
    await pause(300)
    assert.ok(await onDisk(dir, shared, 'Season 1/Pack Sixteen - 01.mkv'), 'it was written into its folder')
    // The viewer's own files: one inside the release's folder, one beside it, and one behind a link that stands where a subfolder would.
    await writeFile(path.join(dir, 'Pack Sixteen', 'notes.txt'), 'mine')
    await writeFile(path.join(dir, 'other.txt'), 'mine')
    await mkdir(outside)
    await writeFile(path.join(outside, 'Pack Sixteen - NCOP.mkv'), 'mine')
    const extras = path.join(dir, 'Pack Sixteen', 'Extras')
    assert.equal(path.dirname(path.dirname(extras)), dir)
    await rm(extras, { recursive: true, force: true })
    await symlink(outside, extras, 'junction')

    // Playing the next release retires the first.
    const second = await play(clean, { episodes: [1] }, episode(clean))
    await until(() => !worker.torrents.includes(first), 'the first release leaves the engine')
    await until(() => !existsSync(path.join(dir, 'Pack Sixteen', 'Season 1', 'Pack Sixteen - 01.mkv')), 'its played episode is deleted')
    await until(() => !existsSync(path.join(dir, 'Pack Sixteen', 'Season 1')), 'the folder the episodes left empty is gone')
    await pause(500)
    assert.equal(await readFile(path.join(outside, 'Pack Sixteen - NCOP.mkv'), 'utf8').catch(() => 'deleted'), 'mine', 'a link is not followed')
    assert.ok((await lstat(extras)).isSymbolicLink(), 'and the link itself stays')
    assert.equal(await readFile(path.join(dir, 'Pack Sixteen', 'notes.txt'), 'utf8'), 'mine', 'a file of the viewer in the same folder stays')
    assert.ok(!existsSync(path.join(dir, 'Pack Sixteen', 'Season 1')), 'the folder the episodes left empty is gone')

    // Closing the player retires the one being watched.
    connect(second)
    await until(() => second.files[episode(clean)].done, 'the second release plays to its end')
    await send('unload')
    assert.ok(!worker.torrents.includes(second), 'the second release leaves the engine')
    assert.ok(!existsSync(path.join(dir, 'Pack Seventeen')), 'with nothing else in them, all its folders are gone')
    assert.equal(await readFile(path.join(dir, 'other.txt'), 'utf8'), 'mine', 'a file beside the releases stays')
    assert.ok(existsSync(dir), 'the download folder stays')
    await destroy()
  },

  // After a restart a download asks the release's own trackers again, beside the list from Settings (before, only that list: a
  // release from a tracker of its own had nobody to ask). A tracker taken out of Settings since is not asked again.
  async 'restart-asks-release-trackers' () {
    const dir = path.join(root, 'own-trackers')
    const own = await startTracker()
    const kept = await startTracker()
    const removed = await startTracker()
    const single = await seedSingle('Solo Ten - 01', [own.url])
    const first = makeWorker({ dir, trackers: [kept.url, removed.url] })
    await first.stage(single)
    await until(() => [own, kept, removed].every(tracker => tracker.events(single).includes('start')), 'the tracker of the release and both from Settings hear the new download')
    await first.destroy()
    const before = new Map([own, kept, removed].map(tracker => [tracker, tracker.events(single).length]))
    const startedAgain = tracker => tracker.events(single).slice(before.get(tracker)).includes('start')

    const second = makeWorker({ dir, trackers: [kept.url] })
    await second.send('stage_all', [single.infoHash])
    await second.loaded(single)
    await until(() => startedAgain(kept), 'after the restart the tracker from Settings hears the download again')
    await until(() => startedAgain(own), 'and so does the tracker of the release')
    await pause(1_000)
    assert.ok(!startedAgain(removed), 'a tracker taken out of Settings is not asked again')
    await second.destroy()
  },

  // A WebRTC peer dropped before its connection answered made WebTorrent throw while cleaning up after it; nothing was wrong
  // with the download, and the viewer still got "Torrent Error: Cannot read properties of null (reading 'removeListener')".
  // The cause is guarded in patches/webtorrent@3.0.21.patch (scripts/webtorrent-patch-selftest.mjs); the message is no toast.
  async 'dropped-peer-error-is-not-shown' () {
    const { worker, messages, destroy } = makeWorker({ dir: path.join(root, 'dropped-peer') })
    const shown = () => messages.filter(message => message.type === 'error').map(message => message.data)
    worker.dispatchError(new TypeError("Cannot read properties of null (reading 'removeListener')"))
    await pause(100)
    assert.deepEqual(shown(), [], 'the clean-up error of a dropped peer is not shown to the viewer')
    worker.dispatchError(new Error('The disk is full'))
    await pause(100)
    assert.deepEqual(shown(), ['The disk is full'], 'any other error still is')
    await destroy()
  },

  // A private release (its own flag says so) is announced to its own trackers only, never to the list from Settings: that would
  // hand its hash to public trackers. At add, after a restart, and for an entry an older version saved with both lists in it.
  async 'private-release-own-trackers-only' () {
    const dir = path.join(root, 'private')
    const own = await startTracker()
    const fromSettings = await startTracker()
    const secret = await seedSingle('Solo Eleven - 01', [own.url], { private: true })
    const open = await seedSingle('Solo Twelve - 01')
    const first = makeWorker({ dir, trackers: [fromSettings.url] })
    const torrent = await first.stage(secret)
    await first.stage(open)
    await until(() => own.events(secret).includes('start'), 'the tracker of the private release hears of it')
    await until(() => fromSettings.events(open).includes('start'), 'the tracker from Settings hears of the other release')
    await pause(1_000)
    assert.equal(torrent.private, true, 'the release says it is private')
    assert.deepEqual(fromSettings.events(secret), [], 'the tracker from Settings never hears of a private release')
    assert.deepEqual(torrent.announce, [own.url], 'it asks its own tracker only')
    await first.destroy()

    const second = makeWorker({ dir, trackers: [fromSettings.url] })
    let heard = own.events(secret).length
    await second.send('stage_all', [secret.infoHash])
    await second.loaded(secret)
    await until(() => own.events(secret).slice(heard).includes('start'), 'after a restart its own tracker hears of it again')
    await pause(1_000)
    assert.deepEqual(fromSettings.events(secret), [], 'and the tracker from Settings still does not')
    await second.destroy()

    // An entry as older versions saved it: the Settings list of that day mixed into the release's own.
    const saved = path.join(dir, 'shiru-cache', secret.infoHash)
    const entry = bencode.decode(await readFile(saved))
    entry['announce-list'] = [own.url, fromSettings.url].map(url => [Buffer.from(url)])
    await writeFile(saved, bencode.encode(entry))
    const third = makeWorker({ dir, trackers: [fromSettings.url] })
    heard = own.events(secret).length
    await third.send('stage_all', [secret.infoHash])
    await third.loaded(secret)
    await until(() => own.events(secret).slice(heard).includes('start'), 'loaded from an older entry, its own tracker hears of it')
    await pause(1_000)
    assert.deepEqual(fromSettings.events(secret), [], 'and the tracker from Settings does not')
    await third.destroy()
  },

  // Queueing a release that was only played, with no episode named, selects nothing more. The viewer is told what is so, not
  // "This torrent is already queued and downloading in the background..." (nothing of it was).
  async 'queueing-a-played-release-says-what-is-so' () {
    const OLD = 'already queued and downloading'
    const said = messages => messages.filter(message => message.type === 'info').map(message => String(message.data))
    const pack = await seedPack('Pack Eighteen')
    const kept = makeWorker({ dir: path.join(root, 'played-queued') })
    const torrent = await kept.play(pack, { episodes: [3] }, 2)
    connect(torrent)
    await until(() => torrent.files[2].done, 'the watched episode finishes')
    await kept.stage(pack)
    await pause(300)
    assert.deepEqual([...torrent._wantedFileIndexes], [2], 'nothing more is selected')
    assert.ok(!said(kept.messages).some(text => text.includes(OLD)), `the played release is not called queued and downloading (${JSON.stringify(said(kept.messages))})`)
    assert.ok(said(kept.messages).some(text => text.includes('what you played from it is kept')), 'the viewer is told it is kept with what was played')
    // Queued for an episode it is a download, and queued once more the old words are true.
    await kept.stage(pack, { episodes: [1] })
    await kept.stage(pack, { episodes: [1] })
    await pause(300)
    assert.ok(said(kept.messages).some(text => text.includes(OLD)), 'a release that is queued is still said to be')
    await kept.destroy()

    // Persist Files off: it is not kept, and that is what is said.
    const single = await seedSingle('Solo Thirteen - 01')
    const passing = makeWorker({ dir: path.join(root, 'played-queued-off'), persist: false })
    const played = await passing.play(single, { episodes: [1] }, 0)
    connect(played)
    await until(() => played.files[0].done, 'the played release finishes')
    await passing.stage(single)
    await pause(300)
    assert.ok(!said(passing.messages).some(text => text.includes(OLD)), 'with Persist Files off it is not called queued either')
    assert.ok(said(passing.messages).some(text => text.includes('is not kept')), 'the viewer is told it is not kept')
    await passing.destroy()
  },

  // Audit row A18 (measured 2026-11-12): a downloaded episode's file got no "finished" event after a restart, so the engine never
  // said again that it is that episode: the episode lost its mark at every start, and handing the same release over again did not
  // bring it back. Now the engine reads the file and compares it with the release's own piece hashes (client/lib/diskProof.js):
  // asked by the app at start for a download it holds, and by itself when a release is handed over whose proven file is whole.
  // From TorBox a release is downloaded once at a time, whatever is asked for meanwhile: the same again, another episode, or the release
  // anew right after it was removed. The list shows what is going on, and nothing of it goes to the torrent engine.
  async 'torbox-one-release-at-a-time' () {
    const { release, asked, makeBoxed, pace } = await torboxRelease('Boxed')
    const one = await makeBoxed('boxed-one')
    await Promise.all([one.send({ episodes: [1] }), one.send({ episodes: [1] }), pause(10).then(() => one.send({ episodes: [2] }))])
    await until(() => one.listed(), 'the first episode is on the list')
    await until(async () => await one.isThere(1), 'the first episode is there')
    await until(() => one.listed(), 'the second one is on the list')
    await until(async () => await one.isThere(2) && !one.worker._torboxStages.size, 'and there after it')
    assert.deepEqual([asked.filter(id => id === 0).length, asked.filter(id => id === 1).length, asked.includes(2), one.worker.torrents.length], [1, 1, false, 0], 'each once, no other, nothing by torrent')
    await one.destroy()

    // Removed while it loads and asked for again at once: the end of the first takes nothing from the second.
    pace.ms = SLOW_MS
    const again = await makeBoxed('boxed-again')
    await again.send({ episodes: [1] })
    await until(() => again.listed()?.downloaded > 0, 'it loads')
    await again.send({ episodes: [2] }) // waits behind it, and goes with it
    await again.worker.handleMessage({ data: { type: 'untrack', data: release.infoHash } })
    assert.equal(again.listed(), undefined)
    pace.ms = 40
    await again.send({ episodes: [3] })
    const second = again.worker._torboxStages.get(release.infoHash)
    assert.ok(second)
    await until(async () => { assert.ok(again.worker._torboxStages.get(release.infoHash) === second || await again.isThere(3), 'it stays on the list for as long as it loads'); return await again.isThere(3) }, 'the third episode is there')
    await until(() => !again.worker._torboxStages.size, 'and off the list')
    assert.deepEqual([await again.isThere(1), await again.isThere(2)], [false, false])

    // Removed before TorBox has answered: it does not begin.
    const before = asked.length
    const stage = again.send({ episodes: [1] })
    await until(() => again.worker._torboxStages.size, 'its place is taken at once')
    await again.worker.handleMessage({ data: { type: 'untrack', data: release.infoHash } })
    await stage
    await pause(200)
    assert.deepEqual([asked.length, again.worker._torboxStages.size, again.worker.torrents.length], [before, 0, 0])
    await again.destroy()
  },

  // What came from TorBox has no torrent and no saved entry: after a restart it was off the list, and "Delete the file" deleted nothing
  // and said nothing.
  async 'torbox-is-kept' () {
    const { release, makeBoxed, pace } = await torboxRelease('Kept')
    const sizes = release.paths.map(name => release.content[path.basename(name)].length)
    const completed = made => made.messages.filter(message => message.type === 'completed').at(-1)?.data
    const untracked = made => made.messages.filter(message => message.type === 'untrack').map(message => message.data)
    const errors = made => made.messages.filter(message => message.type === 'error').map(message => String(message.data?.message || message.data))
    const listOf = dir => JSON.parse(readFileSync(path.join(`${dir}-data`, 'shiru-cache', 'torbox.json'), 'utf8'))
    const parts = dir => readdirSync(dir, { recursive: true }).filter(name => name.includes('.shiru-tb.'))
    const quiet = made => until(() => !made.worker._torboxStages.size, 'nothing is on the way')

    const one = await makeBoxed('kept')
    await one.send({ episodes: [1] })
    await until(() => completed(one)?.size === sizes[0], 'the first episode is finished')
    await one.send({ episodes: [2] })
    await until(() => completed(one)?.size === sizes[0] + sizes[1], 'with the second one the row is of both')
    await quiet(one)
    await one.destroy()
    assert.deepEqual(listOf(one.dir).unfinished, [])

    // Whichever list the app remembers it in, it is there after a restart.
    for (const list of ['complete_all', 'stage_all', 'seed_all']) {
      const again = await makeBoxed('kept')
      await again.worker.handleMessage({ data: { type: list, data: [release.infoHash] } })
      const rows = again.messages.filter(message => message.type === 'completedStats').at(-1)?.data || [completed(again)]
      assert.deepEqual(rows.map(row => [row.infoHash, row.name, row.size, row.progress, row.incomplete]), [[release.infoHash, 'Kept', sizes[0] + sizes[1], 1, false]], list)
      assert.deepEqual(untracked(again), [], list)
      await again.destroy()
    }

    // Asked to go on with it, the engine has no torrent for that: the row stays. A rescan finds it too, and an episode that is gone is said to be.
    const rescan = await makeBoxed('kept')
    await rescan.worker.handleMessage({ data: { type: 'resume', data: release.infoHash } })
    assert.equal(completed(rescan)?.incomplete, false)
    rescan.worker.completed = []
    await rm(path.join(rescan.dir, release.paths[1]))
    await rescan.worker.handleMessage({ data: { type: 'rescan' } })
    assert.deepEqual([completed(rescan).incomplete, completed(rescan).missing_pieces, rescan.worker.torrents.length, untracked(rescan)], [true, true, 0, []])

    // "Delete the file" deletes what came, and nothing else that is there.
    const other = path.join(rescan.dir, path.dirname(release.paths[0]), 'mine.txt')
    await writeFile(other, 'mine')
    await rescan.worker.handleMessage({ data: { type: 'untrack', data: release.infoHash } })
    assert.deepEqual([await rescan.isThere(1), existsSync(other), errors(rescan), listOf(rescan.dir).releases], [false, true, [], {}])
    await rescan.destroy()

    // Taken off the list without deleting, the files stay. Deleted by hand, it leaves the list.
    const stays = await makeBoxed('kept-stays')
    await stays.send({ episodes: [1] })
    await until(() => completed(stays), 'it is finished')
    await stays.worker.handleMessage({ data: { type: 'untrack', data: { hash: release.infoHash, destroyStore: false } } })
    assert.deepEqual([await stays.isThere(1), listOf(stays.dir).releases], [true, {}])
    await stays.destroy()
    const gone = await makeBoxed('kept-gone')
    await gone.send({ episodes: [1] })
    await until(() => completed(gone), 'it is finished')
    await quiet(gone)
    await rm(path.join(gone.dir, release.paths[0]))
    await gone.worker.handleMessage({ data: { type: 'complete_all', data: [release.infoHash] } })
    assert.deepEqual([untracked(gone), listOf(gone.dir).releases], [[release.infoHash], {}])
    // A finished one of which nothing is known any more: that nothing was deleted is said.
    gone.worker.completed = [{ infoHash: release.infoHash, name: 'Kept', progress: 1 }]
    await gone.worker.handleMessage({ data: { type: 'untrack', data: release.infoHash } })
    assert.match(errors(gone).join(), /could not be deleted: it is not known which ones/)
    await gone.destroy()

    // Closed, or removed, in the middle: the unfinished file goes. One that a killed app left goes at the next start.
    pace.ms = SLOW_MS
    const closed = await makeBoxed('kept-closed')
    await closed.send({ episodes: [1] })
    await until(() => closed.listed()?.downloaded > 0, 'it loads')
    assert.equal(parts(closed.dir).length, 1)
    await closed.destroy()
    assert.deepEqual(parts(closed.dir), [], 'nothing unfinished is there once the engine says that it is closed')
    // It is not forgotten: while downloads do not start with the app it is a row to be resumed, and otherwise it goes on by itself.
    const asleep = await makeBoxed('kept-closed')
    await asleep.worker.handleMessage({ data: { type: 'complete_all', data: [release.infoHash] } })
    assert.deepEqual(asleep.messages.filter(message => message.type === 'completedStats').at(-1).data.map(row => [row.name, row.incomplete, row.progress, row.torbox]), [['Kept', true, 0, undefined]])
    await asleep.worker.handleMessage({ data: { type: 'resume', data: release.infoHash } })
    await until(() => asleep.listed()?.downloaded > 0, 'resumed, it loads')
    await asleep.destroy()
    pace.ms = 40
    const goesOn = await makeBoxed('kept-closed')
    await goesOn.worker.handleMessage({ data: { type: 'stage_all', data: [release.infoHash] } })
    await until(() => completed(goesOn)?.size === sizes[0], 'it goes on by itself')
    assert.deepEqual([await goesOn.isThere(1), listOf(goesOn.dir).asked, untracked(goesOn), goesOn.worker.torrents.length], [true, {}, [], 0])
    // Asked for once more it is there at once, and is not fetched by torrent either.
    await goesOn.send({ episodes: [1] })
    await quiet(goesOn)
    assert.equal(goesOn.worker.torrents.length, 0)
    await goesOn.destroy()
    pace.ms = SLOW_MS
    const half = await makeBoxed('kept-half')
    await half.send({ episodes: [1, 2] })
    await until(async () => await half.isThere(1) && !(await half.isThere(2)), 'the first of two is there')
    await half.destroy()
    assert.deepEqual([listOf(half.dir).releases[release.infoHash].files.length, parts(half.dir)], [1, []], 'what was whole is kept')
    pace.ms = 40
    const rest = await makeBoxed('kept-half')
    await rest.worker.handleMessage({ data: { type: 'stage_all', data: [release.infoHash] } })
    await until(() => completed(rest), 'it goes on with the other one')
    assert.deepEqual([completed(rest).size, completed(rest).incomplete, await rest.isThere(1), await rest.isThere(2), rest.worker.torrents.length], [sizes[0] + sizes[1], false, true, true, 0])
    await rest.destroy()

    // One that waits for its turn is seen, and is not forgotten either.
    pace.ms = SLOW_MS
    const queue = await makeBoxed('kept-queue')
    const wantedOf = made => made.listed()?.episodes.filter(row => row.wanted).map(row => row.index)
    await queue.send({ episodes: [1] })
    await until(() => wantedOf(queue)?.length === 1, 'the first is shown')
    await queue.send({ episodes: [3] })
    assert.deepEqual(wantedOf(queue), [0, 2], 'and the one behind it')
    await queue.destroy()
    pace.ms = 40
    const both = await makeBoxed('kept-queue')
    await both.worker.handleMessage({ data: { type: 'stage_all', data: [release.infoHash] } })
    await until(async () => await both.isThere(1) && await both.isThere(3) && !both.worker._torboxStages.size, 'both are there after a restart')
    assert.equal(completed(both).size, sizes[0] + sizes[2])
    await both.destroy()

    pace.ms = SLOW_MS
    const removed = await makeBoxed('kept-removed')
    await removed.send({ episodes: [1] })
    await until(() => removed.listed()?.downloaded > 0, 'it loads')
    await removed.worker.handleMessage({ data: { type: 'untrack', data: release.infoHash } })
    assert.deepEqual([parts(removed.dir), await removed.isThere(1)], [[], false])
    await removed.destroy()
    pace.ms = 40
    // A list in the download folder, where others may write, is nobody's.
    const [left, whole] = ['Show/Show.mkv.shiru-tb.part', 'Show/Show.mkv'].map(name => path.join(closed.dir, name))
    await mkdir(path.dirname(left), { recursive: true })
    for (const file of [left, whole]) await writeFile(file, 'some of it')
    const unfinished = [{ folder: closed.dir, path: 'Show/Show.mkv.shiru-tb.part' }]
    await writeFile(path.join(closed.dir, 'shiru-cache', 'torbox.json'), JSON.stringify({ unfinished }))
    const foreign = makeWorker({ dir: closed.dir })
    await foreign.worker.torboxKept.hashes()
    assert.ok(existsSync(left))
    await foreign.destroy()
    await writeFile(path.join(`${closed.dir}-data`, 'shiru-cache', 'torbox.json'), JSON.stringify({ unfinished }))
    const next = makeWorker({ dir: closed.dir })
    await next.worker.torboxKept.hashes()
    assert.deepEqual([existsSync(left), existsSync(whole), listOf(closed.dir).unfinished], [false, true, []])
    await next.destroy()

    // Another download folder: what came before is known there too.
    const data = path.join(root, 'kept-moving-data')
    const moving = await makeBoxed('kept-moving')
    moving.worker.downloadRoots = () => [moving.worker.torrentPath] // without the folder for temporary files, which this test is in
    await moving.send({ episodes: [1] })
    await until(() => completed(moving), 'it is finished')
    await quiet(moving)
    const [saved] = await fabricateFinished(moving.dir, 1, 'Saved')
    const to = path.join(root, 'kept-moved')
    await mkdir(to)
    const choose = folder => moving.worker.handleMessage({ data: { type: 'updateSettings', data: { ...moving.worker.settings, torrentPathNew: folder } } })
    await choose(to)
    await moving.send({ episodes: [2] })
    await until(() => completed(moving)?.size === sizes[0] + sizes[1], 'another episode is finished there')
    await quiet(moving)
    for (const folder of [to, moving.dir]) { // also after going back to the first folder
      await choose(folder)
      const moved = makeWorker({ dir: folder, data })
      moved.worker.downloadRoots = () => [folder]
      await moved.send('complete_all', [release.infoHash, saved.infoHash])
      assert.deepEqual(moved.messages.filter(message => message.type === 'completedStats').at(-1).data.map(row => [row.infoHash, row.incomplete, row.away]).sort(), [[release.infoHash, false, undefined], [saved.infoHash, false, undefined]].sort(), folder)
      assert.deepEqual(untracked(moved), [])
      if (folder === moving.dir) {
        await moved.send('untrack', release.infoHash)
        assert.deepEqual([existsSync(path.join(to, release.paths[1])), await moving.isThere(1), errors(moved)], [false, false, []], 'and is deleted wherever it is')
      }
      await moved.destroy()
    }
    await moving.destroy()

    // A torrent of another release that names the very file gets a folder of its own: with "Delete the file" on one the other would lose it.
    const beside = await makeBoxed('kept-beside')
    await beside.send({ episodes: [1] })
    await until(() => completed(beside), 'it is finished')
    await quiet(beside)
    const { knownHolders } = await import('../client/lib/heldFiles.js')
    assert.deepEqual(knownHolders(beside.worker, 'f'.repeat(40)).map(one => [one.hash, one.paths, one.layout()]), [[release.infoHash, [path.join(beside.dir, release.paths[0])], null]])
    assert.deepEqual(knownHolders(beside.worker, release.infoHash), [])
    await beside.destroy()
  },

  // An episode that came from TorBox was fetched from there again when it was played, and without TorBox or a connection not played at all.
  async 'torbox-plays-from-disk' () {
    const { release, asked, makeBoxed } = await torboxRelease('Played')
    const one = await makeBoxed('played')
    await one.send({ episodes: [2] })
    await until(() => one.messages.some(message => message.type === 'completed') && !one.worker._torboxStages.size, 'it is finished')
    await writeFile(path.join(one.dir, release.paths[1].replace('.mkv', '.pl.srt')), '1')
    await one.destroy()
    const before = asked.length
    const filesOf = made => made.messages.filter(message => message.type === 'files' && message.data?.length).at(-1)?.data
    const play = (made, episodes) => made.worker.handleMessage({ data: { type: 'torrent', data: { id: release.torrentFile, hash: release.infoHash, ...(episodes ? { wanted: { episodes } } : {}) } } })
    const bytesOf = async url => Buffer.from(await (await fetch(url)).arrayBuffer())

    for (const episodes of [[2], null]) {
      const offline = makeWorker({ dir: one.dir }) // without TorBox
      await play(offline, episodes)
      const files = filesOf(offline)
      assert.deepEqual(files?.map(file => [file.path.replaceAll('\\', '/'), file.infoHash]), [[release.paths[1].replaceAll('\\', '/'), release.infoHash]])
      assert.ok((await bytesOf(files[0].url)).equals(release.content[path.basename(release.paths[1])]))
      assert.equal(offline.worker.torrents.length, 0)
      await offline.worker.handleMessage({ data: { type: 'current', data: { current: files[0] } } })
      await until(() => offline.messages.some(message => message.type === 'subtitleFile'), 'the subtitles beside it are given')
      await offline.destroy()
    }
    // The one that is there does not pass for another.
    const wrong = makeWorker({ dir: one.dir })
    await play(wrong, [1])
    assert.equal(filesOf(wrong)?.some(file => file.torboxStream) ?? false, false)
    assert.equal(wrong.worker.torrents.length, 1, 'that one is left to the torrent engine')
    await wrong.destroy()

    // Another episode of it comes from TorBox, and the one that is there is still from the disk.
    const online = await makeBoxed('played')
    await play(online, [1])
    const files = filesOf(online)
    assert.equal(files.length, 3)
    assert.ok((await bytesOf(files[1].url)).equals(release.content[path.basename(release.paths[1])]))
    assert.equal(asked.length, before, 'nothing was asked for yet')
    assert.ok((await bytesOf(files[0].url)).equals(release.content[path.basename(release.paths[0])]))
    assert.deepEqual(asked.slice(before), [0])
    await online.destroy()
  },

  // What TorBox cannot give is left to the torrent engine, and is then no longer waited for from TorBox: it came back at every start.
  async 'torbox-hands-over' () {
    const { release, makeBoxed } = await torboxRelease('Handed')
    const askedOf = made => made.worker.torboxKept.requests(release.infoHash)
    const settled = made => until(async () => !made.worker._torboxStages.size && !(await askedOf(made)).length, 'it is not waited for any more', 20_000)
    // An episode that is not in the release, with a torrent engine that has it at once, and one that fails.
    for (const [label, addTorrent] of [['at-once', async () => {}], ['fails', async () => { throw new Error('No room') }]]) {
      const made = await makeBoxed(`handed-${label}`)
      const given = []
      made.worker.addTorrent = async (...args) => { given.push(args); return addTorrent() }
      await made.send({ episodes: [99] })
      await until(() => given.length === 1, 'it is handed over')
      await pause(300)
      await settled(made)
      assert.equal(await made.worker.torboxRow(release.infoHash), null, label)
      await made.destroy()
    }
    // TorBox takes its time to answer: what was asked for is on the list at once, and still there when the app was closed meanwhile.
    const slow = await makeBoxed('handed-slow')
    let answer
    slow.worker.torbox.resolveCachedTorrent = () => new Promise(resolve => { answer = resolve })
    const asking = slow.send({ episodes: [1] })
    await until(() => slow.listed(), 'it is listed')
    assert.deepEqual([slow.listed().name, slow.messages.some(message => message.type === 'staging')], [release.name, true])
    await until(() => answer, 'TorBox is asked')
    const closing = slow.destroy()
    answer(null)
    await closing
    await asking
    const later = await makeBoxed('handed-slow')
    await later.worker.handleMessage({ data: { type: 'stage_all', data: [release.infoHash] } })
    await until(async () => await later.isThere(1) && !(await askedOf(later)).length, 'it goes on after a restart')
    await later.destroy()
    // It has it not: the torrent engine takes over, and nothing is left to wait for.
    const without = await makeBoxed('handed-without')
    without.worker.torbox.resolveCachedTorrent = async () => null
    await without.send({ episodes: [1] })
    assert.deepEqual([without.worker.torrents.length, (await askedOf(without)).length, without.worker._torboxStages.size], [1, 0, 0])
    await without.destroy()
    // Removed while it is looked at whether it is here already: it does not come back.
    const early = await makeBoxed('handed-early')
    const { _hasLocalCopy } = early.worker
    let look
    early.worker._hasLocalCopy = async function (...args) { await new Promise(resolve => { look = resolve }); return _hasLocalCopy.apply(this, args) }
    const wanted = early.send({ episodes: [1] })
    await until(() => look, 'it is looked for')
    await early.worker.handleMessage({ data: { type: 'untrack', data: release.infoHash } })
    look()
    await wanted
    assert.deepEqual([(await askedOf(early)).length, early.messages.some(message => message.type === 'staging'), early.worker.torrents.length], [0, false, 0])
    await early.destroy()
    // Its place is taken by another file.
    const taken = await makeBoxed('handed-taken')
    await mkdir(path.dirname(path.join(taken.dir, release.paths[0])), { recursive: true })
    await writeFile(path.join(taken.dir, release.paths[0]), 'another')
    await taken.send({ episodes: [1] })
    await until(() => taken.worker.torrents.length === 1, 'it is handed over')
    await settled(taken)
    await taken.destroy()

    // TorBox fails in the middle: the torrent goes on in the same folder with what is there, and all of it can be deleted.
    const goOn = async (made, { release, numbers }) => {
      await until(() => made.worker.torrents[0]?.ready, 'the torrent engine goes on')
      const [torrent] = made.worker.torrents
      connect(torrent)
      await until(() => numbers.every(n => torrent.files[n - 1].done), 'the rest comes')
      assert.equal(torrent.path, made.dir, 'in the same folder')
      for (const n of numbers) assert.ok(await made.isThere(n), `file ${n} is whole`)
      await made.worker.handleMessage({ data: { type: 'untrack', data: release.infoHash } })
      assert.deepEqual(readdirSync(made.dir).filter(name => name !== 'shiru-cache'), [], 'nothing is left')
      await made.destroy()
    }
    const failing = await torboxRelease('Failing')
    failing.pace.fails = [1]
    const half = await failing.makeBoxed('handed-half')
    await half.worker.handleMessage({ data: { type: 'stage', data: { id: failing.release.torrentFile, hash: failing.release.infoHash, episodes: [1, 2] } } })
    await goOn(half, { release: failing.release, numbers: [1, 2] })
    const beside = await torboxRelease('Beside', ['Beside - 01.ass', 'Beside - 01.mkv'])
    beside.pace.fails = [1]
    const companion = await beside.makeBoxed('handed-companion')
    await companion.send({ episodes: [1] })
    await goOn(companion, { release: beside.release, numbers: [1, 2] })
    // Another episode of a release that came from TorBox before, and TorBox is no longer there.
    failing.pace.fails = []
    const first = await failing.makeBoxed('handed-first')
    await first.send({ episodes: [1] })
    await until(() => first.messages.some(message => message.type === 'completed') && !first.worker._torboxStages.size, 'the first is finished')
    first.worker.torbox.isConfigured = () => false
    await first.send({ episodes: [2] })
    await goOn(first, { release: failing.release, numbers: [1, 2] })

    // Switched off while an episode loads: the next one waits for it, two downloads of one release are never beside each other.
    failing.pace.ms = SLOW_MS
    const off = await failing.makeBoxed('handed-off')
    await off.send({ episodes: [1] })
    await until(() => off.listed()?.downloaded > 0, 'it loads')
    off.worker.torbox.isConfigured = () => false
    await off.send({ episodes: [2] })
    assert.equal(off.worker.torrents.length, 0)
    failing.pace.ms = 40
    await goOn(off, { release: failing.release, numbers: [1, 2] })

    // The torrent has an entry of its own, and something of the release was still to come from TorBox when the app was closed.
    const both = await failing.makeBoxed('handed-both')
    both.worker.torbox.isConfigured = () => false
    await both.send({ episodes: [1] })
    await until(() => both.worker.torrents[0]?.ready, 'the torrent is there')
    await both.worker.torboxKept.ask(failing.release.infoHash, { name: 'Failing', magnetURI: '', addedAt: 1 }, both.worker._savedRequest([failing.release.torrentFile, , , , '', [2], undefined], failing.release.infoHash))
    await both.destroy()
    const after = await failing.makeBoxed('handed-both')
    await after.worker.handleMessage({ data: { type: 'stage_all', data: [failing.release.infoHash] } })
    await goOn(after, { release: failing.release, numbers: [1, 2] })

    // Removed and asked for again in the same moment, and asked for and removed: what was said last counts.
    const quick = await failing.makeBoxed('handed-quick')
    await quick.send({ episodes: [1] })
    await until(() => quick.messages.some(message => message.type === 'completed') && !quick.worker._torboxStages.size, 'it is finished')
    const untrack = () => quick.worker.handleMessage({ data: { type: 'untrack', data: failing.release.infoHash } })
    await Promise.all([untrack(), quick.send({ episodes: [1] })])
    await until(async () => await quick.isThere(1) && !quick.worker._torboxStages.size, 'it is there again')
    assert.ok(quick.messages.findLastIndex(message => message.type === 'staging') > quick.messages.findLastIndex(message => message.type === 'untrack'), 'and on the list')
    await untrack()
    await Promise.all([quick.send({ episodes: [2] }), untrack()])
    await pause(500)
    assert.deepEqual([await quick.isThere(2), quick.worker._torboxStages.size, quick.worker.torrents.length], [false, 0, 0])
    await quick.destroy()
  },

  // Two releases that name the same file, asked for at once: the second one took the unfinished file of the first for its own and removed it.
  async 'torbox-same-place-twice' () {
    const first = await torboxRelease('Twice')
    const second = await torboxRelease('Twice')
    assert.notEqual(first.release.infoHash, second.release.infoHash)
    const one = await first.makeBoxed('twice')
    const other = (await second.makeBoxed('twice-other')).worker.torbox
    const { resolveCachedTorrent, requestDownloadUrl } = one.worker.torbox
    Object.assign(one.worker.torbox, {
      resolveCachedTorrent: async (asked) => asked.infoHash === first.release.infoHash ? resolveCachedTorrent(asked) : { ...await other.resolveCachedTorrent(asked), itemId: 2 },
      requestDownloadUrl: (kind, itemId, id) => itemId === 2 ? other.requestDownloadUrl(kind, itemId, id) : requestDownloadUrl(kind, itemId, id)
    })
    first.pace.ms = SLOW_MS
    await one.send({ episodes: [3] })
    await until(() => one.listed()?.downloaded > 0, 'the first loads')
    await one.worker.handleMessage({ data: { type: 'stage', data: { id: second.release.torrentFile, hash: second.release.infoHash, episodes: [3] } } })
    await until(() => one.worker.torrents[0]?.ready, 'the second is left to the torrent engine')
    assert.ok(one.listed(), 'while the first still loads')
    connect(one.worker.torrents[0])
    await until(() => !one.worker._torboxStages.size, 'the first is finished')
    assert.ok(await one.isThere(3), 'whole')
    const [torrent] = one.worker.torrents
    await until(() => torrent.files[2].done, 'so is the second')
    assert.notEqual(torrent.path, one.dir, 'in a folder of its own')
    assert.deepEqual([one.worker.torrents.length, torrent.infoHash, await one.isThere(3)], [1, second.release.infoHash, true])
    await one.destroy()
  },

  // A backup or a virus scan has the list of TorBox files at the start: it was taken for an empty one, its downloads left the app's lists,
  // and the next download wrote a new list over it. (A folder in its place cannot be read either.)
  async 'torbox-list-is-held' () {
    const { release, makeBoxed, pace } = await torboxRelease('Listed')
    const { release: other, makeBoxed: makeOther } = await torboxRelease('Other')
    const untracked = made => made.messages.filter(message => message.type === 'untrack').map(message => message.data)
    const finished = made => until(() => made.messages.some(message => message.type === 'completed') && !made.worker._torboxStages.size, 'it is finished')
    const one = await makeBoxed('listed')
    await one.send({ episodes: [1] })
    await finished(one)
    await one.destroy()
    const place = path.join(`${one.dir}-data`, 'shiru-cache', 'torbox.json')
    const listed = () => Object.keys(JSON.parse(readFileSync(place, 'utf8')).releases).sort()
    assert.deepEqual(listed(), [release.infoHash])

    await rename(place, `${place}.held`)
    await mkdir(place)
    const held = await makeOther('listed')
    for (const type of ['complete_all', 'stage_all', 'seed_all']) await held.worker.handleMessage({ data: { type, data: [release.infoHash] } })
    assert.deepEqual(untracked(held), [], 'nothing leaves the lists')
    await until(() => held.messages.some(message => message.type === 'info' && /another program is using its files/.test(String(message.data))), 'the viewer is told')
    await held.send({ episodes: [1] }) // another release comes meanwhile
    await finished(held)
    await rm(place, { recursive: true })
    await rename(`${place}.held`, place)
    await until(() => listed().length === 2, 'once it can be read, both are in it')
    await held.worker.handleMessage({ data: { type: 'complete_all', data: [release.infoHash, other.infoHash] } })
    assert.deepEqual(held.messages.filter(message => message.type === 'completedStats').at(-1).data.map(row => row.infoHash).sort(), [release.infoHash, other.infoHash].sort())
    await held.destroy()

    // The next engine begins while the one before is still closing: neither writes over what the other knows.
    pace.ms = SLOW_MS
    const closing = await makeBoxed('listed')
    await closing.send({ episodes: [2] })
    await until(() => closing.listed()?.downloaded > 0, 'it loads')
    const ended = closing.destroy()
    const begun = await makeOther('listed')
    await begun.send({ episodes: [2] })
    await finished(begun)
    await ended
    await begun.destroy()
    const both = JSON.parse(readFileSync(place, 'utf8'))
    assert.deepEqual([both.releases[release.infoHash].files.length, both.asked[release.infoHash]?.requests.length, both.releases[other.infoHash].files.length], [1, 1, 2])

    // A damaged one is laid aside, not written over.
    const text = readFileSync(place, 'utf8')
    await writeFile(place, text.slice(0, -20))
    const damaged = await makeOther('listed')
    await damaged.send({ episodes: [3] })
    await finished(damaged)
    await damaged.destroy()
    assert.deepEqual([readFileSync(`${place}.damaged`, 'utf8'), listed()], [text.slice(0, -20), [other.infoHash]])
    const { default: TorboxKept } = await import('../client/lib/torboxKept.js')
    // Asked for again while it is seen that its file is gone: what was asked for stays.
    const again = new TorboxKept({ downloadRoots: () => [root] }, path.join(root, 'again-data'))
    const about = { name: 'Again', magnetURI: '', addedAt: 1 }
    await again.add('f'.repeat(40), about, [{ folder: root, path: 'gone.mkv', length: 1 }], () => true)
    const row = again.row('f'.repeat(40))
    await again.ask('f'.repeat(40), about, { magnet: 'magnet:?x', downloadPath: '', episodes: null, stageOpts: null })
    assert.deepEqual([(await row)?.incomplete, (await again.requests('f'.repeat(40))).length], [true, 1])
    again.close()
    // What was asked for just before the end is written too.
    const late = path.join(root, 'late-data')
    const kept = new TorboxKept({ downloadRoots: () => [] }, late)
    kept.ask('e'.repeat(40), { name: 'Late', magnetURI: '', addedAt: 1 }, { magnet: 'magnet:?x', downloadPath: '', episodes: null, stageOpts: null })
    kept.close()
    await until(() => existsSync(path.join(late, 'shiru-cache', 'torbox.json')) && Object.keys(JSON.parse(readFileSync(path.join(late, 'shiru-cache', 'torbox.json'), 'utf8')).asked).length === 1, 'it is written')
    // One entry that is none does not take the others with it.
    const odd = JSON.parse(readFileSync(place, 'utf8'))
    Object.assign(odd.releases, { ['a'.repeat(40)]: null, ['b'.repeat(40)]: { files: 'x' }, ['c'.repeat(40)]: { files: [null, { folder: 1 }] } })
    await writeFile(place, JSON.stringify({ ...odd, asked: { ['d'.repeat(40)]: { requests: null } }, unfinished: [null, 'x'] }))
    const partly = await makeOther('listed')
    await partly.worker.handleMessage({ data: { type: 'complete_all', data: [other.infoHash, 'a'.repeat(40)] } })
    assert.deepEqual([partly.messages.filter(message => message.type === 'completedStats').at(-1).data.map(row => row.infoHash), untracked(partly)], [[other.infoHash], ['a'.repeat(40)]])
    await partly.destroy()
    assert.deepEqual([listed(), JSON.parse(readFileSync(`${place}.damaged`, 'utf8')).unfinished], [[other.infoHash], [null, 'x']])

    // Asked for by a torrent file, it is asked for again with that file's trackers.
    const tracked = await seedSingle('Tracked', ['http://127.0.0.1:9/announce'])
    assert.equal(partly.worker._savedRequest([tracked.torrentFile], tracked.infoHash).magnet, `magnet:?xt=urn:btih:${tracked.infoHash}&tr=${encodeURIComponent('http://127.0.0.1:9/announce')}`)
  },

  // A magnet closed before anyone sent its data was forgotten at the next start.
  async 'magnet-without-data-comes-back' () {
    const release = await seedPack('Pending')
    const dir = path.join(root, 'pending')
    const magnet = `magnet:?xt=urn:btih:${release.infoHash}&dn=Pending`
    const first = makeWorker({ dir })
    first.send('stage', { id: magnet, hash: release.infoHash, episodes: [2] })
    await until(async () => await new Cache(dir).getPending(release.infoHash), 'it is written down')
    await first.destroy()

    // While downloads do not start with the app it is a row that can be resumed.
    const waits = makeWorker({ dir })
    await waits.send('complete_all', [release.infoHash])
    assert.deepEqual(waits.messages.filter(message => message.type === 'completedStats').at(-1).data.map(row => [row.infoHash, row.name, row.incomplete, row.progress]), [[release.infoHash, 'Pending', true, 0]])
    await waits.destroy()

    const again = makeWorker({ dir })
    await again.send('stage_all', [release.infoHash])
    await until(() => again.worker.torrents.length === 1, 'it is asked for again')
    assert.equal(again.messages.some(message => message.type === 'untrack'), false)
    connect(again.worker.torrents[0])
    const torrent = await again.loaded(release)
    await until(() => torrent.files[1].done, 'once somebody has it, it is downloaded')
    assert.ok(untouched(torrent.files[2]), 'the episode it was asked for, not the whole release')
    await again.destroy()
  },

  async 'restart-confirms-file-on-disk' () {
    const proofs = (worker, release) => worker.messages
      .filter(message => message.type === 'seasonalFileMappings' && message.data?.infoHash === release.infoHash)
      .map(message => message.data.mappings.map(mapping => `${mapping.targetMediaId}:${mapping.targetEpisode}@${mapping.fileIndex}`).sort())
    const answers = (worker, release) => worker.messages
      .filter(message => message.type === 'seasonalDiskProof' && message.data?.infoHash === release.infoHash)
      .map(message => `${message.data.targetEpisode}:${message.data.proven}`)
    const RUN1 = { seasonalProofSessionId: 'worker-run-one-0001', seasonalProofRunId: 'stage-run-one-0001' }
    const RUN2 = { seasonalProofSessionId: 'worker-run-two-0002', seasonalProofRunId: 'stage-run-two-0002' }
    const handOver = (release, episode, index) => ({ episodes: [episode], targetMediaId: 4242, targetEpisode: episode, unattended: true, fileIndexHints: [{ index, path: release.paths[index], source: 'index' }] })
    /** The first run: the episodes download, each is proven by its "finished" event, the app closes. */
    const firstRun = async (dir, release, episodes) => {
      const first = makeWorker({ dir, proofSession: RUN1.seasonalProofSessionId })
      let torrent
      for (const [episode, index] of episodes) torrent = await first.stage(release, { ...handOver(release, episode, index), ...RUN1 })
      connect(torrent)
      await until(() => proofs(first, release).at(-1)?.length === episodes.length, `${release.name}: proven while it downloads`)
      await first.destroy()
    }
    const ask = (worker, release, episode) => worker.send('proveOnDisk', { hash: release.infoHash, targetMediaId: 4242, targetEpisode: episode, ...RUN2 })
    const answered = (worker, release, count) => until(() => answers(worker, release).length >= count, `${release.name}: answer ${count}`)

    // In the finished list, not loaded: confirmed from its saved entry and its file, and it stays unloaded.
    const finishedDir = path.join(root, 'confirm-finished')
    const finished = await seedSingle('Confirm Finished - 05')
    await firstRun(finishedDir, finished, [[5, 0]])
    const second = makeWorker({ dir: finishedDir, proofSession: RUN2.seasonalProofSessionId })
    await second.send('complete_all', [finished.infoHash])
    await ask(second, finished, 5)
    await answered(second, finished, 1)
    assert.deepEqual(answers(second, finished), ['5:true'], 'a finished download is confirmed from the disk')
    assert.deepEqual(proofs(second, finished).at(-1), ['4242:5@0'], 'and its file is proven as the episode the server proved it for')
    assert.ok(!second.worker.torrents.some(torrent => torrent.infoHash === finished.infoHash), 'the download was not loaded for it')
    // An episode nothing was handed over for is not confirmed, and what is proven stays.
    await ask(second, finished, 6)
    await answered(second, finished, 2)
    assert.deepEqual(answers(second, finished), ['5:true', '6:false'])
    assert.deepEqual(proofs(second, finished).at(-1), ['4242:5@0'])
    assert.equal(second.worker.diskProof.reads, 1, 'the file was read whole, once')
    await second.destroy()

    // A file that passed is written down with its size and change time (client/lib/diskProofMemory.js): at the next start it is
    // confirmed without being read, so a library of large unwatched episodes is not read whole at every start. A file whose
    // change time or size differs is read again.
    const file = path.join(finishedDir, finished.paths[0])
    /** One more start of the app: the finished list comes back, the episode is asked about. @returns what was answered and how many files were read whole */
    const nextStart = async () => {
      const worker = makeWorker({ dir: finishedDir, proofSession: RUN2.seasonalProofSessionId })
      await worker.send('complete_all', [finished.infoHash])
      await ask(worker, finished, 5)
      await answered(worker, finished, 1)
      const result = { answers: answers(worker, finished), proven: proofs(worker, finished).some(mappings => mappings.length), reads: worker.worker.diskProof.reads }
      await worker.destroy()
      return result
    }
    assert.deepEqual(await nextStart(), { answers: ['5:true'], proven: true, reads: 0 }, 'an unchanged file is confirmed without being read again')
    const touched = new Date(Date.now() - 3_600_000)
    await utimes(file, touched, touched)
    assert.deepEqual(await nextStart(), { answers: ['5:true'], proven: true, reads: 1 }, 'a file with another change time is read again')
    assert.deepEqual(await nextStart(), { answers: ['5:true'], proven: true, reads: 0 }, 'and is written down again once it passed')
    // One byte longer, with the change time it was written down with: the size alone says it changed.
    await appendFile(file, 'x')
    await utimes(file, touched, touched)
    assert.deepEqual(await nextStart(), { answers: ['5:false'], proven: false, reads: 1 }, 'a file of another size is not confirmed')
    await writeFile(file, finished.content)
    assert.deepEqual(await nextStart(), { answers: ['5:true'], proven: true, reads: 1 }, 'put back as it was, it is read and confirmed again')

    // A file that changed on disk (same size) is not confirmed.
    const bytes = await readFile(file)
    bytes[450_000] ^= 0xff
    await writeFile(file, bytes)
    const third = makeWorker({ dir: finishedDir, proofSession: RUN2.seasonalProofSessionId })
    await third.send('complete_all', [finished.infoHash])
    await ask(third, finished, 5)
    await answered(third, finished, 1)
    assert.deepEqual(answers(third, finished), ['5:false'], 'a changed file is not confirmed')
    assert.ok(!proofs(third, finished).some(mappings => mappings.length), 'and nothing is proven for it')
    assert.equal(third.worker.diskProof.reads, 1, 'it was read to find that out')
    await third.destroy()

    // Shared again at start (loaded by the engine itself): confirmed the same way.
    const sharedDir = path.join(root, 'confirm-shared')
    const shared = await seedSingle('Confirm Shared - 05')
    await firstRun(sharedDir, shared, [[5, 0]])
    const fourth = makeWorker({ dir: sharedDir, proofSession: RUN2.seasonalProofSessionId })
    await fourth.send('seed_all', [shared.infoHash])
    // Asked once the engine has loaded it: the loaded download answers, not its saved entry.
    const sharedAgain = await fourth.loaded(shared)
    await ask(fourth, shared, 5)
    await answered(fourth, shared, 1)
    assert.deepEqual(answers(fourth, shared), ['5:true'], 'a download shared again at start is confirmed from the disk')
    assert.deepEqual(proofs(fourth, shared).at(-1), ['4242:5@0'])
    assert.equal(sharedAgain._seasonalProofRunId, RUN2.seasonalProofRunId, 'the loaded download took the question itself')
    assert.ok(sharedAgain.received < shared.content.length / 10, 'and fetched nothing for it')
    await fourth.destroy()

    // The same release handed over again in a new run: its file is whole, so it is confirmed from the disk and nothing is fetched.
    const againDir = path.join(root, 'confirm-again')
    const again = await seedSingle('Confirm Again - 05')
    await firstRun(againDir, again, [[5, 0]])
    const fifth = makeWorker({ dir: againDir, proofSession: RUN2.seasonalProofSessionId })
    const torrent = await fifth.stage(again, { ...handOver(again, 5, 0), ...RUN2 })
    connect(torrent)
    await until(() => proofs(fifth, again).at(-1)?.length === 1, 'a release handed over again is proven from the disk')
    assert.ok(torrent.received < again.content.length / 10, `nothing of the file was fetched again (${torrent.received} bytes received)`)
    await fifth.destroy()

    // A pack taken for two of its three episodes: each is confirmed (its first and last pieces are shared with its neighbours),
    // and the second answer keeps the first; the episode that was not taken is not confirmed.
    const packDir = path.join(root, 'confirm-pack')
    const pack = await seedPack('Confirm Pack')
    await firstRun(packDir, pack, [[1, 0], [2, 1]])
    const sixth = makeWorker({ dir: packDir, proofSession: RUN2.seasonalProofSessionId })
    await sixth.send('complete_all', [pack.infoHash])
    await ask(sixth, pack, 2)
    await answered(sixth, pack, 1)
    assert.deepEqual(proofs(sixth, pack).at(-1), ['4242:2@1'])
    await ask(sixth, pack, 1)
    await ask(sixth, pack, 3)
    await answered(sixth, pack, 3)
    assert.deepEqual(answers(sixth, pack).sort(), ['1:true', '2:true', '3:false'])
    assert.deepEqual(proofs(sixth, pack).at(-1), ['4242:1@0', '4242:2@1'], 'both episodes of the pack stay proven')
    await sixth.destroy()
  }
}

const only = process.argv[2]
if (only && !scenarios[only]) throw new Error(`No scenario named ${only}. Known: ${Object.keys(scenarios).join(', ')}`)
// A run that ends without having said so is a failed run, whatever ended it (2026-11-10: under load one stopped between two
// scenarios with nothing printed, and `pnpm test` ended there with exit code 0).
let finished = false
process.on('exit', () => {
  if (finished) return
  console.error('download-engine selftest: stopped before its end')
  process.exitCode = 1
})
const startedAt = Date.now()
// A time limit per scenario: one that hangs is named, and the list can grow without one limit for all of it.
let timeout
try {
  await Promise.race([failure, (async () => {
    for (const [name, run] of Object.entries(scenarios)) {
      if (only && name !== only) continue
      clearTimeout(timeout)
      timeout = setTimeout(() => rejectFailure(new Error(`Download engine scenario ${name} exceeded ${SCENARIO_LIMIT_MS / 60_000} minutes`)), SCENARIO_LIMIT_MS)
      await run()
      console.log(`passed: ${name}`)
    }
  })()])
  finished = true
  console.log(`download-engine selftest: all checks passed (${Math.round((Date.now() - startedAt) / 1000)} s)`)
} finally {
  clearTimeout(timeout)
  await Promise.all([...clients.values()].map(destroy => destroy()))
  // Only the exact directory returned by mkdtemp; never a computed broad parent.
  assert.equal(path.dirname(root), path.resolve(tmpdir()))
  assert.ok(path.basename(root).startsWith('shiru-engine-test-'))
  await rm(root, { recursive: true, force: true })
}
