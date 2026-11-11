// What AutoGrab hands the torrent engine (torrentPayload.js) and where its links come from (torrentId.js): a link's answer is
// taken only when it is the picked release's own .torrent; otherwise a magnet for the picked hash, never the link itself.
// The .torrent files here are real ones, built and hashed in the test, and read by the same parser the app uses.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import bencode from 'bencode'
import { expectedInfoHashMagnet, normalizeTorrentInfoHash, resolveVerifiedTorrentStagePayload, validateAutoGrabStagePayload } from './torrentPayload.js'
import { directTorrentMetadataUrls, selectedTorrentV1InfoHash } from './torrentId.js'
import { servedTorrentMetadataUrl } from './servedTorrentUrl.js'

/** A one-file .torrent and its info hash. */
function torrentOf (name) {
  const sha1 = (data) => createHash('sha1').update(data).digest()
  const info = { length: 16384, name, 'piece length': 16384, pieces: sha1(Buffer.alloc(16384)) }
  return { bytes: new Uint8Array(bencode.encode({ info })), hash: sha1(bencode.encode(info)).toString('hex') }
}
const picked = torrentOf('Picked - 01.mkv')
const other = torrentOf('Other - 01.mkv')
const EXPECTED = picked.hash
const answer = (body, init = { status: 200 }) => new Response(body, init)
const noWait = async () => {}
const magnetFor = (hash) => new RegExp(`^magnet:\\?xt=urn:btih:${hash}`, 'i')

