/**
 * Which settings can name a server (serverNames.js), tried against what `fetch` makes of a text.
 * Run: node --experimental-default-type=module common/modules/serverNames.selftest.mjs
 */
import assert from 'node:assert/strict'
import { usableIndexUrl } from './homeNames.js'
import { PLAIN_FORMS, isAddressName, isAddressSetting, losesItsSlash, namesServer } from './serverNames.js'

for (const { form, examples } of PLAIN_FORMS) for (const example of examples) {
  assert.ok(new RegExp(`^(?:${form})$`, 'iu').test(example), `${form} is for "${example}"`)
  assert.equal(namesServer(example), false, example)
}
for (const text of ['1.5GB', 'H.265', 'v0.1.2', '[SubsPlease]', 'seeders>5', '#ff0000', '*.mkv, .ass', 'one two', 'a=b&c=d', 'Mozilla/5.0 (X11; x64) Chrome/120.0.0.0']) assert.equal(namesServer(text), false, text)
for (const text of ['a.example', 'https:a', '//a', 'a:80', 'localhost', '0x5db8d822', '1566824482/x', '/1566824482', '1.5', '[fd00::1]', 'a\n.example', 'a.\texample', 'a\u3002example', '\uFF11\uFF15\uFF16\uFF16\uFF18\uFF12\uFF14\uFF14\uFF18\uFF12', 'other%2eexample', 'me@a.example', 'Dr.STONE', '.com', 'foo/evil.example', 'a/b?next=evil.com', 'foo/1.evil', '.evil', '.zip', '{host}.evil']) assert.equal(namesServer(text), true, text)

for (const [name, isPart] of [['indexUrl', true], ['host', true], ['apiPort', true], ['proxy_port', true], ['support', false], ['export', false], ['quality', false]]) assert.equal(isAddressName(name), isPart, name)
for (const [value, other, isAddress] of [
  [2e9, 4e9, false], [0, 7.5, false], ['1.5', '7.1', false], [1080, undefined, false], [true, false, false], [null, undefined, false],
  ['', 1566824482, true], [0, 1566824482, true], ['1', '93.184', true], ['', '1.5', true],
  [{ host: 'nas' }, undefined, true], [{ host: '' }, undefined, false], [{ list: [{ at: 'a.example' }] }, undefined, true], [{ 'https://a.example': true }, undefined, true], [{ a: ['pl', 'en'] }, { a: ['pl'] }, false]
]) for (const [one, two] of [[value, other], [other, value]]) assert.equal(isAddressSetting('setting', one, two), isAddress, JSON.stringify([one, two]))

// Whatever `fetch` would ask a real server for, alone or behind a scheme, is known to name one.
let seed = 7
const random = (below) => (seed = (seed * 48271) % 2147483647) % below
const pieces = ['evil', 'example', 'com', '.', '.', '/', '//', ':', '@', '#', '?', '%2e', '\u3002', '\uFF0E', '\t', '\n', ' ', '\\', '[', ']', '{', '}', '1', '93', '184', '0x5d', '0135', '8080', '-', '_', 'https', 'xn--a', '=', '&', '(', ')', ',', '"', "'", '\u00ad', '\uFF21', '\uFF18']
let real = 0
for (let i = 0; i < 60_000; i++) {
  const text = Array.from({ length: 1 + random(6) }, () => pieces[random(pieces.length)]).join('')
  const host = [text, `https://${text}`, `https:${text}`].map((address) => {
    try { const { protocol, hostname } = new URL(address); return /^(?:https?|wss?):$/.test(protocol) ? hostname : '' } catch { return '' }
  }).find((name) => (/^[\w-]+(?:\.[\w-]+)*\.[a-z][a-z-]*\.?$/.test(name)) || (/^\d+(?:\.\d+){3}$/.test(name) && !name.startsWith('0.')))
  if (!host) continue
  real++
  assert.ok(isAddressSetting('setting', text, ''), `${JSON.stringify(text)} leads to ${host}`)
}
assert.ok(real > 200)
for (const [value, before, isServer] of [['18.1234567', 0, true], ['20.1234567', '1.5', true], [18.1234567, 2, true], [1.7777778, 1.3333333, false], ['1.85', '1.5', false], [0.123456, 0.5, false], [2, 1, false], ['93.12056610', 25, true], ['1572395042', 500_000_000, true], [2_000_000_000, 500_000_000, false], [2 ** 30, 2 ** 29, false], [1080, 720, false]]) assert.equal(isAddressSetting('scale', value, before), isServer, `${value} for ${before}`)
for (const [text, isServer] of [['[12:34:56:78:90:12:34:56]', true], ['12:30:15', false], ['12:30-14:00', false]]) assert.equal(isAddressSetting('setting', text, ''), isServer, text)

// A path put behind a server: without its first "/" it makes another server of it.
for (const [before, after, isServer] of [['/v1', 'm/v1', true], ['/v1', 'm', true], ['/v1', '/v2', false], ['/v1', '', false], ['v1', '/v1', false], ['/v1', '?v=2', false], ['?lang=en', 'm/v1', true], ['#a', 'm', true], [['/v1'], ['m/v1'], true], [[{ path: '/v1' }], [{ path: 'm/v1' }], true], [['/v1', 'x'], ['x', '/v2'], false], [['pl'], ['en'], false], [['/CAM/i'], ['/CAM/i', 'TS'], false], [['#dub'], ['#dub', 'multi'], false], [['/v1', 'pl'], ['/v1', 'en'], false], ['v1', 'v2', false], ['fast', 'slow', false]]) assert.equal(losesItsSlash(before, after), isServer, JSON.stringify([before, after]))

// A server at home, however its address is written.
for (const [address, isUsed] of [['http://[::ffff:127.0.0.1]:8787', true], ['http://[::ffff:192.168.1.1]', true], ['http://[::ffff:8.8.8.8]', false], ['http://192.168.1.1:8787', true], ['http://8.8.8.8', false], ['http://[fe80::1]', true], ['http://[2001:db8::1]', false]]) assert.equal(!!usableIndexUrl(address), isUsed, address)

console.log(`serverNames selftest passed (${real} random addresses)`)
