// An OVA's or special's file numbered by its own kind word under an own title states that episode (`kindNumberedFileClaim` in
// benchmarkVerifier.js). Targets: the pack review's real ones (fixtures/reviewerPacks.fixtures.jsonl.gz).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import zlib from 'node:zlib'
import { verifyBenchmarkCandidate, statedEpisode } from './benchmarkVerifier.js'

const targets = new Map(zlib.gunzipSync(fs.readFileSync(new URL('./fixtures/reviewerPacks.fixtures.jsonl.gz', import.meta.url)))
  .toString('utf8').split('\n').filter(Boolean).slice(1).map((line) => JSON.parse(line)).map((row) => [row.id, row.target]))
const read = (id, file) => verifyBenchmarkCandidate({ title: file, isPack: false }, targets.get(id))

// 1. The reviewer's file, named by the OVA's own title and its kind word's number, proves its episode alone.
const residence = targets.get(98623) // Residence, OVA, 3 episodes
for (const [id, file] of [[98623, 'Residence OVA 01 -Inside a Twisted Mind- CENSORED English Hardsub 720p WEB x264 AAC - TMD-Group (OceanVeil).mkv'],
  [20568, "[izu & MiraiAnime] Angel's Feather - OVA #1 - Omen [DVD x265 10bit AC-3].mkv"]]) {
  assert.equal(read(id, file).verdict, 'verified', file)
}
assert.equal(statedEpisode('Residence OVA 02 -A Reward for Thinking- CENSORED English Hardsub 720p WEB x264 AAC - TMD-Group (OceanVeil).mkv', residence), 2)

// 2. Never past the count, never outside a file's own name.
assert.notEqual(statedEpisode('Residence OVA 04 -Extra- 720p.mkv', residence), 4, 'past its count')
// Another video of the episode (replay kind-a19eca31: the pack's `Extra/... OVA 1 Digest Video` was selected over `OVA #1 - Omen`).
assert.notEqual(read(20568, "[izu & MiraiAnime] Angel's Feather - OVA 1 Digest Video [DVD x265 10bit AC-3].mkv").verdict, 'verified', 'a digest')
assert.notEqual(read(98623, 'Residence OVA 01 Preview [720p].mkv').verdict, 'verified', 'a preview')
assert.notEqual(statedEpisode('Residence OVA 01-03 CENSORED 720p WEB', residence), 1, 'a release headline, no file')

// 3. A parent's head before the word, or a name the TV series shares, claims nothing: which of the parent's extras it is stays open.
for (const [id, file] of [[21279, '[DB]High School DxD BorN_-_SP01_(10bit_BD1080p_x265).mkv'], [100979, '[Judas] ACCA 13-ku Kansatsu-ka - SP01.mkv'],
  [20970, '[UCCUSS] Shouwa Genroku Rakugo Shinjuu 昭和元禄落語心中 OAD 第01話 「其ノ一 与太郎放浪篇」 (DVD 848x480p AVC AC3).mkv']]) {
  const reading = read(id, file)
  assert.notEqual(reading.verdict, 'verified', file)
  assert.ok(reading.evidence.includes('missing_explicit_episode'), `${file}: ${JSON.stringify(reading.evidence)}`)
}

console.log('kindNumberedFile selftest: ok')
