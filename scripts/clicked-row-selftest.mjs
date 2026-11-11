// A release the viewer clicks in the release window (Play, Download) is checked before the engine gets it
// (common/modules/seasonal/grab/clickedRow.js; coordinator 2026-11-11, owner rule: the safety checks always run): what the row's
// link answers with is kept only when it is that release's own .torrent; else the row's own magnet is used, never the link.
// The .torrent files are real ones, built and hashed here, read by the parser the app uses.
// Run: node --experimental-default-type=module scripts/clicked-row-selftest.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import bencode from 'bencode'
import parseTorrent from 'parse-torrent'
import { clickedRowPayload, bytesToBase64 } from '../common/modules/seasonal/grab/clickedRow.js'
import { LINK_MISMATCH_LINE, mismatchDetail, mismatchReport, mismatchOf } from '../common/modules/seasonal/grab/linkMismatch.js'

function torrentOf (name) {
  const sha1 = (data) => createHash('sha1').update(data).digest()
  const info = { length: 16384, name, 'piece length': 16384, pieces: sha1(Buffer.alloc(16384)) }
  return { bytes: new Uint8Array(bencode.encode({ info })), hash: sha1(bencode.encode(info)).toString('hex') }
}
const clicked = torrentOf('Clicked - 01.mkv')
const other = torrentOf('Another Release - 07.mkv')
const LINK = 'https://nyaa.si/download/1234567.torrent'
const row = (extra = {}) => ({ title: '[Grp] Clicked - 01 (1080p)', hash: clicked.hash, link: LINK, ...extra })
const magnetOf = async (id) => (typeof id === 'string' && id.startsWith('magnet:') ? (await parseTorrent(id)).infoHash : null)
/** A fetch that answers each link as told and counts the asks. */
const fetchWith = (answers) => {
  const asked = []
  const fetchImpl = async (url) => {
    asked.push(String(url))
    const a = answers[String(url)]
    if (a instanceof Error) throw a
    return a ? a() : new Response('not found', { status: 404 })
  }
  return { fetchImpl, asked }
}
const noWait = async () => {}

