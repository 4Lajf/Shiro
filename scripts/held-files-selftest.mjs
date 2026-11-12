// The app never changes the content of a file another download holds (client/lib/heldFiles.js; security audit 2026-11-12,
// fourth pass). A new download that names such a file is written into a folder of its own, unless it is provably the same
// content in the same places.
//
// Run with the real engine (WebTorrent 3.0.21) and the app's store, on a local swarm of made-up bytes: no tracker, DHT or
// outside peer. It shows the hazard with the plain store first, then what each real case does: the same release added again,
// the same content under another fingerprint, a re-release under the same name, a v2 with its own name, a batch that holds
// an episode already downloaded alone.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/held-files-selftest.mjs
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import bencode from 'bencode'
import WebTorrent from '../client/node_modules/webtorrent/index.js'
import UnsafeFileGuardStore from '../client/lib/unsafeFileStore.js'
import { CACHE_FOLDER_NAME } from '../client/lib/writePlaces.js'
import { settleFolder, sameLayout, separateFolderName, storePaths } from '../client/lib/heldFiles.js'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const FOLDS_CASE = process.platform === 'win32' || process.platform === 'darwin'
const PIECE = 16 * 1024
const root = mkdtempSync(path.join(tmpdir(), 'shiru-held-files-'))
const downloads = path.join(root, 'downloads')
mkdirSync(path.join(downloads, CACHE_FOLDER_NAME), { recursive: true })
const localOnly = { dht: false, tracker: false, lsd: false, utp: false, natUpnp: false, natPmp: false }

let finished = false
process.on('exit', () => {
  if (finished) return
  console.error('held-files selftest: stopped before its end')
  process.exitCode = 1
})
let rejectFailure
const failure = new Promise((resolve, reject) => { rejectFailure = reject })
const timeout = setTimeout(() => rejectFailure(new Error('held-files selftest exceeded 3 minutes')), 180_000)

const seeder = new WebTorrent(localOnly)
seeder.on('error', (error) => rejectFailure(error))
/** The engine under test: the real one, with what the app's own engine adds that the rule reads (its finished list, its folder). */
const engine = new WebTorrent(localOnly)
engine.on('error', (error) => rejectFailure(error))
engine.finished = { rows: new Map() }
engine.torrentPath = downloads
const clients = [seeder, engine]

const bytes = (length, letter) => Buffer.alloc(length, letter)
let seeds = 0
/** A release made and seeded on this computer. @param {string} name @param {[string, Buffer][] | Buffer} content @param {object} [opts] */
async function release (name, content, opts = {}) {
  const input = Buffer.isBuffer(content)
    ? Object.assign(Buffer.from(content), { name })
    : content.map(([fileName, buffer]) => Object.assign(Buffer.from(buffer), { name: fileName }))
  const seed = await new Promise((resolve) => seeder.seed(input, { announce: [], pieceLength: PIECE, name, path: path.join(root, 'seed', String(++seeds)), ...opts }, resolve))
  return { name, hash: seed.infoHash, file: seed.torrentFile }
}
/** Add a release to the engine as the app does. @param {{ file: Uint8Array }} made @param {{ fresh?: boolean, folder?: string, on?: any, store?: any }} [o] */
async function add (made, { fresh = true, folder = downloads, on = engine, store = UnsafeFileGuardStore } = {}) {
  const torrent = on.add(made.file, { path: folder, announce: [], deselect: true, store, storeOpts: { settleFolder: fresh } })
  if (!torrent.ready) await once(torrent, 'ready')
  return torrent
}
const fetchWhole = async (torrent) => {
  torrent.select(0, torrent.pieces.length - 1)
  torrent.addPeer(`127.0.0.1:${seeder.torrentPort}`)
  if (!torrent.done) await once(torrent, 'done')
}
const forget = (torrent) => new Promise((resolve) => torrent.destroy({ destroyStore: false }, resolve))
const read = (...parts) => readFileSync(path.join(...parts), 'latin1')
const A = bytes(60_000, 'A')
const EPISODE = 'Show - 01.mkv'
const separate = (made, length = 8, oneFile = true) => separateFolderName(made.name, made.hash.slice(0, length), oneFile)

