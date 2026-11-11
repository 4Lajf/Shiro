/**
 * The built-in Usenet downloader against a hostile NZB (security audit 2026-11-11, second pass, row 27): a message id with a
 * line break is never sent to the provider, a file that comes to no name is refused, and a part that claims more than the post
 * holds is refused before anything is written there. A local fake server; no real provider.
 *   node --import ./scripts/shiru-node-hooks.mjs electron/src/main/seasonal/usenetGuards.selftest.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { downloadNzb } from './usenetFetch.js'
import { NntpConnection, isMessageId } from './nntp.js'
import { makePost, startFakeServer, yencPart } from './nntpFake.testkit.mjs'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const base = mkdtempSync(join(tmpdir(), 'shiru-usenet-guards-'))
/** Every file under a folder, with its size. @param {string} dir @returns {Array<[string, number]>} */
const filesUnder = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? filesUnder(join(dir, e.name)) : [[join(dir, e.name), statSync(join(dir, e.name)).size]])
const nzbOf = (name, segments) => `<?xml version="1.0" encoding="iso-8859-1" ?>
<nzb xmlns="http://www.newzbin.com/DTD/2003/nzb">
<file poster="x@y.z" date="1700000000" subject="${`[1/1] - "${name}" yEnc (1/${segments.length})`.replace(/"/g, '&quot;')}">
<groups><group>alt.binaries.test</group></groups>
<segments>${segments.map(([id, bytes], i) => `<segment bytes="${bytes}" number="${i + 1}">${id}</segment>`).join('')}</segments>
</file></nzb>`

try {
  await ok('a message id is one printable word; a line break, a space or a control character makes it none', () => {
    for (const id of ['part1.7@fake', '<part1.7@fake>', 'a$b-c_d.e+f@news.example.com']) assert.equal(isMessageId(id), true, id)
    for (const id of ['a@b\r\nQUIT', 'a@b\nDATE', 'a@b DATE', 'a@b\tx', 'a@b\u0000', '<a@b>\r\nPOST', 'a<b>@c', '', '<>', 'x'.repeat(251), null, 42]) assert.equal(isMessageId(id), false, JSON.stringify(id))
  })

  await ok('an id carrying a second command is never sent: the provider hears nothing', async () => {
    const release = makePost({ parts: 1 })
    const server = await startFakeServer({ articles: release.articles })
    try {
      const conn = new NntpConnection({ host: '127.0.0.1', port: server.port, tls: false })
      await conn.connect()
      await assert.rejects(conn.body(`${release.ids[0]}\r\nDATE`), (error) => error?.code === 'ARTICLE_MISSING')
      await assert.rejects(conn.body('a@b\r\nPOST'), (error) => error?.code === 'ARTICLE_MISSING')
      assert.deepEqual(server.stats.commands, [], 'no line reached the server')
      // The connection is still good for a real article.
      assert.ok((await conn.body(release.ids[0])).length > 0)
      assert.deepEqual(server.stats.commands, ['BODY'])
      conn.destroy()
    } finally {
      await server.close()
    }
  })

  await ok('a file that comes to no name is refused and nothing is written, in the folder or beside it', async () => {
    const dir = join(base, 'names', 'downloads')
    mkdirSync(dir, { recursive: true })
    for (const name of ['..', '.', '. .', '...']) {
      const result = await downloadNzb({ nzb: nzbOf(name, [['abc@news', 100]]), destDir: dir, server: { host: '127.0.0.1', port: 9, tls: false } })
      assert.deepEqual([result.ok, result.reason], [false, 'unsafe_file'], JSON.stringify(name))
    }
    assert.deepEqual(filesUnder(dirname(dir)), [], 'nothing beside the download folder either')
  })

  await ok('a part that claims a place far past what the post holds is refused before anything is written there', async () => {
    const dir = join(base, 'far')
    mkdirSync(dir)
    const data = Buffer.alloc(20_000, 0x41)
    const FAR = 50_000_000
    // One article that says: I am bytes 50,000,001.. of a 50,020,000-byte file.
    const article = yencPart({ data, name: 'Show - 01.mkv', size: FAR + data.length, part: 1, total: 1, begin: FAR + 1 })
    const server = await startFakeServer({ articles: new Map([['<far@fake>', article]]) })
    try {
      const result = await downloadNzb({ nzb: nzbOf('Show - 01.mkv', [['far@fake', article.length]]), destDir: dir, server: { host: '127.0.0.1', port: server.port, tls: false, connections: 1 } })
      assert.deepEqual([result.ok, result.reason], [false, 'corrupt'])
      assert.ok(filesUnder(dir).every(([, size]) => size < 1_000_000), `no file grew to the claimed place: ${JSON.stringify(filesUnder(dir))}`)
    } finally {
      await server.close()
    }
  })

  await ok('parts that disagree about the size of their file are refused; an honest post still downloads whole', async () => {
    const dir = join(base, 'honest')
    mkdirSync(dir)
    const release = makePost({ name: 'Show - 02.mkv', size: 120_000, parts: 3 })
    const server = await startFakeServer({ articles: release.articles })
    try {
      const good = await downloadNzb({ nzb: release.nzb, destDir: dir, server: { host: '127.0.0.1', port: server.port, tls: false, connections: 2 } })
      assert.equal(good.ok, true, JSON.stringify(good))
      assert.deepEqual(filesUnder(dir).map(([file, size]) => [file.slice(dir.length + 1), size]), [['Show - 02.mkv', 120_000]])
    } finally {
      await server.close()
    }
    const mixedDir = join(base, 'mixed')
    mkdirSync(mixedDir)
    const a = makePost({ name: 'Show - 03.mkv', size: 120_000, parts: 3, seed: 11 })
    const b = makePost({ name: 'Show - 03.mkv', size: 120_000, parts: 3, seed: 11, declaredSize: 110_000 })
    // Part 2 comes from a post that declares another size for the same file.
    const articles = new Map(a.articles)
    articles.set(`<${a.ids[1]}>`, b.articles.get(`<${b.ids[1]}>`))
    const mixed = await startFakeServer({ articles })
    try {
      const result = await downloadNzb({ nzb: a.nzb, destDir: mixedDir, server: { host: '127.0.0.1', port: mixed.port, tls: false, connections: 1 } })
      assert.deepEqual([result.ok, result.reason], [false, 'corrupt'])
    } finally {
      await mixed.close()
    }
  })

  console.log(`usenetGuards selftest: ${passed} passed`)
} finally {
  // Only the exact directory returned by mkdtemp.
  if (dirname(base) === resolve(tmpdir()) && basename(base).startsWith('shiru-usenet-guards-')) rmSync(base, { recursive: true, force: true })
}
