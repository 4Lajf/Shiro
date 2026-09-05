import assert from 'node:assert/strict'
import { parseTokyoToshoFeed } from '../electron/src/main/seasonal/tokyotoshoParse.js'
const xml = (description, link = 'https://nyaa.si/download/2002755.torrent') => `<rss><channel><item><title>Example - 01</title><link><![CDATA[${link}]]></link><description><![CDATA[${description}]]></description><guid>https://www.tokyotosho.info/details.php?id=2006471</guid></item></channel></rss>`
// Actual retained Tokyo response format; verify against an independent base32 fixture.
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const hex = '0123456789abcdef0123456789abcdef01234567'
const bits = [...Buffer.from(hex, 'hex')].map(byte => byte.toString(2).padStart(8, '0')).join('')
const base32 = bits.match(/.{5}/g).map(chunk => alphabet[parseInt(chunk, 2)]).join('')
assert.equal(parseTokyoToshoFeed(xml(`<a href="magnet:?xt=urn:btih:${base32}&tr=https://tracker.example">Magnet Link</a>`))[0].infoHash, hex)
assert.equal(parseTokyoToshoFeed(xml(`magnet:?xt=urn:btih:${base32.toLowerCase()}`))[0].infoHash, hex)
assert.equal(parseTokyoToshoFeed(xml(`magnet:?xt=urn:btih:${hex.toUpperCase()}`))[0].infoHash, hex)
assert.equal(parseTokyoToshoFeed(xml(`magnet:?xt=urn:btih:${base32}`, `magnet:?xt=urn:btih:${hex}`))[0].infoHash, hex)
assert.equal(parseTokyoToshoFeed(xml(`magnet:?xt=urn:btih:${'B'.repeat(32)}`, `magnet:?xt=urn:btih:${hex}`))[0].infoHash, '')
for (const malformed of [base32 + 'A', base32.slice(1), '0' + base32.slice(1), hex + 'a']) {
  assert.equal(parseTokyoToshoFeed(xml(`magnet:?xt=urn:btih:${malformed}`))[0].infoHash, '')
}
assert.equal(parseTokyoToshoFeed(xml('Size: 1.4GB'))[0].infoHash, '')
assert.equal(parseTokyoToshoFeed(xml(`Info Hash: ${hex}`))[0].infoHash, hex)
assert.throws(() => parseTokyoToshoFeed('<html>provider down</html>'), /invalid_tokyotosho/)
const categoryXml = category => xml(`magnet:?xt=urn:btih:${base32}`).replace('<title>', `<category><![CDATA[${category}]]></category><title>`)
for (const category of ['Music', 'Music Video', 'Manga', 'Drama', 'Hentai (Games)', '  MANGA  ', 'Music   Video']) {
  assert.deepEqual(parseTokyoToshoFeed(categoryXml(category)), [])
}
for (const category of ['Anime', 'Batch', 'Raws', 'Non-English', 'Hentai', '', 'Unknown New Category']) {
  assert.equal(parseTokyoToshoFeed(categoryXml(category)).length, 1)
}
assert.equal(parseTokyoToshoFeed(categoryXml('Anime').replace('Example - 01', 'Manga Music Video Show - 01')).length, 1, 'Titles do not determine media category')
assert.throws(() => parseTokyoToshoFeed(categoryXml('Manga').replace('Example - 01', '')), /invalid_tokyotosho/, 'Filtering does not hide malformed entries')
console.log('Tokyo parser base32 identity regression PASS')
