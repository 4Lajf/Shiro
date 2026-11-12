// What a Matroska file can make the app's reader hold (vendor/matroska-metadata and vendor/ebml-iterator, the app's own
// copies; security audit 2026-11-12). The reader runs in the engine on a file an untrusted release controls: it reads the
// tracks, chapters and fonts, and every subtitle line on its way to the player. Every length in the file is the file's word.
//
// The files here are built byte by byte in memory (no video, no network). Each case first shows what the file asks for, then
// that the reader does not give it: an element that says it is longer than the limit is passed over, a packed subtitle line
// is not unpacked past the limit, a file with no cluster is not kept, nesting stops, and whatever the reader meets, the
// bytes on their way to the player still arrive.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/matroska-limits-selftest.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Metadata, { LIMITS } from '../client/node_modules/matroska-metadata/src/index.js'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const here = path.dirname(fileURLToPath(import.meta.url))
const MB = 1024 * 1024

// --- Building a file --------------------------------------------------------------------------------------------------------
const ID = {
  EBML: '1a45dfa3', Segment: '18538067', SeekHead: '114d9b74', Seek: '4dbb', SeekID: '53ab', SeekPosition: '53ac',
  Info: '1549a966', TimecodeScale: '2ad7b1', Duration: '4489',
  Tracks: '1654ae6b', TrackEntry: 'ae', TrackNumber: 'd7', TrackType: '83', CodecID: '86', CodecPrivate: '63a2',
  ContentEncodings: '6d80', ContentEncoding: '6240', ContentCompression: '5034',
  Chapters: '1043a770', EditionEntry: '45b9', ChapterAtom: 'b6', ChapterTimeStart: '91', ChapterDisplay: '80', ChapString: '85',
  Attachments: '1941a469', AttachedFile: '61a7', FileName: '466e', FileMimeType: '4660', FileData: '465c',
  Cluster: '1f43b675', Timecode: 'e7', SimpleBlock: 'a3', BlockGroup: 'a0', Block: 'a1', BlockDuration: '9b'
}
/** A length as the file writes it (eight bytes). */
const size = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); b[0] = 0x01; return b }
/** One element. `says`: the length the file states, when that is not the length of what follows. */
const el = (id, content = Buffer.alloc(0), says = content.length) => Buffer.concat([Buffer.from(id, 'hex'), size(says), Buffer.isBuffer(content) ? content : Buffer.from(content)])
const all = (...parts) => Buffer.concat(parts)
const uint = (n, bytes = 1) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b.subarray(8 - bytes) }
const float = (n) => { const b = Buffer.alloc(8); b.writeDoubleBE(n); return b }
const seek = (id) => el(ID.Seek, all(el(ID.SeekID, Buffer.from(id, 'hex')), el(ID.SeekPosition, uint(1))))
const subtitleTrack = (number, { packed = false } = {}) => el(ID.TrackEntry, all(
  el(ID.TrackNumber, uint(number)), el(ID.TrackType, uint(0x11)), el(ID.CodecID, 'S_TEXT/ASS'), el(ID.CodecPrivate, '[Script Info]'),
  ...(packed ? [el(ID.ContentEncodings, el(ID.ContentEncoding, el(ID.ContentCompression, Buffer.alloc(0))))] : [])))
