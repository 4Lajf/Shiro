// The extension handler's merge of results naming the same release (`dedupe`, extensionResults.js). Found in the real app on ERASED: Anime
// Tosho lists an NZB beside each torrent under the same info hash, the merge keyed by hash alone, and the torrent rows came out
// carrying the NZB URL as their link (26 of 33 rows failed to play from the modal). A torrent and an NZB are two ways to download one
// release: two rows, each with its own link. Rows with no hash are never merged under one empty key.
import assert from 'node:assert/strict'
import { dedupeResults, resultKey } from './resultDedupe.js'

const H = 'ab'.repeat(20)
const torrent = { title: '[Erai-raws] Boku dake ga Inai Machi - 01 [1080p].mkv', hash: H, link: 'https://nyaa.si/download/1.torrent', host: 'nyaa',
  seeders: 12, accuracy: 'medium' }
const nzb = { title: '[Erai-raws] Boku dake ga Inai Machi - 01 [1080p].mkv', hash: H, link: 'https://animetosho.org/storage/nzbs/0001/x.nzb',
  kind: 'nzb', host: 'animetosho', seeders: null, accuracy: 'high' }

// 1. One torrent and its NZB: two rows, each keeps its own link, whichever came first.
for (const order of [[torrent, nzb], [nzb, torrent]]) {
  const out = dedupeResults(order.map((r) => ({ ...r })))
  assert.equal(out.length, 2, 'a torrent and an NZB of one release stay two rows')
  assert.equal(out.find((r) => r.kind !== 'nzb').link, torrent.link, 'the torrent row keeps the torrent link')
  assert.equal(out.find((r) => r.kind === 'nzb').link, nzb.link)
}

// 2. Two torrent rows of one hash still merge into one, the nyaa link and live count kept.
const mirror = { ...torrent, link: 'https://feed.animetosho.org/x.torrent', host: 'animetosho', seeders: 30, accuracy: 'high' }
const merged = dedupeResults([{ ...torrent }, { ...mirror }])
assert.equal(merged.length, 1)
assert.equal(merged[0].link, torrent.link, 'the nyaa link stays')
assert.equal(merged[0].seeders, 12, 'nyaa\'s live count wins')

// 3. Rows with no hash are kept apart (by link), never collapsed together.
const hashless = dedupeResults([{ title: 'A', link: 'https://x/a.nzb', kind: 'nzb' }, { title: 'B', link: 'https://x/b.nzb', kind: 'nzb' }])
assert.equal(hashless.length, 2)
assert.notEqual(resultKey({ hash: H }), resultKey({ hash: H, kind: 'nzb' }))
assert.equal(resultKey({ hash: H.toUpperCase() }), resultKey({ hash: H }))

// 4. A Completed count no source stated stays unknown, never an invented 0 (owner); a stated count is kept, 0 included.
const completed = (downloads) => dedupeResults([{ ...torrent, downloads }])[0].downloads
for (const unknown of [undefined, null, '', -1, 'x', 1.5]) assert.equal(completed(unknown), null, `${JSON.stringify(unknown)} is unknown`)
assert.equal(completed(0), 0)
assert.equal(completed(7), 7)
assert.equal(completed('7'), 7)
// Merged: a stated count from either row is kept.
assert.equal(dedupeResults([{ ...torrent, downloads: undefined }, { ...mirror, downloads: 4 }])[0].downloads, 4)

console.log('resultDedupe selftest: ok')
