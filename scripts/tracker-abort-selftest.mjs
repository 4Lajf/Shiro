// A torrent removed while one of its trackers is still answering: the tracker client (bittorrent-tracker, patched in
// patches/bittorrent-tracker@11.2.3.patch) ends that request and nothing goes uncaught. Unpatched, every such tracker printed one
// uncaught "AbortError: The user aborted a request" in the torrent worker (seen 2026-11-09, six for one removed torrent): its
// request reads the answer's body after the destroy aborted it, in an async function nobody waits on.
//
// A tracker on this machine sends an answer's headers and then holds the body back; the client is destroyed while the body is
// being read. Nothing here depends on time: the destroy happens once the server has the request and has sent its headers, and
// the check runs once the client says it is destroyed and the held answer has been let go.
// Run: node scripts/tracker-abort-selftest.mjs
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

// As scripts/download-engine-selftest.mjs imports webtorrent: the copy the torrent worker (client/) uses.
const pkgUrl = new URL('../client/node_modules/bittorrent-tracker/', import.meta.url)
const { default: Client } = await import(new URL('client.js', pkgUrl).href)

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const uncaught = []
process.on('unhandledRejection', (error) => { uncaught.push(error) })
process.on('uncaughtException', (error) => { uncaught.push(error) })

try {
  await ok('the installed tracker client carries the patch (pnpm install applies patches/bittorrent-tracker@11.2.3.patch)', () => {
    const src = readFileSync(new URL('lib/client/http-tracker.js', pkgUrl), 'utf8')
    assert.match(src, /a torrent removed while a tracker's answer was being read aborts the read/, `not patched: ${pkgUrl.pathname}`)
  })

  await ok('a torrent removed while its tracker is still answering leaves nothing uncaught', async () => {
    let asked
    const askedNow = new Promise((resolve) => { asked = resolve })
    let release
    const held = new Promise((resolve) => { release = resolve })
    const server = createServer((req, res) => {
      // Headers now, the body never (until the test lets go): the client sits in its read of the body.
      res.writeHead(200, { 'content-type': 'text/plain', 'content-length': '1000' })
      res.write('d8:intervali')
      asked()
      held.then(() => res.destroy())
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const client = new Client({
      infoHash: 'a'.repeat(40),
      peerId: 'b'.repeat(40),
      announce: [`http://127.0.0.1:${server.address().port}/announce`],
      port: 6881
    })
    const errors = []
    client.on('error', (error) => errors.push(error))
    client.on('warning', () => {})
    client.start()
    await askedNow
    await new Promise((resolve) => client.destroy(resolve))
    release()
    await new Promise((resolve) => server.close(resolve))
    // Every callback the abort could reach has run by the end of these turns.
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(uncaught.map((error) => `${error?.name}: ${error?.message}`), [], 'nothing uncaught')
    assert.deepEqual(errors.map((error) => error?.message), [], 'and no error reported for a request the removal ended')
  })

  console.log(`tracker-abort selftest: ${passed} passed`)
  process.exit(0)
} catch (error) {
  console.error(error)
  process.exit(1)
}
