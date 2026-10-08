import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import bencode from 'bencode'
import parseTorrent from 'parse-torrent'
import { readRetainedManifest } from './tv-retained-metadata-index.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'shiru-tv-raw-evidence-'))
const bytes = bencode.encode({ info: { name: 'Cobalt Journey S01E01.mkv', length: 12, 'piece length': 16384, pieces: Buffer.alloc(20) } })
fs.writeFileSync(path.join(directory, 'episode.torrent'), bytes)
const parsed = await parseTorrent(bytes)
const manifest = { infoHash: parsed.infoHash, name: parsed.name, files: parsed.files.map(file => ({ path: file.path, length: file.length })) }
const record = { torrentEvidenceVersion: 'torrent-evidence-v1', torrentEvidencePath: 'episode.torrent',
  torrentSha256: sha(bytes), torrentBytes: bytes.length, manifest, manifestSha256: sha(JSON.stringify(manifest)) }
const result = await readRetainedManifest(directory, record, manifest.infoHash)
assert.deepEqual(result.manifest, manifest)
assert.equal(result.file, path.join(directory, 'episode.torrent'))
for (const overrides of [
  { torrentSha256: '0'.repeat(64) }, { torrentBytes: bytes.length + 1 },
  { manifestSha256: '0'.repeat(64) }, { torrentEvidencePath: '../episode.torrent' },
  { torrentEvidencePath: path.join(directory, 'episode.torrent') },
  { torrentEvidenceVersion: 'unsupported' }
]) await assert.rejects(readRetainedManifest(directory, { ...record, ...overrides }, manifest.infoHash))
await assert.rejects(readRetainedManifest(directory, record, 'a'.repeat(40)), /wrong_infohash/)
const altered = { ...manifest, files: [{ ...manifest.files[0], path: 'Other Work S01E01.mkv' }] }
await assert.rejects(readRetainedManifest(directory, { ...record, manifest: altered,
  manifestSha256: sha(JSON.stringify(altered)) }, manifest.infoHash), /projection_mismatch/)
await assert.rejects(readRetainedManifest(path.join(directory, 'other-segment'), record, manifest.infoHash), /ENOENT/)
console.log('PASS retained raw metadata: bytes/hash/length, exact manifest indexes, swapped infohash, altered path, and owning segment isolation')