export async function torrentPayloadSelftest () {
  assert.equal(normalizeTorrentInfoHash(EXPECTED.toUpperCase()), EXPECTED)
  assert.equal(normalizeTorrentInfoHash('not-a-torrent-hash'), null)
  assert.equal(selectedTorrentV1InfoHash({ link: `magnet:?dn=Fixture&xt=urn:btih:${EXPECTED.toUpperCase()}` }), EXPECTED,
    'a row with only a magnet has that magnet\'s hash')
  assert.equal(selectedTorrentV1InfoHash({ infoHash: 'not-a-v1-hash', link: `magnet:?xt=urn:btih:${EXPECTED}` }), null,
    'a malformed stated hash is not replaced by the magnet\'s')

  // Where the links come from.
  const directUrl = 'https://nyaa.si/download/42'
  assert.deepEqual(
    directTorrentMetadataUrls({ link: directUrl, toshoUrl: 'https://animetosho.org/view/42', mirrors: [{ url: 'https://animetosho.org/storage/42.torrent' }, { url: directUrl }] }),
    [directUrl, 'https://animetosho.org/storage/42.torrent'], 'every direct .torrent link of the row, never a listing page or a duplicate')
  assert.deepEqual(directTorrentMetadataUrls({ link: 'https://nyaa.si/view/43?comment=1' }), ['https://nyaa.si/download/43.torrent'],
    'a Nyaa listing page gives its .torrent link')
  // The index server's hand-off (`answer.handoff.torrentUrl`) is used for the hash its answer delivered, only.
  const served = { delivered: { hash: EXPECTED, via: 'torrent' }, handoff: { torrentUrl: 'https://nyaa.si/download/42.torrent' } }
  assert.equal(servedTorrentMetadataUrl(served, EXPECTED), 'https://nyaa.si/download/42.torrent')
  assert.equal(servedTorrentMetadataUrl(served, EXPECTED.toUpperCase()), 'https://nyaa.si/download/42.torrent', 'hash case does not matter')
  assert.equal(servedTorrentMetadataUrl(served, 'b'.repeat(40)), null, 'another release than the delivered one gets no served URL')
  assert.equal(servedTorrentMetadataUrl({ ...served, handoff: { torrentUrl: 'https://nyaa.si/view/42' } }, EXPECTED), null, 'a listing page is no .torrent')
  assert.equal(servedTorrentMetadataUrl({ ...served, handoff: null }, EXPECTED), null)
  assert.equal(servedTorrentMetadataUrl(null, EXPECTED), null)
  const enqueueSource = readFileSync(new URL('./enqueue.js', import.meta.url), 'utf8')
  assert.match(enqueueSource, /servedTorrentMetadataUrl\(releaseIndexClient\(\)\?\.answer\(target\), hash\)/, 'enqueue puts the served hand-off first')
  assert.doesNotMatch(enqueueSource, /toshoByHash/, 'enqueue asks Anime Tosho for no hash itself')

  // The engine's own check of what it is handed.
  assert.deepEqual(await validateAutoGrabStagePayload(picked.bytes, EXPECTED), { ok: true, kind: 'torrent_bytes' })
  assert.deepEqual(await validateAutoGrabStagePayload(picked.bytes.buffer, EXPECTED.toUpperCase()), { ok: true, kind: 'torrent_bytes' })
  assert.deepEqual(await validateAutoGrabStagePayload(other.bytes, EXPECTED), { ok: false, kind: 'torrent_bytes', reason: 'torrent_infohash_mismatch' })
  assert.deepEqual(await validateAutoGrabStagePayload(Uint8Array.from({ length: 32 }, (_, i) => i), EXPECTED), { ok: false, kind: 'torrent_bytes', reason: 'torrent_infohash_unreadable' })
  const magnet = `magnet:?xt=urn:btih:${EXPECTED}&tr=${encodeURIComponent('udp://listing.example/announce')}`
  assert.deepEqual(await validateAutoGrabStagePayload(magnet, EXPECTED), { ok: true, kind: 'magnet' })
  assert.deepEqual(await validateAutoGrabStagePayload(`magnet:?xt=urn:btih:${other.hash}`, EXPECTED), { ok: false, kind: 'magnet', reason: 'magnet_infohash_mismatch' })
  assert.deepEqual(await validateAutoGrabStagePayload('magnet:?dn=no-hash', EXPECTED), { ok: false, kind: 'magnet', reason: 'magnet_infohash_unreadable' })
  assert.deepEqual(await validateAutoGrabStagePayload(directUrl, EXPECTED), { ok: false, kind: 'unverified', reason: 'stage_payload_unverified' }, 'a link is refused')
  assert.equal((await validateAutoGrabStagePayload(picked.bytes, '')).reason, 'expected_infohash_missing')
  assert.equal((await validateAutoGrabStagePayload(picked.bytes, 'zz')).reason, 'expected_infohash_invalid')

  // The link answers with the picked release's .torrent: its bytes are staged.
  const asked = []
  const direct = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, {
    fetchImpl: async (url, options) => { asked.push([url, options.redirect]); return answer(picked.bytes) }
  })
  assert.deepEqual(asked, [[directUrl, 'follow']])
  assert.equal(direct.kind, 'torrent_bytes')
  assert.deepEqual(direct.payload, picked.bytes)

  // It answers with another release's .torrent, or with something that is none: neither is staged, the picked hash's magnet is.
  for (const body of [other.bytes, 'an error page']) {
    const signals = []
    const swapped = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, { fetchImpl: async (_url, { signal }) => { signals.push(signal); return answer(body) }, title: 'Fixture' })
    assert.equal(swapped.kind, 'magnet')
    assert.match(String(swapped.payload), magnetFor(EXPECTED))
    assert.equal(signals.length, 1, 'an answer that is not the release is not asked for again')
    assert.equal(signals[0].aborted, true, 'and its request is ended')
  }

  // No picked hash: nothing is asked and nothing is staged.
  let hashless = 0
  const missing = await resolveVerifiedTorrentStagePayload(directUrl, '', { fetchImpl: async () => { hashless++; return answer(picked.bytes) } })
  assert.deepEqual([missing.payload, missing.kind, missing.error, hashless], ['', 'rejected', 'expected_infohash_missing', 0])

  // The release's own magnet: staged as it is (it carries the listing's trackers) and never fetched; after its direct links.
  const never = async () => { throw new Error('a magnet is not fetched') }
  assert.deepEqual(await resolveVerifiedTorrentStagePayload(magnet, EXPECTED, { fetchImpl: never }), { payload: magnet, kind: 'magnet' })
  let before = 0
  const first = await resolveVerifiedTorrentStagePayload(magnet, EXPECTED, { directUrls: [directUrl], fetchImpl: async () => { before++; return answer(picked.bytes) } })
  assert.deepEqual([first.kind, before], ['torrent_bytes', 1], 'a direct link is asked before the magnet is used')
  const kept = await resolveVerifiedTorrentStagePayload(magnet, EXPECTED, { directUrls: [directUrl], fetchImpl: async () => answer('gone', { status: 404 }) })
  assert.deepEqual(kept, { payload: magnet, kind: 'magnet' }, 'with no link answering, the release\'s own magnet')
  // A magnet naming another hash than the picked one: the row contradicts itself, nothing is staged.
  assert.deepEqual(await resolveVerifiedTorrentStagePayload(`magnet:?xt=urn:btih:${other.hash}`, EXPECTED, { fetchImpl: never }),
    { payload: '', kind: 'rejected', error: 'magnet_infohash_mismatch' })

  // A failure that may pass is tried again, up to three times, with a growing pause; one that will not pass is not.
  const pauses = []
  let busy = 0
  const retried = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, {
    fetchImpl: async () => (++busy === 1 ? answer('busy', { status: 503 }) : answer(picked.bytes)),
    sleepImpl: async (ms) => { pauses.push(ms) }
  })
  assert.deepEqual([retried.kind, busy, pauses], ['torrent_bytes', 2, [400]])
  for (const [status, tries, waits] of [[503, 3, [400, 800]], [429, 3, [400, 800]], [404, 1, []], [403, 1, []]]) {
    const signals = []
    const waited = []
    const failed = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, { fetchImpl: async (_url, { signal }) => { signals.push(signal); return answer('no', { status }) }, sleepImpl: async (ms) => { waited.push(ms) } })
    assert.deepEqual([failed.kind, signals.length, waited], ['magnet', tries, waits], `HTTP ${status}`)
    assert.ok(signals.every((signal) => signal.aborted), 'each refused request is ended')
  }
  let down = 0
  const unreachable = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, { fetchImpl: async () => { down++; throw new TypeError('fetch failed') }, sleepImpl: noWait })
  assert.deepEqual([unreachable.kind, down], ['magnet', 3], 'a network error')
  // No answer in time: the request is ended, and tried again like any failure that may pass.
  let waited = 0
  const silent = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, {
    timeoutMs: 5,
    fetchImpl: async (_url, { signal }) => { waited++; return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })) },
    sleepImpl: noWait
  })
  assert.deepEqual([silent.kind, waited], ['magnet', 3])

  // Every direct link of the release is asked before the magnet.
  const alternateUrl = 'https://nyaa.si/download/43'
  const order = []
  const alternate = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, {
    directUrls: [alternateUrl, directUrl],
    fetchImpl: async (url) => { order.push(url); return answer(picked.bytes, { status: url === directUrl ? 404 : 200 }) }
  })
  assert.deepEqual([alternate.kind, order], ['torrent_bytes', [directUrl, alternateUrl]])

  // An answer longer than a .torrent is not taken. One that states such a length is not read at all: here the body itself is the
  // picked release's .torrent and would be taken if it were read.
  let stated = 0
  let read = 0
  const statedLong = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, {
    maxBytes: 4096,
    fetchImpl: async () => { stated++; return { ok: true, status: 200, headers: { get: (name) => (name === 'content-length' ? '5000' : null) }, body: { getReader: () => { read++; return new Response(picked.bytes).body.getReader() } } } }
  })
  assert.deepEqual([statedLong.kind, stated, read], ['magnet', 1, 0])
  // One that states no length is read up to the limit and no further: of three pieces, the third is never asked for.
  assert.ok(picked.bytes.byteLength > 64)
  let pieces = 0
  const piecemeal = { getReader: () => ({ read: async () => { pieces++; return pieces <= 3 ? { done: false, value: picked.bytes.subarray(0, 40) } : { done: true } } }) }
  let unstated = 0
  const unstatedLong = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, { maxBytes: 64, fetchImpl: async () => { unstated++; return { ok: true, status: 200, headers: { get: () => null }, body: piecemeal } } })
  assert.deepEqual([unstatedLong.kind, unstated, pieces], ['magnet', 1, 2])
  // One with no stream cannot be read within a limit: not read, and not asked for again.
  let streamless = 0
  const noStream = await resolveVerifiedTorrentStagePayload(directUrl, EXPECTED, { fetchImpl: async () => { streamless++; return { ok: true, status: 200, headers: { get: () => null }, body: null } }, sleepImpl: async () => { throw new Error('no pause: it is not tried again') } })
  assert.deepEqual([noStream.kind, streamless], ['magnet', 1])

  // A link that is no known .torrent address is never asked.
  const unknown = await resolveVerifiedTorrentStagePayload('https://example.test/download?id=42', EXPECTED, {
    fetchImpl: async () => { throw new Error('an unknown address is not fetched') }, title: 'Fixture', trackers: ['udp://tracker.example/announce']
  })
  assert.equal(unknown.kind, 'magnet')
  assert.match(String(unknown.payload), magnetFor(EXPECTED))
  assert.match(String(unknown.payload), /dn=Fixture/)
  assert.match(String(unknown.payload), /tr=udp%3A%2F%2Ftracker\.example%2Fannounce/)
  assert.equal(expectedInfoHashMagnet('not a hash'), '')
  assert.equal((expectedInfoHashMagnet(EXPECTED, { trackers: Array.from({ length: 40 }, (_, i) => `udp://t${i}.example/announce`) }).match(/&tr=/g) || []).length, 24, 'at most 24 trackers')
}

if (process.argv[1] && new URL(import.meta.url).pathname === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).pathname) {
  await torrentPayloadSelftest()
  console.log('torrent payload identity self-test passed')
}
