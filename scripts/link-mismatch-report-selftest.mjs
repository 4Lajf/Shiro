// node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/link-mismatch-report-selftest.mjs
// The wrong-link report (common/modules/seasonal/grab/linkMismatchReportCore.js) and the client call that carries it
// (releaseIndexClient.js `postLinkMismatch`), against the server's route shape: POST /releases/{btih}/link-mismatch
// { answeredBtih, linkHost } (anime-release-index scripts/vps-server.mjs: 40 hex or null; a host name of a-z 0-9 . - or null; an
// unlisted release is answered 404).
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { createMismatchReporter, reportRequest, ONCE_PER_MS, KEEP } from '../common/modules/seasonal/grab/linkMismatchReportCore.js'
import { createReleaseIndexClient } from '../common/modules/seasonal/grab/releaseIndexClient.js'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const C = 'c'.repeat(40)
const mismatch = (expected = A, got = B, link = 'https://nyaa.si/download/1234567.torrent?user=someone') => ({ link, got, expected })

/** A stand-in install: storage that outlives a reporter, a clock, what was posted. */
function install () {
  const w = { stored: undefined, at: Date.parse('2026-11-12T03:00:00Z'), posts: [], fail: false }
  w.reporter = () => createMismatchReporter({
    post: async (btih, body) => { w.posts.push({ btih, body }); if (w.fail) throw new Error('down') },
    load: () => (w.stored === undefined ? undefined : structuredClone(w.stored)),
    save: (sent) => { w.stored = structuredClone(sent) },
    now: () => w.at
  })
  return w
}

// 1. What is sent: the release in the address, the fingerprint the link answered with, the link's host. Nothing else.
{
  const r = reportRequest(mismatch())
  assert.deepEqual(r, { btih: A, body: { answeredBtih: B, linkHost: 'nyaa.si' } })
  assert.ok(!JSON.stringify(r).includes('1234567') && !JSON.stringify(r).includes('someone'), 'no path and no query of the link')
  // The server's own rules, kept: upper case goes lower, an unreadable answer is null, a host it would refuse is null.
  assert.deepEqual(reportRequest(mismatch(A.toUpperCase(), B.toUpperCase())), { btih: A, body: { answeredBtih: B, linkHost: 'nyaa.si' } })
  assert.deepEqual(reportRequest(mismatch(A, null)).body, { answeredBtih: null, linkHost: 'nyaa.si' })
  assert.deepEqual(reportRequest(mismatch(A, 'not-a-fingerprint')).body.answeredBtih, null)
  assert.deepEqual(reportRequest(mismatch(A, B, 'not a link')).body.linkHost, null)
  assert.equal(reportRequest(mismatch('short')), null, 'a release with no fingerprint is not reported')
  assert.equal(reportRequest(null), null)
}

// 2. One request per mismatching click; a second click on the same release inside a day sends nothing; another release is its own.
{
  const w = install()
  assert.equal(w.reporter().report(mismatch()), true)
  assert.deepEqual(w.posts, [{ btih: A, body: { answeredBtih: B, linkHost: 'nyaa.si' } }])
  w.at += 60_000
  assert.equal(w.reporter().report(mismatch()), false, 'the same release a minute later (a new reporter: the memory is the storage)')
  assert.equal(w.reporter().report(mismatch(C, B)), true, 'another release')
  assert.equal(w.posts.length, 2)
  // After a day the same release may be reported again.
  w.at += ONCE_PER_MS
  assert.equal(w.reporter().report(mismatch()), true)
  assert.equal(w.posts.length, 3)
}

// 3. No retry storm: a send that fails is not sent again that day, and the failure reaches nobody.
{
  const w = install()
  w.fail = true
  assert.equal(w.reporter().report(mismatch()), true)
  await new Promise((resolve) => setTimeout(resolve, 0))
  for (let i = 0; i < 5; i++) { w.at += 1000; assert.equal(w.reporter().report(mismatch()), false) }
  assert.equal(w.posts.length, 1)
  // A sender that throws at once is survived too.
  const thrower = createMismatchReporter({ post: () => { throw new Error('no client') }, load: () => ({}), save: () => {} })
  assert.equal(thrower.report(mismatch()), true)
}

// 4. The memory stays small and drops what is older than a day; a clock set back does not block reports for ever.
{
  const w = install()
  w.stored = Object.fromEntries(Array.from({ length: KEEP + 50 }, (_, i) => [String(i).padStart(40, '0'), w.at - i * 1000]))
  w.stored[C] = w.at - 2 * ONCE_PER_MS
  w.reporter().report(mismatch())
  assert.equal(Object.keys(w.stored).length, KEEP)
  assert.ok(A in w.stored && !(C in w.stored))
  const back = install()
  back.stored = { [A]: back.at + 5 * ONCE_PER_MS }
  assert.equal(back.reporter().report(mismatch()), true, 'a stored time in the future is not a reason to stay silent')
  // Storage that holds something else is read as empty.
  const odd = install(); odd.stored = 'x'
  assert.equal(odd.reporter().report(mismatch()), true)
}

// 5. The client call: one POST to /releases/{btih}/link-mismatch on the server's address with exactly the two fields; it never
//    rejects; an http address that is not this computer is no server (the client is not made for it by the app's settings).
{
  const calls = []
  let answer = { ok: true, status: 200, json: async () => ({ ok: true }) }
  const client = createReleaseIndexClient({ base: 'https://server.example', fetch: async (url, init) => { calls.push({ url, init }); if (answer instanceof Error) throw answer; return answer } })
  assert.equal(await client.postLinkMismatch(A, { answeredBtih: B, linkHost: 'nyaa.si' }), true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, `https://server.example/releases/${A}/link-mismatch`)
  assert.equal(calls[0].init.method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].init.body), { answeredBtih: B, linkHost: 'nyaa.si' })
  assert.equal(calls[0].init.headers['content-type'], 'application/json')
  // The server's refusals and a dead network are a plain false; nothing is retried.
  answer = { ok: false, status: 404, json: async () => ({ error: 'the index does not list this release' }) }
  assert.equal(await client.postLinkMismatch(A, { answeredBtih: null, linkHost: null }), false)
  answer = new Error('network down')
  assert.equal(await client.postLinkMismatch(A, { answeredBtih: B, linkHost: 'nyaa.si' }), false)
  assert.equal(calls.length, 3, 'one request per call')
  // Not a fingerprint: nothing is sent.
  assert.equal(await client.postLinkMismatch('nope', { answeredBtih: B, linkHost: 'nyaa.si' }), false)
  assert.equal(calls.length, 3)
}

console.log('link-mismatch-report selftest: ok (5 cases)')