/** A subtitle line in a block group. @param {number} track @param {Buffer | string} payload */
const line = (track, payload) => el(ID.BlockGroup, all(el(ID.Block, all(Buffer.from([0x80 | track, 0, 0, 0]), Buffer.from(payload))), el(ID.BlockDuration, uint(100))))
const head = el(ID.EBML, Buffer.alloc(0))
const index = el(ID.SeekHead, all(seek(ID.Info), seek(ID.Tracks), seek(ID.Chapters), seek(ID.Attachments)))
const info = el(ID.Info, all(el(ID.TimecodeScale, uint(1000000, 3)), el(ID.Duration, float(1440000))))
const tracks = el(ID.Tracks, all(subtitleTrack(1), subtitleTrack(2, { packed: true })))
const chapters = el(ID.Chapters, el(ID.EditionEntry, el(ID.ChapterAtom, all(el(ID.ChapterTimeStart, uint(0)), el(ID.ChapterDisplay, el(ID.ChapString, 'Opening'))))))
const font = el(ID.AttachedFile, all(el(ID.FileName, 'font.ttf'), el(ID.FileMimeType, 'font/ttf'), el(ID.FileData, Buffer.alloc(1000, 7))))
/** The start of a file: everything before its clusters. `says`: what the segment states as its length (the rest of the file). */
const start = (...body) => all(head, Buffer.from(ID.Segment, 'hex'), size(2 ** 40), index, info, tracks, ...body)

/**
 * A file as the engine hands it to the reader: read from a place on, in pieces. `then` is what follows the given bytes for
 * ever (a file that goes on); `pulled` counts what the reader has taken.
 */
function fileOf (bytes, { piece = 64 * 1024, then = null } = {}) {
  const file = {
    name: 'made-up.mkv',
    pulled: 0,
    [Symbol.asyncIterator]: ({ start: from = 0 } = {}) => (async function * () {
      for (let at = from; at < bytes.length; at += piece) { const part = bytes.subarray(at, at + piece); file.pulled += part.length; yield part }
      while (then) { file.pulled += then.length; yield then }
    })()
  }
  return file
}
/** Send bytes through the reader as the player's stream does; returns what came out and the subtitle lines it found. */
async function play (reader, pieces) {
  const lines = []
  reader.on('subtitle', (subtitle, track) => lines.push({ track, text: subtitle.text }))
  let out = 0
  // eslint-disable-next-line no-unused-vars
  for await (const piece of reader.parseStream((async function * () { yield * pieces })())) out += piece.length
  await new Promise((resolve) => setTimeout(resolve, 20))
  return { out, lines }
}
const ASS = '0,0,Default,,0,0,0,,'

await ok('the reader the app loads is the vendored copy with the limits', () => {
  const pairs = [
    ['vendor/matroska-metadata/src/index.js', 'client/node_modules/matroska-metadata/src/index.js'],
    ['vendor/matroska-metadata/src/util.js', 'client/node_modules/matroska-metadata/src/util.js'],
    ['vendor/matroska-metadata/src/inflateWeb.js', 'client/node_modules/matroska-metadata/src/inflateWeb.js'],
    ['vendor/ebml-iterator/src/EbmlIteratorDecoder.js', 'client/node_modules/matroska-metadata/node_modules/ebml-iterator/src/EbmlIteratorDecoder.js'],
    ['vendor/ebml-iterator/src/models/tags/EbmlMasterTag.js', 'client/node_modules/matroska-metadata/node_modules/ebml-iterator/src/models/tags/EbmlMasterTag.js']
  ]
  for (const [vendored, installed] of pairs) {
    let installedText
    try { installedText = readFileSync(path.join(here, '..', installed), 'utf8') } catch (_) { installedText = readFileSync(path.join(here, '..', installed.replace('client/node_modules/matroska-metadata/node_modules/', 'node_modules/.pnpm/ebml-iterator@file+vendor+ebml-iterator/node_modules/')), 'utf8') }
    assert.equal(installedText, readFileSync(path.join(here, '..', vendored), 'utf8'), `${installed} is not ${vendored}: run the install again`)
  }
  assert.deepEqual(LIMITS, { element: 64 * MB, attachments: 256 * MB, subtitle: 8 * MB, subtitles: 1000000, attachmentFiles: 2000, depth: 64 })
})

