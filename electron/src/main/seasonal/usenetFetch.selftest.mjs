/**
 * Usenet download guards.
 *   node --import ./scripts/shiro-node-hooks.mjs electron/src/main/seasonal/usenetFetch.selftest.mjs
 *
 * The alias hook is required: this module pulls the shared torrent-safety guard through
 * `@/`, which is the whole point — the NZB path and the torrent path must refuse exactly
 * the same files, and they cannot drift if they share the implementation.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync, promises as fsPromises } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { downloadNzb, fileNameFromSubject, FAILURE_TEXT, ARTICLE_RETRIES } from './usenetFetch.js'
import { crc32 } from './yenc.js'
import { VIDEO_FILE_EXTENSIONS } from '../../../../common/modules/anime/videoFiles.js'
import { makePost, startFakeServer, deadPort, TEST_CERT } from './nntpFake.testkit.mjs'

/**
 * A minimal single-file NZB. Quotes are entity-escaped because an NZB writes the file name
 * inside an XML attribute — leaving them raw truncates the subject at the first one, which
 * silently produces an empty file name and makes every guard look like it passed.
 * @param {string} subject
 */
const nzb = (subject) => `<?xml version="1.0" encoding="iso-8859-1" ?>
<nzb xmlns="http://www.newzbin.com/DTD/2003/nzb">
<file poster="x@y.z" date="1700000000" subject="${subject.replace(/"/g, '&quot;')}">
<groups><group>alt.binaries.test</group></groups>
<segments><segment bytes="100" number="1">abc@news</segment></segments>
</file></nzb>`

assert.equal(fileNameFromSubject('[1/1] - "Show - 01.mkv" yEnc (1/1)'), 'Show - 01.mkv')

/**
 * Usenet needs the content guard most: it has no moderation, uploader reputation or reporting, articles persist for years,
 * and the candidate filter exempts NZB rows from the trusted-uploader requirement because a Nyaa badge does not exist there.
 * Tracker executables are rare only because uploads get flagged and removed within hours.
 *
 * `no_provider` is the pass signal: it means the payload cleared the content gate and got
 * as far as needing a configured server, which these cases deliberately do not supply.
 */
const cases = [
  ['executable', '[1/1] - "Show.S01E01.exe" yEnc (1/1)', 'unsafe_file'],
  ['script', '[1/1] - "installer.bat" yEnc (1/1)', 'unsafe_file'],
  ['double extension', '[1/1] - "Show - 01.mkv.exe" yEnc (1/1)', 'unsafe_file'],
  ['shortcut', '[1/1] - "watch.lnk" yEnc (1/1)', 'unsafe_file'],
  ['web page', '[1/1] - "read me.html" yEnc (1/1)', 'unsafe_file'],
  ['legit mkv', '[1/1] - "[Group] Show - 01 (1080p).mkv" yEnc (1/1)', 'no_provider'],
  ['legit mp4', '[1/1] - "Show.S01E01.1080p.mp4" yEnc (1/1)', 'no_provider'],
  ['archive', '[1/1] - "Show.S01E01.rar" yEnc (1/1)', 'needs_extraction']
]

for (const [name, subject, want] of cases) {
  const result = await downloadNzb({ nzb: nzb(subject), destDir: '.', server: {} })
  assert.equal(result.ok, false)
  assert.equal(result.reason, want, `${name}: expected ${want}, got ${result.reason}`)
}

// The gate runs before the provider check, so an unsafe payload is refused without ever
// opening a connection or fetching a byte.
const early = await downloadNzb({ nzb: nzb('[1/1] - "x.exe" yEnc (1/1)'), destDir: '.', server: { host: 'news.example' } })
assert.equal(early.reason, 'unsafe_file')
assert.match(early.detail, /x\.exe/)

/**
 * A selection (AutoGrab's proven episode files, NZB indexes) replaces "the largest file": the selected files are the payload, PAR2
 * left out, and every gate runs over all of them before anything is fetched.
 */
