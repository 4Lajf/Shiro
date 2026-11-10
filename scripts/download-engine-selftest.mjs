// What the torrent engine does with the viewer's disk and connection: which files of a release download, what a pause, a restart
// and "Remove from disk" leave behind. A local swarm of synthetic bytes drives the real torrent worker (client/core/webtorrent.js)
// through the same messages the app sends it. No public tracker, DHT, LSD, NAT mapping or media download.
//
// One scenario by name: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/download-engine-selftest.mjs <name>
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, lstat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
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

/** Seed a three-episode pack. @param {string} name @param {string[]} [fileNames] paths inside the pack's folder */
async function seedPack (name, fileNames = [1, 2, 3].map(n => `${name} - 0${n}.mkv`)) {
  const fill = 0x21 + (releases++ * 3)
  const dir = path.join(root, 'seed', name)
  await mkdir(dir, { recursive: true })
  const content = {}
  for (const [index, fileName] of fileNames.entries()) {
    content[fileName] = Buffer.alloc(EPISODE_SIZES[index], fill + index)
    await mkdir(path.dirname(path.join(dir, fileName)), { recursive: true })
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
function makeWorker ({ dir, streamed = true, persist = true, seedingLimit = 0, freeSpace = async () => Infinity }) {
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
  // the viewer was told "No peers found, try using a different torrent." The check looked at the whole pack, which is never
  // whole when one episode is wanted. A torrent with everything it is wanted for needs no peer.
  async 'watched-episode-needs-no-peers' () {
    const dir = path.join(root, 'no-peers')
    const pack = await seedPack('Pack Thirteen')
    const { play, messages, destroy } = makeWorker({ dir })
    const started = Date.now()
    const torrent = await play(pack, { episodes: [3] }, 2)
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
    assert.ok(!said.some(text => /No peers found/.test(text)), `a watched episode that is whole is no "No peers found" (${JSON.stringify(said)})`)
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
    await until(() => releases.every(release => listed(messages, 'seeding', release)), 'all six are listed as seeding', 8_000)
    assert.ok(releases.every(release => !listed(messages, 'seeding', release).stopped), 'and all six are shared')
    assert.ok(!messages.some(message => message.type === 'completed' || message.type === 'untrack'), 'none left its list')
    for (const release of releases) assert.ok((await readFile(path.join(dir, `${release.name}.mkv`))).equals(release.content), `${release.name} is on disk`)
    await destroy()
  },

  // Finding 2 (owner 2026-11-10: "just seed only newest added torrents when limit hit"): with a seeding limit of 2 the two most
  // recently added finished downloads share. Older ones stop (no connections) and keep their files and their place in the
  // list; a newer download rotates which ones share. Nothing is deleted, with "Persist Files" off too.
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
    assert.ok(worker.torrents.includes(oldest) && !oldest.destroyed, 'the stopped one keeps its place in the list')
    await until(() => oldest.wires.length === 0, 'its connections are closed')
    assert.equal(connect(oldest), false, 'and it takes no new one')
    await finish(d)
    await until(() => stopped(b), 'a fourth finishes: the next oldest stops sharing')
    assert.ok(stopped(a) && shared(c) && shared(d), 'the two newest are shared, the two oldest are not')
    for (const release of [a, b, c, d]) assert.ok((await readFile(path.join(dir, `${release.name}.mkv`))).equals(release.content), `${release.name} is still on disk`)
    assert.ok(!messages.some(message => message.type === 'completed' || message.type === 'untrack'), 'none left its list')
    // The newest is removed from the list (its file kept): the next older one is shared again.
    await send('untrack', { hash: d.infoHash, destroyStore: false })
    await until(() => shared(b), 'with the newest gone, the one before it is shared again', 8_000)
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
    const { stage, send, messages, worker, destroy } = makeWorker({ dir })
    for (const release of [a, b, c]) {
      const torrent = await stage(release)
      connect(torrent)
      await until(() => torrent.done, `${release.name} finishes`)
      await until(() => listed(messages, 'seeding', release), `${release.name} is listed as seeding`)
    }
    assert.ok([a, b, c].every(release => listed(messages, 'seeding', release).stopped === false), 'no limit: all three are shared')
    // The message the app sends when a setting changes.
    await send('updateSettings', { ...worker.settings, seedingLimit: 2 })
    await until(() => listed(messages, 'seeding', a)?.stopped === true, 'a seeding limit of 2 set while the app runs stops the oldest', 4_000)
    assert.ok(listed(messages, 'seeding', b).stopped === false && listed(messages, 'seeding', c).stopped === false, 'the two newest are still shared')
    await send('updateSettings', { ...worker.settings, seedingLimit: 0 })
    await until(() => listed(messages, 'seeding', a)?.stopped === false, 'the limit taken away again, all three are shared', 4_000)
    for (const release of [a, b, c]) assert.ok((await readFile(path.join(dir, `${release.name}.mkv`))).equals(release.content), `${release.name} is still on disk`)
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
    await until(() => listed(second.messages, 'staging', pack)?.paused === true, 'after a restart it is listed as paused', 8_000)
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
    await until(() => listed(first.messages, 'seeding', pack)?.progress === 1, 'the pack is listed as finished at 100%', 8_000)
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
const timeout = setTimeout(() => rejectFailure(new Error('Download engine test exceeded 8 minutes')), 480_000)
try {
  await Promise.race([failure, (async () => {
    for (const [name, run] of Object.entries(scenarios)) {
      if (only && name !== only) continue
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
