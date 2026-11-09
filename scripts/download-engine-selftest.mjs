// What the torrent engine does with the viewer's disk and connection: which files of a release download, what a pause, a restart
// and "Remove from disk" leave behind. A local swarm of synthetic bytes drives the real torrent worker (client/core/webtorrent.js)
// through the same messages the app sends it. No public tracker, DHT, LSD, NAT mapping or media download.
//
// One scenario by name: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/download-engine-selftest.mjs <name>
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import WebTorrent from '../client/node_modules/webtorrent/index.js'

register(new URL('./torrent-worker-node-hook.mjs', import.meta.url))
const { default: TorrentClient } = await import('../client/core/webtorrent.js')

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

/** Seed a three-episode pack. @param {string} name @param {string[]} [fileNames] */
async function seedPack (name, fileNames = [1, 2, 3].map(n => `${name} - 0${n}.mkv`)) {
  const fill = 0x21 + (releases++ * 3)
  const dir = path.join(root, 'seed', name)
  await mkdir(dir, { recursive: true })
  const content = {}
  for (const [index, fileName] of fileNames.entries()) {
    content[fileName] = Buffer.alloc(EPISODE_SIZES[index], fill + index)
    await writeFile(path.join(dir, fileName), content[fileName])
  }
  const seed = await new Promise(resolve => seeder.seed(dir, { announce: [], pieceLength: PIECE }, resolve))
  seed.on('error', error => rejectFailure(error))
  return { infoHash: seed.infoHash, torrentFile: seed.torrentFile, name, content, paths: seed.files.map(file => file.path) }
}

/** Seed a single episode. @param {string} name */
async function seedSingle (name) {
  const fill = 0x21 + (releases++ * 3)
  await mkdir(path.join(root, 'seed'), { recursive: true })
  const file = path.join(root, 'seed', `${name}.mkv`)
  const content = Buffer.alloc(900_001, fill)
  await writeFile(file, content)
  const seed = await new Promise(resolve => seeder.seed(file, { announce: [], pieceLength: PIECE }, resolve))
  seed.on('error', error => rejectFailure(error))
  return { infoHash: seed.infoHash, torrentFile: seed.torrentFile, name, content, paths: seed.files.map(file => file.path) }
}

/**
 * The real worker, with the settings the app would hand it.
 * @param {{ dir: string, streamed?: boolean, persist?: boolean, seedingLimit?: number, freeSpace?: () => Promise<number> }} opts
 */
function makeWorker ({ dir, streamed = true, persist = true, seedingLimit = 5, freeSpace = async () => Infinity }) {
  const ipc = new EventEmitter()
  ipc.send = () => {}
  const messages = []
  const worker = new TorrentClient(ipc, freeSpace, 'node', {
    dht: false, torrentUTP: false, torrentPeX: false, maxConns: 20, downloadLimit: -1, uploadLimit: -1, torrentPort: 0, dhtPort: 0,
    // A player path makes "play in an external player" the path taken, so no media is parsed out of the synthetic bytes.
    torrentPersist: persist, torrentStreamedDownload: streamed, torrentPathNew: dir, trackers: [], seedingLimit, playerPath: 'player'
  }, null)
  worker.lsd = false
  ipc.emit('torrent:port', { ports: [{ postMessage: message => messages.push(message) }] })
  worker.on('error', error => rejectFailure(error))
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
  return { worker, messages, destroy, send, loaded, stage, play }
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until (check, label, ms = 20_000) {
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
    const { stage, play, destroy } = makeWorker({ dir })
    const queued = await stage(pack, { episodes: [1] })
    // The watched episode has no peer yet, so it stays unfinished.
    const watched = await play(single, { episodes: [1] }, 0)
    connect(queued)
    await pause(1_500)
    assert.ok(queued.downloaded < 4 * PIECE, `the queued pack waits while an episode is watched (${queued.downloaded} bytes fetched)`)
    connect(watched)
    await until(() => watched.files[0].done, 'the watched episode finishes')
    await until(() => queued.files[0].done, 'the queued episode downloads once the watched one is whole')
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
  }
}

const only = process.argv[2]
if (only && !scenarios[only]) throw new Error(`No scenario named ${only}. Known: ${Object.keys(scenarios).join(', ')}`)
const timeout = setTimeout(() => rejectFailure(new Error('Download engine test exceeded 4 minutes')), 240_000)
try {
  await Promise.race([failure, (async () => {
    for (const [name, run] of Object.entries(scenarios)) {
      if (only && name !== only) continue
      await run()
      console.log(`passed: ${name}`)
    }
  })()])
  console.log('download-engine selftest: all checks passed')
} finally {
  clearTimeout(timeout)
  await Promise.all([...clients.values()].map(destroy => destroy()))
  // Only the exact directory returned by mkdtemp; never a computed broad parent.
  assert.equal(path.dirname(root), path.resolve(tmpdir()))
  assert.ok(path.basename(root).startsWith('shiru-engine-test-'))
  await rm(root, { recursive: true, force: true })
}
