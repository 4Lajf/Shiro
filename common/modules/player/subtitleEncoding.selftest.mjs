import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { decodeSubtitleBytes } from './subtitleEncoding.js'
import { downloadOnlineSubtitle } from './subtitleSearch.js'
import { renderDropPageHtml } from '../../../electron/src/main/remoteHost/dropPage.js'

/** Bytes of a text in a one-byte encoding, made from the decoder's own table. */
function encode (text, label) {
  const table = new Map()
  for (let code = 0; code < 256; code++) table.set(new TextDecoder(label).decode(Uint8Array.of(code)), code)
  return Uint8Array.from([...text], (ch) => {
    assert.ok(table.has(ch), `${label} has no ${ch}`)
    return table.get(ch)
  })
}
const srt = (line) => `1\r\n00:00:01,000 --> 00:00:04,000\r\n${line}\r\n`
const polish = srt('Zażółć gęślą jaźń. „Święta Łódź” – źle, ćma, ŚĆŻŹĄĘŃÓ…')

assert.equal(decodeSubtitleBytes(new TextEncoder().encode(polish)), polish, 'UTF-8')
assert.equal(decodeSubtitleBytes(encode(polish, 'windows-1250')), polish, 'Windows-1250')
const plainPolish = srt('Zażółć gęślą jaźń. Święta Łódź, źle, ćma, ŚĆŻŹĄĘŃÓ')
assert.equal(decodeSubtitleBytes(encode(plainPolish, 'iso-8859-2')), plainPolish, 'ISO-8859-2')
assert.equal(decodeSubtitleBytes(encode(srt('Co się stało?'), 'windows-1250')), srt('Co się stało?'), 'a few letters are enough')
for (const [text, label] of [['Où êtes-vous ? Ça va, très bien, à bientôt.', 'windows-1252'], ['¿Dónde está el niño? ¡Mañana será mejor!', 'windows-1252'], ['Schöne Grüße, bis später', 'windows-1252'], ['Привет, как дела? Всё хорошо.', 'windows-1251']]) {
  assert.equal(decodeSubtitleBytes(encode(srt(text), label)), srt(text), label)
}
// "こんにちは、せかい" in Shift_JIS.
assert.equal(decodeSubtitleBytes(Uint8Array.of(0x82, 0xb1, 0x82, 0xf1, 0x82, 0xc9, 0x82, 0xbf, 0x82, 0xcd, 0x81, 0x41, 0x82, 0xb9, 0x82, 0xa9, 0x82, 0xa2)), 'こんにちは、せかい')
assert.equal(decodeSubtitleBytes(Buffer.from('\ufeffZażółć', 'utf16le')), 'Zażółć', 'UTF-16 with a mark')
assert.equal(decodeSubtitleBytes(new TextEncoder().encode('\ufeffZażółć')), 'Zażółć', 'the UTF-8 mark is left out')
assert.equal(decodeSubtitleBytes(encode(polish, 'windows-1250').buffer), polish, 'an ArrayBuffer as File.arrayBuffer() gives it')
assert.equal(decodeSubtitleBytes(new Uint8Array()), '')

// A download from a subtitle site, plain and gzipped.
for (const body of [encode(polish, 'windows-1250'), gzipSync(encode(polish, 'windows-1250'))]) {
  const got = await downloadOnlineSubtitle('https://subs.example/a.srt', { fetchImpl: async () => new Response(body) })
  assert.deepEqual(got, { ok: true, content: polish })
}

// The phone page carries the same function: taken out of the page and run on its own, as the phone's browser runs it.
const page = renderDropPageHtml({ token: 't', deviceName: 'TV', serverName: 'PC', mode: 'subtitle' })
const source = /const decodeSubtitleBytes = (function[\s\S]*?\n?\});\n/.exec(page)?.[1]
assert.ok(source, 'the page has the decoder')
assert.equal(new Function(`return ${source}`)()(encode(polish, 'windows-1250')), polish)
assert.ok(page.includes('decodeSubtitleBytes(await chosenSub.arrayBuffer())'), 'and uses it')

console.log('subtitleEncoding selftest passed')