try {
  await Promise.race([failure, (async () => {
    const first = await release(EPISODE, A)
    const rerelease = await release(EPISODE, bytes(60_000, 'B'))

    await ok('the hazard, with the plain store: a release that names another download\'s file replaces its bytes', async () => {
      const plainFolder = path.join(root, 'plain')
      const plain = new WebTorrent(localOnly)
      clients.push(plain)
      const { default: FSChunkStore } = await import('fs-chunk-store')
      await fetchWhole(await add(first, { on: plain, folder: plainFolder, store: FSChunkStore }))
      assert.equal(read(plainFolder, EPISODE), A.toString('latin1'))
      await fetchWhole(await add(rerelease, { on: plain, folder: plainFolder, store: FSChunkStore }))
      assert.equal(read(plainFolder, EPISODE), 'B'.repeat(60_000), 'the first download\'s file now holds the second one\'s bytes')
    })

    let held
    await ok('a first download is written where it was added; added again later it finds its file and shares nothing with anyone', async () => {
      held = await add(first)
      assert.equal(held.path, downloads)
      await fetchWhole(held)
      assert.equal(read(downloads, EPISODE), A.toString('latin1'))
      // The same release added again (taken off the list, its file left): the same fingerprint, the same place, nothing fetched.
      await forget(held)
      held = await add(first)
      assert.equal(held.path, downloads, 'the same release goes where it was')
      assert.equal(held.progress, 1, 'and its file is found whole')
      assert.ok(!held._separateFolder)
    })

    await ok('a re-release under the same name (other bytes) is written into a folder of its own; the first download\'s file keeps its bytes', async () => {
      const second = await add(rerelease)
      const folder = path.join(downloads, separate(rerelease))
      assert.equal(second.path, folder, 'the engine and the app read its folder from here')
      assert.deepEqual(second._separateFolder, { folder, because: EPISODE })
      await fetchWhole(second)
      assert.equal(read(folder, EPISODE), 'B'.repeat(60_000), 'its own bytes, in its own folder')
      assert.equal(read(downloads, EPISODE), A.toString('latin1'), 'the first download\'s file is as it was')
      assert.match(path.basename(folder), /^Show - 01 \(separate copy [0-9a-f]{8}\)$/, 'named after the release, saying what it is')
      // After a restart it is added with its saved folder: it stays there, and is not moved a second time.
      await forget(second)
      const again = await add(rerelease, { fresh: false, folder })
      assert.equal(again.path, folder)
      assert.equal(again.progress, 1)
    })

    if (FOLDS_CASE) {
      await ok('the same in other letter case: the file is the same file to this system, so the release is kept apart', async () => {
        const shouting = await release(EPISODE.toUpperCase(), bytes(60_000, 'C'))
        const torrent = await add(shouting)
        assert.equal(torrent.path, path.join(downloads, separate(shouting)))
        await fetchWhole(torrent)
        assert.equal(read(downloads, EPISODE), A.toString('latin1'))
      })
    }

    await ok('the same content under another fingerprint (same pieces, same files) shares the file, as before', async () => {
      const twin = await release(EPISODE, A, { private: true })
      assert.notEqual(twin.hash, first.hash)
      const torrent = await add(twin)
      assert.equal(torrent.path, downloads)
      assert.equal(torrent.progress, 1, 'the file on disk checks out for it too: nothing is fetched')
      assert.ok(!torrent._separateFolder)
      assert.equal(read(downloads, EPISODE), A.toString('latin1'))
    })

    await ok('the same content cut into other pieces cannot be proven the same from the two lists: a second copy in its own folder, never a changed file', async () => {
      const recut = await release(EPISODE, A, { pieceLength: PIECE * 2 })
      const torrent = await add(recut)
      assert.equal(torrent.path, path.join(downloads, separate(recut)))
      assert.equal(torrent.progress, 0, 'it starts from nothing there')
    })

    await ok('a v2 under its own name, and a batch that holds the episode already downloaded alone: each written where it was added', async () => {
      const v2 = await add(await release('Show - 01v2.mkv', bytes(60_000, 'D')))
      assert.equal(v2.path, downloads)
      const batch = await add(await release('Show [Batch]', [[EPISODE, A], ['Show - 02.mkv', bytes(40_000, 'E')]]))
      assert.equal(batch.path, downloads, 'the batch\'s episode is "Show [Batch]/Show - 01.mkv": another file')
      assert.equal(batch.progress, 0, 'so nothing of it is on disk yet: the episode is fetched again inside the batch')
      await fetchWhole(batch)
      assert.equal(read(downloads, EPISODE), A.toString('latin1'))
      assert.equal(read(downloads, 'Show [Batch]', EPISODE), A.toString('latin1'))
    })

    await ok('a finished download that is not loaded holds its files too: its top name, and its saved record proves the same content', async () => {
      // "Solo - 01.mkv" is finished and off the engine: only its row in the finished list and its saved record are left.
      const solo = await release('Solo - 01.mkv', bytes(50_000, 'S'))
      const loaded = await add(solo)
      await fetchWhole(loaded)
      await forget(loaded)
      engine.finished.rows.set(solo.hash, { name: solo.name, folder: downloads })
      writeFileSync(path.join(downloads, CACHE_FOLDER_NAME, solo.hash), bencode.encode({ info: bencode.decode(solo.file).info }))
      const other = await add(await release('Solo - 01.mkv', bytes(50_000, 'T')))
      assert.match(path.basename(other.path), /^Solo - 01 \(separate copy [0-9a-f]{8}\)$/)
      const twin = await add(await release('Solo - 01.mkv', bytes(50_000, 'S'), { private: true }))
      assert.equal(twin.path, downloads, 'the same content shares the file')
      assert.equal(twin.progress, 1)
      // A finished batch: the list keeps its top name only, so anything under that name is held.
      engine.finished.rows.set('f'.repeat(40), { name: 'Old [Batch]', folder: downloads })
      const under = await add(await release('Old [Batch]', [['Old - 01.mkv', bytes(20_000, 'O')], ['Old - 02.mkv', bytes(20_000, 'P')]]))
      assert.match(path.basename(under.path), /^Old \[Batch\] \(separate copy [0-9a-f]{8}\)$/)
      assert.equal(read(downloads, 'Solo - 01.mkv'), 'S'.repeat(50_000))
    })

    await ok('a folder of its own that is itself held (downloads made to sit there): the next name, and at the end the file is not written', async () => {
      const target = await release('Wanted - 01.mkv', bytes(30_000, 'W'))
      const victim = await add(target)
      await fetchWhole(victim)
      const attack = await release('Wanted - 01.mkv', bytes(30_000, 'X'))
      // Someone knows the fingerprint the attack will have, and holds the first folder it would be given.
      const squat = (length) => release(separateFolderName(attack.name, attack.hash.slice(0, length), true), [['Wanted - 01.mkv', bytes(30_000, 'Q')], ['x.txt', bytes(10, 'x')]])
      await add(await squat(8))
      const second = await add(attack)
      assert.equal(second.path, path.join(downloads, separate(attack, 16)), 'the longer name')
      await forget(second)
      await add(await squat(16))
      await add(await squat(40))
      const third = await add(attack)
      assert.deepEqual(third._unsafeFileGuard?.fileIndexes, [0], 'held everywhere: the file is refused, like a dangerous one')
      await fetchWhole(third)
      assert.equal(read(downloads, 'Wanted - 01.mkv'), 'W'.repeat(30_000))
      // The download that sits in that folder has fetched nothing yet: its file is still not there, so nothing was written for it.
      assert.ok(!existsSync(path.join(downloads, separate(attack, 40), 'Wanted - 01.mkv')), 'nothing was written into the held folder')
    })

    await ok('the same pieces with the files\' names swapped are not the same content', () => {
      const layout = (names) => ({ pieceLength: PIECE, hashes: ['a'.repeat(40), 'b'.repeat(40)], lengths: [PIECE, PIECE], paths: storePaths(downloads, names.map((name) => ({ path: `Pack/${name}`, length: PIECE }))) })
      assert.ok(sameLayout(layout(['one.mkv', 'two.mkv']), layout(['one.mkv', 'two.mkv'])))
      assert.ok(!sameLayout(layout(['one.mkv', 'two.mkv']), layout(['two.mkv', 'one.mkv'])))
      assert.ok(!sameLayout(layout(['one.mkv', 'two.mkv']), { ...layout(['one.mkv', 'two.mkv']), pieceLength: PIECE * 2 }))
      assert.ok(!sameLayout(layout(['one.mkv', 'two.mkv']), null))
    })

    await ok('what it costs: the time to settle one new download beside 300 loaded ones of 12 files each is printed', () => {
      const loaded = Array.from({ length: 300 }, (_, n) => ({
        infoHash: n.toString(16).padStart(40, '0'), path: downloads, store: {}, name: `Pack ${n}`, pieceLength: PIECE, _hashes: ['c'.repeat(40)],
        files: Array.from({ length: 12 }, (_, i) => ({ path: path.join(`Pack ${n}`, `Pack ${n} - ${i}.mkv`), length: 1000 }))
      }))
      const fake = { infoHash: 'e'.repeat(40), name: 'New Pack', pieceLength: PIECE, pieces: ['d'.repeat(40)], client: { torrents: loaded, finished: { rows: new Map() }, torrentPath: downloads } }
      const files = Array.from({ length: 12 }, (_, i) => ({ path: path.join('New Pack', `New Pack - ${i}.mkv`), length: 1000 }))
      let from = performance.now()
      assert.deepEqual(settleFolder(fake, downloads, files), { folder: downloads, moved: false })
      const apart = performance.now() - from
      // And one that names a file of the 300th: found, and kept apart.
      from = performance.now()
      const hit = settleFolder(fake, downloads, [{ path: path.join('Pack 299', 'Pack 299 - 3.mkv'), length: 1000 }, ...files])
      const found = performance.now() - from
      assert.equal(hit.moved, true)
      assert.equal(hit.because, 'Pack 299')
      console.log(`     beside 3,600 held files: ${apart.toFixed(0)} ms when none is named, ${found.toFixed(0)} ms when one is`)
      assert.ok(apart < 5000 && found < 5000)
    })
  })()])
  finished = true
  console.log(`held-files selftest: ${passed} passed`)
} catch (error) {
  console.error(error)
  process.exitCode = 1
  finished = true
} finally {
  clearTimeout(timeout)
  await Promise.all(clients.map((client) => new Promise((resolve) => client.destroy(resolve))))
  // The test's own folder: nothing in it is a link (none is made here), checked before it is removed.
  const links = []
  const walk = (dir) => { for (const entry of readdirSync(dir, { withFileTypes: true })) { if (entry.isSymbolicLink()) links.push(entry.name); else if (entry.isDirectory()) walk(path.join(dir, entry.name)) } }
  if (existsSync(root)) walk(root)
  if (!links.length && path.dirname(root) === path.resolve(tmpdir()) && path.basename(root).startsWith('shiru-held-files-')) rmSync(root, { recursive: true, force: true })
}
process.exit(process.exitCode || 0)
