import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { equalsIgnoreCase } from './util.js'

// The original app's e248ea73 with the null-safe helper of 377e6856: a release hash that comes in capitals is the same
// download as the one on disk or seeding, and a missing hash never matches another missing one.
const hash = '0123456789abcdef0123456789abcdef01234567'
assert.equal(typeof equalsIgnoreCase, 'function', 'util.js gives equalsIgnoreCase')
assert.equal(equalsIgnoreCase(hash, hash.toUpperCase()), true, 'capitals match')
assert.equal(equalsIgnoreCase(hash.toUpperCase(), hash), true, 'either side')
assert.equal(equalsIgnoreCase(hash, hash.replace('0', '1')), false, 'another hash does not')
for (const [a, b] of [[undefined, undefined], [null, null], [null, undefined], [hash, undefined], [undefined, hash], ['', null]]) {
  assert.equal(equalsIgnoreCase(a, b), false, `missing: ${a} vs ${b}`)
}
assert.equal(equalsIgnoreCase('', ''), true, 'two empty strings are equal, as before')
assert.equal(equalsIgnoreCase(1, 1), true, 'a value that is not text compares as before')
assert.equal(equalsIgnoreCase('1', 1), false, 'text and number stay different')

// Every place the original changed compares hashes this way: no hash is compared with === or !== there any more.
const OPERAND = String.raw`[$\w][\w$]*(?:\??\.[\w$]+)*`
const CMP = new RegExp(`(${OPERAND}) (?:===|!==) (${OPERAND})`, 'g')
const HASHY = /(?:^|\.)(?:infoHash|fileHash|hash|_hash|activeHash)$|^(?:detail|h)$/
const files = [
  'common/components/TorrentButton.svelte',
  'common/modals/torrent/components/TorrentResults.svelte',
  'common/modules/anime/animehash.js',
  'common/modules/torrent.js'
]
// Our own code that the original never had compares hashes it made itself; these lines are left as they are.
const ours = [
  /seasonalProofSessionId/, /resumedAt/, /lockedFileHashes/, /replacing\.has/, /liveSeasonalFileMappings/, /typeof hash === 'string'/
]
const left = []
for (const file of files) {
  const lines = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8').split(/\r?\n/)
  lines.forEach((line, index) => {
    if (ours.some(rx => rx.test(line))) return
    for (const m of line.matchAll(CMP)) if (HASHY.test(m[1]) || HASHY.test(m[2])) left.push(`${file}:${index + 1}: ${m[0]}`)
  })
}
assert.deepEqual(left, [], 'hash comparisons that still mind the case of the letters')

console.log('equalsIgnoreCase selftest: ok')