// The link answers with the clicked release's own .torrent: those bytes are what the engine gets.
{
  const { fetchImpl, asked } = fetchWith({ [LINK]: () => new Response(clicked.bytes) })
  const got = await clickedRowPayload(row(), { fetchImpl })
  assert.equal(got.kind, 'torrent_bytes')
  assert.deepEqual([...got.id], [...clicked.bytes])
  assert.deepEqual(asked, [LINK])
  assert.deepEqual([...Buffer.from(bytesToBase64(got.id), 'base64')], [...clicked.bytes], 'the bytes survive the hand-over to a play')
  assert.ok(!('mismatch' in got), 'a right answer: nothing to say')
}
// The link answers with ANOTHER release's .torrent (a wrong listing number): refused; the clicked release's own magnet instead.
{
  const { fetchImpl, asked } = fetchWith({ [LINK]: () => new Response(other.bytes) })
  const got = await clickedRowPayload(row(), { fetchImpl })
  assert.equal(got.kind, 'magnet')
  assert.equal(await magnetOf(got.id), clicked.hash)
  assert.notEqual(await magnetOf(got.id), other.hash)
  assert.deepEqual(asked, [LINK], 'asked once')
  // ...and it is not silent (owner 2026-11-11: "if that s the caes user or we wont ever know that the fingerprint doesnt match"):
  // the click hands back which link answered with which file, for the row's line, the raw view and the server's count.
  assert.deepEqual(got.mismatch, { link: LINK, got: other.hash, expected: clicked.hash })
  assert.equal(mismatchDetail(got.mismatch), `link ${LINK} answered with the file ${other.hash}; this release is ${clicked.hash}`)
  assert.deepEqual(mismatchReport(got.mismatch), { btih: clicked.hash, answeredBtih: other.hash, linkHost: 'nyaa.si' }, 'fingerprints and the host only')
  assert.ok(!/fingerprint|hash|magnet|torrent|mismatch/i.test(LINK_MISMATCH_LINE), LINK_MISMATCH_LINE)
  // The row's line: for this release while it carries that link; not for another release, and not once the link was put right.
  const seen = { [clicked.hash]: got.mismatch }
  assert.equal(mismatchOf(row(), seen), got.mismatch)
  assert.equal(mismatchOf(row({ link: `magnet:?xt=urn:btih:${clicked.hash}`, nyaaUrl: 'https://nyaa.si/view/1234567' }), seen), got.mismatch, 'the same listing by its page')
  assert.equal(mismatchOf(row({ hash: other.hash }), seen), null)
  assert.equal(mismatchOf(row({ link: 'https://nyaa.si/download/7654321.torrent' }), seen), null)
  assert.equal(mismatchOf(row({ link: 'https://nyaa.si/download/12345678.torrent' }), seen), null, 'a longer number is another listing')
  assert.equal(mismatchOf(row(), {}), null)
}
// The link is a missing page (404): the magnet, at once, with no second ask.
{
  const { fetchImpl, asked } = fetchWith({})
  const got = await clickedRowPayload(row(), { fetchImpl })
  assert.equal(got.kind, 'magnet')
  assert.equal(await magnetOf(got.id), clicked.hash)
  assert.deepEqual(asked, [LINK])
  assert.ok(!('mismatch' in got), 'a missing page is not a wrong file')
}
// A server error or no answer: a click waits for one try only, then the magnet (an unattended check tries three times).
for (const failing of [() => new Response('busy', { status: 503 }), new Error('network down')]) {
  const { fetchImpl, asked } = fetchWith({ [LINK]: failing })
  const got = await clickedRowPayload(row(), { fetchImpl, sleepImpl: noWait })
  assert.equal(got.kind, 'magnet')
  assert.equal(await magnetOf(got.id), clicked.hash)
  assert.equal(asked.length, 1)
}
// A second direct link of the row (a mirror) is asked when the first is wrong, and its right answer is taken.
{
  const mirror = 'https://animetosho.org/storage/torrent/abc/file.torrent'
  const { fetchImpl, asked } = fetchWith({ [LINK]: () => new Response(other.bytes), [mirror]: () => new Response(clicked.bytes) })
  const got = await clickedRowPayload(row({ mirrors: [{ url: mirror }] }), { fetchImpl })
  assert.equal(got.kind, 'torrent_bytes')
  assert.deepEqual(asked, [LINK, mirror])
}
// The row's link is its own magnet (a release only Anime Tosho lists, a local copy): that magnet, nothing asked.
{
  const { fetchImpl, asked } = fetchWith({})
  const own = `magnet:?xt=urn:btih:${clicked.hash}&dn=Clicked`
  const got = await clickedRowPayload(row({ link: own }), { fetchImpl })
  assert.deepEqual([got.kind, got.id], ['magnet', own])
  assert.deepEqual(asked, [])
}
// A row whose own magnet names another release contradicts itself: nothing is started.
{
  const got = await clickedRowPayload(row({ link: `magnet:?xt=urn:btih:${other.hash}` }), { fetchImpl: fetchWith({}).fetchImpl })
  assert.deepEqual([got.id, got.kind], ['', 'rejected'])
  assert.ok(got.error)
}
// A row with a hash and no link: its magnet. A row with no hash cannot be checked and goes as listed, as before.
{
  const got = await clickedRowPayload(row({ link: '' }), { fetchImpl: fetchWith({}).fetchImpl })
  assert.equal(await magnetOf(got.id), clicked.hash)
  assert.deepEqual(await clickedRowPayload({ title: 'x', link: LINK }, { fetchImpl: fetchWith({}).fetchImpl }), { id: LINK, kind: 'as_listed' })
  assert.deepEqual(await clickedRowPayload({ title: 'x', hash: 'not-a-hash', link: LINK }, { fetchImpl: fetchWith({}).fetchImpl }), { id: LINK, kind: 'as_listed' })
}

// The release window uses it for both clicks, and hands the engine nothing else.
const win = readFileSync(new URL('../common/modals/torrent/components/ReleaseSearch.svelte', import.meta.url), 'utf8')
assert.equal((win.match(/const payload = await clickedRowPayload\(result\)/g) || []).length, 2, 'Play and Download')
assert.ok(win.includes('add(bytes ? bytesToBase64(payload.id) : payload.id, asked, result.hash, undefined, bytes)'))
assert.ok(win.includes('stage(payload.id, asked, result.hash, undefined, served?.episodes, served?.opts)'))
assert.ok(!/\b(add|stage)\(result\.link\b/.test(win), 'no click hands the engine the row\'s link unchecked')
assert.equal((win.match(/if \(!payload\.id\) \{ startError = [^\n]+; return rowNotStarted\(\) \}/g) || []).length, 2, 'a refused row starts nothing and says so')
// A link that answered with another file is said before the right release is started, on Play and on Download.
assert.equal((win.match(/\n {4}linkAnsweredWrong\(payload\)\r?\n {4}(const bytes = |stage\()/g) || []).length, 2)
assert.ok(win.includes('toast.warning(LINK_MISMATCH_LINE, { raw: mismatchDetail(payload.mismatch), duration: 10_000 })'))
const card = readFileSync(new URL('../common/modals/torrent/components/TorrentCard.svelte', import.meta.url), 'utf8')
assert.ok(card.includes('<LinkNote {result} />'), "the release's row says so too")

console.log('clicked-row selftest: PASS')