await ok('an ordinary file reads as before: tracks, chapters, fonts, length, and its subtitle lines', async () => {
  const reader = new Metadata(fileOf(start(chapters, el(ID.Attachments, font))))
  const found = await reader.getTracks()
  assert.deepEqual(found.map((track) => [track.number, track.type, track._compressed, track.header]), [[1, 'ass', false, '[Script Info]'], [2, 'ass', true, '[Script Info]']])
  assert.deepEqual((await reader.getChapters()).map((chapter) => chapter.text), ['Opening'])
  const files = await reader.getAttachments()
  assert.deepEqual(files.map((file) => [file.filename, file.mimetype, file.data.length]), [['font.ttf', 'font/ttf', 1000]])
  assert.equal(await reader.getDuration(), 1440000)
  const cluster = all(Buffer.from(ID.Cluster, 'hex'), size(2 ** 40), el(ID.Timecode, uint(0)), el(ID.SimpleBlock, Buffer.alloc(5000, 1)), line(1, ASS + 'Hello'), line(2, deflateSync(Buffer.from(ASS + 'Packed hello'))))
  const { out, lines } = await play(reader, [cluster])
  assert.equal(out, cluster.length)
  assert.deepEqual(lines, [{ track: 1, text: 'Hello' }, { track: 2, text: 'Packed hello' }])
})

await ok('a packed subtitle line that unpacks past the limit is not unpacked: no line, no error, the next lines still come', async () => {
  const bomb = deflateSync(Buffer.alloc(64 * MB))
  assert.ok(bomb.length < 100 * 1024, `the packed line is ${bomb.length} bytes and asks for 64 MB`)
  const reader = new Metadata(fileOf(start()))
  await reader.getTracks()
  const cluster = all(Buffer.from(ID.Cluster, 'hex'), size(2 ** 40), el(ID.Timecode, uint(0)), line(2, bomb), line(2, Buffer.from('not packed at all')), line(1, ASS + 'After'))
  const before = process.memoryUsage().arrayBuffers
  const { out, lines } = await play(reader, [cluster])
  assert.equal(out, cluster.length, 'the bytes went on to the player')
  assert.deepEqual(lines, [{ track: 1, text: 'After' }])
  assert.ok(process.memoryUsage().arrayBuffers - before < 32 * MB, 'the 64 MB were never made')
  // The same rule in the copy a web build uses.
  const { inflateSync } = await import('../client/node_modules/matroska-metadata/src/inflateWeb.js')
  assert.equal(Buffer.from(inflateSync(deflateSync(Buffer.from('small')), { maxOutputLength: 100 })).toString(), 'small')
  assert.throws(() => inflateSync(bomb, { maxOutputLength: LIMITS.subtitle }), RangeError)
})

await ok('an element that says it is longer than the limit is passed over as it arrives, and what follows it is read', async () => {
  // A "frame" that states 80 MB, followed by 80 MB of bytes, then a subtitle line. The reader used to hold all of it.
  const says = 80 * MB
  const filler = Buffer.alloc(MB, 0x41)
  const first = all(Buffer.from(ID.Cluster, 'hex'), size(2 ** 40), el(ID.Timecode, uint(0)), Buffer.from(ID.SimpleBlock, 'hex'), size(says))
  const pieces = [first, ...Array.from({ length: 80 }, () => filler), line(1, ASS + 'After the long one')]
  const reader = new Metadata(fileOf(start()))
  await reader.getTracks()
  const before = process.memoryUsage().arrayBuffers
  let most = 0
  const watched = (async function * () { for (const piece of pieces) { most = Math.max(most, process.memoryUsage().arrayBuffers - before); yield piece } })()
  const lines = []
  reader.on('subtitle', (subtitle) => lines.push(subtitle.text))
  let out = 0
  for await (const piece of reader.parseStream(watched)) out += piece.length
  assert.equal(out, first.length + says + pieces.at(-1).length)
  assert.deepEqual(lines, ['After the long one'], 'the line after it is found')
  // What is measured is memory not yet given back, so it depends on when the collector runs: alone it reads 22.4 MB (four runs), and
  // once, inside the whole test chain, 24.4 MB (2026-11-12, a red run that was the old bound of 24, not the reader). With the
  // limit switched off the same case reads 231 MB. 40 tells the two apart with room on both sides.
  assert.ok(most < 40 * MB, `held at most ${(most / MB).toFixed(1)} MB while 80 MB went by`)
  // One within the limit is still held and read as before (a real frame is far smaller).
  assert.ok(5 * MB < LIMITS.element)
})

