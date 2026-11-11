/**
 * An NZB is checked before the app reads it (nzbLimits.js; security audit 2026-11-11, second pass, row 27): what a posting program
 * writes passes, and a text made to keep the reader busy is refused in one pass, with no part of it read.
 *   node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module common/modules/seasonal/grab/nzbLimits.selftest.mjs
 */
import assert from 'node:assert/strict'
import { nzbProblem, MAX_NZB_CHARS, MAX_NZB_FILES, MAX_NZB_SEGMENTS } from './nzbLimits.js'
import { parseNzb, trimNzb, nzbManifestFromXml } from './nzbManifest.js'

let passed = 0
const ok = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`) }
const timed = (fn) => { const from = performance.now(); const value = fn(); return { value, ms: performance.now() - from } }

const HEAD = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE nzb PUBLIC "-//newzBin//DTD NZB 1.1//EN" "http://www.newzbin.com/DTD/nzb/nzb-1.1.dtd">
<nzb xmlns="http://www.newzbin.com/DTD/2003/nzb">
<head><meta type="title">[Group] Show - 01 (1080p)</meta></head>
`
/** One posted file as a posting program writes it. */
const fileBlock = (name, segments, { index = 1, total = 1 } = {}) => `<file poster="poster &lt;p@example.com&gt;" date="1700000000" subject="[${index}/${total}] - &quot;${name}&quot; yEnc (1/${segments}) ${segments * 716800}">
<groups><group>alt.binaries.multimedia.anime.highspeed</group></groups>
<segments>
${Array.from({ length: segments }, (_, i) => `<segment bytes="739297" number="${i + 1}">${index.toString(36)}${i.toString(36)}abcdef0123456789@news.example.com</segment>`).join('\n')}
</segments>
</file>
`
const post = (files) => `${HEAD}${files.join('')}</nzb>\n`

ok('what a posting program writes is read: one episode, a season pack, a very large post', () => {
  const episode = post([fileBlock('[Group] Show - 01 (1080p).mkv', 520), fileBlock('[Group] Show - 01 (1080p).mkv.par2', 1, { index: 2, total: 2 })])
  assert.equal(nzbProblem(episode), null)
  assert.equal(parseNzb(episode).length, 2)
  assert.equal(nzbManifestFromXml(episode).files[0].path, '[Group] Show - 01 (1080p).mkv')
  // A text in a message id that needs no escaping, an upper-case tag, an empty groups list: still an NZB.
  assert.equal(nzbProblem(`${HEAD}<FILE subject="a &gt; b"><groups></groups><segments><SEGMENT bytes="1" number="1">a>b@c</SEGMENT></segments></FILE></nzb>`), null)
  // 1,500 files of 180 articles: 270,000 articles, about 25 MB of text.
  const big = post(Array.from({ length: 1500 }, (_, i) => fileBlock(`Show - ${i}.mkv`, 180, { index: i + 1, total: 1500 })))
  assert.ok(big.length > 20 * 1024 * 1024 && big.length < MAX_NZB_CHARS, `${big.length} characters`)
  const check = timed(() => nzbProblem(big))
  assert.equal(check.value, null)
  const read = timed(() => parseNzb(big))
  assert.equal(read.value.length, 1500)
  console.log(`     a ${(big.length / 1048576).toFixed(1)} MB post: checked in ${check.ms.toFixed(0)} ms, read in ${read.ms.toFixed(0)} ms`)
})

