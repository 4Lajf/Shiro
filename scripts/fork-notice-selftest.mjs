// node --experimental-default-type=module scripts/fork-notice-selftest.mjs
// The note that this app is a fork (common/modules/forkNoticeCore.js): shown only when Donate is pressed, and the original author's
// support page opens only from the note's own button.
import assert from 'node:assert/strict'
import { createForkNotice, FORK_NOTICE, ORIGINAL_SUPPORT_URL } from '../common/modules/forkNoticeCore.js'

/** A stand-in app: what was shown and which pages were opened. */
function app () {
  const w = { shown: [], opened: [] }
  w.notice = createForkNotice({ show: (note) => w.shown.push(note), open: (url) => w.opened.push(url) })
  return w
}

// 1. Making the note shows nothing and opens nothing: nothing happens at a start.
{
  const w = app()
  assert.equal(w.shown.length, 0)
  assert.equal(w.opened.length, 0)
}

// 2. The only way to the note is a press of Donate: it has no start, no timer and no "seen" memory.
assert.deepEqual(Object.keys(app().notice), ['donate'])

// 3. A press of Donate shows the note with its words; the press itself opens no page.
{
  const w = app()
  w.notice.donate()
  assert.equal(w.shown.length, 1)
  assert.equal(w.shown[0].title, FORK_NOTICE.title)
  assert.equal(w.shown[0].text, FORK_NOTICE.text)
  assert.equal(w.shown[0].support, FORK_NOTICE.support)
  assert.equal(w.shown[0].close, FORK_NOTICE.close)
  assert.equal(w.opened.length, 0, 'the page opens from the note, not from the press')
  // 4. The note's own button opens the original author's support page, once a press.
  w.shown[0].onSupport()
  assert.deepEqual(w.opened, [ORIGINAL_SUPPORT_URL])
}

// 5. Every press shows it again (it is never "seen for good"): the viewer who presses Donate a week later reads it again.
{
  const w = app()
  w.notice.donate()
  w.notice.donate()
  assert.equal(w.shown.length, 2)
  assert.equal(w.opened.length, 0)
}

// 6. The words: a fork, the original author by name, an invitation to support them, and their own support page.
assert.match(FORK_NOTICE.title, /fork/i)
assert.match(FORK_NOTICE.text, /original Shiru by RockinChaos/)
assert.match(FORK_NOTICE.text, /support them/)
assert.match(ORIGINAL_SUPPORT_URL, /^https:\/\/github\.com\/sponsors\/RockinChaos\/?$/)
assert.ok(FORK_NOTICE.support && FORK_NOTICE.close)
assert.equal(FORK_NOTICE.cardTitle, 'About this version')

console.log('fork-notice selftest: ok (6 cases)')