const post = (subjects) => `<nzb xmlns="http://www.newzbin.com/DTD/2003/nzb">${subjects.map((subject, i) =>
  `<file poster="x@y.z" date="1700000000" subject="${subject.replace(/"/g, '&quot;')}"><groups><group>a.b.test</group></groups>` +
  `<segments><segment bytes="${i === 0 ? 900 : 100}" number="1">m${i}@news</segment></segments></file>`).join('')}</nzb>`
const pack = post(['[1/5] - "Show - 02.mkv" yEnc (1/1)', '[2/5] - "Show - 01.mkv" yEnc (1/1)', '[3/5] - "Show - 01.par2" yEnc (1/1)',
  '[4/5] - "Show - 01.rar" yEnc (1/1)', '[5/5] - "Show - 01.scr" yEnc (1/1)'])
const selected = [
  ['the episode file and its repair set, not the largest file', [1, 2], 'no_provider'],
  ['an archive among the selection', [1, 3], 'needs_extraction'],
  ['an unsafe file among the selection', [1, 4], 'unsafe_file'],
  ['an index the NZB does not hold', [1, 9], 'bad_nzb'],
  ['repair data alone', [2], 'bad_nzb']
]
for (const [name, selectedFiles, want] of selected) {
  const result = await downloadNzb({ nzb: pack, destDir: '.', server: {}, selectedFiles })
  assert.equal(result.reason, want, `${name}: expected ${want}, got ${result.reason}`)
}
// Every video a post's selection takes (videoFiles.js) is one this downloads: it gets as far as asking for an account.
for (const ext of VIDEO_FILE_EXTENSIONS) assert.equal((await downloadNzb({ nzb: post([`[1/1] - "Show - 01.${ext}" yEnc (1/1)`]), destDir: '.', server: {} })).reason, 'no_provider', ext)
const unsafeFirst = await downloadNzb({ nzb: pack, destDir: '.', server: { host: 'news.example' }, selectedFiles: [1, 4] })
assert.equal(unsafeFirst.reason, 'unsafe_file', 'refused before any connection, the safe file included')

/**
 * Real downloads against a local fake server (nntpFake.testkit.mjs; nothing leaves the machine). Every case runs in its own empty
 * folder, and a failed case must leave that folder empty: no finished file and no `.part`.
 */
const base = mkdtempSync(join(tmpdir(), 'shiro-usenet-selftest-'))
let caseNo = 0
const folder = () => { const dir = join(base, `case${++caseNo}`); mkdirSync(dir); return dir }
const release = makePost()
const account = { user: 'viewer', pass: 'right' }
const serverFor = (fake, extra = {}) => ({ host: '127.0.0.1', port: fake.port, tls: false, ...account, connections: 3, ...extra })
/** @param {string} dir */
const leftover = (dir) => readdirSync(dir)
let checks = 0

try {
  // Every article present: the file lands under its own name in the folder, byte for byte, and progress reached the end.
  {
    const fake = await startFakeServer({ articles: release.articles, ...account })
    const dir = folder()
    const seen = []
    const result = await downloadNzb({ nzb: release.nzb, destDir: dir, server: serverFor(fake), onProgress: (p) => seen.push(p) })
    await fake.close()
    assert.equal(result.ok, true, `complete post downloads: ${JSON.stringify(result)}`)
    assert.equal(result.path, join(dir, 'Show - 01.mkv'))
    assert.deepEqual(leftover(dir), ['Show - 01.mkv'], 'only the finished file, no .part')
    const got = readFileSync(result.path)
    assert.equal(got.length, release.data.length)
    assert.equal(crc32(got), crc32(release.data), 'same bytes as posted')
    assert.ok(got.equals(release.data))
    assert.equal(result.bytes, release.data.length)
    assert.equal(seen.length, 5, 'one progress step per part')
    assert.equal(seen.at(-1).received, seen.at(-1).total, 'progress ends at the total')
    assert.ok(seen.every((p, i) => i === 0 || p.received >= seen[i - 1].received), 'progress only grows')
    checks++

    // The same release again: the first copy is kept and the new one gets " (1)".
    const fake2 = await startFakeServer({ articles: release.articles, ...account })
    const again = await downloadNzb({ nzb: release.nzb, destDir: dir, server: serverFor(fake2) })
    await fake2.close()
    assert.equal(again.ok, true)
    assert.equal(again.path, join(dir, 'Show - 01 (1).mkv'))
    assert.deepEqual(leftover(dir).sort(), ['Show - 01 (1).mkv', 'Show - 01.mkv'])
    checks++
  }

  // Some articles gone from the server: the missing reason, nothing left behind.
  {
    const fake = await startFakeServer({ articles: release.articles, ...account, missing: [`<${release.ids[3]}>`] })
    const dir = folder()
    const result = await downloadNzb({ nzb: release.nzb, destDir: dir, server: serverFor(fake) })
    await fake.close()
    assert.equal(result.ok, false)
    assert.equal(result.reason, 'incomplete')
    assert.equal(result.detail, FAILURE_TEXT.incomplete)
    assert.deepEqual(leftover(dir), [], 'no file and no .part after missing articles')
    checks++
  }

  // A wrong password: the login reason, no file, and no retry storm (each connection asks once).
  {
    const fake = await startFakeServer({ articles: release.articles, ...account })
    const dir = folder()
    const result = await downloadNzb({ nzb: release.nzb, destDir: dir, server: serverFor(fake, { pass: 'wrong' }) })
    await fake.close()
    assert.equal(result.reason, 'login_refused')
    assert.equal(result.detail, FAILURE_TEXT.login_refused)
    assert.deepEqual(leftover(dir), [])
    assert.equal(fake.stats.bodies, 0, 'nothing fetched without a login')
    assert.ok(fake.stats.refusedLogins <= 3, `one login try per connection (${fake.stats.refusedLogins})`)
    checks++
  }

  // A server that lets only 2 of 3 connections in: the turned-away connection retires and the download still completes.
  {
    const fake = await startFakeServer({ articles: release.articles, ...account, maxLogins: 2 })
    const dir = folder()
    const result = await downloadNzb({ nzb: release.nzb, destDir: dir, server: serverFor(fake) })
    await fake.close()
    assert.equal(result.ok, true, `over-the-limit connection is not a wrong password: ${JSON.stringify(result)}`)
    assert.ok(readFileSync(result.path).equals(release.data))
    checks++
  }

  // A one-connection account, two connections asked, and the line drops once: the second connection is turned away and retires, the
  // first reconnects (turned away too while the server still counts its old line), waits for its slot, and finishes the file.
  {
    const fake = await startFakeServer({ articles: release.articles, ...account, maxLogins: 1, slotHoldMs: 300, dropOnce: [`<${release.ids[1]}>`] })
    const dir = folder()
    const result = await downloadNzb({ nzb: release.nzb, destDir: dir, server: serverFor(fake, { connections: 2 }) })
    await fake.close()
    assert.equal(result.ok, true, `a single-connection account still completes: ${JSON.stringify(result)}`)
    assert.ok(readFileSync(result.path).equals(release.data))
    checks++
  }

  // The connection drops once in the middle of an article: that article is fetched again on a fresh connection and the file completes.
  {
    const fake = await startFakeServer({ articles: release.articles, ...account, dropOnce: [`<${release.ids[2]}>`] })
    const dir = folder()
    const result = await downloadNzb({ nzb: release.nzb, destDir: dir, server: serverFor(fake) })
    await fake.close()
    assert.equal(fake.stats.drops, 1, 'the server did drop the line once')
    assert.equal(result.ok, true, `one drop is retried: ${JSON.stringify(result)}`)
    assert.ok(readFileSync(result.path).equals(release.data))
    assert.deepEqual(leftover(dir), ['Show - 01.mkv'])
    checks++
  }

  // It drops every time: after the fixed retries, the connection reason and an empty folder.
  {
    const fake = await startFakeServer({ articles: release.articles, ...account, dropAlways: [`<${release.ids[2]}>`] })
    const dir = folder()
    const result = await downloadNzb({ nzb: release.nzb, destDir: dir, server: serverFor(fake) })
    await fake.close()
    assert.equal(result.reason, 'connection')
    assert.equal(result.detail, FAILURE_TEXT.connection)
    assert.equal(fake.stats.drops, ARTICLE_RETRIES + 1, 'first try plus the fixed retries, then it stops')
    assert.deepEqual(leftover(dir), [])
    checks++
  }

  // Encrypted, as providers serve on port 563: the server's certificate is checked. Trusted through the test's own authority (`ca`)
  // the file completes; without it the self-signed certificate is refused (nothing turns the check off) and nothing is fetched.
  {
    const fake = await startFakeServer({ articles: release.articles, ...account, tls: true })
    const dir = folder()
    const result = await downloadNzb({ nzb: release.nzb, destDir: dir, server: serverFor(fake, { tls: true, ca: TEST_CERT }) })
    assert.equal(result.ok, true, `encrypted download completes: ${JSON.stringify(result)}`)
    assert.ok(readFileSync(result.path).equals(release.data))
    assert.deepEqual(leftover(dir), ['Show - 01.mkv'])
    const untrusted = folder()
    const refused = await downloadNzb({ nzb: release.nzb, destDir: untrusted, server: serverFor(fake, { tls: true }), patience: { retryMs: 20, startMs: 100 } })
    await fake.close()
    assert.equal(refused.reason, 'connection', 'an untrusted certificate is refused')
    assert.ok(fake.stats.refusedHandshakes >= 1, 'the refusal was the certificate check')
    assert.deepEqual(leftover(untrusted), [])
    checks++
  }

  // The server cannot be reached for a while in the middle (a router that restarts): every try is refused at once. What was fetched
  // stays, and the rest comes once it is back.
  {
    const fake = await startFakeServer({ articles: release.articles, ...account, downAfter: 3, downMs: 600 })
    const dir = folder()
    const result = await downloadNzb({ nzb: release.nzb, destDir: dir, server: serverFor(fake), patience: { retryMs: 50, startMs: 100 } })
    await fake.close()
    assert.equal(result.ok, true, `a short outage is waited out: ${JSON.stringify(result)}`)
    assert.ok(readFileSync(result.path).equals(release.data))
    assert.ok(fake.stats.bodies <= release.ids.length + 3, `nothing that had come was fetched again (${fake.stats.bodies})`)
    checks++
  }

  // It stays away: the connection reason once the patience is over, and a cancel does not wait for that.
  {
    for (const [patience, cancelAfter, reason] of [[{ retryMs: 20, stallMs: 200 }, 0, 'connection'], [{ retryMs: 60_000, maxPauseMs: 60_000 }, 150, 'aborted']]) {
      const fake = await startFakeServer({ articles: release.articles, ...account, downAfter: 2, downMs: 60_000 })
      const dir = folder()
      const controller = new AbortController()
      if (cancelAfter) setTimeout(() => controller.abort(), cancelAfter)
      const result = await downloadNzb({ nzb: release.nzb, destDir: dir, server: serverFor(fake), patience, signal: controller.signal })
      await fake.close()
      assert.deepEqual([result.reason, leftover(dir)], [reason, []])
    }
    checks++
  }

  // A server that says in its greeting that the account is full: with some connections in, the others are left out for the rest of the
  // download, its second file too. With none free at all the reason names the connections.
  {
    const first = makePost({ name: 'Show - 03.mkv', seed: 31, parts: 12 })
    const second = makePost({ name: 'Show - 03.ass', seed: 32, size: 6000, parts: 6 })
    const both = first.nzb.replace('</nzb>', /<file[\s\S]*<\/file>/.exec(second.nzb)[0] + '</nzb>')
    const fake = await startFakeServer({ articles: new Map([...first.articles, ...second.articles]), ...account, greetFullAt: 2, delayMs: 10 })
    const result = await downloadNzb({ nzb: both, destDir: folder(), server: serverFor(fake, { connections: 6 }), selectedFiles: [0, 1], patience: { retryMs: 20 } })
    await fake.close()
    assert.deepEqual([result.ok, result.leftOut, result.paths?.length], [true, undefined, 2], JSON.stringify(result))
    assert.ok(fake.stats.turnedAway >= 4 && fake.stats.turnedAway <= 6, `the ones turned away do not ask on (${fake.stats.turnedAway})`)

    const taken = await startFakeServer({ articles: release.articles, ...account, maxLogins: 1 })
    const net = await import('node:net')
    const other = net.connect(taken.port, '127.0.0.1')
    await new Promise((resolve) => { other.on('data', (d) => { if (/^200/.test(d)) other.write('AUTHINFO USER viewer\r\n'); else if (/^381/.test(d)) other.write('AUTHINFO PASS right\r\n'); else resolve() }) })
    const dir = folder()
    const full = await downloadNzb({ nzb: release.nzb, destDir: dir, server: serverFor(taken), patience: { retryMs: 20, startMs: 100 } })
    other.destroy()
    await taken.close()
    assert.deepEqual([full.reason, full.detail, leftover(dir)], ['account_full', FAILURE_TEXT.account_full, []])
    assert.match(full.detail, /Connections/)
    checks++
  }

  // The account ends in the middle (it ran out, its password was changed): the login is refused from then on, in no words about
  // connections. That is said, and soon, not after the patience kept for a server that is away. A server that says nothing of
  // connections when a place is still counted as taken is waited for all the same.
  {
    const fake = await startFakeServer({ articles: release.articles, ...account, endsAfter: 2 })
    const dir = folder()
    const from = Date.now()
    const result = await downloadNzb({ nzb: release.nzb, destDir: dir, server: serverFor(fake), patience: { retryMs: 20, loginMs: 200, stallMs: 8_000 } })
    await fake.close()
    assert.deepEqual([result.reason, result.detail, leftover(dir)], ['login_refused', FAILURE_TEXT.login_refused, []])
    assert.ok(Date.now() - from < 4_000, `${Date.now() - from} ms`)
    const held = await startFakeServer({ articles: release.articles, ...account, maxLogins: 1, slotHoldMs: 300, fullSays: '502 access denied', dropOnce: [`<${release.ids[1]}>`] })
    const after = await downloadNzb({ nzb: release.nzb, destDir: folder(), server: serverFor(held, { connections: 2 }), patience: { retryMs: 50 } })
    await held.close()
    assert.equal(after.ok, true, JSON.stringify(after))
    checks++
  }

  // Nothing listening at all: the connection reason.
  {
    const dir = folder()
    const result = await downloadNzb({ nzb: release.nzb, destDir: dir, server: { host: '127.0.0.1', port: await deadPort(), tls: false, connections: 2 }, patience: { retryMs: 20, startMs: 100 } })
    assert.equal(result.reason, 'connection')
    assert.deepEqual(leftover(dir), [])
    checks++
  }

  // Cancel in the middle: every connection stops at once, the reason is "cancelled", and the .part is gone.
  {
    const fake = await startFakeServer({ articles: release.articles, ...account, delayMs: 150 })
    const dir = folder()
    const controller = new AbortController()
    let sawPart = false
    const result = await downloadNzb({
      nzb: release.nzb,
      destDir: dir,
      server: serverFor(fake, { connections: 1 }),
      signal: controller.signal,
      onProgress: (p) => {
        sawPart = sawPart || leftover(dir).includes('Show - 01.mkv.part')
        if (p.done === 2) controller.abort()
      }
    })
    // Counted, not timed (a wall-clock bound failed on a busy PC with no fault, 2026-11-10): when the download returns, at most the
    // article in flight at the cancel was asked for after the two done ones, so it did not wait for the rest of the post.
    const askedAtReturn = fake.stats.bodies
    await fake.close()
    assert.equal(sawPart, true, 'the download was being written to <name>.part in the folder')
    assert.equal(result.reason, 'aborted')
    assert.ok(release.ids.length > 3, 'the post has more articles than the cancel lets through')
    assert.ok(askedAtReturn <= 3, `cancel does not wait for the rest of the post (${askedAtReturn} of ${release.ids.length} articles asked when it returned)`)
    assert.equal(fake.stats.bodies, askedAtReturn, `no articles asked for after the cancel (${fake.stats.bodies})`)
    assert.deepEqual(leftover(dir), [], 'cancel leaves no file and no .part')
    checks++
  }

  // The disk fills up while writing: the free-space reason and the .part deleted.
  {
    const fake = await startFakeServer({ articles: release.articles, ...account })
    const dir = folder()
    let writes = 0
    const openFile = async (file, flags) => {
      const real = await fsPromises.open(file, flags)
      return {
        write: async (...args) => {
          if (++writes === 2) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
          return real.write(...args)
        },
        close: () => real.close()
      }
    }
    const result = await downloadNzb({ nzb: release.nzb, destDir: dir, server: serverFor(fake), openFile })
    await fake.close()
    assert.equal(result.reason, 'no_space')
    assert.equal(result.detail, FAILURE_TEXT.no_space)
    assert.deepEqual(leftover(dir), [], 'a full disk leaves no .part behind')
    checks++
  }

  // A disk that is already too small is refused before anything is fetched.
  {
    const fake = await startFakeServer({ articles: release.articles, ...account })
    const dir = folder()
    const result = await downloadNzb({ nzb: release.nzb, destDir: dir, server: serverFor(fake), freeSpace: async () => 1000 })
    await fake.close()
    assert.equal(result.reason, 'no_space')
    assert.equal(fake.stats.connections, 0, 'no connection for a download that cannot fit')
    checks++
  }

  // A part whose checksum does not match: damaged, never "downloaded", nothing left.
  {
    const bad = makePost({ badCrcPart: 4 })
    const fake = await startFakeServer({ articles: bad.articles, ...account })
    const dir = folder()
    const result = await downloadNzb({ nzb: bad.nzb, destDir: dir, server: serverFor(fake) })
    await fake.close()
    assert.equal(result.reason, 'corrupt')
    assert.deepEqual(leftover(dir), [])
    checks++
  }

  // The parts cover less than the size the post declares: not complete, so never renamed.
  {
    const short = makePost({ declaredSize: 400_000 })
    const fake = await startFakeServer({ articles: short.articles, ...account })
    const dir = folder()
    const result = await downloadNzb({ nzb: short.nzb, destDir: dir, server: serverFor(fake) })
    await fake.close()
    assert.equal(result.reason, 'corrupt')
    assert.deepEqual(leftover(dir), [])
    checks++
  }

  // A post of a video and its separate subtitle (listed first). The video is the episode: a subtitle that is gone from the server is left
  // out and said, the download counts. A video that fails, or a cancel, leaves the folder as it was, with what lay there before.
  {
    const video = makePost({ name: 'Show - 02.mkv', seed: 11 })
    const subtitle = makePost({ name: 'Show - 02.ass', seed: 12, size: 3000, parts: 2 })
    const both = subtitle.nzb.replace('</nzb>', /<file[\s\S]*<\/file>/.exec(video.nzb)[0] + '</nzb>')
    const articles = new Map([...subtitle.articles, ...video.articles])
    const get = async (o, more = {}) => {
      const fake = await startFakeServer({ articles, ...account, ...o })
      const dir = folder()
      writeFileSync(join(dir, 'Show - 02.mkv'), 'the viewer\'s own')
      const result = await downloadNzb({ nzb: both, destDir: dir, server: serverFor(fake, { connections: 1 }), selectedFiles: [0, 1], ...more })
      await fake.close()
      assert.equal(readFileSync(join(dir, 'Show - 02.mkv'), 'utf8'), 'the viewer\'s own')
      return { result, dir, left: leftover(dir).filter((name) => name !== 'Show - 02.mkv').sort() }
    }
    const whole = await get({})
    assert.deepEqual([whole.result.ok, whole.result.leftOut, whole.left], [true, undefined, ['Show - 02 (1).mkv', 'Show - 02.ass']])
    for (const [o, why] of [[{ missing: [`<${subtitle.ids[1]}>`] }, 'incomplete'], [{ dropAlways: [`<${subtitle.ids[0]}>`] }, 'connection']]) {
      const { result, dir, left } = await get(o)
      assert.deepEqual([result.ok, result.path, result.leftOut, left], [true, join(dir, 'Show - 02 (1).mkv'), why, ['Show - 02 (1).mkv']], 'the finished video is handed back, not left unsaid')
    }
    const noVideo = await get({ missing: [`<${video.ids[2]}>`] })
    assert.deepEqual([noVideo.result.reason, noVideo.left], ['incomplete', []])
    const controller = new AbortController()
    const cancelled = await get({}, { signal: controller.signal, onProgress: (p) => { if (p.done === video.ids.length + 1) controller.abort() } })
    assert.deepEqual([cancelled.result.reason, cancelled.left], ['aborted', []], 'a cancel after the video was finished is a cancel')
    checks++
  }

  // An account that cannot be used as it was typed is not trouble with the folder.
  for (const wrong of [{ port: 99999 }, { host: 'news example' }]) {
    const dir = folder()
    const result = await downloadNzb({ nzb: release.nzb, destDir: dir, server: { host: '127.0.0.1', port: 119, tls: false, ...wrong } })
    assert.deepEqual([result.reason, leftover(dir)], ['connection', []])
  }
  checks++

  // No download folder chosen: said in plain words before any connection, never a temporary folder.
  {
    const fake = await startFakeServer({ articles: release.articles, ...account })
    for (const destDir of [undefined, '', '   ']) {
      const result = await downloadNzb({ nzb: release.nzb, destDir, server: serverFor(fake) })
      assert.equal(result.reason, 'no_folder')
      assert.equal(result.detail, FAILURE_TEXT.no_folder)
    }
    await fake.close()
    assert.equal(fake.stats.connections, 0)
    checks++
  }

  // Every failure the viewer can see is in plain words (owner rule): no protocol or developer terms.
  for (const [reason, text] of Object.entries(FAILURE_TEXT)) {
    assert.doesNotMatch(text, /NNTP|IPC|yEnc|segment|article|socket|transport|provider|ENOSPC|NZB|CRC|checksum/i, `${reason}: "${text}"`)
  }
  checks++
} finally {
  rmSync(base, { recursive: true, force: true })
}

console.log(`usenetFetch: all checks passed (${checks} groups: downloads against a local server)`)