ok('a text that is not shaped like an NZB is refused, each for its reason', () => {
  const seg = '<segment bytes="1" number="1">a@b</segment>'
  const cases = {
    // The reader's patterns take time that grows with the square of these.
    'file openings with no closing tag': ['<nzb>' + '<file subject="x">'.repeat(2000), 'malformed'],
    'a file opened inside a file': [`<nzb><file subject="a"><file subject="b">${seg}</file></file></nzb>`, 'malformed'],
    'a closing tag with no file open': [`<nzb></file><file subject="a">${seg}</file></nzb>`, 'malformed'],
    'a closing tag not written exactly': [`<nzb><file subject="a">${seg}</file ></nzb>`, 'malformed'],
    'a tag that runs into the next': [`<nzb><file subject="a" <segments>${seg}</file></nzb>`, 'malformed'],
    'a tag never closed': [`<nzb><file subject="a">${seg}</file><meta `, 'malformed'],
    'article openings with no end': ['<nzb><file subject="a">' + '<segment '.repeat(2000) + '</file></nzb>', 'malformed'],
    'an article holding a tag': ['<nzb><file subject="a"><segment bytes="1" number="1"><b>a@b</b></segment></file></nzb>', 'malformed'],
    'an article never closed': ['<nzb><file subject="a"><segment bytes="1" number="1">a@b</file></nzb>', 'malformed'],
    'an article closed with a space': ['<nzb><file subject="a"><segment bytes="1" number="1">a@b</segment ></file></nzb>', 'malformed'],
    'an article with no id of its own': ['<nzb><file subject="a"><segment bytes="1" number="1"/></file></nzb>', 'malformed'],
    'an article with a very long text': [`<nzb><file subject="a"><segment bytes="1" number="1">${' '.repeat(1025)}</segment></file></nzb>`, 'malformed'],
    'a file left open at the end': [`<nzb><file subject="a">${seg}`, 'malformed'],
    'a comment holding a tag': [`<nzb><!-- <file> --><file subject="a">${seg}</file></nzb>`, 'malformed'],
    'more files than any post has': ['<nzb>' + `<file subject="a">${seg}</file>`.repeat(MAX_NZB_FILES + 1) + '</nzb>', 'too_many_files'],
    'more articles than any post has': ['<nzb><file subject="a">' + seg.repeat(MAX_NZB_SEGMENTS + 1) + '</file></nzb>', 'too_many_segments'],
    'longer than the app reads': ['<nzb>' + ' '.repeat(MAX_NZB_CHARS) + '</nzb>', 'too_large']
  }
  for (const [name, [text, reason]] of Object.entries(cases)) {
    const check = timed(() => nzbProblem(text))
    assert.equal(check.value, reason, name)
    assert.ok(check.ms < 3000, `${name}: checked in one pass (${check.ms.toFixed(0)} ms)`)
  }
  for (const nothing of ['', null, undefined, 42, {}, new Uint8Array(8)]) assert.equal(nzbProblem(nothing), 'empty')
  // At the limits themselves a post is still read.
  assert.equal(nzbProblem('<nzb>' + `<file subject="a">${seg}</file>`.repeat(MAX_NZB_FILES) + '</nzb>'), null)
  assert.equal(nzbProblem(`<nzb><file subject="a"><segment bytes="1" number="1">${'a'.repeat(1024)}</segment></file></nzb>`), null)
})

ok('why: the reader alone is kept busy by a small made-up text, and the check answers at once', () => {
  // 600 file openings with no closing tag in 1 MB: the reader starts over at each of them and runs to the end every time.
  const hostile = '<nzb>' + ('<file subject="x">' + ' '.repeat(1730)).repeat(600)
  assert.ok(hostile.length > 1_000_000 && hostile.length < 1_100_000)
  const check = timed(() => nzbProblem(hostile))
  assert.equal(check.value, 'malformed')
  const read = timed(() => parseNzb(hostile))
  assert.deepEqual(read.value, [], 'the reader finds no file in it, after all that')
  console.log(`     1 MB made-up text: checked in ${check.ms.toFixed(1)} ms, read without the check in ${read.ms.toFixed(0)} ms`)
  assert.ok(read.ms > check.ms * 5, `the reader (${read.ms.toFixed(0)} ms) takes many times the check (${check.ms.toFixed(1)} ms)`)
  // The same trick on the other pattern (trimNzb's test for an article with an id).
  const trim = timed(() => { try { return trimNzb(hostile, []) } catch (error) { return String(error) } })
  assert.ok(trim.ms > check.ms * 5, `trimNzb (${trim.ms.toFixed(0)} ms)`)
})

console.log(`nzbLimits selftest: ${passed} passed`)
