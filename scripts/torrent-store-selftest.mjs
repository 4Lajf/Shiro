// Cross-run .torrent store (.local/scripts/torrent-store.mjs) in a temp directory: no network.
// Checks: v1/v2/hybrid keys verified against the raw info span (not a re-encoding), mismatches and non-torrents rejected
// with nothing written, reads re-verify and quarantine a corrupt file, concurrent puts of one hash (same store, two
// stores, four processes) all succeed with one verified file and no temp files left.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import bencode from 'bencode'
import {
  createTorrentStore, torrentInfoHashes, verifyTorrent, parseInfoHashKey,
  TORRENT_STORE_HASH_MISMATCH, TORRENT_STORE_NOT_TORRENT, TORRENT_STORE_BAD_KEY, TORRENT_STORE_TOO_LARGE
} from '../.local/scripts/torrent-store.mjs'

const STORE_MODULE = new URL('../.local/scripts/torrent-store.mjs', import.meta.url).href
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))
const sha1 = (bytes) => crypto.createHash('sha1').update(bytes).digest('hex')
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex')
const pieces = (seed) => crypto.createHash('sha1').update(seed).digest()

function v1Torrent (name, size = 5) {
  return Buffer.from(bencode.encode({
    announce: 'udp://tracker.example:1337/announce',
    info: { length: size, name, 'piece length': 16384, pieces: pieces(name) }
  }))
}
function v2Info (name, hybrid) {
  const info = {
    'file tree': { [name]: { '': { length: 5, 'pieces root': crypto.createHash('sha256').update(name).digest() } } },
    'meta version': 2,
    name,
    'piece length': 16384
  }
  if (hybrid) Object.assign(info, { length: 5, pieces: pieces(name) })
  return info
}
const v2Torrent = (name, hybrid = false) => Buffer.from(bencode.encode({ announce: 'udp://tracker.example:1337/announce', info: v2Info(name, hybrid) }))
const rawInfoSpan = (bytes) => {
  const start = bytes.indexOf('4:infod') + 6
  return bytes.subarray(start, bytes.length - 1)
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'torrent-store-selftest-'))
const listFiles = (dir) => fs.readdirSync(dir, { recursive: true }).map(String).filter((file) => fs.statSync(path.join(dir, file)).isFile())
try {
  // ---- hashing ------------------------------------------------------------------------------------
  const one = v1Torrent('Show - 01.mkv')
  const oneHash = sha1(rawInfoSpan(one))
  assert.deepEqual(torrentInfoHashes(one), { v1: oneHash, v2: null, infoBytes: rawInfoSpan(one).length })
  assert.deepEqual(verifyTorrent(oneHash.toUpperCase(), one), [oneHash])
  // Info keys out of canonical order: the hash is over the stored bytes, not a re-encoding.
  const unsorted = Buffer.concat([
    Buffer.from('d8:announce3:url4:infod4:name1:x6:lengthi5e12:piece lengthi16384e6:pieces20:'), pieces('x'), Buffer.from('ee')
  ])
  const unsortedSpan = rawInfoSpan(unsorted)
  assert.equal(torrentInfoHashes(unsorted).v1, sha1(unsortedSpan))
  const reencoded = sha1(Buffer.from(bencode.encode(bencode.decode(unsorted).info)))
  assert.notEqual(reencoded, sha1(unsortedSpan))
  assert.throws(() => verifyTorrent(reencoded, unsorted), (error) => error.code === TORRENT_STORE_HASH_MISMATCH)
  const pure = v2Torrent('pure v2')
  const pureV2 = sha256(rawInfoSpan(pure))
  assert.deepEqual(torrentInfoHashes(pure), { v1: null, v2: pureV2, infoBytes: rawInfoSpan(pure).length })
  assert.throws(() => verifyTorrent(sha1(rawInfoSpan(pure)), pure), (error) => error.code === TORRENT_STORE_HASH_MISMATCH, 'a pure v2 file has no v1 identity')
  const hybrid = v2Torrent('hybrid', true)
  assert.deepEqual(verifyTorrent(sha256(rawInfoSpan(hybrid)), hybrid), [sha1(rawInfoSpan(hybrid)), sha256(rawInfoSpan(hybrid))])
  // A v2 key is only accepted for a file that declares meta version 2.
  assert.throws(() => verifyTorrent(sha256(rawInfoSpan(one)), one), (error) => error.code === TORRENT_STORE_HASH_MISMATCH)
  for (const bad of [Buffer.from('not bencode'), Buffer.from('li1ee'), Buffer.from('d4:name1:xe'), Buffer.concat([one, Buffer.from('x')]), one.subarray(0, one.length - 1), Buffer.from('d4:infoi5ee')]) {
    assert.throws(() => verifyTorrent(oneHash, bad), (error) => error.code === TORRENT_STORE_NOT_TORRENT)
  }
  for (const key of ['', 'abc', 'z'.repeat(40), oneHash + 'a']) assert.throws(() => parseInfoHashKey(key), (error) => error.code === TORRENT_STORE_BAD_KEY)

  // ---- put/get ------------------------------------------------------------------------------------
  const store = createTorrentStore({ root })
  assert.equal(await store.get(oneHash), null)
  assert.deepEqual(await store.put(oneHash, one), { keys: [oneHash], result: 'written' })
  assert.ok(fs.existsSync(path.join(root, 'v1', oneHash.slice(0, 2), `${oneHash}.torrent`)))
  assert.deepEqual(await store.get(oneHash), one)
  assert.deepEqual(await store.get(oneHash.toUpperCase()), one)
  assert.deepEqual(await store.put(oneHash, new Uint8Array(one)), { keys: [oneHash], result: 'already_stored' })
  const two = v1Torrent('Show - 02.mkv')
  await assert.rejects(store.put(oneHash, two), (error) => error.code === TORRENT_STORE_HASH_MISMATCH)
  await assert.rejects(store.put(sha1(rawInfoSpan(two)), Buffer.from('garbage')), (error) => error.code === TORRENT_STORE_NOT_TORRENT)
  assert.equal(await store.get(sha1(rawInfoSpan(two))), null, 'a rejected put writes nothing')
  const tiny = createTorrentStore({ root, maxBytes: 10 })
  await assert.rejects(tiny.put(oneHash, one), (error) => error.code === TORRENT_STORE_TOO_LARGE)
  // Hybrid: filed under both hashes; pure v2 under v2 only.
  const hybridKeys = (await store.put(sha1(rawInfoSpan(hybrid)), hybrid)).keys
  assert.deepEqual(await store.get(hybridKeys[1]), hybrid)
  assert.deepEqual(await store.get(hybridKeys[0]), hybrid)
  assert.deepEqual((await store.put(pureV2, pure)).keys, [pureV2])
  assert.deepEqual(await store.get(pureV2), pure)
  assert.ok(fs.existsSync(path.join(root, 'v2', pureV2.slice(0, 2), `${pureV2}.torrent`)))

  // ---- reads re-verify ------------------------------------------------------------------------------
  const file = store.pathFor(oneHash)
  const corrupted = Buffer.from(one)
  corrupted[corrupted.indexOf('Show - 01') + 6] ^= 1
  fs.writeFileSync(file, corrupted)
  assert.equal(await store.get(oneHash), null, 'a corrupt file is never served')
  assert.ok(!fs.existsSync(file), 'it is moved aside')
  assert.ok(fs.readdirSync(path.dirname(file)).some((name) => name.includes('.corrupt-')))
  fs.writeFileSync(file, corrupted)
  assert.deepEqual(await store.put(oneHash, one), { keys: [oneHash], result: 'written' }, 'a put replaces a corrupt file')
  assert.deepEqual(await store.get(oneHash), one)
  // A crashed writer's leftover temp file is invisible to readers.
  fs.writeFileSync(path.join(path.dirname(file), `.${oneHash}.torrent.999.1.x.tmp`), one.subarray(0, 10))
  assert.deepEqual(await store.get(oneHash), one)

  // ---- concurrent puts of one hash ------------------------------------------------------------------
  const many = v1Torrent('Concurrent Batch [1080p]', 123456)
  const manyHash = sha1(rawInfoSpan(many))
  const fresh = createTorrentStore({ root })
  const same = await Promise.all(Array.from({ length: 20 }, () => fresh.put(manyHash, many)))
  assert.equal(same.filter((row) => row.result === 'written').length, 1, 'one write per hash per store')
  assert.deepEqual(await fresh.get(manyHash), many)
  const third = v1Torrent('Two stores race')
  const thirdHash = sha1(rawInfoSpan(third))
  const storeA = createTorrentStore({ root })
  const storeB = createTorrentStore({ root })
  const raced = await Promise.all(Array.from({ length: 16 }, (_, i) => (i % 2 ? storeA : storeB).put(thirdHash, third)))
  assert.ok(raced.every((row) => row.keys[0] === thirdHash))
  assert.deepEqual(await storeA.get(thirdHash), third)
  // Four processes put the same hash at once.
  const fourth = v1Torrent('Four processes race', 777)
  const fourthHash = sha1(rawInfoSpan(fourth))
  const payload = path.join(root, 'payload.bin')
  fs.writeFileSync(payload, fourth)
  const child = `
    import fs from 'node:fs'
    const { createTorrentStore } = await import(${JSON.stringify(STORE_MODULE)})
    const store = createTorrentStore({ root: ${JSON.stringify(root)} })
    const bytes = fs.readFileSync(${JSON.stringify(payload)})
    const rows = await Promise.all(Array.from({ length: 8 }, () => store.put(${JSON.stringify(fourthHash)}, bytes)))
    process.stdout.write(JSON.stringify(rows.map((row) => row.result)))
  `
  const outputs = await Promise.all(Array.from({ length: 4 }, () => new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['--input-type=module', '-e', child], { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    proc.stdout.on('data', (chunk) => { out += chunk })
    proc.stderr.on('data', (chunk) => { err += chunk })
    proc.on('exit', (code) => code === 0 ? resolve(JSON.parse(out)) : reject(new Error(`child exited ${code}: ${err}`)))
  })))
  assert.equal(outputs.flat().length, 32)
  assert.ok(outputs.flat().filter((result) => result === 'written').length >= 1)
  assert.deepEqual(await createTorrentStore({ root }).get(fourthHash), fourth)
  fs.rmSync(payload)
  const leftovers = listFiles(root).filter((name) => name.endsWith('.tmp') && !name.includes('.999.1.x.tmp'))
  assert.deepEqual(leftovers, [], 'no temp files left behind')
  assert.equal(fresh.summary().written, 1)
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}

console.log('Torrent store selftest passed: v1/v2/hybrid keys verified on the raw info span, mismatches and non-torrents rejected unwritten, reads re-verify and quarantine corruption, concurrent puts (20 in one store, 2 stores, 4 processes) leave one verified file and no temp files.')