await ok('attachments that say they are longer than the limit: the file plays without them, and the rest of the file is not read to find out', async () => {
  const file = fileOf(start(Buffer.from(ID.Attachments, 'hex'), size(300 * MB)), { then: Buffer.alloc(MB, 0x41) })
  const reader = new Metadata(file)
  assert.equal((await reader.getTracks()).length, 2)
  const pulledBefore = file.pulled
  assert.deepEqual(await reader.getAttachments(), [])
  assert.ok(file.pulled - pulledBefore < 8 * MB, `read ${((file.pulled - pulledBefore) / MB).toFixed(1)} MB of a file that goes on for ever`)
  // More attached files than are handed on.
  const many = el(ID.Attachments, all(...Array.from({ length: LIMITS.attachmentFiles + 50 }, () => el(ID.AttachedFile, all(el(ID.FileName, 'f.ttf'), el(ID.FileData, Buffer.alloc(4)))))))
  assert.equal((await new Metadata(fileOf(start(many))).getAttachments()).length, LIMITS.attachmentFiles)
})

await ok('a file with no cluster in it is not kept in memory as it plays', async () => {
  const piece = Buffer.alloc(MB, 0x41)
  const reader = new Metadata(fileOf(start()))
  await reader.getTracks()
  const before = process.memoryUsage().arrayBuffers
  let out = 0
  // The same megabyte 300 times: nothing new is made on the way in, so whatever grows is what the reader keeps.
  for await (const got of reader.parseStream((async function * () { for (let i = 0; i < 300; i++) yield piece })())) out += got.length
  assert.equal(out, 300 * MB)
  const grown = process.memoryUsage().arrayBuffers - before
  assert.ok(grown < 32 * MB, `kept ${(grown / MB).toFixed(1)} MB of 300 MB`)
})

await ok('elements nested without end: the parse stops, the bytes still reach the player, and nothing is thrown at the engine', async () => {
  // A cluster as the reader expects one (so it starts reading), a line, and then 5,000 elements each inside the one before.
  const nested = all(Buffer.from(ID.Cluster, 'hex'), size(2 ** 40), el(ID.Timecode, uint(0)), line(1, ASS + 'Before'),
    ...Array.from({ length: 5000 }, () => all(Buffer.from(ID.Cluster, 'hex'), size(2 ** 40))))
  const reader = new Metadata(fileOf(start()))
  await reader.getTracks()
  const after = line(1, ASS + 'Not read any more')
  const { out, lines } = await play(reader, [nested, after])
  assert.equal(out, nested.length + after.length, 'every byte went on')
  assert.deepEqual(lines, [{ track: 1, text: 'Before' }], 'read up to the nesting, and not after it')
  // The same inside an element that is held whole (tracks inside tracks, 10,000 deep): the file has no tracks, and no fonts or chapters.
  let deep = Buffer.alloc(0)
  for (let i = 0; i < 10000; i++) deep = all(Buffer.from(ID.TrackEntry, 'hex'), size(deep.length), deep)
  const broken = new Metadata(fileOf(all(head, Buffer.from(ID.Segment, 'hex'), size(2 ** 40), index, info, el(ID.Tracks, deep), el(ID.Attachments, font))))
  assert.deepEqual(await broken.getTracks(), [])
  assert.deepEqual(await broken.getChapters(), [])
  // A file that is not Matroska at all.
  const noise = new Metadata(fileOf(Buffer.alloc(200000, 0x41)))
  assert.deepEqual(await noise.getTracks(), [])
  assert.deepEqual(await noise.getAttachments(), [])
  assert.deepEqual(await noise.getChapters(), [])
  assert.equal(await noise.getDuration(), undefined)
})

console.log(`matroska-limits selftest: ${passed} passed`)
process.exit(0)
