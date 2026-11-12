// node --experimental-default-type=module common/modules/notification/plainNotice.selftest.mjs
// The feed notices of upstream's rss.js, said plainly as they are queued.
import assert from 'node:assert/strict'
import { plainNotice, plainNoticeMessage } from './plainNotice.js'

// Every line rss.js can build (its `message:` template), and what the viewer reads.
const lines = [
  ['Episode 5 (Sub) is out!', 'Episode 5 (Sub) is out.'],
  ['Episode 5 (Dub) is out!', 'Episode 5 (Dub) is out.'],
  ['The wait is over! Episode 12 (Sub) is out, this season is now ready to binge!', 'Episode 12 (Sub) is out. It is the last one of the season.'],
  // A film in several parts: upstream's prefix without its ending.
  ['The wait is over! Episode 3 (Dub) is out!', 'Episode 3 (Dub) is out.'],
  ['The Movie (Sub) is out!', 'The Movie (Sub) is out.'],
  ['Batch (Sub) is now ready to binge!', 'All episodes (Sub) are out.'],
  ['Batch (Dub) is now ready to binge!', 'All episodes (Dub) are out.'],
  ['Season 2 (Sub) is now ready to binge!', 'Season 2 (Sub) is out.']
]
for (const [from, to] of lines) assert.equal(plainNoticeMessage(from), to, from)

// Nothing else is touched: our own notices, other modules' lines, and what is not a string.
for (const other of ['Episode 5 is ready to watch · SubsPlease', 'Episode 5 can be downloaded now', 'Delayed · Episode 5 dub · Saturday, 14 November at 17:30', 'Newly announced.', '', 'is out!']) {
  assert.equal(plainNoticeMessage(other), other, other)
}
assert.equal(plainNoticeMessage(undefined), undefined)
assert.deepEqual(plainNoticeMessage(['a', 'b']), ['a', 'b'])

// The payload: a new object only when the message changed, every other field kept.
const feed = { id: 21, title: 'Show', message: 'Batch (Sub) is now ready to binge!', episode: undefined, dub: false }
assert.deepEqual(plainNotice(feed), { ...feed, message: 'All episodes (Sub) are out.' })
assert.equal(feed.message, 'Batch (Sub) is now ready to binge!', 'the caller\'s object is not changed')
const own = { id: 21, message: 'Episode 5 can be downloaded now' }
assert.equal(plainNotice(own), own)
assert.equal(plainNotice(null), null)

// No advert words are left in any plain line.
for (const [, to] of lines) assert.doesNotMatch(to, /binge|wait is over|!/i, to)

console.log(`plainNotice selftest: ok (${lines.length} feed lines)`)
